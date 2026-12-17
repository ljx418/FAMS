import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const hash = buf => createHash('sha256').update(buf).digest('hex')
export function compare(work, baseline, recheck) {
  assert.ok(['N', 'R3', 'Nbaseline'].includes(baseline))
  const frozen = baseline === 'Nbaseline'
  const read = version => {
    const root = work + '/' + version
    const receipt = JSON.parse(fs.readFileSync(root + '/receipt.json'))
    assert.equal(receipt.version, version)
    assert.equal(receipt.strictErrors, version === 'Nbaseline' ? null : 0)
    for (const [key, digest] of Object.entries(receipt.hashes)) {
      assert.equal(hash(fs.readFileSync(root + '/dist/' + key)), digest, key)
    }
    for (const [key, digest] of Object.entries(receipt.input)) {
      const path = version === 'Nbaseline' ? root + '/' + key
        : ['index.html', 'postcss.config.js', 'tailwind.config.js'].includes(key)
          ? work + '/templates/' + key : (version.startsWith('C') ? 'C' : version) + '/frontend/' + key
      assert.equal(hash(fs.readFileSync(path)), digest, path)
    }
    const nav = JSON.parse(fs.readFileSync(root + (recheck ? '/guard-check/paired.json' : frozen ? '/paired.json' : '/navigation.json')))
    assert.equal(nav.version, version)
    assert.deepEqual(nav.errors, [])
    for (const [key, values] of Object.entries(nav.warm)) {
      assert.equal(values.length, 30)
      assert.ok(values.every(n => Number.isFinite(n) && n > 0))
      assert.equal(nav.p95[key], values.slice().sort((a,b) => a - b)[28])
      assert.ok(nav.cold[key] > 0 && nav.cold[key] <= 3000 && nav.p95[key] <= 1000)
    }
    return { receipt, nav }
  }
  const before = read(baseline)
  const after = read(recheck ? 'Cguard' : frozen ? 'Cfull' : 'C')
  for (const [key, pinned] of Object.entries(before.receipt.dependencies)) assert.equal(after.receipt.dependencies[key], pinned)
  assert.equal(before.nav.browser, after.nav.browser)
  assert.equal(before.nav.synthetic, after.nav.synthetic)
  const keys = Object.keys(before.nav.warm)
  assert.equal(keys.length, 3)
  assert.deepEqual(keys, Object.keys(after.nav.warm))
  const rows = keys.map(key => {
    const prior = before.nav.p95[key], current = after.nav.p95[key]
    return { key, prior, current, ratio: current / prior, within120: current <= 1.2 * prior }
  })
  const blocked = []
  if (frozen) {
    for (const { nav } of [before, after]) {
      if (recheck && !nav.positive) blocked.push(nav.version + ': valid advice blocked')
      if (nav.wrongChannelShown !== false) blocked.push(nav.version + ': wrong account visible')
      if (nav.pending !== true || nav.currentSummary !== false) blocked.push(nav.version + ': missing pending guard')
    }
  }
  if (baseline !== 'R3' && !rows.every(row => row.within120)) blocked.push('N hot P95 threshold exceeded')
  console.log({ baseline, formalBaseline: baseline !== 'R3', rows, blocked })
  if (blocked.length) process.exitCode = 1
}
