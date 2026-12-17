# R6a · 全清单文件事务

2026-12-17，基于 8da2aed4。[实测回执](results.json)中 installed 为 null 表示在首页索引提交前主动注入活动任务，要求原围栏拒绝并保留原索引。before / installed / restored 为完整文件数，含保留资源；changes 为计划行数，不是失败时已提交数。fences 为隔离身份检查次数，非时间指标。

- 从同一批[三段清单](../../scope/summary.json)取真实字节，包括生命周期脚本、阶段清单、前端和后端。每段独立构造起点并补齐上一段保留资源，不声称连续切换。
- 在原发布器隔离副本追加测试入口，沿用 commitTracked、createRecovery、独立前像和原排空/写者判断。由固定摘要的 restore 函数派生混合回退，仅改函数名、恢复载荷读取和撤下分支。未改原发布器、原签名范围或实装配置。
- 真实独占创建隔离标记并检查 inode 与随机内容；服务处于停止状态和活动任务数由测试提供，不能证明实际排空。先核非索引目标，再提交索引。正常完成或拒绝后均丢弃内存效果表，用落盘记录恢复，第二次恢复须为零改写。MiniMax M4 提供目录复核器，总控修正重复路径与空目录判断，核实所有文件内容和链接数；空目录不属于文件清单。
- 未覆盖写入与效果回执之间的进程退出、真实服务启停、部署卷、业务续办与三轮计时。禁止生产切换。

## 复现

使用已验的 WSL 隔离工作根 W、UI 根 U、工程根 G。准备脚本仅接受全新测试目录及脚本名，新增清单与工具约 4 MiB，三套构建只读挂载；128 MiB tmpfs 逐次释放。总控结束后将测试目录移出测试树保留，勿覆盖已有证据。

```bash
flock -n "$W/.serial" node docs/development/m3/r6/retirement/transaction/prepare.mjs "$W" "$U" "$G"
cd "$W"
for leg in 0 1 2; do
  flock .serial bash transaction21.sh node tests/retire19/run.mjs "$leg"
  flock .serial bash transaction21.sh node tests/retire19/run.mjs "$leg" interrupt
done
```
