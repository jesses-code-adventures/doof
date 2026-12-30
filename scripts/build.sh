#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p target
python3 scripts/deploy.py album "$@"
blood build bush.bw_call --emit cdylib --target wasm32-unknown-unknown --opt z -o target/world.wasm
blood build site.main --opt 2 -o target/site-build
./target/site-build
cp target/album.json dist/album.json
