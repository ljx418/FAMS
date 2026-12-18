#!/bin/bash
# 第 47 批 D 闭环 47f · 空根安装一体化入口（退出码与首因严格保留版）。
# 相对 ui47e 的纠偏（缺陷 A）：
#   * 47e 用 `cmd || { echo ...; exit $?; }`，`exit $?` 取到的是 `echo` 的状态 0，
#     导致打印 REFUSE / EMPTY_ROOT_INSTALL_FAILED 却以 0 退出。本脚本改为在命令之后
#     立刻 `rc=$?` 捕获，再打印阶段行并以该 rc 退出。
#   * 全部失败路径一律非零；首个失败阶段即为首因，其后不再执行任何阶段，也不改写首因。
#   * 阶段日志与回执一律写入必须为空的 --out，且启用 noclobber，绝不覆盖旧回执。
# 用法：bash d47f-install-empty-root.sh --bundle <封版目录> --increment <增补包目录> --dest <尚不存在的目标根> --out <已存在的空目录>
# 退出码：0 成功；2 用法错误；3 链接契约不符；4 封版/清单/摘要/增补包不符；5 目的地或路径非法；
#         6 载荷或计数不符；7 包内径非法或仍有逃逸/悬空链接；9 目标必须尚不存在 / 输出目录非空。
set -uo pipefail
set -o noclobber
tools=$(cd "$(dirname "$0")" && pwd)
B=''; INC=''; target=''; OUT=''
die() { local code=$1; shift; echo "REFUSE: $*" >&2; exit "$code"; }
while [[ $# -gt 0 ]]; do
  case $1 in
    --bundle) B=${2:-}; shift 2 ;;
    --increment) INC=${2:-}; shift 2 ;;
    --dest) target=${2:-}; shift 2 ;;
    --out) OUT=${2:-}; shift 2 ;;
    *) die 2 "未知参数：$1" ;;
  esac
done
[[ -n $B && -n $INC && -n $target && -n $OUT ]] || die 2 "用法：--bundle --increment --dest --out 必填"
for v in "$B" "$INC" "$target" "$OUT"; do
  [[ $v = /* ]] || die 5 "路径必须是绝对路径：$v"
  case "$v" in *..*) die 5 "路径含 .. 段：$v" ;; esac
done
[[ -f "$tools/d47f-install23.sh" && -f "$tools/d47f-linkaudit.mjs" && -f "$tools/d47f-increment-apply.mjs" ]] \
  || die 2 "缺少同目录组件"
[[ -d $INC && -f $INC/manifest.json && -f $INC/files.txt ]] || die 4 "增补包不完整：$INC"
[[ -d $OUT && ! -L $OUT ]] || die 5 "输出目录必须是已存在的普通目录：$OUT"
if [[ -n $(ls -A "$OUT") ]]; then die 9 "输出目录非空，拒绝覆盖旧回执：$OUT"; fi

run_stage() {
  local stage=$1; shift
  local log="$OUT/stage-$stage.log"
  local rc=0
  "$@" > "$log" 2>&1
  rc=$?
  cat "$log"
  if [ "$rc" -ne 0 ]; then
    echo "EMPTY_ROOT_INSTALL_FAILED stage=$stage rc=$rc" >&2
    exit "$rc"
  fi
}

run_stage install23 bash "$tools/d47f-install23.sh" --bundle "$B" --dest "$target" --receipt "$OUT/install-receipt.json"
run_stage increment node "$tools/d47f-increment-apply.mjs" --root "$target" --increment "$INC" --receipt "$OUT/install-receipt.json" --preimage "$OUT/preimage"
run_stage audit node "$tools/d47f-linkaudit.mjs" audit "$target"
echo "EMPTY_ROOT_INSTALL_OK root=$target receipts=$OUT"
exit 0
