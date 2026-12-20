import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { plan } from '../../regression/matrix.mjs'

const [, , work, space, name] = process.argv
const spec = plan(work, space)
const sha = data => createHash('sha256').update(data).digest('hex')
assert.match(name, /^review-\d{2}$/)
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
const additions = fs.readFileSync(new URL('checks.ts', import.meta.url), 'utf8')
const anchor = 'incled="$E48_G6/rows.json"'
const run = spec.root + '/history-01'
const shell = fs.readFileSync(run + '/entry.sh', 'utf8')
assert.equal(sha(shell), '2fd755d7b5aeae5650e1d775e7d2db2357cf705cbdd677f34306168ddf636958')
assert.equal(shell.split(anchor).length, 2)
const replace = (text, from, to) => {
  assert.equal(text.split(from).length, 2, from)
  return text.replace(from, () => to)
}
let body = replace(source, '// @fences', fences + '\n' + additions)
body = replace(body, "    for (const tree of ['N', 'C']) {", "    for (const tree of ['C']) {")
body = replace(body, '        prisma.$use', `        let commit: (() => void) | undefined
        app.route({ method: ['GET', 'POST'], url: '/test-sentinel',
          handler: async (_r, reply) => reply.code(204).send() })
        prisma.$use`)
body = replace(body, '            trace.push(', `            if (commit && p.model === 'Operation' && p.action === 'findFirst') {
              const op = commit
              commit = undefined
              op()
            }
            trace.push(`)
body = replace(body, 'x[0]), names)', 'x[0]), n === -10 ? names : names.slice(1))')
body = replace(body, "tree === 'C' ? trace[0][1] : 0", 'trace.length === 2 ? trace[0][1] : 0')
const snapshot = `        verifyWriter()
        assert.equal(version(), initial)
        assert.deepEqual([identity(), effects()], snapshot)`
body = replace(body, snapshot, '        verifyWriter()')
body = replace(body, '          runtime.beginWriterDrain()', snapshot + `
          await checkInvalidation(app, trace, version, op => { commit = op })
          assert(!commit)
          runtime.beginWriterDrain()`)
body = replace(body, 'PARTS_G6 ', 'PARTS_HISTORY ')
body = replace(body, 'tree, names, kept:', 'tree, first: names, hot: names.slice(1), kept:')
const target = '"$r/work/C/backend/tests/r6parts.test.ts"'
const check = ['[[ ! -e ' + target + ' ]] || exit 9',
  'cp "$E48_G6/r6parts.test.ts" ' + target,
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
for (const [file, data] of Object.entries({ 'r6parts.test.ts': body,
  'entry.sh': shell.replace(anchor, () => check) })) {
  fs.writeFileSync(dir + '/' + file, data, { flag: 'wx', mode: 0o400 })
  pins[file] = sha(fs.readFileSync(dir + '/' + file))
  assert.equal(pins[file], sha(data))
}
console.log(JSON.stringify(pins))
