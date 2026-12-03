#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ ${1:-} == __inside ]]; then
  shift
  source=$1; job=$2; mode=$3
  [[ $source == /home/administrator/.local/share/fams-research/imports/fams-g1-source-* &&
     $job =~ ^/home/administrator/.local/share/fams-research/jobs/fams-g1-c0-[0-9]{3}$ &&
     $(id -u) == 0 && $(cat /proc/self/cgroup) == *"/fams-research-$(basename "$job").scope"* ]] || exit 2
  mount --make-rprivate /
  root="$job/.sandbox-root"
  mount -t tmpfs -o size=64m,nosuid,nodev tmpfs "$root"
  mkdir -p "$root"/{usr,repo,work,tmp,proc,dev,etc,limits}
  cgroup_path=$(awk -F: '$1 == "0" {print $3}' /proc/self/cgroup)
  for metric in pids.events pids.current pids.max memory.events memory.peak; do
    touch "$root/limits/$metric"
    mount --bind "/sys/fs/cgroup$cgroup_path/$metric" "$root/limits/$metric"
    mount -o remount,bind,ro "$root/limits/$metric"
  done
  for name in bin lib lib64 sbin; do [[ ! -e /$name ]] || ln -s "$(readlink /$name)" "$root/$name"; done
  mount --rbind /usr "$root/usr"
  while IFS= read -r target; do mount -o remount,bind,ro "$target"; done < <(findmnt -Rrn -o TARGET "$root/usr" | sort -r)
  mount --bind "$source" "$root/repo"
  mount -o remount,bind,ro "$root/repo"
  toolchain=/home/administrator/.local/share/fams-research/imports/fip-two-strategy-toolchain
  for relative in backend/node_modules frontend/node_modules dependencies/browser dependencies/playwright-core; do
    [[ -d $source/$relative && -d $toolchain/$relative && ! -L $toolchain/$relative ]] || exit 2
    mount --bind "$toolchain/$relative" "$root/repo/$relative"
    mount -o remount,bind,ro "$root/repo/$relative"
  done
  mount --bind "$job" "$root/work"
  mount -t tmpfs -o size=128m,nosuid,nodev tmpfs "$root/tmp"
  mount -t proc -o nosuid,nodev,noexec proc "$root/proc"
  for device in null zero random urandom; do touch "$root/dev/$device"; mount --bind "/dev/$device" "$root/dev/$device"; done
  ln -s /proc/self/fd "$root/dev/fd"
  ln -s /proc/self/fd/0 "$root/dev/stdin"
  ln -s /proc/self/fd/1 "$root/dev/stdout"
  ln -s /proc/self/fd/2 "$root/dev/stderr"
  for config in ld.so.cache hosts nsswitch.conf; do
    [[ ! -f /etc/$config ]] || { touch "$root/etc/$config"; mount --bind "/etc/$config" "$root/etc/$config"; mount -o remount,bind,ro "$root/etc/$config"; }
  done
  if [[ -d /etc/fonts ]]; then
    mkdir -p "$root/etc/fonts"
    mount --bind /etc/fonts "$root/etc/fonts"
    mount -o remount,bind,ro "$root/etc/fonts"
  fi
  ip link set lo up
  [[ $(ip -o link show | wc -l) == 1 ]] || exit 2
  mount -o remount,bind,ro "$root"
  ulimit -c 0
  ulimit -v unlimited
  ulimit -f 1048576
  exec chroot "$root" /usr/bin/setpriv --bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs \
    /usr/bin/env -i PATH=/usr/bin:/bin HOME=/tmp TMPDIR=/tmp LANG=C.UTF-8 \
    FAMS_RESEARCH_SANDBOX=g1-readonly-v1 FAMS_G1_CANDIDATE=1 \
    DATABASE_URL=file:/work/forbidden-unused.db FAMS_SQLITE_DATABASE_PATH=/work/forbidden-unused.db \
    NODE_OPTIONS='--max-old-space-size=2048 --v8-pool-size=1' GOMAXPROCS=2 UV_THREADPOOL_SIZE=2 TOKIO_WORKER_THREADS=2 RAYON_NUM_THREADS=2 \
    /bin/bash --noprofile --norc -c 'cd /repo/backend; if [[ $1 == timeout ]]; then exec timeout --foreground --signal=TERM --kill-after=2 2 node /repo/scripts/run-g1-task.mjs "$1"; fi; exec node /repo/scripts/run-g1-task.mjs "$1"' g1 "$mode"
fi

host_locked=0
if [[ ${1:-} == __host_locked ]]; then host_locked=1; shift; fi
[[ $# == 2 && $1 =~ ^fams-g1-c0-[0-9]{3}$ && $2 =~ ^(inspect|isolation|timeout|component|smoke|navigation|controls|recovery|audit|served|report|ui|final)$ ]] || exit 2
job_id=$1; mode=$2
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
[[ $repo == /home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1 ]] || exit 2
if [[ $host_locked == 0 ]]; then
  exec flock --exclusive --nonblock --conflict-exit-code 73 --close \
    /home/administrator/.local/share/fams-research/.fams-g1-engineering.lock \
    /bin/bash "$repo/scripts/run-g1-isolated.sh" __host_locked "$job_id" "$mode"
fi
set +e
source=$(node "$repo/scripts/prepare-g1-job.mjs" "$job_id" "$mode")
prepare_status=$?
set -e
if [[ $prepare_status != 0 ]]; then
  node --input-type=module -e 'import fs from "node:fs"; const [repo,jobId,mode,code]=process.argv.slice(1); fs.appendFileSync(`${repo}/docs/audits/platform-productization-2026-11-23-g1/G1_RUN_LEDGER.jsonl`,JSON.stringify({at:new Date().toISOString(),jobId,mode,phase:"preflight_failed",exitCode:Number(code),childLaunched:false})+"\n")' "$repo" "$job_id" "$mode" "$prepare_status"
  exit "$prepare_status"
fi
[[ -d $source && ! -L $source ]] || exit 2
(cd "$source"; sha256sum --quiet -c SHA256SUMS)
job="/home/administrator/.local/share/fams-research/jobs/$job_id"
cpu_pair=$(node -e 'const s=require("node:fs").readFileSync("/proc/self/status","utf8").match(/^Cpus_allowed_list:\s*(.+)$/m)[1];const out=[];for(const item of s.split(",")){const [a,b=a]=item.split("-").map(Number);for(let i=a;i<=b&&out.length<2;i++)out.push(i);if(out.length===2)break}process.stdout.write(out.join(","))')
seconds=1200
printf 'G1 isolated job=%s mode=%s\n' "$job_id" "$mode" >&2
set +e
systemd-run --user --scope --quiet --unit="fams-research-$job_id" \
  --property=MemoryMax=4G --property=MemorySwapMax=0 --property=CPUQuota=200% --property=TasksMax=96 \
  --property=RuntimeMaxSec=1210 \
  timeout --foreground --signal=TERM --kill-after=2 "$seconds" nice -n 15 ionice -c 3 taskset -c "$cpu_pair" \
  unshare --user --map-root-user --mount --net --pid --fork --kill-child=KILL \
  /bin/bash "$repo/scripts/run-g1-isolated.sh" __inside "$source" "$job" "$mode" >"$job/stdout.log" 2>"$job/stderr.log"
status=$?
set -e
node "$repo/scripts/prepare-g1-result.mjs" "$job_id" "$mode" "$status"
exit "$status"
