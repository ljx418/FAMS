# R6a · 全清单文件事务

2026-12-17，基于 8da2aed4。[实测回执](results.json)中 installed 为 null 表示在首页索引提交前主动注入活动任务，要求原围栏拒绝并保留原索引。before / installed / restored 为完整文件数，含保留资源；changes 为计划行数，不是失败时已提交数。fences 为隔离身份检查次数，非时间指标。

- 从同一批[三段清单](../../scope/summary.json)取真实字节，包括生命周期脚本、阶段清单、前端和后端。每段独立构造起点并补齐上一段保留资源，不声称连续切换。
- 在原发布器隔离副本追加测试入口，沿用 commitTracked、createRecovery、独立前像和原排空/写者判断。由固定摘要的 restore 函数派生混合回退，仅改函数名、恢复载荷读取和撤下分支。未改原发布器、原签名范围或实装配置。
- 真实独占创建隔离标记并检查 inode 与随机内容；服务处于停止状态和活动任务数由测试提供，不能证明实际排空。先核非索引目标，再提交索引。正常完成或拒绝后均丢弃内存效果表，用落盘记录恢复，第二次恢复须为零改写。MiniMax M4 提供目录复核器，总控修正重复路径与空目录判断，核实所有文件内容和链接数；空目录不属于文件清单。
- 上述六次证据对应 3c47bf39，不与以下新版回执拼接为连续服务切换。真实服务启停、部署卷、业务续办与三轮计时尚未覆盖。禁止生产切换。

## 提交成功但丢失回执

[进程退出测试](crash-results.json)：MiniMax M4 提供故障注入器，总控限定隔离卷、调用类型和嵌套目录。仅在测试副本将 commitTracked 原有的临时路径、设备和 inode 传入提交前回调；输入固定摘要，测试加载前逐字校验该单点差分。写前登记阶段身份并在恢复目录保留同卷链接，直到效果记录已写入。派生 restore 在读取效果前先核验见证、临时路径、目标、计划、模式和链接数，再补记可证实的提交并释放自有链接。独立前像不依赖此链接。

- add：link 成功后、临时文件清理前退出；index：最后一次 rename 后退出。子进程必须退出 74，落盘效果记录必须不存在，父进程不接收内存效果表。foreign 另插入同字节不同 inode 的首页，要求拒绝且不继续改写，再由测试归还原件并恢复。
- applied 为实际已改写的行数；进程退出时 installed 未做完整安装读回，记 null。恢复按完整文件集核对，重复回退零改写。父进程保有计划和隔离标记，不证明整机掉电恢复、维护者接管或业务请求丢回执后续办。

## 复现

使用已验的 WSL 隔离工作根 W、UI 根 U、工程根 G。准备脚本仅接受全新测试目录及脚本名，新增清单与工具约 4 MiB，三套构建只读挂载；128 MiB tmpfs 逐次释放。总控结束后将测试目录移出测试树保留，勿覆盖已有证据。

```bash
flock -n "$W/.serial" node docs/development/m3/r6/retirement/transaction/prepare.mjs "$W" "$U" "$G"
cd "$W"
for leg in 0 1 2; do
  flock .serial bash transaction22.sh node tests/retire19/run.mjs "$leg"
  flock .serial bash transaction22.sh node tests/retire19/run.mjs "$leg" interrupt
done
flock .serial bash transaction22.sh node tests/retire19/run.mjs 0 add
flock .serial bash transaction22.sh node tests/retire19/run.mjs 0 foreign
for leg in 1 2; do
  flock .serial bash transaction22.sh node tests/retire19/run.mjs "$leg" index
done
```
