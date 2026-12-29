#!/usr/bin/env python3
"""Find Blood/blood-web updates without invoking an AI model."""
from datetime import date, datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
BRANCH_PREFIX = "automation/blood-upgrade/"


def gh(path):
    return json.loads(subprocess.check_output(["gh", "api", path], text=True))


def due(event, today):
    # Epoch-day gating avoids cron's every-third-day reset at month boundaries.
    return event != "schedule" or (today - date(1970, 1, 1)).days % 3 == 0


def has_upgrade_pr(pulls, repository):
    return any((pr["head"].get("repo") or {}).get("full_name") == repository
               and pr["head"]["ref"].startswith(BRANCH_PREFIX) for pr in pulls)


def plan(root, release, web_sha):
    current = re.search(r'\btoolchain:\s*"(\d+\.\d+\.\d+)"', (root / "workspace.blood").read_text()).group(1)
    pinned = re.search(r'\brev:\s*"([0-9a-f]{40})"', (root / "app/package.blood").read_text()).group(1)
    tag = release["tag_name"]
    if release.get("draft") or release.get("prerelease") or not re.fullmatch(r"v\d+\.\d+\.\d+", tag):
        raise ValueError("Expected a stable Blood release")
    if not re.fullmatch(r"[0-9a-f]{40}", web_sha):
        raise ValueError("Invalid blood-web commit")
    latest = tag[1:]
    # Never downgrade a compiler pin, even if GitHub's latest release is older.
    version = max((current, latest), key=lambda v: tuple(map(int, v.split("."))))
    if version == current and web_sha == pinned:
        return None
    if version == current:
        checksum = (root / "scripts/blood-linux-x86_64.sha256").read_text().strip()
    else:
        asset = next(a for a in release["assets"] if a["name"] == f"blood-{version}-linux-x86_64.tar.gz")
        checksum = (asset.get("digest") or "").removeprefix("sha256:")
    if not re.fullmatch(r"[0-9a-f]{64}", checksum):
        raise ValueError("Blood release has no valid SHA-256 digest")
    return {
        "blood_version": version, "blood_sha256": checksum,
        "blood_web_commit": web_sha, "previous_blood": current, "previous_blood_web": pinned,
        "branch": f"{BRANCH_PREFIX}{version}-{web_sha}",
    }


def main():
    output = Path(os.environ["GITHUB_OUTPUT"])
    with output.open("a") as f:
        f.write("changed=false\n")
    if not due(os.environ.get("GITHUB_EVENT_NAME"), datetime.now(timezone.utc).date()):
        print("Not an upgrade-check day.")
        return
    repository = os.environ["GITHUB_REPOSITORY"]
    pages = json.loads(subprocess.check_output(
        ["gh", "api", f"repos/{repository}/pulls?state=open&per_page=100", "--paginate", "--slurp"],
        text=True,
    ))
    if has_upgrade_pr((pr for page in pages for pr in page), repository):
        print("An upgrade PR is already open; leaving it for review.")
        return
    release = gh("repos/anomalyco/blood/releases/latest")
    branch = gh("repos/anomalyco/blood-web")["default_branch"]
    web = gh(f"repos/anomalyco/blood-web/commits/{quote(branch, safe='')}")["sha"]
    update = plan(ROOT, release, web)
    if update is None:
        print("Blood and blood-web are current.")
        return
    if gh(f"repos/{repository}/pulls?state=all&head={repository.split('/')[0]}:{update['branch']}"):
        print("This exact upgrade already has a PR; not recreating a closed one.")
        return
    with output.open("a") as f:
        f.write(f"changed=true\nplan={json.dumps(update)}\n")
    print(json.dumps(update, indent=2))


if __name__ == "__main__":
    main()
