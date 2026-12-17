# R6a · 全量发布范围差分（只读）

2026-12-17，基于 c737b1f7。N 为隔离旧包，C 为 binding 候选，R 仅为 receipts 的兼容回退副本。MiniMax M4 提供比对和排序逻辑，L0 修正目录别名、资源新增及复用规则并验收。不增加发布器、不改生产许可。

## 2026-12-17 · 离线阶段读取候选（最新）

从 0a0aa2ea 的隔离候选和 writer.patch 成果接续。Orca 工程平台两个 MiniMax Code M4 可见终端分别交付 index 分派与原生处理器、三份类型声明。总控按 Prisma 纠正关联 ID 类型，改用 checkedPreimage 返回类型并消除首次 TS2345。未重建历史授权或变更交易、处置规则。

- [源码与隔离测试](native-phase.patch)：在 W 应用后执行原 build.sh（先保留上批输出，不覆盖）。严格构建成功，compiled.sha256 摘要 9bf42828eaf94db77be53e7cfefe80cc67f418c5ae43b081c72e4e0f9661b897。原生处理器 27284 字节与 N 相同；8 个构件中 7 个相同，index 保留服务排空等新逻辑。两个外层依赖分别保留 HTTP 续办校验及映射注释，读取部分比对一致。
- `flock .serial bash isolate6.sh node --import tsx --test tests/r6isolatedPhase.test.mjs`：修前原生调用 ENOENT，修后 1/1 通过。无授权 CLI 退出 1；直接 phase 处理器 N/C 拒绝回执一致、unknown 且未决计数为 null。合成库 query_only 正常、抛错、已开启三种情形恢复原值，账本观察未变。未执行真实授权 intent 正向读取，未接生产库。
- [外层补丁](reader.patch) 仅用于 W/phase18/scripts，复制隔离 C/scripts 及原脚本（sha256 12d3d22857c94a47bd6f837924a9931a5d4663ef9b56d570da9d2c3ae8ae0f0e）至该目录后，在 W/phase18 应用。仅修改三个摘要与两个长度，不在原仓应用。旧源码锚点未复建；本机固定脚本不是仓内新增源文件，异机缺原件不可复建。
- `node docs/development/m3/r6/scope/phase.mjs "$WORK" --candidate`：用[候选清单](candidate-manifest.json)与独立固定脚本验证，N/R/C 各 11 个变异均拒绝，新旧清单不可互换。此为打包前组合，未写入现场。下文旧构建用例与摘要按各自提交复现。
- [新范围](summary.json)：3123 路径，动作 1961/1919/1919，两次扫描相同，三方向逐项核对，范围测试 7/7。把外层脚本作为显式单文件覆盖计划，N/R 使用原件，C 使用补丁；原始树中没有该脚本，不代表现场存在。安装仍有 110 个普通绑定外 JS、557 个其他后端文件及 1017 个无目标载荷项（含保留资源），实际发布前需处理精确范围、文件移除与中断续撤、排空及切换联验。

## 2026-12-17 · 写锁兼容增量

在 071e1349 对应的隔离 C 上应用 [writer.patch](writer.patch)，不修改 N/R。Orca 工程平台开发标签「MiniMax Code M4｜R6a 写锁兼容」提供两个 TS 副本的实现；其自行调用 Codex 的尝试被中断，未采用嵌套验收。总控补两条断言并独立执行：

1. 原隔离 build.sh 通过，compiled.sha256 摘要 fe48837c1e960e24499fd66f845f4a613291b235a740150da9df7bb9c28e45ec。相对旧候选仅两个模块的 JS、声明及映射共 8 文件改变，两份 JS 与 N 逐字节相同。
2. `flock .serial bash isolate6.sh node --import tsx --test tests/r6isolatedLock.test.ts` 通过 1/1：持锁为真，释放为假，活跃、异常退出及不完整记录均拒绝抢占。未测运行中描述符被外力解锁。
3. `node docs/development/m3/r6/scope/phase.mjs "$WORK" --writer` 通过负例，N/R 仍拒绝 22 个变异。C 仍无清单，剩余差异 index、taskRecoveryLegacyRemovalNative、taskRecovery、taskRecoveryFrozenRows。下一步补前两项，后两项保留候选改进并核对合同。旧 summary.json、inspect.mjs 和计时仅适用于旧构建，不为本增量放行。

## 补充核验 · 切换仍禁止

- `inspect.mjs --plans`（开关放在三个路径参数之后）输出前按已审阅的 summary.json 逐方向检查动作、复用和保留清单。不得用待验输入自动替换基准。三个动作摘要不变；新增整段摘要。M4 实现校验和基础用例，总控修正大小写去重、入口末位替换及不可覆盖资源约束。运行 `node --test docs/development/m3/r6/scope/*.test.mjs`，7/7 通过。
- `node docs/development/m3/r6/scope/phase.mjs "$WORK"` 使用固定摘要的旧生命周期工具导出函数，只读隔离文件，不调用维护命令。N/R 各自 8 个构件、2 个外层依赖及清单通过，22 个单字节变异均被拒，空回执不认证。C 缺清单，单独对照旧参考集有 6 个文件不符。此脚本固定复现修复前的负例，退出成功不等于候选通过。
- 差异分解：index 缺 phase 分派和失败时报告，taskRecoveryLegacyRemovalNative 缺读取实现，sqliteWriterAdmission/Lock 缺持锁证明和转发。taskRecovery 有新版续办校验，不能整体替换；taskRecoveryFrozenRows 仅源映射注释差异。上述四处功能差异不能靠重新计算摘要解决。
- 下一包：M4 按旧版行为补隔离候选入口与锁证明；保留候选启动排空和续办保护。脚本负责固定输入比对，Codex 复核读操作、丢锁拒绝、依赖与回执，再独立批准候选清单进入隔离联验。原脚本、回退基线、旧批授权均不改。尚未证明旧源码锚点、实际 phase 执行或生产许可。

## 判定

- [两次扫描一致](summary.json)：N 2758、C 2103、R 2760 个文件，合并 3122 个路径。后端编译清单和两套 UI 的逐文件哈希均已核对。N/C 的脚本、配置、Prisma 目录和后端依赖声明及锁文件相同；不等于已核对现场 node_modules、宿主发布工具、外部插件及其全部传递依赖。
- 实际转移按 N→C→R→C 顺序计算。首次 1963 个动作，保留旧前端 39 个资源；回退 1921 个动作，复用 39 个、保留 43 个；再切候选 1921 个动作。先确认每个目标存在且字节正确，再替换 index.html。以上为内存清单推演，非现场存在性、写权限、文件模式、撤回日志或计时证明。
- 原发布器 mainline-native-publication.mjs 第 252、642、656 行：普通绑定不覆盖 112 个变化的后端 JS（含启动、写锁及数据库入口）和 556 个其他后端变化项。30+64 是旧合成测试范围，不是所有绑定模式的固定上限。不能拆批套用旧授权。N→C 缺失 1018 项中 39 个是前端缓存，978 个是研究声明及映射，另 1 个是专项清单；没有删除后端 JS。不能把未编译的映射或旧专项清单标成新版产物。
- scripts/fams-task-recovery-lifecycle.mjs 第 194、228 行固定旧阶段读取清单。N/R 的 10 项全匹配，C 缺清单且其中 6 项字节不同。该结果只证明旧专项读取链不能原样用于 C，不证明正常启动失败。不要复制旧清单或把新哈希写回旧授权。保留 N/R 原有证据，另在隔离候选验证既有读取规则、来源、失败分支及新版传递依赖，再单列本批绑定。
- R 与 N 的差分必须独立绑定。C→R 有 13 项需要恢复专用内容而非简单还原 N。停止写入后，先核目标版本和临时日志归属；任一未确认不得启动写者。无权覆盖不明文件，禁止操作生产库。
- 后续只在隔离副本扩展现有发布器的精确清单输入与逐文件恢复逻辑。需明确处理缺失目标、保留缓存、失败中断、回退专用差分；必须先验旧合成合同未变。最终三轮需计入文件操作、排空、启停、业务读回及恢复，不能沿用早先服务计时。

## 复现

W、UI 是两个已准备好的隔离重放根目录，G1 是现有工程区。无需生产目录、账户或额外依赖。脚本只向标准输出写清单；--rows 输出逐文件三方哈希与大小，--plans 输出三次转移动作、保留与复用项。保留旧缓存的模型以每个源树已核对且无额外未知文件为前提。

```bash
pkg=docs/development/m3/r6/scope
node --test "$pkg/compare.test.mjs"
node "$pkg/inspect.mjs" "$W" "$UI" "$G1/scripts/mainline-native-publication.mjs" | cmp - "$pkg/summary.json"
node "$pkg/inspect.mjs" "$W" "$UI" "$G1/scripts/mainline-native-publication.mjs" --plans
```
