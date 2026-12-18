#!/bin/bash
# 第 47 批 D 闭环 47f · 带 UID1000 实际条目的同命名空间小样本验证（宿主侧入口，必须经 d47f-heavy.sh 围栏）。
# 目的：在与正式验收同种的 unshare 用户/挂载/PID 命名空间内，验证「以当前隔离安装者解包」
#       （tar --no-same-owner，权限位按归档原样恢复）确实可行，且不新增任何能力。
# 全部写入只在本次私有 tmpfs、--work 参考目录与 --out 回执目录内；退出前全部卸载并核实。
# 用法：bash d47f-tar-sample.sh --tools <工具目录> --bundle <封版目录> --work <空目录或不存在> --out <回执目录，必须不存在>
set -uo pipefail
set -o noclobber
TOOLS=''; B=''; WORK=''; OUT=''
die() { local code=$1; shift; echo "REFUSE: $*" >&2; exit "$code"; }
while [[ $# -gt 0 ]]; do
  case $1 in
    --tools) TOOLS=${2:-}; shift 2 ;;
    --bundle) B=${2:-}; shift 2 ;;
    --work) WORK=${2:-}; shift 2 ;;
    --out) OUT=${2:-}; shift 2 ;;
    *) die 2 "未知参数：$1" ;;
  esac
done
[[ -n $TOOLS && -n $B && -n $WORK && -n $OUT ]] || die 2 '用法：--tools --bundle --work --out 必填'
for v in "$TOOLS" "$B" "$WORK" "$OUT"; do
  [[ $v = /* ]] || die 5 "路径必须是绝对路径：$v"
  case "$v" in *..*) die 5 "路径含 .. 段：$v" ;; esac
done
[[ -d $TOOLS && ! -L $TOOLS ]] || die 5 '工具目录不是普通目录'
[[ -d $B && ! -L $B ]] || die 5 '封版目录不是普通目录'
[[ ! -e $OUT && ! -L $OUT ]] || die 9 "回执目录必须尚不存在：$OUT"
if [[ -e $WORK ]]; then
  [[ -d $WORK && ! -L $WORK ]] || die 5 '工作目录不是普通目录'
  [[ -z $(ls -A "$WORK") ]] || die 9 "工作目录必须为空：$WORK"
else
  mkdir "$WORK" || die 9 "无法创建工作目录：$WORK"
fi
mkdir "$OUT" || die 9 "无法创建回执目录：$OUT"
for f in d47f-tar-ns-inner.sh d47f-tree-meta.mjs d47f-tar-sample-compare.mjs; do
  [[ -f $TOOLS/$f ]] || die 2 "缺少同目录组件：$f"
done

# —— 1. 命名空间内小样本解包 ——
unshare -Urnm --fork --pid --kill-child bash "$TOOLS/d47f-tar-ns-inner.sh" "$TOOLS" "$B" "$OUT"
ns_rc=$?
[[ $ns_rc -eq 0 ]] || die "$ns_rc" "命名空间小样本失败 rc=$ns_rc"

# —— 2. 宿主参考解包（同一归档、同一成员集合；仅用于内容与权限对照） ——
A="$B/payload/candidate.tar.xz"
BD="$B/payload/deps-backend-0.tar.xz"
mkdir "$WORK/ref-a" "$WORK/ref-b" || die 9 '无法创建参考目录'
tar --numeric-owner -p -C "$WORK/ref-a" -xJf "$A" > "$WORK/ref-a.log" 2>&1
rc=$?
[[ $rc -eq 0 ]] || { cat "$WORK/ref-a.log" >&2; die 6 "宿主参考解包 A 失败 rc=$rc"; }
mapfile -t MEMBERS < "$OUT/ns-b-members.txt"
[[ ${#MEMBERS[@]} -ge 1 ]] || die 6 '符号链接成员清单为空'
tar --numeric-owner -p -C "$WORK/ref-b" -xJf "$BD" -- "${MEMBERS[@]}" > "$WORK/ref-b.log" 2>&1
rc=$?
[[ $rc -eq 0 ]] || { cat "$WORK/ref-b.log" >&2; die 6 "宿主参考解包 B 失败 rc=$rc"; }
node "$TOOLS/d47f-tree-meta.mjs" "$WORK/ref-a" "$OUT/ref-a-meta.json" || die 6 '生成参考 A 元数据失败'
node "$TOOLS/d47f-tree-meta.mjs" "$WORK/ref-b" "$OUT/ref-b-meta.json" || die 6 '生成参考 B 元数据失败'

# —— 3. 三方比对 ——
node "$TOOLS/d47f-tar-sample-compare.mjs" \
  --archive-a "$A" --ns-a "$OUT/ns-a-meta.json" --ref-a "$OUT/ref-a-meta.json" \
  --archive-b "$BD" --ns-b "$OUT/ns-b-meta.json" --ref-b "$OUT/ref-b-meta.json" \
  --members "$OUT/ns-b-members.txt" --neg "$OUT/ns-neg.txt" --identity "$OUT/ns-identity.json" \
  --out "$OUT/tar-sample.json" || die 6 '小样本三方比对失败'
echo "TAR_SAMPLE_OK out=$OUT"
exit 0
