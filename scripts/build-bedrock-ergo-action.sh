#!/usr/bin/env bash
# Release-branch build until the Probe fix ships on npm. Start in a clean
# Visor checkout after npm ci, with a local probelabs/probe clone as $1.
set -euo pipefail
cd "$(dirname "$0")/.."
probe="$(cd "${1:?Pass the path to a probelabs/probe checkout}" && pwd)"
commit=9da00c5ad765553d4e7e1ef5823e2d47d83867a3
target=node_modules/@probelabs/probe
test "$(node -p "require('./$target/package.json').version")" = 0.6.0-rc346
git -C "$probe" cat-file -e "$commit^{commit}"
# Apply just the runtime delta to the locked version. Rebuild the CJS
# entrypoint consumed by ncc, leaving the registry and global install alone.
git -C "$probe" diff fba40137a52911131c9eb93a6f61cc78819b3498 "$commit" -- npm/src npm/index.d.ts |
  git apply -p2 --directory="$target"
git -C "$probe" show "$commit:npm/scripts/build-cjs.js" > "$target/scripts/build-cjs.js"
node "$target/scripts/build-cjs.js"
npm run build:oss
