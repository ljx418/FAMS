#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
base=$PWD
exec env -i PATH=/usr/bin:/bin timeout 100 unshare -Urnm --fork --pid --kill-child bash -eu -c '
base="$1"
shift
mount -t tmpfs -o size=128m tmpfs /tmp
r=/tmp/root
mkdir -p "$r"/{dev,proc,tmp,work/candidate/backend,etc}
ip link set lo up
cd "$base"/C/backend
for src in /usr /dev/null /dev/urandom /etc/os-release /etc/ld.so.cache src dist config prisma ../../node_modules package.json; do
  dst="$r$src"
  [[ $src = /* ]] || dst="$r/work/C/backend/${src##*/}"
  mkdir -p "$(dirname "$dst")"
  if [[ -d $src ]]; then mkdir -p "$dst"; else touch "$dst"; fi
  mount --rbind "$src" "$dst"
  [[ $src = /* ]] && continue
  mount -o remount,bind,ro,nosuid,nodev,relatime "$dst"
done
vendor=$(realpath ../../node_modules/@earendil-works/pi-ai/../..)
for item in packages/{ai,agent}/{package.json,dist,node_modules} node_modules; do
  src="$vendor/$item"
  [[ -e $src ]] || continue
  dst="$r/work/interview_service/vendor/earendil_pi_source/$item"
  mkdir -p "$(dirname "$dst")"
  if [[ -d $src ]]; then mkdir -p "$dst"; else touch "$dst"; fi
  mount --bind "$src" "$dst"
  mount -o remount,bind,ro "$dst"
done
cp -r tests scripts "$r/work/C/backend/"
for item in frontend/src frontend/package.json skills; do
  dst="$r/work/C/$item"
  mkdir -p "$(dirname "$dst")"
  if [[ -d ../$item ]]; then mkdir -p "$dst"; else touch "$dst"; fi
  mount --bind "../$item" "$dst"
  mount -o remount,bind,ro "$dst"
done
mkdir -p "$r/work/C/frontend/node_modules"
mount --bind "$base/frontend_modules" "$r/work/C/frontend/node_modules"
mount -o remount,bind,ro "$r/work/C/frontend/node_modules"
if [[ ${1:-} = --decision ]]; then
  shift
  mount --rbind "$r/work/C/backend" "$r/work/candidate/backend"
  export decision=1
fi
mkdir -p "$r/work/N/backend/src"
mount --bind "$base/N/backend/src" "$r/work/N/backend/src"
mount -o remount,bind,ro "$r/work/N/backend/src"
cp "$base/N/backend/package.json" "$r/work/N/backend/"
ln -s /work/C/backend/node_modules "$r/work/N/backend/node_modules"
mkdir -p "$r/work/R2/backend"
mount --bind "$base/R2/backend" "$r/work/R2/backend"
mount -o remount,bind,ro "$r/work/R2/backend"
ln -s /work/C/backend/node_modules "$r/work/R2/node_modules"
ln -s usr/bin "$r/bin"
ln -s usr/lib "$r/lib"
ln -s usr/lib64 "$r/lib64"
mount -t proc proc "$r/proc"
export FAMS_RESEARCH_SANDBOX=platform-candidate-v1 FAMS_PLATFORM_CANDIDATE=1
export DATABASE_URL=file:/work/C/test.db FAMS_SQLITE_DATABASE_PATH=/work/C/test.db HOME=/tmp
if [[ ${decision:-} = 1 ]]; then
  export DATABASE_URL=file:/work/candidate/test.db FAMS_SQLITE_DATABASE_PATH=/work/candidate/test.db
  exec /usr/sbin/chroot "$r" bash -eu -c "cd /work/candidate/backend; exec \"\$@\"" run "$@"
fi
exec /usr/sbin/chroot "$r" bash -eu -c "cd /work/C/backend; exec \"\$@\"" run "$@"
' isolate "$base" "$@"
