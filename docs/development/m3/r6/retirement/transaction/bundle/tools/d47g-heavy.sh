#!/bin/bash
# 第 47 批 D 闭环 47g · 重项执行器：每次全新唯一 unit；按本次 unit 精确取 journal；
# 出现 OOM / 超时 / 被杀 / 写满 / swap 立即以专用退出码停止（调用方必须中止后续项）。
# 资源围栏与 ui47d/d47d-heavy.sh、ui47e/d47e-heavy.sh、ui47f/d47f-heavy.sh 完全同等且写死：
# CPUQuota=200% / MemoryMax=4G / MemorySwapMax=0 / TasksMax=192 / RuntimeMaxSec=330
# + flock -n .serial + taskset -c 0,1。
# .serial 位于 D47G_WORKDIR 之下：同一工作根的多次运行共用同一把锁，因此全局必须只用这一个工作根。
# 本脚本不含任何覆盖开关，也不读取任何覆盖用环境变量。
#
# 重要纠偏（沿用 47f 裁决）：`--collect` 之后 `systemctl show` 读到的是已回收单元的默认值，
# 历史运行里 rc=5 / rc=6 的真实失败都被报成 Result=success，且 OOM / 超时判定因此完全失效。
# 本脚本改为：
#   * 真实退出码一律以 systemd-run 自身的 rc 为准；
#   * 结果与终止方式从 --pipe 输出中的 `Finished with result:` / `Main processes terminated with:` 解析；
#   * OOM / 超时 / 被杀 / ENOSPC / swap 判定同时覆盖 pipe 与 journal；
#   * 终止或资源异常一律以专用非零码退出，绝不因 .status 显示 success 而放行；
#   * rc=0 时必须能核到峰值与零 swap，否则同样按异常处理。
# 用法：D47G_WORKDIR=<工作根> [D47G_LOGDIR=<日志目录>] bash d47g-heavy.sh <标识> <命令...>
set -u
tools=$(cd "$(dirname "$0")" && pwd)
workdir=${D47G_WORKDIR:?需要 D47G_WORKDIR}
logdir=${D47G_LOGDIR:-$tools}
id=$1; shift
stamp=$(date -u +%Y%m%dT%H%M%SZ)
U="fams-d47g-$id-$stamp-$$"
LOG="$logdir/$U.log"
[[ -d $workdir && ! -L $workdir ]] || { echo "REFUSE: 工作根不是普通目录：$workdir"; exit 96; }
avail_kb=$(df -k / | tail -1 | awk '{print $4}')
mem_kb=$(awk '/MemAvailable/{print $2}' /proc/meminfo)
if [ "${avail_kb:-0}" -lt 1048576 ]; then echo "ABORT_DISK avail_kb=$avail_kb unit=$U"; exit 90; fi
if [ "${mem_kb:-0}" -lt 1048576 ]; then echo "ABORT_MEM mem_kb=$mem_kb unit=$U"; exit 91; fi
systemctl --user reset-failed "$U" 2>/dev/null || true
systemd-run --user --unit="$U" --wait --pipe --collect \
  -p CPUQuota=200% -p MemoryMax=4G -p MemorySwapMax=0 -p TasksMax=192 -p RuntimeMaxSec=330 \
  -p WorkingDirectory="$workdir" -p ExecStopPost="/bin/sh $tools/d47g-peak.sh" \
  flock -n .serial taskset -c 0,1 "$@" > "$LOG.pipe" 2>&1
rc=$?
cat "$LOG.pipe"
# 仅作留档：--collect 之后该文件不可作为判定依据
systemctl --user show "$U" -p Result -p ExecMainStatus -p ExecMainCode -p ActiveState --no-pager > "$LOG.status" 2>&1 || true
journalctl --user -u "$U" --no-pager -o cat > "$LOG" 2>/dev/null || true
res=$(sed -n 's/^Finished with result: //p' "$LOG.pipe" | tail -1)
mainterm=$(sed -n 's/^Main processes terminated with: //p' "$LOG.pipe" | tail -1)
[ -n "$res" ] || res=NA
[ -n "$mainterm" ] || mainterm=NA
peak=$(cat "$LOG.pipe" "$LOG" 2>/dev/null | grep -ao 'C_UNIT_MEMORY_PEAK_BYTES=[0-9]*' | tail -1 | cut -d= -f2)
unit_swap=$(cat "$LOG.pipe" "$LOG" 2>/dev/null | grep -ao 'Memory swap peak: [0-9A-Za-z.]*' | tail -1 | cut -d' ' -f4)
host_swap_kb=$(awk '/SwapTotal/{t=$2} /SwapFree/{f=$2} END{print t-f}' /proc/meminfo)
echo "UNIT=$U rc=$rc result=$res mainTerm=$mainterm peak=${peak:-NA} unitSwapPeak=${unit_swap:-NA} hostSwapUsedKiB=$host_swap_kb log=$LOG"
# —— 资源事件判定（pipe 与 journal 同时覆盖） ——
if [ "$res" = oom-kill ] || grep -aqE 'Out of memory|oom-kill|Killed process' "$LOG.pipe" "$LOG" 2>/dev/null; then
  echo "ABORT_OOM unit=$U rc=$rc result=$res"; exit 92
fi
if [ "$res" = timeout ]; then echo "ABORT_TIMEOUT unit=$U rc=$rc"; exit 93; fi
case "$mainterm" in
  code=killed/status=KILL*) echo "ABORT_KILLED mainTerm=$mainterm unit=$U rc=$rc"; exit 94 ;;
esac
if [ "$rc" -eq 137 ] || [ "$rc" -eq 143 ]; then echo "ABORT_KILLED rc=$rc unit=$U"; exit 94; fi
if grep -aq "No space left on device" "$LOG.pipe" "$LOG" 2>/dev/null; then echo "ABORT_ENOSPC unit=$U"; exit 95; fi
if [ "$rc" -eq 0 ]; then
  if [ -z "${peak:-}" ]; then echo "ABORT_PEAK_UNVERIFIED unit=$U"; exit 96; fi
  if [ "${unit_swap:-}" != 0B ]; then echo "ABORT_SWAP unit=$U unitSwapPeak=${unit_swap:-NA}"; exit 96; fi
fi
exit $rc
