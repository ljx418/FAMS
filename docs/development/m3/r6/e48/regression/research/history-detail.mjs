// K11LR: one explicit opt-in for GET /alipay-comparison/runs/:operationId.
// Keep the original service contract (including all Operation fields) by default.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const sha = value => createHash('sha256').update(value).digest('hex')
export const service = 'services/review/alipayResearchWorkflowService.ts'
export const route = 'routes/portfolioBacktest.ts'
export const base = '064d8e34a3a005353364b5c68b600158d55fdff59787f58308f66aafed317cd5'
export const built = '5497b9feada42b2e44c0d1e3bc2b9b4c02ba17321f60104e0c1d31f22f9e90b0'
export const handler = '4b86ebe4c0eed327dd2e0d72caaf84b06671dd7b1a156d02100630e12407f2f8'

function at(text, key) {
  const index = text.indexOf(key)
  assert(index >= 0 && index === text.lastIndexOf(key), key)
  return index
}

function patchService(text) {
  const cls = at(text, 'class AlipayResearchWorkflowService {')
  const start = at(text, "  async loadStudy(operationId: string, userId = 'default') {")
  const query = at(text, '    const operation = await prisma.operation.findFirst({ where: { id: operationId, userId, type: ALIPAY_COMPARISON_OPERATION_TYPE } })')
  const end = at(text, "\n  }\n\n  async getLatest(userId = 'default')")
  assert(cls < start && start < query && query < end)
  // Move, don't duplicate, the complete old decoder (identity, digest, v1 source and history-only rules).
  const decoder = text.slice(text.indexOf('\n', query) + 1, end).replace(/^  /gm, '')
  const inputGuard = text.slice(text.indexOf('\n', start) + 1, query)
  const types = `type HistoryFields = Pick<Operation, 'id' | 'userId' | 'status' | 'resultJson'>

function decodeSavedStudy<T extends HistoryFields>(operation: T | null, userId: string) {
${decoder}
}

`
  const load = `  async loadStudy(operationId: string, userId: string, view: 'detail'): Promise<ReturnType<typeof decodeSavedStudy<HistoryFields>>>
  async loadStudy(operationId: string, userId?: string): Promise<ReturnType<typeof decodeSavedStudy<Operation>>>
  async loadStudy(operationId: string, userId = 'default', view?: 'detail') {
${inputGuard}    const where = { id: operationId, userId, type: ALIPAY_COMPARISON_OPERATION_TYPE }
    const operation = view === 'detail'
      ? await prisma.operation.findFirst({ where, select: { id: true, userId: true, status: true, resultJson: true } })
      : await prisma.operation.findFirst({ where })
    return decodeSavedStudy(operation, userId)`
  return "import type { Operation } from '@prisma/client'\n" +
    text.slice(0, cls) + types + text.slice(cls, start) + load + text.slice(end)
}

function patchRoute(text) {
  const start = at(text, "  app.get('/alipay-comparison/runs/:operationId',")
  const end = at(text, "  app.get('/alipay-comparison/runs/:operationId/report',")
  const detail = text.slice(start, end)
  const call = "alipayResearchWorkflowService.loadStudy(operationId, query.userId || 'default')"
  at(detail, call)
  const update = detail.replace(call, call.slice(0, -1) + ", 'detail')")
  return text.slice(0, start) + update + text.slice(end)
}

export const results = Object.freeze({
  [base]: 'b78042e980802d1cef55488b63ef92543a2dddee6bf117f77c4aacf4e5bf6797',
  [built]: '446483efa9b8266b75832b158ca63c94cc997d492980d965bdc183d2f78e03ac',
  [handler]: '1cef3795bda3add8e7479c3551b02a265c1bc7f507d11c4d634942f8fb344146',
})

export function patchSource(source) {
  const digest = sha(source)
  assert([handler, base, built].includes(digest), 'expected pinned C history source')
  const output = digest === handler ? patchRoute(source) : patchService(source)
  assert.equal(sha(output), results[digest])
  return output
}
