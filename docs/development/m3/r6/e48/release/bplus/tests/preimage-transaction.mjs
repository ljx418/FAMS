// The real transaction fixture runs against a disposable tmpfs,
// never against the directory from which the extra names were observed.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { networkInterfaces } from 'node:os'
import path from 'node:path'

const proof = '/work/preimage'
const fixture = '/work/C/backend/tests/retire19'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const digest = data => sha(JSON.stringify(data))
const fresh = (file, body) => fs.writeFileSync(file, body, { flag: 'wx', mode: 0o400 })
function read(file, hash) {
  assert.equal(fs.realpathSync(file), file)
  assert(fs.lstatSync(file).isFile())
  const bytes = fs.readFileSync(file)
  assert.equal(sha(bytes), hash, path.basename(file))
  return bytes
}

function isolated() {
  assert.equal(import.meta.url, 'file:///work/preimage/preimage-transaction.mjs')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1')
  assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH, '/work/C/test.db')
  assert.equal(process.env.DATABASE_URL, 'file:/work/C/test.db')
  assert.match(fs.readFileSync('/proc/self/uid_map','utf8').trim(), /^0\s+[1-9]\d*\s+1$/)
  assert.deepEqual(Object.keys(networkInterfaces()), [])
  assert.equal(fs.statfsSync('/').type, 0x01021994)
  for (const dir of ['/tmp', '/work/kit', proof, fixture]) {
    assert.equal(fs.realpathSync(dir), dir)
    assert.equal(fs.statSync(dir).dev, fs.statSync('/').dev)
  }
  for (const p of ['/mnt', '/home', '/work/C/test.db']) assert(!fs.existsSync(p))
}

// Use the sealed ledger for the candidate and only the observed *names*
// for out-of-ledger files. No production file bodies enter this test.
const candidates = new Map([
  ['151', {
    inventory: 'f703dd0c433b071c0cea46189ed57186aa91ab197e2d96a0d567749362080cd3',
    review: 'ebf72ec51c72c3db7b9b9bc5e0ded0ea1bb7bafd8b0435246607de841d966b07',
  }],
  ['175', {
    inventory: 'ae92b6d850c1a4351edb5c6dbd1ca8bd87dbf172b009afb417939e10800c5ef3',
    review: 'a035b6015a08714d43249cc397140cc055c1c7e1c4ff1b7fc9bb93b3b5aac78b',
  }],
  ['185', {
    inventory: 'e2717c3a11b4a46beaabf65592962d85c476ac006a62252233e7c48a9f8afed4',
    review: '1ab7aa5c89c40c2bd2920e6e7b79770830e965e7b98473ad11e608b33cedcb4d',
  }],
])

async function prepare(expected) {
  const inventory = JSON.parse(read(proof + '/inventory.json', expected.inventory))
  const names = JSON.parse(read(proof + '/names.json',
    '5de3aa156a90854ed4879edb4f69d5411c5efdbce311f5eda69fddcf2835884a'))
  read(proof + '/change-inventory.mjs', 'aa466962277d8cad333f862b3a76b5781497534d45669fc84b0f2cb56157ba8b')
  read(proof + '/plan.mjs', 'd8289b990c9bc79a8e3a5b350b4e8875979594a848113a6c2efcf7120cf650f4')
  const { reviewPreimage } = await import(proof + '/change-inventory.mjs')
  const { plan, pin } = await import(proof + '/plan.mjs')
  const trees = Object.fromEntries(['N','C','R'].map(role =>
    [role, new Map(inventory.rows.filter(r => r[role]).map(r => [r.path, r[role]]))]))
  const observations = [...trees.N, ...names.map(p => [p, trees.C.get(p) ?? null])]
  const review = reviewPreimage(inventory, digest(inventory), observations)
  assert.equal(digest(review), expected.review)
  const keep = new Set(review.preserved)
  assert.deepEqual([keep.size, review.outsideCount], [9, 582])
  for (const name of names) {
    const bytes = keep.has(name) ? read('/work/kit/C/' + name, trees.C.get(name).sha256)
      : Buffer.from('synthetic original: ' + name)
    const dst = proof + '/original/' + name
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fresh(dst, bytes)
    for (const tree of Object.values(trees)) {
      if (tree.has(name)) assert.deepEqual(tree.get(name), pin(bytes))
      tree.set(name, pin(bytes))
    }
  }
  const { rows, legs } = await plan(proof, trees)
  for (const [i, leg] of legs.entries()) {
    const expected = review.stages[i]
    assert.equal(digest(leg.changes), expected.digest)
    assert.deepEqual([leg.reuse.length, leg.retain.length], [expected.reuse, expected.retain])
    assert(!leg.changes.some(op => names.includes(op.path)))
  }
  const data = JSON.stringify({rows, legs, names})
  fresh(fixture + '/preimage.json', data)
  return sha(data)
}

// The fixture's writer, fence, failure injection and journal recovery stay
// intact. Replace its historical input selection, not the publisher.
function runner(inputHash) {
  const original = read(fixture + '/run.mjs',
    'd732fa606c2aa4521c5a671cebdadc9a32cd82600872801c699a23bfb188f955').toString()
  for (const [file, hash] of Object.entries({
    'scripts/mainline-native-publication.mjs': '8435ec175f2c9b036f6efa4e3d2ff070eb9efb3c1fbb09168954dcb23bffdd71',
    'crash.mjs': '0c9b8131bcb1f6336b74bdb83234d84911daa06cc2ff5a44e106cffc47126de7',
    'check.mjs': '173f61bad579ed6f11245ca5ac2f57eeacfaa3f4e1aad6fd2d41e18ed69ab48d',
  })) read(fixture + '/' + file, hash)
  const before = original.slice(0, original.indexOf('let rows='))
  const transaction = original.slice(original.indexOf('const crash='))
  assert(before.includes('transactionFixture()') && transaction.includes('await rollback()'))
  return before + `
const input=file('preimage.json')
assert.equal(sha(input),'${inputHash}')
const {rows,legs,names}=JSON.parse(input)
const i=Number(process.argv[2]),kind=process.argv[3]
assert([0,1,2].includes(i) && ['normal','interrupt','add','index','foreign'].includes(kind))
const leg=legs[i],scope=sha(JSON.stringify(leg)),protectedNames=new Set(names)
const {from,to,changes,reuse,retain}=leg
const target='/tmp/target',recoveryRoot='/tmp/recovery',serviceMode=false
const volume=false,overlay=undefined
function source(v,p){
  return protectedNames.has(p)?'/work/preimage/original/'+p:'/work/kit/'+v+'/'+p
}
const points=[]
const stamp=()=>points.push(Math.round(performance.now()))
function originals(){
  return names.map(p=>{
    const s=fs.lstatSync(target+'/'+p,{bigint:true})
    assert(s.isFile() && s.nlink===1n)
    return [s.dev,s.ino,s.mode,s.size,s.mtimeNs,s.ctimeNs]
  })
}
` + transaction
    .replace('const before=check(', 'const identities=originals();stamp()\nconst before=check(')
    .replace('atIndex=true', 'assert.deepEqual(originals(),identities)\n    atIndex=true')
    .replace('const result=await rollback()', 'assert.deepEqual(originals(),identities);stamp()\nconst result=await rollback()')
    .replace('const restored=check(', 'assert.deepEqual(originals(),identities);stamp()\nconst restored=check(')
    .replace('console.log(JSON.stringify({from,to,before,', 'assert.deepEqual(originals(),identities);stamp()\nconsole.log(JSON.stringify({from,to,before,points,')
}

isolated()
const [group, revision = '151'] = process.argv.slice(2)
assert(process.argv.length <= 4 && ['normal', 'fault'].includes(group) && candidates.has(revision))
const script = fixture + '/preimage-run.mjs'
const body = runner(await prepare(candidates.get(revision)))
assert.equal(body.split('assert.deepEqual(originals(),identities)').length, 5)
fresh(script, body)

// One bounded unit per group. Each case starts from a new independent tree.
const cases = group === 'normal'
  ? [[1,'normal'], [0,'normal'], [2,'normal']]
  : [[0,'interrupt'], [1,'add'], [2,'index'], [0,'foreign']]
const scratch = ['/tmp/target', '/tmp/recovery', '/tmp/writer']
for (const [i, kind] of cases) {
  isolated()
  for (const p of [...scratch, '/tmp/owned']) assert(!fs.lstatSync(p, { throwIfNoEntry: false }))
  const space = fs.statfsSync('/tmp')
  assert(space.bavail * space.bsize > 175 * 1024 ** 2 && space.ffree > 24000)
  const proc = spawnSync(process.execPath, ['--max-old-space-size=256', script, String(i), kind],
    { cwd: fixture, encoding: 'utf8', timeout: 100000 })
  assert.ifError(proc.error)
  assert.equal(proc.status, 0, proc.stderr.slice(-1500) || proc.signal)
  const row = JSON.parse(proc.stdout)
  assert.deepEqual([row.from, row.to, row.kind, row.interrupt],
    ['NCR'[i], 'CRC'[i], kind, kind === 'interrupt'])
  assert.equal(row.before, [3350,2742,3390][i])
  assert.equal(row.installed, kind === 'normal' ? [2742,3390,2742][i] : null)
  assert.equal(row.changes, [1985,1947,1947][i])
  assert.equal(row.applied, kind === 'add' ? 214 : row.changes - Number(row.interrupt))
  assert.equal(row.kept, i === 0 ? 38 : 0)
  assert.equal(row.restored, row.before + row.kept)
  assert.equal(row.points.length, 4)
  assert(row.points.every((v, j) => v > (row.points[j - 1] ?? 0)))
  assert(row.fences > 0)
  console.log(`E48_PREIMAGE_${revision} ` + JSON.stringify(row))
  isolated()
  assert(!fs.lstatSync('/tmp/owned', { throwIfNoEntry: false }))
  for (const p of scratch) {
    assert.equal(fs.realpathSync(p), p)
    const st = fs.lstatSync(p)
    assert.equal(st.dev, fs.statSync('/tmp').dev)
    assert(p === '/tmp/writer' ? st.isFile() && st.nlink === 1 : st.isDirectory())
    fs.rmSync(p, {recursive: st.isDirectory()})
  }
}
console.log('E48_PREIMAGE_COMPLETE ' + group + ' cases=' + cases.length + ' protected=591')
