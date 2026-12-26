// Runs only inside the detached driver's offline tmpfs, never in a checkout.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)
assert.equal(self, '/work/bp/bplus-verify.mjs')
assert.equal(fs.statfsSync('.').type, 0x01021994)
assert.deepEqual(Object.keys(os.networkInterfaces()), [])
if (process.cwd() !== '/work/C/backend') assert.match(process.cwd(), /^\/tmp\/k11-kit-[\w]{6}\/restored(?:\/C\/(?:backend|frontend))?$/)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const plan = JSON.parse(fs.readFileSync('/work/bp/phase-read-manifest.json'))

function prepareCase(id) {
  assert.equal(process.cwd(), '/work/C/backend')
  const vol = id === 'case-359'
  const file = vol ? 'r6joinedVol.test.ts' : 'r6boundPosition.test.ts'
  const text = fs.readFileSync('tests/' + file, 'utf8')
  assert.equal(sha(text), vol ? 'b13b8f8cd975e9a0fb29df7fea9b2c792c450be3fd90cd55967334c99e8dfb89'
    : 'e154e73090c88fa4ca95e4ea48db823dadcebe8b086c931cc393fa825f4ad8ce')
  const anchor = vol ? "    assert.equal(quality.deterministicStatus,'completed',detail)"
    : "  assert.deepEqual(preflight.blockers,['CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED','strict_llm_unavailable'])"
  assert.equal(text.split(anchor).length, 2)
  // B+ changes exactly the obsolete model blocker. Keep the missing-plan refusal,
  // its 409 response, zero-write assertions and the original fixture intact.
  const replacement = vol ? [anchor,
    "    assert.equal(report.reviewKernel?.modelInRuntime, false)",
    "    assert.equal(report.explanation?.status, 'not_requested')",
    "    assert.equal(report.explanation?.attempted, false)",
    "    assert.equal(report.explanation?.attemptCount, 0)",
    "    assert.equal(report.llmGate?.passed, false)",
    "    assert.equal(report.llmGate?.required, false)",
    "    assert.equal(report.llmSynthesis, null)",
  ].join('\n') : "  assert.deepEqual(preflight.blockers,['CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED'])"
  // Count requests without recording endpoints, headers, request data or responses.
  const observer = [
    "import { after as afterBusiness } from 'node:test'",
    "import { channel as monitor } from 'node:diagnostics_channel'",
    "let clients = 0",
    "const count = () => { clients++ }",
    "const channels = ['http.client.request.start','undici:request:create'].map(n => monitor(n))",
    "channels.forEach(c => c.subscribe(count))",
    "afterBusiness(() => {",
    "  channels.forEach(c => c.unsubscribe(count))",
    "  console.log('BPLUS_HTTP_REQUESTS', clients)",
    "  assert.equal(clients, 0)",
    "})",
    "",
  ].join('\n')
  const next = observer + text.replace(anchor, replacement)
  fs.writeFileSync('tests/bplus-' + file, next, { flag: 'wx', mode: 0o400 })
  console.log('BPLUS_CASE', id, sha(next))
}

function typecheck(side) {
  assert.equal(path.basename(process.cwd()), side)
  const require = createRequire(process.cwd() + '/package.json')
  const ts = require('typescript')
  const emit = plan.probes && side === 'backend'
  const config = ts.getParsedCommandLineOfConfigFile(path.resolve('tsconfig.json'), { noEmit: !emit },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: d => { throw Error(String(d.messageText)) } })
  assert(config.options.strict && config.fileNames.length)
  const program = ts.createProgram({ rootNames: config.fileNames, options: config.options,
    projectReferences: config.projectReferences })
  const covered = Object.keys(plan.overlay).filter(name => name.startsWith(side + '/'))
  for (const name of covered) assert(program.getSourceFile(path.resolve('..', name)), name)
  const diagnostics = [...config.errors, ...ts.getPreEmitDiagnostics(program)]
  if (emit && diagnostics.length === 0) {
    assert.equal(config.options.outDir, path.resolve('dist'))
    const result = program.emit()
    assert(!result.emitSkipped)
    diagnostics.push(...result.diagnostics)
  }
  console.log(JSON.stringify({ side, compiler: ts.version, roots: config.fileNames.length,
    checkedChanges: covered.length, diagnostics: diagnostics.length }))
  for (const d of diagnostics.slice(0, 20)) {
    const at = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : null
    console.log(d.file ? path.relative('.', d.file.fileName) : 'config', at ? at.line + 1 : '',
      'TS' + d.code, ts.flattenDiagnosticMessageText(d.messageText, ' ').slice(0, 180))
  }
  if (diagnostics.length) process.exitCode = 2
}

// tsc alone omits the frozen read kernel and retained runtime in source-build.mjs.
// Only restore pinned, non-emitted files; never substitute old JS for a changed source.
function completeRuntime() {
  const rows = fs.readFileSync('build/rows.json')
  assert.equal(sha(rows), '2be785a91a17503cfef928bff392d3f173c81e5f13af46ca3bac7e22560bc9b6')
  const additions = new Map([
    ['phase-read-manifest.json', 'build/phase-read-manifest.json'],
    ['services/investment-workflow/currentAdviceReadKernel.js', 'build/retained-kernel.js'],
  ])
  const retained = new Map()
  for (const group of ['legacy', 'research']) {
    for (const line of fs.readFileSync('build/' + group + '.sha256', 'utf8').trimEnd().split('\n')) {
      const [, digest, name] = line.match(/^([a-f0-9]{64})  dist\/(.+)$/)
      if (retained.has(name)) assert.equal(retained.get(name), digest)
      retained.set(name, digest)
    }
  }
  let copied = 0
  for (const row of JSON.parse(rows)) {
    if (!row.C || !row.path.startsWith('backend/dist/')) continue
    const name = row.path.slice('backend/dist/'.length)
    const file = 'C/' + row.path
    if (fs.existsSync(file)) {
      assert(!additions.has(name), name)
      continue
    }
    const extra = additions.get(name)
    if (!extra) {
      assert.equal(retained.get(name), row.C.sha256, name)
      assert.equal(row.N?.sha256, row.C.sha256, name)
      copied++
    }
    const data = fs.readFileSync(extra ?? '/work/inputs/N/' + name)
    assert.equal(sha(data), row.C.sha256, name)
    assert.equal(data.length, row.C.bytes)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, data, { flag: 'wx', mode: 0o400 })
    additions.delete(name)
  }
  assert.equal(copied, 340)
  assert.equal(additions.size, 0)
  console.log('BPLUS_PINNED_RUNTIME', copied, 'plus kernel and phase manifest')
}

async function verify() {
  assert.equal(path.basename(process.cwd()), 'restored')
  const inventory = fs.readFileSync('inventory.json')
  assert.equal(sha(inventory), '6fac3f4b537822673c5e462a781f2ac11c89354c494b04646a9a1a3261afc74b')
  const names = new Set(Object.keys(JSON.parse(inventory).pins).filter(name => name.startsWith('C/')))
  assert.equal(names.size, 621)
  function checkScope(expected) {
    const rows = [...names].sort().map(name => sha(fs.readFileSync(name)) + '  ' + name.slice(2) + '\n')
    assert.equal(sha(rows.join('')), expected)
    console.log(JSON.stringify({ entries: names.size, scope: expected }))
  }
  function patch(name, fn) {
    assert(names.has(name) && fs.realpathSync(name) === path.resolve(name))
    const after = fn(fs.readFileSync(name, 'utf8'))
    fs.chmodSync(name, 0o600)
    fs.writeFileSync(name, after)
  }
  for (const file of ['assignment-build', 'analysis-conflict']) {
    const m = await import('/work/' + file + '.mjs')
    patch(m.TARGET, m.patchSource)
  }
  const transition = await import('/work/transition-readback.mjs')
  for (const key of Object.keys(transition.inputs))
    patch('C/backend/src/services/review/' + key + '.ts', transition.patchSource)
  const prefix = 'C/backend/src/platform/account-context/'
  patch(prefix + 'ppStageEvidence.ts', (await import('/work/stage-no-action.mjs')).patchSource)
  patch(prefix + 'planCoordination.ts', (await import('/work/core-scope.mjs')).patchSource)
  checkScope(plan.baseline)

  for (const [name, { bytes, hash }] of Object.entries(plan.overlay)) {
    const file = 'C/' + name
    const content = fs.readFileSync('/work/bp/' + hash)
    assert.equal(sha(content), hash)
    assert.equal(content.length, bytes)
    if (names.has(file)) patch(file, () => content)
    else {
      assert.equal(fs.realpathSync(path.dirname(file)), path.resolve(path.dirname(file)))
      fs.writeFileSync(file, content, { flag: 'wx' })
      names.add(file)
    }
  }
  checkScope(plan.scope)
  for (const side of plan.positionOnly ? ['backend'] : ['backend', 'frontend']) {
    const result = spawnSync(process.execPath, ['--max-old-space-size=2600', self, side],
      { cwd: 'C/' + side, stdio: 'inherit', timeout: 115000 })
    if (result.error) throw result.error
    assert(!result.signal && [0, 2].includes(result.status), side + ' compiler did not finish')
    if (result.status) process.exitCode = result.status
  }
  if (plan.probes && !process.exitCode) completeRuntime()
}
if (['case-359', 'case-458'].includes(process.argv[2]) && plan.probes) prepareCase(process.argv[2])
else if (process.argv[2]) typecheck(process.argv[2])
else await verify()
