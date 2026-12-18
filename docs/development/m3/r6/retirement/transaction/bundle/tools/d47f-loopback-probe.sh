#!/bin/bash
# 第 47 批 D 闭环 47f · 回环探针小样本（宿主侧入口，必须经 d47f-heavy.sh 围栏）。
# 目的：复现 r3 的启动探针首错（新网络命名空间里回环默认 DOWN → fetch failed 且非 ECONNREFUSED），
#       并验证「只启用私有 lo、无其它网卡、无外联」之后本地回环探活成立。
# 用法：bash d47f-loopback-probe.sh --tools <工具目录> --out <回执目录，必须不存在>
set -uo pipefail
set -o noclobber
TOOLS=''; OUT=''
die() { local code=$1; shift; echo "REFUSE: $*" >&2; exit "$code"; }
while [[ $# -gt 0 ]]; do
  case $1 in
    --tools) TOOLS=${2:-}; shift 2 ;;
    --out) OUT=${2:-}; shift 2 ;;
    *) die 2 "未知参数：$1" ;;
  esac
done
[[ -n $TOOLS && -n $OUT ]] || die 2 '用法：--tools --out 必填'
for v in "$TOOLS" "$OUT"; do
  [[ $v = /* ]] || die 5 "路径必须是绝对路径：$v"
  case "$v" in *..*) die 5 "路径含 .. 段：$v" ;; esac
done
[[ -d $TOOLS && ! -L $TOOLS ]] || die 5 '工具目录不是普通目录'
[[ ! -e $OUT && ! -L $OUT ]] || die 9 "回执目录必须尚不存在：$OUT"
for f in d47f-loopback-inner.sh d47f-loopback-check.mjs; do
  [[ -f $TOOLS/$f ]] || die 2 "缺少同目录组件：$f"
done
mkdir "$OUT" || die 9 "无法创建回执目录：$OUT"
unshare -Urnm --fork --pid --kill-child bash "$TOOLS/d47f-loopback-inner.sh" "$TOOLS" "$OUT"
rc=$?
[[ $rc -eq 0 ]] || die "$rc" "回环探针小样本失败 rc=$rc"
node -e '
const fs=require("fs");
const down=JSON.parse(fs.readFileSync(process.argv[1]+"/loopback-down.json","utf8"));
const up=JSON.parse(fs.readFileSync(process.argv[1]+"/loopback-up.json","utf8"));
const doc={phase:"d47f-loopback-probe", ok: down.ok===true && up.ok===true,
  down:{listen:down.listen, fetch:down.fetch, note:down.note},
  up:{listen:up.listen, fetch:up.fetch, closedPort:up.closedPort, external:up.external, problems:up.problems}};
fs.writeFileSync(process.argv[1]+"/loopback-probe.json", JSON.stringify(doc,null,2)+"\n", {flag:"wx"});
console.log(JSON.stringify({phase:doc.phase, ok:doc.ok, downFetch:down.fetch, upStatus:up.fetch.status, closedPortCode:up.closedPort.causeCode, externalOk:up.external.ok}));
process.exit(doc.ok?0:4);
' "$OUT" || die 4 '回环探针汇总未通过'
echo "LOOPBACK_PROBE_OK out=$OUT"
exit 0
