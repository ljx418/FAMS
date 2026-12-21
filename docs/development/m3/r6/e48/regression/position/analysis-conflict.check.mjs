// 只用 Node 内存与复建目录只读原件：不编译、不跑产品、不碰数据库、不联网。
//   node --test analysis-conflict.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { createHash } from 'node:crypto'
import {
  AFTER, BEFORE, CONFLICT_CODES, TARGET, TEST_AFTER, TEST_BEFORE,
  buildSourcePatch, buildTestPatch, onlyArgumentChanged, patchSource, patchTest, targetHandlerRegion,
} from './analysis-conflict.mjs'

const base = process.env.FAMS_R6_RESTORED
assert(base && isAbsolute(base), 'Set FAMS_R6_RESTORED to the absolute offline candidate root')
const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex')

const candidate = readFileSync(join(base, TARGET), 'utf8')
const frozen = readFileSync(new URL('./r6alipayAnalysis.test.ts', import.meta.url), 'utf8')
const patched = patchSource(candidate)
const patchedTest = patchTest(frozen)

function catchBodyOf(text) {
  const region = targetHandlerRegion(text)
  assert.ok(region, 'TARGET_REGION_MISSING')
  const handler = region.text
  const start = handler.indexOf('catch (error) {')
  assert.ok(start !== -1, 'CATCH_MISSING')
  const open = handler.indexOf('{', start)
  let depth = 0
  for (let index = open; index < handler.length; index += 1) {
    if (handler[index] === '{') depth += 1
    else if (handler[index] === '}') {
      depth -= 1
      if (depth === 0) return handler.slice(open + 1, index)
    }
  }
  throw new Error('CATCH_BODY_UNBALANCED')
}

const emittedCatch = new Function('error', catchBodyOf(patched))
const attempt = (error) => {
  try {
    emittedCatch(error)
    return { thrown: false, value: error }
  } catch (thrown) {
    return { thrown: true, value: thrown }
  }
}

const countOf = (text, needle) => text.split(needle).length - 1
const lineCounts = (text) => {
  const counts = new Map()
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    counts.set(line, (counts.get(line) ?? 0) + 1)
  }
  return counts
}

test('源修订：精确原 SHA、唯一定位、修后固定 SHA，且只有目标 handler 变化', () => {
  assert.equal(TARGET, 'C/backend/src/routes/position.ts')
  assert.equal(sha256(candidate), BEFORE)
  assert.equal(sha256(patched), AFTER)
  assert.equal(onlyArgumentChanged(candidate, patched), true)
  const region = targetHandlerRegion(patched)
  assert.ok(region)
  assert.ok(region.text.includes('return await analyzeTransition(request.body)'))
  assert.ok(region.text.includes('Object.assign(error, { statusCode: 409 })'))
  assert.equal(countOf(patched, "app.post('/allocation-plan/default/review'"), 1)
  // 不碰全局处理器、其他路由与新增入口：目标区域之外逐字节相同，且全文没有引入 errorHandler/setErrorHandler。
  assert.equal(countOf(patched, 'setErrorHandler'), 0)
  assert.equal(countOf(patched, 'errorHandler'), 0)
  assert.equal(countOf(patched, 'ALIPAY_STRATEGY_TRANSITION_NOT_AVAILABLE'), 1)
  assert.equal(countOf(patched, 'POSITION_LOCAL_PRINCIPAL_REQUIRED'), 1)
  assert.equal(patched.length > candidate.length, true)
})

test('源修订：篡改、重复修订与锚点不唯一都被拒绝', () => {
  assert.throws(() => patchSource(candidate + '\n'), /原 SHA 不符/)
  assert.throws(() => patchSource(candidate.replace("const localUser = 'default'", "const localUser = 'other'")), /原 SHA 不符/)
  assert.throws(() => patchSource(patched), /原 SHA 不符/)
  assert.throws(() => patchSource(patched), /禁止重复修订/)
  assert.throws(() => patchSource(''), /需要非空文本/)
  assert.throws(() => patchSource(undefined), /需要非空文本/)
  const lines = candidate.split('\n')
  const start = lines.findIndex(line => line.includes("app.post('/allocation-plan/default/review'"))
  assert.ok(start !== -1)
  const block = lines.slice(start, start + 4)
  const duplicated = [...lines.slice(0, start), ...block, ...lines.slice(start)].join('\n')
  const removed = [...lines.slice(0, start), ...lines.slice(start + 4)].join('\n')
  assert.throws(() => buildSourcePatch(duplicated), /锚点不唯一/)
  assert.throws(() => buildSourcePatch(removed), /锚点缺失/)
})

test('发出的 catch：只有四个精确错误标 409 并原样抛出，未知与相近错误一律不动', () => {
  assert.deepEqual(CONFLICT_CODES, [
    'ALIPAY_ANALYSIS_CAPTURE_CHANGED',
    'ALIPAY_ANALYSIS_RISK_CHANGED',
    'ALIPAY_ANALYSIS_INPUT_CHANGED',
    'ALIPAY_ANALYSIS_CONFLICT',
  ])
  for (const code of CONFLICT_CODES) {
    const error = new Error(code)
    const result = attempt(error)
    assert.equal(result.thrown, true, code)
    assert.equal(result.value, error, code)
    assert.equal(error.statusCode, 409, code)
  }
  const untouched = [
    'ALIPAY_NET_RECEIPT_REQUIRED',
    'ALIPAY_ANALYSIS_HISTORY_REQUIRED',
    'not found',
    'boom',
    '',
  ]
  for (const message of untouched) {
    const error = new Error(message)
    const result = attempt(error)
    assert.equal(result.thrown, true, message)
    assert.equal(result.value, error, message)
    assert.equal(error.statusCode, undefined, message)
  }
  const similar = [
    'ALIPAY_ANALYSIS_CAPTURE_CHANGED_EXTRA',
    'ALIPAY_ANALYSIS_CAPTURE_CHANGED ',
    ' ALIPAY_ANALYSIS_CONFLICT',
    'alipay_analysis_conflict',
    'Alipay_Analysis_Conflict',
    'ALIPAY_ANALYSIS_CONFLICTED',
    'prefix:ALIPAY_ANALYSIS_RISK_CHANGED',
    'ALIPAY_ANALYSIS_INPUT_CHANGED:detail',
    'ALIPAY_ANALYSIS_CAPTURE_CHANGED\n',
  ]
  for (const message of similar) {
    const error = new Error(message)
    const result = attempt(error)
    assert.equal(result.thrown, true, message)
    assert.equal(result.value, error, message)
    assert.equal(error.statusCode, undefined, message)
  }
  // 非 Error 抛出物原样抛出，不被包装。
  const text = 'ALIPAY_ANALYSIS_CONFLICT'
  const result = attempt(text)
  assert.equal(result.thrown, true)
  assert.equal(result.value, text)
  // 服务抛出的就是裸 Error；即使已带状态，四码仍按本次修订标为 409。
  const preset = Object.assign(new Error('ALIPAY_ANALYSIS_CONFLICT'), { statusCode: 500 })
  assert.equal(attempt(preset).thrown, true)
  assert.equal(preset.statusCode, 409)
  // catch 体内不自行回包、不吞错。
  const body = catchBodyOf(patched)
  assert.equal(/reply\./.test(body), false)
  assert.equal(/return\s/.test(body), false)
  assert.equal(/throw\s+error/.test(body), true)
})

test('onlyArgumentChanged：区域外逐字节不变，区域内必须恰是本次修订的形状', () => {
  assert.equal(onlyArgumentChanged(candidate, patched), true)
  assert.equal(onlyArgumentChanged(candidate, candidate), false)
  assert.equal(onlyArgumentChanged(candidate, patched.replace("const localUser = 'default'", "const localUser = 'other'")), false)
  assert.equal(onlyArgumentChanged(candidate, patched.replace('      throw error\n', '      return undefined\n')), false)
  assert.equal(onlyArgumentChanged(candidate, patched.replace('      throw error\n', "      return reply.code(409).send({ error: 'x' })\n")), false)
  const widened = patched.replace("'ALIPAY_ANALYSIS_CONFLICT']",
    "'ALIPAY_ANALYSIS_CONFLICT', 'ALIPAY_NET_RECEIPT_REQUIRED']")
  assert.equal(onlyArgumentChanged(candidate, widened), false)
  const doubled = patched.replace("['ALIPAY_ANALYSIS_CAPTURE_CHANGED', 'ALIPAY_ANALYSIS_RISK_CHANGED',",
    "['ALIPAY_ANALYSIS_CAPTURE_CHANGED', 'ALIPAY_ANALYSIS_CAPTURE_CHANGED', 'ALIPAY_ANALYSIS_RISK_CHANGED',")
  assert.equal(onlyArgumentChanged(candidate, doubled), false)
  const unAwaited = patched.replace('      return await analyzeTransition(request.body)', '      return analyzeTransition(request.body)')
  assert.equal(onlyArgumentChanged(candidate, unAwaited), false)
  const noThrow = patched.replace('      throw error\n', '      void error\n')
  assert.equal(onlyArgumentChanged(candidate, noThrow), false)
  assert.equal(onlyArgumentChanged(candidate, patched.replace("app.post('/allocation-plan/default/review'", "app.post('/allocation-plan/default/other'")), false)
  assert.equal(onlyArgumentChanged(candidate, patched + patched.slice(patched.indexOf("app.post('/allocation-plan/default/review'"))), false)
  assert.equal(onlyArgumentChanged('', patched), false)
  assert.equal(onlyArgumentChanged(candidate, ''), false)
})

test('测试修订：只收原 r6alipayAnalysis.test.ts，保留全部断言，装配 errorHandler 并加精确拒绝与重入', () => {
  assert.equal(sha256(frozen), TEST_BEFORE)
  assert.equal(sha256(patchedTest), TEST_AFTER)
  assert.equal(countOf(patchedTest, "import { errorHandler } from '../src/middleware/errorHandler.js'"), 1)
  assert.equal(countOf(patchedTest, '  app.setErrorHandler(errorHandler)'), 1)
  assert.equal(countOf(patchedTest, "assert.equal(wrongDigest.statusCode, 409, wrongDigest.body)"), 1)
  assert.equal(countOf(patchedTest, "assert.equal((wrongDigest.json() as { code?: string }).code, 'CONFLICT')"), 1)
  assert.equal(countOf(patchedTest, "assert.equal(wrongReceipt.statusCode, 400, wrongReceipt.body)"), 1)
  assert.equal(countOf(patchedTest, "assert.equal((wrongReceipt.json() as { code?: string }).code, 'BUSINESS_RULE_FAILED')"), 1)
  assert.equal(countOf(patchedTest, 'assert.equal(crossAccount.statusCode, 403)'), 1)
  assert.equal(countOf(patchedTest, "assert.match(crossAccount.body, /POSITION_LOCAL_PRINCIPAL_REQUIRED/)"), 1)
  assert.equal(countOf(patchedTest, 'const reentry = await post(body)'), 1)
  assert.equal(countOf(patchedTest, 'assert.equal(reentered.reused, true)'), 1)
  // 原断言与原代码行一条不少：修订只做插入。
  const before = lineCounts(frozen)
  const after = lineCounts(patchedTest)
  for (const [line, count] of before) {
    assert.ok((after.get(line) ?? 0) >= count, 'MISSING_ORIGINAL_LINE: ' + line)
  }
  assert.equal(countOf(patchedTest, 'assert.') > countOf(frozen, 'assert.'), true)
  // 装配顺序：先建 app 再挂错误处理器，且在注册路由之前。
  const appIndex = patchedTest.indexOf('  const app = Fastify()')
  const handlerIndex = patchedTest.indexOf('  app.setErrorHandler(errorHandler)')
  const registerIndex = patchedTest.indexOf('await app.register(positionRoutes')
  assert.ok(appIndex !== -1 && handlerIndex > appIndex && registerIndex > handlerIndex)
})

test('测试修订：篡改、重复修订与锚点不唯一都被拒绝', () => {
  assert.throws(() => patchTest(frozen + '\n'), /原 SHA 不符/)
  assert.throws(() => patchTest(frozen.replace("const userId = 'default'", "const userId = 'other'")), /原 SHA 不符/)
  assert.throws(() => patchTest(patchedTest), /原 SHA 不符/)
  assert.throws(() => patchTest(patchedTest), /禁止重复修订/)
  assert.throws(() => patchTest(''), /需要非空文本/)
  const duplicatedImport = frozen.replace("import { positionRoutes } from '../src/routes/position.js'",
    "import { positionRoutes } from '../src/routes/position.js'\nimport { positionRoutes } from '../src/routes/position.js'")
  assert.throws(() => buildTestPatch(duplicatedImport), /锚点不唯一/)
  const missingApp = frozen.replace('  const app = Fastify()', '  const app = Fastify({})')
  assert.throws(() => buildTestPatch(missingApp), /锚点缺失/)
  const missingRefusal = frozen.replace("  const wrongDigest = await post({ ...body, portfolioSha256: sha('other-portfolio-capture') })", '  const wrongDigest = await post(body)')
  assert.throws(() => buildTestPatch(missingRefusal), /锚点缺失/)
})
