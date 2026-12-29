import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { layers as initial } from '../regression/matrix.mjs'
import { routes, compare, rank } from './statistics.mjs'

const proof = JSON.parse(fs.readFileSync(new URL('./equivalence.json', import.meta.url)))
const one = array => { assert.equal(array.length, 1); return array[0] }
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
function target(batch) {
  if (batch === 'p7') return { layers: initial, sources: '3' }
  if (batch === 'k10' || batch === 'k11') {
    const k11 = batch === 'k11'
    const bytes = fs.readFileSync(new URL(k11?'./compat/admission.json':'./compat/candidate.json',import.meta.url))
    assert.equal(sha(bytes),k11
      ? '4c14678a46ed2b628c663597c7dec8a3a7ed22a62a8d52920167ae8762d8d228'
      : '8bd302de9f6b7313e551ffaf3cd395d69e41024a98164d0913624f5ccd3779f1')
    const candidate = JSON.parse(bytes)
    assert.equal(candidate.previous, target(k11?'k10':'k9').layers.ledger)
    for (const key of ['N','R']) assert.equal(candidate.layers[key].digest, initial[key])
    return { layers: { ...initial, C: candidate.layers.C.digest, ledger: candidate.rows.sha256 }, sources: '7' }
  }
  if (batch === 'k9') {
    const candidate = JSON.parse(fs.readFileSync(new URL('./reads/candidate.json', import.meta.url)))
    assert.equal(candidate.previous, target('q8').layers.ledger)
    assert.equal(candidate.rows.sha256, '57be8f241ec454f01ae7462842f5ae150bacd86f58f43b7932e290f60a3cd211')
    assert.equal(candidate.layers.C.digest, 'dd2ca419b9b61f77fb91828e415737bea23c567cd26746573479d670a340f8e5')
    for (const key of ['N','R']) assert.equal(candidate.layers[key].digest, initial[key])
    return { layers: { ...initial, C: candidate.layers.C.digest, ledger: candidate.rows.sha256 }, sources: '6' }
  }
  assert.equal(batch, 'q8')
  const candidate = JSON.parse(fs.readFileSync(new URL('./history/candidate.json', import.meta.url)))
  assert.equal(candidate.previous, initial.ledger)
  for (const key of ['N', 'R']) assert.equal(candidate.layers[key].digest, initial[key])
  return { layers: { ...initial, C: candidate.layers.C.digest, ledger: candidate.rows.sha256 }, sources: '4' }
}

export function readUnit(bytes, k, batch = 'p7') {
  const { layers, sources } = target(batch)
  const lines = bytes.toString('utf8').split(/\r?\n/)
  const value = prefix => one(lines.filter(x => x.startsWith(prefix))).slice(prefix.length)
  const resource = JSON.parse('{"phase":"e48-cgroup-probe",' + value('{"phase":"e48-cgroup-probe",'))
  assert(resource.available && resource.memoryPeakBytes > 0 && resource.memoryMaxBytes === 4294967296)
  assert.equal(resource.swapMaxBytes, 0)
  assert.equal(resource.swapPeakBytes, 0)
  for (const name of ['high', 'max', 'oom', 'oom_kill', 'oom_group_kill']) assert.equal(resource.memoryEvents[name], 0)
  const peak = Number(value('C_UNIT_MEMORY_PEAK_BYTES='))
  assert(peak >= resource.memoryPeakBytes && peak <= resource.memoryMaxBytes)
  assert.equal(value('Memory swap peak: '), '0B')
  assert.equal(value('G6_PERF_BYTES '), proof.binding)
  assert.equal(value('E48_G6_LEDGER_INSTALLED '), layers.ledger)
  assert.equal(value('D47E_PATCH_VERIFIED g5-src count='), sources)
  const mode = k === 'source' ? 'source' : 'installed'
  if (mode === 'installed') {
    const found = JSON.parse(value('D47E_LAYERS '))
    assert.deepEqual([found.n.digest, found.c.digest, found.config.digest], [layers.N, layers.C, layers.config])
  }
  const exit = Number(value('Main processes terminated with: code=exited/status='))
  assert([0, 1].includes(exit))
  assert.equal(value('Finished with result: '), exit ? 'exit-code' : 'success')
  for (const [key, count] of Object.entries({ tests: 1, pass: 1 - exit, fail: exit, skipped: 0, todo: 0, cancelled: 0 })) {
    assert.equal(value('# ' + key + ' '), String(count))
  }
  return readTiming(lines, k, { peak, hash:sha(bytes), exit })
}

// The grouped matrix authenticates its own build, resource and TAP envelopes.
// Share the timing checks only; never attach an older build's pins to a new run.
export function readTiming(lines, k, { peak, hash, exit }) {
  assert(['B1', 'source', 'NC', 'CN'].includes(k))
  const mode = k === 'source' ? 'source' : 'installed'
  const data = lines.filter(l => l.startsWith('# PERF6 ')).map(l => JSON.parse(l.slice(8)))
  assert(data.every(d => d.mode === mode))
  const extended = ['NC', 'CN'].includes(k)
  assert.equal(data.length, extended ? 20 : 18)
  const { artifacts } = one(data.filter(d => d.artifacts))
  const raw = data.filter(d => d.raw)
  const starts = data.filter(d => d.main)
  assert.deepEqual(starts.map(d => d.tree), [...(extended ? k : 'NC')])
  for (const s of starts) {
    assert.equal(s.main, mode === 'source' ? 'src/index.ts' : 'dist/index.js')
    assert.equal(s.hotCount, extended ? 300 : 60)
    assert.equal(s.warmCount, 10)
    assert.deepEqual(s.order, routes)
  }
  const stats = data.filter(d => d.hotMs)
  const diagnostics = []
  for (const s of starts) {
    for (const name of routes) {
      const d = one(stats.filter(d => d.tree === s.tree && d.name === name))
      assert.equal(d.hotMs.length, s.hotCount)
      assert.equal(d.p95Ms, rank(d.hotMs, 0.95))
      assert.equal(d.failures, d.failedSamples.length)
      const { hotMs, ...info } = d
      diagnostics.push(info)
    }
  }
  // B1's printed samples are rounded. Only its original verdict is authoritative.
  const ratios = data.filter(d => typeof d.relativePass === 'boolean')
  const over = ratios.filter(d => !d.relativePass).map(d => d.name)
  const errors = stats.reduce((n, row) => n + row.failures, 0)
  assert.equal(exit, Number(errors > 0 || over.length > 0))
  if (!errors) assert.deepEqual(ratios.map(d => d.name), routes)
  return { raw, report: { key: k, hash, peak, exit, artifacts, starts, diagnostics, over, errors, ratios } }
}

export function audit(dir, batch = 'p7') {
  const { layers } = target(batch)
  const units = ['B1', 'source', 'NC', 'CN'].map(k => {
    const root = dir + '/' + batch + '-' + k + '-01'
    const file = one(fs.readdirSync(root).filter(n => n.endsWith('.log.pipe')))
    assert.equal(fs.realpathSync(root + '/' + file), root + '/' + file)
    return readUnit(fs.readFileSync(root + '/' + file), k, batch)
  })
  return { binding: proof.binding, layers, ...compareTimings(units) }
}

export function compareTimings(units) {
  const reports = units.map(v => v.report)
  assert.deepEqual(reports.map(r => r.key), ['B1', 'source', 'NC', 'CN'])
  assert.deepEqual(reports[0].artifacts, reports[2].artifacts)
  assert.deepEqual(reports[0].artifacts, reports[3].artifacts)
  const stats = compare(units.flatMap(v => v.raw))
  for (const item of stats.summary) {
    if (item.order === 'combined') continue
    const group = reports.find(r => r.key === item.order)
    for (const tree of ['N', 'C']) {
      const d = one(group.diagnostics.filter(d => d.name === item.name && d.tree === tree))
      assert.equal(d.p95Ms, Number(item[tree.toLowerCase()].p95.toFixed(4)))
    }
    if (!group.errors) assert.equal(group.over.includes(item.name), !item.relativeOK)
  }
  const b1 = !reports[0].exit && !reports[1].exit
  return { reports, stats, b1, ok: b1 && stats.relativeOK && stats.absoluteOK }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = audit(process.argv[2], process.argv[3])
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exitCode = 1
}
