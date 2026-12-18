#!/bin/bash
# 第 47 批 D 闭环 47f · tmpfs 类型/挂载/限额探针（在 unshare 新 user/mount/pid 命名空间内运行）。
# 只挂载一个易失 tmpfs，核对类型、容量与 inode 限额，然后全部卸载并确认已释放。
# 不写任何持久数据；不联网；不扩权。
set -euo pipefail
SIZE=${1:-1792m}
INODES=${2:-200000}
mount -t tmpfs -o "size=$SIZE,nr_inodes=$INODES,mode=0755,nosuid,nodev" tmpfs /tmp
t=$(stat -f -c %T /tmp)
bs=$(stat -f -c %S /tmp)
blocks=$(stat -f -c %b /tmp)
inodes=$(stat -f -c %c /tmp)
cap=$((blocks * bs))
echo "TMPFS_PROBE type=$t bsize=$bs blocks=$blocks capacityBytes=$cap inodes=$inodes"
[[ $t = tmpfs ]] || { echo "REFUSE: 不是 tmpfs：$t" >&2; exit 9; }
[[ $cap -eq 1879048192 ]] || { echo "REFUSE: tmpfs 容量不是严格 1792 MiB（1879048192 字节）：$cap" >&2; exit 9; }
[[ $inodes -ge 120000 ]] || { echo "REFUSE: inode 限额不足：$inodes" >&2; exit 9; }
printf 'probe' > /tmp/.d47f-probe
[[ $(cat /tmp/.d47f-probe) = probe ]] || { echo 'REFUSE: tmpfs 不可写' >&2; exit 9; }
unlink /tmp/.d47f-probe
devs=$(cut -d: -f1 /proc/net/dev | tail -n +3 | tr -d '[:space:]')
[[ $devs = lo ]] || { echo "REFUSE: 命名空间内存在 lo 以外的网卡：$devs" >&2; exit 9; }
[[ $(tail -n +2 /proc/net/route | grep -c 00000000) = 0 ]] || { echo 'REFUSE: 存在默认路由' >&2; exit 9; }
umount /tmp
if grep -q ' /tmp ' /proc/self/mountinfo; then echo 'REFUSE: tmpfs 未卸载' >&2; exit 9; fi
echo 'TMPFS_PROBE_OK unmounted=1 network=lo-only'
