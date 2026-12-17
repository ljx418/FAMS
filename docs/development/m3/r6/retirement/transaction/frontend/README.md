# R6a · 前端预览入口及资产

## 第 43 批：完整编译与清单重算

在第 42 批独立 W 中先运行 `flock -n .serial node C/backend/scripts/platform/r6-project-binding.cjs --check`，再按第 42 批限制用 `joint.mjs compiled 1 drain` 替代 list。无浏览器、无生产访问，不落第二份产物树。compile.mjs 在 TypeScript 编译器读取时应用受哈希保护的源码变换，严格检查并发出整个程序；只把差异通过受限子进程管道交给安装测试，未变文件逐个核对。rebuild.mjs 用原 compare 和 steps 校验旧三段摘要、重算三段并锁定新摘要。C 仅可修改指定三模块的 JS、声明和映射，R 仅可修改对应 JS，N 禁改。历史读取两份 manifest 的依赖均复核。

首次 a1ec8bde 把派生的 currentAdviceReadKernel.js 误当原样保留而拒绝。按原 binding 规则复核源码和转换器：N aaa23f9d → C 9f9a6830，68330 字节，不跳过任何一端。3ef2ea43 独立编译：404 输入，1700 个输出，341 个复用或按绑定派生；另核阶段清单。C 10 项变化，R 3 项，N 0。完整行摘要 2da2c8d0，N→C 1963 项、C→R 与 R→C 各 1921 项，比临时 JS 方案各增两项。完整摘要见 rebuild.mjs。该构建仍依赖冻结文件，不是全新机器可独立安装包。

95d523a1d98d44249c79304158a91a62：重编复核同摘要后 C→R→C 通过。文件数 2144→2804→2144，应用 1921 项；切换 34715 ms、回切 46812 ms。两端同请求读原回执，异约束均 409。单测 52/52。未加载浏览器，隔离副本 guard.mjs 首行注释与仓库不同，不涉及代码差异。

**不可将该摘要放行。** 第 40 批在空配置下把整个调度状态置空，与控制器 normalizeHealth 必须检查租约和本地运行状态的合同冲突。独立探针按第 40 批命令将 fixed 换为 lease，保留无配置时 config、snapshotAuthorization 为空，但真实查询租约和任务状态。C 883af46d817441428be4bf7aefa75fe2、R 1c57fe9944cb48deab74d926a2270317 均正常退出：空闲、有效租约 busy、状态缺失拒绝三项通过，八项配置及重启检查通过。只改临时副本，尚须将 lease-fix 纳入源码编译并重算清单，再接控制器实测。

## 第 42 批：无浏览器复盘列表联验

按第 37 批准备独立 W。仓库根运行 `flock -n "$W/.serial" node docs/development/m3/r6/retirement/transaction/frontend/list-host.mjs "$W"`，仅调整原 transaction34 的单块 tmpfs 至 176 MiB，不装载浏览器或其 96 MiB 区。沿用两核、4 GiB、无交换、192 任务、330 秒上限；W 内执行 `flock -n .serial taskset -c 0,1 bash list42.sh node --import tsx tests/retire19/frontend/joint.mjs list 1 drain`。不分配 Windows 数据，不改原清单。

list 模式独占，按第 41 批相同哈希合成 C/R。合成库中 buy 的 dataQualityJson 长度 6291470。服务真实读取旧页面列表参数，校验本户完整次序、无重复或跨户项、固定两条详情与工作流归属，新增回执另由原续办断言核验。单独用 node:sqlite 对安装后 C 的原 SQL 做 EXPLAIN QUERY PLAN，仅作诊断，不把其引擎当成 Prisma 内嵌引擎。2 ms 采样为整个读序列的可用空间观测，不是精确峰值或单条 SQL 的分配量。

2026-12-17 22:08 CST，f0da9f22d8254d40809f68e1c2cda713 正常退出，峰值 927.6 MiB、交换 0。前端演练单测 50/50。往返 C→R→C 检查文件 2144→2804→2144，应用 1919 项；排空 12593271 字节；切至 R 30900 ms、回 C 47162 ms，重复均同回执，异约束均 409，13 表读前后不漂移。以下为字节：

| 版本 | 列表条数 | 读取前 | 观测最低 | 读取后 |
|---|---:|---:|---:|---:|
| C | 2 | 127799296 | 116953088 | 127799296 |
| R | 3 | 59777024 | 55238656 | 59777024 |
| C | 3 | 60141568 | 49299456 | 60141568 |

C 诊断计划命中 userId/generatedAt 索引，末项排序仍使用临时 B 树。回切读期间至少占用 135249920 字节，超过原 128 MiB 1032192 字节，支持 SQLite 13 的容量解释；未证明原运行唯一根因。只证明合成 HTTP 接口，非旧页面渲染或正式三轮。WSL core_pattern 指向 wsl-capture-crash，保留浏览器暂停，不更改全局设置。下一步分离浏览器和切换宿主的资源预算，先完成静态接管设计与非浏览器回归。

## 第 41 批：健康修复与浏览器双向续办

第 38 批隔离命令的末尾改为 `joint.mjs launcher 1 drain`（保留原路径）。先核原 C→R 计划 bc00cf47 和全量行，再由 compose 对两端各三份 JS 校验、重算；目标计划 a2f321a2、全量行 62d3e16e（完整 SHA 在 run.mjs）。不改原输入、声明、映射或生产。前端目录 `node --test *.test.mjs` 48 项通过，含清单负例及来源互斥。正式出包仍需从源码构建全部产物，不能以此临时叠加代替。

- e07421b6：首次将 fixed 放在 drain 后，宿主未装排空夹具，启动前失败。参数移至 1 前，不改宿主。
- d978225f：`joint.mjs fixed 1 drain` 保留原 127.0.0.1 页面。C 页读 R 两份记录不再漂移；R 页直连 localhost:4000 的列表 403，详情未发出，12 秒后超时。混用主机名与 localIdentity 的跨站拒绝相符，未捕获具体拒绝分支。不得把该地址组合标成通过。
- launcher 按 scripts/start-fams.ps1 的 localhost:3000 访问，前端静态请求只允许这个主机，API 仍直连 localhost:4000。没有改服务端、注入请求头或放宽登录条件。
- c26fe646：正式地址不再出现原 403；C 页读 R 两项与四次摘要均通过。R 页读 C 列表变为 HTTP 400，Prisma $queryRaw 返回 SQLite 13（database or disk is full），未读取详情。没有原失败瞬间的 tmpfs 余量记录。
- 41d73b49：修复 browser-host.mjs 中误置的挂载行，balanced 生成 browser41.sh，与现场 browser38.sh 比较仅改两处容量（128+96 → 176+48 MiB）。C/R 页面检查前安装区可用 127811584 / 59789312 字节。C 页读 R 的 buy 通过，vol 页面崩溃。22:03:23 CST 内核 chrome-headless-shell Compositor trap int3、信号 5、WSL CaptureCrash；22:03:24 Windows Temp 新见 838705152 字节 dmp，时间相关未核归属，仅查元数据，不读不删。单元已退出，无控制组残留，内存峰值 1039200256 字节，交换 0。未证明浏览器区耗尽或 OOM。
- **现场暂停浏览器复跑**，以上参数仅供审计。先在无浏览器隔离路径按旧页面真实参数验证列表、详情及 workflow，记录临时区、查询计划和账本摘要；另行评估 Chromium 独立资源和捕获风险，解决前不得重试或更改浏览器参数。未通过双向验收，不准发布。

## 第 40 批：只读健康查询隔离验证

保留第 39 批失败。原隔离环境分别运行 `health.mjs R fixed` 和 `health.mjs C fixed`，只对已核哈希的临时副本应用 health-fix.mjs，正式配置入口保留原行为。两次空状态读取均无写入，含停用、异常配置等八例各通过，重启后可读，13 表摘要未变。R / C 运行标识分别为 b04f42abdab94632b6c2359dc77ab472 / 7730c36e0c3c4c54a3048eed838b6907。早期 C 检查在八例后因测试变量 config 作用域错误失败，修复后整轮通过。

同环境运行 `node --max-old-space-size=2600 tests/retire19/frontend/health-build.mjs`：候选 404 文件严格检查零诊断，三份输出经相同 TS 转译规范化后与探针一致，非原始字节全同。不得沿用旧清单发布。下一步重新编制 C/R 变更清单并验证浏览器双向续办。

## 第 39 批：浏览器联验未通过，健康查询产生写入

第 38 批隔离命令继续适用。前端和 Chromium 使用原构建与已有本机工具，后端固定为隔离回环 4000；页面从 3000 读取资源，直接 GET localhost:4000，并非仅经 Vite 代理。禁止写请求，不替换响应。保留切换前打开的说明页，经浏览器 History 导航到两份合成复盘，核对页面未重载、详情与工作流 ID、待核保护或摘要。未验证点击、下单或实账。

- 2b8f6c35bdfd49f0b8e983478cadd717 暴露直连地址被拒；00e93704d1c94128bb27e65e2d21a752 诊断作用域错误。修复后 a8bb080258ea46fc81f334e8b1740145 显示支付宝保护卡而非普通摘要，符合该过期夹具。两个冻结前端均有该分支。
- 081e1a1217b44837928454e9475f365a 和 57684dfe23774401919c2b1567b7ed46：候选页面在回退后读到 buy 待核和 vol 摘要，随后 13 表摘要不一致，未到 R 页面读 C。差异仅定位于 AnalysisWorkflowProfile。前端目录 node --test *.test.mjs 为 42/42，不能代替联验。
- 排除浏览器与前端：W 中沿用同一资源限制，分别运行 `flock -n .serial taskset -c 0,1 bash transaction34.sh node --import tsx tests/retire19/frontend/health.mjs R service` 与替换 R 为 C 的命令。R 7ad2d1de0417481282f927b03d11490f、C f41dbad579234dafb040238666e2cb4a 都在最后摘要断言退出 1。完整历史读回后无差异；首次 /health 新建配置，再次仅 updatedAt 变化。
- 调用链：normalServer → alipayResearchWorkflowScheduler.getStatus → getConfig → ensureProfile → upsert。修复必须只读获取状态，未配置不创建、未激活不恢复、冲突不覆盖；保留业务配置入口。需另验已有配置和不匹配合同，重建候选与兼容回退清单后重跑，不能用预种数据或剔除字段过关。

## 第 38 批：跨版本浏览器

仅隔离 W，准备完第 37 批后在仓库根执行 `flock -n "$W/.serial" node docs/development/m3/r6/retirement/transaction/frontend/browser-host.mjs "$W"`。固定 transaction34.sh 摘要，额外只读挂载已有 Playwright、Chromium 和字体配置。W 中按上级 systemd 限制运行 `flock -n .serial taskset -c 0,1 bash browser38.sh node --import tsx tests/retire19/frontend/joint.mjs 1 drain`。仅适用 CPU 0、1 可用的该机；两核、4 GiB、无交换、192 任务、330 秒。独占串行；128 MiB 安装内存盘，另 96 MiB 浏览器临时区，共计上限 224 MiB，均计入同一内存限制，退出释放。WSL 脚本新增不到 1 MiB，总控退役，无 Windows 新分配、持久库或备份。

首次 0f8dc8a0144541ffa16d94beec3a9064 页面等待超时，独立预览通过；d62a7ce6ccba470a9c7270da906cd555 诊断等待正文超时，观察到 191/192 个任务，未证实首次失败唯一原因。按两核亲和性限制线程后 731ef6f5790742f69afcefdb61b22107 已过入口，但混用同一 tmpfs 时安装 durableNew 报 ENOSPC。

## 第 37 批：同一前端进程跨后端切换

按第 36 批命令使用本次源码（复现旧行为用 7e84c19a）。启动一次 Vite，保留同一代理目标，三次后端退出均在读入口、请求历史、再读入口后才继续，结束时检查端口释放。每次就绪仍逐项核对实际安装树、代理历史和原合同。

2026-12-17 隔离运行 a16f841480ae4f69bf3897c6dfcaca8c 成功。命名空间内 Vite PID 451，C/R/C 依次验证 101/97/101 项；三次停机窗口入口两次均与当期文件一致，历史接口因上游拒绝连接返回空 500，未伪装成功。排空 12593271 字节，1919 项应用，切至 R 29.491 秒、恢复 C 43.791 秒，同请求均读回原回执、异参均 409。峰值 902.3 MiB，无交换。独立 C/R 复测 cc0f51e11a9245fd8169891034046a1c、cee6c9944e0842d3bb1d75d42814b7e5 均退出 0。前端目录 `node --test *.test.mjs` 20/20。

检查点取样，不保证变更途中所有资源持续可用；500 仅表示接口不可用，非页面降级体验验收。仍缺已打开旧页面的真实交互、原生维护接管及最终同卷双场景连续计时。

## 第 36 批：隔离安装树联验

准备与下文相同。W 内沿用上级资源与独占锁，执行 `bash transaction34.sh node --import tsx tests/retire19/frontend/joint.mjs 1 drain`。每次后端就绪后短启独立 Vite，直接指向安装树 dist，端口 3000 前后验空。经代理读取合成 buy、vol 历史，C 另查两个只读合同及 403/404。排空和重复请求仍直连后端。未验证浏览器交互、前端持续接管、同卷联合三轮或生产。

2026-12-17：首次 f1d3179081f44317be3f3de24f00cd03 模块顶层 version 未定义；移入 boot 后 b4671c4f92854b7b9733695acc5ce6d8 成功。C/R/C 分别 101/97/101 项，入口摘要同下。1919 项全部应用，切至 R 29.759 秒、恢复 C 44.138 秒；两次同键同回执、异参 409。峰值 851.7 MiB，交换 0。前端目录 `node --test *.test.mjs` 7/7。

## 第 35 批：独立静态预览

使用同一隔离 W、已准备的 transaction34.sh 和冻结的 rows.json / plans.json。先在仓库根执行 node docs/development/m3/r6/retirement/transaction/frontend/prepare.mjs "$W"（独占创建，须持 W 的 .serial）。再在 W 按上级 README 的资源限制串行执行 bash transaction34.sh node tests/retire19/frontend/preview.mjs C 和末参 R。仅隔离网络 lo、临时内存盘 128 MiB，WSL 新增输入与探针小于 1 MiB，临时 dist 每次低于 12 MiB，不分配 Windows 卷或数据库，总控负责退役。

本地 frontend/src/qqq-six-chart/main.tsx 未跟踪；Vite 真实启动时 feedback_revision → deployment_v2 → acceptedAppAdapter 要求固定源摘要。准备时读取工程分支已提交 d8e122a2 的原文件，核对原摘要后仅在临时副本补 React 默认导入和 accounts.map 参数声明，核对适配器固定 SHA256，不改主树或策略。独立发布仍需将同一来源和变换纳入发布清单，不能假设现役文件必然存在。浅克隆缺该对象时拒绝。其余输入见 inputs.sha256。

预览使用真实 vite.config.ts、插件和 Vite preview 命令，分版本组装新旧入口与实际保留资产，核对每个路径的 MIME、状态及内容。仅检查静态资源服务，不代表浏览器执行、代理、研究服务及生产接管成功。

2026-12-17，两次均退出 0，Vite 5.4.21。入口 SHA256、字节和数量如下。未运行真实研究接口或同时启动后端。独立运行 node --test served.test.mjs 可核对错误 MIME、SPA 错返、重定向、内容漂移和路径拒绝。

|版本|调用 ID|已核文件|合计字节|index.html SHA256|
|---|---|---:|---:|---|
|C|4cb13020d18f4cd5b1452f012d905b60|101|9327663|9cf01fc9e6aae97cc929dd2697a7584a76490d8e7600028d8ca3088442c6e5a2|
|R|d2477ef85f294ee8a4639ed71bdad3c2|97|8367820|95f53d55e753ef205ad6ecccdd39e43b9d92ea785394c33afdf59f1d78a21f1d|
