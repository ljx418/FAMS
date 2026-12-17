#!/bin/bash
set -euo pipefail
umask 077
pkg=$(cd "$(dirname "$0")" && pwd)
backend=$(realpath "${1:?expected backend directory}")
cd "$backend/.."
root=$PWD
sha256sum --check --strict --quiet "$pkg/inputs.sha256"
work=$(bash "$pkg/../r3/prepare.sh" "$backend")
echo "$work"
dest="$work/C"
mkdir -p "$dest"/{frontend,skills/fams-daily-portfolio-review,backend/scripts/platform}
cp backend/scripts/platform/verify-two-strategy-decisions.ts "$dest/backend/scripts/platform/"
cp backend/tests/m3r0-{position,position-plan,recovery,volatility}.test.ts "$dest/backend/tests/"
cp -r frontend/src frontend/package.json frontend/tsconfig*.json "$dest/frontend/"
cp skills/fams-daily-portfolio-review/SKILL.md "$dest/skills/fams-daily-portfolio-review/"
cd "$work"
ln -s "$root/frontend/node_modules" frontend_modules
cp -r C R3
cp "$pkg/isolate.sh" .
cd C
git apply --check -p2 "$pkg"/*.patch
git apply -p2 "$pkg"/*.patch
sha256sum --check --strict --quiet "$pkg/outputs.sha256"
