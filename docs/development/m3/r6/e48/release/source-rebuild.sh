#!/bin/bash
# Invoked through D47f. Only the two sealed deltas, bundle, expanded dependencies and tools enter.
set -euo pipefail
if [[ $1 == outer ]]; then
  [[ $(id -u) != 0 && -f .serial && $# == 3 ]]
  exec env -i PATH=/usr/bin:/bin LANG=C timeout 314 unshare -Urnm --fork --pid --kill-child \
    /bin/bash "$0" inner "$2" "$3" "$(readlink /proc/self/ns/net)" "$(readlink /proc/self/ns/mnt)"
fi
[[ $1 == inner && $(id -u) == 0 && $# == 5 ]]
[[ "$(readlink /proc/self/ns/net)" != "$4" && "$(readlink /proc/self/ns/mnt)" != "$5" ]]
[[ "$(cut -d: -f1 /proc/net/dev | tail -n +3 | tr -d '[:space:]')" == lo ]]
[[ "$(tail -n +2 /proc/net/route | grep -c 00000000)" == 0 ]]
stage=$(dirname "$0")
bundle=$2
deps=$3
for src in "$stage" "$bundle" "$deps"; do
  [[ "$(realpath -e "$src")" == "$src" && -d "$src" && "$src" != /tmp/* ]]
done
deltas=$(dirname "$stage")
mount --make-rprivate /
mount -t tmpfs -o size=256m tmpfs /tmp
r=/tmp/root
mkdir -p "$r"/{proc,dev,etc,usr,tmp,work/{kit,inputs,C/backend,C/frontend}}
[[ "$(stat -f -c %t "$r")" = 1021994 ]]
cd /tmp
python3 -IS "$stage/source-kit.py" "$bundle/payload" --deps "$deps" \
  --delta "$deltas/k11-source.delta.xz" --rollback "$deltas/k11-rollback.delta.xz" --tar |
  tar --no-same-owner --keep-old-files -C "$r/work/kit" -xf -
test "$(sha256sum "$r/work/kit/source.tar" | cut -d' ' -f1)" = 101367e4f664e610d911a1b1570406dd6b6db71a826736e390aa7ef0f086357e
# WSL's nested driver mounts require rbind. Do not expose them to the compiler.
mount --rbind /usr "$r/usr"
mount -o remount,bind,ro,nosuid,nodev "$r/usr"
mkdir /tmp/unused
for path in "$r/usr/lib/wsl" "$r/usr/lib/modules"; do
  if [[ -d "$path" ]]; then
    mount --bind /tmp/unused "$path"
    mount -o remount,bind,ro,nosuid,nodev,noexec "$path"
  fi
done
for src in /dev/null /dev/urandom /etc/os-release /etc/ld.so.cache; do
  [[ -d $src ]] || touch "$r$src"
  mount --bind "$src" "$r$src"
  if [[ $src != /dev/* ]]; then mount -o remount,bind,ro,nosuid,nodev "$r$src"; fi
done
for name in bin lib lib64; do ln -s "usr/$name" "$r/$name"; done
mount -t proc proc "$r/proc"
bind() {
  local dst="$r/work/$2"
  [[ "$(realpath -e "$1")" == "$1" && -d "$1" ]]
  mkdir -p "$dst"
  mount --bind "$1" "$dst"
  mount -o remount,bind,ro,nosuid,nodev "$dst"
}
bind "$deps/node_modules" C/backend/node_modules
bind "$deps/frontend_modules" C/frontend/node_modules
bind "$deps/interview_service" interview_service
bind "$r/work/kit/N/backend/dist" inputs/N
cp "$stage"/{source-assemble.mjs,scope-contract.json} "$r/work/"
[[ ! -e "$r/mnt" && ! -e "$r/root" && ! -e "$r/home" && ! -e "$r/work/C/test.db" ]]
[[ ! -e "$r/work/C/backend/dist" && ! -e "$r/work/C/backend/src" ]]
export FAMS_RESEARCH_SANDBOX=platform-candidate-v1 FAMS_PLATFORM_CANDIDATE=1 FAMS_TEST_ISOLATED_DB=1
export DATABASE_URL=file:/work/C/test.db FAMS_SQLITE_DATABASE_PATH=/work/C/test.db HOME=/tmp
exec /usr/sbin/chroot "$r" bash -euo pipefail -c '
cd /work
find C/backend/node_modules C/frontend/node_modules interview_service -type l -print0 |
  while IFS= read -r -d "" file; do
    dest=$(realpath -e "$file")
    [[ $dest = /work/* ]]
  done
[[ $(readlink -f C/backend/node_modules/.bin/pi-ai) = /work/interview_service/vendor/earendil_pi_source/packages/ai/dist/cli.js ]]
dir=$(mktemp -d /tmp/k11-kit-XXXXXX)/restored
mkdir "$dir"
cd "$dir"
tar --no-same-owner --keep-old-files -xf /work/kit/source.tar
[[ $(find . -type f | wc -l) = 644 ]]
ln -s /work/C/backend/node_modules C/backend/node_modules
ln -s /work/C/frontend/node_modules frontend_modules
ln -s /work/interview_service interview_service
for side in frontend backend; do
  [[ $(df -k --output=avail /tmp | tail -1) -gt 65536 ]]
  timeout 135 node --max-old-space-size=2600 build/source-build.mjs "$side"
done
node /work/source-assemble.mjs
'
