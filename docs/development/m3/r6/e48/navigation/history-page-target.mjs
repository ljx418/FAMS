// 127（HIST）页面预检受信入口：只认真实 controlManifest、固定 127 回执与已核目标表。
// 不接收调用方传入的目标标识、目标表、摘要、期望数或页面钉；页面预检由本批工具现场生成，
// 不消费任何旧预检回执，也不借用旧批回执。未签收前 live、历史资格与交易限制一律不解除。
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { read } from '../integration/plan.mjs'
import { controlManifest } from '../controller/verify.mjs'
import { S1_CONTROL_TARGET } from '../controller/s1-target.mjs'
import {
  HISTORY_ASSEMBLY_RECEIPT, HISTORY_ASSEMBLY_RECEIPT_SHA, HISTORY_CONTROL_TARGET,
  HISTORY_TOOL_NAMES, assertHistoryReceipt, assertHistoryTableFile, historyControlTarget,
  CAPTURE_ORDER, captureReceipt, captureControlTarget,
} from '../controller/history-target.mjs'
import {
  OLD_CONTROL_IDENTITY, assertBatchLabels, assertNoPreviousResidue, assertTarget, assertToolSet,
} from './s1-page-kernel.mjs'

export {
  HISTORY_INTENT_CHECK_OPTION, HISTORY_LIVE_MIN_BATCH, HISTORY_LIVE_OPTIONS,
  HISTORY_LIVE_SUPPORTED_OPTIONS, HISTORY_PAGE_CHECK_OPTION, HISTORY_PAGE_MIN_BATCH,
  assertHistoryLiveBatch, assertHistoryPageBatch, refuseHistoryLive, resolveHistoryPageOptions,
} from './s1-page-kernel.mjs'

// 固定 127 回执与真实控制清单：目标表必须与 controlManifest(HIST) 逐字段一致。
// 内核的上一版表取旧基线（与 126 入口同一做法，避免两版共有的层与槽被误判为混版）；
// 上一版（已核 126）的独有残留由本入口的 assertNoPreviousResidue 另行拒绝。
// 两者都在本函数内取得，调用方无从传入。
export function historyTarget() {
  const receipt = JSON.parse(read(
    fileURLToPath(new URL(HISTORY_ASSEMBLY_RECEIPT, import.meta.url)), HISTORY_ASSEMBLY_RECEIPT_SHA).toString())
  assertHistoryReceipt(receipt)
  assertHistoryTableFile()
  const table = historyControlTarget()
  assert.deepEqual(table, controlManifest(HISTORY_CONTROL_TARGET),
    '目标表必须等于真实 controlManifest(HIST)')
  return {
    identity: HISTORY_CONTROL_TARGET,
    table,
    receipt,
    toolNames: [...HISTORY_TOOL_NAMES],
    // 交接内核只改写装配件与驱动；其余三件必须逐字节等于本批 127 回执。
    rewritten: ['bplus-assemble.mjs', 'bplus-check.sh'],
    previous: controlManifest(OLD_CONTROL_IDENTITY),
  }
}

// 本批十一件工具的唯一签收口：只接收工具字节，不接收任何目标、哈希或期望数。
// 在同一内核的 assertToolSet 之外叠加本批标签守卫与上一版（已核 126）残留守卫：
// 换标签、旧版本标签与 126 独有钉一律拒绝。
function verifyPageTools(files, target) {
  const digests = assertToolSet(files, target)
  const controller = files['handoff.sh']
  assert(Buffer.isBuffer(controller) || controller instanceof Uint8Array || typeof controller === 'string',
    '本批控制器必须是字节: handoff.sh')
  assertBatchLabels(typeof controller === 'string' ? controller : Buffer.from(controller).toString('utf8'),
    target.identity)
  assertNoPreviousResidue(files, target.identity, target.table, controlManifest(S1_CONTROL_TARGET))
  return digests
}

export function assertHistoryPageTools(files) {
  return verifyPageTools(files, historyTarget())
}

export function assertCapturePageTools(files) {
  return verifyCaptureTools(files, 'CAP137')
}

export function assertCaptureRowPageTools(files) {
  return verifyCaptureTools(files, 'CAP144')
}

export function assertChannelPageTools(files) {
  return verifyCaptureTools(files, 'CAP151')
}

export function assertSleevePageTools(files) {
  return verifyCaptureTools(files, 'CAP175')
}

export function assertReanchorPageTools(files) {
  return verifyCaptureTools(files, 'CAP185')
}

export function assertTransitionPageTools(files) {
  return verifyCaptureTools(files, 'CAP242')
}
function verifyCaptureTools(files, identity) {
  const table = captureControlTarget(identity)
  assert.deepEqual(table, controlManifest(identity))
  const target = assertTarget({
    identity, table, receipt: captureReceipt(identity), toolNames: [...HISTORY_TOOL_NAMES],
    rewritten: ['bplus-assemble.mjs', 'bplus-check.sh'],
    previous: controlManifest(OLD_CONTROL_IDENTITY),
  })
  const digests = verifyPageTools(files, target)
  assertNoPreviousResidue(files, identity, table, controlManifest(HISTORY_CONTROL_TARGET))
  const order = CAPTURE_ORDER
  assert(order.includes(identity))
  for (const old of order.slice(0, order.indexOf(identity))) {
    assertNoPreviousResidue(files, identity, table, controlManifest(old))
  }
  return digests
}
