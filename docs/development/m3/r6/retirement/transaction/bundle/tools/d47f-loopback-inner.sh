#!/bin/bash
# 第 47 批 D 闭环 47f · 回环探针小样本内层（在 unshare 新 user/mount/pid/net 命名空间内运行）。
# 只启用私有 lo；不挂任何其它网卡；不产生任何外联。写入仅在私有 tmpfs 与 --out 回执目录。
set -uo pipefail
set -o noclobber
TOOLS=$1; OUT=$2
die() { local code=$1; shift; echo "REFUSE: $*" >&2; exit "$code"; }
UNMOUNTED=0
cleanup() {
  local rc=$?
  if [ "$UNMOUNTED" = 0 ]; then
    cd / 2>/dev/null || true
    if [ -r /proc/self/mountinfo ]; then
      local mp u
      for mp in /tmp/out /tmp/tools /tmp; do
        if awk -v m="$mp" '$5==m {f=1} END{exit f?0:1}' /proc/self/mountinfo; then
          u=0
          umount "$mp" 2>/dev/null || u=$?
          if [ "$u" -ne 0 ]; then echo "UNMOUNT_ON_EXIT_FAILED mp=$mp rc=$u exitRc=$rc" >&2; fi
        fi
      done
    fi
  fi
}
trap cleanup EXIT

uidmap=$(cat /proc/self/uid_map) || die 9 '无法读取 uid_map'
[[ $uidmap =~ ^[[:space:]]*0[[:space:]]+[0-9]+[[:space:]]+1[[:space:]]*$ ]] || die 9 "uid_map 非单一映射：$uidmap"
[[ $(id -u) = 0 ]] || die 9 '命名空间内不是 uid 0'
base_tmp=$(awk '$5 ~ /^\/tmp/ {print $5}' /proc/self/mountinfo | LC_ALL=C sort) || die 9 '无法读取 /tmp 挂载基线'
mount -t proc proc /proc || die 9 '挂载 /proc 失败'
mount -t tmpfs -o size=64m,nr_inodes=20000,mode=0755,nosuid,nodev tmpfs /tmp || die 9 '挂载 tmpfs 失败'
cap=$(( $(stat -f -c %b /tmp) * $(stat -f -c %S /tmp) )) || die 9 '无法计算 tmpfs 容量'
[[ $cap -eq 67108864 ]] || die 9 "tmpfs 容量不是严格 64 MiB：$cap"
mkdir -p /tmp/tools /tmp/out || die 9 '创建目录失败'
mount --bind "$TOOLS" /tmp/tools || die 9 '绑定 tools 失败'
mount -o remount,bind,ro /tmp/tools || die 9 'tools 只读重挂失败'
mount --bind "$OUT" /tmp/out || die 9 '绑定 out 失败'

devs=$(cut -d: -f1 /proc/net/dev | tail -n +3 | tr -d '[:space:]') || die 9 '无法读取网卡'
[[ $devs = lo ]] || die 9 "命名空间内存在 lo 以外的网卡：$devs"
routes=$(tail -n +2 /proc/net/route | grep -c 00000000) || routes=0
[[ $routes = 0 ]] || die 9 '存在默认路由（未禁网）'

# —— 阶段一：回环未启用（复现 r3 首错） ——
node /tmp/tools/d47f-loopback-check.mjs --phase down --out /tmp/out/loopback-down.json || die 6 '回环未启用阶段未复现 r3 场景'

# —— 阶段二：只启用私有 lo ——
ip link set lo up || die 9 '无法启用回环网卡'
lo_flags=$(ip -o link show lo | sed -n 's/^[^<]*<\([^>]*\)>.*/\1/p') || die 9 '无法读取 lo 标志'
[[ $lo_flags == *UP* ]] || die 9 "回环网卡未启用：$lo_flags"
devs2=$(cut -d: -f1 /proc/net/dev | tail -n +3 | tr -d '[:space:]') || die 9 '无法读取网卡'
[[ $devs2 = lo ]] || die 9 "启用回环后出现其它网卡：$devs2"
node /tmp/tools/d47f-loopback-check.mjs --phase up --out /tmp/out/loopback-up.json || die 6 '回环启用阶段断言不成立'

cd / || die 9 'cd / 失败'
u1=0; umount /tmp/out || u1=$?
u2=0; umount /tmp/tools || u2=$?
u3=0; umount /tmp || u3=$?
cur_tmp=$(awk '$5 ~ /^\/tmp/ {print $5}' /proc/self/mountinfo | LC_ALL=C sort) || die 9 '无法读取卸载后的 /tmp 挂载'
[[ "$u1$u2$u3" = 000 ]] || die 9 "卸载失败：$u1,$u2,$u3"
[[ "$cur_tmp" == "$base_tmp" ]] || die 9 "仍有本次新增的 /tmp 挂载：$(printf '%s' "$cur_tmp" | tr '\n' ' ')"
UNMOUNTED=1
echo 'LOOPBACK_PROBE_OK'
exit 0
