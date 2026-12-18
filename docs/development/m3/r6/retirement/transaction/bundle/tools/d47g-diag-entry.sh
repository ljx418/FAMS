#!/bin/bash
# 第 47 批 D 闭环 47g · 最小诊断入口（宿主侧；必须经 d47g-heavy.sh 围栏运行）。
# 与 47f 两个入口同一纪律：四个路径参数全部必须是绝对路径，否则以 5 退出；
# --out 必须是已存在的空目录（拒绝覆盖旧回执）。
# 用法：bash d47g-diag-entry.sh --tools <工具目录> --installed <已安装态根> --increment <增补包目录> --out <已存在的空回执目录>
set -uo pipefail
tools=''; INST=''; INC=''; OUT=''
die() { local code=$1; shift; echo "REFUSE: $*" >&2; exit "$code"; }
while [[ $# -gt 0 ]]; do
  case $1 in
    --tools) tools=${2:-}; shift 2 ;;
    --installed) INST=${2:-}; shift 2 ;;
    --increment) INC=${2:-}; shift 2 ;;
    --out) OUT=${2:-}; shift 2 ;;
    *) die 2 "未知参数：$1" ;;
  esac
done
[[ -n $tools && -n $INST && -n $INC && -n $OUT ]] || die 2 "用法：--tools --installed --increment --out 必填"
for v in "$tools" "$INST" "$INC" "$OUT"; do
  [[ $v = /* ]] || die 5 "路径必须是绝对路径：$v"
  case "$v" in *..*) die 5 "路径含 .. 段：$v" ;; esac
done
[[ -d $tools && ! -L $tools ]] || die 5 "工具目录不是普通目录"
[[ -d $INST && ! -L $INST ]] || die 5 "已安装态根不是普通目录"
[[ -d $INC && ! -L $INC ]] || die 5 "增补包目录不是普通目录"
[[ -d $OUT && ! -L $OUT ]] || die 5 "回执目录不是普通目录"
if [[ -n $(ls -A "$OUT") ]]; then die 9 "回执目录非空，拒绝覆盖旧回执：$OUT"; fi
exec unshare -Urnm --fork --pid --kill-child bash "$tools/d47g-diag-isolate.sh" "$tools" "$INST" "$INC" "$OUT"
