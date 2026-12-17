import fs from 'node:fs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'

const pkg=fileURLToPath(new URL('.',import.meta.url))
const [work,ui,g]=process.argv.slice(2)
const publisher=g+'/scripts/mainline-native-publication.mjs'
const inspect=flag=>JSON.parse(execFileSync(process.execPath,[pkg+'../../scope/inspect.mjs',
  work,ui,publisher,flag],{maxBuffer:8*1024*1024}))
const rows=inspect('--rows'),plans=inspect('--plans')
const root=work+'/C/backend/tests/retire19'
assert.equal(fs.realpathSync(work+'/C/backend/tests'),work+'/C/backend/tests')
fs.mkdirSync(root,{mode:0o700})
fs.mkdirSync(root+'/scripts')
function copy(src,name){
  assert.equal(fs.realpathSync(src),src)
  fs.copyFileSync(src,root+'/'+name,fs.constants.COPYFILE_EXCL)
}
const write=(name,data)=>fs.writeFileSync(root+'/'+name,data,{flag:'wx'})
write('rows.json',JSON.stringify(rows))
write('plans.json',JSON.stringify(plans))
for(const name of ['mainline-native-publication','execute-mainline-publication','prepare-mainline-publication','mainline-publication-safety'])
  copy(g+'/scripts/'+name+'.mjs','scripts/'+name+'.mjs')
copy(process.env.HOME+'/.local/share/fams-platform/sb-account-candidate-20261130-v1/frontend-publication-v2.mjs','lib.mjs')
copy(fs.realpathSync(pkg+'../../../../../../scripts/fams-task-recovery-lifecycle.mjs'),'old.mjs')
copy(work+'/phase18/scripts/fams-task-recovery-lifecycle.mjs','new.mjs')
copy(fs.realpathSync(pkg+'../../scope/candidate-manifest.json'),'manifest.json')
for(const f of ['check.mjs','run.mjs','crash.mjs','staged.mjs','swap.mjs','intent.mjs','restart.mjs','rounds.mjs','chain.mjs'])copy(pkg+f,f)
// Pass the already checked staged inode to the precommit hook in this copy only.
const executor=fs.readFileSync(root+'/scripts/execute-mainline-publication.mjs','utf8')
assert.equal(createHash('sha256').update(executor).digest('hex'),'7bfe95205c35aefca553702434cdc503c8eead2d67e3febcd2f9558412b1653c')
const hook='    beforeCommit();'
assert.equal(executor.split(hook).length,2)
write('scripts/witnessed.mjs',executor.replace(hook,'    beforeCommit(temporary, staged);'))
execFileSync('git',['apply',pkg+'../retire.patch'],{cwd:root})
const native=root+'/scripts/mainline-native-publication.mjs'
const text=fs.readFileSync(native,'utf8')
assert.equal(createHash('sha256').update(text).digest('hex'),'40e73c29aba082825bec1fc8c3cbc511f4863a3251bcc37db024da78a37e4ca1')
// Keep the signed legacy prefix untouched. Derive rollback from its exact body.
const rollback=text.slice(text.indexOf('async function restore('),text.indexOf('function recoveryPlan('))
  .replace('function restore(', 'function restoreMixed(')
  .replace('const payload = recoveryPayload(', 'const payload = mixedPayload(')
  .replace('        const saved = read(', `        if (row.next === null) {
          const result = moveRetired(context, row, row.original, true,
            () => fence(hooks, context, owner, 'rollback'));
          if (result.changed) restored.push(row.path);
          continue;
        }
        reconcileWitness(context,row,tools,() => fence(hooks,context,owner,'rollback'));
        const saved = read(`)
assert(rollback.includes('moveRetired(') && rollback.includes('mixedPayload('))
for(const src of [fs.readFileSync(pkg+'../preimage.fragment'),rollback,fs.readFileSync(pkg+'install.fragment')])
  fs.appendFileSync(native,'\n'+src+'\n')
assert.match(ui,/^\/home\/administrator\/\.local\/state\/fams\/r2-replay\.[A-Za-z0-9]+$/)
const shell=fs.readFileSync(work+'/isolate6.sh','utf8')
const anchor='cp -r tests scripts "$r/work/C/backend/"'
assert.equal(shell.split(anchor).length,2)
// Alter only the isolated test's origin assertion, never the service launcher.
const test=fs.readFileSync(work+'/C/backend/tests/r6switchServer.ts','utf8')
assert.equal(createHash('sha256').update(test).digest('hex'),'252fb2c90ff44e662843dd4247239a4f0800bfa308af261a30e5a5bde7a0c94b')
const begin=test.indexOf('    const isRollback =')
const end=test.indexOf('    const file = cwd',begin)
assert(begin>0&&end>begin)
const empty="assert(!readdirSync('/work/C').some(n => n.startsWith('test.db')))"
assert(test.slice(0,begin).includes(empty))
write('server.fixture',test.slice(0,begin).replace("HOME: '/tmp'", "HOME: process.env.TMPDIR || '/tmp'").replace(empty,`
  if (process.env.R6_PREVIOUS) {
    assert.match(process.env.R6_PREVIOUS,/^[0-9a-f]{64}$/)
    assert(existsSync(db))
    vacant()
  } else ${empty}`)+`    const side='target'
    const origin=(volume||'/root/tmp')+'/'+side+'/backend/dist'
    assert.equal(mount[3],origin)
    const installed=lstatSync('/tmp/'+side+'/backend/dist',{bigint:true})
    const serving=lstatSync(cwd+'/dist',{bigint:true})
    assert(installed.dev===serving.dev && installed.ino===serving.ino)
`+test.slice(end))
copy(pkg+'life.mjs','life.mjs')
// Reuse the pinned wire and socket assertions; only replace the test runner.
const drain=fs.readFileSync(work+'/C/backend/tests/r6roundDrain.test.ts','utf8')
assert.equal(createHash('sha256').update(drain).digest('hex'),'e1108e7a22f85a006a6b66ee2e3af737cac8704bfa9b4660992cf312e652f4be')
const setup=drain.indexOf('    const {prisma}')
const wire=drain.indexOf('  const owner = r.ownership()')
const endWire=drain.indexOf('  const target = process.env')
assert(setup>0 && wire>setup && endWire>wire)
write('drain.fixture',drain.slice(0,drain.indexOf("test('drain:"))+
  'export {lost}\nexport async function pad(){\n'+drain.slice(setup,drain.indexOf('  })\n  const live'))+
  '}\nexport async function drain(r:any,live:any,receipt:Receipt){\n'+drain.slice(wire,endWire)+'}\n')
const early='ip link set lo up'
assert.equal(shell.split(early).length,2)
const ledger=shell.replace(early,`
if [[ $1 = --private && \${8:-} =~ ^(round[23]|readback)$ ]]; then
  [[ $# = 9 && $9 =~ ^[0-9a-f]{64}$ ]]
  export R6_PREVIOUS=$9
  set -- "\${@:1:8}"
fi
if [[ $1 = --private && $8 =~ ^round[123]$ ]]; then
  [[ $# = 8 && $2 =~ ^fams-r6-[0-9a-f]{8}$ && $3 =~ ^[0-9]+$ && $4 =~ ^[0-9]+$ ]]
  [[ $5 = node && $6 = tests/retire19/run.mjs && $7 = 1 ]]
  private=/mnt/c/Users/Administrator/AppData/Local/Temp/$2
  [[ "$(realpath "$private")" = "$private" && "$(stat -f -c %t "$private")" = 1021997 ]]
  [[ "$(stat -c %d:%i "$private")" = "$3:$4" ]]
  mkdir "$r/work/C" "$r/work/scratch"
  export TMPDIR=/work/scratch XDG_CACHE_HOME=/work/scratch/.cache TSX_DISABLE_CACHE=1
  if [[ $8 = round1 ]]; then
    ledger=$(mktemp -d "$private/ledger-XXXXXXXX")
  else
    entries=("$private"/ledger-????????)
    [[ \${#entries[@]} = 1 ]]
    ledger=\${entries[0]}
    [[ -d "$ledger" && "$(realpath "$ledger")" = "$ledger" ]]
  fi
  mount --bind "$ledger" "$r/work/C"
  for part in backend scripts frontend skills; do
    mkdir "$r/$part"
    if [[ $8 = round1 ]]; then mkdir "$r/work/C/$part"; fi
    [[ "$(realpath "$r/work/C/$part")" = "$r/work/C/$part" && -d "$r/work/C/$part" ]]
    mount --bind "$r/$part" "$r/work/C/$part"
  done
  export FAMS_TEST_VOLUME=\${private#/mnt/c}
fi
`+early)
const home='HOME=/tmp'
assert.equal(ledger.split(home).length,2)
const isolated=ledger.replace(home,'HOME=${TMPDIR:-/tmp}')
fs.writeFileSync(work+'/transaction34.sh',isolated.replace(anchor,anchor+`
if [[ $1 = --private ]]; then
  [[ $# = 8 && $2 =~ ^fams-r6-[0-9a-f]{8}$ && $3 =~ ^[0-9]+$ && $4 =~ ^[0-9]+$ ]]
  [[ $5 = node && $6 = tests/retire19/run.mjs && $7 = 1 && $8 =~ ^(volume|stage|swap|restart|candidate|round[123]|readback)$ ]]
  private=/mnt/c/Users/Administrator/AppData/Local/Temp/$2
  [[ "$(realpath "$private")" = "$private" ]]
  mount --bind "$private" "$r/tmp"
  [[ "$(stat -c %d:%i "$r/tmp")" = "$3:$4" && "$(stat -f -c %t "$r/tmp")" = 1021997 ]]
  export R6_PRIVATE_ROOT=$2
  shift 4
  if [[ $4 =~ ^round[123]$ ]]; then
    set -- node --import tsx tests/retire19/run.mjs 1 "$4"
    cp "$r/work/C/backend/tests/retire19/drain.fixture" "$r/work/C/backend/tests/r6transactionDrain.ts"
    for tree in C N; do umount "$r/work/$tree/backend/dist"; done
    mount_ro "$r/tmp/target/backend/dist" C/backend/dist
    mount_ro "$r/tmp/target/backend/dist" N/backend/dist
    cp "$r/work/C/backend/tests/retire19/server.fixture" "$r/work/C/backend/tests/r6switchServer.ts"
  fi
fi
if [[ "$*" = *" service" || "$*" = *" drain" ]]; then
  cp "$r/work/C/backend/tests/retire19/drain.fixture" "$r/work/C/backend/tests/r6transactionDrain.ts"
  mkdir -p "$r/tmp/target/backend/dist"
  for tree in N C; do
    umount "$r/work/$tree/backend/dist"
    mount_ro "$r/tmp/target/backend/dist" "$tree/backend/dist"
  done
  cp "$r/work/C/backend/tests/retire19/server.fixture" "$r/work/C/backend/tests/r6switchServer.ts"
fi
mount_ro "$base/N/backend/dist" inputs/N
mount_ro "$base/build.ready" inputs/C
mount_ro "$base/check13/rollback/N/backend/dist" inputs/R
mount_ro "${ui}/ui6/Nbaseline/dist" inputs/old
mount_ro "${ui}/ui6/Cguard/dist" inputs/new`),{flag:'wx'})
