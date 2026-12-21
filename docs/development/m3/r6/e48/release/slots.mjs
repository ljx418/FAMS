// A disposable two-slot installation in the E48 private namespace only.
// The controller is the sole reader/writer of the handoff journal. This is
// not a host installer, and this journal does not attest to a database commit.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const here = fileURLToPath(import.meta.url)
const ledger = '2be785a91a17503cfef928bff392d3f173c81e5f13af46ca3bac7e22560bc9b6'
const active = '/tmp/target'
const root = '/tmp/k11-slots'
const old = root + '/base'
const next = root + '/candidate'
const delta = root + '/delta'
const undo = root + '/original'
const intent = root + '/intent'
const log = event => console.log('E48_SLOT ' + JSON.stringify(event))
const keys = map => Object.keys(map).sort()

export function layout(rows, steps) {
  const trees = { N: {}, C: {}, R: {} }
  const seen = new Set()
  for (const row of rows) {
    const p = row.path
    assert(/^(?:(?:backend|frontend)\/dist\/[\w@.-]+(?:\/[\w@.-]+)*|scripts\/fams-task-recovery-lifecycle\.mjs)$/.test(p))
    assert(!p.split('/').some(k => k === '.' || k === '..'))
    assert(!seen.has(p.toLowerCase()))
    seen.add(p.toLowerCase())
    for (const side of ['N','C','R']) {
      const meta = row[side]
      if (!meta) continue
      assert(Number.isSafeInteger(meta.bytes) && meta.bytes >= 0 && /^[a-f0-9]{64}$/.test(meta.sha256))
      trees[side][p] = { ...meta, side }
    }
  }
  for (const [from, to] of [['N','C'], ['C','R']]) {
    for (const p of steps(rows, from, to).retain) {
      assert(p.startsWith('frontend/dist/assets/') && trees[from][p] && !trees[to][p])
      trees[to][p] = trees[from][p]
    }
  }
  const { N, C, R } = trees
  const add = {}, save = {}
  for (const p of keys(N)) assert(R[p], 'N path missing from rollback target')
  for (const p of keys(R)) {
    if (N[p]?.sha256 === R[p].sha256) {
      assert.equal(N[p].bytes, R[p].bytes)
      continue
    }
    assert(p.startsWith('backend/dist/') || (!N[p] && p.startsWith('frontend/dist/assets/')))
    add[p] = R[p]
    if (N[p]) save[p] = N[p]
  }
  const stats = tree => {
    const list = keys(tree).map(p => [p, tree[p].sha256, tree[p].bytes])
    return { files: list.length, hash: sha(JSON.stringify(list)),
      kib4: list.reduce((n, row) => n + 4 * Math.ceil(row[2] / 4096), 0) }
  }
  const summary = Object.fromEntries(Object.entries({N,C,R,add,save}).map(([k,t]) => [k,stats(t)]))
  return { N,C,R,add,save,summary }
}

export function classify(pins, state) {
  const { c, r } = pins
  for (const pin of [c,r]) assert(/^\d+:\d+$/.test(pin))
  assert.equal(c.split(':')[0], r.split(':')[0])
  assert.notEqual(c,r)
  const { target, candidate, base } = state
  if (target === c && candidate === null && base === r) return 'before'
  if (target === null && candidate === c && base === r) return 'interrupted'
  if (target === r && candidate === c && base === null) return 'complete'
  throw Error('unexpected directory identity')
}

function guard() {
  assert.equal(here, '/work/e48-tools/slots.mjs')
  assert.equal(process.cwd(), '/work/C/backend')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1')
  assert.equal(process.env.R6_BROWSER, undefined)
  assert.deepEqual(fs.readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(s=>s.split(':')[0].trim()), ['lo'])
  const disk = fs.statfsSync('/tmp')
  assert.equal(disk.type, 0x01021994)
  assert(disk.blocks * disk.bsize <= 256 * 2**20)
  assert(disk.bavail * disk.bsize > 16 * 2**20)
  return disk.bavail * disk.bsize
}

function id(dir) {
  const stat = fs.lstatSync(dir, {throwIfNoEntry:false})
  if (!stat) return null
  assert(stat.isDirectory() && fs.realpathSync(dir) === dir && stat.dev === fs.statSync('/tmp').dev)
  return stat.dev + ':' + stat.ino
}
const state = () => ({target:id(active), candidate:id(next), base:id(old)})
function move(from, to) {
  assert.equal(fs.realpathSync(from), from)
  assert.equal(fs.realpathSync(path.dirname(to)), path.dirname(to))
  assert.equal(fs.lstatSync(to, {throwIfNoEntry:false}), undefined)
  fs.renameSync(from,to)
}
function read(file, meta) {
  assert.equal(fs.realpathSync(file),file)
  const st = fs.lstatSync(file)
  assert(st.isFile() && st.size === meta.bytes)
  const data = fs.readFileSync(file)
  assert.equal(sha(data),meta.sha256,file)
  return data
}
function copy(dir, files) {
  fs.mkdirSync(dir)
  for (const [p,meta] of Object.entries(files)) {
    const bytes = read('/work/' + meta.side + '/' + p,meta)
    const f = dir + '/' + p
    fs.mkdirSync(path.dirname(f), {recursive:true})
    fs.writeFileSync(f,bytes,{flag:'wx',mode:0o400})
  }
}

function inspect(dir, files) {
  assert(id(dir))
  const paths = []
  let kib = 0
  for (const f of fs.readdirSync(dir, {withFileTypes:true,recursive:true})) {
    if (f.isDirectory()) continue
    assert(f.isFile())
    const file = path.join(f.parentPath,f.name)
    const p = path.relative(dir,file)
    assert(files[p],p)
    const st = fs.lstatSync(file)
    assert(st.nlink === 1 && st.dev === fs.statSync(dir).dev)
    read(file,files[p])
    paths.push(p)
    kib += st.blocks / 2
  }
  assert.deepEqual(paths.sort(),keys(files))
  return kib
}

function convert(plan) {
  fs.mkdirSync(undo)
  for (const p of keys(plan.add)) {
    const out = old + '/' + p
    fs.mkdirSync(path.dirname(out),{recursive:true})
    if (plan.save[p]) {
      const saved = undo + '/' + p
      fs.mkdirSync(path.dirname(saved),{recursive:true})
      move(out,saved)
    }
    move(delta + '/' + p,out)
  }
  inspect(delta,{})
  return inspect(old,plan.R) + inspect(undo,plan.save)
}

function recover(hash) {
  const bytes = fs.readFileSync(intent)
  assert.equal(sha(bytes),hash)
  const pins = JSON.parse(bytes)
  assert.equal(pins.ledger,ledger)
  const at = classify(pins,state())
  if (at === 'interrupted') move(old,active)
  assert.equal(classify(pins,state()),'complete')
  return at
}

// Deliberately lose the switching process after it has moved C, before
// activation of R. No injected successful return or second business POST.
if (process.argv[1] === here) {
  guard()
  assert.equal(process.argv[2],'--interrupt')
  const bytes = fs.readFileSync(intent)
  assert.equal(sha(bytes),process.argv[3])
  const pins = JSON.parse(bytes)
  assert.equal(pins.ledger,ledger)
  assert.equal(classify(pins,state()),'before')
  move(active,next)
  process.exit(74)
}

export function prepareSlots(steps) {
  const start = guard()
  assert(start >= 112 * 2**20)
  const mounts = fs.readFileSync('/proc/self/mountinfo','utf8').split('\n').map(s=>s.split(' '))
  for (const role of ['N','C','R']) for (const area of ['frontend/dist','backend/dist','scripts']) {
    const entries = mounts.filter(fields=>fields[4] === '/work/' + role + '/' + area)
    assert.equal(entries.length,1)
    assert(entries[0][5].split(',').includes('ro'))
  }
  assert.equal(id(active),null)
  fs.mkdirSync(root, {mode:0o700})
  const raw = fs.readFileSync('/work/C/backend/tests/retire19/rows.json')
  assert.equal(sha(raw),ledger)
  const plan = layout(JSON.parse(raw), steps)
  const { N,C,R,add,save,summary } = plan
  assert.deepEqual([N,C,R,add,save].map(x=>keys(x).length),[2759,2148,2804,60,15])
  const kib = summary.N.kib4 + summary.C.kib4 + summary.add.kib4
  assert.equal(kib,80856)
  copy(active,N)
  copy(next,C)
  copy(delta,add)
  assert.equal(inspect(active,N) + inspect(next,C) + inspect(delta,add),kib)
  const pins = {c:id(next),r:id(active),ledger}
  const free = guard()
  log({state:'prepared',ledger,summary,kib,freeBefore:start,freeAfter:free})
  let round = 0
  return (role, committed) => {
    guard()
    assert.equal(role,['N','C','R','C'][round])
    assert.equal(committed, round >= 2)
    if (round === 1) {
      assert.deepEqual(state(),{target:pins.r,candidate:pins.c,base:null})
      move(active,old)
      move(next,active)
    } else if (round === 2) {
      assert.equal(classify(pins,state()),'before')
      inspect(old,N)
      inspect(delta,add)
      assert.equal(convert(plan) + inspect(active,C),kib)
      const bytes = JSON.stringify(pins)
      const hash = sha(bytes)
      fs.writeFileSync(intent,bytes,{flag:'wx',mode:0o400,flush:true})
      const child = spawnSync(process.execPath,[here,'--interrupt',hash],{timeout:5000,encoding:'utf8'})
      assert.equal(child.error,undefined)
      assert.equal(child.signal,null)
      assert.equal(child.status,74,child.stderr)
      assert.equal(classify(pins,state()),'interrupted')
      assert.equal(inspect(old,R) + inspect(undo,save) + inspect(next,C),kib)
      assert.equal(recover(hash),'interrupted')
      assert.equal(recover(hash),'complete')
      log({state:'resumed',status:child.status,missingTarget:true,secondMove:false,pins,hash})
    } else if (round === 3) {
      assert.equal(classify(pins,state()),'complete')
      inspect(next,C)
      move(active,old)
      move(next,active)
    }
    assert.equal(id(active),role === 'C' ? pins.c : pins.r)
    assert.equal(inspect(active,plan[role]),summary[role].kib4)
    log({state:'attached',role,round:round++,committed,free:guard(),tree:summary[role].hash})
    return active + '/backend/dist'
  }
}
