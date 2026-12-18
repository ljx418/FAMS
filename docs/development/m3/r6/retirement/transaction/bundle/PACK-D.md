# 第 47 批 D 闭环 47g · 工程包交付说明（PACK-D）

本包是可直接提交的相对目录：不含真实账户、绝对宿主路径、原始大日志、平台二进制、全量 rows 快照与构建产物。
所有入包文件均通过脱敏闸门（无宿主家目录路径、无主机名、无二进制、单文件 ≤256 KiB）。
精确摘要见 DIGESTS.md 与 SHA256SUMS.txt；证据索引见 EVIDENCE.md 与 evidence/index.json。

**本包 = 47f 已核内容的机械沿用 + 47g 的精确追加/替换。** 47f 的 `ui47f/READY.md` 与 `ui47f/export` 未被覆盖；
47g 未重测 r5、未重测 wf-r1、未改任何 D 指纹。47g 只做三件事：
(1) 纠偏 `HANDOFF-E.md` 的命令形状（绝对路径变量、preflight 前置、`.serial` 全局共用、去除会话目录串）；
(2) 补齐 47e 的可复用回归资产与 47f 增补包的再生来源；
(3) 用同版隔离最小诊断解释同花顺 `reconcile=blocked` 与 `run` 确认后 `completed` 为何并存。

## 1. 结论

| 项 | 结论 | 证据 |
| --- | --- | --- |
| 正式空根安装验收（唯一新增验收模式） | **通过**：rc=0、result=success、mainTerm=code=exited/status=0、单元 swap 峰值 0B | receipts/empty-root-r5/* |
| 同花顺波动正式入口安装后复验 | **通过**：真实业务 ID、读回 completed、重复零新增、单改约束 409 | receipts/wf-r1/workflow-ths.json |
| 支付宝仓位正式入口安装后复验 | **通过（按预期明确拒绝）**：409 + 真实阻断项 + 零写 + 历史仍可读回 | receipts/wf-r1/workflow-alipay.json |
| 两工作流复验汇总 | **通过**：missing=[]、failedChecks=[] | receipts/wf-r1/wf-acceptance.sanitized.json |

本轮未改动任何已过关候选；r5 与 wf-r1 已单独复核通过，**不再重测**。

## 2. 交付清单（包内相对路径）

- PACK-D.md：本文件。
- HANDOFF-E.md：交接给 E 的相对输入与复验命令。
- DIGESTS.md：包内全部文件的精确 sha256 与字节数。
- SHA256SUMS.txt：可直接用于 `sha256sum -c` 的自检清单。
- selfcheck.json：收口自检结果（空白、末尾换行、宿主标识、悬空引用、补丁复原、关键回执）。
- EVIDENCE.md、evidence/index.json：小型脱敏证据索引（围栏单元判定字段 + 入包/未入包回执摘要）。
- src/planExecutionService.before.ts、src/planExecutionService.ts、src/planExecutionService.diff：
  补丁源与可核验源差异。差异为 **-U0（无上下文行）**，因此不存在「上下文整行空格」；新增/删除行均无行尾空白，
  按 git diff --check 口径复核无空白错误。包内复核方式：
  `patch src/planExecutionService.before.ts src/planExecutionService.diff`，已实测应用结果逐字节等于 after
  （sha256 见 §3）；收口自检另以内存确定性应用器复核同一结论。差异头为 a/C/backend/... 与 b/C/backend/...，
  在含该相对路径的根上按 -p1 语义用 `git apply --unidiff-zero` 亦可应用。
- tools/：本轮安装、装配、层复核、属主审计、负例、围栏、探针、退出核验与两工作流复验的全部源码（35 个）。
  其中 tools/d47f-wf-seed.mjs 与 tools/d47f-wf-verify.mjs 即两工作流复验用例；tools/d47f-wf-isolate.sh、
  tools/d47f-wf-entry.sh 为其专用隔离内层与入口。
- receipts/：精选小型脱敏回执。含原始大日志或宿主标识的回执只以「脱敏投影」入包，
  原件 sha256 记录在 EVIDENCE.md；未入包者仅留摘要。

### 2.1 47g 相对 47f 的精确追加/替换

| 动作 | 包内路径 | 说明 |
| --- | --- | --- |
| 替换 | `HANDOFF-E.md` | 47g 修正版（绝对路径变量、preflight 前置、`.serial` 全局共用、去除会话目录串、一致清单）；47f 原文摘要记于 `evidence/handoff-e-47f.json` |
| 替换 | `PACK-D.md` | 本文件：47f 正文沿用 + 2.1/§9 追加 + §7 再生方式改为 47g |
| 追加 | `EXPLAIN-BLOCKED-COMPLETED.md` | blocked/completed 并存的机制、阻断项、业务影响、支付宝负例、同花顺限制、历史落点、E 缺口 |
| 追加 | `REGRESSION-47E.md` | 47e 三项新增并发控制用例、106 单元原始结果与复算、增补再生来源、完整回归所需私有物 |
| 追加 | `regression/` | 三项用例源码 + `full-regress.txt` + `full-regress.log.report.json` + `REGRESS-106.md` + `REGRESS-106.json` + `regress-106-recompute.mjs` |
| 追加 | `tools/` 下的 `d47g-` 前缀工具 | 47g 最小诊断工具链：`d47g-heavy.sh`、`d47g-peak.sh`、`d47g-diag-entry.sh`、`d47g-diag-isolate.sh`、`d47g-diag-verify.mjs`、`d47g-diag-result.mjs`、`d47g-diag-summary.mjs`、`d47g-overlay-verify.mjs` |
| 追加 | `receipts/diag-r4/` | 最小诊断脱敏回执 |
| 追加 | `receipts/diag-failures.json` | 两次失败诊断单元的单元名、rc 与首因（原样保留） |
| 追加 | `evidence/diag-index.json`、`evidence/handoff-e-47f.json` | 47g 诊断回执索引；47f 版 HANDOFF-E.md 的原件摘要 |
| 沿用（字节未变） | `tools/d47f-wf-verify.mjs`、`receipts/wf-r1/*` | 空根初次 21 项 + 15 项检查未被改动 |

## 3. 精确摘要（关键钉死值）

| 对象 | 值 |
| --- | --- |
| 封版 bundleDigest | 168a155f2d05c3cd55e91c7fe14e5c2f1efb2e2b021b2d752a835f638071ae8b |
| 封版规模 | 23 卷 / 88,934 条 / 233,670,416 字节 |
| 增补包 manifest / files.txt | 33c8f332c6772fd2ef582f8c42e68b0fb1cbb3d5b613cc9d6a46d36e73039fad / 3db8706a483c5d52a39670966b84ff6614a2cd8921cd85b9da9a203e96b8c740 |
| 源 before → after | 8397eccfcb43658ef9d0820b3c5deba84270970775d7f1a00a8cea3541280dbe（19,971 B）→ 77e38df3dbc257f3533d0f76d7126a196da312865bf302616aba03fafe6b950c（23,803 B） |
| 账本 rows before → after | 2f17d527c92f0b7299e856349af491d127bb2f6eabbb885c8534c2ca72999401（1,113,988 B）→ 6c938ecf2a365ba00041df223d1a12c96c3107ec2097c03674342061f61f7684（1,113,996 B，3,123 行） |
| 根侧 build.ready 增补前 → 增补后 | dc31947edd9ef69f228b7740beb8c40feaa1e74bb45b3142c59505e1d64f597b（2,041 / 24,909,043）→ ace22aec8e2bb76e7aab7404442e179658dc10fc4a9aa1a4127844a1f310a615（2,042 / 24,920,157） |
| 装配三段 legs | bcd6449461b1000f82d0971a8ef9b848a9f3b34231cdc7925057be3967fa8341 / 4c801f2b2fafc42352bfb461f563bb93cff72d4a4b65b7486c55c55fc6224c71 / 0d6fec35361ed1122c9d4e79cdd1c24c53c9e8e022781e42220fb82912e69b61 |
| 三段 counts | 1963 / 1921 / 1921 |
| 安装后根 | 条目 88,938（文件 81,957 / 目录 6,976 / 链接 5），字节 1,082,630,317 |
| 新根运行入口 | C/backend/dist/index.js = c8eb98412b126a2449074d8a05f27d3736f2009721002b7e5b45f8d39a272d67；services/trade-ledger/planExecutionService.js = 1ce214946ada8e2fd9ae6be41918f58e29d84dbc76fd62e36c099feb80aef6e5 |

包内每个文件的 sha256 见 DIGESTS.md；层摘要（13 层）见 receipts/*/verify-trees.json。

## 4. 本轮验收证据

### 4.1 正式空根安装验收（r5，唯一有效验收）

单元 fams-d47f-empty-root-r5-20261218T010305Z-4052541：rc=0、result=success、mainTerm=code=exited/status=0、
峰值 1,690,480,640 字节、单元 swap 峰值 0B、运行时长 27.086s。要点：

- 无网络独占 user/mount/pid 命名空间；独立易失 tmpfs 严格 1,879,048,192 字节、nr_inodes 200,000；
  uid_map/gid_map 均为单一映射；仅 lo、无默认路由。
- 单元内包身份校验与封版钉死值一致；23 卷闭包离线安装，链接物化、无逃逸。
- 16 项根侧增补写入；装配三棵最终树；13 层层摘要独立复核全部等于钉死值。
- 属主/权限/类型审计通过（全部 uid/gid 0，无 setuid/setgid/sticky，普通文件 nlink=1）。
- 从全新根离线启动并探活通过；启动前已验证 SQLite 备份回执 integrityCheck=ok。
- 后端以 TERM 终止并核 wait 真实退出码；本人子进程与端口确已退出。
- 根侧写前拒绝负例 17 例 0 失败（增补前基线 + 未布置对照口径）。

### 4.2 两工作流安装后复验（wf-r1）

单元 fams-d47f-wf-r1-20261218T012216Z-4061516：rc=0、result=success、mainTerm=code=exited/status=0、
峰值 1,714,814,976 字节、单元 swap 峰值 0B、运行时长 37.790s。
本轮为**同一围栏内独立新根的专门一轮**：重新安装 → 装配 → 13 层层摘要复核（逐层证明与已核 D 安装态同版，
不由源码替代）→ 属主审计 → 合成种子 → 离线启动 → 两条正式业务入口最小合成复验 → 退出核验 → 卸载核实。
不重跑全集（未执行根侧负例、包侧负例、tar 小样本与回环小样本，均已在各自单元完成并留证）。

**同花顺波动（receipts/wf-r1/workflow-ths.json，ok=true，failedChecks=[]）**

- 新根原版摘要：封版/层/运行入口摘要见该回执 rootOriginal 字段，且 distIsBuildReady=true。
- 实际状态码：reconcile 200、首次 run 200（confirmation_required，无业务 ID）、带确认 run 200、
  同 ID 读回 200、既有历史读回 200、重复提交 200、单改约束 409。
- 真实业务 ID：7aeabf51-ea1d-41e3-b0be-bf5481a9ab88（operationId 1d978178-d2b6-4915-8c97-c62993392204）。
- 同 ID 读回/历史：reviewId 一致、含 operationId、status=completed、operation.status=completed、userId=default；
  结算轮询 7 次后收敛 completed；既有历史 buy 读回 200 completed。
- 副作用：整段恰好新增 1 条 DailyReviewRun（另有 1 条 Operation）。
- 重复无新增：首次原始确认体（含首次 confirmedAt 与 checkHash）原样重放 → 同 ID、reused=true、新增副作用 0。
- 风险拒绝原因：仅改 confirmation.confirmedBy → 409、业务码 CONFLICT（daily_review_idempotency_key_conflict）、
  零写、不返回业务 ID。

**支付宝仓位（receipts/wf-r1/workflow-alipay.json，ok=true，failedChecks=[]）**

- 新根原版摘要：同上（同一新根、同一层复核回执）。
- 实际状态码：preflight 200、run 409、重复提交 409、拒绝后历史读回 200。
- 风险拒绝原因：blockers = ["CURRENT_ADVICE_CONSUMER_NOT_READY","strict_llm_unavailable"]；
  preflight status=blocked、canRun=false、started=false、llm.enabled=false、
  llm.failureCode=llm_not_configured_or_disabled、currentAdvice.status=blocked_external。
  **本隔离账本内严格 LLM 不可用，入口按预期明确拒绝；未伪造资格、未伪造供应商。**
- 零写：run 前后业务状态摘要不变、副作用增量 0、不返回业务 ID。
- 重复无新增：同一幂等键与同一请求体重复提交 → 仍 409、零新增。
- 历史：拒绝后同花顺新业务 ID 与既有 buy 历史仍 200 completed。

两份回执均标注 realAccount=false、realService=false、trade=false，仅打本单元私有回环。

## 5. 偏差与披露

1. **47e：失败尝试的内层回执被覆盖（如实转述）**。47e 覆盖安装的 4 次失败尝试，其内层 JSON 回执目录
   在后续重跑中被复用覆盖，仅保留 unit journal 与 pipe 原文（见其 RECEIPTS.md §2 末与 PACK-D.md §5.2 B6）。
   本轮**不重犯**：r1–r5 与 wf-r1 各自独立回执目录，全部保留，失败单元与首因见 EVIDENCE.md §1/§1b。
2. **47c：重复整树偏差（如实转述）**。上轮 d47c-d3.sh part=b 曾真实解压约 1.25 GiB 整树再清理，
   其 4 项正例不采信，且上轮「未复制整树」的表述与事实不符（见 ui47d 的 RECEIPTS.md §4 与 CANDIDATE.md）。
   本轮未执行该脚本、未在磁盘建第二份依赖整树、未重封 23 卷、未做全包解压。
3. **本轮自身偏差**：
   - 未布置 vol 历史行。夹具 tests/r4volFixture.ts 硬编码断言 cwd=/work/C/backend 与
     DATABASE_URL=file:/work/C/test.db；宿主不存在 /work，且不得在宿主根文件系统新建挂载点，
     故本轮只布置 buy / foreign 历史与持仓截图。同花顺正式入口本身仍被真实执行并产生新业务 ID。
   - 复验为**最小合成**：单树单段，未复跑 47e 已验收的跨树重放、闸门探针、requireLlmSuccess 探针与跨渠道探针。
   - 对账入口 HTTP 200 但业务状态为 blocked（本轮只布置 holdings 角色截图）；随后 run 仍按
     「确认闸门 → 带确认 → 生成业务 ID」收敛为 completed。与 47e 口径一致（47e 未对 reconcile 业务状态做断言）。
   - 隔离无网络下，后端曾尝试外部行情抓取并失败（域名不可解析），工作流仍收敛为 completed；未伪造数据源。
   - 支付宝 409 响应体不含 code/message 字段，拒绝原因以 blockers 数组为准（已原样记录）。
   - 围栏日志中的宿主层 swap 使用量非零；判定以**单元** swap 峰值 0B 为准。
4. **失败不可冒充通过**：本轮全部失败单元（r1 rc=6 tar 属主、r2 rc=5 原像目录、r3 rc=6 回环未启用、
   以及更早的小样本/前置/负例失败）均原样保留在 EVIDENCE.md §1 与 §1b，未被后续通过件覆盖。

## 6. 未做 / 不做

- 未改产品、服务、账号、数据、资格、交易纪律与测试时限；未改已过关候选。
- 未重测 r5 与 wf-r1；未重跑 47e 已验收项（106 单元全量回归、官方 A→D、冲突/后代、三并发等）。
- 未使用 Git、网络、其它模型/代理、宿主 Windows、浏览器、现役服务或真实账户；未产生任何真实交易。
- 未重封 23 卷、未复制依赖/载荷整树、未做全包解压、未执行任何递归清空或覆盖旧回执。

## 7. 再生方式

本包的导出器与收口自检器属**私有侧工具，不在本包内**（公开包不得含任何宿主标识相关逻辑）。
在私有侧工作区按下列形状即可完整再生（导出器会把手写文档从私有侧 docs/ 一并带入包根）：

1. 导出：`node <私有侧>/d47g-export-build.mjs --ui47g <ui47g> --ui47f <ui47f> --out <尚不存在的 export>`（以 47f 已加封的 export 为只读基线）
2. 收口自检与加封：`node <私有侧>/d47g-export-finalize.mjs --export <export>`
3. 自检：`cd <export> && sha256sum -c SHA256SUMS.txt`

导出器拒绝非空输出目录，因此再生不会覆盖旧包；手写文档的私有侧源文件位于 `<ui47g>/docs/`，修改后重新导出即可。

**增补包本身的再生**不在导出器范围内：按 `REGRESSION-47E.md` §3，用本包 `tools/d47f-increment-build.mjs`
+ `tools/d47f-contract.mjs` 从 47e 薄增补 payload 与 D 的 R 增量目录重建，产物摘要必须回到
`33c8f332…` / `3db8706a…`（19 条目）。

## 8. NEED / BLOCKED

本轮**无**外部阻塞，也**无**需授权的仓外动作：未产生 BLOCKED.md 与 NEED.md。

## 9. 47g 本轮新增

### 9.1 命令纠偏（已核事实）

47f 版 `HANDOFF-E.md` 把 `--tools tools`（相对）传给只收绝对路径的入口：三个入口以退出码 5 拒绝、
`d47f-preflight.sh` 以退出码 2 拒绝；且围栏以 `-p WorkingDirectory` 改 cwd，相对脚本路径同样无效。
47g 版改为：进入目录后 `pwd -P` 得到绝对路径变量（包根 / tools / 工作根 / 回执根 / 载荷），
preflight 排在安装之前，`--out` 区分「preflight 为尚不存在的文件、入口为已存在的空目录」，
并写明 `.serial` 位于工作根、全部重项必须共用同一个工作根。47f 原文与摘要保留，未被覆盖。

### 9.2 47e 回归资产与增补再生来源

见 `REGRESSION-47E.md`。要点：三项新增并发控制用例**不在 23 卷内**（封版 `C.tar.xz` 的 `/tests/` 成员 254 条、
`d47e-*.test.ts` 命中 0 条；增补包也不含 `.test.ts`），47e 靠运行时注入，因此源码随包交付；
106 单元原始结果随包交付并附复算器，复算值与 47e 记录值逐项相等。

### 9.3 同版隔离最小诊断

见 `EXPLAIN-BLOCKED-COMPLETED.md`。单元 `fams-d47g-diag-r4-20261218T015308Z-4081050`：rc=0、result=success、
mainTerm=code=exited/status=0、单元 swap 峰值 0B、峰值 241,942,528 字节、运行时长 15.546s。
结论：reconcile 是只读投影、不接受也不持久化单次确认；带确认的 run 以确认包重新对账后翻转就绪态并启动复核；
完成后 reconcile 仍为 blocked，且封存报告自身的 `reconciliationStatus` 仍为 blocked、结果面 `drafts=[]`、
`blockers=["VOL_LEDGER_REQUIRED"]`、`nextActions=[]`。**HTTP 200 与任务 completed 均不等于对账通过、行情成功或建议可用。**

### 9.4 未做

未重测 r5 与 wf-r1；未重跑 47e 已验收项（106 单元全量回归、官方 A→D、冲突/后代、三并发）；
未改产品/服务/账号/数据/资格/交易纪律/测试时限；未使用 Git、网络、其它模型/代理、宿主 Windows、浏览器、
现役服务或真实账户；未产生任何真实交易；未做递归清空或覆盖旧回执；未重封 23 卷、未复制依赖/载荷整树。

## 10. v3 公开投影（机械兼容修正）

本包是 export-v2 的公开投影，v2 原样保留，未清理。相对 v2 只有两类机械改动：

1. 8 个 *.log 统一改名为 *.txt（Git 对 *.log 忽略）：regression/full-regress.log -> regression/full-regress.txt；
   receipts/diag-r4 目录下的 7 个 stage 日志同样改为 .txt；full-regress.log.report.json 名称不变。
2. 真实根前缀（含随机后缀的本批 replay 状态目录）替换为固定 <WORK>/d47/（命中 6 处）。

对应工具（tools/d47g-diag-isolate.sh 的 stage 日志名、regression/regress-106-recompute.mjs 的读取名）、
文档、索引与发布清单一律改用投影名与新值；原始 sha256 与字节数作为来源保留在 evidence/projection-v3.json。
本轮未重跑任何安装、诊断或原始业务。
