import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { plan } from '../regression/matrix.mjs'

const [, , work, space, name] = process.argv
const spec = plan(work, space)
const sha = data => createHash('sha256').update(data).digest('hex')
assert.match(name, /^parts-\d{2}$/)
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
const source = fs.readFileSync(new URL('parts.ts', import.meta.url), 'utf8')
assert.equal(source.split('// @fences').length, 2)
const output = { 'r6parts.test.ts': source.replace('// @fences', () => fences) }
const extra = []
for (const [file, data] of Object.entries(output)) {
  const target = '"$r/work/C/backend/tests/' + file + '"'
  extra.push('[[ ! -e ' + target + ' ]] || exit 9', 'cp "$E48_G6/' + file + '" ' + target,
    '[[ "$(sha256sum ' + target + ' | cut -d" " -f1)" = ' + sha(data) + ' ]] || exit 9')
}
const anchor = 'incled="$E48_G6/rows.json"'
const shell = fs.readFileSync(spec.runner + '/entry.sh', 'utf8')
assert.equal(shell.split(anchor).length, 2)
output['entry.sh'] = shell.replace(anchor, () => extra.join('\n') + '\n' + anchor)
for (const f of ['rows.json', 'wall-clock.ts', 'r6journeyResearch.test.ts']) {
  output[f] = fs.readFileSync(spec.runner + '/' + f)
}
const dir = spec.root + '/' + name
assert.equal(fs.realpathSync(spec.root), spec.root)
fs.mkdirSync(dir, { mode: 0o700 })
const pins = {}
for (const [file, data] of Object.entries(output)) {
  fs.writeFileSync(dir + '/' + file, data, { flag: 'wx', mode: 0o400 })
  pins[file] = sha(fs.readFileSync(dir + '/' + file))
  assert.equal(pins[file], sha(data))
}
console.log(JSON.stringify(pins))
