/**
 * Static product metadata for the five FAMS strategies.
 *
 * The account workbench attribution is a product positioning statement taken from the FAMS
 * platform PRD (section 3). It never states or implies a live holding in that account.
 */

import type {
  ResearchHistoryAccountWorkbench,
  ResearchHistoryEvidenceRole,
  ResearchHistoryResearchStatus,
  ResearchHistoryStrategyKey,
} from './contracts.js';

export type ResearchHistoryEvidenceDefinition = {
  evidenceId: string;
  title: string;
  kind: 'markdown' | 'json' | 'text';
  sourceName: string;
  evidenceRole: ResearchHistoryEvidenceRole;
  admitted: boolean;
  admissionNote: string | null;
};

export type ResearchHistoryStrategyDefinition = {
  strategyKey: ResearchHistoryStrategyKey;
  productName: string;
  accountWorkbench: ResearchHistoryAccountWorkbench;
  accountAttribution: string;
  researchStatus: ResearchHistoryResearchStatus;
  workspacePath: string;
  /**
   * The admitted display inputs the strategy's version and catalogue entry depend on.
   * Their admitted digests form the dependency digest that is part of every cache key.
   */
  dependencyInputs: string[];
  /** Admitted display input that carries the strategy's accepted history. */
  primaryInputName: string | null;
  /** Admitted display input that carries the strategy's accepted report or admission decision. */
  reportInputName: string | null;
  evidence: ResearchHistoryEvidenceDefinition[];
};

export const RESEARCH_HISTORY_STRATEGY_REGISTRY: Record<ResearchHistoryStrategyKey, ResearchHistoryStrategyDefinition> = {
  permanent_portfolio: {
    strategyKey: 'permanent_portfolio',
    productName: '高防御向永久组合分阶段迁移',
    accountWorkbench: 'alipay',
    accountAttribution: '产品定位归属支付宝工作台；这是账户归属定位，不代表当前实仓持仓。',
    researchStatus: 'accepted_historical_read_only',
    workspacePath: '/strategy-research/history?strategy=permanent_portfolio',
    dependencyInputs: ['pp-history.json', 'pp-acceptance.md'],
    primaryInputName: 'pp-history.json',
    reportInputName: 'pp-acceptance.md',
    evidence: [
      {
        evidenceId: 'pp-history-dto',
        title: '已接受永久组合历史 DTO（六场景原指标与原净值曲线）',
        kind: 'json',
        sourceName: 'pp-history.json',
        evidenceRole: 'accepted_history_dto',
        admitted: true,
        admissionNote: null,
      },
      {
        evidenceId: 'pp-acceptance-receipt',
        title: '永久组合历史只读交付用户接受记录',
        kind: 'markdown',
        sourceName: 'pp-acceptance.md',
        evidenceRole: 'accepted_acceptance_receipt',
        admitted: true,
        admissionNote: null,
      },
    ],
  },
  qqq_us_index_research: {
    strategyKey: 'qqq_us_index_research',
    productName: 'QQQ美股指数策略',
    accountWorkbench: 'hk_us',
    accountAttribution: '产品定位归属港美股工作台；这是账户归属定位，不代表当前实仓持仓。',
    researchStatus: 'accepted_report_only',
    workspacePath: '/strategy-research/history?strategy=qqq_us_index_research',
    dependencyInputs: ['qqq-rb-report.md', 'qqq-rb-acceptance.json'],
    primaryInputName: null,
    reportInputName: 'qqq-rb-report.md',
    evidence: [
      {
        evidenceId: 'qqq-rb-total-report',
        title: 'QQQ R-B 执行与参数鲁棒性及总裁决（790 已接受总报告）',
        kind: 'markdown',
        sourceName: 'qqq-rb-report.md',
        evidenceRole: 'accepted_report',
        admitted: true,
        admissionNote: null,
      },
      {
        evidenceId: 'qqq-rb-gate-b-acceptance',
        title: 'QQQ R-B Gate B 人工接受记录（796）',
        kind: 'json',
        sourceName: 'qqq-rb-acceptance.json',
        evidenceRole: 'accepted_acceptance_receipt',
        admitted: true,
        admissionNote: null,
      },
      {
        evidenceId: 'qqq-rb-consolidated-review',
        title: 'QQQ R-B 汇总离线演示稿（794，仅无脚本文本）',
        kind: 'text',
        sourceName: 'qqq-rb-review.html',
        evidenceRole: 'accepted_report',
        admitted: true,
        admissionNote: '原 HTML 仅以去除脚本、样式、事件、外联后的纯文本提供，不执行原脚本。',
      },
    ],
  },
  industry_etf_rotation_cn: {
    strategyKey: 'industry_etf_rotation_cn',
    productName: 'A股行业ETF轮动',
    accountWorkbench: 'tonghuashun',
    accountAttribution: '产品定位归属同花顺工作台；这是账户归属定位，不代表当前实仓持仓。',
    researchStatus: 'accepted_historical_read_only',
    workspacePath: '/strategy-research/history?strategy=industry_etf_rotation_cn',
    dependencyInputs: ['etf-history.json', 'etf-acceptance.md'],
    primaryInputName: 'etf-history.json',
    reportInputName: 'etf-acceptance.md',
    evidence: [
      {
        evidenceId: 'etf-history-dto',
        title: '已接受行业ETF轮动历史 DTO（V1.0 基线原指标与原权益曲线）',
        kind: 'json',
        sourceName: 'etf-history.json',
        evidenceRole: 'accepted_history_dto',
        admitted: true,
        admissionNote: null,
      },
      {
        evidenceId: 'etf-acceptance-receipt',
        title: 'ETF 人工验收与路线A续接授权',
        kind: 'markdown',
        sourceName: 'etf-acceptance.md',
        evidenceRole: 'accepted_acceptance_receipt',
        admitted: true,
        admissionNote: null,
      },
    ],
  },
  equity_leader_policy_cycle_cn: {
    strategyKey: 'equity_leader_policy_cycle_cn',
    productName: 'A股政策周期行业龙头',
    accountWorkbench: 'tonghuashun',
    accountAttribution: '产品定位归属同花顺工作台；这是账户归属定位，不代表当前实仓持仓。',
    researchStatus: 'not_admitted',
    workspacePath: '/strategy-research/history?strategy=equity_leader_policy_cycle_cn',
    dependencyInputs: ['leader-admission.md'],
    primaryInputName: null,
    reportInputName: 'leader-admission.md',
    evidence: [
      {
        evidenceId: 'leader-admission-1458',
        title: '路线A整段准入裁决与人工审阅（1458）',
        kind: 'markdown',
        sourceName: 'leader-admission.md',
        evidenceRole: 'admission_decision',
        admitted: true,
        admissionNote: null,
      },
    ],
  },
  dividend_low_vol_cn: {
    strategyKey: 'dividend_low_vol_cn',
    productName: 'A股红利低波动态',
    accountWorkbench: 'tonghuashun',
    accountAttribution: '产品定位归属同花顺工作台；这是账户归属定位，不代表当前实仓持仓。',
    researchStatus: 'handoff_not_started',
    workspacePath: '/strategy-research/history?strategy=dividend_low_vol_cn',
    dependencyInputs: ['dividend-handoff.md', 'dividend-handoff-manifest.json'],
    primaryInputName: null,
    reportInputName: 'dividend-handoff.md',
    evidence: [
      {
        evidenceId: 'dividend-handoff-242',
        title: '红利低波历史回测与策略档案只读接入交接（242）',
        kind: 'markdown',
        sourceName: 'dividend-handoff.md',
        evidenceRole: 'handoff_report',
        admitted: true,
        admissionNote: null,
      },
      {
        evidenceId: 'dividend-handoff-manifest-243',
        title: '红利低波历史交接清单（243）',
        kind: 'json',
        sourceName: 'dividend-handoff-manifest.json',
        evidenceRole: 'handoff_report',
        admitted: true,
        admissionNote: null,
      },
    ],
  },
};
