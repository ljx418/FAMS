---
name: fams-daily-portfolio-review
description: Run or explain FAMS open, pre-close, or manual portfolio reviews with MA5/MA10/MA30, attention targets and manual grid drafts. For Alipay (支付宝), distinguish a historical read, an existing transition review (原过渡策略复盘), and a new manual plan (生成新计划) before choosing a tool.
---

# FAMS Daily Portfolio Review

Use the FAMS MCP tools as the source of record. Do not reproduce pricing, moving-average, evidence-change, or grid calculations outside FAMS when the tools are available.

## Route Alipay before running anything

Use the [R6 routing table](../../docs/development/m3/R6.md#alipay-intent). The user has selected the existing transition and the latest confirmed single-account holdings. That choice is not a new request for plan eligibility. Never ask the user to prove ownership, re-select the policy, re-enter internal IDs or re-upload matching evidence.

- **Explain or inspect the last review** (also the default for an ambiguous question): read the authorized, dated operation and review by their linked IDs. Check the account and time, mark stale results as historical, and stop. Do not run a preflight, refresh a plan, or submit a request just to answer a question.
- **Review the existing transition**: only on a fresh, authorized request. Resolve the latest confirmed Alipay holdings and fund ledger from FAMS. Match actual net settlement records to the same ledger; never infer settlement from trade time. Require the existing same-day, truthful unchanged, scope and risk checks. Use the supported local `POST /api/v1/positions/allocation-plan/default/review` with `analysisOnly=true` only if the installed contract and facts permit. Read back the returned operation and review IDs, check both cross-links and the frozen, non-executable result. This records a review, not a plan. If inputs are stale or the route is unavailable, name the specific missing fact or capability and stop; do not invent a declaration.
- **New manual plan**: only on explicit request. Use the authorized current-plan workflow and the normal Alipay one-click preflight/run; require current, independently verified eligibility and risk evidence. P28 is for isolated acceptance, not a user credential. A rejection is not a completed review. Never retry by switching modes or convert a historical analysis to `manual_plan`.

For these Alipay paths, do not fall through to the general runner below. Agent callers explain the returned facts themselves. Do not invoke an extra model or create orders.

## General daily review (other requests)

1. For a fresh review, call `daily_review.run` with `sessionType` set to `open`, `pre_close`, or `manual`. This starts an audited operation; it does not create an order.
2. Poll `operation.get` when the caller wants to wait for completion, then call `daily_review.get` or `daily_review.get_latest`. Use `daily_review.list` when the user asks to compare or browse prior runs.
3. Present each holding's current quote, latest completed close, MA5/MA10/MA30, and chart. State when a quote used a fallback or history/evidence was insufficient.
4. Compare fundamental and news evidence with the prior review. Distinguish `none`, `watch`, `material`, and `insufficient`; never turn missing evidence into a positive conclusion.
5. Summarize whether the active strategy remains reasonable, the holdings and persisted candidate-pool targets that need attention, and how the current manual grid differs from the previous one. If no validated active strategy applies, identify the built-in result as `system_research_fallback`, never as an activated user strategy.
6. Label every price/quantity row as a manual plan draft. Keep `formalTradingUnlocked=false`, `autoTradeUnlocked=false`, `canCreateOrder=false`, and `orderCreateAllowed=false`.

Never call `create_transaction` or imply that a grid draft is a broker order. If the user requests actual execution, explain the boundary and leave execution to the user outside FAMS.
