#!/bin/bash
# Only inside a fresh local R6a replay; never install in a live tree.
set -euo pipefail
umask 077
pkg=$(cd "$(dirname "$0")" && pwd)
cd "${1:?pass the private rebuilt R6a workspace}"
[[ $PWD == "$HOME"/.local/state/fams/r2-replay.* && $PWD == "$(pwd -P)" ]]
exec 9>.serial
flock 9
[[ ! -e rollback && ! -L rollback ]]
digest() {
  (cd "$1"
   [[ -z $(find N/backend/dist ! -type d ! -type f -print -quit) ]]
   find N/backend/dist -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1)
}
original=21a02e41ca912571ab48834e250ccd0140be2790cc155132595997e08c16f364
[[ $(digest .) == "$original" ]]
echo '559b8b82c0fd7f74ff89a54d0998112961dfffaa39ce6f56ddd20a4cab1854c5  compiled.sha256' | sha256sum --strict --quiet -c
(cd build.ready && sha256sum --strict --quiet -c ../compiled.sha256)
(cd C && sha256sum --strict --quiet -c "$pkg/../outputs.sha256")
(cd "$pkg" && sha256sum --strict --quiet -c manifest.sha256)
mkdir rollback
cp -a N rollback/N
(cd rollback && git apply -p1 --check "$pkg/only.patch" && git apply -p1 "$pkg/only.patch")
[[ $(digest .) == "$original" && $(digest rollback) == "$(cat "$pkg/expected.sha256")" ]]
git apply --check "$pkg/harness.patch"
git apply "$pkg/harness.patch"
printf '%s\n' "Original: $original" "Rollback only: $(digest rollback)"
