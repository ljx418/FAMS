# 同花顺 reconcile=blocked 与 run 确认后 completed 为何并存（47g 最小诊断结论）

## 0. 结论（先给答案）

两者**不矛盾**，因为它们描述的是同一状态机的两个不同投影：

- `POST /api/v1/daily-reviews/reconcile` 是**只读对账投影**，它报告的是「此刻若不携带单次确认，输入是否齐备」。
  它**不会**接受零确认，也**不会**把确认持久化。
- `POST /api/v1/daily-reviews/run` 携带 `confirmation`（singleConfirmation）时，会**以确认包作为 attestation 重新对账**，
  把三个零确认角色从「已请求」翻成「已接受」，于是就绪态翻转并启动复核任务。
- 因此：确认前 `reconcile` = blocked；带确认的 `run` = queued → 任务收敛 completed；
  **复核完成之后再调 `reconcile`，仍然是 blocked**（本轮实测）。
- 更关键的是：**即使任务 completed，封存报告自身的 `reconciliation.reconciliationStatus` 仍是 `blocked`**，
  且结果面 `draftHistory.drafts` 为空、`blockers=["VOL_LEDGER_REQUIRED"]`、`nextActions` 为空。
  也就是说，**completed 只是「任务跑完了」，不是「对账通过了」，更不是「行情拿到了」或「建议可用」。**

## 1. 机制：三个阶段的实测取值（同一版本、同一隔离、同一合成账本）

单元 `fams-d47g-diag-r4-20261218T015308Z-4081050`：rc=0、result=success、mainTerm=code=exited/status=0、
单元 swap 峰值 0B、峰值 241,942,528 字节、运行时长 15.546s。新业务 ID `b21e9c9a-c464-47f5-9c25-b89f506bf387`，
operationId `e195f1fe-9dc8-49fb-9f24-74126f371d51`。

| 阶段 | HTTP | 业务 status | requiredInputsReady | ordersFullyReconciled | draftStatus | actionDraftsAllowed |
| --- | --- | --- | --- | --- | --- | --- |
| ① `POST reconcile`（确认前） | 200 | **blocked** | false | false | blocked | false |
| ② `POST run`（无确认） | 200 | confirmation_required（无业务 ID） | false | false | blocked | false |
| ③ `POST run`（带 singleConfirmation） | 200 | queued（产生业务 ID） | **true** | **true** | **reconciled_draft** | **true** |
| ④ 轮询 `GET /:id` | 200 | running ×6 → **completed** | — | — | — | — |
| ⑤ 完成后再次 `POST reconcile` | 200 | **blocked** | false | false | blocked | false |

零确认角色的翻转细节（`readiness.captures`）：

| 角色 | ①/②/⑤ 状态 | ③ 状态 |
| --- | --- | --- |
| holdings | `fresh`（captureId=`d47f-wf-hold`） | `single_confirmation` |
| trades | `zero_confirmation_requested`，`explicitZeroConfirmationAccepted=false` | `explicit_zero_confirmation`，`explicitZeroConfirmationAccepted=true`，`fresh=true` |
| ordinaryOrders | 同上（另 `required=false`） | 同上 |
| conditionalOrders | 同上（另 `required=false`） | 同上 |

① 的 `nextActions` 为 `provide_structured_capture`（`missingRoles:["trades"]`）；
② 的 `nextActions` 为 `confirm_once_and_run` 并给出 `checkHash`（本轮已取得，`checkHashPresent=true`）。

## 2. 阻断项清单（completed 之后仍然存在的）

| # | 阻断项 | 证据（封存报告 / 结果面 / 库） | 性质 |
| --- | --- | --- |
| B1 | 报告级对账状态仍为 blocked | `report.reconciliation.reconciliationStatus = "blocked"` | 报告内 |
| B2 | 策略交接文件读取失败（blocking） | `report.reconciliation.pendingRules[0]`：`ENOENT … strategy_state.json`，`authority=pending_confirmation`，`status=blocking` | 报告内 |
| B3 | 波动审计拒绝 | `report.volatilityAudit = {version:1, denied:"VOL_LEDGER_REQUIRED"}` | 报告内 |
| B4 | 草案可用性被阻断 | `report.oneClickWorkflow.draftAvailability = "blocked_by_volatility_audit"`，`readyForHumanReview=false`，`tradeDrafts=[]` | 报告内 |
| B5 | 结果面无草案、有阻断项、无下一步 | `draftHistory = {drafts:[], blockers:["VOL_LEDGER_REQUIRED"], validUntil:null}`；`nextActions=[]` | 结果面 |
| B6 | 复核资产数为 0 | `dataQuality.reviewedAssets=0`、`failedAssets=0`、`errors=[]`；`portfolio.reviewedAssets=0`、`positions=0` | 报告内 |
| B7 | 严格 LLM 不可用（降级为确定性） | `llmGate = {required:false, passed:false, status:"fallback", source:"deterministic", attemptCount:0, failureCode:"llm_not_configured_or_disabled"}` | 报告内 |
| B8 | 行情抓取全部失败 | `relativeRotation.refresh.results` 4 个目标全部 `status:"failed"`、`records:0`；其中 `^HSI` 明确 `curl: (6) Could not resolve host: web.ifzq.gtimg.cn` | 报告内 |
| B9 | 无任何行情/持仓快照落库 | `marketSnapshots=0`、`positionSnapshots=0`、`gridPlans=0`、`gridOrderDrafts=0`（`GET /:id/workflow` 的 `snapshotCounts` 与库表双向一致） | 接口 + 库 |
| B10 | 建议为空壳 | `Advice` 1 行、`status=proposed`、`summaryText="手动复盘：完成 0/0 个资产分析。"`；`AdviceAction` 0 行；`AdviceExecution` 0 行 | 库 |

## 3. 业务影响（能做什么 / 不能做什么）

**执行边界（`executionBoundary`，三条路径一致）**：`mode=monitor_and_draft_only`、`planDraftOnly=true`、
`formalTradingUnlocked=false`、`autoTradeUnlocked=false`、`canCreateOrder=false`、`orderCreateAllowed=false`、
`brokerConnectionAvailable=false`、`userMustExecuteInBroker=true`。

- 可以做：查看复盘报告（`GET /:id`、`GET /:id/workflow`、`GET /:id/report.html` 均 200；HTML 7,952 字节，
  页面本身即含「阻断」与「手工 / 同花顺」字样）、留存一条 `DailyReviewRun` 与一条 `Advice` 记录。
- 不能做：**不能**据此下单、**不能**认为对账已通过、**不能**认为行情已取得、**不能**认为建议可用。
  本轮零成交、零委托：`AdviceExecution=0`、`Transaction` 总行数 0、本轮 `Transaction` 增量为 0。
- 本轮真实副作用只有 4 行：`Operation +1`、`DailyReviewRun +1`、`Advice +1`、`Alert +1`。
- 由于 B5，`nextActions` 为空——**连「去同花顺手工核对」这一步都不会被系统提示**，
  这与「草案齐备时给出 `manual_broker_review`」是两条不同分支（源码：`complete && !draftHistory.blockers.length` 才给）。

## 4. 不得混淆的三件事（逐条用证据反证）

| 常见误读 | 本轮实测反证 |
| --- | --- |
| HTTP 200 = 对账通过 | ①/⑤ 的 HTTP 都是 200，业务 `status` 却是 `blocked`；完成后的封存报告 `reconciliationStatus` 仍是 `blocked` |
| 任务 completed = 对账通过 | 任务与 operation 都是 `completed`，但 B1/B2 明确给出 blocking 的 pendingRule |
| 任务 completed = 行情成功 | B8/B9：4 个行情刷新目标全部 failed（含显式 DNS 失败），行情/持仓快照均为 0 |
| 任务 completed = 建议可用 | B3/B4/B5/B10：`VOL_LEDGER_REQUIRED`、`blocked_by_volatility_audit`、`drafts=[]`、`nextActions=[]`、`AdviceAction=0` |

## 5. 支付宝负例（同一版本复核）

- `POST alipay-one-click/preflight` → **200**，`status=blocked`、`canRun=false`；
  `llm = {configured:false, enabled:false, provider:"disabled", model:"disabled", failoverAvailable:false, maximumAttempts:1, failureCode:"llm_not_configured_or_disabled"}`；
  `currentAdvice = {status:"blocked_external", manualReviewEligible:false, executionEligible:false}`；
  `blockers = ["CURRENT_ADVICE_CONSUMER_NOT_READY","strict_llm_unavailable"]`。
- `POST alipay-one-click/run` → **409**，不返回业务 ID，`started=false`，同一组 blockers，**副作用增量 0**。
- 同一幂等键与同一请求体重复提交 → 仍 **409**、**零新增**。
- 拒绝之后，同花顺新业务 ID 仍可读回（200）。
- 口径：本隔离账本内严格 LLM 不可用，入口**必须**明确拒绝；**未伪造资格、未伪造供应商**。
- 支付宝与同花顺的差别是**入口闸门不同**：支付宝把「严格 LLM 不可用」直接作为 run 的硬拒绝；
  同花顺入口允许在 LLM 降级（`status:"fallback"`、`source:"deterministic"`）的情况下把任务跑完，
  但产物是空的——这正是「completed 却不代表可用」的根源之一。

## 6. 同花顺限制（结构性，不因本轮环境而变）

- `hostVisionOnly=true`、`singleConfirmationMode=true`：结构化事实只来自截图识别，零确认角色靠**单次人工确认**接受。
- `executionBoundary.userMustExecuteInBroker=true`：**任何买卖都必须由用户在同花顺手工执行**；
  系统不连券商、不建单、不自动交易。
- 即使草案齐备，`nextActions` 也只给 `manual_broker_review`：
  「在同花顺查重、核对可卖数量和现金后由用户手工操作」。
- `reconcile` 永远只是只读投影，不接受确认、不落库；因此它**不能**被当作「对账已通过」的判据。

## 7. 历史落点

- 合成种子布置了 2 条历史（`buy` / `foreign`，各带 `op-buy` / `op-foreign`），本轮**未改动**；
  诊断只新增 1 条 `DailyReviewRun`（与 47e/47f 口径一致）。
- 新记录落点：`DailyReviewRun`（`status=completed`、`triggerSource=agent`、`sessionType=manual`）
  + `Operation`（`type=daily_portfolio_review`、`status=completed`）+ `Advice`（`status=proposed`）+ `Alert`。
- `GET /latest?userId=default` 返回的即本轮新业务 ID，`status=completed`。
- 既有历史在新记录产生后仍可读回（200 / completed）。

## 8. 47f 的「空根初次 21 + 15 项」未被改动

- `tools/d47f-wf-verify.mjs` 字节未变；47f 的 `receipts/wf-r1/workflow-ths.json` 仍为 **21 项**检查、
  `receipts/wf-r1/workflow-alipay.json` 仍为 **15 项**检查，二者在本包内原样沿用（收口自检逐项核过项数与字节）。
- 本轮**没有**重跑 r5、**没有**重跑 wf-r1；47g 只新增一条**独立的最小诊断**单元（diag-r1…r4），
  其目的与判据与 21+15 项验收完全不同：诊断只判「证据是否取到」，不判「业务是否通过」。

## 9. 诊断方法与同版证明

- 复用**已安装态 47e**（只读绑定为 overlay lower）+ **47f 增补包 `payload/root`**（16 项作为 upper），
  得到与交付版**逐字节相同**的根；不安装、不装配、不重封、不复制整树、不写已安装态。
- 同版证明（`receipts/diag-r4/overlay-verify.json`，ok=true）：
  16 项根侧增补逐项 before/after 摘要与 `manifest.json` 一致；
  合并前 `root/build.ready` = `dc31947e…`（2,041 / 24,909,043）、
  合并后 `root/build.ready` = `ace22aec…`（2,042 / 24,920,157）、
  `root/C/backend/config` = `bb0aadc0…`（6 / 44,192）；
  运行入口 `index.js` = `c8eb9841…`、`planExecutionService.js` = `1ce21494…`。
- vendor 链接按 47f 同一契约工具根内物化，全量无逃逸审计 `links=5, escaping=0`。
- 围栏与 47f 逐条相同：systemd-run --user 唯一 unit、2CPU、MemoryMax=4G、MemorySwapMax=0、TasksMax=192、
  RuntimeMaxSec=330、`flock -n .serial`；无网络独占命名空间、独立易失 tmpfs 1792 MiB、仅 lo、无默认路由。
- 未接生产、未接真实 LLM 行情、未改交易/风控、未伪造资格、未产生任何真实交易。

## 10. 偏差与披露

- 诊断脚本的后端日志信号扫描**未接线**（`serverLogSignals.available=false`）；
  行情失败证据改由封存报告的 `relativeRotation.refresh.results` 给出（更强，且可复核）。
- 未布置 vol 历史行（夹具硬编码 `/work/C/backend`，宿主无该挂载点且不得新建）。
- 复现为**最小合成**：单树单段、2 个合成标的、1 张持仓截图；未复跑 47e 已验收项。
- 一处待核观察项：`decisionSummary.portfolioActionSummary.account` 取值为 `alipay`，
  与本次同花顺入口不符；本轮只如实记录，不做判定，留给 E 核实是默认值还是映射问题。
- `diag-r1`（rc=6，后端启动失败：vendor 包未物化）与 `diag-r2`（rc=9，诊断脚本按错误字段名查询库表）
  两次失败单元及其首因原样保留在 `receipts/diag-failures.json`，未被后续通过件覆盖。

## 11. E 需接续验证的缺口

| # | 缺口 | 为什么 D 不能在闭环内回答 |
| --- | --- | --- |
| G1 | 在**真实持仓 + 真实截图 + 真实行情**下，`reconciliationStatus` 能否脱离 blocked | 本轮隔离无网络、无真实账户、策略交接文件缺失；不得接生产与真实 LLM 行情 |
| G2 | `strategy_state.json` 缺失（ENOENT）是环境问题还是安装/装配遗漏 | 需在 E 的完整装配环境（装配三棵最终树 + UI/配置/外层脚本）下复现 |
| G3 | `VOL_LEDGER_REQUIRED` 的解除条件与所需账本 | 需真实波动账本；本轮合成账本不含该账本 |
| G4 | 草案齐备时 `nextActions=manual_broker_review` 分支是否成立 | 需 G1–G3 全部解除后才有草案 |
| G5 | `portfolioActionSummary.account` 在同花顺入口取 `alipay` 的成因 | 需读产品映射逻辑并做定点验证；本轮不判定 |
| G6 | 支付宝入口在严格 LLM 可用时的正例路径 | 本轮严格 LLM 不可用，按预期拒绝；不得伪造供应商 |
| G7 | 浏览器实测（双轨 API 与 5 入口导航） | 本轮禁止浏览器，属 E 职责 |
| G8 | 2 项性能与 6 项环境项 | 裁决中排除，属 E 职责 |

## 12. 证据索引（包内相对路径）

- `receipts/diag-r4/diag-ths.json`：同花顺最小诊断全量投影（reconcile/run/settle/读回/workflow/report.html/库/发现项/检查项）。
- `receipts/diag-r4/diag-volatility-result.json`：`volatilityWorkflowService.getResult` 结果面（草案、阻断项、执行边界、下一步）。
- `receipts/diag-r4/diag-alipay.json`：支付宝负例（preflight/run/重复提交）。
- `receipts/diag-r4/overlay-verify.json`：同版证明（16 项 before/after + 三层摘要 + 运行入口摘要）。
- `receipts/diag-r4/diag-acceptance.sanitized.json`：诊断汇总（13 项检查全 ok）与回执清单；原件含宿主标识，入包为脱敏投影，原件字节与 sha256 见 `evidence/diag-index.json`。
- `receipts/diag-r4/unit-identity.json`、`boot.sanitized.json`、`exit-check.json`、`wf-seed.json`、`unmount.json`：围栏与启动/退出/卸载证据；`boot.json` 原件不入包，原件字节与 sha256 见 `evidence/diag-index.json`。
- `receipts/diag-failures.json`：两次失败单元的单元名、rc 与首因（原样保留）。
- 复现命令见 `HANDOFF-E.md` §3 (3)。
