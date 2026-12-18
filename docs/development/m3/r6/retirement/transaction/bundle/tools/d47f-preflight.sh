#!/bin/bash
# 第 47 批 D 闭环 47f · 实测前前置检查（只读 + 一个易失 tmpfs 探针）。
# 用法：bash d47f-preflight.sh --tools <工具目录> --bundle <封版目录> --increment <增补包目录> --out <回执文件，必须尚不存在>
# 退出码：0 通过；2 用法错误；9 前置项不满足。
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
[[ -n $tools && -n $B && -n $INC && -n $OUT ]] || die 2 "用法：--tools --bundle --increment --out 必填"
for v in "$tools" "$B" "$INC" "$OUT"; do
  [[ $v = /* ]] || die 2 "路径必须是绝对路径：$v"
  case "$v" in *..*) die 2 "路径含 .. 段：$v" ;; esac
done
[[ -d $tools && ! -L $tools ]] || die 9 "工具目录不是普通目录"
[[ -d $B && ! -L $B ]] || die 9 "封版目录不是普通目录"
[[ -d $INC && ! -L $INC ]] || die 9 "增补包目录不是普通目录"
[[ ! -e $OUT && ! -L $OUT ]] || die 9 "回执必须尚不存在：$OUT"

mem_kb=$(awk '/MemAvailable/{print $2}' /proc/meminfo)
[[ ${mem_kb:-0} -ge 6291456 ]] || die 9 "MemAvailable 不足 6 GiB：$mem_kb KiB"
awk '$2=="tmpfs"{found=1} END{exit found?0:1}' /proc/filesystems || die 9 '/proc/filesystems 不含 tmpfs'
avail_kb=$(df -k / | tail -1 | awk '{print $4}')
[[ ${avail_kb:-0} -ge 1048576 ]] || die 9 "根分区可用不足 1 GiB：$avail_kb KiB"
d_kb=$(du -sk "$(dirname "$B")" | cut -f1)
[[ ${d_kb:-0} -le 2621440 ]] || die 9 "总 D 磁盘超过 2.5 GiB：$d_kb KiB"

cmds=''
for c in unshare systemd-run flock taskset tar sha256sum node patch; do
  p=$(command -v "$c") || die 9 "缺少外部命令：$c"
  [[ $p = /* ]] || die 9 "外部命令路径非绝对：$c -> $p"
  cmds="$cmds$c=$p;"
done
node_ver=$(node -p 'process.versions.node')
node_major=${node_ver%%.*}
[[ ${node_major:-0} -ge 22 ]] || die 9 "node 版本不足 22：$node_ver"
tar_ver=$(tar --version | head -1)

# —— 唯一 unit：本进程所在 unit 必须是当前唯一在跑的 d47f 重项 ——
cg=$(sed -n 's/^0:://p' /proc/self/cgroup)
unit=${cg##*/}
unit=${unit%.service}
running=$(systemctl --user list-units --state=running --plain --no-legend 'fams-d47f-*' 2>/dev/null | awk '{print $1}' | grep -c . || true)
[[ ${running:-0} -eq 1 ]] || die 9 "同时存在多个 d47f 重项 unit：$running"
[[ $unit == fams-d47f-* ]] || die 9 "无法确认自身 unit：$unit"

# —— 子进程继承内存硬限 ——
cginfo=$(sh -c "node '$tools/d47f-cgroup-probe.mjs'") || die 9 'cgroup 探针失败'
m_max=$(printf '%s' "$cginfo" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).memoryMax))')
s_max=$(printf '%s' "$cginfo" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).memorySwapMax))')
p_max=$(printf '%s' "$cginfo" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).pidsMax))')
c_max=$(printf '%s' "$cginfo" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).cpuMax))')
[[ $m_max = 4294967296 ]] || die 9 "子进程未继承 MemoryMax=4G：$m_max"
[[ $s_max = 0 ]] || die 9 "子进程未继承 MemorySwapMax=0：$s_max"
[[ $p_max = 192 ]] || die 9 "子进程未继承 TasksMax=192：$p_max"
[[ $c_max == 200000* ]] || die 9 "子进程未继承 CPUQuota=200%：$c_max"

# —— tmpfs 类型/挂载/限额探针（独立命名空间内，全部卸载） ——
tmpfs_out=$(unshare -Urnm --fork --pid --kill-child bash "$tools/d47f-tmpfs-probe.sh" 1792m 200000 2>&1)
tmpfs_rc=$?
printf '%s\n' "$tmpfs_out"
[[ $tmpfs_rc -eq 0 ]] || die 9 "tmpfs 探针失败 rc=$tmpfs_rc"

# —— 封版与增补包身份 ——
bundle_ok=$(node -e '
const fs=require("fs"),{createHash}=require("crypto");
const j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
const d=createHash("sha256").update(Buffer.from(JSON.stringify(j.components))).digest("hex");
process.stdout.write(d+" "+j.components.length+" "+j.totalBytes+" "+j.totalEntries);
' "$B/manifest/bundle.json") || die 9 '封版清单不可读'
pkg_ok=$(node -e '
const fs=require("fs"),{createHash}=require("crypto");
const sha=(p)=>createHash("sha256").update(fs.readFileSync(p)).digest("hex");
process.stdout.write(sha(process.argv[1]+"/manifest.json")+" "+sha(process.argv[1]+"/files.txt"));
' "$INC") || die 9 '增补包不可读'
contract_sha=$(sha256sum "$tools/d47f-contract.mjs" | cut -d' ' -f1)

node -e '
const fs=require("fs");
const [out,mem,avail,d,cmds,nodeVer,tarVer,unit,cgJson,tmpfs,bundle,pkg,contractSha]=process.argv.slice(1);
const doc={phase:"d47f-preflight", ok:true,
  memAvailableKiB:Number(mem), rootAvailKiB:Number(avail), dDiskKiB:Number(d),
  commands:cmds, nodeVersion:nodeVer, tarVersion:tarVer,
  unit, cgroup:JSON.parse(cgJson), tmpfsProbe:tmpfs,
  bundle:bundle.split(" "), package:pkg.split(" "), contractSha256:contractSha};
fs.writeFileSync(out, JSON.stringify(doc,null,2)+"\n", {flag:"wx"});
console.log(JSON.stringify({phase:doc.phase, ok:true, memAvailableKiB:doc.memAvailableKiB, unit, tmpfs:tmpfs.split("\n").pop()}));
' "$OUT" "$mem_kb" "$avail_kb" "$d_kb" "$cmds" "$node_ver" "$tar_ver" "$unit" "$cginfo" "$tmpfs_out" "$bundle_ok" "$pkg_ok" "$contract_sha" \
  || die 9 '无法写入前置回执'
