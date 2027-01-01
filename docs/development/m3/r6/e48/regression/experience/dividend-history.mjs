import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const pins = [
  ['backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE14-R1-CODEX-20261028T122003Z/evidence/results.json', 'f0cca745f75f142b96c1582bd51079fa3edbbbf869110543c87f6fdd2724839c'],
  ['backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A-R1-20261027T090841Z-ACCEPTCANDIDATE/manifest.json', '0e482a6d633df45a459d7d647f0f7e9fd8662b67bad0922ba580a729bddb5cc3'],
  ['backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE12-R1-CODEX-20261028T223000Z/bounded-actions-v2/payload.json', '4e0772d3bac063ac5b318eecbcc5edc23da4229a9d709a834bcf0ca31b0e0f73'],
  ['backend/data/research/dividend-low-vol-stock-v3/long25/u2-replay-readiness.json', '2f548ae5889725dab2f0187ebdc3e3d268b93d7ff961c5b4dbc5462a56c1ee1e'],
  ['backend/data/research/dividend-low-vol-stock-v3/long25/replay-work/u2-multistart-2006-2026.json', 'ff821d5e4bca15f2cbfc950e0263976554e8094e9e7f771c27aaae234472b3c4'],
]
const closure = 'd2bc436c914534c4cf0cae05861bda999c57a47aadbbb15b887ca989dfcd44f6'
const bytes = 68107261

// Stage only the pinned inputs of C's getDashboard, never a live data directory.
export function stageDividendHistory(repository, runtime) {
  assert.equal(fs.realpathSync(repository), repository)
  assert.equal(fs.realpathSync(runtime), runtime)
  assert.equal(fs.statSync(runtime).mode & 0o777, 0o700)
  assert.equal(fs.statSync(runtime).uid, process.getuid())
  const scratch = fs.statfsSync(runtime)
  assert.equal(scratch.type, 0x01021994) // tmpfs
  const stage = path.join(runtime, 'evidence')
  fs.mkdirSync(stage, { mode: 0o700 })
  for (const root of ['gpt-audit', 'research']) {
    fs.mkdirSync(path.join(stage, root, 'dividend-low-vol-stock-v3'), { recursive: true, mode: 0o700 })
  }
  assert(scratch.bavail * scratch.bsize >= bytes + 32 * 1024 ** 2, 'DEMO_HISTORY_HEADROOM')
  const seen = new Map()
  let total = 0
  function stageFile(relative, digest) {
    if (seen.has(relative)) {
      assert.equal(seen.get(relative)[2], digest)
      return
    }
    const source = path.join(repository, relative)
    assert.equal(fs.realpathSync(source), source)
    const info = fs.lstatSync(source)
    assert(info.isFile() && info.size <= bytes - total)
    const data = fs.readFileSync(source, { flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW })
    assert.equal(data.length, info.size)
    assert.equal(sha(data), digest)
    const target = path.join(stage, relative.slice('backend/data/'.length))
    assert(target.startsWith(stage + '/'))
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
    fs.writeFileSync(target, data, { mode: 0o400, flag: 'wx' })
    assert.equal(sha(fs.readFileSync(target)), digest)
    seen.set(relative, [relative, data.length, digest])
    total += data.length
    return data
  }
  const [result, manifest, , , long] = pins.map(([file, digest]) => JSON.parse(stageFile(file, digest)))
  const symbols = new Set([
    ...['U0', 'U1', 'U2', 'U3'].flatMap(arm => result.targetSurfaces[arm]
      .flatMap(row => row.allocations.map(item => item.symbol))),
    ...Object.keys(long.inputSurface.closes),
  ])
  const parts = Object.fromEntries(manifest.domains.map(d => [d.domain, d.partitions]))
  const required = [
    ...['security_master', 'industry'].flatMap(domain =>
      Array.from(symbols, symbol => parts[domain].find(p => p.partitionKey === domain + '|' + symbol)).filter(Boolean)),
    ...parts.raw_ohlc.filter(p => p.state === 'valid' && symbols.has(p.partitionKey.split('|')[1]) &&
      p.maxDate >= '2021-10-08' && p.minDate <= '2024-09-30'),
    parts.benchmark.find(p => p.partitionKey === 'benchmark|H20269'),
  ]
  const base = path.dirname(pins[1][0])
  for (const part of required) {
    const file = path.join(base, part.path)
    assert(file.startsWith(base + '/') && path.normalize(part.path) === part.path && !path.isAbsolute(part.path))
    assert(/^[0-9a-f]{64}$/.test(part.sha256))
    stageFile(file, part.sha256)
  }
  assert.equal(seen.size, 438)
  assert.equal(total, bytes)
  assert.equal(sha(JSON.stringify([...seen.values()])), closure)
  fs.writeFileSync(path.join(stage, 'gpt-audit/dividend-low-vol-stock-v3/.sealed'), closure, { mode: 0o400, flag: 'wx' })
  return { files: seen.size, bytes: total, closure }
}
