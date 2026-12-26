// 111 三端封存读回（定向）：把原 CLI 函数、原 Web 读器与真实 MCP stdio 读回注入到 prepareCase 生成的临时用例，
// 逐字段比对 Agent 读回。只做本次读器证明：不改产品、合同与保护，不重写读器模拟成功，不 stub MCP。
// 纯函数部分不碰文件系统，可在本包离线自测里直接调用；文件读写只在 chroot 内的 CLI 分支发生。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)
const here = path.dirname(self)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

// 封存身份：payload 包与两件读器原件的固定摘要；任一不符即失败，不得静默忽略。
export const PAYLOAD_TAR = '$bundle/payload/C.tar.xz'
export const PAYLOAD_TAR_SHA = 'abb45c98c1eb21f98f0fc28c2a6bfa0e0374b94de9af67a5db113d1b46848457'
export const CLI_MEMBER = 'C/backend/scripts/workflow-client.ts'
export const CLI_SCRIPT_SHA = '14b9d37ef9760a28729cf4886cea935d86e5a8145fd4430bce99ae8c62ebfa11'
export const WEB_MEMBER = 'C/frontend/src/components/review/sealedWorkflow.ts'
export const WEB_SCRIPT_SHA = '32cc84af02c1817d481599f39102eef9ff2cc52d18005c19ff0132d404b3edae'
export const CLI_STAGED = 'workflow-client.ts'
export const WEB_STAGED = 'sealedWorkflow.ts'
// prepareCase 生成的临时 tests/ 里允许放的两件辅助 ts 与一个哨兵观察器。
export const CLI_AUX = 'tests/bplus-workflow-client.ts'
export const WEB_AUX = 'tests/bplus-sealed-workflow.ts'
export const OBSERVE_SCRIPT = 'tests/bp-observe.mjs'
export const OBSERVE_SENTINEL = 'tests/bp-observe.log'
export const OBSERVE_SCRIPT_URL = 'file:///work/C/backend/tests/bp-observe.mjs'
export const OBSERVE_SENTINEL_ABS = '/work/C/backend/tests/bp-observe.log'
export const DIAGNOSTIC_PREFIX = 'BPLUS_CLIENTS'
// 安装目录只有 dist：CLI 唯一导入目标必须严格一处映射到 dist。
export const CLI_IMPORT_FROM = "'../src/mcp/r4Contract.js'"
export const CLI_IMPORT_TO = "'../dist/mcp/r4Contract.js'"
// 读器范围临时置为「已配置」：只验证配置读为真，绝不触发模型；DEEPSEEK_API_KEY 是假常量，严禁真实密钥。
export const EXPLANATION_ENV = {
  FAMS_REVIEW_EXPLANATION_ENABLED: 'true',
  FAMS_DAILY_REVIEW_LLM_ENABLED: 'true',
  FAMS_LLM_PROVIDER: 'deepseek',
  DEEPSEEK_API_KEY: 'offline-d',
}
// MCP 子进程显式最小环境；不启 FAMS_PLATFORM_MODE，仍是原本的本地单户读路径。
export const MCP_ENV = {
  FAMS_PLATFORM_CANDIDATE: '1',
  FAMS_RESEARCH_SANDBOX: 'platform-candidate-v1',
  FAMS_TEST_ISOLATED_DB: '1',
  DATABASE_URL: 'file:/work/C/test.db',
  FAMS_SQLITE_DATABASE_PATH: '/work/C/test.db',
  FAMS_DAILY_REVIEW_LLM_ENABLED: 'false',
  FAMS_MCP_USER_ID: 'default',
}

// 两处注入点：都在原生成的 fromAgent 读回断言之后、解释分支之前。
export const CASES = {
  'case-359': {
    kind: 'volatility', otherKind: 'position', reviewId: 'next.reviewId',
    file: 'tests/bplus-r6joinedVol.test.ts',
    anchor: "  const pathForExplanation = '/' + next.reviewId + '/explanation'",
    counts: 'unchanged', compare: 'assert.equal',
  },
  'case-658': {
    kind: 'position', otherKind: 'volatility', reviewId: 'created.reviewId',
    file: 'tests/bplus-r6alipayAnalysis.test.ts',
    anchor: '  const blockedExplanation = await app.inject({',
    counts: 'effects', compare: 'assert.deepEqual',
  },
}

// 仅在新模式 copy 位置（$bundle 已按原校验挂入、export FAMS_RESEARCH_SANDBOX 之前）追加：
// 只读挂载源，只写 $r/work/bp，两件原件逐个核摘要。
export function clientsCopyCommands() {
  return [
    '[[ $(sha256sum "' + PAYLOAD_TAR + '" | cut -c1-64) == ' + PAYLOAD_TAR_SHA + ' ]]',
    '[[ ! -e "$r/work/bp/' + CLI_STAGED + '" && ! -e "$r/work/bp/' + WEB_STAGED + '" ]]',
    'tar -xOJf "' + PAYLOAD_TAR + '" -- ' + CLI_MEMBER + ' > "$r/work/bp/' + CLI_STAGED + '"',
    '[[ $(sha256sum "$r/work/bp/' + CLI_STAGED + '" | cut -c1-64) == ' + CLI_SCRIPT_SHA + ' ]]',
    'tar -xOJf "' + PAYLOAD_TAR + '" -- ' + WEB_MEMBER + ' > "$r/work/bp/' + WEB_STAGED + '"',
    '[[ $(sha256sum "$r/work/bp/' + WEB_STAGED + '" | cut -c1-64) == ' + WEB_SCRIPT_SHA + ' ]]',
  ]
}

// CLI 脚本只允许这一处导入映射：缺一处或多一处都拒绝，绝不靠猜。
export function rewriteCliImport(text) {
  const parts = String(text).split(CLI_IMPORT_FROM)
  assert.equal(parts.length, 2, 'CLI import target must appear exactly once')
  return parts.join(CLI_IMPORT_TO)
}

// 子进程哨兵观察器：进程级匿名计数，只记就绪与请求，不记任何业务实体；不覆盖任何原件。
export function observeScript() {
  return [
    '// 进程级匿名哨兵：只记就绪与请求计数，不记任何业务实体；由 bplus-clients.mjs 写入临时 tests。',
    "import { appendFileSync } from 'node:fs'",
    "import { channel } from 'node:diagnostics_channel'",
    "const SENTINEL = '" + OBSERVE_SENTINEL_ABS + "'",
    "appendFileSync(SENTINEL, 'ready\\n')",
    "const count = () => { appendFileSync(SENTINEL, 'request\\n') }",
    "for (const name of ['http.client.request.start', 'undici:request:create']) channel(name).subscribe(count)",
    '',
  ].join('\n')
}

// 父进程核哨兵：两次子进程就绪、零请求；多出任何未知行都拒绝。
export function assertObserveSentinel(text) {
  const lines = String(text).split('\n').filter(line => line.length > 0)
  const ready = lines.filter(line => line === 'ready').length
  const requests = lines.filter(line => line === 'request').length
  assert.equal(ready, 2, 'two MCP child processes must report ready')
  assert.equal(requests, 0, 'no HTTP request may be observed in the MCP children')
  assert.equal(lines.length, ready + requests, 'sentinel must only carry ready/request counters')
  return { ready, requests }
}

export function diagnosticLine(caseId) {
  return DIAGNOSTIC_PREFIX + ' ' + caseId + ' CLI/Web/MCP matched; config enabled without model call; counts unchanged'
}

// 注入块：占位符在 clientsBlock 里替换；缩进与生成用例一致（函数体内 2 空格）。
// The frozen CLI passes a URL, the Web reader passes a string.
export function clientGet(input, init, base, route, id) {
  assert(typeof input === 'string' || input instanceof URL)
  assert.equal((init?.method ?? 'GET').toUpperCase(), 'GET')
  assert(init?.body == null)
  const url = new URL(input)
  assert.equal(url.origin, base)
  assert(!url.username && !url.password && !url.href.includes('#'))
  assert.equal(url.pathname, route)
  assert.deepEqual([...url.searchParams], [['reviewId', id]])
  return url
}

const BLOCK = [
  '  // BPLUS_CLIENTS：三端封存读回（CLI 函数、原 Web 读器、真实 MCP stdio）必须与 Agent 读回逐字段一致。',
  '  {',
  '    const clientsBefore = await __COUNTS__()',
  "    const { MCP_ENV, EXPLANATION_ENV, OBSERVE_SCRIPT_URL, OBSERVE_SENTINEL_ABS, clientGet, assertObserveSentinel } =",
  "      await import('/work/bp/bplus-clients.mjs')",
  '    const clientsEnvKeys = Object.keys(EXPLANATION_ENV)',
  '    const clientsEnvBefore = Object.fromEntries(clientsEnvKeys.map(key => [key, process.env[key]]))',
  "    const { writeFileSync, readFileSync } = await import('node:fs')",
  "    const { default: Fastify } = await import('fastify')",
  "    const { workflowRouter } = await import('../dist/workflow/router.js')",
  '    const second = Fastify()',
  "    const clientsBase = 'http://127.0.0.1:4000'",
  '    const clientsReviewId = String(__REVIEW_ID__)',
  "    const clientsPath = '/api/v1/workflows/contracts/__KIND__/1'",
  '    const realFetch = globalThis.fetch',
  '    let cliEnvelope',
  '    let webResult',
  '    let mcpClient',
  '    try {',
  '      // 读器范围临时置为「已配置」：只验证配置读为真，绝不触发模型。',
  '      for (const [key, value] of Object.entries(EXPLANATION_ENV)) process.env[key] = value',
  "      const { getFamsReviewExplanationConfig } = await import('../dist/config/llmConfig.js')",
  '      assert.equal(getFamsReviewExplanationConfig().enabled, true)',
  "      await second.register(workflowRouter, { prefix: '/api/v1/workflows' })",
  '      await second.ready()',
  "      writeFileSync(OBSERVE_SENTINEL_ABS, '', { flag: 'wx', mode: 0o600 })",
  '      let reads = 0',
  '      try {',
  '        // 两次读取期间把 fetch 局限到这一条严格 GET；其余方法、来源或参数一律拒绝，不开端口、不出网。',
  '        globalThis.fetch = async (input, init) => {',
  '          reads++',
  '          const parsed = clientGet(input, init, clientsBase, clientsPath, clientsReviewId)',
  "          const response = await second.inject({ method: 'GET', remoteAddress: '127.0.0.1', url: parsed.pathname + parsed.search })",
  '          // Response 必须用原 status 与原正文。',
  '          return new Response(response.body, { status: response.statusCode,',
  "            headers: { 'content-type': String(response.headers['content-type'] || 'application/json') } })",
  '        }',
  "        const { workflowClient } = await import('./bplus-workflow-client.ts')",
  "        cliEnvelope = await workflowClient(['__KIND__', __REVIEW_ID__], clientsBase)",
  '        assert.equal(reads, 1)',
  "        const { readSealedWorkflow } = await import('./bplus-sealed-workflow.ts')",
  "        webResult = await readSealedWorkflow(clientsBase, '__KIND__', __REVIEW_ID__, '', AbortSignal.timeout(10000))",
  '        assert.equal(reads, 2)',
  '      } finally {',
  '        globalThis.fetch = realFetch',
  '      }',
  '      assert.deepEqual(JSON.parse(JSON.stringify(cliEnvelope)), JSON.parse(JSON.stringify(fromAgent)))',
  '      assert.deepEqual(JSON.parse(JSON.stringify(webResult)), JSON.parse(JSON.stringify(fromAgent.result)))',
  '      // 跨渠道真实拒绝：另一条渠道读同一复盘必须是 SCOPE_DENIED / 403，不接受 500 或参数不合法凑数。',
  "      const crossChannel = await second.inject({ method: 'GET', remoteAddress: '127.0.0.1',",
  "        url: '/api/v1/workflows/contracts/__OTHER_KIND__/1?reviewId=' + encodeURIComponent(clientsReviewId) })",
  '      assert.notEqual(crossChannel.statusCode, 500)',
  '      assert.notEqual(crossChannel.statusCode, 400)',
  '      assert.equal(crossChannel.statusCode, 403)',
  "      assert.equal(crossChannel.json().code, 'SCOPE_DENIED')",
  '      // 真实 MCP stdio：原客户端自动起 portfolioStdio.js，只读契约，不 stub；子进程带哨兵观察器。',
  "      const { WorkflowReadClient } = await import('../dist/mcp/r4Client.js')",
  "      mcpClient = new WorkflowReadClient({ kind: 'stdio',",
  "        env: { ...MCP_ENV, ...EXPLANATION_ENV, NODE_OPTIONS: '--import=' + OBSERVE_SCRIPT_URL } })",
  '      let mcpConnected = false',
  '      try {',
  '        await mcpClient.connect()',
  '        mcpConnected = true',
  "        const mcpEnvelope = await mcpClient.read({ workflowId: '__KIND__', reviewId: __REVIEW_ID__ })",
  '        assert.deepEqual(JSON.parse(JSON.stringify(mcpEnvelope)), JSON.parse(JSON.stringify(fromAgent)))',
  '        // 反渠道读回是抛错：SCOPE_DENIED / 403，用 assert.rejects 核，不取返回值。',
  "        await assert.rejects(() => mcpClient.read({ workflowId: '__OTHER_KIND__', reviewId: __REVIEW_ID__ }),",
  '          (error) => {',
  '            assert.equal(error && error.statusCode, 403)',
  "            assert.equal(error.message, 'SCOPE_DENIED')",
  '            return true',
  '          })',
  '        await mcpClient.close()',
  '        mcpConnected = false',
  '        await mcpClient.connect()',
  '        mcpConnected = true',
  "        const reconnected = await mcpClient.read({ workflowId: '__KIND__', reviewId: __REVIEW_ID__ })",
  '        assert.deepEqual(JSON.parse(JSON.stringify(reconnected)), JSON.parse(JSON.stringify(fromAgent)))',
  '      } finally {',
  '        if (mcpConnected) await mcpClient.close()',
  '      }',
  '      // 两次子进程就绪、零请求：已配置但没有触发模型。',
  "      assertObserveSentinel(readFileSync(OBSERVE_SENTINEL_ABS, 'utf8'))",
  '    } finally {',
  '      globalThis.fetch = realFetch',
  '      await second.close()',
  '      for (const key of clientsEnvKeys) {',
  '        if (clientsEnvBefore[key] === undefined) delete process.env[key]',
  '        else process.env[key] = clientsEnvBefore[key]',
  '      }',
  '    }',
  '    __COMPARE__(await __COUNTS__(), clientsBefore)',
  '    t.diagnostic(' + JSON.stringify(diagnosticLine('__CASE__')) + ')',
  '  }',
].join('\n')

export function clientsBlock(caseId) {
  const spec = CASES[caseId]
  assert(spec, 'unknown case: ' + caseId)
  return BLOCK
    .split('__KIND__').join(spec.kind)
    .split('__OTHER_KIND__').join(spec.otherKind)
    .split('__REVIEW_ID__').join(spec.reviewId)
    .split('__COUNTS__').join(spec.counts)
    .split('__COMPARE__').join(spec.compare)
    .split('__CASE__').join(caseId)
}

// 锚点必须恰好一次：丢失或重复都拒绝，绝不静默注入到别处。
export function injectClientsBlock(text, caseId) {
  const spec = CASES[caseId]
  assert(spec, 'unknown case: ' + caseId)
  const parts = String(text).split(spec.anchor)
  assert.equal(parts.length, 2, 'clients anchor must appear exactly once: ' + caseId)
  return parts[0] + clientsBlock(caseId) + '\n' + spec.anchor + parts[1]
}

function injectCase(caseId) {
  const spec = CASES[caseId]
  assert(spec, 'unknown case: ' + caseId)
  assert.equal(self, '/work/bp/bplus-clients.mjs')
  assert.equal(fs.statfsSync('.').type, 0x01021994)
  assert.deepEqual(Object.keys(os.networkInterfaces()), [])
  assert.equal(process.cwd(), '/work/C/backend', 'injection must run in /work/C/backend')
  const cli = fs.readFileSync(path.join(here, CLI_STAGED))
  assert.equal(sha(cli), CLI_SCRIPT_SHA, 'staged CLI script digest')
  const web = fs.readFileSync(path.join(here, WEB_STAGED))
  assert.equal(sha(web), WEB_SCRIPT_SHA, 'staged Web script digest')
  fs.writeFileSync(CLI_AUX, rewriteCliImport(cli.toString('utf8')), { flag: 'wx', mode: 0o400 })
  fs.writeFileSync(WEB_AUX, web, { flag: 'wx', mode: 0o400 })
  fs.writeFileSync(OBSERVE_SCRIPT, observeScript(), { flag: 'wx', mode: 0o400 })
  const text = fs.readFileSync(spec.file, 'utf8')
  const next = injectClientsBlock(text, caseId)
  fs.writeFileSync(spec.file.replace('tests/bplus-', 'tests/clients-'), next, { flag: 'wx', mode: 0o400 })
  console.log('BPLUS_CLIENTS_INJECT', caseId, sha(Buffer.from(next, 'utf8')))
}

if (process.argv[1] && path.resolve(process.argv[1]) === self) injectCase(process.argv[2])
