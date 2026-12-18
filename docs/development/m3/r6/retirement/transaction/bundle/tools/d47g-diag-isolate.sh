#!/bin/bash
# 第 47 批 D 闭环 47g · 最小诊断内层（在 unshare 新 user/mount/pid 命名空间内运行）。
# 与 47f 两工作流复验内层同一围栏、同一命名空间与 tmpfs 口径；本轮不做安装、不做装配、不做全量回归。
# 唯一目的：解释同花顺 POST reconcile 的 status:blocked 与 run 确认后的 completed 为何并存，
# 并取出完成后的报告/草案/执行边界/行情来源等关键项。只读已安装态 + 增补覆盖层，逐字节同版。
set -uo pipefail
set -o noclobber
TOOLS=$1; INSTALLED=$2; INC=$3; OUT=$4
die() { local code=$1; shift; echo "REFUSE: $*" >&2; exit "$code"; }
UNMOUNTED=0
SRV=''
SRV_RC=NA
SRV_TERM_OK=NA

mounted() { awk -v m="$1" '$5==m {f=1} END{exit f?0:1}' /proc/self/mountinfo; }
proc_state() { sed -n 's/^.*) \([A-Z]\).*/\1/p' "/proc/$1/stat" 2>/dev/null; }
alive() { local pid=$1 s; kill -0 "$pid" 2>/dev/null || return 1; s=$(proc_state "$pid") || return 1; [ -n "$s" ] && [ "$s" != Z ]; }
mp_opts() { awk -v m="$1" '$5==m {print $6; f=1} END{exit f?0:1}' /proc/self/mountinfo; }
same_id() { local a b; a=$(stat -c %d:%i "$1") || return 1; b=$(stat -c %d:%i "$2") || return 1; [ "$a" = "$b" ]; }

terminate_server() {
  local pid=$SRV i=0 wrc=0
  if [ -z "$pid" ]; then return 0; fi
  if alive "$pid"; then
    if kill -TERM "$pid" 2>/dev/null; then SRV_TERM_OK=1; else SRV_TERM_OK=0; echo "CLEANUP: TERM 发送失败 pid=$pid" >&2; fi
    while alive "$pid"; do
      i=$((i + 1))
      if [ "$i" -gt 100 ]; then
        kill -KILL "$pid" 2>/dev/null || echo "CLEANUP: KILL 发送失败 pid=$pid" >&2
        SRV_TERM_OK=0
        echo "CLEANUP: 后端在 20 秒内未响应 TERM，已 KILL pid=$pid" >&2
        break
      fi
      sleep 0.2
    done
  else
    SRV_TERM_OK=0
  fi
  wait "$pid"
  wrc=$?
  SRV_RC=$wrc
  SRV=''
  if alive "$pid"; then echo "CLEANUP: 后端进程在 wait 之后仍存活 pid=$pid" >&2; return 1; fi
  return 0
}

cleanup() {
  local rc=$?
  if [ -n "$SRV" ]; then
    terminate_server
    echo "CLEANUP: 退出路径上已终止后端 srv_rc=$SRV_RC term_ok=$SRV_TERM_OK" >&2
  fi
  if [ "$UNMOUNTED" = 0 ]; then
    cd / 2>/dev/null || true
    if [ -r /proc/self/mountinfo ]; then
      local mp u
      for mp in /tmp/root/C/backend/dist /tmp/root /tmp/out /tmp/inc /tmp/f /tmp/tools /tmp; do
        if mounted "$mp"; then
          u=0
          umount "$mp" 2>/dev/null || u=$?
          if [ "$u" -ne 0 ]; then echo "UNMOUNT_ON_EXIT_FAILED mp=$mp rc=$u exitRc=$rc" >&2; fi
        fi
      done
    fi
  fi
}
trap cleanup EXIT

step() {
  local name=$1; shift
  local log="/tmp/out/stage-$name.txt"
  local rc=0
  "$@" > "$log" 2>&1
  rc=$?
  cat "$log" || die 9 "无法输出阶段日志：$name"
  if [ "$rc" -ne 0 ]; then
    echo "WF_ACCEPTANCE_FAILED stage=$name rc=$rc" >&2
    exit "$rc"
  fi
}


# —— 0. 身份、命名空间与 tmpfs（与正式空根验收逐项相同） ——
uidmap=$(cat /proc/self/uid_map) || die 9 '无法读取 uid_map'
gidmap=$(cat /proc/self/gid_map) || die 9 '无法读取 gid_map'
[[ $uidmap =~ ^[[:space:]]*0[[:space:]]+[0-9]+[[:space:]]+1[[:space:]]*$ ]] || die 9 "uid_map 非单一映射（不得新增 uid 映射）：$uidmap"
[[ $gidmap =~ ^[[:space:]]*0[[:space:]]+[0-9]+[[:space:]]+1[[:space:]]*$ ]] || die 9 "gid_map 非单一映射（不得新增 gid 映射）：$gidmap"
[[ $(id -u) = 0 && $(id -g) = 0 ]] || die 9 '命名空间内身份不是 0/0'
base_tmp=$(awk '$5 ~ /^\/tmp/ {print $5}' /proc/self/mountinfo | LC_ALL=C sort) || die 9 '无法读取 /tmp 挂载基线'

mount -t proc proc /proc || die 9 '挂载 /proc 失败'
pt=$(stat -f -c %T /proc) || die 9 'stat -f /proc 失败'
[[ $pt = proc ]] || die 9 "/proc 不是 proc：$pt"

mount -t tmpfs -o size=1792m,nr_inodes=200000,mode=0755,nosuid,nodev tmpfs /tmp || die 9 '挂载 tmpfs 失败'
t=$(stat -f -c %T /tmp) || die 9 'stat -f /tmp 失败'
[[ $t = tmpfs ]] || die 9 "工作 tmpfs 不是 tmpfs：$t"
cap=$(( $(stat -f -c %b /tmp) * $(stat -f -c %S /tmp) )) || die 9 '无法计算 tmpfs 容量'
[[ $cap -eq 1879048192 ]] || die 9 "tmpfs 容量不是严格 1792 MiB（1879048192 字节）：$cap"
ino=$(stat -f -c %c /tmp) || die 9 '无法读取 inode 限额'
[[ $ino -ge 120000 ]] || die 9 "tmpfs inode 限额不足：$ino"
devs=$(cut -d: -f1 /proc/net/dev | tail -n +3 | tr -d '[:space:]') || die 9 '无法读取网卡'
[[ $devs = lo ]] || die 9 "命名空间内存在 lo 以外的网卡：$devs"
ip link set lo up || die 9 '无法启用回环网卡'
lo_flags=$(ip -o link show lo | sed -n 's/^[^<]*<\([^>]*\)>.*/\1/p') || die 9 '无法读取 lo 标志'
[[ $lo_flags == *UP* ]] || die 9 "回环网卡未启用：$lo_flags"
routes=$(tail -n +2 /proc/net/route | grep -c 00000000) || routes=0
[[ $routes = 0 ]] || die 9 '存在默认路由（未禁网）'

mkdir -p /tmp/tools /tmp/f /tmp/inc /tmp/out /tmp/boot /tmp/ov /tmp/root || die 9 '创建工作目录失败'
mount --bind "$TOOLS" /tmp/tools || die 9 '绑定 tools 失败'
mount -o remount,bind,ro /tmp/tools || die 9 'tools 只读重挂失败'
mount --bind "$INSTALLED" /tmp/f || die 9 '绑定已安装态失败'
mount -o remount,bind,ro /tmp/f || die 9 '已安装态只读重挂失败'
mount --bind "$INC" /tmp/inc || die 9 '绑定 increment 失败'
mount -o remount,bind,ro /tmp/inc || die 9 'increment 只读重挂失败'
mount --bind "$OUT" /tmp/out || die 9 '绑定 out 失败'
for mp in /tmp/tools /tmp/f /tmp/inc; do
  o=$(mp_opts "$mp") || die 9 "mountinfo 中找不到挂载点：$mp"
  [[ $o == *ro* ]] || die 9 "挂载点不是只读：$mp opts=$o"
done
o=$(mp_opts /tmp/out) || die 9 'mountinfo 中找不到 /tmp/out'
[[ $o == *rw* ]] || die 9 "/tmp/out 不是可写：$o"
same_id /tmp/tools "$TOOLS" || die 9 'tools 绑定身份与宿主路径不符'
same_id /tmp/f "$INSTALLED" || die 9 '已安装态绑定身份与宿主路径不符'
same_id /tmp/inc "$INC" || die 9 'increment 绑定身份与宿主路径不符'
same_id /tmp/out "$OUT" || die 9 'out 绑定身份与宿主路径不符'
for d in /tmp/tools /tmp/f /tmp/inc; do
  if ( : > "$d/.d47f-ro-probe" ) 2>/dev/null; then die 9 "只读挂载竟然可写：$d"; fi
done


# —— 1. 单元内校验外部命令与增补包身份（本轮不安装、不装配、不重封、不全包解压） ——
cmdline=''
for c in tar sha256sum node patch ip mount umount stat awk sleep readlink cp; do
  p=$(command -v "$c") || die 9 "缺少外部命令：$c"
  [[ $p = /* ]] || die 9 "外部命令路径非绝对：$c -> $p"
  cmdline="$cmdline$c=$p;"
done
node_ver=$(node -p 'process.versions.node') || die 9 '无法读取 node 版本'
pkg_id=$(node -e '
const fs=require("fs"),{createHash}=require("crypto");
const sha=(p)=>createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const j=JSON.parse(fs.readFileSync("/tmp/inc/manifest.json","utf8"));
process.stdout.write([sha("/tmp/inc/manifest.json"), sha("/tmp/inc/files.txt"), j.entries.length, j.pins.bundleDigest].join(" "));
') || die 9 '增补包身份校验失败'
set -- $pkg_id
[[ $1 = 33c8f332c6772fd2ef582f8c42e68b0fb1cbb3d5b613cc9d6a46d36e73039fad ]] || die 9 "增补包 manifest 摘要不符：$1"
[[ $2 = 3db8706a483c5d52a39670966b84ff6614a2cd8921cd85b9da9a203e96b8c740 ]] || die 9 "增补包 files.txt 摘要不符：$2"
[[ $3 = 19 ]] || die 9 "增补包条目数不符：$3"
[[ $4 = 168a155f2d05c3cd55e91c7fe14e5c2f1efb2e2b021b2d752a835f638071ae8b ]] || die 9 "增补包钉死的封版摘要不符：$4"
installed_ready=$(node /tmp/tools/d47f-layer.mjs /tmp/f/build.ready) || die 9 '无法计算已安装态 build.ready 层摘要'
installed_digest=$(printf '%s' "$installed_ready" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).digest))')
[[ $installed_digest = dc31947edd9ef69f228b7740beb8c40feaa1e74bb45b3142c59505e1d64f597b ]] || die 9 "已安装态不是 47f 增补前的 C 层：$installed_digest"
printf '%s\n' "{\"phase\":\"d47g-unit-identity\",\"ok\":true,\"commands\":\"$cmdline\",\"node\":\"$node_ver\",\"uidMap\":\"$(printf '%s' "$uidmap" | tr -s ' ')\",\"tmpfsCapacityBytes\":$cap,\"tmpfsInodes\":$ino,\"baseTmpMounts\":\"$(printf '%s' "$base_tmp" | tr '\n' ';')\",\"increment\":\"$pkg_id\",\"installedBuildReadyDigest\":\"$installed_digest\"}" > /tmp/out/unit-identity.json || die 9 '写入单元身份回执失败'

# —— 2. 覆盖层：只读已安装态为 lower、增补包 payload/root 为 upper，得到与交付版逐字节相同的根 ——
# 不复制整树、不写已安装态：lower 为只读绑定，upper 位于本单元 tmpfs。
mkdir -p /tmp/ov/up /tmp/ov/wk || die 9 '创建覆盖层目录失败'
cp -a /tmp/inc/payload/root/. /tmp/ov/up/ || die 9 '铺设增补覆盖层失败'
[[ -f /tmp/ov/up/build.ready/phase-read-manifest.json ]] || die 9 "覆盖层缺少新增文件 phase-read-manifest.json"
mount -t overlay overlay -o lowerdir=/tmp/f,upperdir=/tmp/ov/up,workdir=/tmp/ov/wk /tmp/root \
  || mount -t overlay overlay -o lowerdir=/tmp/f,upperdir=/tmp/ov/up,workdir=/tmp/ov/wk,userxattr /tmp/root \
  || die 9 '挂载覆盖层失败'
ov_fstype=$(stat -f -c %T /tmp/root) || die 9 'stat -f /tmp/root 失败'
[[ -d /tmp/root/C/backend && -d /tmp/root/build.ready && -d /tmp/root/node_modules ]] || die 9 "覆盖层根结构不完整"

# —— 2b. vendor 链接根内物化（与 47f 安装器同一契约工具；只写覆盖层 upper，不写已安装态） ——
step linkapply node /tmp/tools/d47f-linkaudit.mjs apply /tmp/root
step linkaudit node /tmp/tools/d47f-linkaudit.mjs audit /tmp/root

# —— 3. 同版证明：16 项根侧增补逐项 before/after + 关键层摘要（独立于源码重算） ——
step overlayverify node /tmp/tools/d47g-overlay-verify.mjs --installed /tmp/f --root /tmp/root --increment /tmp/inc --out /tmp/out/overlay-verify.json
[[ -f /tmp/out/overlay-verify.json ]] || die 9 '同版证明未产出回执'

# —— 6. 合成种子 + 从全新根离线启动 ——
R=/tmp/root
mount --rbind "$R/build.ready" "$R/C/backend/dist" || die 9 'rbind C dist 失败'
da=$(stat -c %d "$R/build.ready") || die 9 'stat build.ready 失败'
db=$(stat -c %d "$R/C/backend/dist") || die 9 'stat C dist 失败'
[[ $da = "$db" ]] || die 9 'C dist 未指向 build.ready'
boot_index=$(sha256sum "$R/C/backend/dist/index.js" | cut -d' ' -f1) || die 9 '无法计算 index.js 摘要'
boot_plan=$(sha256sum "$R/C/backend/dist/services/trade-ledger/planExecutionService.js" | cut -d' ' -f1) || die 9 '无法计算 planExecutionService.js 摘要'
PORT=18099
DB=/tmp/boot/test.db
HOLD=d47f-wf-hold
cd "$R/C/backend" || die 9 'cd 到 C/backend 失败'
env -i HOME=/tmp PATH=/usr/bin:/bin DATABASE_URL="file:$DB" FAMS_SQLITE_DATABASE_PATH="$DB" \
  PRISMA_HIDE_UPDATE_MESSAGE=1 CHECKPOINT_DISABLE=1 \
  /usr/bin/node "$R/node_modules/prisma/build/index.js" db push --skip-generate > /tmp/boot/push.log 2>&1
push_rc=$?
if [ "$push_rc" -ne 0 ]; then
  tail -n 30 /tmp/boot/push.log >&2
  echo "WF_ACCEPTANCE_FAILED stage=dbpush rc=$push_rc" >&2
  exit "$push_rc"
fi
[[ -s $DB ]] || die 9 '数据库初始化后为空'
push_sha=$(sha256sum "$DB" | cut -d' ' -f1) || die 9 '无法计算数据库摘要'
step seed env -i HOME=/tmp PATH=/usr/bin:/bin DATABASE_URL="file:$DB" FAMS_SQLITE_DATABASE_PATH="$DB" \
  FAMS_PLATFORM_CANDIDATE=1 FAMS_RESEARCH_SANDBOX=platform-candidate-v1 \
  PRISMA_HIDE_UPDATE_MESSAGE=1 CHECKPOINT_DISABLE=1 \
  D47F_ROOT="$R" D47F_OUT=/tmp/out D47F_HOLD="$HOLD" \
  /usr/bin/node "$R/node_modules/tsx/dist/cli.mjs" /tmp/tools/d47f-wf-seed.mjs
[[ -f /tmp/out/wf-seed.json ]] || die 9 '合成种子未产出回执'
backup_json=$(env -i HOME=/tmp PATH=/usr/bin:/bin DATABASE_URL="file:$DB" FAMS_SQLITE_DATABASE_PATH="$DB" \
  FAMS_PLATFORM_CANDIDATE=1 FAMS_RESEARCH_SANDBOX=platform-candidate-v1 \
  node /tmp/tools/d47f-boot-backup.mjs "$R/C/backend/dist/services/runtime/sqliteBackupService.js" "$DB" /tmp/boot/backups)
backup_rc=$?
if [ "$backup_rc" -ne 0 ]; then echo "WF_ACCEPTANCE_FAILED stage=backup rc=$backup_rc" >&2; exit "$backup_rc"; fi
env -i HOME=/tmp PATH=/usr/bin:/bin DATABASE_URL="file:$DB" FAMS_SQLITE_DATABASE_PATH="$DB" \
  FAMS_PLATFORM_CANDIDATE=1 FAMS_RESEARCH_SANDBOX=platform-candidate-v1 \
  FAMS_BIND_HOST=127.0.0.1 FAMS_FACTSET_SCHEDULER_ENABLED=false \
  FAMS_DAILY_REVIEW_SCHEDULER_ENABLED=false FAMS_ALIPAY_RESEARCH_SCHEDULER_ENABLED=false \
  FAMS_BROKER_REVIEW_REMINDER_ENABLED=false FAMS_INDUSTRY_CROWDING_BACKFILL_ENABLED=false \
  DLV3_GATE9B_SHADOW_SCHEDULER_ENABLED=false FAMS_SQLITE_BACKUP_ENABLED=false \
  FAMS_DAILY_REVIEW_LLM_ENABLED=false FAMS_MCP_HTTP_ENABLED=false \
  FAMS_ENVIRONMENT=development PORT=$PORT \
  /usr/bin/node ../scripts/fams-platform-backend.mjs dist/index.js > /tmp/boot/server.log 2>&1 &
SRV=$!
[[ -n "$SRV" && "$SRV" -gt 0 ]] || die 9 '无法启动后端进程'
probe_json=$(node /tmp/tools/d47f-boot-probe.mjs --base "http://127.0.0.1:$PORT" --pid "$SRV" --log /tmp/boot/server.log --timeout 45000 2>/tmp/boot/probe.err)
probe_rc=$?
srv_cwd=NA; srv_exe=NA
if [ "$probe_rc" -eq 0 ]; then
  srv_cwd=$(readlink "/proc/$SRV/cwd") || die 9 '无法读取后端工作目录'
  srv_exe=$(readlink "/proc/$SRV/exe") || die 9 '无法读取后端可执行文件'
  [[ $srv_cwd == "$R/C/backend" ]] || die 9 "后端工作目录不在新根：$srv_cwd"
  [[ $srv_exe == /usr/bin/node ]] || die 9 "后端可执行文件异常：$srv_exe"
fi


# —— 7. 最小诊断：只查原因与关键项（不复跑全量、不复跑 r5、不复跑 wf-r1、不接生产、不伪造资格） ——
diag_rc=NA
if [ "$probe_rc" -eq 0 ]; then
  diag_json=$(node /tmp/tools/d47g-diag-verify.mjs --base "http://127.0.0.1:$PORT" --db "$DB" --out /tmp/out --root "$R" --hold "$HOLD" 2>/tmp/boot/diag.err)
  diag_rc=$?
  if [ -s /tmp/boot/diag.err ]; then cat /tmp/boot/diag.err >&2; fi
  if [ -n "$diag_json" ]; then echo "$diag_json"; fi
else
  echo 'DIAG_SKIPPED: 启动探针未通过，最小诊断未执行' >&2
fi

terminate_server
term_rc=$?
boot_ok=0
if [ "$probe_rc" -eq 0 ] && [ "$term_rc" -eq 0 ] && { [ "$SRV_RC" = 0 ] || [ "$SRV_RC" = 143 ]; }; then boot_ok=1; fi
node -e '
const fs=require("fs");
const [file,ok,index,plan,db,cwd,exe,probe,err,logfile,backup,srvRc,termOk,termRc]=process.argv.slice(1);
let bk=null; try{ bk=JSON.parse(backup) }catch{}
let p=null; try{ p=JSON.parse(probe) }catch{}
let e=null; try{ e=fs.readFileSync(err,"utf8").trim() }catch{}
let tail=""; try{ tail=fs.readFileSync(logfile,"utf8").split("\n").slice(-40).join("\n") }catch{}
fs.writeFileSync(file, JSON.stringify({phase:"d47f-empty-root-boot", ok: ok==="1", indexSha256:index, planSha256:plan, databaseSha256:db, backup:bk, serverCwd:cwd, serverExe:exe, probe:p, probeError:e, serverExitRc:srvRc, termSent:termOk, terminateRc:termRc, serverLogTail:tail},null,2)+"\n", {flag:"wx"});
console.log(JSON.stringify({phase:"d47f-empty-root-boot", ok: ok==="1", indexSha256:index, planSha256:plan, attempts: p?p.attempts:null, serverExitRc:srvRc}));
' /tmp/out/boot.json "$boot_ok" "$boot_index" "$boot_plan" "$push_sha" "$srv_cwd" "$srv_exe" "$probe_json" "/tmp/boot/probe.err" "/tmp/boot/server.log" "$backup_json" "$SRV_RC" "$SRV_TERM_OK" "$term_rc" || die 9 '写入启动回执失败'
if [ "$probe_rc" -ne 0 ]; then echo "WF_ACCEPTANCE_FAILED stage=boot rc=$probe_rc" >&2; exit "$probe_rc"; fi
[[ $term_rc -eq 0 ]] || die 9 "后端终止异常 term_rc=$term_rc srv_rc=$SRV_RC"
case $SRV_RC in 0|143) : ;; *) die 9 "后端退出码异常：$SRV_RC" ;; esac


# —— 8. 波动工作流结果面（volatilityWorkflowService.getResult 无 HTTP 路由；后端已停后对同一合成库只读调用） ——
DIAG_ID=$(node -e 'const fs=require("fs");try{process.stdout.write(String(JSON.parse(fs.readFileSync("/tmp/out/diag-ths.json","utf8")).newBusinessId||""))}catch(e){process.stdout.write("")}')
[[ -n $DIAG_ID ]] || die 9 "未取得新业务 ID，无法读取结果面"
step diagresult env -i HOME=/tmp PATH=/usr/bin:/bin DATABASE_URL="file:$DB" FAMS_SQLITE_DATABASE_PATH="$DB" \
  FAMS_PLATFORM_CANDIDATE=1 FAMS_RESEARCH_SANDBOX=platform-candidate-v1 \
  PRISMA_HIDE_UPDATE_MESSAGE=1 CHECKPOINT_DISABLE=1 \
  D47G_ROOT="$R" D47G_OUT=/tmp/out D47G_REVIEW_ID="$DIAG_ID" \
  /usr/bin/node "$R/node_modules/tsx/dist/cli.mjs" /tmp/tools/d47g-diag-result.mjs
[[ -f /tmp/out/diag-volatility-result.json ]] || die 9 '结果面诊断未产出回执'

# —— 9. 本人子进程与端口确已退出（不得以空证据通过） ——
step exitcheck node /tmp/tools/d47f-exit-check.mjs --port "$PORT" --out /tmp/out/exit-check.json

# —— 10. 诊断汇总：任何回执缺失或未通过都不得 ok:true ——
cd / || die 9 "cd / 失败"
step diagsummary node /tmp/tools/d47g-diag-summary.mjs --out /tmp/out --root "$R" --review-id "$DIAG_ID"

# —— 10. 全部卸载并核实（任何 umount 失败都不得吞掉） ——
cd / || die 9 'cd / 失败'
u1=0; umount /tmp/root/C/backend/dist || u1=$?
u2=0; umount /tmp/root || u2=$?
u3=0; umount /tmp/out || u3=$?
u4=0; umount /tmp/inc || u4=$?
u5=0; umount /tmp/f || u5=$?
u6=0; umount /tmp/tools || u6=$?
u7=0; umount /tmp || u7=$?
cur_tmp=$(awk '$5 ~ /^\/tmp/ {print $5}' /proc/self/mountinfo | LC_ALL=C sort) || die 9 '无法读取卸载后的 /tmp 挂载'
node -e '
const fs=require("fs");
const [file,rcs,base,cur]=process.argv.slice(1);
const ok = rcs.split(",").every((x) => Number(x) === 0) && base === cur;
fs.writeFileSync(file, JSON.stringify({phase:"d47f-unmount", ok, umountRc:rcs.split(",").map(Number), baseTmpMounts:base, currentTmpMounts:cur},null,2)+"\n", {flag:"wx"});
console.log(JSON.stringify({phase:"d47f-unmount", ok, umountRc:rcs}));
' "$OUT/unmount.json" "$u1,$u2,$u3,$u4,$u5,$u6,$u7" "$(printf '%s' "$base_tmp" | tr '\n' ';')" "$(printf '%s' "$cur_tmp" | tr '\n' ';')" || die 9 '写入卸载回执失败'
[[ "$u1$u2$u3$u4$u5$u6$u7" = 0000000 ]] || die 9 "卸载失败：$u1,$u2,$u3,$u4,$u5,$u6,$u7"
[[ "$cur_tmp" == "$base_tmp" ]] || die 9 "仍有本次新增的 /tmp 挂载：$(printf '%s' "$cur_tmp" | tr '\n' ' ')"
UNMOUNTED=1
echo "DIAG_OK receipts=$OUT"
exit 0
