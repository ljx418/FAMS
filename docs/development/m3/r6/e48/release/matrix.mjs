// Bind the original 108 units and their two dist-only controls to Q8.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { q8 } from './q8.mjs'

const sha = data => createHash('sha256').update(data).digest('hex')
const templates = {
  'matrix.mjs': '7cfd05154ee948fc205274de1ae4907bc435df4a44f28f11b6d9b3a91302c501',
  'audit.mjs': '1c07c2b8cfaae541aacc267ac373636d9e883d4860dd3dbad9aef1b1fecf2164',
  'negative.mjs': '8f2dbe3cb98677242a5f4e234f3d51b0d5c2ef53cab3bec3f84534ad6697091a',
}
const original = {
  C: 'fdea0bf30f0343cd6063f6d58584562ec59a2c22551561fa9e35511ea7afc0a5',
  none: 'baa23014e17df7fed7c977de40e3d28ce0b5c5d2a8dc227874fa0206c0520e96',
  control: '5c3a5e8f4314cdb6fccf0493ec2c811a34212c9771fd68984a9f38519a015b4f',
}
const target = {
  C: q8.C,
  none: 'c13ae678126219a8e7440d41744adb3dead1ff9b11537660a3855515ae6d211d',
  control: '9ac627c46089cbc833b7e4f073304d491856dd0770581afbed64c46ef6001291',
}
const oldLedger = '5ab7a8626d00b48efdef452c680747ae9b475706243f354a508353430f8ddb73'
const { ledger, payload } = q8


function variants(dir, work, space) {
  const rows = JSON.parse(fs.readFileSync(dir + '/rows.json'))
  const entries = rows.filter(r => r.C && r.path.startsWith('backend/dist/'))
  assert.equal(entries.length, 2042)
  entries.sort((a, b) => {
    const left = a.path.split('/'), right = b.path.split('/')
    const i = left.findIndex((s, n) => s !== right[n])
    return i < 0 ? 0 : left[i] < right[i] ? -1 : 1
  })
  const result = {}
  for (const [variant, from] of [['C', null], ['none', work + '/d47/final/build.ready'],
    ['control', space + '/ui47e/control-dist']]) {
    let count = 0
    const lines = entries.map(row => {
      const name = row.path.slice('backend/dist/'.length)
      let { sha256, bytes } = row.C
      if (from && /^services\/trade-ledger\/planExecutionService\.(js|d\.ts)(\.map)?$/.test(name)) {
        const file = from + '/' + name
        assert.equal(fs.realpathSync(file), file)
        assert(fs.lstatSync(file).isFile())
        const data = fs.readFileSync(file)
        sha256 = sha(data)
        bytes = data.length
        count++
      }
      return ['F', name, sha256, bytes].join('\t')
    })
    assert.equal(count, from ? 4 : 0)
    result[variant] = sha(lines.join('\n') + '\n')
  }
  return result
}

const [, , work, space, name] = process.argv
for (const dir of [work, space]) assert.equal(fs.realpathSync(dir), dir)
assert.equal(path.dirname(space), work)
assert.match(name, /^q8suite-\d{2}$/)
const root = work + '/e48/plan-a-integration'
assert.equal(fs.realpathSync(root), root)
for (const [runner, digest, pins] of [['runner-02', oldLedger, original], ['history-01', ledger, target]]) {
  const dir = root + '/' + runner
  assert.equal(sha(fs.readFileSync(dir + '/rows.json')), digest)
  assert.deepEqual(variants(dir, work, space), pins)
}
const scripts = {}
for (const [file, digest] of Object.entries(templates)) {
  const src = fs.readFileSync(new URL('../regression/' + file, import.meta.url), 'utf8')
  assert.equal(sha(src), digest)
  let text = src.replaceAll('e48-g6-', 'e48-q8-').replaceAll('G6_MATRIX_AUDIT_1', 'Q8_MATRIX_AUDIT_1')
  if (file === 'matrix.mjs') {
    const updates = [
      ...Object.keys(original).map(key => [original[key], target[key]]),
      [oldLedger, ledger],
      ["root + '/runner-02'", "root + '/history-01'"],
      ['c5cbf09e7bb062833370ccc5f88dfadabdcda0393117719d208256be051fc26f',
        q8.entry],
      ["verified(runner + '/rows.json', layers.ledger)",
        "verified(runner + '/rows.json', layers.ledger)\n  verified(runner + '/files.txt', '" + payload + "')"],
      ["G5: host + '/host-v1'", 'G5: runner'],
      ['G5_BYTES: 24950865', 'G5_BYTES: ' + q8.bytes],
      ["g5-src count='), 3)", "g5-src count='), 4)"],
      ["g5-dist count='), 14)", "g5-dist count='), 17)"],
    ]
    for (const [before, after] of updates) {
      assert.equal(text.split(before).length, 2, before)
      text = text.replace(before, after)
    }
  }
  if (file === 'negative.mjs') {
    const counts = "['missing G5 source', 'g5-src count=3', 'g5-src count=2'],"
    assert(text.includes(counts))
    text = text.replace(counts, "['missing Q8 source', 'g5-src count=4', 'g5-src count=3'],\n" +
      "  ['missing Q8 dist', 'g5-dist count=17', 'g5-dist count=16'],")
  }
  scripts[file] = text
}
const out = root + '/' + name
fs.mkdirSync(out, { mode: 0o700 })
for (const [file, text] of Object.entries(scripts)) {
  fs.writeFileSync(out + '/' + file, text, { flag: 'wx', mode: 0o400 })
  console.log(file, sha(text))
}
