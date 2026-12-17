#!/bin/bash
# Apply only to a private, rebuilt replay after rollback/prepare.sh.
set -euo pipefail
umask 077
pkg=$(cd "$(dirname "$0")" && pwd)
frontend=$(realpath "${2:?source frontend directory}")
cd "${1:?private replay}"
[[ $PWD == "$HOME"/.local/state/fams/r2-replay.* && $PWD == "$(pwd -P)" ]]
exec 9>.serial
flock 9
[[ ! -e build.before-next && ! -e before-next.sha256 && ! -e ui6/liveHost ]]
(cd "$pkg" && sha256sum --strict --quiet -c manifest.sha256)
echo '559b8b82c0fd7f74ff89a54d0998112961dfffaa39ce6f56ddd20a4cab1854c5  compiled.sha256' | sha256sum --strict --quiet -c
(cd build.ready && sha256sum --strict --quiet -c ../compiled.sha256)
digest() {
  (cd "$1"
   [[ -z $(find N/backend/dist ! -type d ! -type f -print -quit) ]]
   find N/backend/dist -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1)
}
[[ $(digest .) == 21a02e41ca912571ab48834e250ccd0140be2790cc155132595997e08c16f364 ]]
[[ $(digest rollback) == "$(cat "$pkg/../rollback/expected.sha256")" ]]
git apply --check "$pkg"/*.patch
git apply "$pkg"/*.patch
for file in mainline-readonly-plugin.mjs platform-readonly/runtime.mjs; do
  install -m 400 "$frontend/$file" "ui6/liveHost/$file"
done
(cd ui6/liveHost && sha256sum --strict --quiet -c "$pkg/host.sha256")
mv -T build.ready build.before-next
mv compiled.sha256 before-next.sha256
flock -u 9
bash build.sh
sha256sum --strict --quiet -c "$pkg/compiled-pin.sha256"
