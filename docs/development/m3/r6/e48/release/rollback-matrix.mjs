// Derive only from the reviewed controller assembly and K11 regression list.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { original, amended, script, patchGroupStop } from '../controller/group-stop.mjs'
import { scopeInputs } from '../controller/scope-prepare.mjs'
import { prepare as prepareHooks } from '../regression/detail-hooks.mjs'
import { read, sha } from '../integration/plan.mjs'
import { rollbackIdentity } from './identity.mjs'
import { stageTools } from './stage-tools.mjs'

function once(text,from,to) {
  const parts=text.split(from)
  assert.equal(parts.length,2,from)
  return parts.join(to)
}

function assembly(input) {
  let entry=once(input,'[[ $mode = candidate && -z "$compile" && -z "$variant" && $decision = 0 ]]',
    ['[[ -z "$compile" && $# = 5 && $1 = node && $2 = --import && $3 = tsx && $4 = --test ]]',
     '[[ $5 =~ ^tests/[a-zA-Z0-9_.-]+\\.test\\.(ts|mjs)$ ]]',
     'suite="$tools"'].join('\n'))
  entry=once(entry,'delta="$tools"','delta="$(dirname "$suite")/scope-38"')
  const safety=[
    'check_script(){ [[ -f "$1" && ! -L "$1" && "$(sha256sum "$1" | cut -d" " -f1)" = "$2" ]]; }',
    'check_script "$suite/'+script+'" '+amended,
    'amend(){',
    '  local file="$r/work/$1/scripts/'+script+'"',
    '  check_script "$file" '+original,
    '  mount --bind "$suite/'+script+'" "$file"',
    '  mount -o remount,bind,ro,nosuid,nodev "$file"',
    '  check_script "$file" '+amended,
    '  echo "E48_LIFECYCLE_LAYER $1 '+amended+'"',
    '}',
    'check_script "$r/work/N/scripts/'+script+'" '+original,
    'echo "E48_LIFECYCLE_LAYER N '+original+'"',
    'amend C',
    'amend R',
  ]
  for(const role of ['R','candidate']) {
    const anchor=role==='R'?'mount_ro "$asm/R/scripts" R/scripts':'  mount_ro "$base/C/scripts" candidate/scripts'
    entry=once(entry,anchor,[anchor,...(role==='R'?safety:['  amend candidate'])].join('\n'))
  }
  execFileSync('bash',['-n'],{input:entry})
  return Buffer.from(entry)
}

export async function matrixTools(work) {
  const root=work+'/e48/plan-a-integration/'
  const prior=await scopeInputs(work)
  for(const [file,b] of Object.entries(prior)) read(root+'scope-38/'+file,sha(b))
  const entry=read(root+'scope-38/entry.sh','470693b1e6ab6f2b6468bd41c539be81b95be80f1f52c23f168c253672aeb38d')
  const source=work+'/d47/verification/assembled/'
  for(const role of 'NCR') read(source+role+'/scripts/'+script,original)
  const safety=patchGroupStop(read(work+'/d47/final/C/scripts/'+script,original))
  assert.equal(sha(safety),amended)
  const previous=assembly(entry.toString())
  const driver='aae61f55cb83ec84679a57f8db696e6f855e45479461c117ba767c41019c2d5a'
  assert.equal(sha(previous),driver)
  read(root+'replay-39/entry.sh',driver)
  const {files,fixtureId}=prepareHooks(work,'k11hooks-13')
  assert.equal(fixtureId,'3de1b4efce93d0754e1cb94684bfd21b5c6a3eeda303913b227ede2a43e996b2')
  for(const [f,body] of Object.entries(files)) read(root+'k11hooks-13/'+f,sha(body))
  // The accepted fixture amendment is an insertion at one exact marker.
  const base=read(root+'k11-run-01/entry.sh','85ae83956e9c7ca223ef5619c805b84677d53479093b0c64e87e0f108c704047').toString()
  const marker='incled="$E48_G6/rows.json"'
  const hook=files['entry.sh']
  const patch=hook.slice(base.indexOf(marker),hook.indexOf(marker))
  assert(patch.includes('E48_K11_HOOKS '+fixtureId))
  assert.equal(once(base,marker,patch+marker),hook)
  const final=once(previous.toString(),marker,patch+marker)
  execFileSync('bash',['-n'],{input:final})
  return {'entry.sh':Buffer.from(final),[script]:safety}
}

export async function recheck(work,space) {
  const base=work+'/e48/plan-a-integration/'
  const path=base+'replay-40'
  const tools=await matrixTools(work)
  for(const [f,b] of Object.entries(tools)) read(path+'/'+f,sha(b))
  const contract=rollbackIdentity()
  const raw=read(base+'k11hooks-13/matrix.mjs','71697abd89b884ac586c59fa25b123429e26aa8645ce2b0ffa782c687c1d24b7').toString()
  // Keep the old input pin; the new ledger is materialized only in tmpfs.
  let code=once(raw,"verified(runner + '/rows.json', layers.ledger)",
    "verified(runner + '/rows.json', '"+contract.ledgerBefore+"')")
  code=once(code,contract.prior.digest,contract.R.digest)
  code=once(code,"ledger: '"+contract.ledgerBefore+"'","ledger: '"+contract.contract.rows.sha256+"'")
  code=once(code,"'bash', runner + '/entry.sh', ...row.flags","'bash', vars.TOOLS + '/entry.sh', ...row.flags")
  code=once(code,'assert(kib < 141384,','assert(kib + 128 < 141384,')
  code=code.replaceAll('e48-k11-','e48-k11lr-')
  const m=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
  const spec=m.plan(work,space)
  spec.variables.TOOLS=path
  assert.equal(spec.variables.EXP_R,contract.R.digest)
  assert.equal(spec.rows.length,108)
  assert.equal(spec.rows.filter(r=>r.cls==='rollback').length,15)
  const affected=spec.rows.filter(r=>Object.hasOwn(prepareHooksList,r.test))
  assert.deepEqual(affected.map(r=>r.num),['004','009','010','011','012','015','019','027','032','034'])
  const order=[...spec.rows].sort((a,b)=>priority(a)-priority(b))
  const pins={generator:sha(code),layers:m.layers,tests:sha(JSON.stringify(spec.rows)),entry:sha(tools['entry.sh']),maintenance:amended}
  return {m,spec,order,pins,id:sha(JSON.stringify(pins))}
}

const prepareHooksList=JSON.parse(read(fileURLToPath(new URL('../regression/detail-hooks.json',import.meta.url)),
  'f7a56b420ceee669c030393d6da1bd5b29784ac77dd3b218b3be3b68fd0d205b'))
function priority({num,cls,test}) {
  if(Object.hasOwn(prepareHooksList,test)) return -1
  if(num==='051') return 0
  if(cls==='rollback') return 1
  if(cls==='life') return 2
  if(['003','082','090','101','106'].includes(num)) return 3
  return 4
}

export function assertMounts(bytes,row) {
  const lines=bytes.toString().split(/\r?\n/)
  const expected=['N '+original,'C '+amended,'R '+amended]
  if(row.decision) expected.push('candidate '+amended)
  assert.deepEqual(lines.filter(l=>l.startsWith('E48_LIFECYCLE_LAYER ')),expected.map(t=>'E48_LIFECYCLE_LAYER '+t))
  const {prior,R}=rollbackIdentity()
  assert.deepEqual(lines.filter(l=>l.startsWith('{"label":"account-scope-')).map(l=>JSON.parse(l)),[
    {label:'account-scope-before',...prior,links:0,ok:true,problems:[]},
    {label:'account-scope-after',...R,links:0,ok:true,problems:[]},
  ])
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [,,work,space,mode]=process.argv
  const files=await matrixTools(work)
  await stageTools(work,space,'replay-40',mode,()=>files,'entry.sh')
  if(mode==='--verify') console.log((await recheck(work,space)).id)
}
