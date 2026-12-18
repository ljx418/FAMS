#!/bin/bash
# 第 47 批 D 闭环 47f · 23 卷闭包离线安装（无临时目录、无 rm -rf、退出码与首因严格保留）。
# 信任根：整包摘要 168a155f… 写死在本脚本内，始终强制；--expect 只能追加约束，不能省略或替换。
# 写前拒绝：自洽空清单、卷名/目的路径/归档路径逃逸、祖先软链接、目标竞态、失败子进程。
# 全部 23 卷逐卷实际校验（sha256 + 字节 + 条目数，tar -t 流式列目录，不落第二份整树），最终计数必须相等。
# 链接纪律：没有任何路径白名单。三条 vendor 链接先在不可变分卷上流式核对真实原值，
#           解包后核对根内实体字节，再安全物化为根内相对引用，最后做全量无逃逸审计。
# 安装完成后写一份绑定本根的安装回执（--receipt，必须尚不存在），供增补应用器核验根身份。
# 用法：bash d47f-install23.sh --bundle <封版目录> --dest <新根> --receipt <回执文件> [--expect <追加整包摘要>]
# 退出码：0 成功；2 用法错误；3 链接契约/原值/实体不符；4 封版/清单不合规；5 目的地非法；
#         6 载荷或计数不符；7 包内径非法或物化后仍有逃逸/悬空链接；9 目标必须尚不存在。
set -uo pipefail
PINNED_BUNDLE_DIGEST='168a155f2d05c3cd55e91c7fe14e5c2f1efb2e2b021b2d752a835f638071ae8b'
PINNED_COMPONENTS=23
tools=$(cd "$(dirname "$0")" && pwd)
linkaudit="$tools/d47f-linkaudit.mjs"
layer="$tools/d47f-layer.mjs"
B=''; target=''; extra=''; receipt=''
die() { local code=$1; shift; echo "REFUSE: $*" >&2; exit "$code"; }
while [[ $# -gt 0 ]]; do
  case $1 in
    --bundle) B=${2:-}; shift 2 ;;
    --dest) target=${2:-}; shift 2 ;;
    --receipt) receipt=${2:-}; shift 2 ;;
    --expect) extra=${2:-}; shift 2 ;;
    *) die 2 "未知参数：$1" ;;
  esac
done
[[ -n $B && -n $target && -n $receipt ]] || die 2 "用法：--bundle --dest --receipt 必填"
[[ -f $linkaudit ]] || die 2 "缺少链接核验组件：$linkaudit"
[[ -f $layer ]] || die 2 "缺少层摘要组件：$layer"
[[ $B = /* && $target = /* && $receipt = /* ]] || die 5 "路径必须是绝对路径"
case "$B" in *..*) die 5 "封版目录含 .. 段" ;; esac
case "$target" in *..*) die 5 "目的地含 .. 段" ;; esac
case "$receipt" in *..*) die 5 "回执路径含 .. 段" ;; esac
[[ -d $B && ! -L $B ]] || die 5 "封版目录必须是真实目录"
[[ -d "$B/payload" && ! -L "$B/payload" ]] || die 6 "载荷目录缺失或为符号链接：$B/payload"
mf="$B/manifest/bundle.json"
[[ -f $mf && ! -L $mf ]] || die 6 "封版清单缺失或为符号链接：$mf"
[[ ! -e $target && ! -L $target ]] || die 9 "目标必须尚不存在（干净安装，拒绝覆盖）：$target"
[[ ! -e $receipt && ! -L $receipt ]] || die 9 "回执必须尚不存在（拒绝覆盖旧回执）：$receipt"
p=$(dirname "$target")
while [[ $p != / && $p != . ]]; do
  [[ ! -L $p ]] || die 5 "目的地祖先为符号链接：$p"
  [[ -d $p ]] || die 5 "目的地父目录不存在：$p"
  p=$(dirname "$p")
done
rp=$(dirname "$receipt")
[[ -d $rp && ! -L $rp ]] || die 5 "回执父目录不存在或为符号链接：$rp"
case "$target" in "$B"/*) die 5 "目标不得位于闭包内" ;; esac
case "$receipt" in "$B"/*) die 5 "回执不得位于闭包内" ;; esac
case "$receipt" in "$target"/*) die 5 "回执不得位于目标根内" ;; esac

plan=$(node -e '
const fs=require("fs"),{createHash}=require("crypto");
const [mf,pin,ncomp,extra]=process.argv.slice(1);
const j=JSON.parse(fs.readFileSync(mf,"utf8"));
const bad=(m)=>{console.error("REFUSE: "+m);process.exit(4)};
if(!Array.isArray(j.components)) bad("清单缺 components");
if(j.components.length!==Number(ncomp)) bad("卷数不符："+j.components.length+" != "+ncomp);
const safe=(s,what)=>{
  if(typeof s!=="string"||s==="") bad(what+" 为空");
  if(s.startsWith("/")||s.includes("\\")||s.split("/").some(x=>x===".."||x==="."||x==="")) bad(what+" 路径非法："+s);
  if(/[\x00-\x1F]/.test(s)) bad(what+" 含控制字符");
};
const safeDest=(s,what)=>{ if(s===".") return; safe(s,what); };
let tb=0,te=0;
for(const c of j.components){
  safe(c.tag||c.component,"卷名");
  safe(c.archive,"归档路径");
  safeDest(c.dest??".","目的路径");
  if(!/^[a-f0-9]{64}$/.test(String(c.sha256))) bad("卷摘要非法："+(c.tag||c.component));
  if(!Number.isSafeInteger(c.bytes)||c.bytes<=0) bad("卷字节非法："+(c.tag||c.component));
  if(!Number.isSafeInteger(c.entries)||c.entries<=0) bad("卷条目非法："+(c.tag||c.component));
  tb+=c.bytes; te+=c.entries;
}
if(tb!==j.totalBytes||te!==j.totalEntries) bad("汇总与逐卷之和不符");
if(tb<=0||te<=0) bad("自洽空清单");
const d=createHash("sha256").update(Buffer.from(JSON.stringify(j.components))).digest("hex");
if(d!==j.bundleDigest) bad("清单自述摘要与重算不符："+d);
if(d!==pin) bad("整包摘要与代码内固定值不符："+d+" != "+pin);
if(extra&&extra!==d) bad("整包摘要与追加约束不符："+d+" != "+extra);
process.stdout.write("T\t"+tb+"\t"+te+"\n");
for(const c of j.components) process.stdout.write([c.archive,c.sha256,c.dest||".",c.bytes,c.entries,c.tag||c.component].join("\t")+"\n");
process.stderr.write("SEAL_OK components="+j.components.length+" totalBytes="+tb+" totalEntries="+te+" bundleDigest="+d+"\n");
' "$mf" "$PINNED_BUNDLE_DIGEST" "$PINNED_COMPONENTS" "$extra") || die 4 "封版清单不合规"
[[ -n $plan ]] || die 4 "清单解析结果为空（自洽空清单）"
total_bytes=$(printf '%s\n' "$plan" | sed -n '1s/^T\t//p' | cut -f1)
total_entries=$(printf '%s\n' "$plan" | sed -n '1s/^T\t//p' | cut -f2)
[[ -n $total_bytes && -n $total_entries ]] || die 4 "清单汇总行缺失"

# —— 写前：在不可变分卷上流式核对三条 vendor 链接的真实原值（不解包） ——
node "$linkaudit" stream-check "$B" || die 3 "封版卷中的 vendor 链接原值与契约不符"

[[ ! -e $target && ! -L $target ]] || die 9 "目标在写前出现（竞态）：$target"
mkdir "$target" || die 9 "无法创建目标：$target"
[[ -d $target && ! -L $target ]] || die 9 "目标创建后不是真实目录：$target"
count=0; bytes=0; entries=0
while IFS=$'\t' read -r archive sha dest cbytes centries tag; do
  [[ -n ${archive:-} ]] || continue
  case "$archive" in /*|*..*|*\\*) die 6 "归档路径非法：$archive" ;; esac
  f="$B/$archive"
  [[ -f $f && ! -L $f ]] || die 6 "载荷缺失或为符号链接：$f"
  got=$(sha256sum "$f" | cut -d' ' -f1) || die 6 "sha256sum 失败：$f"
  [[ "$got" = "$sha" ]] || die 6 "载荷摘要不符：$archive"
  len=$(stat -c %s "$f") || die 6 "stat 失败：$f"
  [[ "$len" = "$cbytes" ]] || die 6 "载荷字节不符：$archive"
  listing=$(tar -tJf "$f") || die 6 "归档不可读：$archive"
  [[ -n $listing ]] || die 6 "归档为空：$archive"
  set +o pipefail
  printf '%s\n' "$listing" | grep -qE "(^/|\.\./)"
  esc=$?
  set -o pipefail
  [[ $esc -ne 0 ]] || die 7 "包内径非法：$archive"
  n=$(printf '%s\n' "$listing" | wc -l) || die 6 "条目计数失败：$archive"
  n=${n// /}
  [[ "$n" = "$centries" ]] || die 6 "条目数不符：$archive got=$n want=$centries"
  case "$dest" in /*|*..*|*\\*) die 6 "目的路径非法：$dest" ;; esac
  if [[ $dest == "." ]]; then d="$target"; else d="$target/$dest"; fi
  q=$d
  while [[ $q != "$target" && $q != / ]]; do
    [[ ! -L $q ]] || die 7 "目的路径祖先为符号链接：$q"
    q=$(dirname "$q")
  done
  if [[ ! -d $d ]]; then mkdir -p "$d" || die 6 "无法创建目的目录：$d"; fi
  [[ -d $d && ! -L $d ]] || die 6 "目的目录不是真实目录：$d"
  # 封版 23 卷全部 88934 条目的属主均为 uid/gid 1000（见 receipts/archive-meta.json）。
  # 在 unshare 用户命名空间内只有 uid 0 被映射，tar 默认 --same-owner 的 chown 必然失败
  # （首次 U3 实测首因：Cannot change ownership to uid 1000, gid 1000）。
  # 属主不属于任何层摘要、链接契约或账本核对口径；权限位仍按归档原样恢复，不新增任何能力。
  if ! tar --no-same-owner -C "$d" -xJf "$f"; then die 6 "解包失败：$archive"; fi
  count=$((count + 1)); bytes=$((bytes + cbytes)); entries=$((entries + centries))
  echo "INSTALLED $archive -> $dest bytes=$cbytes entries=$centries tag=$tag"
done < <(printf '%s\n' "$plan" | tail -n +2)

# —— 写后：核对根内实体 → 安全物化为根内相对引用 → 全量无逃逸审计（无白名单） ——
audit=$(node "$linkaudit" apply "$target") || die 7 "vendor 链接物化或全量无逃逸审计失败"

[[ $count -eq $PINNED_COMPONENTS ]] || die 6 "实际安装卷数不符：$count != $PINNED_COMPONENTS"
[[ $bytes -eq $total_bytes ]] || die 6 "累计字节不符：$bytes != $total_bytes"
[[ $entries -eq $total_entries ]] || die 6 "累计条目不符：$entries != $total_entries"

# —— 根身份回执：绑定本根真实路径、封版摘要、计数与 build.ready 层摘要 ——
cline=$(node "$layer" "$target/build.ready") || die 6 "无法计算 build.ready 层摘要"
top=$(ls -A "$target" | LC_ALL=C sort | tr '\n' ',')
node -e '
const fs=require("fs");
const [file,rootReal,bundleDigest,archives,payloadBytes,entries,auditJson,clineJson,top]=process.argv.slice(1);
const audit=JSON.parse(auditJson); const cl=JSON.parse(clineJson);
const doc={phase:"d47f-install23", rootRealpath:rootReal, bundleDigest, archives:Number(archives),
  payloadBytes:Number(payloadBytes), entries:Number(entries),
  links:audit.links, escaping:audit.escaping,
  buildReadyDigest:cl.digest, buildReadyFiles:cl.files, buildReadyBytes:cl.bytes,
  topLevel:top.split(",").filter(s=>s!=="")};
fs.writeFileSync(file, JSON.stringify(doc,null,2)+"\n", {flag:"wx"});
' "$receipt" "$(readlink -f "$target")" "$PINNED_BUNDLE_DIGEST" "$count" "$bytes" "$entries" "$audit" "$cline" "$top" \
  || die 6 "无法写入安装回执（拒绝覆盖）：$receipt"
echo "INSTALL_OK root=$target archives=$count payloadBytes=$bytes entries=$entries links=materialized audit=no-escape receipt=$receipt"
