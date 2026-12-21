// Bind the existing Vite HTTP checks to K11. Only the isolated test driver
// changes; no application, switch controller or original test is patched.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { stageController, traceInputs } from '../controller/stop-trace.mjs'
import { read, sha } from '../integration/plan.mjs'
import { k11Identity } from '../release/identity.mjs'
import { amended, oldSet, original, script, patchGroupStop, verifySet } from '../controller/group-stop.mjs'

const driver = 'e48-control-k11.mjs'
const origin = '/work/C/backend/tests/retire19/frontend/'
const pins = {
  'runtime.mjs': '1ecd257261e2c1428cf30b2a307eba6fe4fe2772819d526f3ad73d4398951023',
  'served.mjs': 'ae9f9f9b2f762342c0cd6ce79dbe53ce638f80353a2e4dc3a74df11102773093',
  'proxy.mjs': 'b6c5939797f6efefdb54ee6de69c27e761c4f9e1dff0a74b716a1e4269398014',
  'outage.mjs': '0e4362f4ac0beb6bde9096c28c09e481e432cec4dd3f9ef46e28ac94469f04d0',
  'steps.mjs': '186a75a8e5b1f3f34fe2c228ed7336ad649c5e0a7e2ca107ad9c3b2f33e64086',
  'inputs.sha256': 'a4a03e6e77280711e94108724cbc49f665755aa8ec2261f1fe0dccf4e78cc4c0'
}

function change(source, anchor, replacement) {
  const parts = source.split(anchor)
  assert.equal(parts.length, 2, 'unexpected source: ' + anchor)
  return parts.join(replacement)
}

function withPreview(source) {
  const before = (anchor, line) => { source = change(source, anchor, line + '\n' + anchor) }
  before('async function diagnose()', "import { previewSession } from './proxy-scope.mjs'\n")
  before('  let backendUp = false', '  const web = previewSession(V4_ROWS_DIGEST, portRows)')
  before("    const nStop = await stopVersion(cookie, 'N-before-C')", "    await web.online('N')")
  before("    const cStop = await stopVersion(cookie, 'C-before-R')", "    await web.online('C', projectionExpectation)")
  before("    const rStop = await stopVersion(cookie, 'R-before-C')", "    await web.online('R', projectionExpectation)")
  before('    receipt.timings = { startC:', "    await web.online('C', projectionExpectation)")
  for (const start of ["cStart = await startVersion(cookie, 'C')", "rStart = await startVersion(cookie, 'R')", "cStart2 = await startVersion(cookie, 'C')"])
    before('    const ' + start, '    await web.offline()')
  const end = '        receipt.finalStop = finalStop'
  source = change(source, end, end + '\n        await web.offline()')
  before('    try {\n      const controller = await stopController()', [
    '    try { await web.close() } catch (error) {',
    "      receipt.findings.push({ id: 'web-closure', detail: String(error?.message ?? error).slice(0, 400) })",
    '    }'
  ].join('\n'))
  return source
}

function withManifest(source) {
  const replace = (anchor, to) => { source = change(source, anchor, to) }
  for (const file of ['served.mjs', 'proxy.mjs', 'b-monitor.mjs']) replace("'./" + file + "'", "'" + origin + file + "'")
  replace('new URL(name,import.meta.url)', "new URL(name,'file://" + origin + "runtime.mjs')")
  replace('2f17d527c92f0b7299e856349af491d127bb2f6eabbb885c8534c2ca72999401', k11Identity().ledger)
  replace("const plan=JSON.parse(read('../plans.json'))[1]", [
    "const { steps } = await import('" + origin + "steps.mjs')",
    '  const list = JSON.parse(manifest)',
    "  const plan = { reuse: steps(list, 'N', 'C').retain, retain: steps(list, 'C', 'R').retain }"
  ].join('\n'))
  replace('bc00cf47145d33f9857e3a7eec42817aef3bd038b1c4aa86d748e04c165dcab8',
    'acdfbacbcc943ad855ab776b16434de6b34d3b67f21479b1bd7957df66a09162')
  replace("['C','R'].includes(version)", "['N','C','R'].includes(version)")
  replace("const extra=version==='C'?", "const extra=version==='N'?[]:version==='C'?")
  replace("version==='C'?101:97", "version==='N'?54:version==='C'?101:97")
  replace('return {inspect,stop}', 'return {inspect,stop,pid:child.pid}')
  return source
}

export function proxyInputs(work) {
  const inputs = traceInputs(work)
  assert.equal(sha(inputs[driver]), '1a3c746c9aef0ec463af661c564978416746f0b2d9be935329cd5cc16ce805d8')
  const tests = work + '/d47/final/C/backend/tests/'
  const dir = tests + 'retire19/frontend/'
  read(tests + 'r6switchEvidence.ts', '932f5bc8ea835d575b3a113683656eb24f7bd794b63f6639ac23a67fe368261a')
  const helpers = Object.fromEntries(Object.entries(pins).map(([name, hash]) => [name, read(dir + name, hash)]))
  const lines = helpers['inputs.sha256'].toString().trimEnd().split('\n')
  assert.equal(lines.length, 8)
  for (const line of lines) {
    const [hash, name] = line.split('  ')
    read(dir + 'inputs/' + name, hash)
  }
  const additions = {
    [driver]: Buffer.from(withPreview(inputs[driver].toString())),
    'runtime-k11.mjs': Buffer.from(withManifest(helpers['runtime.mjs'].toString()))
  }
  for (const name of ['proxy-scope.mjs', 'proxy-assets.mjs'])
    additions[name] = read(fileURLToPath(new URL(name, import.meta.url)))
  for (const input of Object.values(additions))
    execFileSync(process.execPath, ['--input-type=module', '--check'], { input })
  return { ...inputs, ...additions }
}

export function isolatedInputs(work) {
  const inputs = proxyInputs(work)
  assert.equal(sha(inputs[driver]), '55e00ca0a50b44e3fde0585c7ea0404c54103d550620fa07d46afd9ac73120e6')
  const dir = work + '/d47/verification/assembled/C/scripts/'
  const names = readdirSync(dir).filter(name => name.endsWith('.mjs'))
  verifySet(Object.fromEntries(names.map(name => [name, sha(read(dir + name))])), original)
  const safety = patchGroupStop(read(dir + script, original))
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: safety })
  let source = inputs[driver].toString()
  // The nine original scripts must first pass the unmodified layout check.
  // Replace only the verified copy inside the new chroot, before any import.
  source = change(source, 'const scriptDigests = buildLayout()', [
    'const scriptDigests = buildLayout()',
    'const safetyName = ' + JSON.stringify(script),
    'const safetyPath = APP_SCRIPTS + "/" + safetyName',
    'assert.equal(Object.keys(scriptDigests).length, 9)',
    'assert.equal(createHash("sha256").update(JSON.stringify(Object.entries(scriptDigests).sort())).digest("hex"), ' + JSON.stringify(oldSet) + ')',
    'assert.equal(scriptDigests[safetyName], ' + JSON.stringify(original) + ')',
    'assert.equal(fs.realpathSync(safetyPath), safetyPath)',
    'assert.equal(fs.lstatSync(safetyPath).nlink, 1)',
    'const stagedSafety = safetyPath + ".next"',
    'fs.copyFileSync("/work/e48-tools/maintenance-safety.mjs", stagedSafety, fs.constants.COPYFILE_EXCL)',
    'assert.equal(createDigest(stagedSafety), ' + JSON.stringify(amended) + ')',
    'fs.renameSync(stagedSafety, safetyPath)',
    'scriptDigests[safetyName] = createDigest(safetyPath)',
    'assert.equal(scriptDigests[safetyName], ' + JSON.stringify(amended) + ')',
  ].join('\n'))
  source = change(source, 'receipt.boot = { backupSha:', 'receipt.boot = { maintenance: scriptDigests, backupSha:')
  source = change(source, 'e48-k11-control-ncrc', 'e48-k11l-control-ncrc')
  source = change(source, 'E48_K11_CONTROL ', 'E48_K11L_CONTROL ')
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: source })
  return { ...inputs, [driver]: Buffer.from(source), 'maintenance-safety.mjs': safety }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, space, batch, mode] = process.argv
  assert.match(batch, /^webproxy-\d{2}$/)
  if (batch === 'webproxy-16') assert.equal(mode, '--verify', 'preserve failed baseline')
  await stageController(work, space, batch, mode, batch === 'webproxy-16' ? proxyInputs : isolatedInputs)
}
