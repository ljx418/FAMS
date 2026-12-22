// session-selection.test.mjs
// 合成替身单测：有效、0 到 1、0 到多、持久 0、拒绝重复、超时、点击失败不重试、不泄漏。
import test from 'node:test'
import assert from 'node:assert/strict'
import { selectAccount, checkSelection } from './session-selection.mjs'

const fixedError = code => {
  const e = new Error(code)
  e.code = code
  e.fixed = true
  return e
}
const isFixed = e => Boolean(e) && e.fixed === true && typeof e.code === 'string'
const run = async (fn, code) => {
  try {
    return await fn()
  } catch (e) {
    throw isFixed(e) ? e : fixedError(code)
  }
}
const settle = p => p.then(() => null, e => e)

function harness(counts, opts) {
  const o = opts || {}
  const calls = { wait: 0, count: 0, click: 0, action: [], first: 0 }
  const chosen = {
    count: async () => {
      calls.count += 1
      return counts[Math.min(calls.count - 1, counts.length - 1)]
    },
    click: async () => {
      calls.click += 1
      if (o.clickError) throw o.clickError
    },
    first: () => {
      calls.first += 1
      throw new Error('must not touch first')
    }
  }
  const journey = { action: name => { calls.action.push(name) } }
  const waitVisible = async () => {
    calls.wait += 1
    const hit = o.waitErrors ? o.waitErrors[calls.wait - 1] : null
    if (hit) throw hit
  }
  return { chosen, journey, waitVisible, calls }
}

test('有效：唯一目标只点一次原 locator', async () => {
  const h = harness([1])
  assert.deepEqual(await selectAccount(h.chosen, h.journey, run, h.waitVisible), { samples: 1, zeroCount: 0 })
  assert.deepEqual(h.calls.action, ['select'])
  assert.equal(h.calls.click, 1)
  assert.equal(h.calls.first, 0)
  assert.equal(h.calls.wait, 1)
})

test('0 到 1：可见瞬间为空则重等，仍只点一次', async () => {
  const h = harness([0, 1])
  assert.deepEqual(await selectAccount(h.chosen, h.journey, run, h.waitVisible), { samples: 2, zeroCount: 1 })
  assert.equal(h.calls.wait, 2)
  assert.equal(h.calls.click, 1)
  assert.deepEqual(h.calls.action, ['select'])
})

test('0 到多：立即 PAGE_ACCOUNT_AMBIGUOUS', async () => {
  const h = harness([0, 2])
  const err = await settle(selectAccount(h.chosen, h.journey, run, h.waitVisible))
  assert.equal(err.code, 'PAGE_ACCOUNT_AMBIGUOUS')
  assert.equal(err.fixed, true)
  assert.deepEqual(h.calls.action, [])
  assert.equal(h.calls.click, 0)
})

test('持久 0：三次采样后 PAGE_ACCOUNT_DISAPPEARED', async () => {
  const h = harness([0])
  const err = await settle(selectAccount(h.chosen, h.journey, run, h.waitVisible))
  assert.equal(err.code, 'PAGE_ACCOUNT_DISAPPEARED')
  assert.equal(h.calls.wait, 3)
  assert.equal(h.calls.click, 0)
  assert.deepEqual(h.calls.action, [])
})

test('拒绝重复：首次即多于一个立即拒', async () => {
  const h = harness([2])
  const err = await settle(selectAccount(h.chosen, h.journey, run, h.waitVisible))
  assert.equal(err.code, 'PAGE_ACCOUNT_AMBIGUOUS')
  assert.equal(h.calls.wait, 1)
  assert.equal(h.calls.click, 0)
})

test('非法 count：PAGE_OPTION_LIST_INVALID', async () => {
  for (const bad of [1.5, -1, '1', null, NaN]) {
    const h = harness([bad])
    const err = await settle(selectAccount(h.chosen, h.journey, run, h.waitVisible))
    assert.equal(err.code, 'PAGE_OPTION_LIST_INVALID')
    assert.equal(err.fixed, true)
    assert.equal(h.calls.click, 0)
  }
})

test('超时：重等与计数的时限错误都不被吞', async () => {
  const a = harness([0, 1], { waitErrors: [null, fixedError('PAGE_TIMEOUT')] })
  const ea = await settle(selectAccount(a.chosen, a.journey, run, a.waitVisible))
  assert.equal(ea.code, 'PAGE_TIMEOUT')
  assert.equal(a.calls.click, 0)
  const b = harness([1])
  let n = 0
  const runT = async (fn, code) => {
    n += 1
    if (n > 1) throw fixedError('PAGE_TIMEOUT')
    return run(fn, code)
  }
  const eb = await settle(selectAccount(b.chosen, b.journey, runT, b.waitVisible))
  assert.equal(eb.code, 'PAGE_TIMEOUT')
  assert.equal(b.calls.click, 0)
})

test('点击失败不重试：只点一次且不重复 action', async () => {
  const h = harness([1], { clickError: new Error('secret-click-text') })
  const err = await settle(selectAccount(h.chosen, h.journey, run, h.waitVisible))
  assert.equal(err.code, 'PAGE_ACCOUNT_OPTION_CLICK_FAILED')
  assert.equal(h.calls.click, 1)
  assert.deepEqual(h.calls.action, ['select'])
})

test('不泄漏：错误只带固定码，非法入参同样固定', async () => {
  const h = harness([1], { clickError: new Error('secret-click-text') })
  const err = await settle(selectAccount(h.chosen, h.journey, run, h.waitVisible))
  assert.equal(err.message, err.code)
  assert.equal(err.message.indexOf('secret'), -1)
  const bad = await settle(selectAccount(null, null, null, null))
  assert.equal(bad.code, 'PAGE_ARGUMENT_INVALID')
  assert.equal(bad.message, 'PAGE_ARGUMENT_INVALID')
})

test('工作区一致：两属性均等于目标即通过', async () => {
  const out = await checkSelection(async () => ['alipay', 'alipay'], 'alipay', run)
  assert.deepEqual(out, { reads: 1, emptyReads: 0 })
})

test('短暂空串：50ms 复读直到一致', async () => {
  const seq = [['', ''], ['tonghuashun', ''], ['tonghuashun', 'tonghuashun']]
  let i = 0
  const out = await checkSelection(async () => seq[Math.min(i++, seq.length - 1)], 'tonghuashun', run)
  assert.deepEqual(out, { reads: 3, emptyReads: 2 })
})

test('非空不匹配、非字符串、null、非法形状立即拒', async () => {
  const bads = [['alipay', 'other'], ['', 'other'], [null, 'alipay'], ['alipay', 1], 'alipay', ['alipay'], ['a', 'b', 'c']]
  for (const pair of bads) {
    const err = await settle(checkSelection(async () => pair, 'alipay', run))
    assert.equal(err.code, 'PAGE_WORKSPACE_ACCOUNT_MISMATCH')
    assert.equal(err.fixed, true)
    assert.equal(err.message, err.code)
  }
})

test('时限与读取异常不被吞', async () => {
  const t1 = await settle(checkSelection(async () => ['', ''], 'alipay', async () => { throw fixedError('PAGE_TIMEOUT') }))
  assert.equal(t1.code, 'PAGE_TIMEOUT')
  const t2 = await settle(checkSelection(async () => { throw new Error('secret-dom-text') }, 'alipay', run))
  assert.equal(t2.code, 'PAGE_STATE_INVALID')
  assert.equal(t2.message.indexOf('secret'), -1)
})

test('无未决句柄：拒绝后不再读取', async () => {
  let n = 0
  const read = async () => {
    n += 1
    return ['other', 'other']
  }
  await settle(checkSelection(read, 'alipay', run))
  const seen = n
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.equal(n, seen)
})
