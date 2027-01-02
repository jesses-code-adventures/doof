import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("deploy", Path(__file__).parents[1] / "scripts/deploy.py")
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)

CONFIG = {"url": "https://doof.example", "bucket": "doof-test", "region": "ap-southeast-2"}


class Deployment(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / "public").mkdir()
        (self.root / "audio").mkdir()
        self.album_path = self.root / "public/album.json"
        self.album_path.write_text(json.dumps({"songs": [
            {"title": "One", "file": "audio/one track.mp3", "timeline": {"bpm": 78}},
            {"title": "Two", "video": "audio/two.mp4"},
        ]}))
        # Synthetic test bytes, not playable music.
        (self.root / "audio/one track.mp3").write_bytes(b"test audio")
        (self.root / "audio/two.mp4").write_bytes(b"test video")

    def test_media_urls_are_per_file_and_uploads_are_idempotent(self):
        with patch.object(deploy, "upload") as upload:
            urls = deploy.publish_media(CONFIG, self.root)
        self.assertEqual(upload.call_count, 2)
        album = json.loads(self.album_path.read_text())
        first = album["songs"][0]["file"]
        second = album["songs"][1]["video"]
        self.assertEqual(first, urls["audio/one track.mp3"])
        self.assertEqual(album["songs"][0]["file_local"], "audio/one track.mp3")
        self.assertEqual(album["songs"][1]["video_local"], "audio/two.mp4")
        self.assertTrue(first.endswith("/audio/one%20track.mp3"))
        self.assertEqual(album["songs"][0]["timeline"], {"bpm": 78})
        with patch.object(deploy, "upload"):
            deploy.publish_media(CONFIG, self.root)
            self.assertEqual(album, json.loads(self.album_path.read_text()))
            (self.root / "audio/one track.mp3").write_bytes(b"changed audio")
            deploy.publish_media(CONFIG, self.root)
        changed = json.loads(self.album_path.read_text())
        self.assertNotEqual(changed["songs"][0]["file"], first)
        self.assertEqual(changed["songs"][1]["video"], second)

    def test_failure_and_dry_run_never_rewrite_album(self):
        original = self.album_path.read_bytes()
        with patch.object(deploy, "upload") as upload:
            deploy.publish_media(CONFIG, self.root, dry_run=True)
            upload.assert_not_called()
        self.assertEqual(self.album_path.read_bytes(), original)
        with patch.object(deploy, "upload", side_effect=[None, OSError("offline")]):
            with self.assertRaises(OSError):
                deploy.publish_media(CONFIG, self.root)
        self.assertEqual(self.album_path.read_bytes(), original)

    def test_missing_local_copies_and_external_urls_are_kept_without_fetching(self):
        url = f"https://doof.example/media/{'a' * 64}/audio/not-local.mp3"
        for source in [url, "https://other.example/song.mp3"]:
            self.assertIsNone(deploy.local_media(source, "doof.example", self.root))
        with self.assertRaises(FileNotFoundError):
            deploy.local_media("audio/not-local.mp3", "doof.example", self.root)
        for source in ["../secret.mp3", "/secret.mp3", "audio/../secret.mp3",
                       f"https://doof.example/media/{'a' * 64}/audio/%2e%2e/secret.mp3"]:
            with self.assertRaises(ValueError):
                deploy.local_media(source, "doof.example", self.root)
        (self.root / "audio/escape.mp3").symlink_to(self.album_path)
        with self.assertRaises(ValueError):
            deploy.local_media("audio/escape.mp3", "doof.example", self.root)

    def test_local_build_uses_local_paths_but_production_always_uses_urls(self):
        with patch.object(deploy, "upload"):
            deploy.publish_media(CONFIG, self.root)
        original = self.album_path.read_bytes()
        remote = json.loads(original)
        local = deploy.prepare_album(self.root)
        self.assertEqual(local["songs"][0]["file"], "audio/one track.mp3")
        self.assertEqual(local["songs"][1]["video"], "audio/two.mp4")
        self.assertNotIn("file_local", local["songs"][0])
        production = deploy.prepare_album(self.root, production=True)
        self.assertEqual(production["songs"][0]["file"], remote["songs"][0]["file"])
        self.assertEqual(production["songs"][1]["video"], remote["songs"][1]["video"])
        (self.root / "audio/one track.mp3").unlink()
        fallback = deploy.prepare_album(self.root)
        self.assertEqual(fallback["songs"][0]["file"], remote["songs"][0]["file"])
        self.assertEqual(fallback["songs"][1]["video"], "audio/two.mp4")
        self.assertEqual(original, self.album_path.read_bytes())

    def test_new_local_media_cannot_silently_ship_without_an_upload(self):
        self.album_path.write_text('{"songs":[{"file_local":"audio/one track.mp3"}]}')
        self.assertEqual(deploy.prepare_album(self.root)["songs"][0]["file"], "audio/one track.mp3")
        with self.assertRaises(ValueError):
            deploy.prepare_album(self.root, production=True)
        self.album_path.write_text('{"songs":[{"file_local":"https://other.example/song.mp3"}]}')
        with self.assertRaises(ValueError):
            deploy.prepare_album(self.root)
        with self.assertRaises(ValueError), patch.object(deploy, "upload"):
            deploy.publish_media(CONFIG, self.root)

    def test_upload_skips_existing_objects_but_does_not_hide_aws_errors(self):
        path = self.root / "audio/one track.mp3"
        head = {"ContentLength": path.stat().st_size, "CacheControl": deploy.IMMUTABLE, "ContentType": "audio/mpeg"}
        with patch.object(deploy, "aws_json", return_value=head), patch.object(deploy, "aws") as aws:
            deploy.upload(CONFIG, path, "media/hash/one.mp3", "audio/mpeg", deploy.IMMUTABLE)
            aws.assert_not_called()
        for code, should_upload in [("404", True), ("403", False), ("500", False)]:
            error = subprocess.CalledProcessError(1, "aws", stderr=f"An error occurred ({code})")
            with patch.object(deploy, "aws_json", side_effect=error), patch.object(deploy, "aws") as aws:
                if should_upload:
                    deploy.upload(CONFIG, path, "media/hash/one.mp3", "audio/mpeg", deploy.IMMUTABLE)
                    aws.assert_called_once()
                else:
                    with self.assertRaises(subprocess.CalledProcessError):
                        deploy.upload(CONFIG, path, "media/hash/one.mp3", "audio/mpeg", deploy.IMMUTABLE)
                    aws.assert_not_called()

    def test_release_hashes_assets_and_publishes_html_last(self):
        dist, out = self.root / "dist", self.root / "release"
        dist.mkdir()
        (dist / "album.json").write_text('{"songs":[{"file":"https://doof.example/media/song.mp3"}]}')
        (dist / "world.wasm").write_bytes(b"test wasm")
        (dist / "platform.js").write_text("// test")
        (dist / "index.html").write_text('<div data-bw-src="/world.wasm"></div><script src="/platform.js"></script>')
        (dist / ".bw-manifest").write_text("# bw-manifest v1\nindex.html\nworld.wasm\nplatform.js\n")
        (dist / "old.mp4").write_bytes(b"stale media")
        objects = deploy.package_release(dist, out)
        self.assertEqual(len(objects), 3)
        html = (out / "index.html").read_text()
        self.assertNotIn('"/world.wasm"', html)
        self.assertIn(f"/assets/{deploy.digest(dist / 'world.wasm')}/world.wasm", html)
        with patch.object(deploy, "upload") as upload:
            deploy.publish_site(CONFIG, out)
        self.assertEqual([call.args[2] for call in upload.call_args_list],
                         [f"site/{obj['key']}" for obj in objects] + ["site/index.html"])
        self.assertEqual(upload.call_args_list[-1].args[4], deploy.REVALIDATE)
        (out / objects[0]["key"]).write_bytes(b"tampered")
        with patch.object(deploy, "upload") as upload:
            with self.assertRaises(ValueError):
                deploy.publish_site(CONFIG, out)
            upload.assert_not_called()

    def test_release_rejects_unpublished_local_media(self):
        dist = self.root / "dist"
        dist.mkdir()
        (dist / "album.json").write_bytes(self.album_path.read_bytes())
        with self.assertRaises(ValueError):
            deploy.package_release(dist, self.root / "release")

    def test_release_rewrites_nested_and_lazy_js_imports_before_hashing(self):
        dist, out = self.root / "dist", self.root / "release"
        (dist / "runtime").mkdir(parents=True)
        (dist / "album.json").write_text('{"songs":[]}')
        (dist / "index.html").write_text('<script type="module" src="/platform.js"></script>')
        (dist / "platform.js").write_text('import { bridge } from "./bridge.js"; import("./runtime/net.js");')
        (dist / "bridge.js").write_text('import "./runtime/gpu.js"; export const bridge = 1;')
        (dist / "runtime/gpu.js").write_text('export const gpu = new URL("./texture.bin", import.meta.url);')
        (dist / "runtime/texture.bin").write_bytes(b"baked-asset")
        (dist / "runtime/net.js").write_text('export const net = 1;')
        objects = deploy.package_release(dist, out)
        keys = {Path(obj["key"]).name: obj["key"] for obj in objects}
        platform = (out / keys["platform.js"]).read_text()
        bridge = (out / keys["bridge.js"]).read_text()
        self.assertIn(f'from "/{keys["bridge.js"]}"', platform)
        self.assertIn(f'import("/{keys["net.js"]}")', platform)
        self.assertIn(f'import "/{keys["gpu.js"]}"', bridge)
        self.assertIn(f'new URL("/{keys["texture.bin"]}", import.meta.url)', (out / keys["gpu.js"]).read_text())
        self.assertIn(f'/{keys["platform.js"]}', (out / "index.html").read_text())
        for obj in objects:
            self.assertEqual(deploy.digest(out / obj["key"]), obj["key"].split("/")[1])
        (dist / "runtime/gpu.js").write_text('export const gpu = 2;')
        updated = deploy.package_release(dist, self.root / "release-updated")
        new_keys = {Path(obj["key"]).name: obj["key"] for obj in updated}
        self.assertNotEqual(keys["bridge.js"], new_keys["bridge.js"])
        self.assertNotEqual(keys["platform.js"], new_keys["platform.js"])
        self.assertEqual(keys["net.js"], new_keys["net.js"])

    def test_release_rejects_missing_and_circular_js_imports(self):
        dist = self.root / "dist"
        dist.mkdir()
        (dist / "album.json").write_text('{"songs":[]}')
        (dist / "index.html").write_text('<script src="/a.js"></script>')
        (dist / "a.js").write_text('import "./b.js";')
        with self.assertRaisesRegex(ValueError, "Missing JavaScript import"):
            deploy.package_release(dist, self.root / "release")
        (dist / "b.js").write_text('import "./a.js";')
        with self.assertRaisesRegex(ValueError, "Circular JavaScript imports"):
            deploy.package_release(dist, self.root / "release")

    def test_github_role_can_publish_site_only_from_main(self):
        resources = json.loads((deploy.ROOT / "infra/doof.json").read_text())["Resources"]
        role = resources["DeployRole"]["Properties"]
        trust = role["AssumeRolePolicyDocument"]["Statement"][0]["Condition"]["StringEquals"]
        self.assertEqual(trust["token.actions.githubusercontent.com:aud"], "sts.amazonaws.com")
        self.assertEqual(trust["token.actions.githubusercontent.com:sub"],
                         {"Fn::Sub": "${GitHubSubjectPrefix}:ref:refs/heads/main"})
        statements = role["Policies"][0]["PolicyDocument"]["Statement"]
        writes = [s for s in statements if "s3:PutObject" in s["Action"]]
        self.assertEqual(len(writes), 1)
        self.assertEqual(writes[0]["Resource"], {"Fn::Sub": "${Bucket.Arn}/site/*"})
        self.assertTrue(all(s["Effect"] == "Allow" and "s3:DeleteObject" not in s["Action"]
                            for s in statements))

    def test_github_subject_uses_immutable_ids_when_enabled_and_keeps_legacy_support(self):
        repository = "jesses-code-adventures/doof"
        immutable = "repo:jesses-code-adventures@113159758/doof@1515077267"
        for response, expected in [
            ({"use_default": True, "use_immutable_subject": True, "sub_claim_prefix": immutable}, immutable),
            ({"use_default": True}, f"repo:{repository}"),
        ]:
            with patch.object(deploy.subprocess, "check_output", return_value=json.dumps(response)) as gh:
                self.assertEqual(deploy.github_subject_prefix(repository), expected)
                gh.assert_called_once_with(
                    ["gh", "api", f"repos/{repository}/actions/oidc/customization/sub"], text=True,
                )

    def test_github_subject_rejects_custom_missing_or_wildcard_identities(self):
        for response in [
            {"use_default": False},
            {"use_default": True, "use_immutable_subject": True},
            {"use_default": True, "sub_claim_prefix": "repo:owner/*"},
            {"use_default": True, "sub_claim_prefix": "repo:owner/repo:ref:refs/heads/other"},
        ]:
            with patch.object(deploy.subprocess, "check_output", return_value=json.dumps(response)):
                with self.assertRaises(ValueError):
                    deploy.github_subject_prefix("owner/repo")


if __name__ == "__main__":
    unittest.main()
