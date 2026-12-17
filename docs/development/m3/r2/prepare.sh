#!/bin/bash
# Reconstruct a private candidate, never apply this delta to a running checkout.
set -euo pipefail
umask 077
pkg=$(cd "$(dirname "$0")" && pwd)
state=${FAMS_R2_STATE:-$HOME/.local/state/fams}
backend=$(realpath "${1:?expected backend directory with matching dependencies and config}")
m2=$state/m2-20261216/installed.tar.gz
delta=$state/m3-r0-20261216/delta.tgz
[[ $(sha256sum "$m2" | cut -d' ' -f1) == 40380c569db66797f320526f03a8d6103ab89a33f01a16e761bdc407c009dc8b ]]
[[ $(sha256sum "$delta" | cut -d' ' -f1) == a7b8a87d3eccb90dfd70a3e54ee6122a74febe812efe8971b41f694f11fe4f9e ]]
cd "$backend"
sha256sum --check --strict --quiet "$pkg/inputs.sha256"
work=$(mktemp -d "$state/r2-replay.XXXXXXXX")
echo "$work"
cd "$work"
mkdir N
tar -xzf "$m2" -C N backend/src backend/dist backend/package.json backend/package-lock.json backend/prisma/schema.prisma
tar -xzf "$delta" -C N
cp -r N C
cp -r "$backend/config" C/backend/
ln -s "$backend/node_modules" node_modules
cp -r "$pkg/tests" C/backend/
cp "$pkg/isolate.sh" .
cd C
git apply --check -p2 "$pkg/candidate.patch"
git apply -p2 "$pkg/candidate.patch"
sha256sum --check --strict --quiet "$pkg/outputs.sha256"
