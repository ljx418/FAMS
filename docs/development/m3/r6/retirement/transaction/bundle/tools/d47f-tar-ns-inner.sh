#!/bin/bash
# 第 47 批 D 闭环 47f · 带 UID1000 实际条目的小样本解包（在 unshare 新 user/mount/pid 命名空间内）。
# 只在本次私有 tmpfs 与 --out 回执目录内写入；退出前全部卸载并核实，任一 umount 失败即非零。
# 步骤：身份（单一 uid 映射）→ /proc → 严格 256 MiB tmpfs → 只读绑定 tools/bundle →
#       A 整卷解包（--no-same-owner）→ A 不带该开关的负例必须失败 →
#       B 仅符号链接成员解包（--no-same-owner）→ 生成树元数据 → 全部卸载。
set -uo pipefail
set -o noclobber
TOOLS=$1; BUNDLE=$2; OUT=$3
die() { local code=$1; shift; echo "REFUSE: $*" >&2; exit "$code"; }
UNMOUNTED=0
cleanup() {
  local rc=$?
  if [ "$UNMOUNTED" = 0 ]; then
    cd / 2>/dev/null || true
    if [ -r /proc/self/mountinfo ]; then
      local mp u
      for mp in /tmp/out /tmp/bundle /tmp/tools /tmp; do
        if awk -v m="$mp" '$5==m {f=1} END{exit f?0:1}' /proc/self/mountinfo; then
          u=0
          umount "$mp" 2>/dev/null || u=$?
          if [ "$u" -ne 0 ]; then echo "UNMOUNT_ON_EXIT_FAILED mp=$mp rc=$u exitRc=$rc" >&2; fi
        fi
      done
    fi
  fi
}
trap cleanup EXIT

uidmap=$(cat /proc/self/uid_map) || die 9 '无法读取 uid_map'
gidmap=$(cat /proc/self/gid_map) || die 9 '无法读取 gid_map'
[[ $uidmap =~ ^[[:space:]]*0[[:space:]]+[0-9]+[[:space:]]+1[[:space:]]*$ ]] || die 9 "uid_map 非单一映射（不得新增 uid 映射）：$uidmap"
[[ $gidmap =~ ^[[:space:]]*0[[:space:]]+[0-9]+[[:space:]]+1[[:space:]]*$ ]] || die 9 "gid_map 非单一映射（不得新增 gid 映射）：$gidmap"
[[ $(id -u) = 0 ]] || die 9 '命名空间内不是 uid 0'
# 进入时既有的 /tmp 挂载（如宿主 /tmp/.X11-unix）不属于本次，卸载后必须精确回到该基线
base_tmp=$(awk '$5 ~ /^\/tmp/ {print $5}' /proc/self/mountinfo | LC_ALL=C sort) || die 9 '无法读取 /tmp 挂载基线'
mount -t proc proc /proc || die 9 '挂载 /proc 失败'
mount -t tmpfs -o size=256m,nr_inodes=40000,mode=0755,nosuid,nodev tmpfs /tmp || die 9 '挂载 tmpfs 失败'
t=$(stat -f -c %T /tmp) || die 9 'stat -f 失败'
[[ $t = tmpfs ]] || die 9 "工作 tmpfs 不是 tmpfs：$t"
cap=$(( $(stat -f -c %b /tmp) * $(stat -f -c %S /tmp) )) || die 9 '无法计算 tmpfs 容量'
[[ $cap -eq 268435456 ]] || die 9 "tmpfs 容量不是严格 256 MiB：$cap"
ino=$(stat -f -c %c /tmp) || die 9 '无法读取 inode 限额'
[[ $ino -ge 20000 ]] || die 9 "tmpfs inode 限额不足：$ino"
devs=$(cut -d: -f1 /proc/net/dev | tail -n +3 | tr -d '[:space:]') || die 9 '无法读取网卡'
[[ $devs = lo ]] || die 9 "命名空间内存在 lo 以外的网卡：$devs"
[[ $(tail -n +2 /proc/net/route | grep -c 00000000) = 0 ]] || die 9 '存在默认路由（未禁网）'

mkdir -p /tmp/tools /tmp/bundle /tmp/out /tmp/a /tmp/a-neg /tmp/b || die 9 '创建工作目录失败'
mount --bind "$TOOLS" /tmp/tools || die 9 '绑定 tools 失败'
mount -o remount,bind,ro /tmp/tools || die 9 'tools 只读重挂失败'
mount --bind "$BUNDLE" /tmp/bundle || die 9 '绑定 bundle 失败'
mount -o remount,bind,ro /tmp/bundle || die 9 'bundle 只读重挂失败'
mount --bind "$OUT" /tmp/out || die 9 '绑定 out 失败'
mp_opt() { awk -v mp="$1" '$5==mp {print $6; found=1} END{exit found?0:1}' /proc/self/mountinfo; }
for mp in /tmp/tools /tmp/bundle; do
  o=$(mp_opt "$mp") || die 9 "无法在 mountinfo 中找到挂载点：$mp"
  [[ $o == *ro* ]] || die 9 "挂载点不是只读：$mp opts=$o"
done
o=$(mp_opt /tmp/out) || die 9 '无法在 mountinfo 中找到 /tmp/out'
[[ $o == *rw* ]] || die 9 "/tmp/out 不是可写：$o"

A=/tmp/bundle/payload/candidate.tar.xz
BD=/tmp/bundle/payload/deps-backend-0.tar.xz
[[ -f $A && ! -L $A ]] || die 9 "样本分卷缺失或为符号链接：$A"
[[ -f $BD && ! -L $BD ]] || die 9 "样本分卷缺失或为符号链接：$BD"

# —— A：整卷以当前隔离安装者解包 ——
tar --no-same-owner -C /tmp/a -xJf "$A" > /tmp/a.log 2>&1
rc=$?
[[ $rc -eq 0 ]] || { cat /tmp/a.log >&2; die 6 "带 --no-same-owner 的整卷解包失败 rc=$rc"; }

# —— 负例：同一分卷不带 --no-same-owner 必须失败（缺陷证据） ——
tar -C /tmp/a-neg -xJf "$A" > /tmp/a-neg.log 2>&1
nrc=$?
{ printf 'rc=%s\n' "$nrc"; tail -n 5 /tmp/a-neg.log; } > /tmp/out/ns-neg.txt || die 9 '写入负例证据失败'
[[ $nrc -ne 0 ]] || die 6 '不带 --no-same-owner 的解包竟然成功（与缺陷假设不符）'

# —— B：仅符号链接成员以当前隔离安装者解包 ——
tar --numeric-owner -tvJf "$BD" > /tmp/b-list.txt 2> /tmp/b-list.err
lrc=$?
[[ $lrc -eq 0 ]] || { cat /tmp/b-list.err >&2; die 6 "列目录失败 rc=$lrc"; }
node -e '
const fs=require("fs");
const lines=fs.readFileSync("/tmp/b-list.txt","utf8").split("\n");
const out=[];
for(const l of lines){
  if(!l.startsWith("l")) continue;
  const k=l.indexOf(" -> ");
  if(k<0) continue;
  const head=l.slice(0,k);
  const m=head.match(/^l\S*\s+\d+\/\d+\s+\d+\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?\s+(.*)$/);
  if(!m) continue;
  out.push(m[1]);
}
fs.writeFileSync("/tmp/out/ns-b-members.txt", out.join("\n")+"\n");
console.log("SYMLINK_MEMBERS="+out.length);
' || die 6 '解析符号链接成员失败'
mapfile -t MEMBERS < /tmp/out/ns-b-members.txt
[[ ${#MEMBERS[@]} -ge 1 ]] || die 6 '未找到符号链接成员'
tar --no-same-owner -C /tmp/b -xJf "$BD" -- "${MEMBERS[@]}" > /tmp/b.log 2>&1
brc=$?
[[ $brc -eq 0 ]] || { cat /tmp/b.log >&2; die 6 "符号链接成员解包失败 rc=$brc"; }

node /tmp/tools/d47f-tree-meta.mjs /tmp/a /tmp/out/ns-a-meta.json || die 6 '生成 A 树元数据失败'
node /tmp/tools/d47f-tree-meta.mjs /tmp/b /tmp/out/ns-b-meta.json || die 6 '生成 B 树元数据失败'
{
  printf '{"uid_map":"%s","gid_map":"%s","idU":"%s","idG":"%s","tmpfsCapacityBytes":%s,"tmpfsInodes":%s,"capEff":"%s","capBnd":"%s"}\n' \
    "$uidmap" "$gidmap" "$(id -u)" "$(id -g)" "$cap" "$ino" \
    "$(awk '/^CapEff/{print $2}' /proc/self/status)" "$(awk '/^CapBnd/{print $2}' /proc/self/status)"
} > /tmp/out/ns-identity.json || die 9 '写入身份回执失败'

cd / || die 9 'cd / 失败'
umount /tmp/out || die 9 '卸载 /tmp/out 失败'
umount /tmp/bundle || die 9 '卸载 /tmp/bundle 失败'
umount /tmp/tools || die 9 '卸载 /tmp/tools 失败'
umount /tmp || die 9 '卸载 /tmp 失败'
cur_tmp=$(awk '$5 ~ /^\/tmp/ {print $5}' /proc/self/mountinfo | LC_ALL=C sort)
[[ "$cur_tmp" == "$base_tmp" ]] || die 9 "仍有本次新增的 /tmp 挂载：$(printf '%s' "$cur_tmp" | tr '\n' ' ')"
UNMOUNTED=1
echo "NS_SAMPLE_OK capacityBytes=$cap inodes=$ino"
exit 0
