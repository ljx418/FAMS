/**
 * 同花顺工作流 descriptor.
 *
 * FSI-1 upgrades the volatility workflow to 同花顺工作流 at the USER INTERFACE layer
 * only. The volatility route, service and identifiers keep working exactly as before,
 * so nothing that already calls them breaks. The descriptor is what the UI reads to
 * show the workflow name and its three strategy slots.
 *
 * Slot status is deliberately honest:
 *   1. 行业ETF轮动      already implemented, unchanged by this stage
 *   2. A股红利低波       declared but NOT implemented in this stage -> planned
 *   3. A股行业龙头个股     C4 forward shadow, read-only
 *
 * 支付宝 position workflow is a different account scope and is not touched here.
 */
import { c4ShadowStrategy, listAssetStrategies } from '../strategy/assetStrategyCatalog.js'

export type TonghuashunSlotStatus = 'implemented' | 'forward_shadow' | 'planned' | 'research_pending'

export interface TonghuashunWorkflowSlot {
  slotId: string
  displayName: string
  strategyId: string | null
  status: TonghuashunSlotStatus
  accountScope: 'tonghuashun'
  runnable: boolean
  note: string
}

export const TONGHUASHUN_WORKFLOW_ID = 'tonghuashun_workflow'
/** The compatibility identifier the existing routes and services still use. */
export const TONGHUASHUN_LEGACY_WORKFLOW_ID = 'volatility_workflow'

export const buildTonghuashunWorkflow = () => {
  const catalog = listAssetStrategies()
  const dividendLowVol = catalog.find((entry) => entry.strategyId === 'dividend_low_vol')
  const industryEtfRotation = catalog.find((entry) => entry.strategyId === 'industry_etf_rotation')
  return {
    schemaVersion: 'fams.tonghuashun-workflow.v1',
    workflowId: TONGHUASHUN_WORKFLOW_ID,
    legacyWorkflowId: TONGHUASHUN_LEGACY_WORKFLOW_ID,
    displayName: '同花顺工作流',
    legacyDisplayName: '波动工作流',
    accountScope: 'tonghuashun' as const,
    compatibility: {
      legacyRoutesPreserved: true,
      legacyServicePreserved: true,
      renamingScope: 'display_only',
      note: '内部兼容标识 volatility_workflow 保持不变，只有界面展示名称升级为同花顺工作流。',
    },
    slots: [
      {
        slotId: 'industry_etf_rotation',
        displayName: '行业ETF轮动',
        strategyId: industryEtfRotation?.strategyId ?? 'industry_etf_rotation',
        status: 'implemented' as TonghuashunSlotStatus,
        accountScope: 'tonghuashun' as const,
        runnable: true,
        note: '本阶段未改动行业ETF轮动。',
      },
      {
        slotId: 'dividend_low_vol',
        displayName: 'A股红利低波',
        strategyId: dividendLowVol?.strategyId ?? 'dividend_low_vol',
        status: 'planned' as TonghuashunSlotStatus,
        accountScope: 'tonghuashun' as const,
        runnable: false,
        note: '本阶段未开发完成，状态为 planned，不得当作可运行策略。',
      },
      {
        slotId: 'a_share_industry_leader_c4_shadow',
        displayName: c4ShadowStrategy.displayName,
        strategyId: c4ShadowStrategy.strategyId,
        status: 'forward_shadow' as TonghuashunSlotStatus,
        accountScope: 'tonghuashun' as const,
        // A forward shadow is never runnable: it records what the model portfolio would
        // have decided and places nothing.
        runnable: false,
        note: '只读前瞻影子：只产生审计观察，不创建订单、不成交、不改变持仓。',
      },
    ],
    alipayWorkflowUntouched: true,
    permissionState: {
      liveStrategyActivated: false,
      formalTradingUnlocked: false,
      autoTradeUnlocked: false,
      canCreateOrder: false,
      orderCreateAllowed: false,
    },
  }
}

export type TonghuashunWorkflowDescriptor = ReturnType<typeof buildTonghuashunWorkflow>
