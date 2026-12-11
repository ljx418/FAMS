# docs 目录盘点与收敛

**本轮结果：**根级普通文件 158 → 151，7 份原字节归档（两份文档、五份自动备份）。根级**规范**只有 PRD、总方案、目标架构三件；其他文件不再和它们竞相定义主线。根目录物理尚未达到只留三篇的目标，表中逐件说明保留或待查类别。

**盘点口径：**遍历 docs 可见和隐藏文档路径，不跟随跨目录链接，不盘点 node_modules 依赖树内容。普通文件按下表和一级目录分组；目录计数是迁移后的盘点快照（生成本盘点文件之前）。校核字面引用时限定 docs、前后端源码、脚本与 README/AGENTS 等惯用文本，对单件限制 1 MiB；不能排除外部 Agent、动态拼路径及封存包引用。一次范围过宽的引用扫描返回 `os error 12`，不用于证明可迁移；之后已改成明确目录和文件上限。未执行删除或改动业务数据。

**物理整改顺序：**先由 L0 将各活跃消费者集中到工作流、契约、研究、验收子目录的正式入口，迁移双方同批校对；然后迁移纯阅读历史到 history。脚本消费者按实际路径运行其窄检查。固定路径/哈希且仍需原样重放的保留，直到能用原相对路径和原字节独立复验的版本化证据包接管；不通过断链、修改历史哈希或 Windows 软链凑数量。活跃写入、路径承诺未知者不搬，“待查”不代表已废弃。备份迁移明细见 [history](../history/README.md)。

## 一级子目录

| 目录 | 文件数 |
| --- | ---: |
| `adr` | 3 |
| `agent-handoff` | 17 |
| `audit` | 2 |
| `audits` | 5683 |
| `automation-audits` | 102 |
| `chatgpt-review-packet` | 20 |
| `claudecode-review-packet` | 24 |
| `contracts` | 42 |
| `database` | 1 |
| `development` | 15 |
| `fams_analysis_advice_core_docs` | 37 |
| `generated` | 5 |
| `history` | 12 |
| `incidents` | 6 |
| `nasdaq_codex_handoff` | 40 |
| `prototypes` | 92 |
| `research` | 41 |
| `schemas` | 14 |
| `screenshots` | 3 |
| `stage-input` | 1 |
| `superpowers` | 1 |
| `workflows` | 4 |
| `node_modules` | 工具依赖，排除 |

## 一级普通文件

| 文件 | 当前分类与处置 |
| --- | --- |
| `AI_INVESTMENT_ANALYSIS_MODEL_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `ARCHITECTURE.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `ARCHITECTURE_CURRENT_TARGET.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `BENCHMARK_ENUM_CONTRACT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `C4_FSI5_PRODUCTIONIZATION_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `C4_FSI6_DEVELOPMENT_AND_ACCEPTANCE_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `CHATBOX_AGENTCORE_INTEGRATION_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `CHATBOX_FIRST_CLASS_ACCEPTANCE_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `CHATBOX_FIRST_CLASS_DOC_AUDIT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `CHATBOX_TOOL_COVERAGE_MATRIX.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `CORE_DATA_MODEL_ERD.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `CURRENT_DEVELOPMENT_PORTFOLIO.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `CURRENT_STAGE_DOCUMENTATION_CONSISTENCY_AUDIT.md` | 固定验收路径 · 保留 |
| `DAILY_PORTFOLIO_REVIEW_PRD.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `DAILY_PORTFOLIO_REVIEW_TRACEABILITY_MATRIX.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `DEFERRED_HUMAN_ACCEPTANCE_EXECUTION_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `DESIGN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `DEVELOPMENT_AND_ACCEPTANCE_WORKFLOW.md` | 运行规范/指针 · 迁移需更改活跃消费者 |
| `DIVIDEND_LOW_VOL_DEVELOPMENT_ACCEPTANCE_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `DIVIDEND_LOW_VOL_PRD.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_ACCOUNT_TRANSITION_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_AGENT_FIRST_ARCHITECTURE.architecture.json` | 工具/证据 · 核验消费者后择址 |
| `FAMS_AGENT_FIRST_ARCHITECTURE.html` | 工具/证据 · 核验消费者后择址 |
| `FAMS_AGENT_FIRST_GAP.drawio` | 工具/证据 · 核验消费者后择址 |
| `FAMS_AGENT_FIRST_GAP.html` | 工具/证据 · 核验消费者后择址 |
| `FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md` | 顶层规范 · 保留 |
| `FAMS_DEVELOPMENT_ASSETS.md` | 运行规范/指针 · 迁移需更改活跃消费者 |
| `FAMS_FIVE_STRATEGY_STAGE_SUMMARY_2026-11-22.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_INVESTMENT_PLATFORM_PRD.md` | 顶层规范 · 保留 |
| `FAMS_LOCAL_CONFIRMATION_POLICY.md` | 运行规范/指针 · 迁移需更改活跃消费者 |
| `FAMS_MAINLINE_UX_ALIGNMENT_2026-11-23.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_MAINLINE_UX_DEVELOPMENT_ACCEPTANCE_PLAN_2026-11-23.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_MAINLINE_WORKSPACE.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_MULTI_STRATEGY_WORKFLOW_REFACTOR_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_NEXT_STAGE_GATED_CAMPAIGN_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_PARALLEL_DELIVERY_REVIEW_2026-12-01.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_PLATFORM_ARCHITECTURE_REASSESSMENT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_PLATFORM_ARCHITECTURE_REVIEW.html` | 工具/证据 · 核验消费者后择址 |
| `FAMS_PLATFORM_COORDINATION_CHECKPOINT.md` | 运行规范/指针 · 迁移需更改活跃消费者 |
| `FAMS_PLATFORM_DEVELOPMENT_ACCEPTANCE_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_PLATFORM_P0_REVIEW_CLOSURE.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_PLATFORM_TARGET_ARCHITECTURE.md` | 顶层规范 · 保留 |
| `FAMS_PRODUCTION_DEVELOPMENT_BOUNDARIES.md` | 运行规范/指针 · 迁移需更改活跃消费者 |
| `FAMS_PROGRESS_GAP_AND_DECISIONS_2026-11-23.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_RESEARCH_DEVELOPMENT_ORCHESTRATION.md` | 运行规范/指针 · 迁移需更改活跃消费者 |
| `FAMS_ROUTE_A_OUTCOME_GOALS.md` | 运行规范/指针 · 迁移需更改活跃消费者 |
| `FAMS_STORAGE_CLEANUP_PLAN_2026-12-01.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_STORAGE_INVENTORY_2026-12-03.html` | 工具/证据 · 核验消费者后择址 |
| `FAMS_STORAGE_REVIEW.html` | 工具/证据 · 核验消费者后择址 |
| `FAMS_STORAGE_TIERING_ASSESSMENT_2026-12-04.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_STORAGE_USAGE_ANALYSIS_2026-12-02.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_TWO_IMPLEMENTED_STRATEGIES_PRODUCTIZATION_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_TWO_STRATEGY_ACCOUNT_INPUTS_AND_INTERFACES.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_TWO_STRATEGY_ACCOUNT_INTEGRATION_CONTRACT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FAMS_TWO_STRATEGY_LONG_RUN_GOAL.md` | 运行规范/指针 · 迁移需更改活跃消费者 |
| `FIVE_STRATEGY_RESEARCH_PROMOTION_PATH.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FORMAL_DATA_GOVERNANCE_CONTRACT.md` | 固定验收路径 · 保留 |
| `FORMAL_RELEASE_READINESS_DOCUMENTATION_AUDIT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FORMAL_TRADING_PREREQUISITE_DOC_AUDIT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FORMAL_TRADING_RELEASE_DEVELOPMENT_ACCEPTANCE_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FORMAL_TRADING_RELEASE_DOC_AUDIT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FORMAL_VALIDATION_METRIC_DEFINITIONS.md` | 固定验收路径 · 保留 |
| `FORMAL_VALIDATION_PROFILE_CONTRACT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FRONTEND_VISUAL_AND_INTERACTION_RULES.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FSI1_C4_FORWARD_SHADOW.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FSI1_C4_FORWARD_SHADOW_MIGRATION.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FSI2_C4_VIRTUAL_LEDGER.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FSI5_OPERATIONAL_RUNBOOK.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FSI6A_INTEGRITY_AND_REPAIR_RUNBOOK.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `FTR_0_FTR_6_SUBSTAGE_ACCEPTANCE_MANIFESTS.json` | 固定验收路径 · 保留 |
| `FUND_EXPOSURE_LOOKTHROUGH_DESIGN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `HIGH_RELIABILITY_CORRECTNESS_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `INTERACTIVE_STRATEGY_BACKTEST_STAGE_AUDIT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `INTERNAL_DOCUMENT_RISK_CLOSURE_AUDIT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `INVESTMENT_POLICY_SETTINGS_PRD.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `INVESTMENT_WORKFLOW_DEVELOPMENT_ACCEPTANCE_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `INVESTMENT_WORKFLOW_MCP_SERVICE.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `INVESTMENT_WORKFLOW_UX_PRD.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `LEADER_POLICY_MODULE_DEVELOPMENT_HANDOFF.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `LLM_DOTENV_SETUP.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `MARKET_DATA_SERVICE_DESIGN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `NEXT_STAGE_DEVELOPMENT_ACCEPTANCE_PLAN.md` | 固定验收路径 · 保留 |
| `OPERATION_JOB_DESIGN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `PORTFOLIO_BACKTEST_RESEARCH_STANDARD.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `PORTFOLIO_MCP_SERVICE.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `PORTFOLIO_STRATEGY_BACKTEST_FORMAL_TRADING_STAGE_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `PORTFOLIO_STRATEGY_BACKTEST_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `PORTFOLIO_STRATEGY_BACKTEST_STAGE_AUDIT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `PRD_COMPLETION_TRACEABILITY_MATRIX.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `PRODUCTION_READINESS_RUNBOOK.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `README.md` | 导航 · 不作规范 |
| `RESEARCH_RUNTIME_ISOLATION.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `RRG_WATCHLIST_PRD.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `RRG_WATCHLIST_TRACEABILITY_MATRIX.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `S0_S8_SUBSTAGE_ACCEPTANCE_MANIFESTS.json` | 工具/证据 · 核验消费者后择址 |
| `SB_PERFORMANCE_SERIES_CONTRACT_RECOMMENDATION_20261127.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `STAGE_AUTOMATION_EXECUTION_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `SUBSTAGE_ACCEPTANCE_MANIFEST.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `TARGET_ARCHITECTURE_GAP.md` | 固定验收路径 · 保留 |
| `THREE_ACCOUNT_FIVE_STRATEGY_PRODUCTIZATION_ROADMAP.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `TRADE_BOUNDARY_CONTRACT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `TRADE_PLAN_LEDGER_DEVELOPMENT_ACCEPTANCE_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `TRADE_PLAN_LEDGER_SCHEMA_API_REVIEW.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `USER_EXPERIENCE_OPTIMIZATION_DOC_AUDIT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `USER_EXPERIENCE_OPTIMIZATION_IMPLEMENTATION_AUDIT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `USER_EXPERIENCE_OPTIMIZATION_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `UX_F7_DOCUMENTATION_READINESS_REVIEW.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `UX_F7_RISK_CLOSURE_REVIEW.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `UX_F7_VISUAL_ASSET_EXCEL_DOC_AUDIT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `UX_FRONTEND_REVIEW_DOC_AUDIT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `UX_WORKSPACE_B_EXECUTION_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `UX_WORKSPACE_B_HUMAN_ACCEPTANCE.html` | 工具/证据 · 核验消费者后择址 |
| `UX_WORKSPACE_RESTRUCTURE_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `UX_WORKSPACE_RESTRUCTURE_WORKFLOW.html` | 工具/证据 · 核验消费者后择址 |
| `UX_WORKSPACE_RESTRUCTURE_WORKFLOW.json` | 工具/证据 · 核验消费者后择址 |
| `UX_WORKSPACE_RESTRUCTURE_WORKFLOW.visual-check.json` | 工具/证据 · 核验消费者后择址 |
| `V1_PHASE1_MVP_DEVELOPMENT_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_API_RUNTIME_CONTRACT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_AUTHORITY_BASELINE.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_CHATGPT_AUDIT_PACKET.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_DOCUMENTATION_ACCEPTANCE.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_DOCUMENTATION_COVERAGE_REVIEW.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_DRAWIO_SUMMARY.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_EXTERNAL_BRAIN_PRODUCTIZATION_AUDIT_BASELINE.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_EXTERNAL_BRAIN_PRODUCTIZATION_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_INDEPENDENT_AUDIT_REPORT.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_PRD.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_PRD_TRACEABILITY_MATRIX.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_SEMANTIC_VALIDATOR_PLAN.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_SPEC_REENTRY_DECISION.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `V2_PX_TARGET_ARCHITECTURE.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `VOLATILITY_MCP_SERVICE.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `analysis-layout-options.drawio` | 工具/证据 · 核验消费者后择址 |
| `current-architecture.drawio` | 工具/证据 · 核验消费者后择址 |
| `current-development-portfolio.json` | 工具/证据 · 核验消费者后择址 |
| `current-stage-state.json` | 固定验收路径 · 保留 |
| `drawio-summary.txt` | 固定验收路径 · 保留 |
| `fams-analysis-advice-core.drawio` | 工具/证据 · 核验消费者后择址 |
| `fams-architecture.drawio` | 工具/证据 · 核验消费者后择址 |
| `fams-formal-release-readiness-architecture.visual-check.json` | 工具/证据 · 核验消费者后择址 |
| `fams-formal-release-readiness.architecture.json` | 工具/证据 · 核验消费者后择址 |
| `fams-ftr-substage-acceptance-manifest.schema.json` | 工具/证据 · 核验消费者后择址 |
| `industry-etf-adaptive-main-wave-strategy-v1.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `industry-etf-main-wave-strategy-v1.md` | 细则/历史候选 · 核验引用和现行状态后择址 |
| `package-lock.json` | 工具/证据 · 核验消费者后择址 |
| `package.json` | 工具/证据 · 核验消费者后择址 |
| `read-drawio-output.txt` | 固定验收路径 · 保留 |
| `read-drawio.mjs` | 工具/证据 · 核验消费者后择址 |
| `target-architecture-gap.drawio` | 固定验收路径 · 保留 |
| `v1-phase1-mvp-development-plan.drawio` | 工具/证据 · 核验消费者后择址 |
| `v2-px-target-architecture-gap.drawio` | 工具/证据 · 核验消费者后择址 |

