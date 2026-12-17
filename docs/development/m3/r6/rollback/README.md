# R6a 原安装回退补丁

2026-12-17。只作为已有 FAMS 的回退基线；不产生新的日常运行版本，不替换原归档，不上线。源候选 201605e9。现役安装仍保留，历史失败见[原证据](../evidence.json)。禁止直接在生产目录应用补丁。

## 差异边界

| 原入口 | 允许的差异 | 不包含 |
|---|---|---|
| normalServer | 获得写锁后，在旧启动恢复前拒绝未结束任务或持有租约的记录 | 不抢锁、改状态、清库或重放 |
| dailyReview / dailyReviewService | 核所有者、原输入、关联与事务内复查；同参原回执，异参拒绝 | 不换计算器、模型、费率、调度 |
| screenshotCaptureService | 对 C 已确认批次核原行、账户、确认人及执行策略；相同请求只读复用，已核对状态不可倒退 | 不重新录入、不重新生成交易 |
| tradeLedgerService | 核批次、来源、归属、状态与回执；条件更新与创建回执同一事务 | 不改变资金计算、成交匹配或账本格式 |
| portfolioBacktest / operation / rollbackArchive | 按原路由装入 R5 只读校验；核摘要、退役引用、权限与终态，防通用接口暴露原始记录 | 不运行回测、不授予晋级或生产用途 |
| platformWorkflowComposition | 仅本机显式 grant 可声明 archive.read，原 REST、MCP 配置不扩大 | 不引入身份系统，不能把 C 全配置传给旧版 |

只保留一个差异补丁 only.patch，另一个 harness.patch 只给隔离测试用。新增文件 rollbackArchive.js 为随原进程加载的只读函数，无进程、端口或依赖新增。不会从 C 加载业务代码。目标是已冻结的安装 JS，不重编 N 的旧源码，不依赖原 source map 作为补丁行号。

## 复建和复验

先按[上级说明](../README.md)在默认私有状态目录重建空白 W，完成 build.sh 后回到仓库根。严禁指向现役或已有批次。准备脚本校验 N 整树、C 编译清单、补丁输入与输出，拒绝已有 rollback 目录。

```bash
bash docs/development/m3/r6/rollback/prepare.sh "$W" || exit 1
cd "$W" || exit 1
for scope in W H Account Capture Ledger Boot; do
  flock .serial bash isolate6.sh --rollback node --import tsx --test "tests/r6rollback${scope}.test.ts" || exit 1
done
flock .serial bash isolate6.sh --rollback node --import tsx --test tests/r6switch.test.ts
```

不带 --rollback 时继续使用原 N。有效替身须以回执中的 /rollback/N/backend/dist、补丁后摘要及独立候选摘要共同识别。撤销隔离选择只需不用 --rollback，不需要回填旧库。测试各自使用新命名空间、临时账及回环网络；同一次 switch 内多轮共享同一组合成账，因此仅为兼容性回归，不能替代 CONTINUITY §5 各场景独立计时。

## 使用限制

仅限核对过原包与依赖、已排空并证明单写释放的目标。未知业务效果不得自动重试；补丁遇未完记录拒绝开启旧自动恢复。生产安装、切换、放开派发、修改账户事实、交易均不在本次授权内。完成完整生命周期、双路与同 ID 续办验证前不允许将本包作为已通过现场验证的恢复物。
