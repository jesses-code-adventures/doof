#!/usr/bin/env python3
"""Keep generated upgrade patches away from deployment and media configuration."""
from pathlib import Path
import json
import os
import re
import subprocess

FILES = {
    "workspace.blood", "package.lock", "scripts/blood-linux-x86_64.sha256",
    "scripts/build.sh", "Makefile", "README.md", "public/platform.js", "public/bridge.js",
}
PREFIXES = ("app/", "site/", "public/runtime/", "tests/")


def allowed(path):
    parts = Path(path).parts
    return ".." not in parts and not path.startswith("/") and (
        path in FILES or path.startswith(PREFIXES)
    )


def check_targets(root, plan):
    version = re.search(r'\btoolchain:\s*"([^"]+)"', (root / "workspace.blood").read_text())
    if not version or version.group(1) != plan["blood_version"]:
        raise ValueError("Upgrade does not use the requested Blood version")
    if (root / "scripts/blood-linux-x86_64.sha256").read_text().strip() != plan["blood_sha256"]:
        raise ValueError("Upgrade changed the expected compiler checksum")
    for file, field in [("app/package.blood", "rev"), ("site/package.blood", "rev"), ("package.lock", "commit")]:
        text = (root / file).read_text()
        if file == "package.lock":
            text = "\n".join(block for block in re.findall(r"LockedDep\s*\{[^}]*\}", text)
                             if re.search(r'\burl:\s*"https://github.com/anomalyco/blood-web\.git"', block))
        revisions = re.findall(rf'\b{field}:\s*"([0-9a-f]{{40}})"', text)
        if not revisions or any(rev != plan["blood_web_commit"] for rev in revisions):
            raise ValueError(f"{file} does not pin the requested blood-web commit")


def main():
    paths = subprocess.check_output(["git", "diff", "--cached", "--no-renames", "--name-only", "-z"]).decode().split("\0")
    paths = [p for p in paths if p]
    if not paths or any(not allowed(p) for p in paths):
        raise SystemExit(f"Refusing empty or out-of-scope upgrade patch: {paths}")
    if "PLAN" in os.environ:
        check_targets(Path.cwd(), json.loads(os.environ["PLAN"]))
    subprocess.run(["git", "diff", "--cached", "--check"], check=True)


if __name__ == "__main__":
    main()
