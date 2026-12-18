#!/bin/bash
# 第 47 批 D 闭环 47f · 两工作流安装后复验内层脚本（在 unshare 新 user/mount/pid 命名空间内运行）。
# 唯一新增验收模式与正式空根验收完全相同：无网络、独占命名空间、独立易失 tmpfs（严格 1792 MiB，nr_inodes ≥120000）。
# 步骤：身份与命名空间核验 → 单元内校验外部命令与包身份 → 23 卷闭包离线安装 → 装配三棵最终树 →
#       层与脚本身份独立复核（逐层证明与已核 D 安装态同版，不由源码替代）→ 属主/权限/类型审计 →
#       合成种子（47e 真实夹具）→ 从全新根离线启动 → 同花顺波动与支付宝仓位两条正式业务入口最小合成复验 →
#       本人子进程与端口退出核验 → 复验汇总 → 全部卸载并核实。
# 本轮不重跑全集：不执行根侧负例、包侧负例、tar 小样本与回环小样本（均已在 r5 及各自单元完成并留证）。
# 纪律：每一步命令的退出码都必须被检查；任何失败即以该步真实退出码中止并保留首因；
#       后端进程必须以 TERM 终止并核 wait 结果；任何 umount 失败都不得吞掉；卸载后 /tmp 挂载必须精确回到进入时基线。
set -uo pipefail
set -o noclobber
TOOLS=$1; BUNDLE=$2; INC=$3; OUT=$4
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
      for mp in /tmp/root/C/backend/dist /tmp/out /tmp/inc /tmp/bundle /tmp/tools /tmp; do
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
  local log="/tmp/out/stage-$name.log"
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

mkdir -p /tmp/tools /tmp/bundle /tmp/inc /tmp/out /tmp/boot /tmp/assembled || die 9 '创建工作目录失败'
mount --bind "$TOOLS" /tmp/tools || die 9 '绑定 tools 失败'
mount -o remount,bind,ro /tmp/tools || die 9 'tools 只读重挂失败'
mount --bind "$BUNDLE" /tmp/bundle || die 9 '绑定 bundle 失败'
mount -o remount,bind,ro /tmp/bundle || die 9 'bundle 只读重挂失败'
mount --bind "$INC" /tmp/inc || die 9 '绑定 increment 失败'
mount -o remount,bind,ro /tmp/inc || die 9 'increment 只读重挂失败'
mount --bind "$OUT" /tmp/out || die 9 '绑定 out 失败'
for mp in /tmp/tools /tmp/bundle /tmp/inc; do
  o=$(mp_opts "$mp") || die 9 "mountinfo 中找不到挂载点：$mp"
  [[ $o == *ro* ]] || die 9 "挂载点不是只读：$mp opts=$o"
done
o=$(mp_opts /tmp/out) || die 9 'mountinfo 中找不到 /tmp/out'
[[ $o == *rw* ]] || die 9 "/tmp/out 不是可写：$o"
same_id /tmp/tools "$TOOLS" || die 9 'tools 绑定身份与宿主路径不符'
same_id /tmp/bundle "$BUNDLE" || die 9 'bundle 绑定身份与宿主路径不符'
same_id /tmp/inc "$INC" || die 9 'increment 绑定身份与宿主路径不符'
same_id /tmp/out "$OUT" || die 9 'out 绑定身份与宿主路径不符'
for d in /tmp/tools /tmp/bundle /tmp/inc; do
  if ( : > "$d/.d47f-ro-probe" ) 2>/dev/null; then die 9 "只读挂载竟然可写：$d"; fi
done

# —— 1. 单元内校验外部命令与包身份 ——
cmdline=''
for c in tar sha256sum node patch ip mount umount stat awk sleep readlink; do
  p=$(command -v "$c") || die 9 "缺少外部命令：$c"
  [[ $p = /* ]] || die 9 "外部命令路径非绝对：$c -> $p"
  cmdline="$cmdline$c=$p;"
done
node_ver=$(node -p 'process.versions.node') || die 9 '无法读取 node 版本'
pkg_id=$(node -e '
const fs=require("fs"),{createHash}=require("crypto");
const sha=(p)=>createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const j=JSON.parse(fs.readFileSync("/tmp/bundle/manifest/bundle.json","utf8"));
const bd=createHash("sha256").update(Buffer.from(JSON.stringify(j.components))).digest("hex");
process.stdout.write([bd, j.components.length, j.totalBytes, j.totalEntries, sha("/tmp/inc/manifest.json"), sha("/tmp/inc/files.txt")].join(" "));
') || die 9 '包身份校验失败'
set -- $pkg_id
[[ $1 = 168a155f2d05c3cd55e91c7fe14e5c2f1efb2e2b021b2d752a835f638071ae8b ]] || die 9 "封版摘要不符：$1"
[[ $2 = 23 && $3 = 233670416 && $4 = 88934 ]] || die 9 "封版计数不符：$2 $3 $4"
[[ $5 = 33c8f332c6772fd2ef582f8c42e68b0fb1cbb3d5b613cc9d6a46d36e73039fad ]] || die 9 "增补包 manifest 摘要不符：$5"
[[ $6 = 3db8706a483c5d52a39670966b84ff6614a2cd8921cd85b9da9a203e96b8c740 ]] || die 9 "增补包 files.txt 摘要不符：$6"
printf '%s\n' "{\"phase\":\"d47f-unit-identity\",\"ok\":true,\"commands\":\"$cmdline\",\"node\":\"$node_ver\",\"uidMap\":\"$(printf '%s' "$uidmap" | tr -s ' ')\",\"tmpfsCapacityBytes\":$cap,\"tmpfsInodes\":$ino,\"baseTmpMounts\":\"$(printf '%s' "$base_tmp" | tr '\n' ';')\",\"bundle\":\"$pkg_id\"}" > /tmp/out/unit-identity.json || die 9 '写入单元身份回执失败'

# —— 2. 正式空根安装（与 r5 同一安装器、同一封版、同一增补包） ——
mkdir -p /tmp/out/install || die 9 '创建 install 回执目录失败'
[[ -z $(ls -A /tmp/out/install) ]] || die 9 'install 回执目录非空'
step install bash /tmp/tools/d47f-install-empty-root.sh --bundle /tmp/bundle --increment /tmp/inc --dest /tmp/root --out /tmp/out/install
[[ -f /tmp/out/install/install-receipt.json ]] || die 9 '安装未产出回执'

# —— 3. 装配三棵最终树 ——
step assemble node /tmp/tools/d47f-assemble.mjs --root /tmp/root --increment /tmp/inc --out /tmp/assembled
[[ -f /tmp/assembled/layers.json ]] || die 9 '装配未产出 layers.json'

# —— 4. 层与脚本身份独立复核（逐层证明与已核 D 安装态同版） ——
step verify node /tmp/tools/d47f-verify-trees.mjs --root /tmp/root --assembled /tmp/assembled --out /tmp/out/verify-trees.json

# —— 5. 属主/权限/类型审计 ——
step owneraudit node /tmp/tools/d47f-owneraudit.mjs --root /tmp/root --out /tmp/out/owner-audit.json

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

# —— 7. 两条正式业务入口最小合成复验（必须在后端存活期间执行） ——
wf_rc=NA
if [ "$probe_rc" -eq 0 ]; then
  wf_json=$(node /tmp/tools/d47f-wf-verify.mjs --base "http://127.0.0.1:$PORT" --db "$DB" --out /tmp/out --root "$R" --hold "$HOLD" 2>/tmp/boot/wf.err)
  wf_rc=$?
  if [ -s /tmp/boot/wf.err ]; then cat /tmp/boot/wf.err >&2; fi
  if [ -n "$wf_json" ]; then echo "$wf_json"; fi
else
  echo "WF_SKIPPED: 启动探针未通过，两工作流复验未执行" >&2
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

# —— 8. 本人子进程与端口确已退出（不得以空证据通过） ——
step exitcheck node /tmp/tools/d47f-exit-check.mjs --port "$PORT" --out /tmp/out/exit-check.json

# —— 9. 复验汇总：任何回执缺失或未通过都不得 ok:true ——
cd / || die 9 'cd / 失败'
node --input-type=module -e '
import fs from "node:fs";
const C = await import("file:///tmp/tools/d47f-contract.mjs");
const rd = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")) } catch { return null } };
const files = {
  unitIdentity: "/tmp/out/unit-identity.json",
  installReceipt: "/tmp/out/install/install-receipt.json",
  verifyTrees: "/tmp/out/verify-trees.json",
  ownerAudit: "/tmp/out/owner-audit.json",
  boot: "/tmp/out/boot.json",
  exitCheck: "/tmp/out/exit-check.json",
  wfSeed: "/tmp/out/wf-seed.json",
  workflowThs: "/tmp/out/workflow-ths.json",
  workflowAlipay: "/tmp/out/workflow-alipay.json",
};
const doc = { phase: "d47f-workflow-acceptance", ok: false };
const missing = [];
for (const [k, p] of Object.entries(files)) { doc[k] = rd(p); if (doc[k] === null) missing.push(k); }
const checks = [];
const need = (name, cond) => { checks.push({ name, ok: !!cond }); };
need("回执齐全", missing.length === 0);
need("单元身份 ok", doc.unitIdentity && doc.unitIdentity.ok === true);
need("安装回执绑定", doc.installReceipt && doc.installReceipt.phase === "d47f-install23" && doc.installReceipt.bundleDigest === C.BUNDLE.digest && doc.installReceipt.archives === C.BUNDLE.components && doc.installReceipt.escaping === 0);
need("层复核 ok（与已核 D 安装态同版）", doc.verifyTrees && doc.verifyTrees.ok === true && Array.isArray(doc.verifyTrees.layers) && doc.verifyTrees.layers.length === 13);
need("属主权限审计 ok", doc.ownerAudit && doc.ownerAudit.ok === true);
need("离线启动 ok", doc.boot && doc.boot.ok === true);
need("启动探针 ok", doc.boot && doc.boot.probe && doc.boot.probe.ok === true);
need("启动前备份回执", doc.boot && doc.boot.backup && doc.boot.backup.phase === "d47f-boot-backup" && doc.boot.backup.integrityCheck === "ok");
need("TERM 已发送", doc.boot && String(doc.boot.termSent) === "1");
need("后端退出码正常", doc.boot && (String(doc.boot.serverExitRc) === "0" || String(doc.boot.serverExitRc) === "143"));
need("子进程与端口确已退出", doc.exitCheck && doc.exitCheck.ok === true);
need("合成种子 ok", doc.wfSeed && doc.wfSeed.ok === true);
need("同花顺波动入口复验 ok", doc.workflowThs && doc.workflowThs.ok === true);
need("支付宝仓位入口复验 ok", doc.workflowAlipay && doc.workflowAlipay.ok === true);
doc.checks = checks;
doc.ok = checks.every((c) => c.ok);
fs.writeFileSync("/tmp/out/wf-acceptance.json", JSON.stringify(doc, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify({ phase: doc.phase, ok: doc.ok, missing, failedChecks: checks.filter((c) => !c.ok).map((c) => c.name) }));
process.exit(doc.ok ? 0 : 9);
' || die 9 '两工作流复验汇总未通过'
if [ "$wf_rc" != 0 ]; then echo "WF_ACCEPTANCE_FAILED stage=workflow rc=$wf_rc" >&2; exit "$wf_rc"; fi

# —— 10. 全部卸载并核实（任何 umount 失败都不得吞掉） ——
cd / || die 9 'cd / 失败'
u1=0; umount /tmp/root/C/backend/dist || u1=$?
u2=0; umount /tmp/out || u2=$?
u3=0; umount /tmp/inc || u3=$?
u4=0; umount /tmp/bundle || u4=$?
u5=0; umount /tmp/tools || u5=$?
u6=0; umount /tmp || u6=$?
cur_tmp=$(awk '$5 ~ /^\/tmp/ {print $5}' /proc/self/mountinfo | LC_ALL=C sort) || die 9 '无法读取卸载后的 /tmp 挂载'
node -e '
const fs=require("fs");
const [file,rcs,base,cur]=process.argv.slice(1);
const ok = rcs.split(",").every((x) => Number(x) === 0) && base === cur;
fs.writeFileSync(file, JSON.stringify({phase:"d47f-unmount", ok, umountRc:rcs.split(",").map(Number), baseTmpMounts:base, currentTmpMounts:cur},null,2)+"\n", {flag:"wx"});
console.log(JSON.stringify({phase:"d47f-unmount", ok, umountRc:rcs}));
' "$OUT/unmount.json" "$u1,$u2,$u3,$u4,$u5,$u6" "$(printf '%s' "$base_tmp" | tr '\n' ';')" "$(printf '%s' "$cur_tmp" | tr '\n' ';')" || die 9 '写入卸载回执失败'
[[ "$u1$u2$u3$u4$u5$u6" = 000000 ]] || die 9 "卸载失败：$u1,$u2,$u3,$u4,$u5,$u6"
[[ "$cur_tmp" == "$base_tmp" ]] || die 9 "仍有本次新增的 /tmp 挂载：$(printf '%s' "$cur_tmp" | tr '\n' ' ')"
UNMOUNTED=1
echo "WF_ACCEPTANCE_OK receipts=$OUT"
exit 0
