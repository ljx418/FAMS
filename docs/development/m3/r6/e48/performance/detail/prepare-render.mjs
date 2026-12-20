import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { plan } from '../../regression/matrix.mjs'

import { detail } from './detail.mjs'
const [, , work, space, name] = process.argv
const spec = plan(work, space)
const sha = data => createHash('sha256').update(data).digest('hex')
assert.match(name, /^detail-\d{2}$/)
const run = spec.root + '/history-01'
const { source, after, sha256 } = detail(run)
assert.equal(sha256,'13aa16f69b5fc3a6fa0d7d222acf95b4fb7c41006a2ac971d111a4fbc054049c')
const parser = source.slice(source.indexOf('const parseJson ='), source.indexOf('function assertReviewOpen()'))
const render = (text, name) => {
  const from = text.indexOf('    const report = parseJson<Record<string, any>>(review.reportJson, {})', text.indexOf('  async getReview('))
  const to = text.indexOf('\n  async getLatest(', from)
  assert(from > 0 && to > from && to - from < 2000)
  return 'function ' + name + '(review: any) {\n' + text.slice(from, to)
}
const tests = fs.readFileSync(new URL('render.ts', import.meta.url), 'utf8')
assert.equal(tests.split('// @projection').length,2)
const body = tests.replace('// @projection', () => parser + render(source,'before') + render(after,'after'))
const anchor = 'incled="$E48_G6/rows.json"'
const shell = fs.readFileSync(run + '/entry.sh', 'utf8')
assert.equal(sha(shell), '2fd755d7b5aeae5650e1d775e7d2db2357cf705cbdd677f34306168ddf636958')
assert.equal(shell.split(anchor).length, 2)
const target = '"$r/work/C/backend/tests/r6detail.test.ts"'
const check = ['[[ ! -e ' + target + ' ]] || exit 9',
  'cp "$E48_G6/r6detail.test.ts" ' + target,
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
for (const [file, data] of Object.entries({ 'r6detail.test.ts': body,
  'entry.sh': shell.replace(anchor, () => check) })) {
  fs.writeFileSync(dir + '/' + file, data, { flag: 'wx', mode: 0o400 })
  pins[file] = sha(fs.readFileSync(dir + '/' + file))
  assert.equal(pins[file], sha(data))
}
console.log(JSON.stringify(pins))
