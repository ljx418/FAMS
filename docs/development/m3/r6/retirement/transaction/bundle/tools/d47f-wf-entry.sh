#!/bin/bash
# 第 47 批 D 闭环 47f · 两工作流安装后复验入口（宿主侧；必须经 d47f-heavy.sh 围栏运行）。
# 用法：bash d47f-wf-entry.sh --tools <工具目录> --bundle <封版目录> --increment <增补包目录> --out <已存在的空回执目录>
set -uo pipefail
tools=''; B=''; INC=''; OUT=''
die() { local code=$1; shift; echo "REFUSE: $*" >&2; exit "$code"; }
while [[ $# -gt 0 ]]; do
  case $1 in
    --tools) tools=${2:-}; shift 2 ;;
    --bundle) B=${2:-}; shift 2 ;;
    --increment) INC=${2:-}; shift 2 ;;
    --out) OUT=${2:-}; shift 2 ;;
    *) die 2 "未知参数：$1" ;;
  esac
done
[[ -n $tools && -n $B && -n $INC && -n $OUT ]] || die 2 '用法：--tools --bundle --increment --out 必填'
for v in "$tools" "$B" "$INC" "$OUT"; do
  [[ $v = /* ]] || die 5 "路径必须是绝对路径：$v"
  case "$v" in *..*) die 5 "路径含 .. 段：$v" ;; esac
done
[[ -d $tools && ! -L $tools ]] || die 5 '工具目录不是普通目录'
[[ -d $B && ! -L $B ]] || die 5 '封版目录不是普通目录'
[[ -d $INC && ! -L $INC ]] || die 5 '增补包目录不是普通目录'
[[ -d $OUT && ! -L $OUT ]] || die 5 '回执目录不是普通目录'
if [[ -n $(ls -A "$OUT") ]]; then die 9 "回执目录非空，拒绝覆盖旧回执：$OUT"; fi
exec unshare -Urnm --fork --pid --kill-child bash "$tools/d47f-wf-isolate.sh" "$tools" "$B" "$INC" "$OUT"
