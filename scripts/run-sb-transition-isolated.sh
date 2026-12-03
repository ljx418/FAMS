#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ ${1:-} == __inside ]]; then
  shift
  source=$1; job=$2; mode=$3
  [[ $source == /home/administrator/.local/share/fams-research/imports/fams-sb-source-* &&
     $job =~ ^/home/administrator/.local/share/fams-research/jobs/fams-sb-transition-[0-9]{3}$ &&
     $(id -u) == 0 && $(cat /proc/self/cgroup) == *"/fams-research-$(basename "$job").scope"* ]] || exit 2
  if [[ $mode == ui-intake || $mode == platform-delta ]]; then
    for ((attempt=0; attempt<100; attempt++)); do
      [[ ! -f $job/ui-resource-ready ]] || break
      sleep .1
    done
    [[ -f $job/ui-resource-ready ]] || exit 2
  fi
  work_bytes=$(node --input-type=module -e 'import fs from "node:fs";import crypto from "node:crypto";const [job,script]=process.argv.slice(1);const value=JSON.parse(fs.readFileSync(job+"/source-identity.json"));const sha=crypto.createHash("sha256").update(fs.readFileSync(script)).digest("hex");if(value.runtimeScripts["run-sb-transition-isolated.sh"]!==sha||!Number.isSafeInteger(value.limits.workLimitBytes))throw Error("RUNTIME_IDENTITY_MISMATCH");process.stdout.write(String(value.limits.workLimitBytes))' "$job" "${BASH_SOURCE[0]}")
  node "$job/runtime/validate-sb-source-snapshot.mjs" "$source" "$job/source-identity.json"
  mount --make-rprivate /
  root="$job/.sandbox-root"
  mount -t tmpfs -o size=64m,nosuid,nodev tmpfs "$root"
  mkdir -p "$root"/{usr,repo,work,tmp,proc,dev,etc,limits}
  cgroup_path=$(awk -F: '$1 == "0" {print $3}' /proc/self/cgroup)
  for metric in pids.events pids.current pids.max memory.events memory.peak; do
    touch "$root/limits/$metric"
    mount --bind "/sys/fs/cgroup$cgroup_path/$metric" "$root/limits/$metric"
    mount -o remount,bind,ro "$root/limits/$metric"
  done
  for name in bin lib lib64 sbin; do [[ ! -e /$name ]] || ln -s "$(readlink /$name)" "$root/$name"; done
  mount --rbind /usr "$root/usr"
  while IFS= read -r target; do mount -o remount,bind,ro "$target"; done < <(findmnt -Rrn -o TARGET "$root/usr" | sort -r)
  mount --bind "$source" "$root/repo"
  mount -o remount,bind,ro "$root/repo"
  toolchain=/home/administrator/.local/share/fams-research/imports/fip-two-strategy-toolchain
  for relative in backend/node_modules frontend/node_modules dependencies/browser dependencies/playwright-core; do
    [[ -d $source/$relative && -d $toolchain/$relative && ! -L $toolchain/$relative ]] || exit 2
    mount --bind "$toolchain/$relative" "$root/repo/$relative"
    mount -o remount,bind,ro "$root/repo/$relative"
  done
  if [[ $mode == native-build || $mode == native-package || $mode == workflow-package || $mode == workflow-freshness || $mode == operation-audit || $mode == operation-audit-mcp || $mode == transition-planning-functional || $mode == types || $mode == quality || $mode == release-build || $mode == legacy-regression || $mode == normal-assembly || $mode == normal-core || $mode == wf3-real-source || $mode == attachment-observe || $mode == attachment-quality || $mode == attachment-ui || $mode == transition-planning-pure || $mode == transition-planning-transaction || $mode == transition-planning-directive || $mode == transition-planning-profit || $mode == transition-planning-transfer || $mode == transition-facts-compatibility ]]; then
    node "$job/runtime/prepare-sb-transition-job.mjs" __verify_pi_supplement "$job/source-identity.json"
    pi_scope=/home/administrator/.local/share/fams-research/imports/fams-sb-pi-supplement-20261127/scope
    pi_target="$root/repo/backend/node_modules/@earendil-works"
    [[ -d $pi_scope && ! -L $pi_scope && -d $pi_target && ! -L $pi_target ]] || exit 2
    mount --bind "$pi_scope" "$pi_target"
    mount -o remount,bind,ro "$pi_target"
  fi
  mount -t tmpfs -o "size=$work_bytes,nosuid,nodev" tmpfs "$root/work"
  if [[ $mode == native-package || $mode == workflow-package || $mode == workflow-freshness ]]; then
    cp "$job/source-identity.json" "$root/work/source-identity.json"
  fi
  [[ ! -d $job/frontend ]] || cp -a "$job/frontend" "$root/work/"
  mount -t tmpfs -o size=128m,nosuid,nodev tmpfs "$root/tmp"
  mkdir "$root/tmp/quota-probe"
  mount -t tmpfs -o size=8m,nosuid,nodev tmpfs "$root/tmp/quota-probe"
  if fallocate -l 9437184 "$root/tmp/quota-probe/over-limit" 2>"$job/quota-probe-stderr.log"; then exit 2; fi
  grep -q 'No space left on device' "$job/quota-probe-stderr.log" || exit 2
  umount "$root/tmp/quota-probe"
  mount -t proc -o nosuid,nodev,noexec proc "$root/proc"
  for device in null zero random urandom; do touch "$root/dev/$device"; mount --bind "/dev/$device" "$root/dev/$device"; done
  ln -s /proc/self/fd "$root/dev/fd"
  ln -s /proc/self/fd/0 "$root/dev/stdin"
  ln -s /proc/self/fd/1 "$root/dev/stdout"
  ln -s /proc/self/fd/2 "$root/dev/stderr"
  for config in ld.so.cache hosts nsswitch.conf; do
    [[ ! -f /etc/$config ]] || { touch "$root/etc/$config"; mount --bind "/etc/$config" "$root/etc/$config"; mount -o remount,bind,ro "$root/etc/$config"; }
  done
  if [[ -d /etc/fonts ]]; then
    mkdir -p "$root/etc/fonts"
    mount --bind /etc/fonts "$root/etc/fonts"
    mount -o remount,bind,ro "$root/etc/fonts"
  fi
  ip link set lo up
  [[ $(ip -o link show | wc -l) == 1 ]] || exit 2
  mount -o remount,bind,ro "$root"
  ulimit -c 0
  ulimit -v unlimited
  ulimit -f 262144
  task_script=/repo/scripts/run-sb-transition-task.mjs
  [[ $mode != workflow-package ]] || task_script=/repo/scripts/run-native-backend-build.mjs
  set +e
  chroot "$root" /usr/bin/setpriv --bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs \
    /usr/bin/env -i PATH=/usr/bin:/bin HOME=/tmp TMPDIR=/tmp LANG=C.UTF-8 \
    FAMS_RESEARCH_SANDBOX=platform-candidate-v1 FAMS_PLATFORM_CANDIDATE=1 \
    DATABASE_URL=file:/work/candidate/test.db FAMS_SQLITE_DATABASE_PATH=/work/candidate/test.db \
    NODE_OPTIONS='--max-old-space-size=2048 --v8-pool-size=1' GOMAXPROCS=2 UV_THREADPOOL_SIZE=2 TOKIO_WORKER_THREADS=2 RAYON_NUM_THREADS=2 \
    /bin/bash --noprofile --norc -c 'cd /repo/backend; exec node "$1" "$2"' sb "$task_script" "$mode"
  status=$?
  set -e
  if [[ $mode == ui-intake || $mode == platform-delta ]]; then
    node -e 'const fs=require("node:fs");const [job,root]=process.argv.slice(1);const out={};for(const name of ["pids.events","memory.events","memory.peak"])out[name]=fs.readFileSync(root+"/limits/"+name,"utf8");fs.writeFileSync(job+"/ui-resource-final.json",JSON.stringify(out),{flag:"wx"})' "$job" "$root"
  fi
  # Attachment modes keep results and immutable input/code identities. Duplicate work
  # sources, built sourcemaps and disposable SQLite scratch stay on the bounded tmpfs.
  output_directories=(candidate frontend results)
  [[ $mode != native-build && $mode != native-package && $mode != workflow-package && $mode != workflow-freshness ]] || output_directories=(results)
  [[ $mode != release-build ]] || output_directories=(release results)
  [[ $mode != attachment-observe && $mode != attachment-quality && $mode != attachment-ui ]] || output_directories=(results)
  [[ $mode != ui-intake ]] || output_directories=(results)
  for directory in "${output_directories[@]}"; do
    [[ ! -d $root/work/$directory || -L $root/work/$directory ]] || cp -a "$root/work/$directory" "$job/"
  done
  node --input-type=module -e 'import fs from "node:fs";const [job,root,bytes,code]=process.argv.slice(1);const stats=fs.statfsSync(root+"/work");fs.writeFileSync(job+"/resource-boundary.json",JSON.stringify({workFilesystem:"tmpfs",workLimitBytes:Number(bytes),actualFilesystemBytes:stats.blocks*stats.bsize,quotaNegativeControl:"ENOSPC_at_8MiB",childExitCode:Number(code),isolatedOutputsPersisted:true},null,2))' "$job" "$root" "$work_bytes" "$status"
  if [[ ( $mode == native-package || $mode == workflow-package ) && $status == 0 ]]; then
    node "$job/runtime/native-candidate-artifacts.mjs" export "$mode" "$(basename "$job")"
  fi
  exit "$status"
fi

prepared=0
if [[ ${1:-} == __prepared ]]; then
  [[ $# == 5 ]] || exit 2
  prepared=1; repo=$2; source=$3; shift 3
fi
host_locked=$prepared
if [[ ${1:-} == __host_locked ]]; then host_locked=1; shift; fi
[[ $# == 2 && $1 =~ ^fams-sb-transition-[0-9]{3}$ && $2 =~ ^(native-build|native-package|workflow-package|workflow-freshness|candidate-controls|candidate-ui|operation-audit|operation-audit-mcp|operation-audit-ui|component|types|ui|ui-intake|ui-cold|ui-performance|legacy-regression|frontend-types|quality|release-build|cleanup-probe|roles|coordination|performance-series|integration-delta|qualification-delta|platform-delta|real-source|source-boundary|normal-assembly|normal-core|wf3-real-source|attachment-observe|attachment-quality|attachment-ui|transition-planning-pure|transition-planning-functional|transition-planning-transaction|transition-planning-directive|transition-planning-profit|transition-planning-transfer|transition-facts-compatibility|transition-planning-ui|transition-planning-ui-profit|transition-planning-ui-functional|transition-planning-ui-setup)$ ]] || exit 2
job_id=$1; mode=$2
if [[ $prepared == 0 ]]; then
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
[[ $repo == /home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1 ]] || exit 2
if [[ $host_locked == 0 ]]; then
  exec flock --exclusive --nonblock --conflict-exit-code 73 --close \
    /home/administrator/.local/share/fams-research/.fams-mainline-engineering.lock \
    /bin/bash "$repo/scripts/run-sb-transition-isolated.sh" __host_locked "$job_id" "$mode"
fi
set +e
source=$(node "$repo/scripts/prepare-sb-transition-job.mjs" "$job_id" "$mode")
prepare_status=$?
set -e
if [[ $prepare_status != 0 ]]; then
  node --input-type=module -e 'import fs from "node:fs"; const [repo,jobId,mode,code]=process.argv.slice(1); fs.appendFileSync(`${repo}/docs/audits/platform-productization-2026-11-21/SB_RUN_LEDGER.jsonl`,JSON.stringify({at:new Date().toISOString(),jobId,mode,phase:"preflight_failed",exitCode:Number(code),childLaunched:false})+"\n")' "$repo" "$job_id" "$mode" "$prepare_status"
  exit "$prepare_status"
fi
[[ -d $source && ! -L $source ]] || exit 2
job="/home/administrator/.local/share/fams-research/jobs/$job_id"
set +e
node "$job/runtime/validate-sb-source-snapshot.mjs" "$source" "$job/source-identity.json"
snapshot_status=$?
set -e
if [[ $snapshot_status != 0 ]]; then
  node --input-type=module -e 'import fs from "node:fs"; const [repo,jobId,mode,code]=process.argv.slice(1); fs.appendFileSync(`${repo}/docs/audits/platform-productization-2026-11-21/SB_RUN_LEDGER.jsonl`,JSON.stringify({at:new Date().toISOString(),jobId,mode,phase:"snapshot_verification_failed",exitCode:Number(code),childLaunched:false})+"\n")' "$repo" "$job_id" "$mode" "$snapshot_status"
  exit "$snapshot_status"
fi
job="/home/administrator/.local/share/fams-research/jobs/$job_id"
exec /bin/bash "$job/runtime/run-sb-transition-isolated.sh" __prepared "$repo" "$source" "$job_id" "$mode"
fi
job="/home/administrator/.local/share/fams-research/jobs/$job_id"
[[ $repo == /home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1 &&
   $source == /home/administrator/.local/share/fams-research/imports/fams-sb-source-* &&
   ${BASH_SOURCE[0]} == "$job/runtime/run-sb-transition-isolated.sh" && ! -L ${BASH_SOURCE[0]} ]] || exit 2
node --input-type=module -e 'import fs from "node:fs";import crypto from "node:crypto";const [job,script,source,mode]=process.argv.slice(1);const value=JSON.parse(fs.readFileSync(job+"/source-identity.json"));const sha=crypto.createHash("sha256").update(fs.readFileSync(script)).digest("hex");if(value.source!==source||value.mode!==mode||value.runtimeShell!==script||value.runtimeScripts["run-sb-transition-isolated.sh"]!==sha)throw Error("FROZEN_RUNTIME_IDENTITY_MISMATCH")' "$job" "${BASH_SOURCE[0]}" "$source" "$mode"
if [[ $mode == native-package || $mode == workflow-package ]]; then
  node "$job/runtime/native-candidate-artifacts.mjs" preflight "$mode" "$job_id"
fi
cpu_pair=$(node -e 'const s=require("node:fs").readFileSync("/proc/self/status","utf8").match(/^Cpus_allowed_list:\s*(.+)$/m)[1];const out=[];for(const item of s.split(",")){const [a,b=a]=item.split("-").map(Number);for(let i=a;i<=b&&out.length<2;i++)out.push(i);if(out.length===2)break}process.stdout.write(out.join(","))')
seconds=1200
[[ $mode != cleanup-probe ]] || seconds=1
printf 'S-B transition isolated job=%s mode=%s\n' "$job_id" "$mode" >&2
set +e
ulimit -f 262144
scope_slice=()
if [[ $mode == ui-intake || $mode == platform-delta ]]; then scope_slice=(--slice=app.slice); fi
task_limit=96
if [[ $mode == ui-intake ]]; then task_limit=192; fi
scope_command=(systemd-run --user --scope --quiet "${scope_slice[@]}" --unit="fams-research-$job_id" \
  --property=MemoryMax=4G --property=MemorySwapMax=0 --property=CPUQuota=200% --property=TasksMax="$task_limit" \
  --property=RuntimeMaxSec=1210 \
  timeout --foreground --signal=TERM --kill-after=2 "$seconds" nice -n 15 ionice -c 3 taskset -c "$cpu_pair" \
  unshare --user --map-root-user --mount --net --pid --fork --kill-child=KILL \
  /bin/bash "$job/runtime/run-sb-transition-isolated.sh" __inside "$source" "$job" "$mode")
if [[ $mode == ui-intake || $mode == platform-delta ]]; then
  node --input-type=module -e '
import fs from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
const [job,unit,command,...args]=process.argv.slice(1);
const identity=JSON.parse(fs.readFileSync(job+"/source-identity.json"));
const expectedTasks=identity.mode==="ui-intake"?192:96;
if(identity.limits.tasks!==expectedTasks)throw Error("UI_RESOURCE_TASK_IDENTITY_MISMATCH");
for(const name of ["mainline-owned-verification-scope.mjs","mainline-served-lifecycle.mjs"]){
  const bytes=fs.readFileSync(job+"/runtime/"+name);
  if(createHash("sha256").update(bytes).digest("hex")!==identity.runtimeScripts[name])throw Error("UI_RESOURCE_HELPER_DRIFT");
}
const {createDumpObserver,resourceFailure,parseScope,verifyScopeIdentity}=await import(pathToFileURL(job+"/runtime/mainline-owned-verification-scope.mjs"));
const dumpRoot="/mnt/c/Users/Administrator/AppData/Local/Temp/wsl-crashes";
const host=fs.statfsSync(dumpRoot);
if(host.bavail*host.bsize<8*1024**3||fs.realpathSync(dumpRoot)!==dumpRoot)throw Error("UI_HOST_DUMP_OBSERVATION_UNAVAILABLE");
const dump=createDumpObserver({
  *list(){const dir=fs.opendirSync(dumpRoot);try{for(let item;(item=dir.readSync());)yield item.name}finally{dir.closeSync()}},
  stat(name){const item=fs.lstatSync(dumpRoot+"/"+name,{bigint:true});if(!item.isFile())throw Error("UI_DUMP_METADATA_INVALID");return {ino:String(item.ino),size:String(item.size),mtimeNs:String(item.mtimeNs)}},
});
const baseline={pidsMax:0,oom:0,oomKill:0,memoryMaxEvents:0,memoryHighEvents:0,dumps:dump.sample(true)};
const ctl=(...argv)=>execFileSync("systemctl",["--user",...argv],{encoding:"utf8",timeout:4000,maxBuffer:16384});
const slice=ctl("show","app.slice","-p","ControlGroup","--value").trim();
if(!/^\/user\.slice\/(?:[\w.@-]+\/)+app\.slice$/.test(slice))throw Error("UI_RESOURCE_SLICE_UNVERIFIED");
const group=slice+"/"+unit, cg="/sys/fs/cgroup"+group;
const props=["LoadState","ActiveState","ControlGroup","InvocationID","MemoryMax","MemorySwapMax","CPUQuotaPerSecUSec","TasksMax","RuntimeMaxUSec"];
const observe=()=>parseScope(ctl("show",unit,...props.flatMap(name=>["-p",name])));
if(observe().LoadState!=="not-found"||fs.existsSync(cg))throw Error("UI_RESOURCE_SCOPE_ALREADY_USED");
const counters=text=>Object.fromEntries(text.trim().split("\n").map(row=>{const [key,value]=row.split(" ");return [key,Number(value)]}));
const sample=(pids,memory)=>{
  const p=counters(pids),m=counters(memory);
  return {pidsMax:p.max,oom:m.oom,oomKill:m.oom_kill,memoryMaxEvents:m.max,memoryHighEvents:m.high,dumps:dump.sample(),logBytes:[]};
};
const child=spawn(command,args,{stdio:"inherit"});
let settled, failure, invocationId=null, last=null, samples=0, stop;
child.once("error",error=>{settled={code:null,signal:null,error:error.message}});
child.once("close",(code,signal)=>{settled??={code,signal}});
try{
  const startup=performance.now()+7500;
  while(!settled){
    if(fs.existsSync(cg)){
      if(!invocationId){
        const state=observe();
        invocationId=verifyScopeIdentity(state,{group});
        if(state.MemoryMax!=="4294967296"||state.MemorySwapMax!=="0"||state.CPUQuotaPerSecUSec!=="2s"||
          state.TasksMax!==String(expectedTasks)||!["20min 10s","1210s"].includes(state.RuntimeMaxUSec))throw Error("UI_RESOURCE_PROFILE_MISMATCH:"+JSON.stringify(state));
        last=sample(fs.readFileSync(cg+"/pids.events","utf8"),fs.readFileSync(cg+"/memory.events","utf8"));
        if(resourceFailure(baseline,last))throw Error(resourceFailure(baseline,last));
        fs.writeFileSync(job+"/ui-resource-ready","verified\n",{flag:"wx"});
      }
      try{last=sample(fs.readFileSync(cg+"/pids.events","utf8"),fs.readFileSync(cg+"/memory.events","utf8"));samples++}
      catch(error){if(error.code!=="ENOENT"||fs.existsSync(cg))throw error}
      if(last&&resourceFailure(baseline,last))throw Error(resourceFailure(baseline,last));
    }else if(!invocationId&&performance.now()>startup)throw Error("UI_RESOURCE_SCOPE_NOT_OBSERVED");
    await delay(350);
  }
}catch(error){
  failure=error.message;
  try{if(invocationId&&fs.existsSync(cg)){verifyScopeIdentity(observe(),{group,invocationId});ctl("stop",unit);stop="requested"}}
  catch(cause){stop=cause.message}
  for(let i=0;i<30&&!settled;i++)await delay(200);
}
const finalPath=job+"/ui-resource-final.json";
if(fs.existsSync(finalPath)){
  const final=JSON.parse(fs.readFileSync(finalPath));
  try{last=sample(final["pids.events"],final["memory.events"])}catch(error){failure??=error.message}
}else if(settled?.code===0)failure??="UI_FINAL_COUNTERS_MISSING";
try{const dumps=dump.sample(true);failure??=resourceFailure(baseline,{...(last??baseline),dumps,logBytes:[]});last={...(last??baseline),dumps}}
catch(error){failure??=error.message}
fs.writeFileSync(job+"/ui-resource-supervision.json",JSON.stringify({unit,group,invocationId,baseline,last,samples,dump:dump.statistics(),stop,settled,failure},null,2),{flag:"wx"});
process.exitCode=failure||!invocationId?1:settled?.code??1;
' "$job" "fams-research-$job_id.scope" "${scope_command[@]}" >"$job/stdout.log" 2>"$job/stderr.log"
else
  "${scope_command[@]}" >"$job/stdout.log" 2>"$job/stderr.log"
fi
status=$?
set -e
set +e
node --input-type=module -e 'import fs from "node:fs";import assert from "node:assert/strict";import {spawnSync} from "node:child_process";
const [repo,jobId,mode,code,job]=process.argv.slice(1);
const observe=result=>{const state=String(result.stdout??"").trim();return {state:state||"unknown",verified:result.status===0&&!result.error&&!result.signal&&["inactive","failed"].includes(state)}};
assert.equal(observe({status:0,stdout:"inactive\n"}).verified,true);
for(const result of [{status:1,stdout:""},{status:1,stdout:"inactive"},{status:0,stdout:""},{status:0,stdout:"active"},{status:null,stdout:"inactive",error:new Error("observation failed")}])assert.equal(observe(result).verified,false);
const marker="fams-research-"+jobId+".scope";
const processes=fs.readdirSync("/proc").filter(p=>/^\d+$/.test(p)).filter(p=>{try{return fs.readFileSync("/proc/"+p+"/cgroup","utf8").includes(marker)}catch{return false}});
const unit=spawnSync("systemctl",["--user","show",marker,"--property=ActiveState","--value"],{encoding:"utf8",timeout:5000,maxBuffer:65536});
const observation=observe(unit);
const mounts=fs.readFileSync("/proc/self/mountinfo","utf8").split("\n").filter(line=>line.split(" ")[4]?.startsWith(job+"/"));
const value={jobId,mode,exitCode:Number(code),scopeState:observation.state,scopeObservation:{verified:observation.verified,exitCode:unit.status,signal:unit.signal,error:unit.error?.message??null,stderr:unit.stderr??""},remainingScopePids:processes,remainingHostMounts:mounts,cleanupObservationControlsPassed:true,cleanupPassed:processes.length===0&&mounts.length===0&&observation.verified};
fs.writeFileSync(job+"/cleanup.json",JSON.stringify(value,null,2));
fs.appendFileSync(repo+"/docs/audits/platform-productization-2026-11-21/SB_RUN_LEDGER.jsonl",JSON.stringify({at:new Date().toISOString(),...value,phase:"finished",resourcesIsolated:true})+"\n");
if(!value.cleanupPassed)process.exitCode=1' "$repo" "$job_id" "$mode" "$status" "$job"
cleanup_status=$?
set -e
if [[ $mode == native-package || $mode == workflow-package ]]; then
  set +e
  node "$job/runtime/native-candidate-artifacts.mjs" finish "$mode" "$job_id" "$status" "$cleanup_status"
  package_status=$?
  set -e
  [[ $status == 0 ]] || exit "$status"
  exit "$package_status"
fi
[[ $cleanup_status == 0 ]] || exit 1
exit "$status"
