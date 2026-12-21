// Only the existing Alipay transition route changes. Both transformations pin their inputs and outputs.
// The handler check is structural; joint compilation also pins both complete JS digests.
import { createHash } from 'node:crypto'

export const TARGET = 'C/backend/src/routes/position.ts'
export const BEFORE = 'd13e122b9bce643b427926482b3cd7e0ddc22e2931bfdd217c7bd338365a1460'
export const AFTER = '68527786fed4fa37ba519090af8532ad7f8bf9013beaf3a4184a0cd1007b66fb'
export const TEST_BEFORE = '034d7c52d4e13a83b2bbb4ebd70d4e0dfc50c90c3a5ad6a492b38cab8195bdeb'
export const TEST_AFTER = 'cc6dee47bc9b86fcd6bfe6a0c064b281ec02f58aafc9d0f5a3f19d692e7954ac'

// 只在这四个精确 message 上标 409；相近写法（前后缀、大小写、包含关系）一律不算。
export const CONFLICT_CODES = [
  'ALIPAY_ANALYSIS_CAPTURE_CHANGED',
  'ALIPAY_ANALYSIS_RISK_CHANGED',
  'ALIPAY_ANALYSIS_INPUT_CHANGED',
  'ALIPAY_ANALYSIS_CONFLICT',
]

const ALREADY_PATCHED_MARK = 'return await analyzeTransition(request.body)'
const ROUTE_MARKER = 'allocation-plan/default/review'
const ROUTE_PATH = '/allocation-plan/default/review'
const IMPORT_PATH = '../services/review/alipayTransitionAnalysis.js'
const QUOTES = '\u0027"\u0060'

const SOURCE_FIND = `  app.post('/allocation-plan/default/review', async (request) => {
    const { analyzeTransition } = await import('../services/review/alipayTransitionAnalysis.js')
    return analyzeTransition(request.body)
  })`
const SOURCE_REPLACE = `  app.post('/allocation-plan/default/review', async (request) => {
    const { analyzeTransition } = await import('../services/review/alipayTransitionAnalysis.js')
    try {
      return await analyzeTransition(request.body)
    } catch (error) {
      // Only the four refusals the analysis service states explicitly are conflicts for this route;
      // every other error keeps its own status and reaches the error middleware unchanged.
      if (error instanceof Error && ['ALIPAY_ANALYSIS_CAPTURE_CHANGED', 'ALIPAY_ANALYSIS_RISK_CHANGED',
        'ALIPAY_ANALYSIS_INPUT_CHANGED', 'ALIPAY_ANALYSIS_CONFLICT'].includes(error.message)) {
        Object.assign(error, { statusCode: 409 })
      }
      throw error
    }
  })`
const TEST_IMPORT_ANCHOR = "import { positionRoutes } from '../src/routes/position.js'"
const TEST_IMPORT_ADDITION = "import { errorHandler } from '../src/middleware/errorHandler.js'"
const TEST_APP_ANCHOR = '  const app = Fastify()'
const TEST_APP_ADDITION = '  app.setErrorHandler(errorHandler)'

const TEST_REFUSAL_FIND = `  const wrongDigest = await post({ ...body, portfolioSha256: sha('other-portfolio-capture') })
  assert.notEqual(wrongDigest.statusCode, 200)
  assert.match(wrongDigest.body, /ALIPAY_ANALYSIS_CAPTURE_CHANGED/)
  const wrongReceipt = await post({ ...body, receipts: [{ index: 0, day: '2000-01-01' }] })
  assert.notEqual(wrongReceipt.statusCode, 200)
  assert.match(wrongReceipt.body, /ALIPAY_NET_RECEIPT_REQUIRED/)
  const crossAccount = await post({ ...body, userId: 'other-account' })
  assert.equal(crossAccount.statusCode, 403)
  assert.match(crossAccount.body, /POSITION_LOCAL_PRINCIPAL_REQUIRED/)
  assert.deepEqual(await effects(), after)`
const TEST_REFUSAL_REPLACE = `  const wrongDigest = await post({ ...body, portfolioSha256: sha('other-portfolio-capture') })
  assert.notEqual(wrongDigest.statusCode, 200)
  assert.equal(wrongDigest.statusCode, 409, wrongDigest.body)
  assert.match(wrongDigest.body, /ALIPAY_ANALYSIS_CAPTURE_CHANGED/)
  assert.equal((wrongDigest.json() as { code?: string }).code, 'CONFLICT')
  const wrongReceipt = await post({ ...body, receipts: [{ index: 0, day: '2000-01-01' }] })
  assert.notEqual(wrongReceipt.statusCode, 200)
  assert.equal(wrongReceipt.statusCode, 400, wrongReceipt.body)
  assert.match(wrongReceipt.body, /ALIPAY_NET_RECEIPT_REQUIRED/)
  assert.equal((wrongReceipt.json() as { code?: string }).code, 'BUSINESS_RULE_FAILED')
  const crossAccount = await post({ ...body, userId: 'other-account' })
  assert.equal(crossAccount.statusCode, 403)
  assert.match(crossAccount.body, /POSITION_LOCAL_PRINCIPAL_REQUIRED/)
  assert.deepEqual(await effects(), after)
  // 拒绝之后再正确重入：仍复用同一 operationId/reviewId，不新增任何行。
  const reentry = await post(body)
  assert.equal(reentry.statusCode, 200, reentry.body)
  const reentered = reentry.json() as { operationId: string; reviewId: string; reused: boolean }
  assert.equal(reentered.reused, true)
  assert.equal(reentered.operationId, created.operationId)
  assert.equal(reentered.reviewId, created.reviewId)
  assert.deepEqual(await effects(), after)`

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex')

function requireText(text, label) {
  if (typeof text !== 'string' || text.length === 0) throw new Error(label + ': 需要非空文本')
}

function locateBlock(lines, block, label) {
  const wanted = block.split('\n')
  const hits = []
  for (let index = 0; index + wanted.length <= lines.length; index += 1) {
    let matched = true
    for (let offset = 0; offset < wanted.length; offset += 1) {
      if (lines[index + offset] !== wanted[offset]) { matched = false; break }
    }
    if (matched) hits.push(index)
  }
  if (hits.length === 0) throw new Error(label + ': 锚点缺失')
  if (hits.length > 1) throw new Error(label + ': 锚点不唯一（' + hits.length + ' 处）')
  return hits[0]
}

function replaceBlock(text, find, replacement, label) {
  const lines = text.split('\n')
  const index = locateBlock(lines, find, label)
  lines.splice(index, find.split('\n').length, ...replacement.split('\n'))
  return lines.join('\n')
}

function insertAfterLine(text, line, addition, label) {
  const lines = text.split('\n')
  const hits = []
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index] === line) hits.push(index)
  }
  if (hits.length === 0) throw new Error(label + ': 锚点缺失')
  if (hits.length > 1) throw new Error(label + ': 锚点不唯一（' + hits.length + ' 处）')
  lines.splice(hits[0] + 1, 0, ...addition.split('\n'))
  return lines.join('\n')
}

export function buildSourcePatch(text) {
  requireText(text, 'buildSourcePatch')
  return replaceBlock(text, SOURCE_FIND, SOURCE_REPLACE, '源码目标路由')
}

export function buildTestPatch(text) {
  requireText(text, 'buildTestPatch')
  let patched = insertAfterLine(text, TEST_IMPORT_ANCHOR, TEST_IMPORT_ADDITION, '测试 import')
  patched = insertAfterLine(patched, TEST_APP_ANCHOR, TEST_APP_ADDITION, '测试 app 装配')
  return replaceBlock(patched, TEST_REFUSAL_FIND, TEST_REFUSAL_REPLACE, '测试拒绝块')
}

export function patchSource(text) {
  requireText(text, 'patchSource')
  const digest = sha256(text)
  if (digest !== BEFORE) {
    const hint = text.includes(ALREADY_PATCHED_MARK) ? '（文本疑似已是修订后形态，禁止重复修订）' : ''
    throw new Error('patchSource: 原 SHA 不符，期望 ' + BEFORE + '，实际 ' + digest + hint)
  }
  const patched = buildSourcePatch(text)
  const after = sha256(patched)
  if (after !== AFTER) throw new Error('patchSource: 修后 SHA 不符，期望 ' + AFTER + '，实际 ' + after)
  return patched
}

export function patchTest(text) {
  requireText(text, 'patchTest')
  const digest = sha256(text)
  if (digest !== TEST_BEFORE) {
    const hint = text.includes(TEST_APP_ADDITION) ? '（文本疑似已是修订后形态，禁止重复修订）' : ''
    throw new Error('patchTest: 原 SHA 不符，期望 ' + TEST_BEFORE + '，实际 ' + digest + hint)
  }
  const patched = buildTestPatch(text)
  const after = sha256(patched)
  if (after !== TEST_AFTER) throw new Error('patchTest: 修后 SHA 不符，期望 ' + TEST_AFTER + '，实际 ' + after)
  return patched
}

// 目标 handler 区域：按路由标记回溯到其完整字面量，再按花括号配对取出；不依赖旧版 dist 的字节形状。
export function targetHandlerRegion(text) {
  if (typeof text !== 'string' || text.length === 0) return null
  const marker = text.indexOf(ROUTE_MARKER)
  if (marker === -1) return null
  if (text.indexOf(ROUTE_MARKER, marker + 1) !== -1) return null
  let start = marker
  while (start > 0 && !QUOTES.includes(text[start - 1])) start -= 1
  if (start > 0) start -= 1
  const arrow = text.indexOf('=>', start)
  if (arrow === -1) return null
  const open = text.indexOf('{', arrow)
  if (open === -1) return null
  let depth = 0
  for (let index = open; index < text.length; index += 1) {
    const char = text[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return { start, end: index + 1, text: text.slice(start, index + 1) }
    }
  }
  return null
}

const shape = (text) => text.replace(/\s+/g, '').replace(/['"\u0060]/g, '')

// 区域内允许出现的字符串字面量：路由路径、动态 import 路径与四个精确错误码，不多不少。
function stringLiterals(text) {
  const found = []
  const pattern = /'([^'\\]*)'|"([^"\\]*)"|\u0060([^\u0060\\]*)\u0060/g
  let match = pattern.exec(text)
  while (match !== null) {
    found.push(match[1] ?? match[2] ?? match[3])
    match = pattern.exec(text)
  }
  return found
}

function handlerShapeOk(before, after) {
  const from = shape(before)
  const to = shape(after)
  if (!from.includes('returnanalyzeTransition(request.body)')) return false
  if (from.includes('try{') || from.includes('catch(') || from.includes('statusCode')) return false
  if (!to.includes('const{analyzeTransition}=awaitimport(' + IMPORT_PATH + ')')) return false
  if (!to.includes('returnawaitanalyzeTransition(request.body)')) return false
  if (!to.includes('catch(') || !to.includes('throw')) return false
  if (!to.includes('statusCode') || !to.includes('409')) return false
  if (!to.includes('instanceofError') || !to.includes('.includes(error.message)')) return false
  const allowed = new Set([ROUTE_PATH, IMPORT_PATH, ...CONFLICT_CODES])
  const literals = stringLiterals(after)
  if (literals.length !== allowed.size) return false
  for (const literal of literals) {
    if (!allowed.has(literal)) return false
  }
  for (const code of CONFLICT_CODES) {
    if (literals.filter(literal => literal === code).length !== 1) return false
  }
  // 交回原错误中间件：handler 内不得自行回包，也不得吞错。
  if (to.includes('reply.code(') || to.includes('reply.status(') || to.includes('reply.send(')) return false
  if (to.includes('returnundefined') || to.includes('returnnull') || to.includes('return{}')) return false
  return true
}

// 锁「除目标 handler 一处外其余字节不变」：区域外逐字节相等，区域内必须恰是本次修订的形状。
export function onlyArgumentChanged(beforeJs, afterJs) {
  const before = targetHandlerRegion(beforeJs)
  const after = targetHandlerRegion(afterJs)
  if (!before || !after) return false
  const mask = (text, region) => text.slice(0, region.start) + '<TARGET_HANDLER>' + text.slice(region.end)
  if (mask(beforeJs, before) !== mask(afterJs, after)) return false
  return handlerShapeOk(before.text, after.text)
}
