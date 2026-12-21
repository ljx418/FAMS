// Keep #36 exactly reproducible. Only changed tools are persisted for its successor.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { k11Identity, rollbackIdentity } from '../release/identity.mjs'
import { derive } from '../release/rollback-plan.mjs'
import { stageTools } from '../release/stage-tools.mjs'
import { continuationInputs } from './continuation-prepare.mjs'

function once(source,from,to) {
  const parts=source.split(from)
  assert.equal(parts.length,2,from)
  return parts.join(to)
}

function layer(label,{digest,files,bytes}) {
  return 'node "$tools/e48-layer-cli.mjs" "$e/rollback/N/backend/dist" --label '+label+
    ' --expect '+digest+' --files '+files+' --bytes '+bytes
}

const driver='e48-control-k11.mjs'
export async function scopeInputs(work) {
  const before=continuationInputs(work)
  assert.equal(sha(before[driver]),'5286bd82658812200244d7883b89197cf626247a42fcff2d48ca6ba51a730ce6')
  const base=work+'/e48/plan-a-integration/'
  for(const [name,bytes] of Object.entries(before)) read(base+'continuation-36/'+name,sha(bytes))
  const {file,manifest}=await derive(work)
  assert.deepEqual(manifest,rollbackIdentity())
  const {R,prior,ledgerBefore,contract,budget}=manifest
  const bundle=base+'k11-run-01/'
  read(work+'/d47/final/C/backend/tests/retire19/rows.json','2f17d527c92f0b7299e856349af491d127bb2f6eabbb885c8534c2ca72999401')
  assert.deepEqual(read(bundle+'payload/root/C/backend/tests/retire19/rows.json',ledgerBefore),
    read(bundle+'rows.json',ledgerBefore))
  const delta={
    'rollback-route.mjs':file,
    'scope-contract.json':Buffer.from(JSON.stringify(manifest)),
    'scope-install.mjs':read(fileURLToPath(new URL('scope-install.mjs',import.meta.url))),
  }
  let service=before[driver].toString()
  for(const [from,to] of [
    [prior.digest,R.digest], [String(prior.bytes),String(R.bytes)],
    ['deeb4bb4',R.digest.slice(0,8)], ['28,045,712',R.bytes.toLocaleString('en-US')],
    [ledgerBefore,contract.rows.sha256], ['2be785a9 /',contract.rows.sha256.slice(0,8)+' /'],
    ['e48-k11l-control-ncrc','e48-k11lr-control-ncrc'], ['E48_K11L_CONTROL ','E48_K11LR_CONTROL '],
  ]) service=once(service,from,to)
  delta[driver]=Buffer.from(service)
  for(const f of ['runtime-k11.mjs','slots.mjs'])
    delta[f]=Buffer.from(once(before[f].toString(),ledgerBefore,contract.rows.sha256))
  const code=before['compact-live.mjs'].toString()
  const literal='{kib:61972,consolidated:580,retained:43,moves:[580,655,623]}'
  delta['compact-live.mjs']=Buffer.from(once(once(code,literal,JSON.stringify(budget)),
    'assert.equal(kib,61972)','assert.equal(kib,'+budget.kib+')'))
  const lines=[
    '[[ $mode = candidate && -z "$compile" && -z "$variant" && $decision = 0 ]]',
    'delta="$tools"','prev="$(dirname "$tools")/continuation-36"',
    '[[ "$(realpath -e "$prev")" = "$prev" && "$(realpath -e "$delta")" = "$delta" ]]',
    'tools=/tmp/scope-tools','mkdir -m 700 "$tools"',
  ]
  for(const [name,data] of Object.entries({...before,...delta})) {
    assert.match(name,/^[a-z0-9-]+\.(mjs|sh|json)$/)
    const src=(Object.hasOwn(delta,name)?'$delta/':'$prev/')+name
    lines.push('[[ -f "'+src+'" && ! -L "'+src+'" ]]',
      'cp "'+src+'" "$tools/'+name+'"',
      '[[ "$(sha256sum "$tools/'+name+'" | cut -d" " -f1)" = "'+sha(data)+'" ]]')
    if(name.endsWith('.mjs') && Object.hasOwn(delta,name))
      execFileSync(process.execPath,['--input-type=module','--check'],{input:data})
  }
  const entry=read(base+'k11-run-01/entry.sh',k11Identity().entry)
  let script=once(entry.toString(),'r=/tmp/root',[...lines,'r=/tmp/root'].join('\n'))
  const at='ip link set lo up'
  script=once(script,at,[at,layer('account-scope-before',prior),
    'node "$tools/scope-install.mjs" route',layer('account-scope-after',R)].join('\n'))
  script=once(script,'cp "$incled" "$r/work/C/backend/tests/retire19/rows.json"',
    'node "$tools/scope-install.mjs" rows "$incled"')
  execFileSync('bash',['-n'],{input:script})
  delta['entry.sh']=Buffer.from(script)
  return delta
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [,,work,space,batch,mode]=process.argv
  assert.match(batch,/^scope-\d{2}$/)
  const inputs=await scopeInputs(work)
  console.log(JSON.stringify(rollbackIdentity().slots))
  await stageTools(work,space,batch,mode,()=>inputs,driver)
}
