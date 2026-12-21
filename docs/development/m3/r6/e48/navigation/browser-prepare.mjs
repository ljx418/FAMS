// Isolated harness only. Bind the accepted B geometry and its original guard
// to the K11L pilot. No change to the installed app, browser arguments or DB.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { stageTools } from '../release/stage-tools.mjs'
import { k11Identity } from '../release/identity.mjs'
import { isolatedInputs } from './proxy-prepare.mjs'

function replace(text, anchor, replacement) {
  const parts = text.split(anchor)
  assert.equal(parts.length, 2, 'drift: ' + anchor)
  return parts.join(replacement)
}

const local = (file, pin) => read(fileURLToPath(new URL(file, import.meta.url)), pin)
const driver = 'e48-control-k11.mjs'
export function browserInputs(work, batch = 'browser-30') {
  const files = isolatedInputs(work)
  assert.equal(sha(files[driver]), '019e0b5f3a7249192318f43523c4653812006ac67a147b1f874fab0c98b0a310')
  assert.equal(sha(files['proxy-scope.mjs']), 'a2b19db860ffd4eedf2ff8bd5acebcc825353dd77a4e7c779ff108357547a75b')
  const path = work + '/d47/final/C/backend/tests/retire19/frontend/'
  read(path + 'b-monitor.mjs', '028ee37a326ebe566878525ba171b78e7a56d78740343684d02310a01d320d7e')
  read(path + 'b-partition.mjs', 'ffa467bf6a3a5b9cb72e1d045cb075646bc667fe078fe90457f30a20d08daa67')
  read(path + 'browser.mjs', 'c760e561227cd30a3d201ddcca135b6f98b0a11328b4dfe9d20e25c5c33b7f92')
  const base = read(work + '/e48/plan-a-integration/k11-run-01/entry.sh',
    '85ae83956e9c7ca223ef5619c805b84677d53479093b0c64e87e0f108c704047')
  const b = read(work + '/browser45.sh', 'c454f2893ffa650b50d0ba4ab0f08c0d5cec39f63dcc59b684e4a8875157cfa2')
  const entry = replace(base.toString(), 'size=256m tmpfs /tmp', 'size=176m tmpfs /tmp')
  files['entry.sh'] = Buffer.from(replace(entry, 'mount -t proc proc "$r/proc"',
    b.toString().split('\n').slice(177, 186).join('\n')))
  execFileSync('bash', ['-n'], {input:files['entry.sh']})
  // Preserve the exact prior GET-only guard in the original K11L browser batches.
  let guard = replace(local('guard.mjs').toString(), 'export function valid(', 'function valid(')
  guard = replace(guard, 'import { k11Identity, rollbackIdentity }', 'import { k11Identity }')
  guard = replace(guard, "  if (target === 'K11LR') return {folder:null, ledger:rollbackIdentity().contract.rows.sha256}\n", '')
  assert.equal(sha(guard), '8451a567f2bb2ecb3b106ae3d8236d70516953afa39722f4671bb0105346dfe7')
  files['guard.mjs'] = Buffer.from(replace(guard.toString(), "import { k11Identity } from '../release/identity.mjs'",
    'const k11Identity = () => (' + JSON.stringify({ledger:k11Identity().ledger}) + ')'))
  let scope = files['proxy-scope.mjs'].toString()
  const inject = (key, text) => { scope = replace(scope, key, text + '\n' + key) }
  inject('export function previewSession', "import { pageProbe } from './page-probe.mjs'\n")
  inject('  let server, index, last', '  const ui = pageProbe(ledger)')
  scope = replace(scope, 'assert.equal(process.env.R6_BROWSER, undefined)',
    "assert.equal(process.env.R6_BROWSER, '1')\n    assert.equal(process.env.R6_B_PARTITION, '1')")
  inject('      assert.equal(revision(), before, \'proxy read changed the synthetic database\')',
    '      await ui.online({seq,role,rows})')
  inject("    last = 'offline'", '    await ui.offline(index)')
  scope = replace(scope, '    await server.stop()', '    try { await ui.close() } finally { await server.stop() }')
  files['proxy-scope.mjs'] = Buffer.from(scope)
  if (!['browser-28', 'browser-29'].includes(batch)) {
    const assets = files['proxy-assets.mjs']
    assert.equal(sha(assets), '506c8d3a569d64152ee66ad99c303c2d8def668182154ebce518c69bc34d2509')
    files['proxy-assets.mjs'] = Buffer.from(replace(assets.toString(),
      'assert.equal(process.env.R6_BROWSER, undefined)',
      "assert.equal(process.env.R6_BROWSER, '1')\n  assert.equal(process.env.R6_B_PARTITION, '1')"))
  }
  files['browser-watch.mjs'] = local('browser-watch.mjs')
  if (batch === 'browser-28') {
    const source = replace(files['browser-watch.mjs'].toString(),
      "const entry = '/work/e48-tools/e48-control-k11.mjs'\nassert.deepEqual(process.argv.slice(2), [profile, entry])",
      'assert.deepEqual(process.argv.slice(2), [profile])')
    files['browser-watch.mjs'] = Buffer.from(replace(source, "'tsx', entry,", "'tsx', '/work/e48-tools/e48-control-k11.mjs',"))
  }
  files['page-probe.mjs'] = Buffer.from(replace(local('page-probe.mjs').toString(),
    'export function probe(', 'function probe(')
    .replace('assert([origin,api].includes(new URL(url).origin))','assert.equal(new URL(url).origin, api)'))
  assert.equal(sha(files['page-probe.mjs']), 'e538a93d7e8c84e03b5713b192807d80087bf99646f0547fa27c3307331c1526')
  for (const name of ['guard', 'proxy-scope', 'proxy-assets', 'browser-watch', 'page-probe'])
    execFileSync(process.execPath, ['--input-type=module', '--check'], { input: files[name + '.mjs'] })
  return files
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, space, batch, mode] = process.argv
  assert.match(batch, /^browser-(28|29|30)$/)
  if (batch !== 'browser-30') assert.equal(mode,'--verify')
  console.log(JSON.stringify({ profile:'B', browser:false }))
  await stageTools(work, space, batch, mode, w => browserInputs(w, batch), driver)
}
