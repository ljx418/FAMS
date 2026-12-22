// One-shot Windows capability check; not a workflow or production provider.
// 不持久化、不记录、不回显提示、正文、凭据、URL 或异常文本；不替身、不缓存、不重放。
import http from 'node:http'
import crypto from 'node:crypto'
import {nativeOptions, nativeCompletion} from './native-chat.mjs'
import {auditCode} from './draft-contract.mjs'
import {referenceAudit} from './reference-shape.mjs'
import {draftHash, expectedDraft} from './draft-sample.mjs'
import {fullDraft} from './draft-capacity.mjs'
import {isDeepStrictEqual} from 'node:util'

const LOOPBACK = '127.0.0.1'
// The shared service timed out. No executable path here sends to that port.
const MODEL = 'gemma4:26b'
const MAX_REQUEST_BYTES = 32 * 1024
const MAX_RESPONSE_BYTES = 64 * 1024
const TOTAL_TIMEOUT_MS = 95 * 1000
const PROVIDER_TIMEOUT_MS = 85 * 1000
const REQUEST_KEYS = ['model', 'messages', 'temperature', 'max_tokens', 'response_format', 'stream']
const knownErrors = new WeakSet()
// Pinned independently from the C84 neutral scenario; never trust a caller's own digests.
export const neutralPins = Object.freeze({
  systemHash: '3a2d99bf814fde8344edea957b1df510e0a6cbdc77b636b708ac3e74f06ec493',
  userHash: 'fe542f90f808d62942e250414d05c17233ed5c96aee636cef9ae982a5fcf26dc',
})

const isPlain = value => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}
const sha256 = text => crypto.createHash('sha256').update(text, 'utf8').digest('hex')
const fixedError = code => {
  const error = new Error(code)
  error.code = code
  error.fixed = true
  knownErrors.add(error)
  return error
}
const codeOf = (error, fallback) => (knownErrors.has(error)
  ? error.code : fallback)
const safeEqual = (left, right) => {
  if (typeof left !== 'string') return false
  const a = Buffer.from(left, 'utf8')
  const b = Buffer.from(right, 'utf8')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
const contentTypeOk = value => {
  if (typeof value !== 'string') return false
  const parts = value.split(';').map(part => part.trim())
  if (parts[0].toLowerCase() !== 'application/json') return false
  if (parts.length === 1) return true
  return parts.length === 2 && parts[1].toLowerCase() === 'charset=utf-8'
}

export function isSha256(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

export function checkHashes(hashes) {
  if (!isPlain(hashes)) return 'INVALID_ARGUMENT'
  const keys = Object.keys(hashes)
  if (keys.length !== 2 || !keys.includes('systemHash') || !keys.includes('userHash')) return 'INVALID_ARGUMENT'
  if (!isSha256(hashes.systemHash) || !isSha256(hashes.userHash)) return 'INVALID_ARGUMENT'
  return null
}

export function checkRequestBody(body, hashes) {
  if (checkHashes(hashes) !== null) return 'INVALID_ARGUMENT'
  if (!isPlain(body)) return 'REQUEST_FORMAT_INVALID'
  for (const key of Object.keys(body)) if (!REQUEST_KEYS.includes(key)) return 'REQUEST_FIELD_UNKNOWN'
  if (body.model !== MODEL) return 'REQUEST_MODEL_MISMATCH'
  if (body.temperature !== 0 || body.max_tokens !== 4000 || body.stream !== false) return 'REQUEST_FORMAT_INVALID'
  const format = body.response_format
  if (!isPlain(format) || Object.keys(format).length !== 1 || format.type !== 'json_object') return 'REQUEST_FORMAT_INVALID'
  const messages = body.messages
  if (!Array.isArray(messages) || messages.length !== 2) return 'REQUEST_MESSAGES_INVALID'
  for (const message of messages) {
    if (!isPlain(message) || Object.keys(message).length !== 2) return 'REQUEST_MESSAGES_INVALID'
    if (typeof message.role !== 'string' || typeof message.content !== 'string') return 'REQUEST_MESSAGES_INVALID'
  }
  if (messages[0].role !== 'system' || messages[1].role !== 'user') return 'REQUEST_MESSAGES_INVALID'
  if (sha256(messages[0].content) !== hashes.systemHash) return 'SYSTEM_DIGEST_MISMATCH'
  if (sha256(messages[1].content) !== hashes.userHash) return 'USER_DIGEST_MISMATCH'
  return null
}

export function toOllama(body, hashes) {
  const code = checkRequestBody(body, hashes)
  if (code !== null) throw fixedError(code)
  return {
    model: MODEL,
    messages: body.messages.map(message => ({ role: message.role, content: message.content })),
    stream: false,
    format: 'json',
    think: false,
    keep_alive: 0,
    options: { temperature: 0, num_ctx: 4096, num_predict: 512, num_thread: 2 },
  }
}

export function fromOllama(response) {
  if (!isPlain(response)) throw fixedError('PROVIDER_RESPONSE_INVALID')
  if (response.model !== MODEL) throw fixedError('PROVIDER_MODEL_MISMATCH')
  if (response.done !== true || response.done_reason !== 'stop') throw fixedError('PROVIDER_NOT_DONE')
  if (!Number.isSafeInteger(response.eval_count) || response.eval_count <= 0) throw fixedError('PROVIDER_EVAL_COUNT_INVALID')
  const message = response.message
  if (!isPlain(message) || message.role !== 'assistant') throw fixedError('PROVIDER_ROLE_INVALID')
  if (message.tool_calls !== undefined && (!Array.isArray(message.tool_calls) || message.tool_calls.length > 0)) {
    throw fixedError('PROVIDER_TOOL_CALL_REJECTED')
  }
  const content = message.content
  if (typeof content !== 'string' || content.trim() === '') throw fixedError('PROVIDER_CONTENT_EMPTY')
  let parsed
  try { parsed = JSON.parse(content) } catch { throw fixedError('PROVIDER_CONTENT_NOT_JSON') }
  if (!isPlain(parsed)) throw fixedError('PROVIDER_CONTENT_NOT_OBJECT')
  // 只映射原文，业务判断留给 C84。
  return {
    model: MODEL,
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
  }
}

export function checkSynthesisResult(result) {
  if (!isPlain(result)) return 'SYNTHESIS_RESULT_INVALID'
  if (result.status !== 'available') return 'SYNTHESIS_NOT_AVAILABLE'
  if (result.source !== 'llm') return 'SYNTHESIS_NOT_LLM'
  if (result.provider !== 'openai_compatible') return 'SYNTHESIS_PROVIDER_MISMATCH'
  if (result.model !== MODEL) return 'SYNTHESIS_MODEL_MISMATCH'
  if (result.failureCode !== null) return 'SYNTHESIS_FAILURE_REPORTED'
  if (result.attempted !== true) return 'SYNTHESIS_NOT_ATTEMPTED'
  const attempts = result.providerAttempts
  if (result.attemptCount !== 1 || !Array.isArray(attempts) || attempts.length !== 1) return 'SYNTHESIS_ATTEMPT_COUNT'
  const attempt = attempts[0]
  if (!isPlain(attempt) || attempt.outcome !== 'succeeded' || attempt.failureCode !== null
    || attempt.httpStatus !== 200 || attempt.provider !== 'openai_compatible' || attempt.model !== MODEL) {
    return 'SYNTHESIS_ATTEMPT_INVALID'
  }
  return null
}

export async function withLocalSummary(hashes, invoke) {
  if (arguments.length !== 2) return { ok: false, code: 'INVALID_ARGUMENT' }
  return runBridge(hashes, invoke, false, process.env.FAMS_PROBE_LOCAL_TOKEN)
}

// Terminal negative control. No provider request is constructed in this path.
export async function checkLocalPayload(invoke) {
  return runBridge(neutralPins, invoke, true)
}

export async function checkDraftPayload(invoke, checkOnly = true, mode = true) {
  if ((mode !== true && mode !== fullDraft) || typeof checkOnly !== 'boolean') return {ok:false, code:'INVALID_ARGUMENT'}
  const pins = {systemHash:neutralPins.systemHash, userHash:mode === fullDraft ? fullDraft.userHash : draftHash}
  return runBridge(pins, invoke, checkOnly, process.env.FAMS_PROBE_LOCAL_TOKEN, mode)
}

async function runBridge(hashes, invoke, checkOnly, providerToken, draft = false) {
  if (checkHashes(hashes) !== null || typeof invoke !== 'function') return { ok: false, code: 'INVALID_ARGUMENT' }
  if (process.platform !== 'win32') return { ok: false, code: 'PLATFORM_NOT_SUPPORTED' }

  const pins = Object.freeze({systemHash: hashes.systemHash, userHash: hashes.userHash})
  if (pins.systemHash !== neutralPins.systemHash || pins.userHash !== (draft === fullDraft ? fullDraft.userHash : draft ? draftHash : neutralPins.userHash)) {
    return { ok: false, code: 'UNREVIEWED_INPUT' }
  }
  const token = crypto.randomBytes(32).toString('hex')
  const sockets = new Set()
  const outbound = new Set()
  let requestCount = 0
  let providerCalls = 0
  let failure = null
  let rawDraft = null
  let tokens = null
  const held = draft ? 'DRAFT_PAYLOAD_HELD' : 'NEUTRAL_PAYLOAD_HELD'
  let contentHash = null
  let port = 0
  const record = code => { if (failure === null) failure = code }

  const server = http.createServer({ requestTimeout: 5000, headersTimeout: 5000 })
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)) })
  server.on('clientError', (error, socket) => { record('REQUEST_REJECTED'); socket.destroy() })

  const forward = ({options,payload}, res) => {
    if (failure !== null || res.destroyed) { res.destroy(); return }
    providerCalls += 1
    const request = http.request(options, response => {
      if (response.statusCode !== 200) {
        record('PROVIDER_STATUS_INVALID')
        response.destroy()
        request.destroy()
        res.destroy()
        return
      }
      const parts = []
      let received = 0
      let overflow = false
      response.on('data', chunk => {
        if (overflow) return
        received += chunk.length
        if (received > MAX_RESPONSE_BYTES) {
          overflow = true
          record('PROVIDER_RESPONSE_TOO_LARGE')
          response.destroy()
          request.destroy()
          res.destroy()
          return
        }
        parts.push(chunk)
      })
      response.on('error', () => { record('PROVIDER_RESPONSE_INVALID'); res.destroy() })
      response.on('end', () => {
        if (overflow) return
        let parsed
        try { parsed = JSON.parse(Buffer.concat(parts).toString('utf8')) }
        catch { record('PROVIDER_RESPONSE_INVALID'); res.destroy(); return }
        let mapped
        try { mapped = nativeCompletion(parsed, draft) }
        catch (error) {
          record(/^(?:NATIVE_RESPONSE_[A-Z_]+|DRAFT_ROOM_INVALID)$/.test(error.code) ? error.code : 'PROVIDER_RESPONSE_INVALID')
          res.destroy()
          return
        }
        if (draft) {
          const content = mapped.choices[0].message.content
          const problem = draft === fullDraft ? referenceAudit(fullDraft.expected, content)
            : auditCode(expectedDraft, content)
          if (problem !== null) {
            record(problem)
            res.destroy()
            return
          }
          rawDraft = JSON.parse(content)
          tokens = {prompt:parsed.usage.prompt_tokens, completion:parsed.usage.completion_tokens}
        }
        contentHash = sha256(mapped.choices[0].message.content)
        const out = Buffer.from(JSON.stringify(mapped), 'utf8')
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': String(out.length) })
        res.end(out)
      })
    })
    const deadline = setTimeout(() => {
      record('PROVIDER_TIMEOUT')
      request.destroy()
      res.destroy()
    }, PROVIDER_TIMEOUT_MS)
    res.once('close', () => {
      if (!res.writableFinished) { record('CLIENT_REQUEST_ABORTED'); request.destroy() }
    })
    request.on('error', () => { record('PROVIDER_CALL_FAILED'); res.destroy() })
    outbound.add(request)
    request.on('close', () => { clearTimeout(deadline); outbound.delete(request) })
    request.end(payload)
  }

  server.on('request', (req, res) => {
    requestCount += 1
    const reject = code => {
      record(code)
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end('{"error":"local_summary_rejected"}')
    }
    if (requestCount > 1) { reject('DUPLICATE_REQUEST'); return }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { reject('REQUEST_REJECTED'); return }
    if (req.socket.remoteAddress !== LOOPBACK) { reject('REQUEST_REJECTED'); return }
    if (req.headers.host !== LOOPBACK + ':' + port) { reject('REQUEST_REJECTED'); return }
    if (!contentTypeOk(req.headers['content-type'])) { reject('REQUEST_CONTENT_TYPE'); return }
    if (req.headersDistinct.authorization?.length !== 1 ||
        !safeEqual(req.headers.authorization, 'Bearer ' + token)) { reject('REQUEST_UNAUTHORIZED'); return }
    const chunks = []
    let size = 0
    let aborted = false
    req.on('data', chunk => {
      if (aborted) return
      size += chunk.length
      if (size > MAX_REQUEST_BYTES) {
        aborted = true
        record('REQUEST_TOO_LARGE')
        req.destroy()
        res.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('error', () => { if (!aborted) { aborted = true; record('CLIENT_REQUEST_ABORTED') } })
    req.on('end', () => {
      if (aborted) return
      let body
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
      catch { reject('REQUEST_FORMAT_INVALID'); return }
      const code = checkRequestBody(body,pins)
      if (code) { reject(code); return }
      if (checkOnly) { reject(held); return }
      try { forward(nativeOptions(body,providerToken,draft), res) }
      catch { reject('NATIVE_REQUEST_INVALID') }
    })
  })

  try {
    await new Promise((resolve, reject) => {
      const onError = () => reject(fixedError('LISTEN_FAILED'))
      server.once('error', onError)
      server.listen(0, LOOPBACK, () => { server.removeListener('error', onError); resolve() })
    })
    port = server.address().port
  } catch { return { ok: false, code: 'LISTEN_FAILED' } }

  server.on('error', () => record('LISTENER_FAILED'))
  let timer = null
  const startedAt = performance.now()
  let result = null
  try {
    result = await Promise.race([
      invoke({ baseUrl: 'http://' + LOOPBACK + ':' + port + '/v1', apiKey: token, model: MODEL }),
      new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(fixedError('TIMEOUT')), TOTAL_TIMEOUT_MS)
      }),
    ])
  } catch (error) {
    record(codeOf(error, 'CALLBACK_FAILED'))
  }
  const elapsedMs = Math.max(0, Math.round(performance.now() - startedAt))

  // 失败也必须主动关闭所有连接及监听，并终止本脚本发出的 HTTP。
  if (timer !== null) clearTimeout(timer)
  for (const socket of sockets) socket.destroy()
  for (const request of outbound) request.destroy()
  if (typeof server.closeAllConnections === 'function') server.closeAllConnections()
  await new Promise(resolve => {
    const guard = setTimeout(() => { record('CLOSE_TIMEOUT'); resolve() }, 2000)
    server.close(error => {
      clearTimeout(guard)
      if (error) record('CLOSE_FAILED')
      resolve()
    })
  })

  if (failure === held && (requestCount !== 1 || providerCalls !== 0 || server.listening)) {
    return { ok:false, code:'NEGATIVE_CONTROL_FAILED' }
  }
  if (failure !== null) return { ok: false, code: failure }
  if (requestCount !== 1) return { ok: false, code: 'REQUEST_COUNT_INVALID' }
  if (providerCalls !== 1) return { ok: false, code: 'PROVIDER_CALL_COUNT_INVALID' }
  if (contentHash === null) return { ok: false, code: 'NO_INFERENCE' }
  const resultCode = checkSynthesisResult(result)
  if (resultCode !== null) return { ok: false, code: resultCode }
  if (draft) {
    const {headline, overview, attentionSummaries, orderExplanations} = result
    if (!rawDraft || !isDeepStrictEqual(rawDraft, {headline, overview, attentionSummaries, orderExplanations})) {
      return {ok:false, code:'DRAFT_SOURCE_MISMATCH'}
    }
  }
  return { ok: true, requestCount: 1, providerCalls: 1, contentHash, elapsedMs, ...(draft ? {tokens} : {}) }
}
