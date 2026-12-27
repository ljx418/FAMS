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

## Sealed reviews and differences (read-only, decide before any run)

When the request is to read, compare or verify an existing result, do not enter any run flow below. Identify the intent first, then resolve the sealed IDs; for a comparison, state which ID is left and which is right. If an ID is missing, look it up in the authorized original receipt or manifest first; if it is still ambiguous, ask the user to choose from dated candidates. Never ask the user to re-prove ownership, re-supply internal identity or credentials, or re-upload evidence, and never substitute the latest run for a named one.

Prefer the authorized read-only MCP tools: position `workflow_position_get({reviewId})`, volatility `workflow_volatility_get({reviewId})`, difference `workflow_review_diff({leftId, rightId})`. Pass only those parameters; do not pass user, account or permission fields.

Only when no MCP entry point is available and CLI use is already authorized may the equivalent commands be used from the approved backend directory. Verify first that `FAMS_BASE_URL` points at the approved loopback service; a loopback address alone does not prove the environment is safe. Never use a CLI to bypass a refusal. `reviewId`, `leftId` and `rightId` below are parameter placeholders: pass them as separate arguments and never concatenate user input into a shell command.

```text
node --import tsx scripts/workflow-client.ts position reviewId
node --import tsx scripts/workflow-client.ts volatility reviewId
node --import tsx scripts/workflow-client.ts review-diff leftId rightId
```

1. Check `fams.workflow.result.v1`, `workflowId` and the `version` string `"1"`. Every result must carry `historyOnly=true` and `executionAllowed=false`. Position is the `alipay` channel and volatility is the `tonghuashun` channel; check `result.reviewId` on each. A difference must match `result.left.reviewId`, `result.right.reviewId` and the `operationId` on both sides; cite only the same-channel `differences` entries with their `path`, `unit`, `left` and `right`, and never recompute them client-side.
2. Report per branch the channel, operationId, reviewId, status, bindings, analysis, suggestions, drafts and blockers. Keep the evidence timestamp, per-leg conditions, units, validity window, limits and the execution freeze. Name a missing field as missing; `blocked`, `failed`, expired or a missing handler are not success. One failing branch does not stop the other.
3. Position splits S1 from the cash/gold/bond/equity end state of 10/30/30/30, and a deviation strictly greater than 3 percentage points only triggers a re-check. Distinguish subscription amount from redemption shares, in-transit from actual net settlement, and the common trading day from the cooling-off period. Volatility splits the parent order from conditional child orders, partial fills, sellable quantity, fee-inclusive budget, the effective anchor and a pending re-anchor. A non-zero draft is still not an order, a fill or execution permission.
4. Stop that branch on a cross-account, wrong-channel, version or ID mismatch and output no mismatched content. After a disconnect, re-read only by the original flow, original version and original ID; never switch to latest, start a new task or bypass a refusal. If a tool is missing, name the gap.

S1 transition history is read through its own original linked operation and review IDs. It is not a one-click path and must not be forced into an incompatible v1 result.

## General daily review (other requests)

1. For a fresh review, call `daily_review.run` with `sessionType` set to `open`, `pre_close`, or `manual`. This starts an audited operation; it does not create an order.
2. Poll `operation.get` by the returned operation ID when the caller wants to wait for completion, then read `daily_review.get` by the review ID taken from that operation's own result, and cross-check the two IDs against each other. Never substitute `daily_review.get_latest`, `fams://portfolio/reviews/latest`, or the first row of a `daily_review.list` result for a specified or just-started run: those legacy entry points are per-person across channels, and a historical display label is not evidence. Use `daily_review.list` only when the user asks to browse or compare prior runs.
3. Present each holding's current quote, latest completed close, MA5/MA10/MA30, and chart. State when a quote used a fallback or history/evidence was insufficient.
4. Compare fundamental and news evidence with the prior review. Distinguish `none`, `watch`, `material`, and `insufficient`; never turn missing evidence into a positive conclusion.
5. Summarize whether the active strategy remains reasonable, the holdings and persisted candidate-pool targets that need attention, and how the current manual grid differs from the previous one. If no validated active strategy applies, identify the built-in result as `system_research_fallback`, never as an activated user strategy.
6. Label every price/quantity row as a manual plan draft. Keep `formalTradingUnlocked=false`, `autoTradeUnlocked=false`, `canCreateOrder=false`, and `orderCreateAllowed=false`.

Never call `create_transaction` or imply that a grid draft is a broker order. If the user requests actual execution, explain the boundary and leave execution to the user outside FAMS.
