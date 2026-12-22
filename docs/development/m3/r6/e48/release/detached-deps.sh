#!/bin/bash
# Dependency-only empty-root install, via D47f. No compiler, server or database.
set -euo pipefail
if [[ ${1:-} == outer ]]; then
  [[ $# == 1 && $(id -u) != 0 && -f .serial && ! -L .serial ]]
  group=/sys/fs/cgroup$(sed -n 's/^0:://p' /proc/self/cgroup)
  [[ $group == */fams-d47f-*.service && $(<"$group/memory.swap.max") == 0 ]]
  [[ $(<"$group/memory.max") == 4294967296 && $(<"$group/pids.max") == 192 ]]
  [[ $(awk '/MemAvailable:/ {print $2}' /proc/meminfo) -ge 6291456 ]]
  exec env -i PATH=/usr/bin:/bin LANG=C timeout 314 unshare -Urnm --fork --pid --kill-child \
    /bin/bash "$0" inner "$(readlink /proc/self/ns/net)" "$(readlink /proc/self/ns/mnt)"
fi
[[ $# == 3 && $1 == inner && $(id -u) == 0 ]]
[[ $(readlink /proc/self/ns/net) != "$2" && $(readlink /proc/self/ns/mnt) != "$3" ]]
[[ $(cut -d: -f1 /proc/net/dev | tail -n +3 | tr -d '[:space:]') == lo ]]
[[ $(awk 'NR > 1 && $2 == "00000000" {n++} END {print n+0}' /proc/net/route) == 0 ]]
mount --make-rprivate /
mount -t tmpfs -o size=1792m,nr_inodes=200000,mode=0700,nosuid,nodev tmpfs /tmp
[[ $(stat -f -c %T /tmp) == tmpfs && $(stat -f -c %c /tmp) -ge 120000 ]]
[[ $(( $(stat -f -c %b /tmp) * $(stat -f -c %S /tmp) )) == 1879048192 ]]
inputs=/tmp/inputs
root=/tmp/clean
tools=$(dirname "$(realpath -e "$0")")
mkdir "$root" "$inputs"
readonly_bind() {
  mount --bind "$1" "$2"
  mount -o remount,bind,ro,nosuid,nodev,noexec "$2"
}
pins='@C60_INPUTS@'
[[ $(printf '%s\n' "$pins" | sha256sum | cut -c1-64) == c03d2ad406d6c94f2ea333958d0ad17a6fc19eaf483b31ee3120c68c71b9ed09 ]]
while read -r hash name; do
  [[ $(realpath -e "$name") == "$PWD/$name" && -f "$name" ]]
  if [[ $name == e48/* ]]; then [[ $((8#$(stat -c %a "$name") & 0222)) == 0 ]]; fi
  mkdir -p "$inputs/$(dirname "$name")"
  touch "$inputs/$name"
  readonly_bind "$PWD/$name" "$inputs/$name"
done <<< "$pins"
cd "$inputs"
sha256sum -c --strict --quiet - <<< "$pins"
bundle=$inputs/d47/bundle
delta=$inputs/e48/plan-a-integration
audit=$tools/d47f-linkaudit.mjs
[[ $(sha256sum "$audit" | cut -c1-64) == 53889607cae7b2950e43ec5ffc375112638ea8f8d138db24f3df539e6c7e6c70 ]]
node "$audit" stream-check "$bundle"

# Restore directly at C60 mount depth. The old flat layout rewrites two links.
backend=$root/C/backend
frontend=$root/C/frontend
mkdir -p "$backend/node_modules" "$frontend/node_modules"
extract() {
  tar --no-same-owner --keep-old-files -xJf "$bundle/payload/$1.tar.xz" -C "$2"
}
for side in backend frontend; do
  for i in {0..5}; do extract "deps-$side-$i" "$root/C/$side/node_modules"; done
done
for name in vendor-deps vendor-packages; do extract "$name" "$root"; done
node "$audit" audit "$root"
vendor=$root/interview_service/vendor/earendil_pi_source/packages
[[ $(realpath -e "$backend/node_modules/@earendil-works/pi-ai") == "$vendor/ai" ]]
[[ $(realpath -e "$backend/node_modules/@earendil-works/pi-agent-core") == "$vendor/agent" ]]
[[ $(realpath -e "$backend/node_modules/.bin/pi-ai") == "$vendor/ai/dist/cli.js" ]]

# Two temporary read-only views expose the original names to the sealed verifier.
mkdir "$backend/frontend_modules" "$backend/interview_service"
readonly_bind "$frontend/node_modules" "$backend/frontend_modules"
readonly_bind "$root/interview_service" "$backend/interview_service"
python3 -IS "$delta/source-61/source-kit.py" "$bundle/payload" --deps "$backend" \
  --delta "$delta/k11-source.delta.xz" --rollback "$delta/k11-rollback.delta.xz"
umount "$backend/frontend_modules" "$backend/interview_service"
rmdir "$backend/frontend_modules" "$backend/interview_service"
node "$audit" audit "$root"
echo "E48_DETACHED_DEPENDENCIES_OK inputs=27 usedKiB=$(df -k --output=used /tmp | tail -1 | tr -d ' ')"
