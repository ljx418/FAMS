// Protocol controls. Windows negative cases use a loopback listener but no inference.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { checkHashes, checkRequestBody, checkSynthesisResult, fromOllama, isSha256, toOllama, neutralPins, withLocalSummary } from './local-summary.mjs'

const MODEL = 'gemma4:26b'
const SYSTEM = '你是 FAMS 证据摘要器。直接输出结果，不展示分析过程。'
const USER = '请基于以下白名单证据生成简体中文汇总。'
const sha = text => createHash('sha256').update(text, 'utf8').digest('hex')
const hashes = () => ({ systemHash: sha(SYSTEM), userHash: sha(USER) })
const body = () => ({
  model: MODEL,
  messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: USER }],
  temperature: 0,
  max_tokens: 4000,
  response_format: { type: 'json_object' },
  stream: false,
})
const content = '{"headline":"配置偏离","overview":"轮动门禁未开","attentionSummaries":[],"orderExplanations":[]}'
const ollama = () => ({
  model: MODEL,
  created_at: '2026-01-01T00:00:00Z',
  done: true,
  done_reason: 'stop',
  eval_count: 42,
  message: { role: 'assistant', content },
})
const result = () => ({
  schemaVersion: 'fams.daily-review-llm-synthesis.v1',
  status: 'available',
  source: 'llm',
  provider: 'openai_compatible',
  model: MODEL,
  attempted: true,
  attemptCount: 1,
  failureCode: null,
  providerAttempts: [{ provider: 'openai_compatible', model: MODEL, outcome: 'succeeded', failureCode: null, httpStatus: 200 }],
})
const codeOf = fn => {
  try { fn(); return null } catch (error) { return error.code }
}

test('P29 toOllama：真实请求格式映射为固定 Ollama body 且原文不改写', () => {
  const mapped = toOllama(body(), hashes())
  assert.deepEqual(mapped, {
    model: MODEL,
    messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: USER }],
    stream: false,
    format: 'json',
    think: false,
    keep_alive: 0,
    options: { temperature: 0, num_ctx: 4096, num_predict: 512, num_thread: 2 },
  })
  assert.equal(mapped.messages[0].content, SYSTEM)
  assert.equal(mapped.messages[1].content, USER)
  assert.equal(checkRequestBody(body(), hashes()), null)
})

test('P29 toOllama：两条原文摘要必须逐字绑定', () => {
  const tamperedSystem = body()
  tamperedSystem.messages[0].content = SYSTEM + '。'
  assert.equal(codeOf(() => toOllama(tamperedSystem, hashes())), 'SYSTEM_DIGEST_MISMATCH')
  const tamperedUser = body()
  tamperedUser.messages[1].content = USER + '。'
  assert.equal(codeOf(() => toOllama(tamperedUser, hashes())), 'USER_DIGEST_MISMATCH')
  const swapped = body()
  swapped.messages = [{ role: 'user', content: USER }, { role: 'system', content: SYSTEM }]
  assert.equal(codeOf(() => toOllama(swapped, hashes())), 'REQUEST_MESSAGES_INVALID')
  assert.equal(checkRequestBody(tamperedSystem, hashes()), 'SYSTEM_DIGEST_MISMATCH')
})

test('P29 toOllama：未知字段与越权参数一律拒绝', () => {
  const extra = body()
  extra.tools = []
  assert.equal(codeOf(() => toOllama(extra, hashes())), 'REQUEST_FIELD_UNKNOWN')
  assert.equal(checkRequestBody(extra, hashes()), 'REQUEST_FIELD_UNKNOWN')
  const messageExtra = body()
  messageExtra.messages[0].name = 'system'
  assert.equal(codeOf(() => toOllama(messageExtra, hashes())), 'REQUEST_MESSAGES_INVALID')
  const formatExtra = body()
  formatExtra.response_format = { type: 'json_object', schema: {} }
  assert.equal(codeOf(() => toOllama(formatExtra, hashes())), 'REQUEST_FORMAT_INVALID')
  const wrongModel = body()
  wrongModel.model = 'gemma4:9b'
  assert.equal(codeOf(() => toOllama(wrongModel, hashes())), 'REQUEST_MODEL_MISMATCH')
  const wrongTemperature = body()
  wrongTemperature.temperature = 0.7
  assert.equal(codeOf(() => toOllama(wrongTemperature, hashes())), 'REQUEST_FORMAT_INVALID')
  const wrongTokens = body()
  wrongTokens.max_tokens = 100
  assert.equal(codeOf(() => toOllama(wrongTokens, hashes())), 'REQUEST_FORMAT_INVALID')
  const streaming = body()
  streaming.stream = true
  assert.equal(codeOf(() => toOllama(streaming, hashes())), 'REQUEST_FORMAT_INVALID')
  const threeMessages = body()
  threeMessages.messages.push({ role: 'user', content: USER })
  assert.equal(codeOf(() => toOllama(threeMessages, hashes())), 'REQUEST_MESSAGES_INVALID')
  assert.equal(codeOf(() => toOllama(body(), { systemHash: sha(SYSTEM) })), 'INVALID_ARGUMENT')
  assert.equal(codeOf(() => toOllama(body(), { ...hashes(), extra: 1 })), 'INVALID_ARGUMENT')
  assert.equal(codeOf(() => toOllama(body(), { systemHash: sha(SYSTEM).toUpperCase(), userHash: sha(USER) })), 'INVALID_ARGUMENT')
  assert.equal(codeOf(() => toOllama(null, hashes())), 'REQUEST_FORMAT_INVALID')
})

test('P29 fromOllama：原文不改写映射到 choices[0].message.content', () => {
  const source = ollama()
  const mapped = fromOllama(source)
  assert.equal(mapped.choices[0].message.content, source.message.content)
  assert.equal(mapped.choices[0].message.role, 'assistant')
  assert.equal(mapped.choices[0].finish_reason, 'stop')
  assert.equal(mapped.choices[0].index, 0)
  assert.equal(mapped.model, MODEL)
  assert.equal(mapped.object, 'chat.completion')
})

test('P29 fromOllama：非成功、工具调用与非 JSON 内容一律拒绝', () => {
  assert.equal(codeOf(() => fromOllama(null)), 'PROVIDER_RESPONSE_INVALID')
  const otherModel = ollama()
  otherModel.model = 'gemma4:9b'
  assert.equal(codeOf(() => fromOllama(otherModel)), 'PROVIDER_MODEL_MISMATCH')
  const notDone = ollama()
  notDone.done = false
  assert.equal(codeOf(() => fromOllama(notDone)), 'PROVIDER_NOT_DONE')
  const truncated = ollama()
  truncated.done_reason = 'length'
  assert.equal(codeOf(() => fromOllama(truncated)), 'PROVIDER_NOT_DONE')
  const noEval = ollama()
  noEval.eval_count = 0
  assert.equal(codeOf(() => fromOllama(noEval)), 'PROVIDER_EVAL_COUNT_INVALID')
  const wrongRole = ollama()
  wrongRole.message.role = 'user'
  assert.equal(codeOf(() => fromOllama(wrongRole)), 'PROVIDER_ROLE_INVALID')
  const tool = ollama()
  tool.message.tool_calls = [{ function: { name: 'order' } }]
  assert.equal(codeOf(() => fromOllama(tool)), 'PROVIDER_TOOL_CALL_REJECTED')
  const empty = ollama()
  empty.message.content = '   '
  assert.equal(codeOf(() => fromOllama(empty)), 'PROVIDER_CONTENT_EMPTY')
  const text = ollama()
  text.message.content = '不是 JSON'
  assert.equal(codeOf(() => fromOllama(text)), 'PROVIDER_CONTENT_NOT_JSON')
  const list = ollama()
  list.message.content = '[1,2]'
  assert.equal(codeOf(() => fromOllama(list)), 'PROVIDER_CONTENT_NOT_OBJECT')
})

test('P29 回调结果：只有 available、llm、openai_compatible 与唯一成功尝试才放行', () => {
  assert.equal(checkSynthesisResult(result()), null)
  const fallback = result()
  fallback.status = 'fallback'
  assert.equal(checkSynthesisResult(fallback), 'SYNTHESIS_NOT_AVAILABLE')
  const source = result()
  source.source = 'fallback'
  assert.equal(checkSynthesisResult(source), 'SYNTHESIS_NOT_LLM')
  const provider = result()
  provider.provider = 'deepseek'
  assert.equal(checkSynthesisResult(provider), 'SYNTHESIS_PROVIDER_MISMATCH')
  const model = result()
  model.model = 'gemma4:9b'
  assert.equal(checkSynthesisResult(model), 'SYNTHESIS_MODEL_MISMATCH')
  const failure = result()
  failure.failureCode = 'llm_schema_invalid'
  assert.equal(checkSynthesisResult(failure), 'SYNTHESIS_FAILURE_REPORTED')
  const notAttempted = result()
  notAttempted.attempted = false
  assert.equal(checkSynthesisResult(notAttempted), 'SYNTHESIS_NOT_ATTEMPTED')
  const twice = result()
  twice.attemptCount = 2
  twice.providerAttempts.push({ provider: 'openai_compatible', model: MODEL, outcome: 'failed', failureCode: 'x', httpStatus: 500 })
  assert.equal(checkSynthesisResult(twice), 'SYNTHESIS_ATTEMPT_COUNT')
  const failed = result()
  failed.providerAttempts[0].outcome = 'failed'
  assert.equal(checkSynthesisResult(failed), 'SYNTHESIS_ATTEMPT_INVALID')
  const status = result()
  status.providerAttempts[0].httpStatus = 500
  assert.equal(checkSynthesisResult(status), 'SYNTHESIS_ATTEMPT_INVALID')
  assert.equal(checkSynthesisResult(null), 'SYNTHESIS_RESULT_INVALID')
})

test('P29 摘要参数：只认小写 hex 且键集固定', () => {
  assert.equal(isSha256(sha(SYSTEM)), true)
  assert.equal(isSha256(sha(SYSTEM).toUpperCase()), false)
  assert.equal(isSha256('a'.repeat(63)), false)
  assert.equal(isSha256('z'.repeat(64)), false)
  assert.equal(isSha256(123), false)
  assert.equal(checkHashes(hashes()), null)
  assert.equal(checkHashes({ systemHash: sha(SYSTEM), userHash: sha(USER), extra: 1 }), 'INVALID_ARGUMENT')
  assert.equal(checkHashes({ systemHash: sha(SYSTEM) }), 'INVALID_ARGUMENT')
  assert.equal(checkHashes(null), 'INVALID_ARGUMENT')
})

test('P29 固定错误码不携带提示、正文或凭据', () => {
  try {
    toOllama(body(), { systemHash: sha(SYSTEM + 'x'), userHash: sha(USER) })
    assert.fail('应当抛出固定码')
  } catch (error) {
    assert.match(error.code, /^[A-Z][A-Z0-9_]{1,63}$/)
    assert.equal(error.message, error.code)
    assert.equal(error.fixed, true)
    assert.ok(!error.message.includes(SYSTEM))
    assert.ok(!error.message.includes(USER))
  }
})

test('no inference on unapproved platforms or caller-supplied pins', async () => {
  const r = await withLocalSummary(hashes(), () => assert.fail('no callback expected'))
  assert.deepEqual(r, { ok:false, code:process.platform === 'win32' ? 'UNREVIEWED_INPUT' : 'PLATFORM_NOT_SUPPORTED' })
})

test('Windows: listener rejects untrusted attempts, never forwards and closes', {skip:process.platform !== 'win32'}, async () => {
  for (const expected of ['REQUEST_REJECTED','REQUEST_UNAUTHORIZED','SYSTEM_DIGEST_MISMATCH']) {
    let endpoint, status
    const r = await withLocalSummary(neutralPins, async ({baseUrl, apiKey}) => {
      endpoint = baseUrl + (expected === 'REQUEST_REJECTED' ? '/other' : '/chat/completions')
      const auth = expected === 'REQUEST_UNAUTHORIZED' ? 'invalid' : apiKey
      const response = await fetch(endpoint, {
        method:'POST', body:JSON.stringify(body()), redirect:'error', signal:AbortSignal.timeout(2000),
        headers:{'Content-Type':'application/json', Authorization:'Bearer '+auth},
      })
      status = response.status
      await response.arrayBuffer()
    })
    assert.deepEqual(r, {ok:false,code:expected})
    assert.equal(status, 400)
    await assert.rejects(fetch(endpoint, {signal:AbortSignal.timeout(2000)}), err=>err.cause?.code==='ECONNREFUSED')
  }
  const r = await withLocalSummary(neutralPins, () => { throw {fixed:true,code:'PRIVATE_DATA'} })
  assert.deepEqual(r,{ok:false,code:'CALLBACK_FAILED'})
})
