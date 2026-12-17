# M3-R0/R1 重复请求、异常恢复与过期计划

2026-12-16，Codex 子任务。**新增专项 3/3 通过；已有决策套件 11/19 通过，退出 1。** 不能据此验收整套双策略或生产工作流。

## 证据

使用已有 `makeCandidateFixture` 的合成身份、注入时钟和合成资格，实际调用 TwoStrategyApplicationService、AccountRepository、Prisma 和临时 SQLite。未调用生产服务、生产数据库、交易接口或研究回测。未运行会操作默认库的 `backend/scripts/verify-operation-recovery.ts`。

- 已有 `backend/scripts/platform/verify-two-strategy-decisions.ts:138`：在 reservation、plan、run、audit、command 五处分别注入错误，均未留下计划、预留或新增审计。第 177 行：中断的 queued 经新服务实例恢复为 failed，阻塞码仅 `RUN_INTERRUPTED_NO_REPLAY`；同请求重试仍 failed，75 ms 后原记录未重启、审计计数不变。第 222 行重复事实行幂等通过。
- 新增 `backend/tests/m3r0-recovery.test.ts`：对成功生成的 account-a 合成计划，分别在事务回调已执行但尚未提交、真实事务已提交但未返回结果两处抛出相同的 `ACK_LOST`。前者四项计数不变，后者已有一份效果。换正常服务实例重试相同请求后均为 1 个计划、1 个预留、1 条 decidePlan 审计、命令数较基线 +1。再次重复返回相等结果；同键改为拒绝并重算载荷哈希，精确报 `IDEMPOTENCY_CONFLICT`，四项计数仍不变。对应 `repository.ts:153` 的命令去重和事务写入。
- 旧第 345 行允许 `PLAN_EXPIRED|PLAN_NOT_ELIGIBLE`，无法单独证明过期分支。新测试先确认 succeeded、存在建议与截止时间，将时钟设为 expiresAt **相等瞬间**，仅接受 `PLAN_EXPIRED`，四项计数不变。对应 `twoStrategyApplicationService.ts:4371` 的资格与到期顺序。
- 新测试 TAP：tests 3 / pass 3 / fail 0 / skipped 0，退出 0。另对新增文件做 TypeScript strict 语法和语义检查，诊断 `[]`，非全库类型检查。

## 未通过与边界

原脚本 19 个 check 中通过行：110、118、122、134、138、166、172、177、222、341、345。以下按 check 起始行记录失败，未将观察到的错误推断为根因：

| 行 | 场景 | 实际结果 |
| --- | --- | --- |
| 107、246、284 | 双适配器、M02/M03、修改计划预留 | 期望 succeeded，实际 blocked_external |
| 203、231 | 外部事件结算、M01 | PLAN_NOT_ELIGIBLE |
| 273 | M04/M05 | Cannot read properties of null (reading 'legs') |
| 307 | M06/M07 | 期望 0，实际 3 |
| 327 | M08/M09 | 期望 ACCOUNT_CURRENCY_MISMATCH，实际 HOLDING_IDENTITY_CHANGED |

新增恢复测试限于合成 account-a 的 decidePlan；模拟的是事务边界回执丢失，不覆盖真实断电、跨进程重启、HTTP/MCP 客户端自动重试或生产账户。不得据此用新键盲重发。

## M3-R0：八项首错归因

**七项共用过时的 ETF 夹具，其中一项还存在后续断言漂移；第八项是负例同时触发两道保护。未发现这八项能证明的产品实现缺陷。** 这是隔离诊断，不是修复后整套通过。行号均指上表原脚本，首错行是实际报错的断言或调用，非最早形成异常状态的位置。

| check / 首错行 | 首错链与归类 | 补齐前置后的独立对照 |
| --- | --- | --- |
| 107 / 108 | account-a 成功，account-b 三项阻塞，状态断言失败；夹具 | 两账户均 succeeded |
| 203 / 205 | 未检查阻塞状态即接受计划，服务拒绝；夹具且另有旧断言 | 提交、部分成交、取消、结算通过；220 行重复结算先命中来源去重，详见下文 |
| 231 / 235 | 同一资格拒绝，尚未进入 record_only 结算；夹具 | M01 命中 SETTLEMENT_FILL_MISMATCH，账户上下文不变 |
| 246 / 257 | 超额卖出负例通过，但合法双卖腿仍被三项阻塞；夹具 | M02/M03 预留不足、取消单腿和替换计划断言通过 |
| 273 / 277 | blocked_external 的 advice 为 null，测试用非空断言读 legs，在调用服务前抛错；夹具及测试缺少前置检查 | M04/M05 重算要求、旧计划变 stale 和输入改变拒绝均通过 |
| 284 / 295 | 初始计划状态失败，未触达重算器；夹具 | 不安全修改拒绝且无预留，安全修改按修改后金额预留 |
| 307 / 313 | 直接 evaluatePlanning 基线已有 3 个阻塞，非后续过期负例失败；夹具 | M06/M07 新鲜度、资格缺项、日历缺失与截止时间断言通过 |
| 327 / 336 | 同一 holdingId 改币种，身份连续性先拒绝；负例设计与预期漂移 | 保留原持仓并新增独立异币行命中 ACCOUNT_CURRENCY_MISMATCH；精度和来源冲突分开执行均命中原预期 |

### 夹具对照

原脚本 19–25、52–84 行只提供注册表摘要，没有可校验的 registries 条目及成员证明；交易区间缺少与报价相同的 sessionId。不是简单的“没有日历”。`industryEtfAdapter.ts:378–387,414–424,443–445` 分别校验注册表、报价和成员；`quoteEvidence.ts:22–30` 只接受同名时段。运行阻塞后，`twoStrategyApplicationService.ts:4371` 在过期检查前拒绝无有效建议的计划。

在下方相同隔离环境用 `node --import tsx --input-type=module -e` 做内存对照。复用 makeCandidateFixture 和其固定时钟，不替换校验器。取 account-b 的 evidence，以 registrySha256 为键，构造同 releaseId、ruleSha256 的合成注册表，成员取 instrumentId、symbol、market、currency，表和成员均从夹具时钟生效、无截止；verifiedArtifacts 将表的独立 sourceRef 绑定到 hash(registry)。另一变量仅把 CN 首个 tradingInterval 的 sessionId 设为原报价 sessionId。

| 合成输入 | evaluatePlanning 实测 blockers（按顺序） |
| --- | --- |
| 原夹具 | ETF_REGISTRY_REQUIRED、MARKET_CALENDAR_REQUIRED、ETF_REGISTRY_MEMBERSHIP_REQUIRED |
| 仅补表及验证摘要 | MARKET_CALENDAR_REQUIRED |
| 仅补时段标识 | ETF_REGISTRY_REQUIRED、ETF_REGISTRY_MEMBERSHIP_REQUIRED |
| 两者齐备 | 空；普通买入与合法双卖腿均可生成并接受 |

后续对照从只读原文件逐段取 108、204–220、234–243、249–270、276–281、286–305、310–324 行，用 TypeScript transpileModule（ES2022）在内存执行原断言体；每组独立合成身份，双卖腿沿用原数量参数。六组通过，只有 204–220 在最后一条失败。与原套件共享夹具和顺序不同，不替代全套回归。

### 两处拒绝顺序

- **203**：219 行仅换 brokerExecutionId，复用相同 evidenceRef 和 settled 事件类型。`twoStrategyApplicationService.ts:4563–4565` 来源行去重早于 4611 行预留状态和 4727 行已结算检查。实测原来源报 `ECONOMIC_FACT_ALREADY_RECORDED`，仅换新合成来源报 `RESERVATION_NOT_ACTIVE`。两次拒绝前后账户上下文、execution-fact、reservation、settled-fill 读回一致，不是重复入账。
- **327**：原负例修改已有行而未改变账户币种。服务 3397 行账户币种检查通过，3403 行调用 `assignmentHistory.ts:71–76` 拒绝旧身份变更，先于 3406 行调用 `industryEtfAdapter.ts:259` 的币种检查。对照保留原行，新增唯一持仓、资产及代码并提供元数据，异币行触发原期望。单独运行原默认夹具的其余两项分别得到 `DECIMAL_PRECISION_EXCEEDED`、`SOURCE_IDENTITY_CONFLICT`。仅换持仓 ID 会触发关闭核对，复制原资产会触发重复持仓，均不适合作币种单因负例。

## M3-R1：待处置与验收

工程测试负责人在获准的隔离测试修改范围内接续，本次只记录，不改旧测试或产品。

1. 修订合成输入并保留上表缺表、缺时段负例；另测缺成员。所有正例在访问建议或接受前先断言 succeeded、无阻塞且有建议。不得放宽注册表、成员、时段或资格校验。
2. 将 203 的同来源与新来源重复结算拆成两个精确拒绝断言，分别核对上述四类状态不变。将 327 拆为身份变更、独立异币行、精度、来源冲突四例，逐例核对拒绝码和上下文不变。不用宽泛正则吞并不同错误。
3. 在新临时库按原顺序跑全套，原 19 组覆盖全部通过、拆分及新增负例全过、退出 0；恢复专项仍须 3/3。若有效夹具仍被拒绝、负例获准或拒绝后出现经济状态变化，保留最小复现和读回差异，转工程实现缺陷核查。当前不具备整套放行证据。

## 复现

仓库根目录，Linux、Node v22.22.1，需支持非特权用户命名空间。每条命令独立运行下方完整块一次，只替换块内最后的 node 行。新 PID、网络、挂载和用户命名空间，临时根 96 MiB tmpfs，仓库仅挂载所列代码、依赖和测试为只读，不挂载宿主数据库、配置目录或 .env。退出即释放结果与库。初次普通 bind 挂载失败，改递归绑定；随后修正精简 PATH 下的 chroot 绝对路径，两类失败均未进入测试。

```bash
env -i PATH=/usr/bin:/bin unshare -Urnm --fork --pid bash -eu <<'NS'
mount -t tmpfs -o size=96m tmpfs /tmp
r=/tmp/root
mkdir -p "$r"/{dev,proc,tmp,work/candidate/backend,etc}
cd backend
for src in /usr /dev/null /dev/urandom /etc/os-release /etc/ld.so.cache src scripts/platform node_modules package.json tests; do
  dst="$r$src"
  [[ $src = /* ]] || dst="$r/work/candidate/backend/$src"
  mkdir -p "$(dirname "$dst")"
  if [[ -d $src ]]; then mkdir -p "$dst"; else touch "$dst"; fi
  mount --rbind "$src" "$dst"
  [[ $src = /* ]] && continue
  mount -o remount,bind,ro,nosuid,nodev,relatime "$dst"
done
ln -s usr/bin "$r/bin"
ln -s usr/lib "$r/lib"
ln -s usr/lib64 "$r/lib64"
mount -t proc proc "$r/proc"
export FAMS_RESEARCH_SANDBOX=platform-candidate-v1 FAMS_PLATFORM_CANDIDATE=1
export DATABASE_URL=file:/work/candidate/test.db FAMS_SQLITE_DATABASE_PATH=/work/candidate/test.db
/usr/sbin/chroot "$r" bash -eu -c '
cd /work/candidate/backend
node --import tsx --test tests/m3r0-recovery.test.ts
'
NS
```

原套件的 node 行（预期本次退出 1，逐项结果见上）：

```bash
node --import tsx scripts/platform/verify-two-strategy-decisions.ts --out /work/results
```

新增文件类型检查的 node 行：

```bash
node -e "const ts=require(\"typescript\"),file=\"tests/m3r0-recovery.test.ts\",p=ts.createProgram([file],{module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ES2022,strict:true,skipLibCheck:true,noEmit:true}),s=p.getSourceFile(file);if(!s)throw Error(file);const d=[...p.getSyntacticDiagnostics(s),...p.getSemanticDiagnostics(s)];console.log(d.map(e=>[e.code,s.getLineAndCharacterOfPosition(e.start).line+1,ts.flattenDiagnosticMessageText(e.messageText,\" \")]));process.exitCode=Number(d.length>0)"
```

核对时 SHA-256（路径相对 backend）：

```text
f3bc48170407b2024c25c662c94c8a11844015842f1e641a28dcc45d0d1a3e74  tests/m3r0-recovery.test.ts
35ef02bc7231b4f29e051f9a1bf26755fd536758cf06c9eb07e35b92a8a9f747  scripts/platform/verify-two-strategy-decisions.ts
dbe704bfe75aa4bf8117d381493fed45368016cc5df31d5c1299451e7213795a  src/platform/account-context/repository.ts
972f34ebe3377c33d9834c5b62fff5c77fd0aaa4d4a50ee3182135233ecd7fe4  src/services/investment-workflow/twoStrategyApplicationService.ts
```
