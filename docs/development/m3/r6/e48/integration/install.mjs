// Only within the original D47f disposable installation. No product path or DSN arguments.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { plan, pin, read, sha } from './plan.mjs'

const root = '/tmp/root', assembled = '/tmp/assembled', input = '/tmp/e48tools'
const output = '/tmp/combined', target = '/tmp/switch-control'
assert.equal(process.getuid(), 0)
assert.match(fs.readFileSync('/proc/self/uid_map', 'utf8'), /^\s*0\s+[1-9]\d*\s+1\s*$/)
const tmpfs = fs.statfsSync('/tmp')
assert.equal(tmpfs.type, 0x01021994)
assert.equal(tmpfs.blocks * tmpfs.bsize, 1792 * 1024 ** 2)
assert.deepEqual(fs.readFileSync('/proc/net/dev', 'utf8').trim().split('\n').slice(2)
  .map(line => line.split(':')[0].trim()), ['lo'])
const mounts = fs.readFileSync('/proc/self/mountinfo', 'utf8').trim().split('\n').map(line => line.split(' '))
for (const dir of [input, '/tmp/d47f', '/tmp/bundle', '/tmp/v4tools', '/tmp/inc47', '/tmp/incv4']) {
  assert(mounts.some(line => line[4] === dir && line[5].split(',').includes('ro')), dir)
}
for (const dir of [root, assembled, output, target]) {
  assert(!mounts.some(line => line[4] === dir || line[4].startsWith(dir + '/')))
}
assert.equal(fs.statSync(root).dev, fs.statSync('/tmp').dev)
assert.equal(fs.statSync(assembled).dev, fs.statSync('/tmp').dev)
assert(!fs.existsSync(output) && !fs.existsSync(target))

const contract = JSON.parse(read(input + '/contract.json', 'f0c894ce0722918fe38534311ce19cfeaa97620fd5e30af7f00404e79f803e77'))
read('/tmp/d47f/d47f-layer.mjs', '3fe9b7575e2122028728ff0aecfc72e12f791025301d5593cf880d424143940e')
const { layerDigest } = await import('/tmp/d47f/d47f-layer.mjs')
const tools = root + '/C/backend/tests/retire19/frontend'
const ledger = 'backend/tests/retire19/rows.json'
const previous = JSON.parse(read(root + '/C/' + ledger, contract.before.rows.sha256))
const ref = JSON.parse(read(input + '/host-rows.json', 'b98537efc7e36c0a9dfc985162091bbc392ba25923a4a1871acbfc7d1928911e'))
const roles = ['N', 'C', 'R']
const lifecycle = 'scripts/fams-task-recovery-lifecycle.mjs'
const trees = rows => Object.fromEntries(roles.map(role => [role,
  new Map(rows.filter(row => row[role]).map(row => [row.path, row[role]]))]))
const baseline = trees(previous)
const expected = trees(ref)
assert.deepEqual(expected.N, baseline.N)
const host = 'backend/dist/platform/account-context/applicationHost.js'
const special = [host, host + '.map']
for (const role of ['C', 'R']) {
  const delta = [...expected[role]].filter(([k, v]) => v.sha256 !== baseline[role].get(k)?.sha256)
  assert.deepEqual(delta.map(([k]) => k).sort(), special)
  assert.equal(expected[role].size, baseline[role].size)
}

function files(dir, prefix = '', map = new Map()) {
  assert(fs.lstatSync(dir).isDirectory())
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, ent.name)
    const key = prefix + ent.name
    if (ent.isDirectory()) files(file, key + '/', map)
    else {
      assert(ent.isFile() && !map.has(key), key)
      map.set(key, pin(read(file)))
    }
  }
  return map
}

function put(file, bytes) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 })
  assert.deepEqual(read(file), bytes)
}
const src = {
  N: root + '/N/backend/dist',
  C: assembled + '/C/build.ready',
  R: assembled + '/R/rollback/N/backend/dist'
}
for (const role of roles) {
  const actual = files(assembled + '/' + role + '/frontend/dist', 'frontend/dist/', files(src[role], 'backend/dist/'))
  actual.set(lifecycle, pin(read(assembled + '/' + role + '/' + lifecycle)))
  assert.deepEqual(actual, baseline[role], 'base: ' + role)
}
assert.deepEqual((await plan(tools, baseline)).summary, contract.before)
assert.equal(layerDigest(input + '/frontend/dist').digest, contract.layers.frontendC)
for (const key of expected.C.keys()) if (key.startsWith('frontend/dist/')) expected.C.delete(key)
files(input + '/frontend/dist', 'frontend/dist/', expected.C)
const candidate = await plan(tools, expected)
assert.deepEqual(candidate.summary, contract.after)

const source = {}
for (const [key, [before, after]] of Object.entries(contract.source)) {
  if (before) read(root + '/C/' + key, before)
  else assert(!fs.existsSync(root + '/C/' + key))
  source[key] = read(input + '/' + key, after)
}
for (const role of ['C', 'R']) {
  for (const key of special) read(input + '/' + role + '/' + key, expected[role].get(key).sha256)
}
fs.mkdirSync(output, { mode: 0o700 })
for (const [key, bytes] of Object.entries(source)) put(output + '/C/' + key, bytes)
put(output + '/C/' + ledger, Buffer.from(JSON.stringify(candidate.rows)))
const layers = {}
const actual = {}
for (const role of roles) {
  const home = output + '/' + role
  for (const [key, wanted] of expected[role]) {
    let file = assembled + '/' + role + '/' + key
    if (key.startsWith('backend/dist/')) {
      file = role !== 'N' && special.includes(key) ? input + '/' + role + '/' + key
        : src[role] + '/' + key.slice(13)
    } else if (role === 'C' && key.startsWith('frontend/dist/')) file = input + '/' + key
    put(home + '/' + key, read(file, wanted.sha256))
  }
  const backend = layerDigest(home + '/backend/dist')
  const frontend = layerDigest(home + '/frontend/dist')
  assert.deepEqual({ digest: backend.digest, files: backend.files, bytes: backend.bytes }, contract.layers[role])
  assert.equal(frontend.digest, contract.layers[role === 'C' ? 'frontendC' : 'frontendN'])
  layers[role] = { backend: backend.digest, frontend: frontend.digest }
  actual[role] = files(home + '/frontend/dist', 'frontend/dist/', files(home + '/backend/dist', 'backend/dist/'))
  actual[role].set(lifecycle, pin(read(home + '/' + lifecycle)))
  assert.deepEqual(actual[role], expected[role], role)
}
const installed = await plan(tools, actual)
assert.deepEqual(installed.summary, contract.after)
assert.deepEqual(installed.rows, JSON.parse(read(output + '/C/' + ledger, contract.after.rows.sha256)))

// Physical file-plane exercise only. This does not prove service drain or timing.
function verifyReuse(leg) {
  for (const key of leg.reuse) {
    assert(key.startsWith('frontend/dist/assets/'))
    const bytes = read(target + '/' + key)
    assert.deepEqual(pin(bytes), actual[leg.to].get(key), 'retained mismatch: ' + key)
  }
}
for (const [key, info] of actual.N) put(target + '/' + key, read(output + '/N/' + key, info.sha256))
const checks = []
for (const leg of installed.legs) {
  const next = actual[leg.to]
  const clean = files(target)
  if (leg.reuse.length) {
    const victim = target + '/' + leg.reuse[0]
    const original = read(victim)
    fs.writeFileSync(victim, Buffer.from('corrupt-fixture'), { flag: 'r+' })
    assert.throws(() => verifyReuse(leg), /retained mismatch/)
    fs.writeFileSync(victim, original, { flag: 'w' })
    assert.deepEqual(files(target), clean)
  }
  verifyReuse(leg)
  for (const { path: key, before, after } of leg.changes) {
    const file = target + '/' + key
    if (before) assert.deepEqual(pin(read(file)), before, key)
    else assert.equal(fs.lstatSync(file, { throwIfNoEntry: false }), undefined, key)
    if (after) {
      const data = read(output + '/' + leg.to + '/' + key, after.sha256)
      assert.equal(data.length, after.bytes)
      put(file + '.install', data)
      fs.renameSync(file + '.install', file)
    } else fs.unlinkSync(file)
  }
  const verified = files(target)
  assert.equal(verified.size, next.size + leg.retain.length)
  for (const [key, info] of next) assert.deepEqual(verified.get(key), info, key)
  for (const key of leg.retain) assert.deepEqual(verified.get(key), clean.get(key), key)
  checks.push({ from: leg.from, to: leg.to, verified: verified.size,
    refusedCorruption: leg.reuse.length > 0, reused: leg.reuse.length, retained: leg.retain.length })
}
const report = { scope: 'E48-isolated-files-only', ok: true, contract: installed.summary, layers, checks,
  source: Object.fromEntries(Object.keys(source).map(key => [key, sha(read(output + '/C/' + key))])) }
fs.writeFileSync('/tmp/out/integrated.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
console.log(JSON.stringify({ fileCheck: true, rows: installed.summary.rows.sha256, checks }))
