// Build a new isolated test entry; no changes to prior stages or product code.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, pin, sha, plan } from '../integration/plan.mjs'

const [d, h, stage, output] = process.argv.slice(2)
assert.equal(process.argv.length, 6, 'expected: D-install-root H5-increment G6-stage new-output')
for (const dir of [d, h, stage, path.dirname(output)]) assert.equal(fs.realpathSync(dir), dir)
const here = fileURLToPath(new URL('.', import.meta.url))
const contract = JSON.parse(read(path.join(here, '../integration/contract.json'),
  'f0c894ce0722918fe38534311ce19cfeaa97620fd5e30af7f00404e79f803e77'))
const host = JSON.parse(read(h + '/payload/root/C/backend/tests/retire19/rows.json',
  'b98537efc7e36c0a9dfc985162091bbc392ba25923a4a1871acbfc7d1928911e'))
const trees = Object.fromEntries(['N', 'C', 'R'].map(k =>
  [k, new Map(host.filter(x => x[k]).map(x => [x.path, x[k]]))]))
const tests = d + '/C/backend/tests'
const projection = JSON.parse(read(path.join(here, '../ui6-projection.json'),
  'b8617e665afab254a237acf944a282c4fa79040838025a1f0e64a93769ef9d11'))
for (const file of trees.C.keys()) if (file.startsWith('frontend/dist/')) trees.C.delete(file)
for (const [file, record] of Object.entries(projection.frontend.hashesAndBytes)) {
  const rel = 'frontend/dist/' + file
  assert.deepEqual(pin(read(stage + '/' + rel)), record)
  trees.C.set(rel, record)
}
const projectionPlan = await plan(tests + '/retire19/frontend', trees)
assert.deepEqual(projectionPlan.summary, contract.after)
const ledger = Buffer.from(JSON.stringify(projectionPlan.rows))
const original = '627003310da4bdbe549de692da0abfe1771e881ae8e1f50ab1bdf7ef21e1608d'
function once(body, needle, value) {
  const parts = body.split(needle)
  assert.equal(parts.length, 2, needle)
  return parts.join(value)
}
const clock = read(path.join(here, 'wall-clock.ts'),
  '4b604e818ed8dce6c1b1c3510e16393b189bea10f4419f262b58b90123c54bfe')
const journey = "import { waitForWall } from './wall-clock.js'\n" +
  once(read(tests + '/r6journeyResearch.test.ts', original).toString(),
    '      await sleep(Math.max(0, until(channel) - Date.now() + 25))',
    "      const clock = await waitForWall(until(channel) + 25, sleep)\n" +
    "      r.log({ phase: 'clock', channel, ...clock })")
let entry = read(h + '/entry.sh', 'aec4fbda7b0fb8302c9d7851d7dfa2f7af9aded6f80ef59a28eadd608b4bf17c').toString()
function change(needle, replacement) { entry = once(entry, needle, replacement) }
const preserve = 'E48_G5="$E48_G5"'
change(preserve, preserve + ' E48_G6="${E48_G6:?}" E48_STAGE="${E48_STAGE:?}"')
const verify = (target, digest) =>
  '[[ -f "' + target + '" && ! -L "' + target + '" && "$(sha256sum "' + target +
  '" | cut -d" " -f1)" = ' + digest + ' ]] || { echo "REFUSE: input mismatch: ' + target + '" >&2; exit 9; }'
const testRoot = '$r/work/C/backend/tests/'
const name = 'r6journeyResearch.test.ts'
const helper = 'wall-clock.ts'
change('incled="$E48_G5/payload/root/C/backend/tests/retire19/rows.json"', [
  verify(testRoot + name, original),
  '[[ ! -e "' + testRoot + helper + '" && ! -L "' + testRoot + helper + '" ]] || exit 9',
  'cp "$E48_G6/' + helper + '" "$E48_G6/' + name + '" "' + testRoot + '"',
  verify(testRoot + name, sha(journey)), verify(testRoot + helper, sha(clock)),
  'incled="$E48_G6/rows.json"'
].join('\n'))
change('b98537efc7e36c0a9dfc985162091bbc392ba25923a4a1871acbfc7d1928911e', sha(ledger))
change('= 1113998 ]]', '= ' + ledger.length + ' ]]')
change('E48_HOST_LEDGER_INSTALLED', 'E48_G6_LEDGER_INSTALLED')
const old = '$base/ui6/Nbaseline/dist'
const ui = '$E48_STAGE/frontend/dist'
const overlay = [
  verify('$d47e/d47e-layer.mjs', '1807a12c75ec12f1fee768f6976cdee001e693235abc9d986b346071cf5fb92c'),
  'mount_ro "' + old + '" inputs/old', 'mount_ro "' + ui + '" inputs/new',
  'mount_ro "' + old + '" N/frontend/dist', 'mount_ro "' + old + '" R/frontend/dist',
  'mount_ro "' + ui + '" C/frontend/dist',
  'node "$d47e/d47e-layer.mjs" "$r/work/N/frontend/dist" ' + contract.layers.frontendN,
  'node "$d47e/d47e-layer.mjs" "$r/work/C/frontend/dist" ' + contract.layers.frontendC,
  'node "$d47e/d47e-layer.mjs" "$r/work/R/frontend/dist" ' + contract.layers.frontendN,
  'cp -r ../frontend/src "$e/ui-src"',
  '[[ ! -L "$e/ui-src/lib" ]] || exit 9',
  'mkdir -p "$e/ui-src/lib"'
]
for (const [rel, [before, after]] of Object.entries(contract.source)) {
  if (!rel.startsWith('frontend/src/')) continue
  const dst = '$e/ui-src/' + rel.slice('frontend/src/'.length)
  read(stage + '/' + rel, after)
  if (before) read(d + '/C/' + rel, before)
  else assert(!fs.existsSync(d + '/C/' + rel))
  overlay.push(before ? verify(dst, before) : '[[ ! -e "' + dst + '" && ! -L "' + dst + '" ]] || exit 9')
  overlay.push('cp "$E48_STAGE/' + rel + '" "' + dst + '"', verify(dst, after))
}
overlay.push('mount_ro "$e/ui-src" C/frontend/src')
const from = entry.indexOf('if [[ -d "$base/ui6/Nbaseline/dist" ]]')
const end = entry.indexOf('\nfi\n', entry.indexOf('if [[ -d "$base/ui6/Cguard/dist" ]]'))
assert(from > 0 && end > from)
change(entry.slice(from, end + 4), overlay.join('\n') + '\n')
change('for item in frontend/src frontend/package.json skills;', 'for item in frontend/package.json skills;')
fs.mkdirSync(output, { mode: 0o700 })
const receipt = {}
for (const [file, bytes] of Object.entries({ 'entry.sh': entry, [name]: journey, [helper]: clock, 'rows.json': ledger })) {
  const dest = output + '/' + file
  fs.writeFileSync(dest, bytes, { flag: 'wx', mode: 0o400 })
  receipt[file] = pin(read(dest, sha(bytes)))
}
console.log(JSON.stringify(receipt))
