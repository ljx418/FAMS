// Resolve immutable inputs for whole-tree staging. No copies, mounts or live paths.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {LAYERS, LIFECYCLE, ROOT_ENTRIES, R_ENTRIES} from '../../retirement/transaction/bundle/tools/d47f-contract.mjs'
import {layerDigest} from '../../retirement/transaction/bundle/tools/d47f-layer.mjs'
import {read, sha, plan} from '../integration/plan.mjs'
import {k11Identity} from './identity.mjs'

const original = 'd47/final/'
const rollback = original + 'check13/rollback/N/backend/dist'
const increment = 'd47/release-tools/increment/payload/'
const integration = 'e48/plan-a-integration/'
const runner = integration + 'k11-run-01/'
const dist = 'backend/dist/'
const assets = 'frontend/dist/assets/'
const roles = ['N', 'C', 'R']

export function verifyRollbackInput({digest,files,bytes,links}) {
  assert.deepEqual([digest,files,bytes,links],
    [LAYERS.rInput,LAYERS.rInputFiles,LAYERS.rInputBytes,0], 'not the frozen check13 rollback input')
}

export function rollbackRoot(work) {
  const dir = path.join(work,rollback)
  assert.equal(fs.realpathSync(dir),dir)
  verifyRollbackInput(layerDigest(dir))
  return dir
}

// Missing increment files must fail, not fall through to an older matching name.
function resolver(work, identity) {
  const base = {N:original+'N/backend/dist', C:original+'build.ready', R:rollback}
  const overrides = {N:new Map(), C:new Map(), R:new Map()}
  for (const {target} of ROOT_ENTRIES) if (target.startsWith('build.ready/'))
    overrides.C.set(target.slice('build.ready/'.length), increment+'root/'+target)
  for (const {rel} of R_ENTRIES) overrides.R.set(rel,increment+'assembled-R/'+rel)
  const list = read(work+'/'+runner+'files.txt',identity.payload).toString().trimEnd().split('\n')
  const counts = {C:0,R:0}
  for (const line of list) {
    const [,key] = line.split('  ')
    const role = key.startsWith('root:build.ready/') ? 'C' : key.startsWith('assembled-R:') ? 'R' : null
    if (!role) continue
    const rel = key.slice((role === 'C' ? 'root:build.ready/' : 'assembled-R:').length)
    assert(!overrides[role].has(rel))
    overrides[role].set(rel,runner+'payload/'+key.replace(':','/'))
    counts[role]++
  }
  assert.deepEqual(counts,{C:27,R:2})
  return (role,key) => {
    if (key === LIFECYCLE.path) return original+LIFECYCLE.source[role]
    if (key.startsWith('frontend/dist/')) return role === 'C' ? integration+'stage-01/'+key
      : original+'ui6/Nbaseline/'+key.slice('frontend/'.length)
    assert(key.startsWith(dist))
    const name = key.slice(dist.length)
    return overrides[role].get(name) ?? base[role]+'/'+name
  }
}

export function retain(previous, target, extra) {
  const result = new Map(target)
  for (const key of extra) {
    assert(key.startsWith(assets) && /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(key.slice(assets.length))
      && !result.has(key), 'invalid retained resource')
    const entry = previous.get(key)
    assert(entry, 'missing retained resource')
    result.set(key,entry)
  }
  return result
}

export async function prestage(work) {
  assert.equal(fs.realpathSync(work),work)
  assert.match(path.basename(work),/^r2-replay\.[A-Za-z0-9]{8}$/)
  const identity = k11Identity()
  const {contract} = JSON.parse(read(fileURLToPath(new URL('k11-plan.json',import.meta.url)),
    'c42d813803a8a5a6b0fa11408ff6e3fa10119ab88ff25b5b3c916cbdfb2dc42b'))
  const rows = JSON.parse(read(work+'/'+runner+'rows.json',identity.ledger))
  rollbackRoot(work)
  const source = resolver(work,identity)
  const trees = {}, files = {}
  for (const role of roles) {
    files[role] = new Map()
    trees[role] = new Map()
    for (const row of rows) {
      if (!row[role]) continue
      const name = source(role,row.path)
      const bytes = read(work+'/'+name,row[role].sha256)
      assert.equal(bytes.length,row[role].bytes,row.path)
      files[role].set(row.path,{source:name,...row[role]})
      trees[role].set(row.path,row[role])
    }
  }
  const actual = await plan(work+'/'+original+'C/backend/tests/retire19/frontend',trees)
  assert.deepEqual(actual.summary,contract.after)
  const staged = {N:files.N}
  for (const leg of actual.legs) {
    const next = retain(staged[leg.from],files[leg.to],leg.retain)
    for (const key of leg.reuse) {
      const existing = staged[leg.from].get(key)
      const wanted = files[leg.to].get(key)
      assert(existing && wanted && existing.sha256 === wanted.sha256 && existing.bytes === wanted.bytes)
    }
    // Returning from R must yield exactly the same C as the forward step.
    if (staged[leg.to]) assert.deepEqual(next,staged[leg.to])
    else staged[leg.to] = next
  }
  const manifest = Object.fromEntries(roles.map(role=>[role,Object.fromEntries(staged[role])]))
  const summary = {}
  for (const role of roles) {
    const values = [...staged[role].values()]
    summary[role] = {files:values.length, retained:values.length-files[role].size,
      bytes:values.reduce((n,entry)=>n+entry.bytes,0),
      blocks4KiB:values.reduce((n,entry)=>n+Math.ceil(entry.bytes/4096),0),
      digest:sha(JSON.stringify(manifest[role]))}
  }
  return {ledger:identity.ledger, summary, manifest}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, flag] = process.argv
  assert(process.argv.length === 3 || (process.argv.length === 4 && flag === '--files'))
  const {ledger,summary,manifest} = await prestage(work)
  console.log(JSON.stringify({scope:'K11 source inventory, not installed',ledger,summary,
    ...(flag ? {manifest} : {})}))
}
