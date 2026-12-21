// Test-only view of the K11 web tree. Original assets always stay read-only.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join, relative } from 'node:path'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const prefix = 'frontend/dist/'
const dist = '/tmp/target/frontend/dist'
const counts = { N: 54, C: 101, R: 97 }

export function selectWeb(rows, role, retained) {
  assert(Object.hasOwn(counts, role))
  const keep = new Set(retained)
  assert.equal(keep.size, retained.length)
  assert.equal(keep.size, { N: 0, C: 39, R: 43 }[role])
  const names = new Set()
  const files = []
  for (const row of rows) {
    if (!row.path.startsWith(prefix)) continue
    const name = row.path.slice(prefix.length)
    assert(/^(index\.html|daily-portfolio-review-human-checklist\.html|diagrams\/fams-investment-workflow\.html|fams-user-guide\.html|formal-release-human-checklist\.html|assets\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.(js|css))$/.test(name))
    assert(!names.has(name))
    names.add(name)
    const kept = keep.delete(row.path)
    if (kept) assert(!row[role] && name.startsWith('assets/'))
    if (!kept && !row[role]) continue
    const side = kept ? (role === 'C' ? 'R' : 'C') : role
    const { bytes, sha256 } = row[side]
    assert(Number.isSafeInteger(bytes) && bytes > 0 && /^[0-9a-f]{64}$/.test(sha256))
    files.push({ name, source: side === 'C' ? 'new' : 'old', retained: kept, bytes, sha256 })
  }
  assert.equal(keep.size, 0)
  assert.equal(files.length, counts[role])
  assert(files.some(f => f.name === 'index.html'))
  return files.sort((a, b) => Number(a.name === 'index.html') - Number(b.name === 'index.html'))
}

export function switchWeb(files, sequence) {
  assert.equal(process.cwd(), '/work/C/backend')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
  assert.equal(process.env.R6_BROWSER, undefined)
  const volume = fs.statfsSync('/tmp')
  assert.equal(volume.type, 0x01021994)
  assert(volume.bavail * volume.bsize > 16 * 2 ** 20, 'private staging space')
  assert(Number.isInteger(sequence) && sequence >= 0 && sequence < 4)
  if (!sequence) {
    assert(!fs.existsSync(dirname(dist)))
    fs.mkdirSync(dist, { recursive: true })
  }
  assert.equal(fs.realpathSync(dist), dist)
  const original = fs.readdirSync(dist, { recursive: true, withFileTypes: true })
  const current = new Set()
  for (const file of original) {
    if (file.isDirectory()) continue
    assert(file.isFile())
    current.add(relative(dist, join(file.parentPath, file.name)))
  }
  const wanted = new Set(files.map(f => f.name))
  // Four C-only documents leave the serving directory on rollback. Keep
  // their bytes outside the service root for this disposable process.
  const displaced = '/tmp/web-previous-' + sequence
  fs.mkdirSync(displaced)
  const move = name => {
    const old = displaced + '/' + name
    fs.mkdirSync(dirname(old), { recursive: true })
    fs.renameSync(dist + '/' + name, old)
  }
  for (const name of current) {
    if (wanted.has(name)) continue
    assert(sequence === 2 && name.endsWith('.html') && name !== 'index.html')
    move(name)
  }
  let reused = 0
  for (const f of files) {
    const out = dist + '/' + f.name
    if (current.has(f.name)) {
      if (sha(fs.readFileSync(out)) === f.sha256) { reused++; continue }
      assert.equal(f.name, 'index.html', 'existing immutable asset changed')
    }
    assert(!f.retained, 'prior client asset missing')
    const input = '/work/inputs/' + f.source + '/' + f.name
    assert.equal(fs.realpathSync(input), input)
    const bytes = fs.readFileSync(input)
    assert.equal(bytes.length, f.bytes)
    assert.equal(sha(bytes), f.sha256)
    fs.mkdirSync(dirname(out), { recursive: true })
    if (f.name === 'index.html') {
      const next = displaced + '/new-index'
      fs.writeFileSync(next, bytes, { flag: 'wx' })
      fs.renameSync(next, out)
    } else fs.writeFileSync(out, bytes, { flag: 'wx' })
  }
  return reused
}
