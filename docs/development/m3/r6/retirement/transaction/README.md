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

## Windows 合成树核验（2026-12-17）

`node volume.mjs --native` 在新建受保护目录核对整树 ACL，实测 1 目录 2 文件，清理成功；另建嵌套样本含隐藏文件计 2 目录 1 文件，保留规则但关闭文件继承后以 inherit、退出码 1 拒绝。仅验静止样本，不保证并发安全，不替代发布器的身份复核和完整回退演练。9p 下 chmod 后仍为 0777。

### 同卷五项事务（2026-12-17）

准备后从仓库运行 `node docs/development/m3/r6/retirement/transaction/host.mjs "$W"`。只创建新 Windows Temp 目录，峰值预算 1 MiB，保留本批证据，总控负责退役。仅把这个空目录绑定为隔离进程的 /tmp。主机前后查原生 ACL 和根身份，子进程核绑定路径、设备、inode 和 9p。0777 是该合成样本的可观测模式，不是发布权限；无专用绑定直接调用 volume 已在写入前拒绝（run-u271）。

run-u272：从固定 C→R 清单投影首项替换、首项撤下、首项新增、生命周期脚本与首页共五项。样本 fams-r6-aafc2d58，设备 73、inode 10977524092810834，ACL 检查由 1 目录 0 文件至 33 目录 34 文件，保留 208 KiB。安装前、安装后、回退后各 4 个目标文件，5 项均执行，49 次围栏，重复回退零改写。进程起算安装后 1789 ms、回退后 2476 ms，单元总时长 3.024 s，退出 0。未启动服务，不能当作完整切换时长。尚须验证完整清单耗时、并发漂移与中断恢复；每次 location 都枚举各级目录，重点测 events 随条目增长的代价。

### 完整清单同卷预置实验

仅用于衡量提前准备两棵完整树的成本，不是生产发布路径。准备后运行 `node docs/development/m3/r6/retirement/transaction/host.mjs "$W" staged`。C 含 39 个保留资源为 34,284,108 字节，R 含 43 个保留资源为 36,455,388 字节；两树合计 4,948 文件。Windows 私有临时卷本批预留 128 MiB，串行、无额外备份或账本，身份和结果由总控保留复核，后续按批退役。WSL 只增加隔离测试脚本与小清单，128 MiB tmpfs 随单元退出释放。

[实测回执](staged-results.json)：2026-12-17，1,919 项差异，按完整清单生成两棵树，不是逐项执行 1,919 次提交。预置 14,010 ms、读回 14,192 ms、主机复核 1,099 ms。重新挂载后全树预检 14,309 ms。仅交换 backend/dist、生命周期脚本、frontend/dist，不触及其他路径；每项先撤旧再移新，故不是原子发布。六次更名共 113 ms，安装读回 8,449 ms，逆序恢复 119 ms，重复恢复和双树读回 14,453 ms。分别在第 1 至 6 次更名前拒绝，逆序恢复两次，逐次比对六个原件 dev/ino，最后重算全部内容，主机再次核同一根与全部 ACL。两个单元均退出 0。

边界：仅限专用空根、单写者、进程内异常，内存标记不能证明进程退出续办。尚无服务在途保护、生产目录未知文件及句柄兼容证明；也未证明并发替换不会发生于检查与 rename 之间。后续将原发布器的持久见证、独立前像、权限和排空约束接回验证，再评估切换。不得将目录时间当作停机时间，不计入正常或失败三轮。

### Windows 同卷更名进程退出（2026-12-17）

[实测结果](restart-results.json)。准备后运行 `node docs/development/m3/r6/retirement/transaction/host.mjs "$W" restart`。独立新根 fams-r6-f60e779a 占用 77 MiB，与上批约 154 MiB 合计，小于 256 MiB；不另建账本或备份，保留供总控按批退役。

- 在更名前独占写入并同步意向文件及父目录，固定 C→R 清单摘要、卷根、父目录和六个原件身份。协调进程保留外部摘要。恢复进程只接受三组路径共同组成合法的 0 至 6 步前缀，不凭文件名或相同字节推断归属。
- 正向第 1 至 6 步及逆向第 1 至 6 步分别在 rename 成功后、标记和目录同步前退出 74。全新进程逐次验证进度、回退并重复恢复；异摘要、同字节异 inode 均拒绝。整批故障用例 4,455 ms，前置完整读回 16,130 ms，末次双树核对 14,345 ms。主机再次验证 4,949 文件（含见证）、235 目录的 ACL 及根身份；独立重算见证摘要一致。
- 仅证明单写者下更名工作进程退出。控制进程尚存；不是掉电、控制器丢失摘要、嵌套文件并发变化、服务接管或正式三轮的证明。尚须绑定独立前像和可信摘要来源，服务启动前读回内容，拒绝未知写者。

## 复现

使用已验的 WSL 隔离工作根 W、UI 根 U、工程根 G。准备脚本仅接受全新测试目录及脚本名，新增清单与工具约 4 MiB，三套构建只读挂载；128 MiB tmpfs 逐次释放。总控结束后将测试目录移出测试树保留，勿覆盖已有证据。

```bash
flock -n "$W/.serial" node docs/development/m3/r6/retirement/transaction/prepare.mjs "$W" "$U" "$G"
cd "$W"
for leg in 0 1 2; do
flock .serial bash transaction28.sh node tests/retire19/run.mjs "$leg"
  flock .serial bash transaction28.sh node tests/retire19/run.mjs "$leg" interrupt
done
flock .serial bash transaction28.sh node tests/retire19/run.mjs 0 add
flock .serial bash transaction28.sh node tests/retire19/run.mjs 0 foreign
for leg in 1 2; do
  flock .serial bash transaction28.sh node tests/retire19/run.mjs "$leg" index
done
```

## 实际安装树服务联验

[隔离回执](service-results.json)。服务模式使用原 wrapper、只读共享依赖和配置。N/C 的 backend/dist 只读绑定至同一个可写安装树的 dist，启动前核 mountinfo、设备号和 inode，禁止从预编译输入目录直接启动。提交时 writer 锁必须已释放。MiniMax M4 在 Orca 工程区交付启停与合成账本检查，总控增加挂载身份、分段观测和跨版本丢响应验证。

- 每段独立创建合成 SQLite 和已完成的两路历史，核同 ID、业务表摘要及库身份。C 还核两路只读合同、拒绝跨账户和串路读取。先查排空，再优雅停止并核端口及锁释放；首个服务已可用后开始切换计时，到下一服务读回结束。反向包含重复回退零改写验证。
- C 与兼容基线 R 之间，在 C 通过 HTTP 发起合成复盘，收到 200 后丢弃响应正文，凭持久化关联和公开回读确认，再在后续启动的服务上核同请求复用及不同约束 409。原 N 不承担该续办义务。回执中的 installed 是安装后文件数量，不是正式安装授权。
- 首次 C→R 进程 143 无最终证据，原因未定。内核既有 OOM 条目发生在测试之前，不能解释本次中止。确认进程退出、锁空闲后以独立 systemd 单元记录退出和峰值，增加分段观测及业务续办，未扩大时限。首段 N→C 在加入分段观测前完成。
- 首次 R→C 安装后外层 143，内部 run-u269 退出 1，无异常正文；未判定根因。确认单元退出后改用独立 journal 而非终端管道（去掉 --wait --pipe --collect，指定唯一 --unit，查 journalctl 与服务终态）。未改被测代码、时限或资源，完成全段。两次中止均不计成功。
- 这不是 Windows 部署卷，也未包含在途请求排空、完整控制器接单开关、前端服务及启动失败计时。每段合成数据独立，不能拼接为连续三轮。保持禁止切换。

在上述准备完成后的 W 执行，每次新命名空间只写 128 MiB tmpfs：

```bash
for leg in 0 1 2; do
  systemd-run --user --wait --pipe --collect -p CPUQuota=200% -p MemoryMax=4G -p MemorySwapMax=0 -p TasksMax=192 -p RuntimeMaxSec=330 -p WorkingDirectory="$W" flock -n .serial bash transaction28.sh node --import tsx tests/retire19/run.mjs "$leg" service
done
```

## 在途排空与部署卷差异

[联验记录](drain-results.json)。准备时从固定哈希的 r6roundDrain.test.ts 提取原网络断言。运行 transaction28.sh node --import tsx tests/retire19/run.mjs 1 drain（沿用上方资源边界，独立 systemd 单元留 journal）。候选丢弃合成复盘响应，先让历史 GET 响应产生背压、同一连接第二条请求欠最后一个字节，再触发 SIGTERM。监听关闭时仍有 2190336 字节待发送，原写锁未易主。完整读完历史及跨账户拒绝，释放锁后安装兼容基线，随后反向恢复。两次启动均复用原记录且异约束返回 409。隔离 tmpfs 单次切换 33000 ms、反向 52696 ms，非 Windows 连续演练。

部署卷探针仅在 Windows Temp 新建合成对象，峰值低于 1 MiB，无生产访问。用 node volume.mjs 检验 POSIX 模式；原挂载无法保存 0644，失败样本留存。用 node volume.mjs --native 在新建目录验证原生访问控制，不更改现有目录。仅当前用户、SYSTEM、管理员组，检查目录和替换及硬链接后文件；样本已回收。两次均显示 0777。原生探针不替代原发布器模式校验；须将卷身份、原生 ACL 及文件身份绑定到隔离适配器，验证权限漂移拒绝与性能，再做同类卷演练。禁止把旧版 POSIX 验收标为通过。
