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
for(const f of ['check.mjs','run.mjs','crash.mjs'])copy(pkg+f,f)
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
fs.writeFileSync(work+'/transaction22.sh',shell.replace(anchor,anchor+`
mount_ro "$base/N/backend/dist" inputs/N
mount_ro "$base/build.ready" inputs/C
mount_ro "$base/check13/rollback/N/backend/dist" inputs/R
mount_ro "${ui}/ui6/Nbaseline/dist" inputs/old
mount_ro "${ui}/ui6/Cguard/dist" inputs/new`),{flag:'wx'})
