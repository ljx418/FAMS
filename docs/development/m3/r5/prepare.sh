#!/bin/bash
set -euo pipefail
umask 077
pkg=$(cd "$(dirname "$0")" && pwd)
backend=$(realpath "${1:?expected matching backend directory}")
work=$(bash "$pkg/../r4/prepare.sh" "$backend")
echo "$work"
cd "$work"
cp -r C R4
cd C
sha256sum --check --quiet --strict "$pkg/inputs.sha256"
git apply --check -p2 "$pkg"/*.patch
git apply -p2 "$pkg"/*.patch
sha256sum --check --quiet --strict "$pkg/outputs.sha256"
