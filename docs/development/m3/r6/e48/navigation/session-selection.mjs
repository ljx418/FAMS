// session-selection.mjs
// P40：账户下拉唯一目标选取与工作区账户一致性复核。不改原文件，不加自有超时。

const MAX_SAMPLES = 3
const POLL_MS = 50

const fixedError = code => {
  const error = new Error(code)
  error.code = code
  error.fixed = true
  return error
}

const isFixed = error => Boolean(error) && error.fixed === true && typeof error.code === 'string'

// 只用传入的 waitVisible、count、click、run 与 journey.action；不点 first，不重复动作。
export async function selectAccount(chosen, journey, run, waitVisible) {
  if (!chosen || typeof chosen.count !== 'function' || typeof chosen.click !== 'function'
    || !journey || typeof journey.action !== 'function'
    || typeof run !== 'function' || typeof waitVisible !== 'function') {
    throw fixedError('PAGE_ARGUMENT_INVALID')
  }
  let samples = 0
  let zeroCount = 0
  for (;;) {
    samples += 1
    if (samples > 1) {
      try {
        await waitVisible(chosen, 'PAGE_ACCOUNT_OPTION_MISSING')
      } catch (error) {
        if (isFixed(error) && error.code === 'PAGE_TIMEOUT') throw error
        throw fixedError('PAGE_ACCOUNT_DISAPPEARED')
      }
    } else {
      await waitVisible(chosen, 'PAGE_ACCOUNT_OPTION_MISSING')
    }
    const count = await run(() => chosen.count(), 'PAGE_OPTION_LIST_INVALID')
    if (!Number.isInteger(count) || count < 0) throw fixedError('PAGE_OPTION_LIST_INVALID')
    if (count > 1) throw fixedError('PAGE_ACCOUNT_AMBIGUOUS')
    if (count === 1) break
    zeroCount += 1
    if (samples >= MAX_SAMPLES) throw fixedError('PAGE_ACCOUNT_DISAPPEARED')
  }
  journey.action('select')
  await run(() => chosen.click(), 'PAGE_ACCOUNT_OPTION_CLICK_FAILED')
  return { samples, zeroCount }
}

// 读工作区两属性：短暂空串只在原 run 剩余时间内每 50ms 复读，其余不一致立即拒。
export async function checkSelection(read, accountId, run) {
  if (!['alipay', 'tonghuashun'].includes(accountId) || typeof read !== 'function' || typeof run !== 'function') throw fixedError('PAGE_ARGUMENT_INVALID')
  let reads = 0
  let emptyReads = 0
  for (;;) {
    const pair = await run(read, 'PAGE_STATE_INVALID')
    reads += 1
    if (!Array.isArray(pair) || pair.length !== 2) throw fixedError('PAGE_WORKSPACE_ACCOUNT_MISMATCH')
    const left = pair[0]
    const right = pair[1]
    if ((left === '' || right === '') && [left, right].every(v => v === '' || v === accountId)) {
      emptyReads += 1
      await new Promise(resolve => setTimeout(resolve, POLL_MS))
      continue
    }
    if (typeof left !== 'string' || typeof right !== 'string' || left !== accountId || right !== accountId) {
      throw fixedError('PAGE_WORKSPACE_ACCOUNT_MISMATCH')
    }
    return { reads, emptyReads }
  }
}
