#!/usr/bin/env bash
# Optional authoring build. Normal app/CI builds use the checked-in baked assets.
set -euo pipefail
cd "$(dirname "$0")/.."
pin=249da6af841a5eeab8fb255f9815d8be654b3cb0
if [[ ! -d target/bloodshot/.git ]]; then
  git clone --no-checkout https://github.com/anomalyco/bloodshot.git target/bloodshot
  git -C target/bloodshot checkout --detach "$pin"
fi
actual="$(git -C target/bloodshot rev-parse HEAD)"
if [[ "$actual" != "$pin" ]]; then
  echo "Bloodshot must be at $pin (found $actual); refusing to overwrite a checkout." >&2
  exit 1
fi
bash target/bloodshot/scripts/bloodshot setup --no-oidn
mkdir -p target/bloodshot/src/examples/studies
cp tools/environment/main.blood target/bloodshot/src/examples/studies/doof_environment.blood
(
  cd target/bloodshot
  bash scripts/bloodshot build doof_environment
  ./target/doof_environment
)
mkdir -p public/environment
cp target/bloodshot/target/doof-environment/{materials,sky,grade}.rgba public/environment/
blender --background --factory-startup --python tools/environment/blender_assets.py
blender --background --factory-startup --python tools/environment/blender_festival.py
