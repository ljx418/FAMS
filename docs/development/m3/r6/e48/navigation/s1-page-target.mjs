// 126 页面预检受信入口：只认真实 controlManifest 与固定 126 回执。
// 不接收调用方传入的目标标识、目标表、摘要、期望数或页面钉；页面预检由本批工具现场生成，
// 不再要求“先拿到预检回执才能生成预检”。未签收前 live、历史资格与交易限制一律不解除。
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { read } from '../integration/plan.mjs'
import { controlManifest } from '../controller/verify.mjs'
import {
  S1_ASSEMBLY_RECEIPT, S1_ASSEMBLY_RECEIPT_SHA, S1_CONTROL_TARGET, S1_TOOL_NAMES,
  assertS1Receipt, s1ControlTarget,
} from '../controller/s1-target.mjs'
import {
  OLD_CONTROL_IDENTITY, assertTarget, assertToolSet,
} from './s1-page-kernel.mjs'

export {
  S1_BATCH_CONTROL_TOOLS, S1_INTENT_CHECK_OPTION, S1_INTENT_EXPECT, S1_LIVE_OPTIONS,
  S1_PAGE_CHECK_OPTION, S1_PAGE_EXPECT, S1_SHARED_MATERIAL, S1_STAGE_NAMES,
  assertTarget, assertToolSet, refuseS1Live, resolvePageOptions,
} from './s1-page-kernel.mjs'

// 固定 126 回执与真实控制清单：目标表必须与 controlManifest(S126) 逐字段一致，
// 上一版目标表只用于拒绝混版。两者都在本函数内取得，调用方无从传入。
export function s126Target() {
  const receipt = JSON.parse(read(
    fileURLToPath(new URL(S1_ASSEMBLY_RECEIPT, import.meta.url)), S1_ASSEMBLY_RECEIPT_SHA).toString())
  assertS1Receipt(receipt)
  const table = s1ControlTarget()
  assert.deepEqual(table, controlManifest(S1_CONTROL_TARGET),
    '目标表必须等于真实 controlManifest(S126)')
  return {
    identity: S1_CONTROL_TARGET,
    table,
    receipt,
    toolNames: [...S1_TOOL_NAMES],
    // 交接内核只改写装配件与驱动；其余三件必须逐字节等于本批回执。
    rewritten: ['bplus-assemble.mjs', 'bplus-check.sh'],
    previous: controlManifest(OLD_CONTROL_IDENTITY),
  }
}

// 本批十一件工具的唯一签收口：只接收工具字节，不接收任何目标、哈希或期望数。
export function assertS126Tools(files) {
  return assertToolSet(files, assertTarget(s126Target()))
}
