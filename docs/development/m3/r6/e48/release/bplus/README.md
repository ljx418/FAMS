# R6a · B+ 复盘候选

**2026-12-27，定向验证，不能安装。** [任务与边界](../../../../R6.md#r6-fast) · [验收定义](../../../../ROLLOUT.md#r6-bplus) · [基线](../README.md#inputs84)

<a id="s1-reuse-build"></a>
## 原过渡复盘候选增量 · 12 月 27 日

**只用于独立复核，不是新版 107 或发布指令。** 先按[原 27 件输入](#sources107)还原 B107，再按[复盘接线](../../regression/position/S1.md#reuse-route)核服务差分与来源模块。原 625 件清单不就地改动。总控在空内存卷逐件比对新表，按原 `c84_bundle._line/_write/_audit` 的顺序、格式和权限生成、回读，再恢复差分前像。原卷完整 15,759,360 B 字节相等，未保存第二套载荷。

| 对象 | 数量 / 长度 | SHA-256 |
|---|---|---|
| C 源码 | 626 件，13,827,592 B | `0d345571960a7c5ce2cc561b9c6985e7c78480c8acefec041f931478bd858a97` |
| `s1-reuse-manifest.sha256` | 626 + 原 22 辅助，78,759 B | `daf47636c7aa954d319f4abdb7f693c080820eb0c848177c5cd73df974648f8b` |
| 含清单的源码卷 | 15,779,840 B | `d9eff413a1027665dd7a5c651f78326a3ed24af282f285414eb30d1fe622948e` |
| 后端产物（`sideSummary`） | 2,058 件，25,142,916 B | `e141dd3568a14231d4a1b97d0e77499370271d1a09cbc52dd1c01736f160e1f5` |
| 三段行清单 | 3,139 行，1,117,444 B | `fd4db025207a6dd2c55701c0275f54b6cb0bb0c253583121f76b1487accc364e` |

**编译与清单重算。** 隔离、无网、只读依赖；空 `dist` 下调用 107 原 `bplus-verify.mjs backend`。TypeScript 5.9.3、408 个根、原清单显式核 11 份变更、诊断 0。另核两个增量模块的全套产物。实编译 1,716 件，另按原 340 件历史保留文件及内核、阶段清单的前像和摘要补齐 342 件；拒绝覆盖已编译文件。相对 [B107 清单](#inventory107)，其余 2,050 件后端产物逐字节摘要及长度未变，增量净增 35,176 B。下表相对于 `backend/dist/services/review/`。由基准同路径读取前像，正逆应用均逐项相等。

| 路径 | 原 B | 新 B | 新 SHA-256 |
|---|---:|---:|---|
| `alipayTransitionAnalysis.d.ts` | 194 | 552 | `767dfe371f2515fc66acc65bea1c9e215a51678c8447521e3ee4ea8364e10ba3` |
| `alipayTransitionAnalysis.d.ts.map` | 213 | 364 | `814a3dbb2bd8c588bdf23b396d4fbbc084c040755238c45aae8c59b07442553f` |
| `alipayTransitionAnalysis.js` | 6129 | 14799 | `49f815ffd379df1cef3def37c6b266ef521efe7efa983502630ed6e674d879ab` |
| `alipayTransitionAnalysis.js.map` | 5851 | 12352 | `0cbc20ab1b964382b1d51aed7647df4b992c0adfa3f6d901ead6ca8643852443` |
| `alipayTransitionSource.d.ts` | 无 | 1024 | `4117216979aec314fb8568cd0a1ca67100af9f41d8bc38f0f5a5d07d6ec04f25` |
| `alipayTransitionSource.d.ts.map` | 无 | 1137 | `ae0a5842d2d8ef83b2e056251993f404678b9c64eb000bec71c123a0450178f5` |
| `alipayTransitionSource.js` | 无 | 8657 | `7b2c6617483dd3a2e6c6d57f13983324ba60d974399038d84d5c66fa4db34c21` |
| `alipayTransitionSource.js.map` | 无 | 8678 | `398764b1ab25e41f74899b8db2f159d7f0c107ef8806bb4e5fd6fb914c5ae261` |

复用 `candidate-plan.buildPlan` 的原 N/C/R 表，仅替换 C 的上述 8 项，经 `reviewInputs` 取原规划器重算，再用 `candidate48.rebuild` 复核。后端层摘要 N `396f09e3`、C `a754c6363530d04dffa99773a60634c04779d4739a4f2b63c6aade5c0c05caa7`、R `c9c73b4e`（层与按全路径计算的产物摘要不同）。紧凑槽位 62,320 KiB，较 107 多 56 KiB。三段最后一个动作均为 `frontend/dist/index.html`。

| 路径 | 新建 | 替换 | 移除 | 保留 | 复用 | 槽间移动 | 段摘要 |
|---|---:|---:|---:|---:|---:|---:|---|
| N → C | 379 | 637 | 978 | 39 | 0 | 574 | `24e83b0c21b4bb3266a6a155b011e4c548abc1ebf99ee86209c43c698074588a` |
| C → R | 979 | 637 | 335 | 43 | 39 | 651 | `85bea14592cf107642b7a48bbf56d8172187a5be5da40d990837b67da4677a4d` |
| R → C | 335 | 637 | 979 | 39 | 43 | 617 | `f02fdcbdcafec228300ce35c7ef8122576bcef93182716f650b8b9eb5338a632` |

这是本机后端编译与变更计划。前端沿用 107 原清单，旧 107 命令不含新改动。新入口的核验范围如下。

<a id="s1-assembly"></a>
### 第 126 批 · 原过渡增量与回退

**计划与实物分判。** 旧 `--sealed-assembly` 保留 107 口径；[原入口](../bplus-check.mjs)的 `--sealed-s1-assembly` 只给 126 起的新编号。先复核完整 625 件，保留页面、单户绑定和 17 件原覆盖，再对 C 增加服务差分与来源模块。新覆盖 19 件，完整作用域 `0d345571`；[安装步骤](slot-assembly.mjs)按原账本复核移除 24、替换 97，差分摘要 `a612db9b`。N、兼容 R、前端均不改。仅生成新版检查器，原 `bplus-verify.mjs` 仍为 `e2d491e9`。

**首错与修复。** 第一次实际检查没有暂存。JS 行从两向 `equal` 变为 `replace`；原先逆向只还原文件内容，动作仍沿用新值。现按原规划器重建逆向树，完整对照 107 每一行。后续正常计划通过不代表缺件会拒绝：44 项回归通过后，总控删掉中间腿、传空三槽或分别删去五组必填字段，旧核验器仍接受。不能只看数组长度或靠原正例验收。

**独立清单核对。** 以 [107](#inventory107) 为基准重新导出，核完整 3,139 行及 8 组前后像。只读导出不留私有载荷，紧凑 JSON（不含末尾换行）2,890,802 B，SHA-256 `9bd1f6a4fea7bcac8032db6f32c1aa515b773a3d0508ff0e74d6886397899057`。原可保留资源清单 `f89b8d37` 不变；含兼容资源的 N/C/R 页面投影为 54 / 101 / 97 件，5,061,126 / 9,398,165 / 8,438,384 B。只证明逐路径一致，不代表浏览器连续或服务已切换。

**纠偏复核。** 原 G1 交 6 件，自测 20/20。总控对集成树运行 46 项（S1 装配、槽、候选、封存与 152 MiB 预算），无跳过。再以真实 126 计划做独立对照：完整计划接受；旧动作和上述 7 个缺件均拒绝。计划及清单导出与独立计算一致。回退分类器从每段第 0 步到末步核回 575 / 652 / 618 个位置，另拒绝 12 项异常，逐件对照 16 个保存项。**只在内存对账，不是杀进程或维护切换。**

从 `release/` 在原只读、断网、串行锁内核验。下列命令仅输出到标准输出；变更明细应在隔离内存中比对，不提交原件或完整日志。

```bash
node bplus/candidate-plan.mjs --s1 "$WORK"
node bplus/candidate-plan.mjs --s1 --changes "$WORK"
node bplus/candidate-recovery.mjs --s1 "$WORK"
```

**独立暂存。** 先用 `node bplus-check.mjs "$WORK" "$SPACE" "$PKG" 107 --verify --sealed-assembly` 比对原五件，驱动 `aa70b51d`。随后以编号 126 和 `--sealed-s1-assembly` 在同一入口核对。126 已占用，只能 `--verify`；新编号先 `--check`，空位置只暂存一次，失败保留。126 的检查、暂存、读回三次五件逐字节一致（132 KiB），驱动 `5101045e5a7f97762adb1030ba59edc9e8506907e8a512dafbc37be911bdcf3f`。首次检查、修复和资源记录见[回归矩阵](../../regression/MATRIX.md#s1-reuse)。控制器和页面还须验证新版实际回执与目标路径，禁用旧版回执代签。

<a id="assembly126"></a>
### 126 空根实构和三槽装配

**隔离装配通过，未启动服务。** [脱敏回执](assembly-126.json) `9e6fe6d9`。以 `a5bb5b9f` 的工具和第 126 批原暂存运行，原 D47f 包装器从工作根按绝对路径执行 `bplus-check.sh outer`。空根还原 14 个依赖卷，58,546 项，链接预读和两个落地检查均通过（5 个、越界 0）。按 621 → 625 → 625 → 626 件校验，源码作用域依次为 `f22766e1`、`c1bdb288`、`ed196c93`、`0d345571`。保留原前端构建警告。74.950 秒是解包、编译和装配耗时，**不是停机或切换耗时**。

| 实物 | 文件 | 分配 KiB | 路径及内容摘要 | 相比 107 |
|---|---:|---:|---|---|
| N | 2,759 | 38,528 | `916293da656a` | 逐件不变 |
| C | 2,160 | 38,652 | `34e62eb09ac1` | 新增 4 件、净增 48 KiB |
| R | 2,804 | 41,980 | `a1b9df940d56` | 逐件不变 |

**独立复算。** 以原 107 管道和增量 8 个前后像复算。旧 113 + 新 8 = 121 条（相对原始账本），逐行匹配。后端 2,058 件、25,142,916 B，前端 62 件、6,073,282 B。首次复判误将 [运行层](../rollback-plan.mjs) 摘要 `a754c636` 与[包侧](../bplus-bundle.mjs)摘要 `e141dd35` 直接比较，且沿用旧 11 项。前者按类型、相对名、哈希及长度制表；后者按哈希及完整名列清单。同一份路径集重算，107 两口径为 `cccd35e7` / `9517e5ee`，126 两口径分别吻合。两批暂存覆盖表核出后端 11 → 13 项，新增分析服务和来源模块；TypeScript 5.9.3、408 个根、诊断 0。按这些输入重算整行 JSON，27,711 B，摘要 `2066610b`，与管道原文一致，未重新构建、未改候选或改旧摘要。

**下一步。** 此批仅产出临时槽及回执，没有可持续运行的部署或异机包。入口绑定、控制器、页面与实物回退须以新实测回执整体接入，不能用 107 的管道或旧控制器签收 126。原 107 验证路径保留，N 不改，R 只用于回退。不得在已有批号再执行装配。

<a id="dist126"></a>
### 126 编译产物独验 · 12 月 27 日 20:23

**定向通过 10/10，未做持久安装。** 以 `d9a37698` 可见的原件为准，在空临时盘还原 626 件源码 `0d345571` 与 22 件辅助输入。只用已验原依赖的只读挂载；从原 N、107 账本、126 变更独立复算。没有复用上次生成的 dist，没有重开 126 装配批号。

- 后端 TS 5.9.3 严格编译零诊断。补回原保留件后 2,058 件 `e141dd35`；前端另一次按原 UI6 编译，62 件、6,073,282 B、`fdfdfc76`。分别匹配同一 126 清单。加生命周期脚本 1 件与原 N 旧资源 39 件，C 共 2,160 行 `34e62eb0`。这里只核内容，不声称两次命令是一轮切换。
- [073](../../regression/research/r6researchSuite.ts) 两侧挂各自 dist，按[分角色运行层](../runtime-layer.mjs)核 7 件共享、生命周期与发布保护各 1 件，N 取原前像。8/8，1,507.436 ms，输出摘要前缀 `74e3408c813b`。旧链接、权限、断联、篡改及原版不能安全接管的负例都在内。未重判性能或批准用 N 接新写入。
- [359](../../regression/volatile/r6joinedVol.test.ts) 新空根运行两批同名父单、三笔成交、重锚和下一笔准入；以 101 的[客户端核对](../bplus-clients.mjs)读取同一结果，CLI 函数、Web 读取器和 MCP 一致，计数不变。实际输出 `8a908ccdee19`，1/1，57,256.467 ms，观察器就绪 2、请求 0。101 只提供测试工具，不取旧断言结果，不等于浏览器实测。
- [支付宝原过渡](../../regression/position/S1.md#reuse-route) 另起空库，屏蔽候选 src，用回环 HTTP 和实际 Prisma 验证换持仓、读回、幂等及专账变化。1/1，2,309.979 ms，输出 `499251e914e6`。没有计划、资格、订单或交易回执写入，不证明当期首办。
- 三项均无跳过、取消、待办。事后重读后端 2,058 件及 14 卷 58,546 项依赖；35 件底料身份未变。首错与资源见[原记录](../../regression/MATRIX.md#dist126-resources)。正式新计划、控制器接管、页面、兼容回退、性能及最终唯一版本仍需分别核实。

**20:30 · 支付宝旧客户端和前置保护（另两案）。** 编译内容仍为 `e141dd35`，C 清单 `34e62eb0`；只补验证已有入口在本次服务变化后的行为。运行工具来自原 101、夹具来自原 9 件，不沿用其业务结果。

| 目的 | 独立验收结果 | 不代表 |
|---|---|---|
| 658 读历史 | 1/1，2,429.826 ms，输出前缀 `75bc30859912`。同一冻结结论的 CLI 函数、Web 读取器与 MCP 字段一致，计数不变；观察器就绪 2、请求 0。 | 未打开实际浏览器，非今日重新复盘 |
| 458 缺当期计划 | 1/1，1,087.201 ms，输出前缀 `86aca337e495`。唯一前置缺件为 `CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED`，409 且不增写；不是缺 LLM。 | 未获当期计划，未批准资格 |

最初 658 在业务前因基础夹具 `6e4608d3` 和带历史断言的 `453e2f0c` 不同而中止。按[原扩展](../readback-install.mjs)恢复 `publishedAnalysis` 和 `readbackControls`，同时核基础、扩展源码 `7981aff7` 与最终导入，不修改测试预期。两案各用独立空库、均无跳过或请求；服务和底料复核通过。

<a id="history-source"></a>
### 历史读回修订：源码归档通过，三段预演待整包核对

从 `release/` 运行 `node --test bplus/history-assembly.test.mjs`。G1 原窗交件 `d96f7434`，集成时将补丁路径改为相对调用入口，测试原料改为仓内原路径。主仓 9/9。原 `bplus-verify.mjs` 不动；[装配器](history-assembly.mjs)在内存生成原 126 校验器 `bea21a52` 和追加历史步骤的 `994a123b`。

独验使用 35 件原件还原 107，在临时目录运行生成脚本中的叠加检查及两段实际补丁代码。源码依次为 625 件 `ed196c93`、626 件 `0d345571`、626 件 `b0fb8472`（13,835,682 B）。比 126 只改[三条历史判据所在文件](../../regression/position/S1.md#history-consistency)，其余 623 件摘要完全一致；19 件终像不与中间态混用。错前身、旧叠加表、总长差 1 B 均拒绝。此处未执行完整驱动、未写新槽位，编译、接管、页面和当期正例不可继承 126 的结论。

**修订后的三段预演（12 月 28 日）。** [源码归档](../README.md#history-archive)已复现。以相同的 TypeScript 5.9.3 设置分别严格核修订前后 3 个源、各 367 份输入，零诊断；每次仅发射 12 个 JS、声明及映射。前像与 126 的 12 件一致，修订后 10 件改变。差分紧凑 JSON 摘要 `4acd9a11`。这里只核指定文件，不代表整包无其他变化。

[三段重算](candidate-plan.mjs)首稿把整个 C 交给只接受 dist 的函数，被生命周期脚本挡住。原窗修订 `e0015c22` 只替换指定产物，保留完整 C，逐行核 N、R、未改项和反向恢复。合入后五份测试 45/45，含[新增六组](candidate-plan.history.test.mjs)。用已核差分预演 3,139 行、1,117,446 B，行摘要 `86a89f24`，相对原底账移除 24、替换 97，差分摘要 `0c77dc09`。仍须用全量编译独立比较，再核封存槽、接管和装后业务；不能把预演写成版本回执。

<a id="control126"></a>
**装配到控制器的交接：原 126 离线接线已验，实接管未验。** 原 G1 窗二稿 `214abfb5`，沿用同一内核；[S126 目标](../../controller/s1-target.mjs)只代表 [126 原装配](assembly-126.json)。历史修订后的源码范围 `b0fb8472` 不继承该目标的装配、业务或计时结论。

- **23:01 独验**：在 `release/` 以原隔离 work、space、pkg 运行 `node bplus-check.mjs WORK SPACE PKG ID MODE OPTION`。分别取 `107 --verify --sealed-assembly`、`126 --verify --sealed-s1-assembly`，两组五件工具均与各自原回执一致。原驱动 `aa70b51d` / `5101045e` 不变。
- **新入口**：以未占用的 127 仅做 `--check`。选 `--sealed-s1-handoff` 得驱动 `b96aaa34`、11 件 300 KiB；选 `--sealed-s1-receipts` 得 `18f989f3`、11 件 304 KiB。两项都在传入旧号 126 时拒绝，未建立新目录，未实际交接。完整工具保留在本批准备用集，不指向 109。
- **证据边界**：带 88、111、114 原日志的 [目标](../../controller/s1-target.test.mjs)与[交接测试](../../controller/bplus-handoff.test.mjs)合计 14/14，无跳过。独立核对 14 项装配字段；S126 拒绝三份旧管道及仅装配的 126 管道（无运行标签）。首稿只验首段 phase/ok，二稿改核该行完整摘要 `b1f12dbf`。目标结构断言本身不锁定 bundle、pipe、工具内容，不能单独签收；入口先验完整回执摘要与真实工具，解码另核实际包、槽、结果和 C/R 标签。未取得新版真实服务回执或允许把已写结果退回 N。

| 交接处 | 必须对齐的事实 | 拒绝条件 |
|---|---|---|
| [生成与绑定](../bplus-check.mjs) | 先复算 `buildS1Plan`，用 [126 原回执](assembly-126.json) 对五件未拼接工具逐字节核对。只读链接检查器与 107 相同；验证器、来源清单、装配器和驱动均不同。 | 混入旧件、缺一件或拿拼接后的驱动摘要与装配前比较。 |
| [交接](../../controller/bplus-handoff.mjs)和[控制器解码](../../controller/verify.mjs) | 旧分支仍认原 107。新目标同取 `fd4db025` 的行表、层摘要和容量：C 槽增 48 KiB，移动预算 62,264 → 62,320 KiB，三段移动数 574 / 651 / 617。每段中断位置另含 0 步。保留 1,536 + 256 MiB 分配及最后的 [驱动路径绑定](../sealed-candidate.mjs)。 | 仅改版本名、留用旧动作摘要、回执来源错配、重用未核对的 109 共享工具，或把 C 已写状态退回 N。 |
| [回退入口](../../controller/return-driver.mjs)和[页面](../../navigation/bplus-pages.mjs) | 同步校对代理、持仓、意图及审计读取端的目标。前端产物 62 件之外，C 槽还须保留 N 的 39 件旧资源；恢复脚本单独计入。 | 页面能打开但后端版本不匹配、未决键丢失、错渠道读回、重复写入或重放解释。 |

**后续接线。** 复用前两项的核验方式，更新实际修订版的输入与清单后再验。第三项页面接线另验；不重跑 123–125。

1. [选项分派](../bplus-check.mjs)：当前 `--sealed-s1-assembly` 只装配，旧交接选项只走 107；叠传两个选项不会得到 126 联控。新入口显式贯穿生成、交接和解码。同一 126 生成物接受，交换 107 清单、控制器配置或回执任一项必须在启服务前拒绝。
2. [目录绑定](../sealed-candidate.mjs)：126 要求工具与驱动同目录，旧 `shareTools` 会把 `tools` 指到 `source-109` 并删除交付列表中的共享项。实查两个目录的五个同名文件只有链接检查器同字节。126 保持工具在本批规范目录，派生前后分别核摘要，最终绑定启动根和批号；不删除老件、不跳过路径检查。换根、错目录和链接替代须拒绝。
3. [页面](../../navigation/bplus-pages.mjs)、[意图](../../navigation/bplus-intents.mjs)及[仓位](../../navigation/bplus-position.mjs)：旧入口分别绑定 114 的四件输入、116/119 的预检以及 117 双脚本和 121 驱动。同字节工具可以核后复用，但旧通过记录不能签给 126。页面、意图、仓位和代理读回都要核同一目标；换入旧预检或旧目标时必须拒绝。

先核生成和解码正反例，之后才允许在新隔离批次实测。构建、交接、浏览器、验收计时分别出结论。

<a id="inventory107"></a>
## B107 文件变更清单 · 12 月 27 日

**已核的是隔离计划，不是已安装版本。** 原版 N 保持不动，C 为本次候选，R 只用于兼容回退。[工具](candidate-plan.mjs)从原封存账本派生三段文件变更；无须源码外发、安装或重新编译。不要将逻辑改动数当作物理移动次数，亦不得代替正式切换或生产前像核对。

| 路径 | 新建 | 替换 | 移除 | 保留旧资源 | 复用已有资源 | 槽间移动 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| N → C | 375 | 636 | 978 | 39 | 0 | 575 |
| C → R | 979 | 636 | 331 | 43 | 39 | 652 |
| R → C | 331 | 636 | 979 | 39 | 43 | 618 |

**复核方法。** 在原串行锁、无网私有环境内，使用本目录和已核的隔离根 `WORK`。原命令 `node candidate-plan.mjs "$WORK"` 仍输出 3,534 B 摘要。改用 `node --max-old-space-size=128 candidate-plan.mjs --changes "$WORK"`，仅向标准输出给出一行 JSON；用内存管道读取并检查退出码，勿将清单落到隔离区或提交到 Git。核对 `scope=isolated-change-inventory` 及 `manifest.status=ISOLATED_PLAN_ONLY`。按 `rows[].path` 查 N/C/R 长度与摘要；按 `legs[].changes` 查前后像，`retain` 和 `reuse` 分列；`moves` 是按顺序执行的槽位映射，非交易指令。完整输出（含行末换行）2,887,567 B，SHA-256 `82b15008feaaa83f3c58af091d88607346a65552ce4805f4fd11e5a4c83ff171`。仅限这一版；冻结候选改变时按新原件重核。

**验收。** MiniMax M4 首稿 3/3，独立构造稀疏段、空移动列表、稀疏移动及缩短列表时仍会放过。返修显式遍历并逐段核数后，[自测](candidate-plan.test.mjs)与主仓复核均 5/5，四种漏验均已拒绝，非累加。总控另核旧命令输出逐字节不变、7 组错误参数或缺输入均非零退出且无标准输出。以 [107 装配回执](assembly-107.json)和原日志为对照，核源槽及包、账本 `be2eb13c`、三段变更与全部移动的前像、顺序、目标文件摘要和 16 份撤销前像，回到 C 后与首次 C 一致；未写安装目录。首次独验将 39 个保留资源重复计入候选槽，多算 3,320 KiB；按路径确认原件只移动一次后，核回原计划 62,264 KiB，未改工具预算或封存件。正式演练仍为 0/6。

<a id="sources107"></a>
## B107 源码交接 · 12 月 27 日

**隔离范围。** 复用 [C84 原始输入](../c60-inputs.sha256)，读 27 件原件及仓内已钉摘要的变更；原封存根和工程输入只读、持原串行锁、断网。只还原 C 源码和构建辅助文件，不生成 N/R 安装包、不启动应用。候选卷及逐件回读只在进程内存；单件前像和输出限专用私有 `/tmp`（tmpfs 256 KiB），1.5 CPU、384 MiB 内存、零交换、56 任务、21 秒。退出由总控核临时盘归零和资源事件，首错即停。隔离验收区增量 0，无持久载荷、额外备份或回收动作，仓库只交工具、测试和摘要。

**已还原并逐件读回，未物化或编译。** 用 [27 件源码输入](../c60-inputs.sha256)还原 C84 原卷，核七件变更和 C84 成包摘要后，仅在内存叠加 [99](candidate-99.json)（13 改、4 新）、[102](display-102.json)（2 改）、[104](display-104.json)（1 改）。102 与 104 相同的那一件不再重复套用。每层的 JSON、补丁、单件输出和全量源码清单分别核对。C104 即 [107 装配](assembly-107.json)的 C；106 的 R 兼容件不混入。源码输入与 [107 直接装配输入](assembly-107.inputs.sha256)虽同为 27 件，不能互换。

在满足下述条件且已持锁的隔离根，从本目录执行。示例中 `/sealed` 是原件的只读挂载，非宿主路径。必须是独立挂载命名空间，内有可读的 `/proc/self/mountinfo`、只读工程树、标准 Linux 工具（含 Git、Python 3、Node 22）和一个属主为当前用户、权限 0700、无传播、无子挂载的 `/tmp`。不在宿主临时目录试跑。

```bash
python3 -ISB c84_bundle_test.py
python3 -ISB bplus_sources_test.py
node --max-old-space-size=72 c48-sources.mjs --bundle-b107 /sealed
```

[入口](../c48-sources.mjs)只返回摘要。[组装器](../bplus_sources.py)的 `build(raw, replacements)` 在进程内返回 tar 字节和摘要。包内 625 件源码（13,809,811 B）、22 件辅助文件及 `b107-manifest.sha256` 一件，清单覆盖 647 件，回读核名称、顺序、文件类型、权限、时间戳和内容。源码摘要按不含 `C/` 的相对路径计算；包内清单保留前缀。核验者应同时比对下列三项，任何不符均停止交接。

| 实件 | SHA-256 |
| --- | --- |
| 源码，另用 Git 旧清单及三份已提交变更独立推算，与 107 一致 | `ed196c93043c011d553efd311ee685267f5dc7ce9f81a032cd9888484b2584b9` |
| 全部源码及辅助文件清单 | `eead5824658f1e31648bfeb092a1fa9ffbdccdc75f33c91b98619448114d548a` |
| 确定性 tar，15,759,360 B | `5685e5af89ff89307f1ce84f835ed0ddc221634333118d1e80c312df314660b2` |

**实测与限制。** M4 单窗交付源码和测试，作者未自跑。总控独验[旧 7 项](../c84_bundle_test.py)和[新 8 项](../bplus_sources_test.py)均通过。接线前后 `--bundle-c84` 返回字段一致，旧包仍为 `05bfc9697920e511e127730e2024cefc354da54a5556aec6bd0647bb7eaca6d2`。首次预检因继承 WSL 的 `/tmp/.X11-unix` 子挂载拒绝；直接绑定宿主根也被内核拒绝。改用独立空根仅映射必要目录，未卸载宿主挂载或放宽校验。B107 组峰值 192,167,936 B，含旧版各次最大 327,622,656 B；零交换、无资源事件、临时盘归零。隔离区核前核后均为 140,908 KiB。未验证在另一台机器使用离线依赖成功复建，也未运行安装、业务、切换或计时。

<a id="inputs107"></a>
## B107 装配交接：换根片段已验，异机复建未验

**只交清单，不交私有载荷，不执行安装。** [27 项相对路径和 SHA-256](assembly-107.inputs.sha256) 与[第 107 批装配回执](assembly-107.json)配套。清单 SHA-256 `45af2a93a58f4609ab7c9b046cc4e8c14cb0d9d49c15b8236ab5e737078bf124`。12 月 26 日从 Git `05436c35` 所指原件和封存驱动核出直接构建输入，在原隔离根持串行锁禁网核回 **27/27、190,013,822 B**，读取前后文件身份及元数据无变化。不是包体大小、生产安装清单或新一轮复建。

| 清单行 | 构建依赖 | 来源与限制 |
|---|---|---|
| 1–20 | 17 件 D47、2 件 K11 差分及 86 的工具包 | 与[旧 22 件](../c84-inputs.sha256)前 20 行及 107 驱动内的 `pins` 一致。旧 21–22 行不能代替新驱动 |
| 21–22 | 100 的补丁和组装模块 | 与 Git [candidate.patch](candidate.patch) 和 [bplus-bundle.mjs](../bplus-bundle.mjs) 分别同字节。驱动第 138–143 行引用生成时的绝对路径 |
| 23–27 | 107 验收器、输入描述、装配器、链接审计、入口脚本 | 逐件绑定回执 `tools`，入口摘要 `aa70b51d`。不包含 111 以后交接和浏览器工具 |

**只读核对**：在可信原机，令 `WORK` 为已核准的 D47f 私有根，`LIST` 为以上清单的绝对路径。核 Git 版本和清单摘要，确认现有串行锁、根路径/属主、每项规范路径和普通文件身份；E48 原件须只读。再在该根核摘要，缺件即停。D47 载荷有既有硬链接，受控入口只读挂载；不要改权限或覆盖、删除其别名。

```bash
(
  set -eu
  cd -- "${WORK:?}"
  test -f .serial
  test ! -L .serial
  flock -n .serial timeout 25s unshare -Urn -- sha256sum --check --strict "$LIST"
)
```

**换根风险**：即使相对路径全匹配，原驱动也会读取旧根的 100 两件。不得把通过摘要校验当成可移植，或直接改写旧脚本。换根时由[现有准备器](../bplus-check.mjs)在获准新根重新生成并绑定，核实际取件路径、工具摘要、625 项有效源和三段清单。生成端还依赖旧底账与工具来源、G1 容量计量、宿主工具链及隔离运行器；这 27 件仅覆盖**已生成驱动的直接文件输入**。未验换根、部署、切换与生产。

**F1 换根验收（范围：新生成的 `--sealed-assembly`，不是重新封存）。** 107 原脚本先从启动目录取前 20 项，再切入 `/tmp/inputs` 和 `/tmp`；工具目录来自脚本位置。只把旧地址改成相对当前目录，或只检查源文件摘要，均不能证明取件正确。

| 场景 | 必须观察到的结果 |
|---|---|
| 旧根 A 可读，新根 B 完整 | 在 B 运行生成片段，核两份 100 原件及驱动工具实际来源均为 B。隔离 A 后结果不变。不能只比同字节的摘要 |
| B 缺件或替代，A 完整 | 缺件、错摘要、软链接、多链接、可写原件一律拒绝；从 B 启动却给 A 的驱动也不得混用。不得从 A 回补 |
| 老批次读回 | 保留原 `--verify` 与历史摘要，不把新驱动登记为 107 原件。原有控制器和页面入口的校验不因换根被放宽 |

**F1 定向交付（12 月 26 日）。** 新批号的纯 `--sealed-assembly` 在挂载前 20 项输入、切目录和读取审计程序之前，把启动工作根与驱动工具目录绑定。进入其他目录后仍从同一根读取 100 两件。旧 107、两位批号和交接、回执、页面模式保留原字节生成路径；107 复验额外对照[原回执](assembly-107.json)五件摘要。

- MiniMax Code M4 交付补丁 `00c560f1`，自测限于内存和语法。总控以工作树实件执行 `node --test --test-concurrency=1 sealed-candidate.test.mjs relocated-source.test.mjs`（在上级 release 目录），17/17 通过；含单引号的临时根单独重验换根 7/7。旧 99、107 和新 123 分派依次为旧、旧、新。双根同字节混用、早期审计件软链、缺件及替代路径均拒绝。原 107 五件只读、单链接和摘要另核一致。
- 首败保留：二稿共用只读输出且路径转义有误，第四稿内嵌审计程序语法错误。定稿的副本与输出共用 256 KiB 内存盘时，第 20 份输出报空间不足；直接从仓库加载同一代码、同限额只写合成输出后通过。内存盘未接受 `noswap` 挂载选项，改由进程组限制交换为 0，核查无资源事件，退出无临时残留。未改系统设置、未增加持久区限额。
- [完整复验仍受容量约束](../../regression/MATRIX.md#budget-f1)。上述结果不是旧 107 的完整 `--verify`，也不是异机重建、历史交接及页面换根、安装或生产验收。

**下游复核（12 月 26 日，只读，不是重跑）。** 原机六份 `bplus-check.sh` 均引用了生成时的 100 两件。另有以下绑定，不能据单独装配成功宣布控制器和页面已能跨根运行：

- [控制器](../../controller/bplus-handoff.mjs)核 107 **全部**工具（含入口 `aa70b51d`）。111、114 还引用 109 共用工具、88 工具目录和隔离环境路径。
- [页面](../../navigation/bplus-pages.mjs)核 114 工具（入口 `01909a52`）；117、120、122 还引用 114 探针。[持仓](../../navigation/bplus-position.mjs)再对照 117 的内外脚本。独立验收须区分“旧模式未回退”和“新模式已实测换根”。

<a id="bound-handoff"></a>
### F2 · 12 月 27 日：控制器和页面在生成机运行

这条路径与 F1 不同。旧交接和页面脚本含生成机的绝对地址，新生成的同类脚本必须在各自生成根启动。先按原规则组合并核对 107、114、117 等适用摘要，再由[生成器](../bplus-check.mjs)调用 [bindDriverPath](../sealed-candidate.mjs) 处理最终入口。仅三位批号 123–999 的交接、回执及其页面分支生效。原资源包装器提供工作目录，按绝对路径执行；脚本外层和内层在挂载、取件或切目录前核物理工作根、脚本路径和批号。混根拒绝，不回搜旧根。不得据此认定宿主或工具已能跨机迁移。

MiniMax M4 原窗交付代码和测试，因工具受限未自跑。Codex 核三件字节一致，在独占临时盘从本节上级 `release` 目录执行：

```bash
node --test --test-concurrency=1 sealed-candidate.test.mjs relocated-source.test.mjs bound-driver.test.mjs
```

19/19 通过，含[新增两组](../bound-driver.test.mjs)，无跳过，临时盘结束 0 KiB，组峰值 55,308,288 B、交换 0。另从只读根、独占样例目录运行新增两组，真实 Bash 片段同根通过，工作根不符、替代脚本、软链退出 9，异常脚本头与非法根在生成时拒绝。只读核 109、114、117、122 四件历史脚本（摘要前缀 `e1994295`、`01909a52`、`9eaad7eb`、`044bd89f`）：旧分派与纯装配字节不变；内存按 123 新分派时，原外层分支起的正文不变。123 仅为测试编号，未占用批号；没有启动控制器、浏览器、复建或同卷切换。

<a id="receipts113"></a>
## 113–114 · 支付宝历史复盘双入口，独立于当期 S1

**114 定向通过。** [两次管道摘要与逐段响应](receipts-114.json) · [独立回读](../../controller/bplus-handoff.test.mjs)。在同一次复建中，原 54 项和 38 个观测点成立；以下仅是已结历史记录，**不是两个新业务正例**。

| 接口 | 首次 C | 兼容回退 R | 再次 C |
|---|---|---|---|
| `alipay-one-click/run` | 200 / 200 | 200 / 409 只读 | 200 / 200 |
| `alipay-research-workflow/run` | 200 / 200 | 200 / 409 只读 | 200 / 200 |

每格按“已存 / 矛盾”排列。12 次均复用原复盘与操作编号；C 的 200 只说明取回原件，不表示标记一致或准许执行。每次只改一个约束后均 409，未回传业务 ID，13 表前后摘要不变。原始管道 `5a7d1bd7`；独立回读用 `E48_RECEIPT_PIPE` 指向同一管道，另保留 111 既有检查。定向回归 86/86，无跳过。须另验存量标签和当期 S1。

沿用 111 的空根与前台入口，选项改为 `--sealed-receipts`。[探针](../../controller/bplus-receipts.mjs)只在私有临时库初始化时，通过合成库客户端建两条历史记录，均早已过期，零草案、风险冻结，其中一条解释标记矛盾。C 的实际报告构造器生成结构；**不是首次业务受理或原账户**。不改产品、原 54 项断言、原 N 或 R。

- 验收要求：R 对矛盾记录须给出明确只读 409，保留原编号，不能报成功。保留原 H2 缺件拒绝。
- [112 口径](../../regression/MATRIX.md#111-后的输入去重与预算)：140,160 + 工具 152 + 父目录 8 + 日志 192 = 140,512 KiB，严格小于 141,384。沿用 111 前台、串行、内存及临时卷限制。仅留本轮工具与日志，L0 负责；不建持久数据库、备份、研究载荷或浏览器。
- 113 原管道 `bb34160c`，C 第一段已读，R 改约束返回 409，退出 1。R 原路由的 `sendOneClickError` 直接给出业务码，C 的 `errorHandler` 是 `CONFLICT`。114 严格分版核对 `code`，同时要求两个版本的 `error` 和 `message` 都为 `daily_review_idempotency_key_conflict`；不改接口或放宽到任意 409。114 写前 140,384 + 152 + 8 + 192 = 140,736 KiB，同一隔离边界。

<a id="handoff108"></a>
## 第 108–111 批：从复建到真实控制器

**111 通过定向交接，未准发布。** [原始管道摘要及失败留存](handoff-111.json) · [回读与反例](../../controller/bplus-handoff.test.mjs) · [版本清单](../../controller/bplus-profile.json)。只认 111 同一管道 `942d7c21`，不拼接旧版数据。服务端 54/54，独立回读 38 个事件，四次服务启动、单个预览进程、八条控制命令。入口重新构建和检查三槽后才进入控制器。整单元 103.970 秒包含编译，**不是切换时长**。

| 用户结果 | 本次实际证据 | 不能推出 |
|---|---|---|
| 维护中不重复入账 | 在途数据排空、写者交接、复用请求 200、改约束 409，主动中断子步骤退出 74 后续办；最终进程退出 0 | 机器掉电恢复、真实卷或三轮计时 |
| 历史续办 | 同花顺合成复盘与操作 ID 一致；C/R 分别写、交叉读共四组，读回与同参复用 200、错渠道 403、改约束及已消耗 409，无额外效果 | 真实账户、当期交易、完整双路正例 |
| 支付宝不误报成功 | 模型未配置且非必需。只因当期建议未就绪，首次及重复均 409，零业务写入，历史可读 | S1 已齐、首次成功或模型在线 |
| 预览服务 | N/C/R/C 按序 54/101/97/101 件，停机时四次代理返回 500，恢复读回合约匹配，最终端口释放 | 浏览器保键、旧标签、焦点与导航耗时 |

107 原构建日志有依赖流与两次链接检查，独立控制器日志没有。111 合并审计先发现多三条事件，按 107 同字节锚定顺序、5 个链接和 0 越界，未改日志或再次启动。定向回归 85/85，无跳过，含 62、88、111 原管道及反例。复核环境为原串行锁与无外网命名空间，`E48_WORK`、`E48_SPACE` 指向已核隔离根，`E48_CONTROL_PIPE_C60`、`E48_CONTROL_PIPE_C84`、`E48_CONTROL_PIPE_B107` 分别指向以上原件；运行 `node --test --test-concurrency=1`，范围为 controller 内 bplus-handoff、observe84、observe、continuation、group-stop、stop-trace 和 release 内 bplus/slot-assembly、bplus-bundle、bplus-clients、sealed-candidate 的 test.mjs，及 installed84.check.mjs。

单元峰值 3,512,188,928 B，交换 0。总实占 140,780 + 52 + 416 = 141,248 KiB，距排除余量的严格上界仅 136 KiB。**下一次只加日志预留 192 KiB 就不可启动**，先复用或收缩可再生工具、保留首错和全部唯一原件。未获准扩容或重跑全套。

### 过程与纠偏

**执行前范围。** [交接入口](../../controller/bplus-handoff.mjs) 先比对 107 五件和 88 控制器原件，再在同一个 D47f 单元内从封存源重新构建。只接同次核过的树和三段清单，不接持久安装目录。第二个空根挂载只读交件；仅子网络命名空间内的回环地址，合成库，原版 → 候选 → 兼容回退 → 候选，检查排空、请求去重与冲突、历史和页面资源。风控拒绝不算支付宝一键正例，预览 HTTP 不算浏览器验收；本次不计入最终 3+3。

沿用原串行锁、两核、4 GiB、禁交换和首错停止。隔离小样中动态缩小 tmpfs 被拒绝，改为预分 1,536 + 256 MiB，通过跨空根只读挂载小样。项目隔离区留 6,072 KiB 不用；含 G1、样本、244 KiB 工具和日志预留的预估峰值 140,776 KiB，必须低于 141,384。无新依赖、数据库副本或额外归档，退出释放两个临时根，总控留工具与原始管道。

108 中三槽与 107 一致，父目录整体绑定报错 32，控制器未启动。管道 `eda7af9a` 保留。小样加上子挂载可复现同错；只传递只读 `work/kit`、`work/bp` 和构建临时目录后通过，排除父根的 proc 和依赖挂载。109 只改两个 shell 文件，另八件逐字节不变，同一预算预估 141,056 KiB，仍保留原余量。

109 分目录交接通过，底账校验退出 9，原管道 `0ce574bb` 保留。通用回归入口的 G6 为 `runner-02`（`5ab7a862`），88 来源是 K11（`2be785a9`）；不能只改这一条校验。110 先用原 K11 计划选择并核实 G5、G6、编译摘要、件数、字节及 EXP_C，继续核账户范围调整后的 `fa5d3fee` 和最终 `be2eb13c`。复用 109 九件不可写工具，准备和运行前均验摘要，只新增 24 KiB 驱动，含日志预留预计峰值 141,120 KiB。

110 四次启停已发生，53/54，退出 1，管道 `0217fa04` 不改判。唯一失败为旧 H2 断言硬编码 `llm_not_configured_or_disabled`；[新合同](candidate.patch) 在没有配置时返回 `llm_not_configured`，模型非必需。111 只改隔离 H2 和绑定脚本，保留 15 项支付宝检查，并同时验证模型为可选、确实无配置、唯一阻断为当期建议未就绪、拒绝及重复均不产生业务写入。模型必需、旧码、无阻断、混入模型门等反例先验。复用原八件；88 KiB 新工具、8 KiB 父目录及 192 KiB 日志均已计入 141,328 KiB，严格小于 141,384。

<a id="assembly107"></a>
## 第 107 批：同一清单的隔离装配

**隔离装配通过，未发布。** [107 摘要](assembly-107.json)。非作者复核提出 R 前像选源风险，原底账核回两件均不等于当时的 N、C，确实来自 `delta`，现已在暂存前核对此条件。暂存完成后外层工具引用被覆盖，单独执行原批 `--verify` 已核回 5 件，未重复暂存。

| 107 读回 | 件数 | 路径、内容、长度摘要前缀 | 实占 KiB |
|---|---:|---|---:|
| 原件 N | 2,759 | `916293da` | 38,528 |
| 新构建 C | 2,156 | `e58ae99f` | 38,604 |
| 兼容回退 R | 2,804 | `a1b9df94` | 41,980 |

新运行的唯一 `BPLUS_BUNDLE` JSON 原文为 `e4fbb11d…`，与 104 同字节。独立对照原始管道，后端 407 根、2,054 件，前端 171 输入、62 件，113 项对原底账增量，安装后源范围 `ed196c93`，N/C/R 结果与 [三段计划](candidate-plan.mjs) 一致。单元 70.109 秒，峰值 3,559,342,080 B，交换 0，内外退出 0。原始管道 28,353 B，工具与三份日志共增 132 KiB。保留构建警告；这不是计时切换、浏览器、真实 API 或在目标机独立部署。仅 107 使用完整预算，104 不追认。

**执行前范围。** 只在原 D47f 空根重建 C104，沿用 [106](#rollback106) 的 R 两件，N 保持原件。先核旧底账及 625 项源码，再从真实编译目录装入候选，回退使用原差分和两件已核前像。目标清单 `be2eb13c` 共 3,135 行。三槽逐项读回数目、相对路径、内容摘要和分配块。此项不做业务请求、浏览器、真实切换或生产安装。

- [装配器](slot-assembly.mjs)复用[原空根脚本](../source-assemble.mjs)；[自测](slot-assembly.test.mjs)核 N 不变、重名、漂移和回退字节。仓根用原 `FAMS_R6_WORK`、串行锁、隔离网络运行 `node --test --test-concurrency=1 docs/development/m3/r6/e48/release/{bplus/slot-assembly.test,bplus-bundle.test,bplus-clients.test,sealed-candidate.test,installed84.check}.mjs`。首轮漏传该变量拒绝读取，补齐后 46/46。
- 延用[第 100 批](#rebuild100)三步，选项改为 `--sealed-assembly`，使用空编号。只通过原前台 PTY 运行器串行执行。WSL 实占 139,732 KiB，G1 四包余量 52、样本 416、暂存 96、父目录 8、日志 192，合计 140,496 < 141,384 KiB。另留 6,072 KiB。原依赖卷只读；重建、装配和逐件读回共用原 1,792 MiB 临时盘，C、R 另需 80,584 KiB，写前额外预留 16 MiB。2 CPU、4 GiB、零交换、192 任务、330 秒，启动可用内存至少 6 GiB。失败即止。临时树随命名空间退出释放，L0 保留本次工具与日志，不新增备份或数据，未改变 Windows 预算。

<a id="rollback106"></a>
## 第 106 批：旧页可核对原记录，回退不重做复盘

**仅隔离源级和清单验证。** [原反例](#legacy-receipt) · [兼容差分](rollback-review.mjs) · [重试对照](rollback-retry.mjs) · [同键与旧页对照](rollback-receipt.mjs) · [三段计划](candidate-plan.mjs) · [完整预算](../../regression/MATRIX.md)

| 已验证的路径 | 本次结果 | 限度 |
|---|---|---|
| 同键查原复盘 | 两个支付宝 POST 已注册处理函数分别覆盖完成、失败、取消、矛盾、缺标记且质量损坏。已保存且未请求解释的记录只补响应进度。失败或不可判定返回 409、原复盘和操作 ID、原状态；不伪装成执行中。旧页原解码及保键函数均保留同一请求体。 | 未改 N。旧页仍会给出待核状态，进度说明不是操作许可；刷新后不能从丢失的键重构请求。 |
| 重试与草案决定 | 重试 18 组：15 组风险样例拒绝；旧严格失败、旧完成、非本人保留原路径。完整服务载入后 25 次查原键、47 次重试或决定读取，含空身份、归属错配、取消、损坏及已决定。普通旧失败仅正确的降级样例触达停用配置探针 1 次；禁止调用 0。 | 原内核样例、合成读依赖、原 R 模块与 N 解码函数，非数据库、网络或真实模型。旧失败不改签；已绑草案仅查，不重新写动作。 |
| 清单 | C84 → 99 → 104 按原件逐段重算，校验正反差分。N `396f09e3`、C `cccd35e7` 及 N → C 不变；R 只变下列两件，层摘要 `c9c73b4e`。三段 N → C、C → R、R → C 分别 1,989 / 1,946 / 1,946 项，均最后切换入口页。 | 只在内存由 `buildPlan` 返回 `rows`、`artifacts` 与 `manifest`；不覆盖旧封存、未落地装配、未安装。 |

- `backend/dist/services/review/alipayOneClickReviewService.js`：84e349e8 → `ec41f8693501b7a799e5bb9a4d69a2ad9fb207c5de4bba6bfd8332fbf7ed9d51`（59490 B）。
- `backend/dist/routes/dailyReview.js`：69ddd720 → `6e6e6d744cd819dfa6813fa0a9d586568ab3fcfad432806f31ec1ad83b0fe81c`（14367 B）。
- 全表 SHA-256 `be2eb13cec18b0a630376b90bc13d6256ef5dd9ffb3d8d5f582c7ddfcba82858`。两件产物实测与计划逐字节摘要相符，输入变更、重复补丁或输出漂移拒绝。固定输出用于防止候选漂移，不代替实测。

从仓根复核，`WORK` 是既有 D47f 隔离根，`C_REVIEW` 为核准的 inputs-108 里 `work/backend/src/services/review`。使用支持 VM 模块与 TS 类型擦除的原 Node。仅取原件，勿用生产目录替换。首次内存加载时源码末尾的映射注释吞掉导出；已另起一行并核返回函数类型，不改封存字节。

```bash
P=docs/development/m3/r6/e48/release/bplus
D="$WORK/d47/final/check13/rollback/N/backend/dist"
R="$D/services/review/alipayOneClickReviewService.js"
READ=(--permission --allow-fs-read="$P" --allow-fs-read="$P/../../integration/plan.mjs")
RUN=(flock -n "$WORK/.serial" timeout 15 unshare -Urn -- node --max-old-space-size=80)
"${RUN[@]}" "${READ[@]}" --allow-fs-read="$C_REVIEW" "$P/rollback-retry.mjs" "$C_REVIEW" < "$R"
"${RUN[@]}" --experimental-vm-modules "${READ[@]}" --allow-fs-read="$C_REVIEW/reviewKernel.ts" \
  --allow-fs-read="$D/platform/account-context/contracts.js" --allow-fs-read="$R" \
  --allow-fs-read="$D/services/allocation/portfolioPublicProjection.js" --allow-fs-read="$D/routes/dailyReview.js" \
  --allow-fs-read="$WORK/d47/release-tools/increment/payload/assembled-R/normalServer.js" \
  --allow-fs-read="$WORK/d47/final/ui6/Nbaseline/dist/assets/DailyReviews--XKmppcv.js" \
  "$P/rollback-receipt.mjs" "$WORK" "$C_REVIEW"
flock -n "$WORK/.serial" timeout 45 unshare -Urn -- node --max-old-space-size=128 "$P/candidate-plan.mjs" "$WORK"
```

**复核分工**：以上三条命令已按文档独立复取，结果与作者定向运行相同，仍属总控自检。非作者只读复核指出旧页释放原键、旧失败依据、动作重复写入和建议归属问题；修订后定向静态复核未发现原问题残留，未代跑。

**尚未通过**：最终装配还须用同版文件核回两条路径、真实 HTTP 错误包装、原 N 标签与新开 R/C 页、重启续办、双 ID 与计数不变，以及旧严格失败的可用路径。另核 [S1 来源及完整验收条件](../../../../R6.md#r6-resume)，不以这份计划发版。

<a id="binding104"></a>
## 第 104 批：复盘已保存，不代表草案已核

**12 月 26 日，隔离构建通过，不能发布。** [关联校验](current-review-binding.patch) · [显示用例](current-review-display.mjs) · [相对 99 的出件清单](display-104.json) · [旧页与 R 的缺口](#legacy-receipt)。

- **纠偏。** 非作者静态复核指出 102 用数量代替了关联关系。原解析器实测 `[null]` 仍报已核。103 加入建议、动作、腿和期限核对后 39 例通过，但扩展到 46 例又发现 5 处把缺失当成空值。真实详情读取显式返回未执行标记或空关联；104 仅在明确为空时接受。此前两次实构仍为历史证据（103 源 `21853e85`、三段 `3e66cd5a`），不合并签收。
- **用户结果。** 仅对新版当期记录，按复盘的建议 ID、待审状态、动作归属、方向、唯一性、有效期和原输入核对；同组换序可读，金额脱敏不影响核对。无操作要求空草案且无关联建议。条件不齐仅显示记录和限制，不落回可编辑旧页。非交易、策略或模型变更。
- **证据边界。** 104 的解析器、首屏表达式与详情警示 46/46，工具 36/36；源级自检，不是用户旅程。初次临时驱动参数错位，文件访问被拒，修正传参后沿原范围执行。非作者复核只覆盖到 103 及纠偏意见。R 和原标签未通过，同 ID 跨版与当期 S1 正例未验。
- **实构。** 源 `ed196c93`，625 项；后端 407 根、前端 171 输入严格检查零诊断。2,054 后端产物与 99 一致，前端 62 件（6,073,282 B），相对 99 新增/替换/移除 23/1/23，差分反向还原一致，N、R 未变，三段 `a2bf1c34`。前台 PTY 70.949 秒，外层/单元退出 0，单元峰值 3,513,323,520 B、交换 0；不是切换耗时。
- **预算偏差，未通过。** 初算 140,988 + 416 KiB 已拒绝。复用 100 原封存只读工具后暂存从 84 降至 56 KiB，六类异常拒绝。旧预检 140,960 仅含 108 余量，人工再加 416 后仍漏 109–111 的 44 KiB。完整口径 **141,420 KiB**，高于 141,384 KiB，104 不应启动。结束实占 140,788 KiB，不证明过程峰值。保留技术结果及原管道，不作合规验收，不复跑。见[预算纠正](../../regression/MATRIX.md)。

104 实际构建工具版本 `1e3c62dd`，只作历史追溯；不得用旧预检执行。新入口已按四包与样本合算，105 写前拒绝。复核 104：沿用下节源级命令；构建须先核资源，再按[第 100 批](#rebuild100)的三步及前台包装器，用 `--sealed-binding`。依次核 99、102 补丁和绑定补丁，输入不取主目录。保留 `--sealed-display` 复现 102。只读复算沿用 102 的 `CHECK` 附加段，将 `display-102.json` 换为 `display-104.json`（SHA-256 `e212eb7c20539608570efb4a2aa52ad78907d05dd706f862d503052b3da1b0b5`）、45 改为 47，在 `const next` 后加以下两行。已实际核回。

```js
assert.equal(sha(read('bplus/current-review-binding.patch')), next.source.binding)
assert.equal(sha(read('bplus-bundle.mjs')), next.build.reuse100['bplus-bundle.mjs'])
```

<a id="display102"></a>
## 第 102 批：当期复盘记录不等于可用建议

**12 月 26 日，C 显示修正已实构，未发布。** [两文件差分](current-review-display.patch) · [源级检查](current-review-display.mjs) · [相对 99 的产物增量](display-102.json)。这是在 MiniMax 原工程交件上由总控补的最小显示修正，以下是作者自检和产物复算，不是另一位评审签收。没有变更业务放行、解释路由、订单或账户事实。

- 原因：当期卡片仅认新版标志与部分字段，没有消费完整业务阻断。校验过期或身份错配后，首屏又回退到报告级成功。现有当期标记但未通过核对时，仍保留只读卡片，不落回旧的可编辑分支；风险冻结与经核验的零操作分列。新版还要匹配实际草案数组和状态，解释失败不影响业务结论。旧严格门失败仍拒绝。
- 首轮八例有五个误导提示。扩展至同一组 23 个定向样本，原 99 有 15 个不一致，修正后 0 个。覆盖正常、零操作、冻结与矛盾、业务阻断、错配、过期、未知版本、解释失败和旧版。直接执行候选解析器与首屏原表达式，不是用户错误率、浏览器渲染或 S1 真实首次受理。旧版复现模式退出 0 表示已复现错误，并非原版通过。
- 工具测试 36/36。原文件正反向应用哈希还原，重复应用、混版、摘要不符和旧批号拒绝。实构用第 100 批的只读补丁，在隔离卷先核 99 全部 625 件，再施加显示差分；102 源摘要 `ebd43f29`。后端 407 根及 UI6 171 输入严格检查零诊断，后端 2,054 件摘要未变。前端 62 件净增 553 B，变更 45 路径（22 新增、22 移除、1 替换）。
- 首次复算误将输出入口当成不变模板。按构建器定义，模板前后摘要各与 99 一致，输出 `index.html` 与新清单一致。按同一管道重新核算，不重跑。三段摘要 `22636541`，N、R 不变，三段均最后替换入口。重复、漏项、再应用均拒绝。77.208 秒是构建时间，单元内存峰值 3,501,060,096 B，单元交换 0，前台退出 0。
- [旧标签和 R](#legacy-receipt) 仍待兼容；需在同版验证原键不重放、刷新和重启、焦点和窄屏；不拼用 101 的三端结果。未安装或发起交易。

<details>
<summary>定向复现与增量核对</summary>

对已核的 99 / 102 / 104 前端根分别执行 `node --experimental-vm-modules current-review-display.mjs "$FRONTEND"`，使用原依赖（Zod 3.25.76）。本次用末参数 `-` 从原依赖卷以 JSON 流传入脚本列明的 14 个 JS 模块，按文件名字典序核内容摘要，不另装包。脚本仅支持这三套确切源码。

复建按[第 100 批](#rebuild100)同一资源约束及检查、暂存、核回、前台 PTY 顺序，选空三位编号，每步用 `--sealed-display` 替代 `--sealed-bundle`。仅在原 100 只读补丁与 99 身份匹配时可用，不调用三端或业务探针。受控发行件不是从本机未提交源树构建。

在下文第 99 批三段复算的 `CHECK` 结束标记前追加下段。102 增量原文 SHA-256 为 `a1b4c7e04a34b083fc7bcae0a98576f2c748bb8962804d5d5ccf7f59a8d059ee`。

```js
// Verify the UI-only delta on the already reconstructed 99 tree.
const next = JSON.parse(read('bplus/display-102.json'))
assert.equal(sha(read('bplus/candidate-99.json')), next.base.candidate99)
assert.equal(sha(read('bplus/current-review-display.patch')), next.source.patch)
assert.equal(summary.rows.sha256, next.base.rows)
assert.equal(meta.source.scope, next.base.scope)
assert.equal(next.changes.length, 45)
assert(next.changes.every(op => op.path.startsWith('frontend/dist/')))
const ui = applyChanges(result, next.changes)
assert.deepEqual(applyChanges(ui, next.changes.map(({path,before,after}) =>
  ({path,before:after,after:before}))), result)
assert.deepEqual(next.build.sides.backend, meta.build.sides.backend)
assert.equal(ui.get('frontend/dist/index.html').sha256, next.build.ui6.entry)
for (const name of result.keys()) trees.C.delete(name)
for (const [name, entry] of ui) trees.C.set(name, entry)
for (const side of ['frontend', 'backend']) assert.deepEqual(
  sideSummary(new Map([...ui].filter(([k]) => k.startsWith(side + '/dist/')))), next.build.sides[side])
const checked = await calc()
assert.deepEqual(checked.layers.N, meta.N)
assert.deepEqual(checked.layers.R, meta.R)
for (const k of ['N','C','R']) assert.deepEqual(checked.layers[k], next[k])
assert.deepEqual([checked.summary,checked.slots,checked.budget], [next.contract,next.slots,next.budget])
console.log(next.status, checked.summary.rows.sha256)
```

</details>

<a id="clients101"></a>
## 第 101 批：封存结果的三端读取

**12 月 26 日，三组定向断言通过，外层退出回执不完整。** 同一业务源码 `c1bdb288`，从第 99 批补丁复建后端。复用了第 100 批预先核过的只读补丁；没有安装，没有接触生产数据。演练全程离线。

| 入口 | 已核证据 | 未覆盖 |
|---|---|---|
| 359 同花顺续办后的复盘 | 原 CLI 函数、原 Web 读取器、MCP 与 Agent 的同一结果逐字段相符。反渠道精确拒绝，重连重读一致，核对前后业务计数；测试 57.85 秒 | 不替代真实券商或最终版跨版本验收 |
| 658 支付宝过渡分析 | 相同三端核对，重连、错渠道和计数均符合预期；历史记录拒绝进入当期一键路径。2.75 秒 | 不是当期建议 |
| 458 支付宝当期 | 1.15 秒；`CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED` 仍是唯一预检缺件码 | 没有当期受理成功；仍需[正式原件与独立来源](../../regression/README.md#alipay-required-inputs) |

**读法。** CLI 仅将原 TS 的合同导入指向同一编译产物；Web 取原函数直接返回的结果，不多取一层。两次 GET 以受限 fetch 连接独立注册的 Fastify 路由，非网络端口或浏览器测试。MCP 启动真实 stdio 子进程并重连。使用离线占位配置；两路均核两次子进程就绪、Node HTTP 与 Undici 请求 0。另有六次行情读取在隔离网内解析失败，不代表没有联网尝试。没有调用真实云端模型。

**交付与复核。** MiniMax 的 111 原交件 `msg_6696cca23428` 报 14 项自测。URL 入参、Web 返回值和 TAP 所属批次未对齐；返修仅证投递。总控只改验收副本，固定每批路径和去重标记，辅助件只允许新建，补精确拒绝和真实入参用例。集成自测 15/15，两个非法批号各拒绝一次。不是第二位作者独立签收。保持第 100 批原驱动可核。

- [受限驱动](../bplus-check.mjs) 和[三端检查](../bplus-clients.mjs)：沿用下文三个参数根和资源限制，模式为 `--sealed-clients`；仅接受三位非零开头编号。原批只可用 `node "$entry" "$WORK" "$SPACE" "$PKG" 101 --verify --sealed-clients` 核对已暂存脚本，不运行原批。纯测试在隔离区用 `node --test bplus-clients.test.mjs`。
- 驱动 `32ef169d137a0577b52869cebf52d87f27bdc2ba89c134fae0d626f4a18934ca`，源管道 `e1ba042156c2837c3fcf589f2a5c124b2968b120c0a28076a6109a01c2f17a70`。三段开始与结束各一次，各 1/1，无跳过、取消、待办。实际用例与预生成摘要一致，依次为 `5c85491d2c2d62`、`c1224b5cb8852f`、`6be8bd19a7d9c5`。
- **中断单列**：外层会话退 143，原服务继续写出完整三段和停止后置峰值。调用编号与 journal 一致，单调时钟差 126.098 秒；停止后置峰值 3,111,571,456 B，单元交换 0。单元已回收、无主进程及控制组、串行锁可重获。未捕获 `systemd-run` 退出码及主进程终止行；不从回收后的默认状态推断成功，也不能确认信号来源。原证据保留，不为补尾重跑。本项不抵最终同版或切换凭据。
- **传输另验**：同一 D47f 执行器与串行锁、独立前台 PTY，仅计时 135,104.06 ms，不启应用或数据库。外层与主进程均为 0，峰值 8,912,896 B、单元交换 0，已退出并释放锁；独立管道 `81279853f0b724deb4b6f6f918ece45ebcf9d38d0d579c84758bf41fcbb8b1ca`。后续长运行使用前台 PTY 保留终值；不能认定原中断原因或追认第 101 批整跑。

<a id="legacy-receipt"></a>
## 旧标签与兼容回退页：完成的复盘显示待核

**12 月 26 日，原版复现，后续定向差分见 [106](#rollback106)。** 第 99 批没有改变 N、R。对照原清单与封存包，N、R 的 54 个 HTML/JS/CSS 文件相同。支付宝旧页面将严格模型门通过当作业务完成的必要条件。已完成、允许人工复核但未请求解释的合成回执，因此仍显示待核。**不是业务失败，也不等于允许交易。**

在原隔离目录可读时，从本目录运行下列[原函数对照](legacy-receipt.mjs)。`WORK` 指原 D47f 根；不解包至磁盘。校验前端块和两个原文片段的 SHA-256 后才执行。

```bash
flock -n "$WORK/.serial" timeout 15 unshare -Urn -- bash -o pipefail -c \
  'tar -xOJf "$1/d47/bundle/payload/ui6.tar.xz" -- ui6/Nbaseline/dist/assets/DailyReviews--XKmppcv.js |
   node --permission --max-old-space-size=64 legacy-receipt.mjs' _ "$WORK"
```

| 输入与现象 | 复核重点 |
|---|---|
| 原函数 6/6 符合原状，空输入拒绝。旧严格成功、失败清键；运行中、排队、错配、未请求解释均留键。错配不返回可跳转 ID。 | `Sa` 读回、`qr` 复用冻结请求、`Br` 删除终态键。只测解码和内存键；不证明持久化、页面、端到端或切换通过。 |
| 原 N 标签“查询同一次复盘”实际由 `Vt → zt` 携原键 POST；详情链接按 ID 打开。原标签的代码不可追改。 | 对有 ID 的用户优先显示查看原复盘，避免另起请求。旧标签跨版仍走原键时，读回同一对 ID，不新增任务、业务副作用或模型调用；同键改约束须拒绝。 |
| R 的 `dailyReview.js` → `alipayOneClickReviewService.start` 先查请求键，再比归属和账户、会话、来源、持仓变更标记的摘要。C 采用相同字段，仅作静态核对。 | R 兼容展示只读记录，与模型通过、可操作性分开。不得直接放宽 `St`：详情金额和链接也依赖它。不得假称严格汇总通过；错配、未知版本或过期不能解锁。 |

### 同一复盘，三种入口

| 场景 | 已验证 | 接续动作 |
|---|---|---|
| N 已开标签、R 原页面 | 上表六例外，另核原模块 `qe`：同一页保留原键，重载新模块后内存键消失。没有发请求，不能据此推断发生过重复写入。 | 有 ID 先查原详情；丢键且无可靠原 ID 时不得生成新键冒充查询。旧页的同键 POST 必须额外证明有原回执、归属相同、无第二次受理。 |
| C 续办 | [原查找器与存储](refresh-key.mjs) 9 例：模拟响应丢失，换模块保留会话。唯一匹配仅跳一次；错场次、复盘、操作、主体、键、查询失败、缺失或多份结果均保锁，不额外 POST。 | 使用 99 版页面未被 102/104 更改的存储片段与封存共享校验；HTTP、会话环境为合成，不证明浏览器或服务重启。 |
| 原 R 显式重试（历史） | [重试入口对照](rollback-retry.mjs) 原 14 组，现见 [106](#rollback106)。原 R 对带新版标记、损坏标记或只有一处标记的失败样例仍检查模型配置；C 在此前拒绝。 | 原 R 不是通过项。内存提议对 11 组风险样例先拒绝，保留旧严格失败、旧完成和他人记录的原行为。 |

**影响和限度。** `dailyReview.js:139` 的显式重试调用 R `alipayOneClickReviewService.js:565`。旧服务要满足业务身份、快照、可用模型、失败状态、无关联建议及事务条件后才可能把复盘和操作改回运行中（609、613）。离线对照用 C 原函数生成失败样例，执行两版方法；只提供模拟读取与禁用的配置探针。未触发真实重试、模型、写入或交易。仅无标志不能证明是旧记录。另核操作归属和类型、C 的 `currentAdviceEvidenceHash`（含空字段）、报告及质量中的旧严格失败证据。提议未进入 `only.patch`，不代表所有旧数据形状均已验证。回退前还须核来源不明时如何只读拒绝、原标签续办及同 ID 的 C → R → C。不得放宽旧门、修改 N 或另起一套 R。

在原隔离区内用 `node --experimental-vm-modules refresh-key.mjs "$FRONTEND/src"`；缺封存共享文件时末参数加 `-` 从标准输入给原 `brokerRunConfirmation.ts`。用 `node rollback-retry.mjs "$BACKEND/src/services/review" < "$R_SERVICE"`；`R_SERVICE` 仅为已校验的 R 编译件 `alipayOneClickReviewService.js`（84e349e8），不是运行服务。篡改一字节拒绝。

**体验复核，尚未实测。** Antigravity 只读交件的发送卡住；以下依据已核任务的原发送正文，不作正式签收。已载入的 N 代码不变，不向它虚报模型成功。

1. 原标签：复用真实 `progressMessage`，提示“复盘已记录，未请求解释，未交易。请查看原复盘，不要重新提交”。核对原 ID 与入口；离开、刷新、取消等待和重连均不自动重发。
2. R 与 C：同 ID、有效合同下展示“复盘已记录”，把实际解释状态和“未交易”分列。记录完成不是执行许可。旧严格失败仍保留；不得用兼容显示解锁金额、重试或交易操作。
3. 错配、过期或不明：不提交、不替换请求键。仅在存在可验证原 ID 时提供原记录只读查询；否则刷新核实，不跳往错配记录。用键盘和窄屏核对状态、焦点和禁用原因。

**待验**：分别保留已打开的 N 标签、重新打开的 R 页与 C 页，在同版切换中核对原键、两项 ID、记录数、真实文案及焦点。先验证拒绝、超时和重启后不重放，再比较相同记录。R 仅作兼容回退；未通过前不切换，不把这个反例作为重跑全套的理由。

<a id="rebuild100"></a>
## 第 100 批：从封存补丁复建第 99 批

**通过的是隔离源码复建，不是异机安装或生产切换。** 入口不再从作者的 `inputs-108/work` 提取补丁。沿用私有 C84 输入、原隔离构建工具和资源根，只从 Git 取 [补丁](candidate.patch) 和 [基准清单](candidate-99.json)。仍需原私有依赖，公开仓不能单独构建。旧编号只能用当批工具验原回执，不能重写。

1. 先核对封存件 SHA-256：补丁 `4047bb460c844cda78118dec8b846c20a9962e061b13875ae13d0ec2f561ee12`，清单 `622502365af09b42ee67b51b1b74f65c6b52f4c6853edb6fd34b671439bd75c0`。从空编号开始，原 `inputs-108` 路径只用于资源和身份核算，不读取作者工作树作为源码。
2. 原 D47f 所有者在已核隔离区运行下列三步。每步非零立即停止，不复用占用编号，不直接启动内层脚本。工具验证成功不等于实构成功。

```bash
# WORK、SPACE、PKG 分别为原 D47f 根、原 UI 工作集根、原 G1 inputs-108；ID 为新的空三位编号
entry=docs/development/m3/r6/e48/release/bplus-check.mjs
node "$entry" "$WORK" "$SPACE" "$PKG" "$ID" --check --sealed-bundle
node "$entry" "$WORK" "$SPACE" "$PKG" "$ID" --stage --sealed-bundle
node "$entry" "$WORK" "$SPACE" "$PKG" "$ID" --verify --sealed-bundle
```

3. 仅在预算、串行锁和原保护全部成立时，走原资源包装器。保留失败原件。比较新回执中唯一一行 `BPLUS_BUNDLE` 的 JSON 原文与 99 的原文，逐项核对有效输入摘要、两侧实物、模板、输出差异和退出状态。不要拿整个日志摘要充当产物摘要。

```bash
D47F_WORKDIR="$WORK" D47F_LOGDIR="$WORK/e48" bash "$SPACE/ui47f/tools/d47f-heavy.sh" \
  "e48-bpcheck$ID" /bin/bash "$WORK/e48/plan-a-integration/source-$ID/bplus-check.sh" outer
```

本次工程交件 110：作者自测与总控复核分记。总控核过 8 项封存测试、3 项安装清单测试及 3 个拒绝组合。工具暂存 344 KiB，17 份差分还原后源摘要 `c1bdb288`。第 100 批实构正常退出，88.776 秒是构建耗时，不是切换计时；内存峰值 3,458,289,664 B，单元 swap 峰值 0。私有管道 SHA-256 `cc6d6a26a434c4db75d687b4711bb072ced500d40fb77a6bf259d0abb82e7a7c`。与 99 的产物记录逐项及 JSON 原文摘要 `5e5ccf222ff7eb8e39bce505bc438b14dd53b1abc893f8d7f30d74914f5dddaf` 一致，后端 2,054、前端 62。111 是相对原始账本的差异条数，不是相对 C84 的 96 个变动路径。未改 N、R，没有重跑业务或浏览器。

## 第 99 批：B+ 候选实构已通过

**只完成隔离构建和清单核验，未签同版回归，不可切换。** [差分](candidate.patch) · [构建清单](candidate-99.json) · [业务缺件](../../regression/README.md#alipay-required-inputs) · [覆盖矩阵](../coverage.md)

| 范围 | 结果 |
| --- | --- |
| 有效源码 | 以 C84 的 621 项为基线，13 改、4 增。当前 625 项摘要 `c1bdb288d8017f0cfc8aedb9d7d616eddcd9e4075f1191806ad0f03e9b2f089c`。补丁 266,476 B，SHA-256 `4047bb460c844cda78118dec8b846c20a9962e061b13875ae13d0ec2f561ee12`。模板和工具另计，不混入源码摘要 |
| 用户体验 | `msg_9c345f9b4066`。相对第 97 批仅改页面及其用例：原券商核对按钮仅在禁用时尝试获焦。现在两路进入未决时，可查则选核对按钮，不可查则选说明；不自动聚焦重试或结束。相同身份不抢焦点。作者 7 项与独立补丁重放 7 项是同一组，含焦点判定和静态约束，未验证浏览器焦点 |
| 模板 | `msg_eab754eefd24`。[工具测试](../bplus-bundle.test.mjs) 13/13。对封存原件独验 383 → 321 B，仅候选副本去掉失效图标行，旧件未改。实构核对投影前后、实际入口输入、每个本地引用和产物摘要；旧模板保持原状 |
| 实构 | `source-99` 退出 0。后端 TS 407 根、11 个变更输入，前端 UI6 171 个输入，零诊断。后端 2,054 件，前端 62 件。Vite 提示输出目录在项目外（本次独占空目录）、浏览器数据较旧、3 个图表空分块；这些分块与 C84 同名、同摘要。未更新依赖、未启动浏览器 |
| 差异 | 驱动相对封存底账 111 项；**清单以有效 C84 为准共 96 项**。后端 8 增、41 改，6 个间接模块仅变声明或映射；前端 23 增、23 删、1 改。往返核回一致，分开保留未改的生命周期脚本。工具及原始输出管道摘要见清单 |
| 资源 | 复放前后均 139,704 KiB，临时副本峰 864 KiB。实构预估 139,992 KiB，单元峰 3,496,431,616 B，交换峰 0；82.769 秒是构建用时，不是切换时间。原始日志与私有输入不进入 Git |

### 三段重算

使用原 `reviewInputs` 恢复含回退修订的底账，核回 `fa5d3fee…`；重算 C84 为 `c59e6567…`，再应用上述 96 项得到 **`647b15a62e586df96b8d62874c6823071c9ccb0e4d311007c87b3c9e22a6e960`**。原版 N、仅回退版 R 不改。三段计划均最后替换 `frontend/dist/index.html`。

| 计划 | 新增 / 替换 / 移除 | 复用 / 保留 | 目标槽文件数（含保留） |
| --- | --- | --- | ---: |
| N → C | 375 / 636 / 978 | 0 / 39 | 2,156 |
| C → R | 979 / 636 / 331 | 39 / 43 | 2,804 |
| R → C | 331 / 636 / 979 | 43 / 39 | 2,156 |

这是计划复算，不是现场安装、旧标签连续性或回退演练。紧凑方案估算 62,252 KiB，不是完整验收峰值。原始 N 不接续 C 新写。

<details>
<summary>从已核私有输入重算三段（不编译、不启服务）</summary>

从本目录的上一级 `release/` 运行，`WORK` 指原 D47f 私有根。清单 SHA-256 为 `622502365af09b42ee67b51b1b74f65c6b52f4c6853edb6fd34b671439bd75c0`。以下代码已实际核回同一总摘要；另测错前像、重复路径、遗漏一项均拒绝。缺输入不算通过。

```bash
flock -n "$WORK/.serial" timeout 35 node --max-old-space-size=128 --input-type=module - "$WORK" <<'CHECK'
import assert from 'node:assert/strict'
import { readFileSync as read } from 'node:fs'
import { createHash } from 'node:crypto'
import { reviewInputs } from './candidate-review.mjs'
import { rebuild } from './candidate48.mjs'
import { applyChanges, inScope, sideSummary } from './bplus-bundle.mjs'

const sha = b => createHash('sha256').update(b).digest('hex')
const meta = JSON.parse(read('bplus/candidate-99.json'))
const baseline = read('candidate-84.json')
assert.equal(sha(baseline), meta.base.candidate84)
assert.equal(sha(read('bplus/candidate.patch')), meta.source.patch)
const deps = await reviewInputs(process.argv[2])
assert.equal(sha(deps.priorBytes), meta.base.ledger)
const rows = JSON.parse(deps.priorBytes)
const trees = Object.fromEntries(['N','C','R'].map(k =>
  [k, new Map(rows.filter(r => r[k]).map(r => [r.path, r[k]]))]))
const calc = async () => rebuild(deps, (await deps.plan(deps.tools, trees)).rows)
for (const op of JSON.parse(baseline).changes) {
  const name = 'backend/dist/' + op.name
  assert.deepEqual(trees.C.get(name), op.before)
  trees.C.set(name, op.after)
}
assert.equal((await calc()).summary.rows.sha256, meta.base.rows)
const dist = new Map([...trees.C].filter(([name]) => inScope(name)))
const result = applyChanges(dist, meta.changes)
const reverse = meta.changes.map(({path,before,after}) => ({path,before:after,after:before}))
assert.deepEqual(applyChanges(result, reverse), dist)
for (const side of ['frontend', 'backend']) {
  const list = new Map([...result].filter(([k]) => k.startsWith(side + '/dist/')))
  assert.deepEqual(sideSummary(list), meta.build.sides[side])
}
for (const name of dist.keys()) trees.C.delete(name)
for (const [key,value] of result) trees.C.set(key,value)
const {layers,summary,slots,budget} = await calc()
for (const k of ['N','C','R']) assert.deepEqual(layers[k], meta[k])
assert.deepEqual([summary,slots,budget], [meta.contract,meta.slots,meta.budget])
console.log(meta.status, summary.rows.sha256)
CHECK
```

历史手动路线（仅复核 Git `b1db9856` 的 99 原件，新复建用上面的封存入口）：按下节把当前补丁应用于已核 C84 私有副本。仅向原 `inputs-108/work` 结构提供清单 `source.inputs` 中的 17 个覆盖件；独立还原须用新的隔离目录，不覆盖交件。使用同一套 [驱动](../bplus-check.mjs)、空编号和 `--bundle`；在原资源边界执行，不能把 `--verify` 暂存检查当成构建成功。比较实物两侧总摘要及输出差分，再复算三段。

</details>

## 第 97 批：同一份复盘，解释可停用

**定向通过，尚未到发布裁决。** 首先读业务结论，再按需解释。系统内采用已选提供方；Agent 和 Skill 读同一份结果，自行解释。用户不必为了生成复盘配置模型。缺件、冻结、无操作、失败分别保留原语义，不把无模型改成模型已通过。

[候选差分](candidate.patch)只用于 C84 的**有效源码**。后端把业务判定、保存和解释状态分开，Web 和 MCP 按原结果读回。未知、过期、未完成、风险或重锚未解除的报告不能被改写成可用草案。不能据此认定当期输入齐备。

- 基线：七处编译替换后的 [621 件](../c84-source-scope.sha256)，摘要 `f22766e133ecf06166828b50b68b4382702db44b9124667f3b5485c92381ddf8`。不在日常主工作树、N、R 或安装目录套补丁。
- 历史 `source-97`（Git `9060dbab`，当时的补丁及自测）：13 改、4 增，补丁 263,474 B，`ec57690b486b483aad774a5623002055b7da2fa38ef041bb178c98f33d99d920`。625 件有效源码摘要 `d3d9da612f529d894abcb4e03b902a45f913029ab6ce0daea90ca63bba08f6b3`。这一段清单对应 C84 有效源码和补丁，不是前端构建产物摘要。
- 复现：在新私有空目录下放 `tests/` 和 `work/`，后者为已按上述清单核过的 C84 内容（不含 C/ 前缀）。将 `PATCH` 设为本次补丁的绝对路径，进入 work，用 `git apply --no-index -p2 --check "$PATCH"`、`git apply --no-index -p2 "$PATCH"`。逐项重算清单后才测试。结束在副本里加 `--reverse` 先检查再撤回，重新核基线。此步骤只证明源码往返，不代表服务回退。
- 最小重放：只取变更前像和未变的 `backend/src/services/allocation/portfolioPublicProjection.ts` 即可跑七组作者测试。离线 Node 22.22.1，在 work 上一层逐个执行 `timeout 20 unshare -Urn -- node --permission --allow-fs-read="$PWD" --max-old-space-size=128 --experimental-strip-types tests/文件名.test.mjs`。历史投影用 [两个替身](tests/support/hooks.mjs)，不算数据库或模型集成。兼容只读的单文件调用，不需额外安装。

| 情形 | 已核实的结果 | 不能代替 |
|---|---|---|
| 原 G1 窗口交件 `msg_4c81d7020404` | 作者七组自测 91 项；固定诊断未获工具许可，未运行。总控从补丁独立重放 91/91，反向核回 13 个修改前像及 1 项未改依赖，4 个新增文件消失，临时目录已回收 | 作者和重放是同一套用例，不计 182 项 |
| 严格编译与状态 | TS 5.9.3 后端 407 根、前端 157 根，17 个差异均覆盖，零诊断。真实客户端状态机与合成响应对照：[14 组读写判定、9 组运行回执](../bplus-release.mjs)无偏差。操作失败、缺失、运行中或报告与完成行冲突，均保留原键且二次点击不重发 | 无实际浏览器、跨标签或安装验证 |
| 同花顺 359 | 隔离 HTTP 和已编译服务完成两批历史成交、重锚续办与下一轮。Agent 读回同 ID、操作、状态、原件摘要和草案。错户、串路均 403；显式请求两次均仅报解释未启用，绑定稳定、原件及计数不变 | 使用合成账本；隔离内附加行情查询遇 DNS 拒绝，专用行情夹具不证明外部行情可达 |
| 支付宝 658 / 458 | 历史分析读回冻结、乘数 0，Agent 结果一致；旧分析走一键解释返回 403。458 剩 `CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED`，409 无业务写，不再缺模型 | 不是当期一键正例，不能生成新动作 |
| 供应商与费用 | 编译产物 11 组选路无偏差：明确选用 DeepSeek 或 MiniMax 时，复盘解释和原汇总不会自动跨商；单一专用钥可识别，双钥未选、错名、错商或禁用不得改投。ChatBox 的意图与摘要只在既有支持范围内运行，MiniMax 仍不支持。传输、SDK 与调用记录使用离线注入 | 不读取真实配置，不验证云端可达性、费用或模型质量；没有新开通渠道 |

**失败证据不覆盖。** 94 的放行反例及 95 的波动状态缺字段，均已保留。96 同花顺原件通过，公开投影却正确拒绝精度读取；解释服务误用公开件校验原件。97 改为同次授权查询在服务端校验封存，只把阻塞、有效期及摘要用于内部核验，公开件保持脱敏。提供方选路错误另以离线失败注入复现，修正前 11 组中 5 组误选或尝试第二家。旧 N 不变；R 仅作兼容回退。

[原隔离输入](../README.md#inputs84)和原 D47f 预算、网络与写域不变。核原件、独占与峰值后由 [定向驱动](../bplus-check.mjs) 依次执行 `--check`、`--stage`、`--verify`，三次均带 `--probes`；核对相同源码与驱动摘要后，由外层资源单元运行一次。97 退出 0，耗时 128.025 秒，单元内存峰值 3,105,599,488 B，交换峰值 0。**这是编译和定向测试耗时，不是切换时间。** 原私有管道 SHA-256：

```text
94 8e3c4cc1da869bcb9174bb030eab951e571e1fadcc0c4236bb21d34323021b4a
95 64e6befe3e480389dcab231d6270c3c05e034a594c32bc05142a4fda64f72c4f
96 d6705330d1960098cf19891f149b51e7824f63adc8a947d606e478fc5f330d8a
97 84f93d721525c01fd2cbd8cdc9ac4b2ed39eeffb50b99d18491e8163bf010e33
```

**仍缺**：[当期同账户、实例、快照的正式规划及风险材料](../../regression/README.md#alipay-required-inputs)，完整 Web、CLI、MCP 与真实浏览器对照、旧端续办、跨版恢复和最终同版验收。只查新增正式来源，不用历史样例代替。

### 入口、费用与兼容

以下只说明第 97 批的[离线判据](../bplus-release.mjs)，不代表接通过云端。复盘解释默认关闭，只有显式启用并请求、且仍绑定本人同一份有效复盘时才可进入提供方分支。持有密钥不是外发授权。

| 调用 | 选用 DeepSeek | 选用 MiniMax | 不可用时 |
| --- | --- | --- | --- |
| 系统内按需解释、原每日汇总 | 选路到 DeepSeek | 选路到 MiniMax | 保留原业务状态，不静默改投 |
| 聊天窗意图及结果摘要 | 已有适配 | 本候选未支持 | 返回不可用，不能改投另一家 |
| Agent / Skill 取复盘、刷新及历史查看 | 不请求系统解释 | 不请求系统解释 | 调用方解释已返回的业务事实，不能更改风险或资格 |

- 不依赖解释决定业务成功。先核业务 ID、状态、版本、证据与风险，再呈现草案、零操作、冻结或失败。仅解释失败时，重试不能重发业务。旧严格报告按原语义读，不追认历史失败。
- 回退时先停止显式解释。只读核对同一 ID、原件、草案与未决键；禁止以新请求替换未知结果。原版 N 不承接 C 新写；兼容 R 也必须实证旧标签、重复请求和 C → R → C 续办。未过则不切换，不能用静态对照替代演练。

## 第 98 批：实际构建首次失败

[构建模式](../bplus-bundle.mjs)只在原 D47f 隔离环境运行，按前述流程使用独占空编号和 `--bundle`。不调用浏览器、不安装。第 97 批的源码不变，实构还须绑定模板和工具输入。

- 原窗交件 `msg_165b52534143`。独立重放 [11 项](../bplus-bundle.test.mjs)通过；总控以封存 `build/rows.json` 核对两处 dist 的 3,126 行，C 真实存在 2,108 项、空位 1,018 项。空位不是文件，原清单保持不变。零变更、增删再逆转、缺属性和重复路径的对照均符合预期。五种不规范路径不再被接受。此处不含独立的生命周期脚本。
- `source-98` 后端完成发射及补件，前端生成后本地引用检查报 `index.html references a missing file: /vite.svg`。封存 UI6 与[原模板](../../../ui6/templates/index.html)逐字节相同，旧 C 也不提供该文件。不能据此判定 JS 加载失败，也不能略过资源检查。
- 原始管道 SHA-256 `0424be6b1dd4fe3c10ce699462cd46d5a365af721b48d59f847093a6a91c6437`，退出 1，单元峰值 3,608,432,640 B，单元交换 0。没有形成可核三段的新清单。

## 历史 BP1/2：不等模型的复盘

以下对应 Git `b5a4fdd4`，不要对当前差分使用旧摘要。

- 首次交件：9 改、3 增，补丁 `936c728a8f8d13996a1a1e4b25fbf347c35fed02d2a2b6d6fedb899ae4bd71ce`。624 件清单 `06e07a9f804841e4c1c4f313eda1145fc86100837367a6414b6c636bced5f38a`。算法沿用 C84：按相对路径排序，每行 SHA-256、两个空格、去掉 C/ 的路径和 LF。

| 证据 | 实测 | 不能替代 |
| --- | --- | --- |
| M4 交件，Codex 从补丁重放 | 33 内核、11 历史投影、13 展示合同、3 结果文案通过。最小重放初漏原版投影依赖，补齐后只重跑 11 项。源文件正反向与摘要一致 | 不能当成新增 60 个独立用例 |
| source-92 | TypeScript 5.9.3 严格编译后端 406、前端 157 根零诊断；[独立 14 组](../bplus-release.mjs) 读写判据一致。359 同花顺跨批重锚、续办及下一笔；658 支付宝冻结历史读回通过 | 359 额外行情请求在隔离网解析失败，专用行情夹具仍工作。未接外部服务 |
| source-92，整批退出 1 | 458 的未知实例预览提前报 PLATFORM_REQUEST_INVALID。独验脚本只发射 TS，未装正式构建额外提供的 currentAdviceReadKernel.js | 不计 458 通过；保留首次失败，不用重试覆盖 |
| source-93，退出 0 | 同一源码，[验收装配](../bplus-verify.mjs) 按正式 build/rows.json 核 340 个保留件及内核、阶段清单。仅补后端与 458，预检只缺 CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED，运行 409，原副作用断言通过。359、458 内置 HTTP/Undici 请求观察均为 0 | 非全部进程网络计数；非支付宝当期正例、非最终同版回归 |

原始管道 SHA-256：92 `b8e05b774cdc5a749de42a4b76546796ae32fb3fa836b0ee6a5abfa2aaa26048`，93 `fd89c15f6d712581a544c96472b60d6f6b612cf068f6f8df288c63dcdaff59f8`。留在私有验收区。两次单元内存峰值 3,068,379,136 / 3,078,692,864 B，单元交换峰值均 0。使用 [定向驱动](../bplus-check.mjs) 时仅限已有 D47f 隔离根、原资源预算、独占空编号。先 `--check` 再 `--stage`、`--verify`，`--position` 只复验 458，`--probes` 包含 359/658/458。不能复用历史编号；不是安装器。

## 验收空间

第 93 批后，在原串行锁内确认无活动占用，仅压缩已证明与 run-1 重复的纯合成自测 run-8。原编号及空目录保留。私有 `e4-selftest/run-8.tar.gz` 45,740 B，摘要 `8f712f5577a73ea1e5febf3d40b6c9d78eeb091dc43d09f97b86eaa8a14f1a60`。解包核回 518 项、308 文件 150,884 B；含工程包完整预留起始 141,184、峰 141,232、终 139,120 KiB，净减 2,064 KiB。保留原 6,072 KiB。需要时另备 2,116 KiB，核 SHA 后仅向私有空目录 `tar --keep-old-files -xzf "$ARCHIVE" -C "$ISOLATED_EMPTY"`，对照 run-1，不覆盖原件。
