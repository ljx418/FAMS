// Capture from the qualified workspace once. Restore needs only the delta and two sealed volumes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { leaseFix } from '../../retirement/transaction/frontend/lease-fix.mjs'
import { patchGroupStop } from '../controller/group-stop.mjs'
import { pin, read, sha } from '../integration/plan.mjs'
import { sourceLedger } from './image-source.mjs'
import { prestage } from './prestage.mjs'
import { patchLedger } from './rollback-ledger.mjs'
import { webTypes } from './source-prepare.mjs'
import { usedKiB, withStageLock } from './stage-k11.mjs'
import { stageTools } from './stage-tools.mjs'
import { rollbackIdentity } from './identity.mjs'

const local = name => fileURLToPath(new URL(name, import.meta.url))
const kit = JSON.parse(read(local('k11-source.json'))).rebuilt.kit

async function input(work, root) {
  const {files,summary} = await sourceLedger(work)
  assert.equal(summary.sha256,kit.entry)
  const pins = {}, parts = []
  function add(name,bytes) {
    assert(!Object.hasOwn(pins,name))
    // Inventory bytes are part of the original tar, including JSON field order.
    pins[name] = {bytes:bytes.length,sha256:sha(bytes)}
    parts.push(bytes)
  }
  for (const [name,sha256] of Object.entries(webTypes))
    files[name] = {source:'d47/final/C/'+name,sha256}
  for (const [name,f] of Object.entries(files)) {
    let bytes = read(work+'/'+f.source,f.sha256)
    if (f.effective || f.maintenanceOnly) add('build/preimage/'+name,bytes)
    if (f.effective) bytes = leaseFix('src',name.slice('backend/src/'.length),bytes)
    if (f.maintenanceOnly) bytes = patchGroupStop(bytes)
    assert.equal(sha(bytes),(f.effective??f.maintenanceOnly??f).sha256,name)
    add(/^(?:backend|frontend|scripts)\//.test(name)?'C/'+name:name,bytes)
  }
  for (const n of ['retained-kernel.js','phase-read-manifest.json','source-build.mjs'])
    add('build/'+n,read(root+'/source-27/'+n))
  add('build/rows.json',read(root+'/k11-run-01/rows.json',kit.ledger))
  const inventory = JSON.stringify({entry:kit.entry,ledger:kit.ledger,pins})
  assert.equal(sha(inventory),kit.inventory)
  return Buffer.concat([Buffer.from(inventory+'\n'),...parts])
}

async function rollback(work, root) {
  const {manifest} = await prestage(work)
  const rows = JSON.parse(read(root+'/k11-run-01/rows.json',kit.ledger))
  const scope = JSON.parse(read(local('rollback-scope.json')))
  const parts = []
  for (const row of rows) {
    if (row.path===scope.route) {
      const updated = patchLedger(read(work+'/'+manifest.R[row.path].source,scope.preimage.sha256))
      row.R = pin(updated)
      assert.deepEqual(row.R,scope.postimage)
      parts.push(updated)
    } else if (row.R && row.R.sha256!==row.N?.sha256 && row.R.sha256!==row.C?.sha256)
      parts.push(read(work+'/'+manifest.R[row.path].source,row.R.sha256))
  }
  assert.equal(sha(JSON.stringify(rows)),scope.contract.rows.sha256)
  assert.equal(parts.length,17)
  const raw = Buffer.concat(parts)
  assert.equal(sha(raw),'16c3274c658b3650b023f5489e4269abe1f2467e55b2ed7aad20d5e68221556b')
  return execFileSync('/usr/bin/xz',['--stdout','--threads=1','-3'],{input:raw,timeout:10000})
}

// Test and install paths must consume the same sealed inputs, not local G1 copies.
export async function sourceTools(role) {
  assert.match(role, /^source-(42|44|47|48)$/)
  const tools = {'scope-contract.json':Buffer.from(JSON.stringify(rollbackIdentity()))}
  for (const name of ['source-kit.py','source-rebuild.sh','source-assemble.mjs'])
    tools[name] = read(local(name))
  const joint = role === 'source-47' || role === 'source-48'
  if (role === 'source-44' || joint) {
    // Preserve the sealed source-42 rebuild. The additional comparison sees its verified tree in memory.
    assert.equal(sha(tools['source-rebuild.sh']),'95a87cf62b33f6831cbebcbc1a6a602eed5d0c1b2cad3719fda509ed985ecad4')
    let delta = read(local('../regression/position/assignment-build.mjs'),
      '323a39b9a6087eec1e089c7a7b0d21ce6b9653884a88d5e23b39f64568616854')
    if (joint) {
      const script = '../regression/position/joint-build.mjs'
      read(local(script), '8a99934835e8abfb8935e840b811bf786b45eef38a7922b192efe18800530c1c')
      const { withAnalysisConflict } = await import(script)
      delta = Buffer.from(withAnalysisConflict(delta.toString('utf8')))
      assert.equal(sha(delta), '5720e570721a8928e7ef58def1d58987b51217e9caf7f15581dcb75d2bf69e44')
      if (role === 'source-48') {
        const correction = '../regression/position/joint-map.mjs'
        read(local(correction), 'ffd0262d55ec3f770aa03d391f87423b8d7067e27ce27116baafcae1670772e3')
        const { withDeclarationMap } = await import(correction)
        delta = Buffer.from(withDeclarationMap(delta.toString('utf8')))
        assert.equal(sha(delta), '10622b516ff825eacbac651903a86a9a864a736c5e8c198c5b222fab236f8502')
      }
      const route = read(local('../regression/position/analysis-conflict.mjs'),
        '2de9134d6d64a94351c12f3e82e147bf3963e4c5ef220dc9c7e77cf5dce1617a')
      execFileSync(process.execPath, ['--input-type=module','--check'], {input:route})
      tools['analysis-conflict.mjs'] = route
    }
    execFileSync(process.execPath,['--input-type=module','--check'],{input:delta})
    tools['assignment-build.mjs'] = delta
    tools['source-rebuild.sh'] = Buffer.from(tools['source-rebuild.sh'].toString()
      .replace('{source-assemble.mjs,scope-contract.json}', joint
        ? '{source-assemble.mjs,scope-contract.json,assignment-build.mjs,analysis-conflict.mjs}'
        : '{source-assemble.mjs,scope-contract.json,assignment-build.mjs}')
      .replace('node /work/source-assemble.mjs', 'node /work/source-assemble.mjs\ntimeout 135 node --max-old-space-size=2600 /work/assignment-build.mjs'))
  }
  execFileSync('/bin/bash',['-n'],{input:tools['source-rebuild.sh']})
  execFileSync(process.execPath,['--input-type=module','--check'],{input:tools['source-assemble.mjs']})
  return tools
}

// Keep the old replay independent. The new driver consumes, never rewrites, its inputs.
export async function installationTools() {
  const { installation, pinned } = await import('./install48.mjs')
  const tools = await sourceTools('source-48')
  const contract = read(local('candidate-48.json'), pinned.contractFile)
  const {build, assemble, shell} = installation({
    build: tools['assignment-build.mjs'].toString(),
    assemble: tools['source-assemble.mjs'].toString(),
    shell: tools['source-rebuild.sh'].toString(),
    contract: JSON.parse(contract),
  })
  assert.equal(sha(build), '42755d62f8133c7de774d7e0f73fce0d2ce21092b50f2568363418864d9ae41a')
  assert.equal(sha(assemble), '249210c8b19f508dc26ea205f8508b89de19d08137ba952cbc659ab5795bd091')
  assert.equal(sha(shell), 'b579ee1d70e8394bbb5ed7b25a0aac9e82ef4b3ed2ca26a536bcb192c91c9264')
  for (const input of [build, assemble])
    execFileSync(process.execPath, ['--input-type=module','--check'], {input})
  execFileSync('/bin/bash', ['-n'], {input:shell})
  return {
    ...tools,
    'scope-contract.json': contract,
    'assignment-build.mjs': Buffer.from(build),
    'source-assemble.mjs': Buffer.from(assemble),
    'source-rebuild.sh': Buffer.from(shell),
  }
}

async function delta(work, space, mode, role, root, checkLock) {
  const target = root+'/k11-'+role+'.delta.xz'
  const run = (args,input) => execFileSync('/usr/bin/python3',
    ['-IS',local('source-kit.py'),work+'/d47/bundle/payload',...args],
    {input,cwd:'/',env:{PATH:'/usr/bin:/bin',LANG:'C'},timeout:30000,maxBuffer:600*1024})
  const before = usedKiB(work,space)
  if (mode !== '--verify') {
    const bytes = role==='source' ? run(['--capture'],await input(work,root)) : await rollback(work,root)
    const allocation = Math.ceil(bytes.length/4096)*4
    assert(bytes.length && allocation<=(role==='source'?600:96) && before+allocation+384<141384,'capacity')
    const stat = fs.statfsSync(root)
    assert(stat.bavail*stat.bsize>2**30,'disk reserve')
    if (mode==='--check') return console.log(JSON.stringify({before,allocation,...pin(bytes)}))
    checkLock()
    assert.equal(usedKiB(work,space),before)
    fs.writeFileSync(target,bytes,{mode:0o400,flag:'wx',flush:true})
    read(target,sha(bytes))
  }
  checkLock()
  const args = ['--delta',root+'/k11-source.delta.xz']
  if (role==='rollback') args.push('--rollback',target)
  const receipt = JSON.parse(run(args))
  assert.equal(role==='source'?receipt.delta:receipt.rollback,sha(read(target)))
  for (const key of ['tar','bytes','files','inventory']) assert.equal(receipt[key],kit[key])
  const after = usedKiB(work,space)
  assert(after<141384 && (mode!=='--verify' || after===before))
  console.log(JSON.stringify({before,after,...receipt}))
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [,,work,space,mode,role='source'] = process.argv
  assert(process.argv.length<=6 && /^(source|rollback|source-\d{2})$/.test(role))
  assert(['--check','--stage','--verify'].includes(mode))
  if (['source-49', 'source-50', 'source-51'].includes(role)) {
    const { targetedInputsFromBundle } = await import('./targeted-inputs.mjs')
    const { withProbes } = await import('./installed-probes.mjs')
    const layer = role === 'source-49' ? null : await import('./runtime-layer.mjs')
    const budget = role === 'source-51' ? await import('./probe-budget.mjs') : null
    const tools = await installationTools()
    await stageTools(work,space,role,mode,root => {
      const { shell, runner } = withProbes({
        shell: tools['source-rebuild.sh'].toString(),
        fixtures: targetedInputsFromBundle(root + '/d47/bundle'),
      })
      assert.equal(sha(shell), '0f72c3b09975292c750bc7e18e499337175496cdda5a9ef3e5c923d0525b24ce')
      assert.equal(sha(runner), '8c0a77fcb234d97be1802dce2f76ca74245d91c52a5eff8041be13be855590c0')
      const mounted = layer ? layer.withRuntimeLayer(shell) : shell
      if (layer) assert.equal(sha(mounted), 'fdde11440fda3696e51d864763e20c050b153b8f0e8f23af25815a10555c8acd')
      const driver = budget ? budget.withProbeBudget(mounted) : mounted
      if (budget) assert.equal(sha(driver), 'a3db255b884eab74fd85529d25f69daddde9e6e9cecf380182a4834676809337')
      execFileSync('/bin/bash', ['-n'], {input:driver})
      execFileSync(process.execPath, ['--input-type=module','--check'], {input:runner})
      return { ...tools, 'source-rebuild.sh':Buffer.from(driver), 'installed-probes.mjs':Buffer.from(runner) }
    }, 'source-rebuild.sh')
  } else if (role.startsWith('source-')) {
    const tools = await sourceTools(role)
    await stageTools(work,space,role,mode,()=>tools,'source-rebuild.sh')
  } else {
    await withStageLock(work,space,(root,checkLock)=>delta(work,space,mode,role,root,checkLock))
  }
}
