# R6a · 全量发布范围差分（只读）

2026-12-17，基于 c737b1f7。N 为隔离旧包，C 为 binding 候选，R 仅为 receipts 的兼容回退副本。MiniMax M4 提供比对和排序逻辑，L0 修正目录别名、资源新增及复用规则并验收。不增加发布器、不改生产许可。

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
