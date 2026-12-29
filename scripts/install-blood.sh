#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
version="${1:-$(sed -nE 's/^[[:space:]]*toolchain: "([0-9]+\.[0-9]+\.[0-9]+)".*/\1/p' workspace.blood)}"
checksum="${2:-$(cat scripts/blood-linux-x86_64.sha256)}"
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ || ! "$checksum" =~ ^[0-9a-f]{64}$ ]]; then
  echo "Invalid Blood version or SHA-256 checksum" >&2
  exit 1
fi
archive="${RUNNER_TEMP:?}/blood-${version}.tar.gz"
destination="$RUNNER_TEMP/blood-${version}"
curl --fail --location --retry 3 \
  "https://github.com/anomalyco/blood/releases/download/v${version}/blood-${version}-linux-x86_64.tar.gz" \
  --output "$archive"
printf '%s  %s\n' "$checksum" "$archive" | sha256sum --check
mkdir -p "$destination"
tar -xzf "$archive" -C "$destination"
"$destination/blood" --version
echo "$destination" >> "${GITHUB_PATH:?}"
