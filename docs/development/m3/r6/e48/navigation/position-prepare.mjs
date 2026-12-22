// The C-only diagnostic uses the pinned installation and the 856 confirmation
// path. It does not invoke the N/C/R slot mover or count a switching trial.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { sha } from '../integration/plan.mjs'
import { stripTypeScriptTypes } from 'node:module'
import { stageTools } from '../release/stage-tools.mjs'

function replace(source, from, to) {
  assert.equal(source.split(from).length, 2, 'unexpected source shape: ' + from.slice(0, 36))
  return source.replace(from, () => to)
}

const local = name => fs.readFileSync(new URL(name, import.meta.url), 'utf8')
const pinned = (file, digest) => {
  assert.equal(fs.realpathSync(file), file)
  const bytes = fs.readFileSync(file)
  assert.equal(sha(bytes), digest)
  const lines = bytes.toString().split('\n')
  return (first = 1, last = lines.length) => lines.slice(first - 1, last).join('\n')
}

// Reuse both independent fixture confirmations and the 15 real HTTP checks.
// The read side is now the controller's backend, not an app in the test process.
function fixture(read) {
  return [
    read(2, 2),
    "import { prisma } from '../src/db/prisma.js'",
    read(5, 143).replaceAll('app === reader ?', 'app === null ?')
      .replaceAll('app: App,', 'app: App | null,').replace('startLocalSession(app: App)', 'startLocalSession(app: App | null)'),
    read(146, 150),
    'export async function confirmChannels() {',
    read(151, 185),
    read(232, 234),
    '  assert.equal(summary.factsConfirmed, 2)',
    '  return accounts.map(id => factsPayload(id).snapshot)',
    '}',
    'export async function verifyChannels() {',
    '  const rebuilt = null',
    read(192, 227),
    '  return statuses',
    '}',
    read(305, 323),
    read(344, 356),
    local('transition-contract.mjs'),
  ].join('\n')
}

function driver(read, chromium) {
  const isolated = [
    read(12, 162),
    read(165, 165),
    read(167, 400),
    read(441, 478),
    read(515, 577),
    read(653, 719),
  ].join('\n')
  const take = replace(isolated, 'const dir = attachSlot(version, wrote)', [
    "assert.equal(version, 'C')", "  const dir = '/work/C/backend/dist'",
  ].join('\n'))
  const bound = replace(take, 'mount(["--bind", dir, APP_DIST])', 'mount(["--rbind", dir, APP_DIST])')
  const env = replace(bound, '    ...process.env,', '    ...process.env, ...readerConfig(),')
  const boot = replace(env, '  const backupSha = await seed()', '  const backupSha = await seed()\n  await seedReader()')
  return boot + '\n' + replace(local('position-live.mjs'), 'const browserMode = false', 'const browserMode = ' + chromium)
}

function restartDriver(program) {
  let live = replace(program, 'const loaded = mountDist(version)',
    "const loaded = leg === 'C-resume' ? checkedMount() : mountDist(version)")
  live = replace(live, 'const command = await restartOnce(cookie,version)',
    "const command = leg === 'C-resume' ? await postCommand(cookie,'backend','restart',randomUUID()) : await restartOnce(cookie,version)")
  live = replace(live, 'async function browserCheck(rows) {', 'async function browserCheck(rows, restart) {')
  live = replace(live, 'for (const width of [1440, 390]) for (const expected of snapshots) {',
    'for (const expected of snapshots) {\n' +
    '      const width = 768\n' +
    '      const held = await positionTab(browser, expected, scope, width, restart)\n' +
    '      assert.equal(browser.contexts().length, 0)\n' +
    '      results.push(held)\n' +
    "      console.log('E48_POSITION_HELD ' + JSON.stringify(held))")
  live = replace(live, 'const before = revision()', 'let before = revision()')
  live = replace(live, 'if (browserMode) tabs = await browserCheck(rows)', [
    'tabs = await browserCheck(rows, async () => {',
    '        assert.equal(revision(), before)',
    '        service = await restartReader(session, service, revision)',
    '        before = revision()',
    '      })',
  ].join('\n'))
  return replace(live, 'tabs, unchanged:true, stopped:true', 'tabs, readsUnchanged:true, stopped:true') +
    '\n' + local('position-restart.mjs')
}

export function positionInputs(work, batch) {
  const restart = batch === 'browser-94' || batch === 'browser-95'
  const chromium = restart || batch === 'browser-93'
  const root = work + '/e48/plan-a-integration'
  const read = pinned(root + '/scope-88/entry.sh', '245b7890177310647bef0a45ccca467c1c43c00fa6f1445e9fef25a6fc213be4')
  const control = pinned(root + '/scope-88/e48-control-k11.mjs', 'd148ab3e084f775c71e9417b790b8cc3ae53706a2f2703bc8fe066bb0ca109e6')
  const session = pinned(root + '/focus-856/r6localSession.test.ts', '74ff67405683dc06ae289e4985dd04ecdddb25d967d0eb9e61802c9105fbe4de')
  const b = pinned(work + '/browser45.sh', 'c454f2893ffa650b50d0ba4ab0f08c0d5cec39f63dcc59b684e4a8875157cfa2')
  const files = {}
  const put = (name, body) => { files[name] = Buffer.from(body) }
  let program = driver(control, chromium)
  if (batch === 'browser-91') {
    program = replace(program, "name === 'diagrams/fams-investment-workflow.html' || ", '')
    assert.equal(sha(Buffer.from(program)), '9ad04a51fc4e1cd7861b29515fce2ea55877f1f6696a8acc32f3d1a222794ab7')
  }
  if (restart) program = restartDriver(program)
  put('position-driver.mjs', program)
  put('position-seed.mjs', fixture(session))
  const profile = chromium ? 'chromium' : 'preflight'
  let watch = replace(local('browser-watch.mjs'), 'e48-control-k11.mjs', 'position-driver.mjs')
  if (chromium) {
    watch = replace(watch, "const profile = 'preflight'", "const profile = 'chromium'")
    watch = replace(watch, 'assert.equal(summary.peakBrowserCount, 0)',
      'assert(summary.peakBrowserCount > 0 && summary.peakBrowserRssBytes > 0)')
    // 93 predates holdSession; 94 predates the strict select transition.
    const prior = batch === 'browser-94' ? {
      'session-page': 'c535af3702dae43df066ac989275de30e0f6752ca846304e699309d311ae3ba7',
      'position-tab': '19e84a825e602391067ce3d65e477b8d4767b11de6400fa0f6c136d26954ae75',
    } : batch === 'browser-93' ? {
      'session-page': 'a45520c1d211b007d8e322578bfbd0602ddf409d2caad63bb412e5b8290c86c4',
      'position-tab': 'b9336004721eb40bf174631821b6fea7d126eaaf67c085fa387cce1c1ec4718d',
    } : {}
    for (const name of ['position-checks', 'transition-contract', 'session-journey', 'session-page', 'session-wire', 'position-tab']) {
      const file = name + '.mjs'
      put(file, prior[name] ? pinned(root + '/' + batch + '/' + file, prior[name])() : local(file))
    }
    if (restart) put('expired-session.mjs', local('expired-session.mjs'))
    if (batch === 'browser-95') put('session-selection.mjs', local('session-selection.mjs'))
    const rows = 'c59e6567386945f61072dbaa8b20c1a85b815142d664af2e247d78e8a7f15966'
    const guard = replace(local('guard.mjs'), "import { k11Identity, rollbackIdentity } from '../release/identity.mjs'", '')
    put('guard.mjs', replace(guard, guard.slice(guard.indexOf('export function navigationBuild'), guard.indexOf('export const origin')),
      "export function navigationBuild(target) { assert.equal(target, 'C84'); return {ledger:'" + rows + "'} }\n"))
    const live = local('page-live.mjs')
    put('position-launch.mjs', "import assert from 'node:assert/strict'\nimport { createRequire } from 'node:module'\n" +
      live.slice(live.indexOf('import { assertPartition'), live.indexOf('async function launch()')) +
      'export ' + live.slice(live.indexOf('async function launch()'), live.indexOf('\n}', live.indexOf('async function launch()')) + 2))
  }
  put('browser-watch.mjs', watch)
  const install = []
  for (const [name, source] of Object.entries(files)) {
    execFileSync(process.execPath, ['--input-type=module', '--check'],
      {input: name === 'position-seed.mjs' ? stripTypeScriptTypes(source.toString()) : source})
    install.push('[[ "$(realpath -e "$site/' + name + '")" = "$site/' + name + '" && -f "$site/' + name + '" ]]',
      'cp --no-clobber "$site/' + name + '" "$tools/' + name + '"',
      '[[ "$(sha256sum "$tools/' + name + '" | cut -d" " -f1)" = "' + sha(source) + '" ]]')
  }
  let entry = replace(read(), 'size=256m tmpfs /tmp', 'size=176m tmpfs /tmp')
  entry = replace(entry, 'delta="$tools"', 'site="$tools"\ndelta="$(dirname "$tools")/scope-88"')
  entry = replace(entry, 'r=/tmp/root', install.join('\n') + '\nr=/tmp/root')
  entry = replace(entry, 'mount -t proc proc "$r/proc"', b(178, 186))
  const seed = '"$r/work/C/backend/tests/position-seed.ts"'
  entry = replace(entry, read(640,640), [
    '  [[ ! -e ' + seed + ' && ! -L ' + seed + ' ]] || exit 9',
    '  cp -n "$tools/position-seed.mjs" ' + seed + ' || exit 9',
    '  cmp "$tools/position-seed.mjs" ' + seed + ' || exit 9',
    '  /usr/sbin/chroot "$r" bash -eu -c "cd /work/C/backend; exec node /work/e48-tools/browser-watch.mjs ' +
      profile + ' /work/e48-tools/position-driver.mjs"',
  ].join('\n'))
  execFileSync('bash', ['-n'], {input: entry})
  put('entry.sh', entry)
  return files
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [work, space, batch, mode] = process.argv.slice(2)
  assert.match(batch, /^browser-(91|92|93|94|95)$/)
  if (batch !== 'browser-95') assert.equal(mode, '--verify')
  await stageTools(work, space, batch, mode, w => positionInputs(w, batch), 'position-driver.mjs')
}
