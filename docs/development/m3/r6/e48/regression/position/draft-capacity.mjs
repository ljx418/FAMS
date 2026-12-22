// draft-capacity.mjs
// P42：六项关注样本与输出预算边界。全部合成数据，不触及任何实际业务。
import { draftScenario } from './draft-sample.mjs'

const REF = 'screenshot_capture:r6-isolated-draft'
const TOTAL_LIMIT = 4096

const fixed = code => {
  const error = new Error(code)
  error.code = code
  return error
}

const row = symbol => Object.freeze({ symbol, evidenceRefs: Object.freeze([REF]) })

// 深冻结唯一对象；draftLimit 只认它的对象身份。
export const fullDraft = Object.freeze({
  userHash: '01f60169196e25b9fcfcfe63306a140f5cc27dad3c3c0e74af1ca7eacd3099e6',
  expected: Object.freeze(['999981', '999982', '999983', '999984', '999985', '999986'].map(row)),
  outputLimit: 1024,
})

// 与 draftScenario() 完全同形，仅把 tradeDrafts 扩到六项：首 buy 后五 sell。
export function fullScenario() {
  const sample = draftScenario()
  sample.decisionSummary.portfolioActionSummary.tradeDrafts = fullDraft.expected.map(({ symbol }, index) => ({
    symbol,
    title: symbol,
    action: index === 0 ? 'buy' : 'sell',
    currentState: 'manual_confirmation_required',
    laterTrancheState: 'not_applicable',
  }))
  return sample
}

export function draftLimit(mode) {
  if (mode === fullDraft) return 1024
  if (mode === false || mode === true) return 512
  throw fixed('DRAFT_MODE_INVALID')
}

const isPositiveSafe = value => Number.isSafeInteger(value) && value > 0

// 严查三种模式与用量；失败只抛固定码，不输出任何内容。
export function verifyRoom(mode, usage) {
  const limit = draftLimit(mode)
  if (usage === null || typeof usage !== 'object') throw fixed('DRAFT_ROOM_INVALID')
  const prompt = usage.prompt_tokens
  const completion = usage.completion_tokens
  const total = usage.total_tokens
  if (!isPositiveSafe(prompt) || !isPositiveSafe(completion) || !isPositiveSafe(total)) throw fixed('DRAFT_ROOM_INVALID')
  if (prompt + completion !== total) throw fixed('DRAFT_ROOM_INVALID')
  if (total > TOTAL_LIMIT) throw fixed('DRAFT_ROOM_INVALID')
  if (completion > limit) throw fixed('DRAFT_ROOM_INVALID')
  if (mode === fullDraft && prompt + fullDraft.outputLimit > TOTAL_LIMIT) throw fixed('DRAFT_ROOM_INVALID')
  return true
}
