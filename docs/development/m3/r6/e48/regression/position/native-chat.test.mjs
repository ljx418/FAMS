// Structural validation only; these cases do not establish inference.
import test from 'node:test'
import assert from 'node:assert/strict'
import { nativeOptions, nativeCompletion } from './native-chat.mjs'
import { fullDraft } from './draft-capacity.mjs'

test('only the pinned six-row mode expands the response budget, never the context', () => {
  const request = mode => JSON.parse(nativeOptions(makeBody(), TOKEN, mode).payload.toString('utf8'))
  const response = (prompt_tokens, completion_tokens) => makeResponse(reply => {
    reply.usage = {prompt_tokens, completion_tokens, total_tokens:prompt_tokens + completion_tokens}
  })
  for (const mode of [false, true]) {
    assert.equal(request(mode).max_tokens, 512)
    assert.throws(() => nativeCompletion(response(900, 513), mode), {code:'NATIVE_RESPONSE_COMPLETION_TOKENS_INVALID'})
  }
  assert.throws(() => request({...fullDraft}), {code:'DRAFT_MODE_INVALID'})
  const full = request(fullDraft)
  assert.equal(full.max_tokens, 1024)
  assert.equal(full.response_format.json_schema.schema.properties.attentionSummaries.minItems, 6)
  assert.doesNotThrow(() => nativeCompletion(response(3072, 1024), fullDraft))
  assert.throws(() => nativeCompletion(response(3073, 800), fullDraft), {code:'DRAFT_ROOM_INVALID'})
  assert.throws(() => nativeCompletion(response(500, 1025), fullDraft), {code:'NATIVE_RESPONSE_COMPLETION_TOKENS_INVALID'})
})

const TOKEN = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789'
const SYSTEM = 'system text'
const USER = 'user text'
const CONTENT = '{"verdict":"pass"}'

function makeBody(extra) {
  const body = { model: 'gemma4:26b', messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: USER }], stream: false, temperature: 0, max_tokens: 4000, response_format: { type: 'json_object' } }
  if (extra) Object.assign(body, extra)
  return body
}

function makeResponse(patch) {
  const response = { id: 'c1', object: 'chat.completion', created: 1, model: 'gemma4:26b', system_fingerprint: 'fp', choices: [{ index: 0, message: { role: 'assistant', content: CONTENT }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 7, total_tokens: 19 } }
  if (patch) patch(response)
  return response
}

// 任何失败都必须是固定码，且不携带报文、令牌或正文。
function codeOf(run) {
  try {
    run()
  } catch (error) {
    assert.equal(error.message, error.code)
    assert.equal(error.code.startsWith('NATIVE_'), true)
    for (const leak of [SYSTEM, USER, CONTENT, TOKEN]) {
      assert.equal(error.message.includes(leak), false)
    }
    return error.code
  }
  return 'NO_ERROR'
}

function runCases(cases, run) {
  for (const item of cases) {
    assert.equal(codeOf(() => run(item[0])), item[1])
  }
}

test('options 端点与 payload', () => {
  const body = makeBody()
  const { options, payload } = nativeOptions(body, TOKEN)
  assert.deepEqual(Object.keys(options), ['host', 'port', 'path', 'method', 'agent', 'headers'])
  assert.deepEqual([options.host, options.port, options.path, options.method, options.agent], ['127.0.0.1', 11593, '/v1/chat/completions', 'POST', false])
  assert.deepEqual(Object.keys(options.headers), ['Content-Type', 'Content-Length', 'Authorization'])
  assert.equal(options.headers['Content-Type'], 'application/json')
  assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN)
  assert.equal(Buffer.isBuffer(payload), true)
  assert.equal(options.headers['Content-Length'], String(payload.length))
  const sent = JSON.parse(payload.toString('utf8'))
  assert.deepEqual(Object.keys(sent), Object.keys(body))
  const {response_format, ...request} = sent
  assert.deepEqual({...request,response_format:body.response_format}, {...body, max_tokens:512})
  assert.deepEqual(body.response_format, {type:'json_object'})
  assert.equal(response_format.type, 'json_schema')
  const {schema,strict} = response_format.json_schema
  assert.equal(strict, true)
  const multiline = {type:'array',items:{type:'object'}}
  const text = {type:'string',minLength:1,maxLength:8}
  assert.deepEqual(schema,{
    type:'object', additionalProperties:false,
    required:['headline','overview','attentionSummaries','orderExplanations'],
    properties:{headline:text,overview:text,attentionSummaries:multiline,orderExplanations:multiline},
  })
  assert.equal(body.max_tokens, 4000)
})

test('options 拒绝外部指定', () => {
  for (const key of ['host', 'port', 'path', 'headers', 'tools', 'tool_choice', 'functions']) {
    assert.equal(codeOf(() => nativeOptions(makeBody({ [key]: 'x' }), TOKEN)), 'NATIVE_BODY_FIELD_UNEXPECTED')
  }
  const missing = makeBody()
  delete missing.response_format
  assert.equal(codeOf(() => nativeOptions(missing, TOKEN)), 'NATIVE_BODY_FIELD_UNEXPECTED')
  assert.equal(codeOf(() => nativeOptions(null, TOKEN)), 'NATIVE_BODY_INVALID')
  assert.equal(codeOf(() => nativeOptions([], TOKEN)), 'NATIVE_BODY_INVALID')
})

test('options 固定字段取值', () => {
  runCases([
    [{ model: 'gemma4:9b' }, 'NATIVE_BODY_MODEL_INVALID'],
    [{ stream: true }, 'NATIVE_BODY_STREAM_INVALID'],
    [{ temperature: 0.1 }, 'NATIVE_BODY_TEMPERATURE_INVALID'],
    [{ max_tokens: 512 }, 'NATIVE_BODY_MAX_TOKENS_INVALID'],
    [{ response_format: { type: 'text' } }, 'NATIVE_BODY_RESPONSE_FORMAT_INVALID'],
    [{ messages: 'x' }, 'NATIVE_BODY_MESSAGES_INVALID'],
    [{ messages: [{ role: 'system', content: SYSTEM }] }, 'NATIVE_BODY_MESSAGES_INVALID'],
    [{ messages: [{ role: 'user', content: USER }, { role: 'system', content: SYSTEM }] }, 'NATIVE_BODY_MESSAGE_INVALID'],
    [{ messages: [{ role: 'system', content: '' }, { role: 'user', content: USER }] }, 'NATIVE_BODY_MESSAGE_INVALID'],
    [{ messages: [{ role: 'system', content: SYSTEM, tools: [] }, { role: 'user', content: USER }] }, 'NATIVE_BODY_FIELD_UNEXPECTED'],
  ], (patch) => nativeOptions(makeBody(patch), TOKEN))
})

test('options 令牌与体积上限', () => {
  for (const value of [TOKEN.slice(1), TOKEN.toUpperCase(), TOKEN.replace('a', 'g'), TOKEN + '0', 123, null]) {
    assert.equal(codeOf(() => nativeOptions(makeBody(), value)), 'NATIVE_TOKEN_INVALID')
  }
  const heavy = makeBody({ messages: [{ role: 'system', content: 'x'.repeat(40000) }, { role: 'user', content: USER }] })
  assert.equal(codeOf(() => nativeOptions(heavy, TOKEN)), 'NATIVE_BODY_TOO_LARGE')
})

test('completion 最小返回', () => {
  const out = nativeCompletion(JSON.stringify(makeResponse()))
  assert.deepEqual(Object.keys(out), ['model', 'object', 'choices'])
  assert.deepEqual([out.model, out.object], ['gemma4:26b', 'chat.completion'])
  assert.equal(out.choices.length, 1)
  assert.deepEqual(Object.keys(out.choices[0]), ['index', 'message', 'finish_reason'])
  assert.deepEqual(Object.keys(out.choices[0].message), ['role', 'content'])
  assert.deepEqual(out.choices[0], { index: 0, message: { role: 'assistant', content: CONTENT }, finish_reason: 'stop' })
  assert.deepEqual(nativeCompletion(makeResponse()), out)
})

test('completion 拒绝错身份与工具', () => {
  runCases([
    [(r) => { r.model = 'gemma4:9b' }, 'NATIVE_RESPONSE_MODEL_INVALID'],
    [(r) => { r.object = 'chat.completion.chunk' }, 'NATIVE_RESPONSE_OBJECT_INVALID'],
    [(r) => { r.choices.push(r.choices[0]) }, 'NATIVE_RESPONSE_CHOICES_INVALID'],
    [(r) => { r.choices[0].index = 1 }, 'NATIVE_RESPONSE_INDEX_INVALID'],
    [(r) => { r.choices[0].finish_reason = 'length' }, 'NATIVE_RESPONSE_TRUNCATED'],
    [(r) => { r.choices[0].finish_reason = 'cancelled' }, 'NATIVE_RESPONSE_FINISH_REASON_INVALID'],
    [(r) => { r.choices[0].message.role = 'user' }, 'NATIVE_RESPONSE_ROLE_INVALID'],
    [(r) => { r.choices[0].message.tool_calls = [] }, 'NATIVE_RESPONSE_FIELD_UNEXPECTED'],
    [(r) => { r.choices[0].function_call = {} }, 'NATIVE_RESPONSE_FIELD_UNEXPECTED'],
    [(r) => { r.tools = [] }, 'NATIVE_RESPONSE_TOOLING_FORBIDDEN'],
  ], (patch) => nativeCompletion(makeResponse(patch)))
})

test('completion content 与 usage 约束', () => {
  runCases([
    [(r) => { r.choices[0].message.content = '' }, 'NATIVE_RESPONSE_CONTENT_INVALID'],
    [(r) => { r.choices[0].message.content = 123 }, 'NATIVE_RESPONSE_CONTENT_INVALID'],
    [(r) => { r.choices[0].message.content = 'oops' }, 'NATIVE_RESPONSE_CONTENT_NOT_JSON'],
    [(r) => { r.choices[0].message.content = '[1,2]' }, 'NATIVE_RESPONSE_CONTENT_NOT_OBJECT'],
    [(r) => { r.usage.prompt_tokens = 0 }, 'NATIVE_RESPONSE_USAGE_INVALID'],
    [(r) => { r.usage.completion_tokens = 1.5 }, 'NATIVE_RESPONSE_USAGE_INVALID'],
    [(r) => { r.usage.prompt_tokens = Number.MAX_SAFE_INTEGER + 2 }, 'NATIVE_RESPONSE_USAGE_INVALID'],
    [(r) => { r.usage.total_tokens = '19' }, 'NATIVE_RESPONSE_USAGE_INVALID'],
    [(r) => { delete r.usage.total_tokens }, 'NATIVE_RESPONSE_USAGE_INVALID'],
    [(r) => { r.usage.extra = 1 }, 'NATIVE_RESPONSE_USAGE_INVALID'],
    [(r) => { r.usage.completion_tokens = 513; r.usage.total_tokens = 525 }, 'NATIVE_RESPONSE_COMPLETION_TOKENS_INVALID'],
    [(r) => { r.usage.total_tokens = 20 }, 'NATIVE_RESPONSE_TOTAL_INVALID'],
    [(r) => { r.usage.prompt_tokens = 4090; r.usage.total_tokens = 4097 }, 'NATIVE_RESPONSE_TOTAL_INVALID'],
  ], (patch) => nativeCompletion(makeResponse(patch)))
})

test('completion 拒绝非法容器', () => {
  assert.equal(codeOf(() => nativeCompletion('oops')), 'NATIVE_RESPONSE_NOT_JSON')
  assert.equal(codeOf(() => nativeCompletion('[]')), 'NATIVE_RESPONSE_INVALID')
})

test('only inert native counts and null logprobs can be dropped', () => {
  const source = makeResponse()
  source.choices[0].logprobs = null
  source.usage.prompt_tokens_details = {cached_tokens:0}
  source.usage.completion_tokens_details = {reasoning_tokens:0}
  assert.deepEqual(nativeCompletion(source), nativeCompletion(makeResponse()))
  const cases = [
    x=>{x.choices[0].logprobs = {}},
    x=>{x.usage.prompt_tokens_details.cached_tokens = 13},
    x=>{x.usage.completion_tokens_details.reasoning_tokens = -1},
    x=>{x.usage.completion_tokens_details.extra = true},
  ]
  for (const alter of cases) {
    const other = structuredClone(source)
    alter(other)
    assert.throws(()=>nativeCompletion(other))
  }
})
