# R6a · 同类卷与双路联验

在 [binding](../binding/README.md) 完成并保留原始 N、回退补丁和编译清单的隔离环境执行。仅测试，禁止应用到现役目录。测试扩展不改变运行入口。

| 证据 | 结果 | 限制 |
|---|---|---|
| [51 组回归 + 三项旅程](checks.json) | 326 项，另 19 个原决策断言；分批运行，不重复加总此前 160 项 | 含明确拒绝，不代表策略资格或整体验收 |
| 支付宝 | 仅记账来源时 REST 403。独立补充九文件合成观察来源后，预检 200、同键两次 409，服务与 MCP 均为 CURRENT_ADVICE_QUALIFIED_LIVE_LEGS_REQUIRED；预算和历史不变 | 观察组另计 1 项。无匹配实例，不生成草案 |
| 同花顺 | 正式服务消费合成行情；父复盘要求重锚，决定后子任务、下一次复盘均经排队、运行、完成，分别封存一份草案 | 断网下其他行情来源失败，非完整现场行情，不提交交易 |
| 研究 | 合成心跳从双路有效经单路失效至双路失效，缓存命中仍拒绝过期信号，历史可读 | 不证明真实研究进程在线 |
| [双前端直连](http.json) | 两套冻结页面分别实测三种复盘和历史入口。正常退出，98 张表内容未变；健康配置单独观察 | 历史会话及目录成功，损坏详情 409；正向详情另见历史专测 |

## 复现

```bash
set -eu
pkg=$PWD/docs/development/m3/r6/volume
cd "$W"
git apply --check "$pkg/journey.patch"
git apply "$pkg/journey.patch"
flock .serial bash probe13.sh
bash volume.sh roundHot roundCold roundDrain
bash volume.sh journeySwitchCold journeySwitchDrain journeySwitchHot
bash volume.sh journeySwitchPort journeySwitchAck journeySwitchInterrupt
for name in Position PositionObserved Research Vol; do
  flock .serial bash isolate6.sh node --import tsx --test "tests/r6journey$name.test.ts"
done
```

直连模板将 @REPLAY_ROOT@ 和 @UI_ROOT@ 替换成两个经核实的本机绝对隔离目录后再应用，后者须已有 ui6/Nbaseline、ui6/Cguard 和校验凭据。运行 bash isolatedUi13.sh，终行应为 DIRECT13_PASS。不得指向现役前端或生产端口；同端口号位于仅 lo 的独立网络。

同类卷是 Windows C 盘用户临时目录的 9p 文件系统，每轮唯一合成库，dist 只读，依赖和脚本仍在 Linux 环境。不清操作系统缓存；冷启动指新进程。首次三场探针只复制 C 和回退产物；六场脚本另核验原 N。每批完成后核对产物摘要和退出状态，限本批回收，保留失败摘要。脚本不自动删除未知残留。

## 服务切换（不含发布器安装时间）

[计时与回退专项](switch.json)：正常三场 20.124、24.350、17.546 秒。首组故障第三场子进程仍固定 tmpfs 判断，9p 上未进入中断。子进程改为独立核对卷类型和任务目录，故障组重新连续三场：38.639、36.669、59.100 秒。最慢逆向 40.319 秒，统一中止线 120 秒。分段与全程分别向上取整。监督者中断不是发布器中断。三批临时目录均已回收。

## 回退缺陷

普通同键复用通过不等于重锚决定重试通过。原回退补丁实测：已拒绝重试返回 REANCHOR_CANDIDATE_NOT_ACTIVATABLE 且发生提交；已同意重试复用子 ID 仍发生提交。切回 C 后 REVIEW_BUDGET_UNRESOLVED。两次重试和预算三个断言均失败。下面的新增保护只适用于回退基线；不能把旧补丁测试时间当作修复后放行依据。

仅在一次性复建的 W 中，先按上文应用 journey.patch，再应用 negative.patch 和 concurrent.patch；末项为 MiniMax Code M4 编写、总控复验的两种决定并发重试。将原 rollback/N/backend/dist 复制到空的 check13/rollback/N/backend/dist，在 check13/rollback 下应用 rollback-only.patch。只修改回退副本三个文件，不得用于正常启动或发布。核对 N/backend/dist 按 C 排序的相对路径 sha256sum 列表摘要等于 switch.json 的 afterRepair.digest，再在测试壳副本内仅把回退挂载源替换为该 check13/rollback/N/backend/dist。以 --rollback 逐个执行 r6rollback{Anchor,AnchorNegative,W,Boot,Ledger,Account,Capture,H}.test.ts，34 项通过。

范围：完整已决同内容只读复用，冲突不写入，不派发；缺子或新决定不能在回退期间新建，仍需由 C 安全续办。独立写入口、启动恢复静默、完整安装和补丁后整组演练仍需验证。
