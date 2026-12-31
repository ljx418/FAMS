// Rehearsal only. Every path comes from the selected sealed manifest; the only
// writes are in a fresh /work/C/app in the private mount and network namespaces.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { verifyGate } from './maintenance-reader.mjs'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { reviewPreimage } from '../release/bplus/change-inventory.mjs'
import { fixtureSize, imageAllocationKiB, threeBackupFootprint, temporaryPlan, temporaryHeadroom } from './volume-admission.mjs'

const root = '/work/C/app'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const digest = value => hash(JSON.stringify(value))
const read = f => fs.readFileSync('/work/' + f)
const oldInventory = '06e387db7a45aacd0d3d0d6c5b645adfcf166aa3f4bc7e5b9e3fe6ec249b1fd0'
const oldActions = [
  '79efbcf8fb4937fe0b07d992710b9532713ab3e8e2dc8d77cf9c049c6957e707',
  'cf008b67c6cbb7f964a23ac6ebaf373d4a57e1bdeebb6a90b12e884d15213bfb',
  '91a725f1ed3d580ad9721e0db2591467b17c49080bea04eb1b651f839f4a4de1',
]
const missing = file => !fs.lstatSync(file, { throwIfNoEntry:false })
const metadata = bytes => ({ sha256:hash(bytes), bytes:bytes.length })
const ordinal = (a,b) => a < b ? -1 : a > b ? 1 : 0

export function assertRehearsal() {
  assert.equal(process.env.FAMS_ENVIRONMENT, 'development')
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
  assert.equal(process.cwd(), '/work/C/backend')
  assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo'])
  assert(missing('/mnt') && missing('/home') && missing('/root'))
  assert.equal(fs.statfsSync('/work').type, 0x01021994)
  assert.equal(fs.realpathSync(root), root)
  const pin = JSON.parse(read('test-volume.json'))
  const native = pin.mode === 'windows'
  assert(native || pin.mode === 'memory')
  if (pin.temporary !== undefined) assert(native,'TEMPORARY_SCOPE')
  const state = root + '/backend/prisma'
  for (const [file, expected] of [[root,pin.code],[state,pin.state]]) {
    assert.equal(fs.realpathSync(file), file)
    const stat = fs.lstatSync(file, { bigint:true })
    assert(stat.isDirectory())
    assert.deepEqual([String(stat.dev),String(stat.ino)], expected)
    assert.equal(fs.statfsSync(file).type, native ? 0x01021997 : 0x01021994)
  }
  assert.equal(pin.code[0], pin.state[0])
  assert.notEqual(pin.code[1], pin.state[1])
  return pin
}

function imagePlan() {
  const raw = read('changes.json')
  const pinned = hash(raw)
  const optimized = pinned === 'fa330d0b0e1768ddaa0c697590676bf273f85c5090c3fb9560450ca2fe016b50'
  const action = pinned === 'dc26b4e7eda1961f6a1ad2665ac9bd1cbe9886e78cc70cadb1e30ac58996dd4e'
  const taskStatus = pinned === '4f60551efd2d8293cd75da878a6f3d59dfa38ad8496b104cc8b7e7237ff1e731'
  const phaseBound = pinned === 'b4b9d32fc9820525c0368cf76dfc67c51a4afa96f300fc56576965e4f79e4ea1'
  const boundLaunch = pinned === '6fa48c77681a94d8fb2ba6c6bc01e2f1f5f8b78deb5dea4d2c71e76661c682a1'
  const entry = pinned === 'fd817e4f2b40b578e0739e344e2e4c3dba29490545d4728038c639b2ef534ed9'
  const list = pinned === '53ca136d01d48bc641a2a530e33d3dd1c8a61c84b9d5ea6d3a797ab5656f59d1'
  const detail = pinned === 'eb79a1f5b81b919afb28296fa5532f3677b0a85888dd8fa5458cc34b0643cb05'
  const initialize = pinned === '4c89602560465e23a71fc80d554ff25bd1d356546c91f8c2e8421cfc8e1f491b'
  const available = pinned === '8d6083ed363d2b868b179c30cf67ab4e3ac44cb0f53a93b5db593f20dbd6be29'
  assert(available || initialize || detail || list || entry || boundLaunch || phaseBound || taskStatus || action || optimized || pinned === oldInventory, 'UNBOUND_INVENTORY')
  const actions = available ? [
    '19fecf7621b43b831714cdf9323d590a0eaad05cbab5d5fff05fee037fd89ad4',
    'fefb4c2d323812c04963b8b1c09b8e42931b3d74026a6f258e510211cdc15d91',
    'e831eaf3910bf5ebfde1b0ba94085c87f0544bd0220efdf1ae4f27bb2f94d88b',
  ] : initialize ? [
    'c7ced9158b136ec396e84834d278d4565ce151e5acc968de06b4eb90dc14f72a',
    'e2c9769c66acf023b441c7502c0a8990a659f02987a8619666c0e6f0e1f554d8',
    '54f27fd96e993c46f76dfa1baa863e4639cf9bcbed8eb8bd1b70ff5ed82eb0d0',
  ] : detail ? [
    '5553cc2ac83cc9703b39e374d9efd8557d5b5b9b948a2a5dddfbaa6dea6a936b',
    'abb081feb4bd021528d8c112fca6c3c15cefcaf37dc80229890fb3d64353e92c',
    '1c69c597b48374ef9aeddb47b2b91c6513b2e3cc76b3fd11481e5508b94d7f26',
  ] : list ? [
    '00b3dd5a88683e03edd6606ebd335d84bf52a4247f524fa6f74434946aa43c92',
    'e24bd0aba2c3f915ad3eabc89be1a888ba6b0167e94f0e0b12c327d51eb385d8',
    '1db6f9273564d738c828c2a6a01bc2518d132c64dcec0f3c49aa0336953e2cab',
  ] : entry ? [
    'fc0e4f4879b92022387c4ddb5ea19f243e08ad62bf92637b57f4eda2f30fae49',
    'f77ba0b2552412bfa2517d74c04b0706fca69287078522efa0fdb2ca17dfe69c',
    '35cb8ac774166641cf0a70f3279002bcf005e7ffdfda85e9e097d4ca26d045c8',
  ] : boundLaunch ? [
    '1e9620c6f80fe9d463dfe2229d70e3da43abadb5072977c95d0cf33b94927bb4',
    'eadd26214148df0a1d443b04b6fb23f71d5fd64e8664a8b392619be8f78e4dc9',
    'e52bc18b8acf71ea977531c85d007bd96603cf79650d47f879ca15383668bda5',
  ] : phaseBound ? [
    '2af64dd3e169b24191f2d747c19608f1adbef3590152a0cfd2504ddd407b4768',
    'd0874b9ded7163974902529f40389bd22964cdc7dc6e110be860304e55166479',
    'f36bd14414cae7ad8197a65d2ee57e009a47d97d5a75e03c807fb64334998953',
  ] : taskStatus ? [
    '337e974397c592169f565956acde4f35cd99f0c172857f8278a74c5eafb97ca9',
    '70c61acc1cfb4ae5551958f0c10a68f3c22b0bf26435d0e96d9e5d756d27eaf8',
    '848569f9cc630dc89161b7c4137a630b82eb05c10abe419906c62d0729ca3e4e',
  ] : action ? [
    'ae648f11ed104f743eb242669d1fdfca577f76cf7c8e328559bee91bc4a8169c',
    'b980815ac3d1f04a28ab512cd301b758411bfd5e32638948b3e516da69fd3f6d',
    '4202861d4d0649d09b6ce4c10977121e5071ec70840eeec69a5630087d1bb687',
  ] : optimized ? [
    '1b9215fb9ab3422b4bf7dad31789e007e31e1c14aa4a75c00b7be4975a0029c4',
    '3bab1e284cd41cfb79bfa9a74d74c25cb296cce02e0f8f296ca5309ea7852102',
    '86dc1eb9d61f86da3bd1793fc37f3b4df049a5a15daa6401955ba41bac1de4dd',
  ] : oldActions
  const inventory = JSON.parse(raw)
  assert.equal(digest(inventory), pinned)
  const { rows, legs } = inventory
  const { protectedNames, outside } = JSON.parse(read('test-names.json'))
  assert.equal(digest(protectedNames), 'c92bafe347d4e8a9f6f74022a1ecc5cb951f3b362dfca022072190ea3ae5c6b5')
  assert.equal(digest(outside), '7275937187c30e80185b805bb7b4078183192223439f5c733f55e7939d13e0a9')
  const before = rows.filter(r => r.N || protectedNames.includes(r.path)).map(r => [r.path,r.N ?? r.C ?? r.R])
  const extras = outside.map(name => [name,metadata(Buffer.from('synthetic-only:' + name))])
  const reviewed = reviewPreimage(inventory, pinned, [...before,...extras])
  assert.deepEqual(reviewed.preserved, protectedNames)
  assert.equal(reviewed.outsideCount, 582)
  assert.deepEqual(reviewed.stages.map(s => s.digest), actions)
  return { rows, actions, outside, keep:new Set([...protectedNames,...outside]),
    expected:new Map([...before,...extras]), stages:legs.map(leg => leg.changes.filter(c => !protectedNames.includes(c.path))) }
}

const pool = root + '/.isolated-reserve'
const active = file => root + '/' + file
const slot = (file, image) => pool + '/' + hash(file + ':' + image.sha256)
let expectedDevice
async function boundedReads(start,stop,apply) {
  let failed=false
  async function worker() {
    while(!failed && start<stop) {
      const index=start++
      try { await apply(index) }
      catch(error) { failed=true; throw error }
    }
  }
  const completed=await Promise.allSettled(Array.from({length:Math.min(6,stop-start)},worker))
  for(const result of completed) if(result.status==='rejected') throw result.reason
}

// The manifest binds paths, not a bag of interchangeable files. Within each
// half, work only on distinct names; the entry page is a serial barrier.
export async function imageRange(changes, start, end, apply) {
  assert(Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
    start >= 0 && start <= end && end <= changes.length)
  const names = new Set()
  let entry = -1
  for (let i=start;i<end;i++) {
    const name=changes[i].path
    assert(typeof name==='string' && name && !names.has(name.toLowerCase()), 'IMAGE_ALIAS')
    names.add(name.toLowerCase())
    if(name==='frontend/dist/index.html') entry=i
  }
  assert(entry===-1 || entry===end-1 || entry===start, 'IMAGE_ENTRY_ORDER')
  if(entry===start) await apply(start++)
  const stop=entry>=start && entry===end-1 ? entry : end
  await boundedReads(start,stop,apply)
  if(entry===stop) await apply(entry)
}

const fio=fs.promises
async function identity(file) {
  const st = await fio.lstat(file, { bigint:true })
  assert(st.isFile() && st.nlink===1n && expectedDevice===String(st.dev))
  return [st.ino,st.size,st.mtimeNs].join(':')
}
async function relocate(from,to,image,id) {
  assert.equal(await identity(from),id,'UNBOUND_PATH')
  assert.deepEqual(metadata(await fio.readFile(from,{flag:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW})),image)
  assert.equal(await identity(from),id,'SOURCE_DRIFT')
  await fio.lstat(to).then(()=>assert.fail('TARGET_OCCUPIED'), error=>{ if(error.code!=='ENOENT') throw error })
  await fio.rename(from,to)
  assert.equal(await identity(to),id,'RENAME_IDENTITY')
}

// Only the isolated C -> R worker exits at the completed prefix. Custody
// stays with the parent. An incomplete or unrecognised journal never resumes.
export async function interruptedPrefix() {
  const {portRows}=await import("../scripts/fams-lifecycle-coordination.mjs")
  expectedDevice=assertRehearsal().code[0]
  assert.equal(process.argv[1],undefined)
  const parent = process.ppid
  const {stages,keep,actions} = imagePlan()
  const changes = stages[1]
  const offset = Math.floor(changes.length/2)
  const journal = pool + '/handoff-1'
  const batch = JSON.parse(fs.readFileSync(journal))
  assert(batch.from==='C' && batch.next==='R' && batch.delta===actions[1])
  const rows = JSON.parse(fs.readFileSync(0))
  assert.equal(rows.length,offset)
  const check = () => {
    assert(parent>1 && process.ppid===parent)
    assert.equal(JSON.parse(fs.readFileSync(root+'/.maintenance-lease/owner.json')).pid,parent)
    verifyGate(root+'/.runtime/fams-launcher.lock',parent)
    assert(missing(root+'/backend/prisma/dev.db.writer.lock'))
    for (const port of [3000,4000]) assert.equal(portRows(port).length,0)
  }
  check()
  await imageRange(changes,0,offset,async i=>{
    const {path:file,before,after}=changes[i]
    assert(!keep.has(file))
    if(before) await relocate(active(file),slot(file,before),before,rows[i][0])
    if(after) await relocate(slot(file,after),active(file),after,rows[i][1])
  })
  check()
  fs.writeFileSync(journal+'.pause',JSON.stringify({ ...batch, offset }),{flag:'wx',mode:0o600,flush:true})
  process.exitCode=75
}

// These two bind mounts are the only writable Windows trees in the harness.
// Recheck their identities, not just the available blocks of an arbitrary path.
function temporaryMeter(pin, ledgerBytes, layout) {
  const plan = temporaryPlan(pin,ledgerBytes,layout,fs.readFileSync('/proc/self/mountinfo','utf8'))
  const state = root+'/backend/prisma'
  const backup = /^backups\/automatic\/dev-\d{8}T\d{9}Z\.db(?:\.partial)?$/
  let phase = 'seed'
  let last = -Infinity
  const sample = next => {
    if (next) phase = next
    if (!next && performance.now()-last < 500) return
    assert.deepEqual(assertRehearsal(),pin)
    const payloads = []
    let supportKiB = 0
    const inspect = (file,relative) => {
      const st = fs.lstatSync(file,{throwIfNoEntry:false})
      if (!st) return // a partial may have just been atomically published
      assert(String(st.dev) === pin.state[0],'TEMPORARY_DEVICE')
      if (st.isDirectory()) {
        supportKiB += 4
        for (const name of fs.readdirSync(file)) inspect(file+'/'+name,relative+name+'/')
        return
      }
      assert(st.isFile() && st.nlink === 1,'TEMPORARY_FILE')
      const name = relative.slice(0,-1)
      if (name === 'dev.db' || backup.test(name)) payloads.push(st)
      else supportKiB += Math.max(Math.ceil(st.size/4096)*4,Math.ceil(st.blocks/2))
    }
    inspect(state,'')
    for (const dir of ['logs','.runtime','.maintenance-lease']) inspect(root+'/'+dir,dir+'/')
    const result = temporaryHeadroom(plan,phase,fs.statfsSync(state),payloads,supportKiB)
    if (next) console.log('VOLUME',JSON.stringify(result))
    last = performance.now()
  }
  sample(pin.restoreWide===true ? 'backup3' : 'seed')
  return sample
}

export async function prepareImages() {
  const pin = assertRehearsal()
  expectedDevice=pin.code[0]
  const { rows, outside, keep, expected, stages, actions } = imagePlan()
  const source = '/work/C/test.db'
  const seed = fs.lstatSync(source)
  assert(seed.isFile() && seed.nlink === 1 && fs.realpathSync(source) === source &&
    fs.statfsSync(source).type === 0x01021994, 'FIXTURE_NOT_IN_MEMORY')
  const ledgerBytes = fixtureSize(seed.size, pin.ledgerBytes, pin.mode, pin.temporary)
  let capacity = () => {}
  if (pin.mode === 'windows') {
    assert.equal(fs.statfsSync(root).bsize,4096,'WINDOWS_CLUSTER')
    const layout = {
      imageKiB:imageAllocationKiB(rows,outside),
      source:ledgerBytes === seed.size ? 'memory' : 'in-place', extrasKiB:pin.extrasKiB,
    }
    if (pin.temporary !== undefined) capacity = temporaryMeter(pin,ledgerBytes,layout)
    else {
      const budget = threeBackupFootprint(ledgerBytes,layout)
      assert.equal(budget.shortageKiB,0,'THREE_BACKUP_WORKSET')
      assert.equal(budget.capacity,'FITS_ONLY','UNKNOWN_MAINTENANCE_PEAK')
    }
  } else if (ledgerBytes !== seed.size) {
    const { bavail, bsize } = fs.statfsSync(root)
    assert(bavail * bsize >= imageAllocationKiB(rows,outside) * 1024 + 4 * ledgerBytes + 32 * 1024**2,
      'FIXTURE_MEMORY_HEADROOM')
  }
  const identities = new Map(), protectedIds = new Map()
  const state = () => digest([...expected].sort(([a],[b]) => ordinal(a,b)))
  fs.mkdirSync(pool, { mode:0o700 })
  const write = (file, bytes) => {
    capacity()
    assert(file.startsWith(root + '/') && path.resolve(file) === file)
    fs.mkdirSync(path.dirname(file), { recursive:true, mode:0o700 })
    fs.writeFileSync(file, bytes, { flag:'wx', mode:0o600 })
  }
  for (const row of rows) {
    const used = new Set()
    for (const role of ['N','C','R']) {
      const image = row[role]
      if (!image || used.has(image.sha256)) continue
      const bytes = read(role + '/' + row.path)
      assert.deepEqual(metadata(bytes), image)
      used.add(image.sha256)
      const file = expected.get(row.path)?.sha256 === image.sha256 ? active(row.path) : slot(row.path,image)
      write(file, bytes)
      if (file.startsWith(pool + '/')) identities.set(file, await identity(file))
    }
    fs.mkdirSync(path.dirname(active(row.path)), { recursive:true, mode:0o700 })
  }
  for (const file of outside) write(active(file), Buffer.from('synthetic-only:' + file))

  const inspect = async () => {
    assert.deepEqual(assertRehearsal(), pin)
    const names = ['scripts/fams-task-recovery-lifecycle.mjs']
    for (const base of ['backend/dist','frontend/dist']) {
      for (const e of fs.readdirSync(active(base), { withFileTypes:true, recursive:true })) {
        assert(e.isFile() || e.isDirectory())
        if (e.isFile()) names.push(path.relative(root, path.join(e.parentPath,e.name)))
      }
    }
    assert.deepEqual(names.sort(), [...expected.keys()].sort())
    await boundedReads(0,names.length,async i=>{
      const f=names[i]
      const file = active(f), id = await identity(file)
      assert.deepEqual(metadata(await fio.readFile(file,{flag:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW})), expected.get(f), 'IMAGE:' + f)
      if (keep.has(f)) {
        if (!protectedIds.has(f)) protectedIds.set(f, id)
        assert.equal(protectedIds.get(f), id, 'PROTECTED:' + f)
      }
      identities.set(file,id)
    })
    assert.equal(protectedIds.size, 591)
    return state()
  }
  const move = async (from,to,image,done) => {
    const id=identities.get(from)
    if (done) {
      if (from.startsWith(pool+'/')) assert(missing(from))
      assert.equal(await identity(to),id,'INTERRUPTED_IDENTITY')
      assert.deepEqual(metadata(await fio.readFile(to,{flag:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW})),image)
    } else await relocate(from,to,image,id)
    identities.delete(from)
    identities.set(to,id)
  }
  const initial = await inspect()
  const pins = []
  let role = 'N'
  async function switchTo(next, fence, interrupt = false) {
    capacity(next === 'C' ? 'launch' : 'rollback')
    assert.deepEqual(assertRehearsal(), pin)
    const from = role
    const leg = { NC:0, CR:1, RC:2, CN:0 }[from + next]
    assert(Number.isInteger(leg))
    assert.equal(digest(stages[leg]), actions[leg])
    const changes = next === 'N' ? stages[0].toReversed().map(({path,before,after}) =>
      ({path,before:after,after:before})) : stages[leg]
    const journal = pool + '/handoff-' + pins.length
    const batch = { from, next, delta:digest(changes), before:state() }
    const boundary = interrupt ? Math.floor(changes.length/2) : changes.length
    assert(!interrupt || leg === 1)
    async function apply(start, end, done=false) {
      fence()
      await imageRange(changes,start,end,async i=>{
        const { path:file,before,after } = changes[i]
        assert(!keep.has(file))
        assert.deepEqual(expected.get(file) ?? null,before)
        if (before) await move(active(file),slot(file,before),before,done)
        if (after) {
          await move(slot(file,after),active(file),after,done)
          expected.set(file,after)
        } else expected.delete(file)
      })
      fence()
    }
    write(journal,Buffer.from(JSON.stringify(batch)))
    if (interrupt) {
      fence()
      const rows=changes.slice(0,boundary).map(({path:file,before,after})=>[
        before && identities.get(active(file)),after && identities.get(slot(file,after)),
      ])
      const child=spawnSync(process.execPath,['--input-type=module','-e',
        "import {interruptedPrefix} from '/work/controller/maintenance-images.mjs';await interruptedPrefix()"],
        {input:JSON.stringify(rows),timeout:90000,encoding:'utf8'})
      assert.equal(child.status,75,child.stderr.slice(-400))
      fence()
      const recovered=JSON.parse(fs.readFileSync(journal+'.pause'))
      assert.deepEqual(JSON.parse(fs.readFileSync(journal)),batch)
      assert.deepEqual(recovered,{...batch,offset:boundary})
      await apply(0,boundary,true)
      await inspect()
      await apply(recovered.offset,changes.length)
    } else await apply(0,boundary)
    role = next
    const after = await inspect()
    if (next === 'N') assert.equal(after,initial)
    if (leg === 2) assert.equal(after,pins[0].after)
    const result = { ...batch, after, operations:changes.length, resumedAt:interrupt ? boundary : null }
    pins.push(result)
    return result
  }
  return { inspect, switchTo, initial, pins, ledgerBytes, capacity }
}
