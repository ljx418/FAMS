// 纯合成自测：只调用 bplus-clients.mjs 的纯函数，不写盘、不出网、不启动服务。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CASES, CLI_IMPORT_FROM, CLI_IMPORT_TO, CLI_MEMBER, CLI_SCRIPT_SHA, CLI_STAGED, DIAGNOSTIC_PREFIX,
  EXPLANATION_ENV, MCP_ENV, OBSERVE_SENTINEL_ABS, PAYLOAD_TAR, PAYLOAD_TAR_SHA, WEB_MEMBER,
  WEB_SCRIPT_SHA, WEB_STAGED, assertObserveSentinel, clientsBlock, clientsCopyCommands, diagnosticLine,
  clientGet, injectClientsBlock, observeScript, rewriteCliImport,
} from './bplus-clients.mjs'

const ID = 'case-359'

test('only the two pinned GET shapes can reach the in-process router', () => {
  const base = 'http://127.0.0.1:4000'
  const route = '/api/v1/workflows/contracts/volatility/1'
  const url = base + route + '?reviewId=example'
  const check = (input, init) => clientGet(input, init, base, route, 'example')
  assert.equal(check(new URL(url), { redirect: 'error' }).href, url)
  assert.equal(check(url, { method: 'GET' }).href, url)
  for (const invalid of [
    url + '#', url + '#details', url + '&reviewId=example', url + '&other=x',
    url.replace('4000', '4001'), url.replace('example', 'wrong'),
    url.replace('volatility', 'position'), url.replace('127.', 'user@127.'), { url },
  ]) assert.throws(() => check(invalid))
  assert.throws(() => check(url, { method: 'POST' }))
  assert.throws(() => check(url, { body: 'x' }))
})

test('锚点丢失必须拒绝', () => {
  assert.throws(() => injectClientsBlock('const fromAgent = {}\n', ID), /anchor must appear exactly once/)
})

test('锚点重复必须拒绝', () => {
  const spec = CASES[ID]
  const text = 'head\n' + spec.anchor + '\nmid\n' + spec.anchor + '\ntail\n'
  assert.throws(() => injectClientsBlock(text, ID), /anchor must appear exactly once/)
})

test('锚点恰好一次：只注入一次、位置在锚点之前、原文其余不变', () => {
  for (const id of ['case-359', 'case-658']) {
    const spec = CASES[id]
    const head = 'const fromAgent = { result: {} }\n'
    const tail = '\nconst after = 1\n'
    const text = head + spec.anchor + tail
    const next = injectClientsBlock(text, id)
    const block = clientsBlock(id)
    assert.equal(next, head + block + '\n' + spec.anchor + tail)
    assert.equal(next.split(block).length, 2)
    assert.equal(next.split(spec.anchor).length, 2)
  }
})

test('未知用例拒绝', () => {
  assert.throws(() => injectClientsBlock('x', 'case-458'), /unknown case/)
  assert.throws(() => clientsBlock('case-458'), /unknown case/)
})

test('安装目录导入替换：恰好一处才允许', () => {
  const before = "import { x } from '../src/mcp/r4Contract.js'\nconst y = 1\n"
  const after = rewriteCliImport(before)
  assert.equal(after, "import { x } from '../dist/mcp/r4Contract.js'\nconst y = 1\n")
  assert(!after.includes(CLI_IMPORT_FROM))
  assert(after.includes(CLI_IMPORT_TO))
  assert.throws(() => rewriteCliImport('const y = 1\n'), /exactly once/)
  assert.throws(() => rewriteCliImport(before + before), /exactly once/)
})

test('注入块含三端逐字段比对与反渠道断言', () => {
  const block = clientsBlock(ID)
  const must = [
    'assert.deepEqual(JSON.parse(JSON.stringify(cliEnvelope)), JSON.parse(JSON.stringify(fromAgent)))',
    'assert.deepEqual(JSON.parse(JSON.stringify(webResult)), JSON.parse(JSON.stringify(fromAgent.result)))',
    'assert.deepEqual(JSON.parse(JSON.stringify(mcpEnvelope)), JSON.parse(JSON.stringify(fromAgent)))',
    'assert.deepEqual(JSON.parse(JSON.stringify(reconnected)), JSON.parse(JSON.stringify(fromAgent)))',
    'await assert.rejects(() => mcpClient.read(',
    "assert.equal(error && error.statusCode, 403)",
    "assert.equal(error.message, 'SCOPE_DENIED')",
    'assert.equal(crossChannel.statusCode, 403)',
    "assert.equal(crossChannel.json().code, 'SCOPE_DENIED')",
    'assert.notEqual(crossChannel.statusCode, 500)',
    'assert.notEqual(crossChannel.statusCode, 400)',
    'assert.equal(getFamsReviewExplanationConfig().enabled, true)',
    'assertObserveSentinel(readFileSync(OBSERVE_SENTINEL_ABS, \'utf8\'))',
    "new WorkflowReadClient({ kind: 'stdio',",
    'await mcpClient.connect()',
    'await mcpClient.close()',
    'await second.close()',
    'globalThis.fetch = realFetch',
    "await import('../dist/mcp/r4Client.js')",
    "await import('../dist/workflow/router.js')",
    "await import('../dist/config/llmConfig.js')",
  ]
  for (const text of must) assert(block.includes(text), 'missing: ' + text)
  // 读器原函数与原 Web 读器，不重写、不 stub。
  assert(block.includes('await workflowClient(['))
  assert(block.includes('readSealedWorkflow(clientsBase,'))
  assert.match(block, /^\s*webResult = await readSealedWorkflow\([^\n]+\)$/m)
  assert(block.includes('assert.equal(reads, 1)'))
  assert(block.includes('assert.equal(reads, 2)'))
  const code = block.split('\n').filter(line => !line.trim().startsWith('//')).join('\n')
  assert(!/stub|mock|fake/i.test(code))
  // fetch 只在两次读取期间被局限，finally 必须恢复。
  assert.equal(block.split('globalThis.fetch = realFetch').length, 3)
})

test('注入块不得声明顶层名 clients（避开原 tests 的 observer 同名变量）', () => {
  for (const id of ['case-359', 'case-658']) {
    const block = clientsBlock(id)
    assert(!/\b(?:const|let|var|function|class)\s+clients\b/.test(block))
    assert(!/^\s*clients\s*=/m.test(block))
  }
})

test('取值与计数按用例分开：359 unchanged/equal，658 effects/deepEqual', () => {
  const vol = clientsBlock('case-359')
  assert(vol.includes('const clientsBefore = await unchanged()'))
  assert(vol.includes('assert.equal(await unchanged(), clientsBefore)'))
  assert(vol.includes("const clientsPath = '/api/v1/workflows/contracts/volatility/1'"))
  assert(vol.includes('String(next.reviewId)'))
  const his = clientsBlock('case-658')
  assert(his.includes('const clientsBefore = await effects()'))
  assert(his.includes('assert.deepEqual(await effects(), clientsBefore)'))
  assert(his.includes("const clientsPath = '/api/v1/workflows/contracts/position/1'"))
  assert(his.includes('String(created.reviewId)'))
  // 反渠道读的是另一条渠道。
  assert(vol.includes("url: '/api/v1/workflows/contracts/position/1?reviewId='"))
  assert(his.includes("url: '/api/v1/workflows/contracts/volatility/1?reviewId='"))
})

test('诊断行单一来源且不含业务字段', () => {
  for (const id of ['case-359', 'case-658']) {
    const line = diagnosticLine(id)
    assert(line.startsWith(DIAGNOSTIC_PREFIX + ' ' + id))
    assert(!/reviewId|next\.|created\.|volatility|position/.test(line))
    const block = clientsBlock(id)
    assert(block.includes('t.diagnostic(' + JSON.stringify(line) + ')'))
    const code = block.split('\n').filter(line => !line.trim().startsWith('//')).join('\n')
    assert.equal(code.split(DIAGNOSTIC_PREFIX).length, 2)
  }
})

test('哨兵核验：两次就绪、零请求、不得有未知行', () => {
  assert.deepEqual(assertObserveSentinel('ready\nready\n'), { ready: 2, requests: 0 })
  assert.throws(() => assertObserveSentinel('ready\n'), /two MCP child processes/)
  assert.throws(() => assertObserveSentinel('ready\nready\nrequest\n'), /no HTTP request/)
  assert.throws(() => assertObserveSentinel('ready\nready\nother\n'), /only carry ready\/request/)
})

test('哨兵脚本只记匿名计数', () => {
  const script = observeScript()
  assert(script.includes("'http.client.request.start'"))
  assert(script.includes("'undici:request:create'"))
  assert(script.includes('channel(name).subscribe(count)'))
  assert(script.includes(OBSERVE_SENTINEL_ABS))
  assert(!/reviewId|workflowId|volatility|position/.test(script))
  // 只写哨兵一个文件，不覆盖任何原件。
  assert.equal(script.split('appendFileSync(').length, 3)
})

test('copy 命令：只读挂载源、逐个核摘要、只写 $r/work/bp', () => {
  const lines = clientsCopyCommands()
  const text = lines.join('\n')
  assert(text.includes('sha256sum "' + PAYLOAD_TAR + '" | cut -c1-64) == ' + PAYLOAD_TAR_SHA))
  assert(text.includes('tar -xOJf "' + PAYLOAD_TAR + '" -- ' + CLI_MEMBER + ' > "$r/work/bp/' + CLI_STAGED + '"'))
  assert(text.includes('tar -xOJf "' + PAYLOAD_TAR + '" -- ' + WEB_MEMBER + ' > "$r/work/bp/' + WEB_STAGED + '"'))
  assert(text.includes('"$r/work/bp/' + CLI_STAGED + '" | cut -c1-64) == ' + CLI_SCRIPT_SHA))
  assert(text.includes('"$r/work/bp/' + WEB_STAGED + '" | cut -c1-64) == ' + WEB_SCRIPT_SHA))
  assert(lines[1].includes('! -e "$r/work/bp/' + CLI_STAGED + '"'))
  assert(!/>\s*"?\$bundle/.test(text))
  assert(!text.includes('tar -xJf') && !text.includes('tar -xf'))
})

test('环境常量：假密钥、不启平台模式、MCP 仍走本地单户读路径', () => {
  assert.deepEqual(Object.keys(EXPLANATION_ENV).sort(), [
    'DEEPSEEK_API_KEY', 'FAMS_DAILY_REVIEW_LLM_ENABLED', 'FAMS_LLM_PROVIDER', 'FAMS_REVIEW_EXPLANATION_ENABLED',
  ])
  assert.equal(EXPLANATION_ENV.DEEPSEEK_API_KEY, 'offline-d')
  assert.equal(EXPLANATION_ENV.FAMS_REVIEW_EXPLANATION_ENABLED, 'true')
  assert(!('FAMS_PLATFORM_MODE' in MCP_ENV))
  assert.equal(MCP_ENV.FAMS_DAILY_REVIEW_LLM_ENABLED, 'false')
  assert.equal(MCP_ENV.FAMS_MCP_USER_ID, 'default')
  const block = clientsBlock(ID)
  assert(block.includes('env: { ...MCP_ENV, ...EXPLANATION_ENV, NODE_OPTIONS:'))
})

test('两处锚点与 reviewId 取值固定', () => {
  assert.equal(CASES['case-359'].reviewId, 'next.reviewId')
  assert.equal(CASES['case-359'].anchor, "  const pathForExplanation = '/' + next.reviewId + '/explanation'")
  assert.equal(CASES['case-658'].reviewId, 'created.reviewId')
  assert.equal(CASES['case-658'].anchor, '  const blockedExplanation = await app.inject({')
  assert.equal(CASES['case-359'].kind, 'volatility')
  assert.equal(CASES['case-658'].kind, 'position')
})
