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

const batch = process.argv[3] ?? 'k10'
assert(['k10','k11'].includes(batch))
const k11 = batch==='k11'
const previous = k11?'k10':'k9'
const candidate = JSON.parse(read(new URL(k11?'admission.json':'candidate.json',import.meta.url),k11
  ? '4c14678a46ed2b628c663597c7dec8a3a7ed22a62a8d52920167ae8762d8d228'
  : '8bd302de9f6b7313e551ffaf3cd395d69e41024a98164d0913624f5ccd3779f1'))
const runs = []
const logs = k11 ? {
  "k11compile-01": "afc70f87bf53833abbe8f2f1f41b25df96d463388eea84a21016387d24d59fac",
  "k11admit-02": "86cae95391e0fe9fefc49d821ee4d4c78aaf7a844326b2300c076be67258f71a",
  "k11checks-01": "d42e6ce9388c06e3f31c30a794efaf72d336bd9e0342178be535f7e863f22448",
  "k11snapshot-01": "bfde927d5650a45cd7d6b175ac14d7426f4e8608edaeaa60d4709bc702f9572c"
} : {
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
  if (id.startsWith(batch+'compile')) {
    assert.equal(one(records('E48_COMPILE_CAPTURE ')).emitted,1704)
  } else {
    assert(lines.includes('E48_G6_LEDGER_INSTALLED '+candidate.rows.sha256))
    const layers = one(records('D47E_LAYERS '))
    for(const key of ['N','C']) assert.equal(layers[key.toLowerCase()].digest,candidate.layers[key].digest)
    for(const row of ['# tests 1','# pass 1','# fail 0','# skipped 0','# cancelled 0','# todo 0']) assert(lines.includes(row))
    if(id.startsWith('k11admit')) {
      assert.deepEqual(one(records('# K11_ADMISSION ')),{
        probes:11,lists:140,refresh:140,stable:130,foreign:403,stopped:503
      })
    } else if(id.startsWith(batch+'check')) {
      assert(lines.includes('# K10_NUMERIC: 5 task and advice pairs equal to ORM'))
      assert(lines.includes('# K10_DETAIL verified: scoped, exact, linked, changed, refused, sealed'))
    } else {
      assert(lines.includes('# K10_ABSOLUTE_PRECISION legacy difference retained'))
      assert.deepEqual(records('# SNAPSHOT_PERF ').map(x=>x.count),[1,12])
    }
  }
  runs.push({id,digest,peak:stat.memoryPeakBytes})
}

const prior = JSON.parse(fs.readFileSync(new URL(k11?'evidence.json':'../reads/evidence.json',import.meta.url))).performance
assert.deepEqual(audit(home,previous),prior)
const performance = audit(home,batch)
const hashes = k11 ? {
  "B1": "77e6c00cd1a10e1e97b889183fd466130efc05c4a7c94e36c92a23ad1ba15a4b",
  "source": "377115205befdf674e4bf0806e7a4859eb7d94965bd4d1fe4547fe59d08d722a",
  "NC": "63e93d256270cb6fea803c8649aa942b6daa64c354cbe01859a3d0043bd1fe03",
  "CN": "ce84b8a60b2a485c108ecb08c7c02df493297e079cf3349b18abf81b970f30e9"
} : {
  "B1": "bd54498b13149eb27e3ea7adcc9e061b8535f89b94dc0e139d6157aa9a45de70",
  "source": "f6c2a7d7cdaedeaa5bf9d51b300ef058a5054d2223c097070c02c02439fd76fb",
  "NC": "fe108aefe0ce188f447d4057f93c717440a8716da47bb31246ec120e7cfcbde6",
  "CN": "fde8023dbe5db3f7b33ecaaf9bb67079ff467a495747389a8925e17a453632de"
}
for(const report of performance.reports) {
  const mode = report.key
  assert.equal(report.hash,hashes[mode])
  assert.deepEqual(report.artifacts,one(prior.reports.filter(v=>v.key===mode)).artifacts)
  for(const [from,to] of [[previous,batch],[batch,previous]]) {
    const bytes = fs.readFileSync(file(from+'-'+mode+'-01'))
    assert.throws(()=>readUnit(bytes,mode,to),assert.AssertionError)
  }
}
console.log(JSON.stringify({runs,rejectedMixes:8,performance},null,2))
if (!performance.ok) process.exitCode = 1
