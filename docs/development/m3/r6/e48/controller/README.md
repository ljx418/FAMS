# 真实维护控制器与同 ID 续办 · G6

2026-12-21 · [原始管道摘要、工具和读回](control-result.json)。限定 D47f 合成隔离，不是线上操作。执行者 Codex；复用 MiniMax 的 v4b、第三版判据和 H2，未重新启动模型终端。

1. `node prepare.mjs "$W" controller-01` 从固定的 9 件工具输入生成独立增量（已有目录不可重用）。核对 `control-result.json` 的文件摘要。驱动 `a9a8686c` 只替换候选、回退和账本钉死值，补 N 历史、首次 C 三投影及每段生命周期检查；原业务流与控制器不改。
2. 与 [同版回归](../regression/MATRIX.md) 使用相同 W、M、runner-02、stage-01 与隔离围栏，E48_TOOLS 指向新目录；隔离内参数为 `--candidate -- node --import tsx /work/e48-tools/e48-control-g6.mjs diagnose`。不要在宿主直接启动服务。原合成已结案夹具仅在私有根内有效，不表示生产批准。
3. `node verify.mjs "$PIPE"` 独立读回，`node negative.mjs "$PIPE"` 仅在内存改坏副本，19/19。原始日志留在隔离区，不提交用户、机器、标识符或账户详情。

**实际结果**：N 读取旧 buy、vol；C 经真实 HTTP 确认产生一个新复盘；R 复用它且改约束返回冲突（200/409）；重新加载 C 仍是原 ID。首 C、R、末 C 的详情、流程和报告页眉全部同 ID，操作、主体和状态一致。4 次启动、4 次排空退出，逐次读回加载摘要、准入门、端口和锁；退出后控制器与服务均已结束。单元退出 0，独立执行环境锁可取得。驱动 54/54，日志 `de10cd85`，交换峰值零。

**不外推**：支付宝风险分支只见 409，尚无正向业务 ID。控制器诊断复用同一份合成数据库，切换的是只读后端层；没有切换现役服务、物理整包、浏览器旧页或制造故障。没有用这次时长推算回退界限 T。最终六次切换计数仍为零。旧 `8098121a` 仍缺页眉，不追认。

## 计时核验（独立离线）

[windows.mjs](windows.mjs) 执行 [连续性合同 §4–5](../../../CONTINUITY.md)，仅校验计时和回执的一致性，不做切换或授权。运行 `node --test windows.test.mjs`：4 组通过，含 28 个错误序列和 tmpfs、未知、临界值。没有采集正式样本，不提供假通过文件。

- 旧 [34 批](../../retirement/transaction/chain-results.json) 已测 Windows 9p 新建隔离根、原生 ACL、4,948 文件级别和后端三轮，实际复用一账。旧单元最长 330 秒超时仍保留。旧 `host.mjs` 使用 transaction34、固定文件数和旧清单，不是 E48 启动器。现有隔离工作区是 ext4，G6 装配与服务检查用不同私有临时卷。缺同版 N/C/R 含 UI6 的完整持久发布器、调度闸门、同类隔离卷和实际浏览器联验。新工具未执行 Windows。
- `node windows.mjs reviewed-binding.json receipts.json`：第一个参数由独立复核的原材料给出。内容为 ledger、config、inputs、controller、clients、installation、environment 七项 SHA-256 及 volume=isolated-deployment-equivalent。分别钉住三段清单、配置、源码和依赖、控制器与工具、客户端、装后产物、同机同卷及负载档。第二个参数含 calibration 和 runs 两数组。每次独立回执携带同一 binding，原始回执 receipt 和唯一合成账本身份摘要 syntheticLedger，回退留在同账 recoveryLedger。摘要只可作索引；验收人另须验证原件内容、真实卷类型、执行者和资源回收，不接受仅填写字段的结果。
- 每次的 t0 是首次限制接单，不能从服务停妥后算。共用单调时间轴（毫秒），依次记录排空 drainedAt、锁释放 releasedAt、交付候选尝试 handoffAt、两路重新可用 positionReadyAt / volatilityReadyAt、实际业务核实 verifiedAt，至 t1。故障侧含失败原因，另记决定回退 decisionAt。逐场记录键、版本、水位、能力、证据引用、首错、内存/任务/卷峰值、资源事件、所有主/子进程和锁回收；缺任一项不得签收。
- 两条校准场景均名 calibration，未写、已写分别只许 N、R；已写要同键续办恰一次，未知停止。T 取从判错到两路核实的最慢耗时，窗口为 min(120, 300−T−30) 秒；未测、非正、正常时长或故障判错超窗均拒绝。每增加一条就反查全部。T=190 秒时，80 秒有效，80.001 秒拒绝。
- 独立合成起点按 `sequence` 顺序：空闲 / 启动失败退 N、在途 / 已提交丢响应退 R、热缓存与研究失联 / 回退意图后中断同批恢复。每轮两侧分别限 120 / 300 秒，禁止拆分或跳过失败。另核 F1–F8、原键冲突和同 ID 证据、旧客户端和下一次启动，未知锁必须停写。脚本不把计时合格解释为业务、人验或生产合格。
