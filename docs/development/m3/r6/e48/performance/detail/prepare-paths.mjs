import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { plan } from '../../regression/matrix.mjs'

const [, , work, space, name] = process.argv
const spec = plan(work, space)
const sha = data => createHash('sha256').update(data).digest('hex')
assert.match(name, /^(?:paths|narrow|keys|aggregate|flat)-\d{2}$/)
const probe = name.split('-')[0]
const base = work + '/d47/final/C/backend/'
const read = (name, hash) => {
  const data = fs.readFileSync(base + name, 'utf8')
  assert.equal(sha(data), hash)
  return data
}
const index = read('src/index.ts', 'f78a8be843f4cc1decc7b31f6796c1c935baf0fbf73cdf5dc029e3d751244431')
read('src/services/runtime/serverAdmission.ts', 'aeba308af3ca7688cb0dce85d2d490c9757c55adbfdb1f4d406ef84baa523bfb')
read('src/services/review/dailyReviewService.ts', '0a19f216c7212305fde61f06e776ac4dcf274b1408446e7206309e22872019ef')
read('tests/r6switchEvidence.ts', '932f5bc8ea835d575b3a113683656eb24f7bd794b63f6639ac23a67fe368261a')
const fences = index.slice(index.indexOf('function pinDatabase('), index.indexOf('async function start()'))
assert(fences.includes('function bindWriterFence('))
const source = fs.readFileSync(new URL('../parts.ts', import.meta.url), 'utf8')
const fragment = key => fs.readFileSync(new URL(key + '.ts', import.meta.url), 'utf8')
const additions = ['aggregate','flat'].includes(probe)
  ? fragment('keys').replace('const aggregate = null', () => fragment(probe) + '\n      const aggregate = [readReview, readTasks]')
  : fragment(probe)
const anchor = 'incled="$E48_G6/rows.json"'
const run = spec.root + '/history-01'
const shell = fs.readFileSync(run + '/entry.sh', 'utf8')
assert.equal(sha(shell), '2fd755d7b5aeae5650e1d775e7d2db2357cf705cbdd677f34306168ddf636958')
assert.equal(shell.split(anchor).length, 2)
const replace = (text, from, to) => {
  assert.equal(text.split(from).length, 2, from)
  return text.replace(from, () => to)
}
assert.equal(sha(source), 'b43ef23af8de73cb623eabe173294f8616b5cc037e5e3f031f162a7c0b6ea08b')
const begin = source.indexOf("    for (const tree of ['N', 'C']) {")
const end = source.lastIndexOf('  } finally {\n    witness.close()')
assert(begin > 0 && end > begin)
let body = replace(source, '// @fences', fences)
body = replace(body, source.slice(begin,end), additions)
body = replace(body, 'G6 isolated history list components', 'Q8 isolated detail and operation components')
const target = '"$r/work/C/backend/tests/r6paths.test.ts"'
const check = ['[[ ! -e ' + target + ' ]] || exit 9',
  'cp "$E48_G6/r6paths.test.ts" ' + target,
  '[[ "$(sha256sum ' + target + ' | cut -d" " -f1)" = ' + sha(body) + ' ]] || exit 9',
  anchor].join('\n')
const dir = spec.root + '/' + name
assert.equal(fs.realpathSync(spec.root), spec.root)
fs.mkdirSync(dir, { mode: 0o700 })
const pins = {}
for (const [file, digest] of Object.entries({
  "wall-clock.ts": "4b604e818ed8dce6c1b1c3510e16393b189bea10f4419f262b58b90123c54bfe",
  "r6journeyResearch.test.ts": "eaa57ad9ccb2f9d388e0dfc7ad7429eb42eadea0591b07131c9d15a4f3e01b60",
  "entry.sh": "2fd755d7b5aeae5650e1d775e7d2db2357cf705cbdd677f34306168ddf636958",
  "rows.json": "ce453abcebfa5cb49e211b78ba00a7610c0fa6b34aaa9e897583cc1ea90cea0e"
})) {
  if (file === 'entry.sh') continue
  assert.equal(sha(fs.readFileSync(run + '/' + file)), digest)
  fs.linkSync(run + '/' + file, dir + '/' + file)
  pins[file] = digest
}
for (const [file, data] of Object.entries({ 'r6paths.test.ts': body,
  'entry.sh': shell.replace(anchor, () => check) })) {
  fs.writeFileSync(dir + '/' + file, data, { flag: 'wx', mode: 0o400 })
  pins[file] = sha(fs.readFileSync(dir + '/' + file))
  assert.equal(pins[file], sha(data))
}
console.log(JSON.stringify(pins))
