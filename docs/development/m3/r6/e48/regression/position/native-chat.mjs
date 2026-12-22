// Narrow native metadata adapter; never modify generated content.
import {strictFormat} from './draft-contract.mjs'
import {referenceFormat} from './reference-shape.mjs'
import {expectedDraft} from './draft-sample.mjs'
import {draftLimit, fullDraft, verifyRoom} from './draft-capacity.mjs'

const MODEL = 'gemma4:26b'
const HOST = '127.0.0.1'
const PORT = 11593
const PATH = '/v1/chat/completions'
const IN_TOKENS = 4000
const BODY_LIMIT = 32768
const TOTAL_LIMIT = 4096
const BODY_KEYS = ['model', 'messages', 'stream', 'temperature', 'max_tokens', 'response_format']
const MESSAGE_KEYS = ['role', 'content']
const FORMAT_KEYS = ['type']
const CHOICE_KEYS = ['index', 'message', 'finish_reason']
const USAGE_KEYS = ['prompt_tokens', 'completion_tokens', 'total_tokens']
const TOOLING_KEYS = ['tools', 'tool_choice', 'tool_calls', 'function_call', 'functions']

function fail(code) {
  const error = new Error(code)
  error.code = code
  throw error
}

function isPlain(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function keysMatch(value, expected) {
  const keys = Object.keys(value)
  if (keys.length !== expected.length) return false
  for (let i = 0; i < expected.length; i += 1) {
    if (keys.indexOf(expected[i]) === -1) return false
  }
  return true
}

function isToken(value) {
  if (typeof value !== 'string' || value.length !== 64) return false
  for (let i = 0; i < 64; i += 1) {
    const code = value.charCodeAt(i)
    if (!((code >= 48 && code <= 57) || (code >= 97 && code <= 102))) return false
  }
  return true
}

function isCount(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function pair(keys, role, content) {
  const out = {}
  for (let i = 0; i < keys.length; i += 1) {
    out[keys[i]] = keys[i] === 'role' ? role : content
  }
  return out
}

function readMessage(entry, role) {
  if (!isPlain(entry)) fail('NATIVE_BODY_MESSAGE_INVALID')
  if (!keysMatch(entry, MESSAGE_KEYS)) fail('NATIVE_BODY_FIELD_UNEXPECTED')
  if (entry.role !== role) fail('NATIVE_BODY_MESSAGE_INVALID')
  const content = entry.content
  if (typeof content !== 'string' || content.length === 0) fail('NATIVE_BODY_MESSAGE_INVALID')
  return content
}

// Structural constraints only. The C84 service still checks the actual model text,
// symbol coverage, evidence, empty lists and narrative consistency.
function neutralFormat() {
  const text = {type:'string', minLength:1, maxLength:8}
  const rows = {type:'array', items:{type:'object'}}
  const properties = {headline:text, overview:text, attentionSummaries:rows, orderExplanations:rows}
  return {type:'json_schema', json_schema:{
    name:'fams_summary', strict:true,
    schema:{type:'object', properties, required:Object.keys(properties), additionalProperties:false},
  }}
}
export function nativeOptions(body, token, draft = false) {
  if (!isPlain(body)) fail('NATIVE_BODY_INVALID')
  if (!keysMatch(body, BODY_KEYS)) fail('NATIVE_BODY_FIELD_UNEXPECTED')
  if (body.model !== MODEL) fail('NATIVE_BODY_MODEL_INVALID')
  const messages = body.messages
  if (!Array.isArray(messages) || messages.length !== 2) fail('NATIVE_BODY_MESSAGES_INVALID')
  const first = messages[0]
  const second = messages[1]
  const systemText = readMessage(first, 'system')
  const userText = readMessage(second, 'user')
  if (body.stream !== false) fail('NATIVE_BODY_STREAM_INVALID')
  if (body.temperature !== 0) fail('NATIVE_BODY_TEMPERATURE_INVALID')
  if (body.max_tokens !== IN_TOKENS) fail('NATIVE_BODY_MAX_TOKENS_INVALID')
  const format = body.response_format
  if (!isPlain(format) || !keysMatch(format, FORMAT_KEYS) || format.type !== 'json_object') fail('NATIVE_BODY_RESPONSE_FORMAT_INVALID')
  if (!isToken(token)) fail('NATIVE_TOKEN_INVALID')
  const topKeys = Object.keys(body)
  const firstKeys = Object.keys(first)
  const secondKeys = Object.keys(second)
  const rebuilt = {}
  for (let i = 0; i < topKeys.length; i += 1) {
    const key = topKeys[i]
    if (key === 'model') rebuilt.model = MODEL
    else if (key === 'messages') rebuilt.messages = [pair(firstKeys, 'system', systemText), pair(secondKeys, 'user', userText)]
    else if (key === 'stream') rebuilt.stream = false
    else if (key === 'temperature') rebuilt.temperature = 0
    else if (key === 'max_tokens') rebuilt.max_tokens = draftLimit(draft)
    else if (key === 'response_format') {
      rebuilt.response_format = draft === fullDraft ? referenceFormat(fullDraft.expected)
        : draft ? strictFormat(expectedDraft) : neutralFormat()
    }
  }
  const payload = Buffer.from(JSON.stringify(rebuilt), 'utf8')
  if (payload.length > BODY_LIMIT) fail('NATIVE_BODY_TOO_LARGE')
  const options = {
    host: HOST,
    port: PORT,
    path: PATH,
    method: 'POST',
    agent: false,
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': String(payload.length),
      Authorization: 'Bearer ' + token,
    },
  }
  return { options, payload }
}

// 只接受单条已完成回复；返回只含模型、object 与该条 choices，文本逐字相等。
export function nativeCompletion(value, draft = false) {
  let data = value
  if (typeof value === 'string') {
    try {
      data = JSON.parse(value)
    } catch (error) {
      fail('NATIVE_RESPONSE_NOT_JSON')
    }
  }
  if (!isPlain(data)) fail('NATIVE_RESPONSE_INVALID')
  const topKeys = Object.keys(data)
  for (let i = 0; i < topKeys.length; i += 1) {
    if (TOOLING_KEYS.indexOf(topKeys[i]) !== -1) fail('NATIVE_RESPONSE_TOOLING_FORBIDDEN')
  }
  if (data.model !== MODEL) fail('NATIVE_RESPONSE_MODEL_INVALID')
  if (data.object !== 'chat.completion') fail('NATIVE_RESPONSE_OBJECT_INVALID')
  const choices = data.choices
  if (!Array.isArray(choices) || choices.length !== 1) fail('NATIVE_RESPONSE_CHOICES_INVALID')
  const choice = choices[0]
  if (!isPlain(choice) || !(keysMatch(choice, CHOICE_KEYS) ||
      (choice.logprobs === null && keysMatch(choice, [...CHOICE_KEYS, 'logprobs'])))) {
    fail('NATIVE_RESPONSE_FIELD_UNEXPECTED')
  }
  if (choice.index !== 0) fail('NATIVE_RESPONSE_INDEX_INVALID')
  if (choice.finish_reason === 'length') fail('NATIVE_RESPONSE_TRUNCATED')
  if (choice.finish_reason !== 'stop') fail('NATIVE_RESPONSE_FINISH_REASON_INVALID')
  const message = choice.message
  if (!isPlain(message) || !keysMatch(message, MESSAGE_KEYS)) fail('NATIVE_RESPONSE_FIELD_UNEXPECTED')
  if (message.role !== 'assistant') fail('NATIVE_RESPONSE_ROLE_INVALID')
  const content = message.content
  if (typeof content !== 'string' || content.length === 0) fail('NATIVE_RESPONSE_CONTENT_INVALID')
  let parsed = null
  try {
    parsed = JSON.parse(content)
  } catch (error) {
    fail('NATIVE_RESPONSE_CONTENT_NOT_JSON')
  }
  if (!isPlain(parsed)) fail('NATIVE_RESPONSE_CONTENT_NOT_OBJECT')
  const usage = data.usage
  if (!isPlain(usage)) fail('NATIVE_RESPONSE_USAGE_INVALID')
  const {prompt_tokens_details: prompts, completion_tokens_details: completions, ...totals} = usage
  if (!keysMatch(totals, USAGE_KEYS)) fail('NATIVE_RESPONSE_USAGE_INVALID')
  for (const [extra, key, cap] of [[prompts, 'cached_tokens', usage.prompt_tokens],
    [completions, 'reasoning_tokens', usage.completion_tokens]]) {
    if (extra === undefined) continue
    if (!isPlain(extra) || !keysMatch(extra, [key]) || !Number.isSafeInteger(extra[key]) ||
        extra[key] < 0 || extra[key] > cap) fail('NATIVE_RESPONSE_USAGE_INVALID')
  }
  if (!isCount(usage.prompt_tokens) || !isCount(usage.completion_tokens) || !isCount(usage.total_tokens)) fail('NATIVE_RESPONSE_USAGE_INVALID')
  if (usage.completion_tokens > draftLimit(draft)) fail('NATIVE_RESPONSE_COMPLETION_TOKENS_INVALID')
  if (usage.prompt_tokens + usage.completion_tokens !== usage.total_tokens) fail('NATIVE_RESPONSE_TOTAL_INVALID')
  if (usage.total_tokens > TOTAL_LIMIT) fail('NATIVE_RESPONSE_TOTAL_INVALID')
  if (draft === fullDraft) verifyRoom(draft, usage)
  return {
    model: MODEL,
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: content }, finish_reason: 'stop' }],
  }
}
