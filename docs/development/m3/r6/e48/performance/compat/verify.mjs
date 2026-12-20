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

const candidate = JSON.parse(read(new URL('candidate.json',import.meta.url),'8bd302de9f6b7313e551ffaf3cd395d69e41024a98164d0913624f5ccd3779f1'))
const runs = []
const logs = {
  "k10compile-01": "6996f7fdfbccc99abb8acfcf3cfa66a5c01501448fe33503d32fb3c23dd0c5e6",
  "k10check-01": "6a16bc2b54456c2d2583bdbc2d90aa062065e0c9a9443299f6b3a227c101e9f4",
  "k10snapshot-01": "ea379e6f0f5de171e862a1c0039bcc372cdb0c3a6ff0e46be898f1e2f0431e9f"
}
for (const [id, digest] of Object.entries(logs)) {
  const lines = read(file(id), digest).toString().split('\n')
  const records = key => lines.filter(s => s.startsWith(key)).map(s => JSON.parse(s.slice(key.length)))
  const stat = JSON.parse(one(lines.filter(x => x.startsWith('{"phase":"e48-cgroup-probe"'))))
  assert(stat.available && stat.memoryPeakBytes > 0 && stat.memoryMaxBytes === 4294967296)
  assert.equal(stat.swapPeakBytes, 0)
  assert.equal(stat.swapMaxBytes, 0)
  for (const k of ['high','max','oom','oom_kill','oom_group_kill']) assert.equal(stat.memoryEvents[k], 0)
  assert(lines.includes('D47E_PATCH_VERIFIED g5-src count=7'))
  assert(lines.includes('Main processes terminated with: code=exited/status=0'))
  assert(lines.includes('Finished with result: success'))
  if (id.startsWith('k10compile')) {
    assert.equal(one(records('E48_COMPILE_CAPTURE ')).emitted,1704)
  } else {
    assert(lines.includes('E48_G6_LEDGER_INSTALLED '+candidate.rows.sha256))
    const layers = one(records('D47E_LAYERS '))
    for(const key of ['N','C']) assert.equal(layers[key.toLowerCase()].digest,candidate.layers[key].digest)
    for(const row of ['# tests 1','# pass 1','# fail 0','# skipped 0','# cancelled 0','# todo 0']) assert(lines.includes(row))
    if(id.startsWith('k10check')) {
      assert(lines.includes('# K10_NUMERIC: 5 task and advice pairs equal to ORM'))
      assert(lines.includes('# K10_DETAIL verified: scoped, exact, linked, changed, refused, sealed'))
    } else {
      assert(lines.includes('# K10_ABSOLUTE_PRECISION legacy difference retained'))
      assert.deepEqual(records('# SNAPSHOT_PERF ').map(x=>x.count),[1,12])
    }
  }
  runs.push({id,digest,peak:stat.memoryPeakBytes})
}

const k9 = JSON.parse(fs.readFileSync(new URL('../reads/evidence.json',import.meta.url))).performance
assert.deepEqual(audit(home,'k9'),k9)
const performance = audit(home,'k10')
const hashes = {
  "B1": "bd54498b13149eb27e3ea7adcc9e061b8535f89b94dc0e139d6157aa9a45de70",
  "source": "f6c2a7d7cdaedeaa5bf9d51b300ef058a5054d2223c097070c02c02439fd76fb",
  "NC": "fe108aefe0ce188f447d4057f93c717440a8716da47bb31246ec120e7cfcbde6",
  "CN": "fde8023dbe5db3f7b33ecaaf9bb67079ff467a495747389a8925e17a453632de"
}
for(const report of performance.reports) {
  const mode = report.key
  assert.equal(report.hash,hashes[mode])
  assert.deepEqual(report.artifacts,one(k9.reports.filter(v=>v.key===mode)).artifacts)
  for(const [from,to] of [['k9','k10'],['k10','k9']]) {
    const bytes = fs.readFileSync(file(from+'-'+mode+'-01'))
    assert.throws(()=>readUnit(bytes,mode,to),assert.AssertionError)
  }
}
console.log(JSON.stringify({runs,rejectedMixes:8,performance},null,2))
if (!performance.ok) process.exitCode = 1
