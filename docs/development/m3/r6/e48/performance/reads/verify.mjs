import assert from 'node:assert/strict'
import fs from 'node:fs'
import { read } from '../history/files.mjs'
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
  "k9compile-01": "3fc1fbd3276512b53604b8d6374f55e3c2987a0ea9268dccf1ae3caab1757cfa",
  "k9compile-02": "e11e433f6695d24db90ffdb7f594f910f587c8d205fd935cdd8b75213c6293c2",
  "k9compile-03": "9aaa16ce3ea1dce1150665948abca300093de6a00b6193df516e9f5ca8a13ec6",
  "k9check-01": "8fe7282b54679163e6dbf3abd1c8ef105f525aee9588875c7ca9a16cd63aa0b9",
  "k9check-02": "83183f6f39904823acef54c17ef3eb4f05c591be8e6c87f3a9bf2bfd7f77c361"
}
for (const [id, digest] of Object.entries(logs)) {
  const lines = read(file(id), digest).toString().split('\n')
  const records = key => lines.filter(s => s.startsWith(key)).map(s => JSON.parse(s.slice(key.length)))
  const stat = JSON.parse(one(lines.filter(x => x.startsWith('{"phase":"e48-cgroup-probe"'))))
  assert(stat.available && stat.memoryPeakBytes > 0 && stat.memoryMaxBytes === 4294967296)
  assert.equal(stat.swapPeakBytes, 0)
  assert.equal(stat.swapMaxBytes, 0)
  for (const k of ['high','max','oom','oom_kill','oom_group_kill']) assert.equal(stat.memoryEvents[k], 0)
  const compile = id.startsWith('k9compile')
  const exit = id.endsWith(compile ? '03' : '02') ? 0 : 1
  const status = one(lines.filter(v => v.startsWith('Main processes terminated with:')))
  assert.equal(status, 'Main processes terminated with: code=exited/status=' + exit)
  assert(lines.includes('Finished with result: ' + (exit ? 'exit-code' : 'success')))
  if (compile && exit) {
    const suffix = id.endsWith('01') ? '.d.ts.map' : '.d.ts'
    assert(lines.some(x => x.includes('v3 已知产物摘要不符') && x.endsWith('/alipayOneClickReviewService' + suffix)))
  } else if (compile) {
    assert.equal(one(records('E48_COMPILE_CAPTURE ')).emitted, 1704)
  } else {
    assert(lines.includes('E48_G6_LEDGER_INSTALLED ' + candidate.rows.sha256))
    const layers = one(records('D47E_LAYERS '))
    for (const key of ['N', 'C']) assert.equal(layers[key.toLowerCase()].digest, candidate.layers[key].digest)
    for (const row of ['# tests 1', '# pass '+(1-exit), '# fail '+exit, '# skipped 0', '# cancelled 0', '# todo 0'])
      assert(lines.includes(row))
    if (exit) assert(lines.some(s => s.includes("id: 'op-buy'")))
    else assert(lines.includes('# K9_DETAIL verified: scoped, exact, linked, changed, refused, sealed'))
  }
  runs.push({ id, digest, exit, peak: stat.memoryPeakBytes })
}

const archived = name => JSON.parse(fs.readFileSync(new URL(name, import.meta.url)))
const q8 = archived('../history/evidence.json').performance
assert.deepEqual(audit(home), archived('../first-result.json'))
assert.deepEqual(audit(home, 'q8'), q8)
for (const [from, to] of [['q8', 'k9'], ['k9', 'q8']]) {
  for (const mode of ['B1','source','NC','CN']) {
    const bytes = fs.readFileSync(file(from + '-' + mode + '-01'))
    assert.throws(() => readUnit(bytes, mode, to), assert.AssertionError)
  }
}
const performance = audit(home, 'k9')
const compiled = one(candidate.changes.filter(d => d.file === 'services/review/dailyReviewService.js'))
for (const r of performance.reports) {
  const previous = one(q8.reports.filter(p => p.key === r.key))
  const artifacts = structuredClone(previous.artifacts)
  const c = one(artifacts.filter(d => d.tree === 'C'))
  c.dailyReviewSha256 = r.key === 'source' ? candidate.sources.history : compiled.to.sha256
  assert.deepEqual(r.artifacts, artifacts)
}
console.log(JSON.stringify({ runs, rejectedMixes: 8, performance }, null, 2))
if (!performance.ok) process.exitCode = 1
