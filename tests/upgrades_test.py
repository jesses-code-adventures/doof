from datetime import date, timedelta
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


updates = load("updates", ROOT / "scripts/check-blood-upgrades.py")
scope = load("scope", ROOT / "scripts/check-upgrade-patch.py")


class Upgrades(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / "app").mkdir()
        (self.root / "scripts").mkdir()
        (self.root / "workspace.blood").write_text('Workspace { toolchain: "0.0.25" }')
        (self.root / "app/package.blood").write_text(f'rev: "{"a" * 40}"')
        (self.root / "scripts/blood-linux-x86_64.sha256").write_text("b" * 64)
        self.release = {
            "tag_name": "v0.0.26",
            "assets": [{"name": "blood-0.0.26-linux-x86_64.tar.gz", "digest": "sha256:" + "c" * 64}],
        }

    def test_compiler_web_and_combined_updates_and_no_downgrades(self):
        update = updates.plan(self.root, self.release, "d" * 40)
        self.assertEqual(update["blood_version"], "0.0.26")
        self.assertEqual(update["blood_sha256"], "c" * 64)
        self.assertEqual(update["blood_web_commit"], "d" * 40)
        self.assertEqual(update["branch"], "automation/blood-upgrade/0.0.26-" + "d" * 40)
        self.assertEqual(updates.plan(self.root, self.release, "a" * 40)["blood_version"], "0.0.26")
        older = {"tag_name": "v0.0.24", "assets": []}
        self.assertIsNone(updates.plan(self.root, older, "a" * 40))
        update = updates.plan(self.root, older, "d" * 40)
        self.assertEqual(update["blood_version"], "0.0.25")
        self.assertEqual(update["blood_sha256"], "b" * 64)

    def test_invalid_release_digest_and_commit_fail_closed(self):
        self.release["assets"][0]["digest"] = None
        with self.assertRaises(ValueError):
            updates.plan(self.root, self.release, "d" * 40)
        self.release["prerelease"] = True
        with self.assertRaises(ValueError):
            updates.plan(self.root, self.release, "d" * 40)
        with self.assertRaises(ValueError):
            updates.plan(self.root, {"tag_name": "v0.0.24"}, "dev; echo unsafe")

    def test_three_day_cadence_survives_month_and_year_boundaries(self):
        for start in (date(2026, 1, 28), date(2026, 12, 28)):
            days = [start + timedelta(days=n) for n in range(12)]
            selected = [d for d in days if updates.due("schedule", d)]
            self.assertEqual(len(selected), 4)
            self.assertTrue(all((b - a).days == 3 for a, b in zip(selected, selected[1:])))
            self.assertTrue(all(updates.due("workflow_dispatch", d) for d in days))

    def test_a_fork_cannot_block_upgrades_with_a_matching_branch_name(self):
        pull = {"head": {"ref": "automation/blood-upgrade/fake", "repo": {"full_name": "other/fork"}}}
        self.assertFalse(updates.has_upgrade_pr([pull], "owner/doof"))
        pull["head"]["repo"] = {"full_name": "owner/doof"}
        self.assertTrue(updates.has_upgrade_pr([pull], "owner/doof"))
        pull["head"]["repo"] = None
        self.assertFalse(updates.has_upgrade_pr([pull], "owner/doof"))

    def test_patch_scope_protects_workflows_infra_media_and_the_guard_itself(self):
        for path in ["workspace.blood", "app/world.blood", "site/main.blood", "public/runtime/blood-gpu.js",
                     "public/bridge.js", "tests/new_test.py", "scripts/blood-linux-x86_64.sha256"]:
            self.assertTrue(scope.allowed(path), path)
        for path in [".github/workflows/deploy.yml", "infra/doof.json", "public/album.json",
                     ".opencode/opencode.json", "scripts/check-upgrade-patch.py",
                     "/app/world.blood", "app/../infra/doof.json"]:
            self.assertFalse(scope.allowed(path), path)

    def test_ci_provider_uses_go_and_identifies_its_session(self):
        provider = json.loads((ROOT / ".opencode/opencode.json").read_text())["providers"]["console"]
        self.assertEqual(provider["settings"]["baseURL"], "https://opencode.ai/inference/go/openai/v1")
        self.assertEqual(provider["package"], "@opencode/ai/providers/openai-compatible")
        self.assertIn("deepseek-v4-pro", provider["models"])
        self.assertEqual(provider["headers"]["x-opencode-session"], "{env:OPENCODE_CI_SESSION}")
        self.assertTrue(provider["headers"]["User-Agent"].startswith("opencode-"))

    def test_published_pins_must_match_the_original_update_plan(self):
        plan = updates.plan(self.root, self.release, "d" * 40)
        (self.root / "site").mkdir()
        (self.root / "workspace.blood").write_text('toolchain: "0.0.26"')
        (self.root / "scripts/blood-linux-x86_64.sha256").write_text("c" * 64)
        for file, field in [("app/package.blood", "rev"), ("site/package.blood", "rev"), ("package.lock", "commit")]:
            text = f'{field}: "{"d" * 40}"'
            if file == "package.lock":
                text = 'LockedDep { url: "https://github.com/anomalyco/blood-web.git" ' + text + ' }'
            (self.root / file).write_text(text)
        with (self.root / "package.lock").open("a") as lock:
            lock.write('\nLockedDep { name: "motion" url: "https://github.com/anomalyco/blood.git" commit: "' + "e" * 40 + '" }')
        scope.check_targets(self.root, plan)
        (self.root / "workspace.blood").write_text('toolchain: "0.0.25"')
        with self.assertRaises(ValueError):
            scope.check_targets(self.root, plan)
        (self.root / "workspace.blood").write_text('toolchain: "0.0.26"')
        (self.root / "scripts/blood-linux-x86_64.sha256").write_text("e" * 64)
        with self.assertRaises(ValueError):
            scope.check_targets(self.root, plan)
        (self.root / "scripts/blood-linux-x86_64.sha256").write_text("c" * 64)
        (self.root / "package.lock").write_text(f'commit: "{"a" * 40}"')
        with self.assertRaises(ValueError):
            scope.check_targets(self.root, plan)

    def test_installer_rejects_unsafe_input_before_downloading(self):
        result = subprocess.run(
            ["bash", str(ROOT / "scripts/install-blood.sh"), "0.0.26;false", "c" * 64],
            capture_output=True, text=True,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Invalid Blood version", result.stderr)

    def test_renaming_a_protected_file_into_an_allowed_directory_is_rejected(self):
        (self.root / "infra").mkdir()
        (self.root / "infra/doof.json").write_text('{"private": true}')
        def git(*args):
            subprocess.run(["git", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", *args],
                           cwd=self.root, check=True, capture_output=True)
        git("init", "-q")
        git("config", "user.name", "Test")
        git("config", "user.email", "test@example.invalid")
        git("add", ".")
        git("commit", "-qm", "fixture")
        git("mv", "infra/doof.json", "app/renamed.json")
        result = subprocess.run([sys.executable, str(ROOT / "scripts/check-upgrade-patch.py")],
                                cwd=self.root, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("infra/doof.json", result.stderr)

    @unittest.skipUnless(sys.platform == "linux", "Installer targets the Linux CI runner")
    def test_installer_verifies_checksum_before_extracting(self):
        archive = self.root / "fixture.tar.gz"
        with tarfile.open(archive, "w:gz") as tar:
            data = b"#!/bin/sh\necho 'blood 0.0.99'\n"
            member = tarfile.TarInfo("blood")
            member.size, member.mode = len(data), 0o755
            tar.addfile(member, io.BytesIO(data))
        bin_dir = self.root / "bin"
        bin_dir.mkdir()
        curl = bin_dir / "curl"
        curl.write_text('#!/bin/sh\nwhile [ "$1" != "--output" ]; do shift; done\ncp "$FIXTURE_ARCHIVE" "$2"\n')
        curl.chmod(0o755)
        runner = self.root / "runner with spaces"
        runner.mkdir()
        github_path = self.root / "github-path"
        env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}",
               "RUNNER_TEMP": str(runner), "GITHUB_PATH": str(github_path), "FIXTURE_ARCHIVE": str(archive)}
        command = ["bash", str(ROOT / "scripts/install-blood.sh"), "0.0.99"]
        result = subprocess.run(command + [hashlib.sha256(archive.read_bytes()).hexdigest()],
                                env=env, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        self.assertEqual(github_path.read_text().strip(), str(runner / "blood-0.0.99"))
        previous = github_path.read_bytes()
        result = subprocess.run(command + ["0" * 64], env=env, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(github_path.read_bytes(), previous)


if __name__ == "__main__":
    unittest.main()
