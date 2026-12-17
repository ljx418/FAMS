# R6a 第 44 批 · 包 A 租约修复与三段清单（2026-12-17）

范围：把第 43 批的 `lease-fix.mjs` 租约修复正式接入源码重编与 C/R 安装校验链路，
并使仓库形态可跑完整轻量单测。N 不改，R 仅兼容回退；旧证据不覆盖，断言不降低。

## 1. 变更文件（下表为隔离工程 W 内路径，仓库源文件在本文同目录）

| 文件 | 动作 |
| --- | --- |
| `C/backend/tests/retire19/frontend/compile.mjs` | 源码重编与 C 探针改用 `leaseFix` |
| `C/backend/tests/retire19/frontend/rebuild.mjs` | R 安装改用 `leaseFix`；拆出 `build()`；固定新三段摘要 |
| `C/backend/tests/retire19/frontend/pins-probe.mjs` | 新增：report-only 探针，只打印重算摘要 |
| `C/backend/tests/retire19/frontend/lease-verify.mjs` | 新增：安装正式 C/R 产物并验证租约语义 |
| `C/backend/tests/retire19/frontend/lease-install.test.mjs` | 新增：接入契约轻量回归（4 项） |
| `C/backend/tests/retire19/frontend/prepare.mjs` | `files` 精确纳入 `pins-probe.mjs`、`lease-verify.mjs` |

未改动：`inputs/`、`inputs.sha256`、`legacy.sha256`、`research.sha256`、`rows.json`、`manifest.json`、`plans.json` 及既有证明。

## 2. 三段摘要：旧 → 新

| 段 | 旧（health-fix 探针态） | 新（lease-fix 正式态） |
| --- | --- | --- |
| rows | `2da2c8d0da53f64993adeabd74a3f884829da9c8a8d9d1faff16a62a8b784429` | `8da8a3eb83fa30bbfedace1efc191a5a95134ef26191eb1806c424ce14f559d9` |
| N→C | `75c6b30fce6f4d7717acc85637b85a6a0a29564720b234fb46e896fccbc329e8` | `39702bc6992f25fd7fd7473402380374f9d2d3f1d1f04013a9ea820cdee7310f` |
| C→R | `4ce6780f06e5825e82780b2a9f96a5d65d51d9ec71acc5f70f80e243ab6c960d` | `d68a2bc575e1d8f922242f96c914166b529d3043c757f25aabaa995db705bee6` |
| R→C | `ed279780c57196b1b28331e4a736578640e032be683434b207eb590dbcd63f3f` | `c213b3f653c385ce7e35c1270c5a1b8ab2f9a1295ffbf75121f329303eb6f37d` |
| counts | 1963 / 1921 / 1921 | 1963 / 1921 / 1921（三段数量不变；固定摘要已更新） |

增量范围（`checkDelta` 判定，新旧一致）：
- C（10）：`backend/dist/normalServer.js`、`normalServer.js.map`、`services/review/alipayResearchWorkflowScheduler.{d.ts,d.ts.map,js,js.map}`、`services/review/alipayResearchWorkflowService.{d.ts,d.ts.map,js,js.map}`
- R（3）：`backend/dist/normalServer.js`、`services/review/alipayResearchWorkflowScheduler.js`、`services/review/alipayResearchWorkflowService.js`
- 不变量：N 全程不变；C/R 不得增删（`null` 互转即拒绝）；R 只允许三个 `.js`；三个 `.js` 的 C 与 R 必须同时变化。

## 3. 复现命令

轻量（仓库形态，`frontend/` 目录下）：

```
node --test --test-concurrency=1 *.test.mjs
node --check prepare.mjs
```

正式（隔离包装，`W` 为授权隔离工程根；重资源串行）：

```
systemd-run --user --wait --pipe --collect \
  -p CPUQuota=200% -p MemoryMax=4G -p MemorySwapMax=0 -p TasksMax=192 -p RuntimeMaxSec=330 \
  -p WorkingDirectory="$W" flock -n .serial taskset -c 0,1 bash list42.sh <命令>
```

`命令` 依次为：

```
node --import tsx tests/retire19/frontend/joint.mjs compiled 1 drain
node --import tsx tests/retire19/frontend/pins-probe.mjs
node --import tsx tests/retire19/frontend/lease-verify.mjs C service
node --import tsx tests/retire19/frontend/lease-verify.mjs R service
```

## 4. 运行证据（run-u315 – run-u320）

| 单元 | 内容 | 退出码 | 用时 |
| --- | --- | --- | --- |
| run-u315 | 基线 `joint.mjs compiled 1 drain` | 0 | 2m16.6s |
| run-u316 | `pins-probe.mjs`（report-only 取新摘要） | 0 | 36.0s |
| run-u317 | 接入后 `joint.mjs compiled 1 drain` | 0 | 2m24.2s |
| run-u318 | `lease-verify.mjs C service` | **1（保留）** | 0.7s |
| run-u319 | `lease-verify.mjs C service`（修正后重跑） | 0 | 1m36.7s |
| run-u320 | `lease-verify.mjs R service` | 0 | 1m46.6s |

- run-u318 失败原因：新增文件内重复标识符（`name`、`hash`），为自查缺陷；改名后 `node --check` 通过，run-u319/320 全绿。
- run-u319 / run-u320 结论：`{"formal":true,"idle":true,"busy":true,"missingRejected":true,"count":8}`（C 与 R 各一次）。
- 首版在准备后的隔离目录内通过 55 项；仓库直接运行缺 `compare.mjs`。M4 修正单测加载范围后，总控在仓库复核 56/56，含注入依赖边界。
- 总控核对 `files` 为 23 个脚本及 `inputs.sha256`，共 24 项，无重复且全部存在。新增 `pins-probe.mjs`、`lease-verify.mjs`；`compare.mjs`、`steps.mjs` 仍由 `scope/` 注入，`legacy.sha256`、`research.sha256` 仍取自工作根。

## 5. 限制

- 浏览器链路（`R6_BROWSER=1`、`browser.mjs`、guard 三参用法）未在本包运行。
- `health.mjs` 的 `fixed`/`lease` 探针模式未重跑（作用于固定输入而非正式产物）；`health-build.mjs` 仍用 `healthFix`，属探针工具、未改。
- R 的验证沿用 `health.mjs` R 模式：正式 R 字节装入目标目录并以 N 树启动，验证的是"兼容回退内容 + 健康语义"，不是独立 R 运行时树。
- `pins-probe.mjs` 为 report-only，不固定摘要；固定断言仅在 `rebuild()`。
- `lease-install.test.mjs` 在仓库形态不静态 import `rebuild.mjs`（其 `compare.mjs`/`steps.mjs` 为注入依赖），改以源码契约断言 + 同级依赖可解析性断言覆盖；正式产物语义由 `lease-verify.mjs` 覆盖。
- 租约验收复用已准备的 W。新增准备入口已检查语法与文件清单，未在本批另建全新工程；独立净构建归 D 包。
- `browser-host.mjs`、`list-host.mjs` 非本批文件，沿用既有清单，未纳入 `files`。
- 未联网、未使用 Git、未运行生产或真实数据、未调用其他模型、未使用浏览器。
