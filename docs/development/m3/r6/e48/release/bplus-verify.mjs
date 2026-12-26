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

const brokerReadback = `  // Exercise the registered Agent reader and explicit HTTP route on the actual next review.
  const { portfolioWorkflowFacade } = await import('../dist/services/mcp/portfolioWorkflowFacade.js')
  const { hash: digest } = await import('../dist/platform/account-context/contracts.js')
  const unchanged = async () => hash(JSON.stringify([
    await read(next.reviewId), await db.dailyReviewRun.count(), await db.operation.count(),
    await db.advice.count(), await db.adviceAction.count(), await db.gridPlan.count(),
    await db.gridOrderDraft.count(), await db.transaction.count(),
  ]))
  const beforeExplain = await unchanged()
  const { projectReviewReportForPublic } = await import('../dist/services/allocation/portfolioPublicProjection.js')
  const redacted = JSON.parse(JSON.stringify(projectReviewReportForPublic(later.report)))
  assert.equal(redacted.precisionRedacted, true)
  assert.equal(redacted.amountDisclosure, 'withheld_non_transaction_grade')
  assert.deepEqual(laterRead.report, redacted)
  assert.deepEqual(projectVolatilityDrafts(laterRead.report).blockers, ['VOL_PRECISION_WITHHELD'])
  const fromAgent = await portfolioWorkflowFacade.readWorkflow(userId, 'volatility',
    {reviewId:next.reviewId}, new Set(['tonghuashun']))
  const projected = fromAgent.result
  assert.equal(projected.reviewId, laterRead.id)
  assert.equal(projected.operationId, next.operationId)
  assert.equal(projected.status, laterRead.status)
  assert.equal(projected.bindings.reportDigest, digest(later.row.reportJson))
  assert.deepEqual(projected.drafts, projectVolatilityDrafts(later.report).drafts)
  assert.equal(projected.historyOnly, true)
  assert.equal(projected.executionAllowed, false)
  const pathForExplanation = '/' + next.reviewId + '/explanation'
  const blockedUser = await raw('POST', pathForExplanation, {userId:'another-user'})
  const blockedChannel = await raw('POST', '/alipay-one-click' + pathForExplanation, {})
  assert.equal(blockedUser.statusCode, 403)
  assert.equal(blockedChannel.statusCode, 403)
  let firstBinding
  for (let attempt=0; attempt<2; attempt++) {
    const response = await call('POST', pathForExplanation, {})
    assert.equal(response.status, 'unavailable', String(response.reason))
    assert.equal(response.reason, 'explanation_not_enabled')
    assert.equal(response.modelCalled, false)
    assert.deepEqual(Object.keys(response).sort(), [
      'binding','citations','explanation','generatedAt','merged','model','modelCalled','provider',
      'rateLimit','reason','schemaVersion','source','status',
    ].sort())
    assert.equal(response.binding?.reviewId, next.reviewId)
    assert.deepEqual(Object.keys(response.binding).sort(), [
      'bindingString','evidenceDigest','kernelSchemaVersion','kernelVersion','reviewId',
    ])
    assert.equal(response.binding.kernelSchemaVersion, later.report.reviewKernel.schemaVersion)
    assert.equal(response.binding.kernelVersion, 1)
    assert.match(response.binding.evidenceDigest, /^[0-9a-f]{64}$/)
    if (attempt === 0) firstBinding = response.binding
    else assert.deepEqual(response.binding, firstBinding)
    assert.equal(response.source, null)
    assert.deepEqual(response.citations, [])
    assert.equal(response.explanation, null)
    assert.equal(await unchanged(), beforeExplain)
  }
  assert.deepEqual((await call('GET','/'+next.reviewId)).report, laterRead.report)
  t.diagnostic('BPLUS_VOL Agent projection matched; explicit disabled twice; wrong user/channel denied; source and counts unchanged')`
const historyReadback = `  const { portfolioWorkflowFacade } = await import('../dist/services/mcp/portfolioWorkflowFacade.js')
  const scope = new Set(['alipay'])
  const fromAgent = await portfolioWorkflowFacade.readWorkflow(userId, 'position', {reviewId:created.reviewId}, scope)
  assert.deepEqual(fromAgent.result, history.result)
  const blockedExplanation = await app.inject({
    method:'POST', remoteAddress:'127.0.0.1', payload:{},
    url:'/api/v1/daily-reviews/alipay-one-click/'+created.reviewId+'/explanation',
  })
  assert.equal(blockedExplanation.statusCode, 403)
  assert.deepEqual((await get('')).json().report, detail.report)
  assert.deepEqual(await effects(), after)
  t.diagnostic('BPLUS_POSITION Agent history matched; old analysis refused by one-click route; source and counts unchanged')`

function prepareCase(id) {
  assert.equal(process.cwd(), '/work/C/backend')
  const history = id === 'case-658'
  const vol = id === 'case-359'
  const file = history ? 'r6alipayAnalysis.test.ts' : vol ? 'r6joinedVol.test.ts' : 'r6boundPosition.test.ts'
  const text = fs.readFileSync('tests/' + file, 'utf8')
  assert.equal(sha(text), history ? '453e2f0cc23d679979843404693bd6b4f1ac397427d361580013fd0fc5d2735c'
    : vol ? 'b13b8f8cd975e9a0fb29df7fea9b2c792c450be3fd90cd55967334c99e8dfb89'
    : 'e154e73090c88fa4ca95e4ea48db823dadcebe8b086c931cc393fa825f4ad8ce')
  const anchor = history ? "  assert.equal(detail.report.allocation.plan.priceAwareExecutionPolicy.portfolioDrawdownGate.multiplier, 0)"
    : vol ? "    assert.equal(quality.deterministicStatus,'completed',detail)"
    : "  assert.deepEqual(preflight.blockers,['CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED','strict_llm_unavailable'])"
  assert.equal(text.split(anchor).length, 2)
  // B+ changes exactly the obsolete model blocker. Keep the missing-plan refusal,
  // its 409 response, zero-write assertions and the original fixture intact.
  const replacement = history ? anchor + '\n' + historyReadback : vol ? [anchor,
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
  let next = observer + text.replace(anchor, replacement)
  if (vol) {
    const beforeReplay = "  phase='run:replay'"
    assert.equal(next.split(beforeReplay).length, 2)
    next = next.replace(beforeReplay, brokerReadback + '\n' + beforeReplay)
  }
  fs.writeFileSync('tests/bplus-' + file, next, { flag: 'wx', mode: 0o400 })
  console.log('BPLUS_CASE', id, sha(next))
}

function typecheck(side) {
  assert.equal(path.basename(process.cwd()), side)
  const require = createRequire(process.cwd() + '/package.json')
  const ts = require('typescript')
  const emit = (plan.probes || plan.bundle) && side === 'backend'
  const config = ts.getParsedCommandLineOfConfigFile(path.resolve('tsconfig.json'), { noEmit: !emit },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: d => { throw Error(String(d.messageText)) } })
  assert(config.options.strict && config.fileNames.length)
  // --bundle 的后端实包必须保留声明与映射（与原 source-build 的后端口径一致）。
  if (plan.bundle && side === 'backend') {
    assert(config.options.declaration && config.options.declarationMap && config.options.sourceMap,
      'backend bundle emit must keep declarations and source maps')
  }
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

  if (plan.sealedBundle) {
    // 新模式：不读工作区源码，只用封存补丁在当前 restored 根重建 17 件，再核 625 件与 scope。
    const source = plan.source
    const display = plan.display
    if (display) {
      assert(plan.bundle && !plan.probes && plan.scope !== source.scope)
      assert.equal(sha(display.patch), 'b5de4506dcef5db647721885d4bd4688038418a898dce321f4574ce157e566e7')
      if (display.binding !== undefined) {
        assert.equal(sha(display.binding), '6500de21707d6995df805593fd1da6b2f96d190db3dfad2aefa36b5f8c361231')
      }
      assert.equal(display.inputs['frontend/src/components/review/currentReview.ts'], display.binding
        ? 'ae5d04df7b1dec9ca8803cb57606dc0f911199a3e29ca4eccbfa255db51020ab'
        : 'e6daa610d6058bbbc194923c17a74ac234c27e6ff5c2fd9c0e50c0c28fece017')
      assert.deepEqual(Object.keys(display.inputs).sort(),
        ['frontend/src/components/review/currentReview.ts', 'frontend/src/pages/DailyReviews.tsx'])
    }
    // The overlay describes final bytes; the source manifest still binds every preimage.
    assert.deepEqual(Object.keys(plan.overlay).sort(), Object.keys(source.inputs).sort(), 'sealed overlay keys')
    for (const name of Object.keys(source.inputs)) {
      assert.equal(plan.overlay[name].hash, display?.inputs[name] ?? source.inputs[name], 'sealed overlay digest: ' + name)
    }
    const patchFile = '/work/bp/candidate-99.patch'
    const patchBytes = fs.readFileSync(patchFile)
    assert.equal(sha(patchBytes), source.patch, 'sealed patch digest')
    assert.equal(patchBytes.length, source.patchBytes, 'sealed patch bytes')
    const targets = Object.keys(source.inputs)
    assert.equal(targets.length, 17, 'sealed inputs must be 17')
    // 封存还原件是只读的：只给本次补丁要改的既有件放开写权限（不动内容），新件由 git 新建。
    for (const name of targets) {
      const file = 'C/' + name
      if (!names.has(file)) continue
      const stat = fs.lstatSync(file)
      assert(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1,
        'sealed target must be a single-link regular file: ' + name)
      fs.chmodSync(file, 0o600)
    }
    // 不访问 git 库：--no-index 且隔绝系统与全局配置；只认退出码，不回显补丁或源码内容。
    const git = (args, input) => spawnSync('/usr/bin/git', ['apply', '--no-index', '-p1', ...args, input ? '-' : patchFile], {
      cwd: process.cwd(),
      env: { PATH: '/usr/bin:/bin', LANG: 'C', HOME: '/nonexistent', XDG_CONFIG_HOME: '/nonexistent',
        GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
        GIT_CEILING_DIRECTORIES: path.dirname(process.cwd()) },
      timeout: 60000, maxBuffer: 64 * 1024, input, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    })
    const checked = git(['--check'])
    assert(!checked.error && !checked.signal && checked.status === 0, 'sealed patch check failed')
    const applied = git([])
    assert(!applied.error && !applied.signal && applied.status === 0, 'sealed patch apply failed')
    for (const name of targets) {
      const file = 'C/' + name
      const stat = fs.lstatSync(file)
      assert(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1,
        'sealed output must be a single-link regular file: ' + name)
      assert.equal(fs.realpathSync(file), path.resolve(file), name)
      assert.equal(sha(fs.readFileSync(file)), source.inputs[name], 'sealed output digest: ' + name)
      names.add(file)
    }
    assert.equal(names.size, source.files, 'sealed files must be ' + source.files)
    if (display) {
      checkScope(source.scope)
      for (const patch of [display.patch, display.binding].filter(Boolean)) {
        for (const args of [['--check'], []]) {
          const result = git(['--directory=C', '--whitespace=error', ...args], patch)
          assert(!result.error && !result.signal && result.status === 0, 'display patch ' + (args[0] ?? 'apply') + ' failed')
        }
      }
      for (const [name, digest] of Object.entries(display.inputs)) {
        const file = 'C/' + name
        assert.equal(fs.realpathSync(file), path.resolve(file))
        assert.equal(sha(fs.readFileSync(file)), digest, name)
      }
    }
    checkScope(plan.scope)
  } else {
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
  }
  // --bundle：只生成实包与差异，不启动业务探针；全部串行，原 chroot 与只读绑定不变。
  if (plan.bundle) {
    const { runBundle } = await import('/work/bp/bplus-bundle.mjs')
    await runBundle({ plan, self, completeRuntime })
    return
  }
  for (const side of plan.positionOnly ? ['backend'] : ['backend', 'frontend']) {
    const result = spawnSync(process.execPath, ['--max-old-space-size=2600', self, side],
      { cwd: 'C/' + side, stdio: 'inherit', timeout: 115000 })
    if (result.error) throw result.error
    assert(!result.signal && [0, 2].includes(result.status), side + ' compiler did not finish')
    if (result.status) process.exitCode = result.status
  }
  if (plan.probes && !process.exitCode) completeRuntime()
}
if (['case-359', 'case-458', 'case-658'].includes(process.argv[2]) && plan.probes) prepareCase(process.argv[2])
else if (process.argv[2]) typecheck(process.argv[2])
else await verify()
