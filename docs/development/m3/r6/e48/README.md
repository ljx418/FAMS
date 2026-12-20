# E48 · UI6 双路在途续办

2026-12-20。MiniMax Code M4 交付，Codex 复核。**仅为离线增量，未装入最终候选。** 与早期 [r6/ui6](../ui6) 构建工具不同。本次修复的入口是日复盘页，不是生产安装器。

| 行为 | 页面必须做到 |
| --- | --- |
| 首次请求、结果未知 | 发送前先写最小意图；刷新后不能从标记重建请求体或重发。 |
| 原场次可识别 | 按原业务键恢复渠道和场次，不能把切换后的当前场次当作原场次。 |
| 渠道或场次不明 | 保留未决状态，允许人工查历史并显式结束，不自动核销。 |
| 按键核对 | 列表、详情、内嵌操作各自提供关联证据；缺失、矛盾、歧义、迟到均不得误清锁或跳转。只读查询限最近 20 条，未命中不代表未受理。 |

## 从封存的旧 C 复建

取 [ui6.patch](ui6.patch) 和 [ui6.sha256](ui6.sha256)。补丁摘要 `59a42804cfa07df2a64c02493b0a135c17fa320dfea4ea5251fb1932cd3e2cd2`。只在新建的空隔离目录操作，不能在 Git 工作树、N、R 或封存 C 上直接执行。输入只取旧 C 的一个页面（`OLD_C` 指向只读的旧候选 C，`PKG` 为本目录绝对路径）。

```bash
set -euo pipefail
test -z "$(ls -A)"
page=frontend/src/pages/DailyReviews.tsx
mkdir -p frontend/src/pages
cp -- "$OLD_C/$page" "$page"
printf '%s  %s\n' 5768ad9f1d6da3aba8190a355a0351a77292db67e7441f9ad6b95fc86cb1f7c5 "$page" | sha256sum -c -
git apply --check --whitespace=error-all "$PKG/ui6.patch"
git apply --whitespace=error-all "$PKG/ui6.patch"
sha256sum --strict --check "$PKG/ui6.sha256"
```

三份产品输入为该页面与 `frontend/src/lib/` 下两个新控制器。五份测试及两件检查工具不属于运行时。**不得只取页面差分**。独立装配时复制三份输入到一次性新 C，保留已验证的构建配置与依赖；重建前端、三段清单、旧页面和回退读回证据。不要把工具或测试复制到生产。

## 验证与局限

在项目已审的隔离围栏内、已只读提供原版 TypeScript 与 tsx 依赖时，作者自测入口如下。不要在宿主临时联网装包。

```bash
node --import tsx --test tests/ui6-base-controls.test.ts tests/ui6-restore-session.test.ts tests/ui6-verify-evidence.test.ts tests/ui6-exit-checks.test.ts
node tools/check-page-syntax.mjs frontend/src/pages/DailyReviews.tsx frontend/src/lib/brokerRunConfirmation.ts frontend/src/lib/alipayRunFlow.ts
node tools/check-page-binding-v6.mjs frontend/src/pages/DailyReviews.tsx frontend/src/lib/brokerRunConfirmation.ts frontend/src/lib/alipayRunFlow.ts
```

- 作者回执 `2332dc4c`：121/121、语法及绑定通过。总控核对 14 份去重工件和四份原始差分，另从旧 C 单页复建本包后 10/10 文件摘要一致，重复应用被拒绝。
- 独审回执 `2f6b88df`：原前端和增量全树各执行一次原配置 TypeScript 无输出编译，均零诊断；同一组合成页面适配器与控制器用例从 UI5 的 50/75 变为 75/75（提交 20、场次 12、历史 43）。校验的是页面真实存储、发键和查询边界，网络响应为合成输入，不与作者自测相加。
- 两项独审运行在独立串行资源组，退出码 0，硬限额 2 CPU、4 GiB 内存、禁交换、192 任务、180 秒；组均已释放。未验证 React 渲染、实际浏览器、真实 API、双向切换和性能。仍按 [R6](../../R6.md) 与[原方案](../../ROLLOUT.md) 验收。

<a id="projection"></a>
## 离线构建与三向推演

12 月 20 日，独验回执 `a954bb01`，输入提交 `15be7b17`。[清单投影](ui6-projection.json)只记录脱敏的路径、长度、摘要及判据。**不是安装清单，不能用来授权或执行切换。**

- 在一次性隔离构建目录仅合入三份产品输入。原配置严编零诊断；169 个输入生成 62 件共 6,047,342 字节，较旧 C 增加 44,562 字节。23 个资产路径换名，入口同名换内容，八条入口引用均存在。新日复盘脚本含三项核对标记；这是构建证据，不等于交互通过。
- 沿用 v4 清单 `c162cd57` 的 N、R 和 C 的非前端部分。先用 [compare](../scope/compare.mjs) 逐行复原原清单，再只换 C 前端，调用 [steps](../scope/steps.mjs)。3,022 条非前端记录未变。前端还是 101 行，紧凑 JSON 的 SHA-256 从 `f84c260e` 变成 `41204a62`。同名异内容资产、入口缺失、路径大小写冲突、C 直接回 N 四项负例均拒绝。

| 方向 | 前端计划动作（入口最后替换） | 需保留来源端资产 | 顺序推演可按摘要复用 | 结果路径 |
| --- | --- | ---: | ---: | ---: |
| N → C | 新建 47、换入口 1 | 39 | 0 | 101 |
| C → R | 新建 39、移除说明 4、换入口 1 | 43 | 39 | 97 |
| R → C | 新建 47、换入口 1 | 39 | 43 | 101 |

“可复用”是按上一步保留项的字节数及 SHA-256 完全一致推算，实装必须重核。四份 HTML 在新旧 C 相同，R 不含它们；脚本保留不能保证说明页面可读。最终封版需从实装字节重算所有摘要，并验证旧标签、读回内容及计时。上述推演不计入六轮切换。
