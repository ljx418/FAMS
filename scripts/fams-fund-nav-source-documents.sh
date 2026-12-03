#!/usr/bin/env bash
set -euo pipefail
umask 077

# Only the document URLs pinned in the selected source mode are reachable.
fetch() {
  local name=$1 limit=$2 url=$3 started status=0
  started=$(date -u +%FT%TZ)
  printf 'GET %s %s\n' "$name" "$url"
  "${jail[@]}" /usr/bin/prlimit --fsize="$limit:$limit" -- /usr/bin/curl -q     --silent --show-error --proto '=https' --noproxy '*' --proxy ''     --cacert /etc/ca-certificates.crt --connect-timeout 8 --max-time 30     --max-filesize "$limit" --output "/work/$name.body"     --write-out '\nFAMS_HTTP\t%{response_code}\t%{url_effective}\t%{ssl_verify_result}\t%{size_download}\t%{content_type}\n'     -- "$url" > "$work/$name.http.log" 2>&1 || status=$?
  printf '%s\t%s\t%s\n' "$status" "$started" "$(date -u +%FT%TZ)" > "$work/$name.status"
}

bind_ro() {
  mount --bind "$1" "$2"
  mount -o remount,bind,ro,nosuid "$2"
}

inside() {
  local job=$1 parser=$2 mode=$3 unit=$4 captured=$5
  local root="$job/.root" work="$job/work" metric cgroup quota period file dir
  local package=/home/administrator/.local/lib/python3.12/site-packages/pypdf
  local -a python_flags=(-I -B)
  trap 'printf "namespace setup failed at line %s, code %s\n" "$LINENO" "$?" >&2' ERR
  cgroup=$(cut -d: -f3 /proc/self/cgroup)
  [[ $cgroup == */"$unit" ]]
  printf 'scope=%s\n' "$cgroup"
  for metric in cpu.max memory.max memory.swap.max pids.max; do
    printf '%s=%s\n' "$metric" "$(< "/sys/fs/cgroup$cgroup/$metric")"
  done
  read -r quota period < "/sys/fs/cgroup$cgroup/cpu.max"
  [[ $quota == "$period" && $(< "/sys/fs/cgroup$cgroup/memory.max") == 2147483648 &&
     $(< "/sys/fs/cgroup$cgroup/memory.swap.max") == 0 &&
     $(< "/sys/fs/cgroup$cgroup/pids.max") == 64 ]]
  printf 'namespaces user=%s mount=%s pid=%s setup-net=%s\n' \
    "$(readlink /proc/self/ns/user)" "$(readlink /proc/self/ns/mnt)" \
    "$(readlink /proc/self/ns/pid)" "$(readlink /proc/self/ns/net)"
  mount --make-rprivate /
  mount -t tmpfs -o size=2m,nosuid,nodev tmpfs "$root"
  mkdir -p "$root"/{work,etc,usr/bin,usr/lib,usr/lib64}
  ln -s usr/lib "$root/lib"
  ln -s usr/lib64 "$root/lib64"
  touch "$root/parser.py"
  # /usr has locked WSL driver and kernel submounts. Map only interpreter,
  # libraries and exact executable files, with no recursive bind.
  for dir in usr/lib/x86_64-linux-gnu usr/lib/python3.12; do
    mkdir "$root/$dir"
    bind_ro "/$dir" "$root/$dir"
  done
  ln -s ../lib/x86_64-linux-gnu/ld-linux-x86-64.so.2 "$root/usr/lib64/ld-linux-x86-64.so.2"
  for file in setpriv env python3.12; do
    touch "$root/usr/bin/$file"
    bind_ro "/usr/bin/$file" "$root/usr/bin/$file"
  done
  bind_ro "$parser" "$root/parser.py"
  mount --bind "$work" "$root/work"
  mount -o remount,bind,rw,nodev,nosuid,noexec "$root/work"
  if [[ $mode == source || $mode == benchmark-source || $mode == exchange-rules-source ]]; then
    for file in prlimit curl; do
      touch "$root/usr/bin/$file"
      bind_ro "/usr/bin/$file" "$root/usr/bin/$file"
    done
    touch "$root/etc/"{resolv.conf,ca-certificates.crt}
    bind_ro /etc/resolv.conf "$root/etc/resolv.conf"
    bind_ro /etc/ssl/certs/ca-certificates.crt "$root/etc/ca-certificates.crt"
    printf 'hosts: dns\n' > "$root/etc/nsswitch.conf"
  fi
  if [[ $mode == clauses ]]; then
    for file in contract-docx.body prospectus-docx.body; do
      [[ -f $captured/$file && ! -L $captured/$file ]]
      touch "$root/$file"
      bind_ro "$captured/$file" "$root/$file"
    done
  fi
  if [[ $mode == benchmark-replay || $mode == benchmark-replay-fixture || $mode == exchange-rules-source ]]; then
    [[ -d $package && $(realpath -e -- "$package") == "$package" ]]
    mkdir -p "$root/local-pdf/pypdf"
    bind_ro "$package" "$root/local-pdf/pypdf"
    local mapped="$root/local-pdf/pypdf"
    [[ -z $(find "$mapped" -type l -print -quit) ]]
    find "$mapped" -type f -name '*.py' -print0 | LC_ALL=C sort -z |
      xargs -0 -r sha256sum | sed "s|  $mapped/|  $package/|" > "$work/pypdf-source-sha256.txt"
    printf '%s  %s\n' d9f230991c0ae6965b5c419088bb30f9a9e7fe5c96e3837086d95205782b43dd \
      "$work/pypdf-source-sha256.txt" | sha256sum -c -
    # -B prevents writes. A separate cache prefix also bypasses existing pyc.
    python_flags+=(-X pycache_prefix=/nonexistent)
  fi
  if [[ $mode == benchmark-replay ]]; then
    file="$captured/sse-510330.body"
    [[ -f $file && $(realpath -e -- "$file") == "$file" && $(stat -c %s -- "$file") == 666114 ]]
    printf '%s  %s\n' 4d9da31a1a76bf97a90ab6adf096c40c68f59d19564d912d279751f2d55efb11 "$file" |
      sha256sum -c -
    touch "$root/sse-510330.pdf"
    bind_ro "$file" "$root/sse-510330.pdf"
  fi
  if [[ $mode == exchange-rules-time-replay ]]; then
    file="$captured/sse-rules.body"
    [[ -f $file && $(realpath -e -- "$file") == "$file" && $(stat -c %s -- "$file") == 65302 ]]
    printf '%s  %s\n' fc922c433438b2636cb631eab25cca405209712acbb6aaded768c45456ff8888 "$file" |
      sha256sum -c -
    touch "$root/sse-rules.docx"
    bind_ro "$file" "$root/sse-rules.docx"
  fi
  mount -o remount,bind,ro,nosuid,nodev "$root"
  findmnt -Rrn -o TARGET,FSTYPE,OPTIONS "$root"

  local jail=(/usr/sbin/chroot "$root" /usr/bin/setpriv --bounding-set=-all --inh-caps=-all
    --ambient-caps=-all --no-new-privs /usr/bin/env -i
    PATH=/usr/bin LANG=C.UTF-8 HOME=/nonexistent)
  if [[ $mode == source ]]; then
    fetch contract-page 2097152 'https://www.bosera.com/column/infoDetail.do?classid=00020002000300040002&fundCode=002611&infoid=2978105'
    fetch contract-docx 12582912 'https://www.bosera.com/common/downloadFile.do?fileId=B5A4D588375059B51CC596519ABB5B4A'
    fetch prospectus-page 2097152 'https://www.bosera.com/column/infoDetail.do?classid=00020002000300040001&fundCode=002611&infoid=2976527'
    fetch prospectus-docx 12582912 'https://www.bosera.com/common/downloadFile.do?fileId=ACF145B273B38F791A410C3B6467F8C6'
  elif [[ $mode == benchmark-source ]]; then
    fetch csi-000300 2097152 'https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/indices/detail/files/zh_CN/000300_Index_Methodology_cn.pdf'
    fetch sse-510330 12582912 'https://www.sse.com.cn/disclosure/fund/announcement/c/new/2026-05-29/510330_20260529_K795.pdf'
  elif [[ $mode == exchange-rules-source ]]; then
    fetch sse-notice 524288 'https://www.sse.com.cn/lawandrules/sselawsrules2025/stocks/exchange/c/c_20260424_10816482.shtml'
    fetch sse-rules 2097152 'https://www.sse.com.cn/lawandrules/sselawsrules2025/stocks/exchange/c/10816482/files/e3a3b98e36894edca77841837936e006.docx'
    fetch sse-deferred 1048576 'https://www.sse.com.cn/lawandrules/sselawsrules2025/stocks/exchange/c/10816482/files/c4510656662e48dc9d8d0deb8cc864b3.docx'
    fetch szse-notice 524288 'https://www.szse.cn/lawrules/rule/trade/current/t20260424_620190.html'
    fetch szse-rules 4194304 'https://docs.static.szse.cn/www/lawrules/rule/trade/W020260424690713155663.pdf'
  fi
  # The parser runs in a new net namespace, including during fixture evaluation.
  exec unshare --net /usr/bin/bash --noprofile --norc -ec '
    printf "offline-net=%s\n" "$(readlink /proc/self/ns/net)"
    awk "NR > 2 { print; if (\$1 != \"lo:\") exit 1 }" /proc/net/dev
    exec "$@"
  ' fams-nav-offline "${jail[@]}" /usr/bin/python3.12 "${python_flags[@]}" /parser.py "$mode"
}

[[ ( $# == 1 && $1 =~ ^(fixture|source|benchmark-fixture|benchmark-source|benchmark-replay-fixture|benchmark-replay|exchange-rules-source|exchange-rules-fixture|exchange-rules-time-replay)$ ) ||
   ( $# == 2 && $1 == clauses && $2 =~ ^source-[a-zA-Z0-9]{8}$ ) ]] || {
  printf 'Usage: bash %s {fixture|source|benchmark-fixture|benchmark-source|benchmark-replay-fixture|benchmark-replay|exchange-rules-fixture|exchange-rules-source|exchange-rules-time-replay} | clauses SOURCE_JOB_ID\n' "$0" >&2
  exit 2
}
mode=$1
parser="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/fams-fund-nav-source-documents.py"
base="/home/administrator/.local/share/fams-fund-nav-source-documents"
captured=
if [[ $mode == clauses ]]; then
  captured="$base/$2/work"
  [[ -d $captured && $(realpath -e -- "$captured") == "$captured" ]]
fi
if [[ $mode == benchmark-replay ]]; then
  captured="$base/benchmark-source-EOlVmJoi/work"
fi
if [[ $mode == exchange-rules-time-replay ]]; then
  captured="$base/exchange-rules-source-kMDMgAl9/work"
fi
mkdir -p "$base"
[[ $(findmnt -nro FSTYPE -T "$base") == ext4 ]]
available=$(df --output=avail -B1 "$base" | tail -1)
(( available >= 67108864 )) || { printf 'Insufficient job disk space: %s bytes\n' "$available" >&2; exit 2; }
job=$(mktemp -d "$base/$mode-XXXXXXXX")
mkdir "$job"/{work,.root}
work="$job/work"
unit="fams-nav-${job##*/}.scope"
printf 'work=%s\n' "$work"
printf 'mode=%s\npreflight_available_bytes=%s\nunit=%s\nstart_utc=%s\n' \
  "$mode" "$available" "$unit" "$(date -u +%FT%TZ)" > "$work/run.txt"
[[ -z $captured ]] || printf 'captured=%s\n' "$captured" >> "$work/run.txt"
sha256sum "$0" "$parser" /usr/bin/curl /usr/bin/python3 > "$work/input-sha256.txt"
if [[ $mode == source || $mode == benchmark-source || $mode == exchange-rules-source ]]; then
  sha256sum /etc/ssl/certs/ca-certificates.crt >> "$work/input-sha256.txt"
fi
# Fixed write budget: bodies and curl streams each total at most 28 MiB.
# Global logs and parser results are each capped at 1 MiB per file.
ulimit -Sc 0
ulimit -Sf 2048
# The scope enforces the absolute ceiling. The earlier timeout allows cleanup.
net=()
[[ $mode == source || $mode == benchmark-source || $mode == exchange-rules-source ]] || net=(--net)
status=0
env -i PATH=/usr/bin LANG=C.UTF-8 XDG_RUNTIME_DIR="/run/user/$(id -u)" \
  systemd-run --user --scope --quiet --unit="$unit" \
    --property=CPUQuota=100% --property=MemoryMax=2G --property=MemorySwapMax=0 \
    --property=TasksMax=64 --property=RuntimeMaxSec=180s \
    timeout --foreground --signal=TERM --kill-after=2 175s \
    unshare --user --map-root-user --mount --pid --fork --kill-child=KILL "${net[@]}" \
    bash --noprofile --norc -Eec "$(declare -f bind_ro fetch inside); inside \"\$@\"" \
    fams-nav "$job" "$parser" "$mode" "$unit" "$captured" \
    </dev/null > "$work/stdout.log" 2> "$work/stderr.log" || status=$?
printf 'scope_exit=%s\nend_utc=%s\n' "$status" "$(date -u +%FT%TZ)" >> "$work/run.txt"

# Stop only our exact scope if it remains live, then record final cleanup.
scope_state=$(systemctl --user show "$unit" -p Id -p LoadState -p ActiveState -p SubState -p ControlGroup 2>> "$work/stderr.log" || :)
if [[ $scope_state =~ ActiveState=(active|activating|deactivating|reloading) ]]; then
  systemctl --user stop "$unit" >> "$work/stdout.log" 2>> "$work/stderr.log" || :
  scope_state=$(systemctl --user show "$unit" -p Id -p LoadState -p ActiveState -p SubState -p ControlGroup 2>> "$work/stderr.log" || :)
fi
printf '%s\n' "$scope_state" >> "$work/run.txt"
if [[ ( $scope_state == *ActiveState=inactive* || $scope_state == *ActiveState=failed* ) &&
      $scope_state == *$'\nControlGroup='* || $scope_state == *ActiveState=inactive* && $scope_state == *LoadState=not-found* ]]; then
  control_group=$(sed -n 's/^ControlGroup=//p' <<< "$scope_state")
  if [[ -n $control_group && -e /sys/fs/cgroup$control_group/cgroup.events ]] &&
     ! grep -qx 'populated 0' "/sys/fs/cgroup$control_group/cgroup.events"; then
    printf 'cleanup=unverified\n' >> "$work/run.txt"
    exit 75
  fi
else
  printf 'cleanup=unverified\n' >> "$work/run.txt"
  exit 75
fi
if rmdir -- "$job/.root" 2>> "$work/stderr.log"; then
  printf 'cleanup=verified\n' >> "$work/run.txt"
else
  printf 'cleanup=unverified\n' >> "$work/run.txt"
  exit 75
fi
exit "$status"
