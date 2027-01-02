#!/usr/bin/env python3
"""doof deployment: AWS CLI credentials stay outside the repository."""
import argparse
import hashlib
import json
import mimetypes
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import tempfile
from urllib.parse import quote, unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
IMMUTABLE = "public, max-age=31536000, immutable"
REVALIDATE = "no-cache, max-age=0, must-revalidate"


def write_json(path, value):
    # Keep the tracked config intact if an upload or write fails.
    with tempfile.NamedTemporaryFile("w", dir=path.parent, delete=False) as f:
        temp = Path(f.name)
        json.dump(value, f, indent=2)
        f.write("\n")
    try:
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def aws(config, *args, region=None, capture=True):
    return subprocess.run(
        ["aws", "--region", region or config["region"], "--no-cli-pager", *args],
        check=True, text=True, capture_output=capture,
    )


def aws_json(config, *args, region=None):
    return json.loads(aws(config, *args, "--output", "json", region=region).stdout)


def stack_outputs(config, name, region=None):
    result = aws_json(config, "cloudformation", "describe-stacks", "--stack-name", name, region=region)
    return {o["OutputKey"]: o["OutputValue"] for o in result["Stacks"][0]["Outputs"]}


def github_subject_prefix(repository):
    oidc = json.loads(subprocess.check_output(
        ["gh", "api", f"repos/{repository}/actions/oidc/customization/sub"], text=True,
    ))
    if not oidc.get("use_default"):
        raise ValueError("Custom GitHub OIDC subjects are not supported by this deployment.")
    prefix = oidc.get("sub_claim_prefix")
    if not prefix and not oidc.get("use_immutable_subject"):
        prefix = f"repo:{repository}"
    if not prefix or not re.fullmatch(r"repo:[A-Za-z0-9_.-]+(@[0-9]+)?/[A-Za-z0-9_.-]+(@[0-9]+)?", prefix):
        raise ValueError("GitHub did not return a valid repository OIDC subject prefix.")
    return prefix


def bootstrap(config):
    prefix = github_subject_prefix(config["repository"])
    parameters = [f"DomainName={config['domain']}", f"HostedZoneId={config['hosted_zone_id']}"]
    aws(config, "cloudformation", "deploy", "--stack-name", "doof-certificate",
        "--template-file", str(ROOT / "infra/certificate.json"),
        "--parameter-overrides", *parameters, "--no-fail-on-empty-changeset",
        region="us-east-1", capture=False)
    cert = stack_outputs(config, "doof-certificate", region="us-east-1")["CertificateArn"]
    aws(config, "cloudformation", "deploy", "--stack-name", "doof",
        "--template-file", str(ROOT / "infra/doof.json"), "--capabilities", "CAPABILITY_NAMED_IAM",
        "--parameter-overrides", *parameters, f"CertificateArn={cert}",
        f"GitHubSubjectPrefix={prefix}", "--no-fail-on-empty-changeset", capture=False)
    outputs = stack_outputs(config, "doof")
    config.update(bucket=outputs["BucketName"], distribution_id=outputs["DistributionId"],
                  url=outputs["SiteUrl"], deploy_role_arn=outputs["DeployRoleArn"], oidc_subject_prefix=prefix)
    write_json(ROOT / "infra/config.json", config)
    print(f"Ready: {config['url']}")


def local_media(source, domain, root):
    """Recover the local source even after album.json points at an immutable URL."""
    url = urlsplit(source)
    remote = bool(url.scheme)
    if remote:
        if url.scheme != "https":
            raise ValueError(f"Unsupported media URL: {source}")
        match = re.fullmatch(r"/media/[0-9a-f]{64}/(.+)", url.path)
        if url.netloc != domain or not match or url.query or url.fragment:
            return None  # External URLs are preserved, never downloaded.
        source = unquote(match[1])
    if source.startswith("/") or "\\" in source or any(p in ("", ".", "..") for p in source.split("/")):
        raise ValueError(f"Unsafe media path: {source}")
    relative = PurePosixPath(source)
    candidates = [(root / "public" / relative, root / "public")]
    if relative.parts[0] == "audio":
        candidates.append((root / relative, root / "audio"))
    for path, allowed in candidates:
        if path.is_file():
            if not path.resolve().is_relative_to(allowed.resolve()):
                raise ValueError(f"Media symlink leaves its source directory: {source}")
            content_type = mimetypes.guess_type(source)[0] or ""
            if not content_type.startswith(("audio/", "video/")):
                raise ValueError(f"Not an audio/video file: {source}")
            return relative.as_posix(), path, content_type
    if remote:
        print(f"Keeping uploaded media (no local copy): {source}")
        return None
    raise FileNotFoundError(f"Missing media: {source}")


def upload(config, path, key, content_type, cache_control, immutable=True):
    if immutable:
        try:
            head = aws_json(config, "s3api", "head-object", "--bucket", config["bucket"], "--key", key)
        except subprocess.CalledProcessError as e:
            if not re.search(r"\((404|NoSuchKey|NotFound)\)", e.stderr or ""):
                raise
        else:
            if head["ContentLength"] != path.stat().st_size or head.get("CacheControl") != cache_control or head.get("ContentType") != content_type:
                raise ValueError(f"Existing immutable object has unexpected metadata: {key}")
            print(f"Already uploaded: {key}")
            return
    aws(config, "s3", "cp", str(path), f"s3://{config['bucket']}/{key}",
        "--content-type", content_type, "--cache-control", cache_control, "--only-show-errors",
        capture=False)
    print(f"Uploaded: {key}")


def publish_media(config, root=ROOT, dry_run=False):
    album_path = root / "public/album.json"
    album = json.loads(album_path.read_text())
    urls = {}
    local_paths = {}
    domain = urlsplit(config["url"]).netloc
    for song in album["songs"]:
        for field in ("file", "video"):
            local = song.get(f"{field}_local", "")
            if local and (urlsplit(local).scheme or urlsplit(local).netloc):
                raise ValueError(f"{field}_local must be a relative media path: {local}")
            source = local or song.get(field, "")
            if not source or source in urls:
                continue
            found = local_media(source, domain, root)
            if found is None:
                continue
            relative, path, content_type = found
            local_paths[source] = relative
            key = f"media/{digest(path)}/{relative}"
            urls[source] = f"{config['url']}/{quote(key, safe='/')}"
            if dry_run:
                print(f"{source} -> {urls[source]}")
            else:
                upload(config, path, key, content_type, IMMUTABLE)
    if dry_run:
        return urls
    changed = False
    for song in album["songs"]:
        for field in ("file", "video"):
            source = song.get(f"{field}_local") or song.get(field)
            if source in urls:
                if song.get(field) != urls[source] or song.get(f"{field}_local") != local_paths[source]:
                    song[field] = urls[source]
                    song[f"{field}_local"] = local_paths[source]
                    changed = True
    if changed:
        write_json(album_path, album)
        print("Updated public/album.json; commit the URLs, not the media files.")
    return urls


def prepare_album(root=ROOT, production=False):
    album = json.loads((root / "public/album.json").read_text())
    for song in album["songs"]:
        for field in ("file", "video"):
            local = song.pop(f"{field}_local", "")
            if not local:
                continue
            if urlsplit(local).scheme or urlsplit(local).netloc:
                raise ValueError(f"{field}_local must be a relative media path: {local}")
            if production:
                if not song.get(field):
                    raise ValueError(f"Run make media before releasing: {local} has no uploaded URL.")
                continue
            try:
                found = local_media(local, "", root)
            except FileNotFoundError:
                if not song.get(field):
                    raise
                print(f"No local copy of {local}; using {song[field]}")
            else:
                song[field] = found[0]
    (root / "target").mkdir(exist_ok=True)
    write_json(root / "target/album.json", album)
    return album


def package_release(dist, out):
    album = json.loads((dist / "album.json").read_text())
    for song in album["songs"]:
        for field in ("file", "video"):
            if song.get(field) and urlsplit(song[field]).scheme != "https":
                raise ValueError("Run make media before releasing: album media must use HTTPS URLs.")
    html = (dist / "index.html").read_text()
    objects = []
    keys, visiting = {}, set()
    files = {}
    for path in sorted(dist.rglob("*")):
        if not path.is_file() or path.name in ("index.html", "_headers", ".bw-manifest"):
            continue
        relative = path.relative_to(dist)
        content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        if relative.parts[0] in ("audio", "music") or content_type.startswith(("audio/", "video/")):
            continue  # Do not publish old local media left behind by earlier builds.
        files[path.resolve()] = (relative, content_type)

    def asset(path):
        if path in keys:
            return keys[path]
        if path in visiting:
            raise ValueError(f"Circular JavaScript imports: {path.name}")
        visiting.add(path)
        relative, content_type = files[path]
        data = path.read_bytes()
        if path.suffix == ".js":
            def rewrite(match):
                prefix, quote_char, specifier = match.groups()
                url = urlsplit(specifier)
                if url.scheme or url.netloc or not specifier.startswith((".", "/")):
                    return match.group()
                imported = ((dist / url.path.lstrip("/")) if url.path.startswith("/")
                            else path.parent / url.path).resolve()
                if imported not in files:
                    raise ValueError(f"Missing JavaScript import in {relative}: {specifier}")
                suffix = ("?" + url.query if url.query else "") + ("#" + url.fragment if url.fragment else "")
                return f"{prefix}{quote_char}/{asset(imported)}{suffix}{quote_char}"
            # shortcut: literal imports and new URL assets only; use a parser if module syntax grows.
            data = re.sub(r"""(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*|\bnew\s+URL\s*\(\s*)(["'])([^"'\s]+)\2""",
                          rewrite, data.decode()).encode()
        key = f"assets/{hashlib.sha256(data).hexdigest()}/{relative.as_posix()}"
        destination = out / key
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(data)
        if path.suffix == ".wasm":
            content_type = "application/wasm"
        objects.append({"key": key, "content_type": content_type})
        keys[path] = key
        visiting.remove(path)
        return key

    for path, (relative, _) in files.items():
        key = asset(path)
        for quote_char in ('"', "'"):
            html = html.replace(f"{quote_char}/{relative.as_posix()}{quote_char}", f"{quote_char}/{key}{quote_char}")
    out.mkdir(parents=True, exist_ok=True)
    (out / "index.html").write_text(html)
    write_json(out / "manifest.json", objects)
    print(f"Packaged {len(objects)} immutable assets and index.html in {out}")
    return objects


def publish_site(config, out):
    objects = json.loads((out / "manifest.json").read_text())
    for obj in objects:
        key = obj["key"]
        if not re.fullmatch(r"assets/[0-9a-f]{64}/[^\\]+", key) or ".." in PurePosixPath(key).parts:
            raise ValueError(f"Invalid release object key: {key}")
        path = out / key
        expected = key.split("/")[1]
        if digest(path) != expected:
            raise ValueError(f"Release asset checksum mismatch: {key}")
    # Publish all dependencies before switching the entry page. Never delete old hashes.
    for obj in objects:
        upload(config, out / obj["key"], f"site/{obj['key']}", obj["content_type"], IMMUTABLE)
    upload(config, out / "index.html", "site/index.html", "text/html; charset=utf-8", REVALIDATE, immutable=False)
    print(f"Deployed: {config['url']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["bootstrap", "media", "album", "release", "deploy"])
    parser.add_argument("--dry-run", action="store_true", help="Preview media URLs without uploading or editing config.")
    parser.add_argument("--production", action="store_true", help="Use uploaded URLs, never local media (album only).")
    args = parser.parse_args()
    if args.dry_run and args.command != "media":
        parser.error("--dry-run only applies to media")
    if args.production and args.command != "album":
        parser.error("--production only applies to album")
    config = json.loads((ROOT / "infra/config.json").read_text())
    if args.command == "bootstrap":
        bootstrap(config)
    elif args.command == "album":
        prepare_album(production=args.production)
    elif args.command == "release":
        package_release(ROOT / "dist", ROOT / "target/release")
    else:
        if not config.get("bucket") or not config.get("url"):
            parser.error("Run make bootstrap first.")
        if args.command == "media":
            publish_media(config, dry_run=args.dry_run)
        else:
            publish_site(config, ROOT / "target/release")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as e:
        if isinstance(e, subprocess.CalledProcessError) and e.stderr:
            print(e.stderr.strip(), file=sys.stderr)
        raise SystemExit(str(e))
