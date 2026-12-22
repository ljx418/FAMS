// position-tab.test.mjs: P35：只用假事件驱动外壳控制器；结构反例，不联网不执行，不是实测。
import test from 'node:test'
import assert from 'node:assert/strict'
import { positionTab } from './position-tab.mjs'
const DOC = 'http://localhost:3000/positions'
const scope = { allowed: (req) => req.url === DOC || req.url.startsWith('http://localhost:3000/assets/'), staticMatch: () => true }
const expected = () => ({ principalId: 'default', accountId: 'alipay', accountGroup: 'alipay', snapshotId: 'snap-1' })
const harness = (specs) => {
  const seen = { continued: 0, aborted: 0 }
  const frame = { url: () => DOC }
  const noDom = () => { throw new Error('NO_DOM') }
  const page = { setDefaultTimeout: () => {}, on: () => {}, mainFrame: () => frame, context: () => ctx, locator: noDom, getByRole: noDom, screenshot: async () => { throw new Error('NO_DOM') }, goto: async () => { throw new Error('NO_PAGE') }, waitForLoadState: async () => {}, close: async () => {} }
  const ctx = {
    cookies: async () => [],
    newPage: async () => page,
    route: async (pattern, handler) => {
      for (const spec of specs) {
        const route = {
          request: () => ({ url: () => spec.url, method: () => spec.method || 'GET', resourceType: () => spec.resourceType || 'document', frame: () => spec.frame || frame, redirectedFrom: () => spec.redirectedFrom || null, postData: () => spec.postData || null, allHeaders: async () => spec.headers || {} }),
          continue: async () => { seen.continued += 1; if (spec.continueThrows) throw new Error('CONTINUE_FAILED') },
          abort: async () => { seen.aborted += 1 },
        }
        await handler(route)
      }
    },
    close: async () => {},
  }
  return { browser: { newContext: async () => ctx }, seen }
}
const codeOf = async (fn) => {
  try { await fn() } catch (error) {
    assert.equal(error.message, error.code)
    assert.match(error.code, /^(WIRE|PAGE|TAB)_[A-Z0-9_]+$/)
    return error.code
  }
  return 'NO_ERROR'
}
const run = async (specs, width) => {
  const h = harness(specs)
  const code = await codeOf(() => positionTab(h.browser, expected(), scope, width || 1440))
  return { code, seen: h.seen }
}

test('外源请求被拒并使全局验收失败', async () => {
  const out = await run([{ url: 'http://evil.example/steal.js', resourceType: 'script' }])
  assert.equal(out.seen.aborted, 1)
  assert.equal(out.seen.continued, 0)
  assert.equal(out.code, 'TAB_SHELL_REJECTED')
})

test('冒名头被拒', async () => {
  for (const headers of [{ authorization: 'Bearer x' }, { cookie: 'a=1' }, { 'x-user-id': '1' }, { 'x-forwarded-for': '1.2.3.4' }, { 'x-fams-local': '1' }]) {
    const out = await run([{ url: DOC, headers }])
    assert.equal(out.seen.aborted, 1)
    assert.equal(out.seen.continued, 0)
    assert.equal(out.code, 'TAB_SHELL_REJECTED')
  }
})

test('意外 API 与非主框架被拒', async () => {
  const cases = [{ url: 'http://localhost:4000/api/v1/positions', resourceType: 'fetch' }, { url: 'http://localhost:3000/api/v1/other', resourceType: 'fetch' }, { url: DOC, frame: { url: () => DOC } }, { url: DOC, method: 'POST', postData: '{}' }, { url: DOC, redirectedFrom: {} }]
  for (const spec of cases) {
    const out = await run([spec])
    assert.equal(out.seen.aborted, 1)
    assert.equal(out.code, 'TAB_SHELL_REJECTED')
  }
})

test('路由失败保留固定码', async () => {
  const out = await run([{ url: DOC, continueThrows: true }])
  assert.equal(out.seen.continued, 1)
  assert.equal(out.code, 'TAB_ROUTE_FAILED')
})

test('壳文档放行后遇外源即失败', async () => {
  const out = await run([{ url: DOC }, { url: 'http://evil.example/x.js', resourceType: 'script' }])
  assert.equal(out.seen.continued, 1)
  assert.equal(out.seen.aborted, 1)
  assert.equal(out.code, 'TAB_SHELL_REJECTED')
})

test('参数非法抛固定码', async () => {
  const h = harness([])
  assert.equal(await codeOf(() => positionTab(h.browser, expected(), scope, 1024)), 'TAB_WIDTH_UNSUPPORTED')
  assert.equal(await codeOf(() => positionTab(h.browser, { accountId: 'hk_us' }, scope, 1440)), 'TAB_ACCOUNT_UNSUPPORTED')
  assert.equal(await codeOf(() => positionTab(h.browser, expected(), {}, 390)), 'TAB_SCOPE_INVALID')
})
