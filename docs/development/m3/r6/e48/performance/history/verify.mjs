import assert from 'node:assert/strict'
import fs from 'node:fs'
import { read } from './files.mjs'
import { audit, readUnit } from '../audit.mjs'

const home = process.argv[2]
assert.equal(fs.realpathSync(home), home)
const one = matches => { assert.equal(matches.length, 1); return matches[0] }
function file(name) {
  const root = home + '/' + name
  const f = root + '/' + one(fs.readdirSync(root).filter(n => n.endsWith('.log.pipe')))
  assert.equal(fs.realpathSync(f), f)
  return f
}

const candidate = JSON.parse(fs.readFileSync(new URL('candidate.json', import.meta.url)))
const runs = []
const logs = {
  "x7-parts-01": "ebbd510c29dcb51ade3eaaef855c59233e9e4b30eea9ac9b943b1004696105fa",
  "history-compile-01": "badf57e0eac6a21505a7a875eae8d18a2176584af5606bbb0c631bfc003761e9",
  "q8-review-01": "832c39efd60b65fdb254bae514d23b2ffe97951b8451202ed494d870614ef55a"
}
for (const [id, digest] of Object.entries(logs)) {
  const lines = read(file(id), digest).toString().split('\n')
  const records = key => lines.filter(s => s.startsWith(key)).map(s => JSON.parse(s.slice(key.length)))
  const stat = JSON.parse(one(lines.filter(x => x.startsWith('{"phase":"e48-cgroup-probe"'))))
  assert(stat.available && stat.memoryPeakBytes > 0 && stat.memoryMaxBytes === 4294967296)
  assert.equal(stat.swapPeakBytes, 0)
  assert.equal(stat.swapMaxBytes, 0)
  for (const k of ['high','max','oom','oom_kill','oom_group_kill']) assert.equal(stat.memoryEvents[k], 0)
  for (const s of ['Finished with result: success', 'Main processes terminated with: code=exited/status=0'])
    assert.equal(one(lines.filter(v => v === s)), s)
  const run = { id, digest, memoryPeakBytes: stat.memoryPeakBytes }
  if (!id.startsWith('history-compile')) {
    for (const row of ['# pass 1', '# fail 0', '# skipped 0', '# cancelled 0', '# todo 0']) assert(lines.includes(row))
    const prior = id === 'x7-parts-01'
    const layers = one(records('D47E_LAYERS '))
    assert.equal(layers.c.digest, prior ? 'fdea0bf30f0343cd6063f6d58584562ec59a2c22551561fa9e35511ea7afc0a5' : candidate.layers.C.digest)
    assert.equal(layers.n.digest, candidate.layers.N.digest)
    assert(lines.includes('E48_G6_LEDGER_INSTALLED ' + (prior ? candidate.previous : candidate.rows.sha256)))
    run.blocks = records(prior ? '# PARTS_G6 ' : '# PARTS_HISTORY ')
    assert.deepEqual(run.blocks.map(b => b.tree), prior ? ['N','C'] : ['C'])
    for (const b of run.blocks) {
      assert(b.versionStable && b.kept === 120)
      for (const row of Object.values(b.ms)) {
        assert.equal(row.length, 2)
        assert(row.every(t => Number.isFinite(t) && t >= 0) && row[1] >= row[0])
      }
    }
    if (!prior) {
      assert.deepEqual(run.blocks[0].first, ['Operation.findFirst', 'queryRaw'])
      assert.deepEqual(run.blocks[0].hot, ['queryRaw'])
    }
  }
  runs.push(run)
}

for (const [from, to] of [['p7', 'q8'], ['q8', 'p7']]) {
  for (const mode of ['B1','source','NC','CN']) {
    const bytes = fs.readFileSync(file(from + '-' + mode + '-01'))
    assert.throws(() => readUnit(bytes, mode, to), assert.AssertionError)
  }
}
const earlier = JSON.parse(fs.readFileSync(new URL('../first-result.json', import.meta.url)))
assert.deepEqual(audit(home), earlier)
const performance = audit(home, 'q8')
console.log(JSON.stringify({ runs, rejectedMixes: 8, performance }, null, 2))
// Exit status describes the performance gate, not just parsing success.
if (!performance.ok) process.exitCode = 1
