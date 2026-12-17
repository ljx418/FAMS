# R6a B · 浏览器兼容恢复

2026-12-18 总控验收：本包隔离联验通过，不代替 E 的最终候选、实际接管和部署卷演练。单次浏览器执行 `0b5ee0c0`；预检 `1019a4a7`、加固后 `3e5734d8` 为同名单元的不同执行，按 journal 的 `_SYSTEMD_INVOCATION_ID` 前缀分开核验。实跑前后宿主侧转储元数据一致；原失败与转储保留，未读内容。

> 本文为去隐私版本：所有宿主机个人路径、会话目录与一次性单元名均以占位符表示。
> 占位符：`<WORK>` = 重放工作区根；`<UI45>` = 本交付目录；`<HOST45>` = 浏览器隔离脚本（由 `browser-host45.mjs` 生成）。

## 1. 目的与范围

包 B 在**不修改 Chromium 参数、不修改全局 WSL 配置、不触碰任何既有转储**的前提下，
把"浏览器真实运行"从一次性人工观察变成**可判定、可复现、越界即停**的工程流程：

1. 临时盘由**两个独立 tmpfs 配额**组成（安装区 176 MiB + 浏览器 profile 区 96 MiB，合计 272 MiB），
   取代原先单一临时盘。
2. 运行期由**独立监控**按固定间隔采样，只依据三类数据判定首次风险：
   `statfs` 两个分区的空闲、`/proc` 中**真实浏览器进程**的 VmRSS 之和、新出现的 `*.dmp` 文件名。
3. 任一维度越界即以**退出码 70** 结束，保留首因与摘要，**不进入崩溃路径、不重启浏览器、不动转储**。

范围边界：本包只改运行脚本与新增包 B 模块；不改产品代码、不改旧输入与旧哈希、
不重跑已通过的包 A、不改变旧失败记录。

## 2. 入口

### 2.1 新增模块（`C/backend/tests/retire19/frontend/`）

| 文件 | 作用 |
| --- | --- |
| `b-partition.mjs` | 纯函数与常量：配额方案、守卫带、采样判定、退出码；越界演示的**固定路径与硬限额**（`GUARD_DIR`、`GUARD_MAX_WRITE_BYTES`、`GUARD_MAX_FILES`、拒绝码 64/65、未触发码 71） |
| `b-monitor.mjs` | 独立监控：分区视图、真实浏览器进程识别、转储**文件名**枚举、采样/汇总/首因退出、启动前同步守卫 `assertGuard`、分区几何断言 `assertPartition` |
| `b-measure.mjs` | 无浏览器预检与合成压力（分区几何、实际容量、守卫带正反、占位仿真、真实子进程越界退出 70 断言） |
| `b-guard-exit.mjs` | **加固后**的越界演示子进程（独立可调用入口，见 §2.4） |
| `b-partition.test.mjs` / `b-monitor.test.mjs` / `b-measure.test.mjs` / `b-wiring.test.mjs` / `b-guard-exit.test.mjs` | 纯函数、接线与**加固负例**单测 |

### 2.2 接线改动（既有文件）

- `C/backend/tests/retire19/run.mjs`：新增包 B **精确分支**（先于旧分支），断言运行向量
  `[1,'drain','1','1','1',undefined,'1','1','1']`，走 `rebuild()` 正式重编，**不落** healthFix 临时产物。
- `frontend/joint.mjs`：新增 `b-launcher` 模式（`R6_BROWSER=1` + `R6_B_PARTITION=1` + `R6_LAUNCH_URL` + `R6_COMPILED` + `R6_HEALTH_FIXED`）。
- `frontend/session.mjs`：包 B 下启动独立监控，收尾写报告并打印 `{"bMonitor":"summary",...}`。
- `frontend/browser.mjs`：启动浏览器**之前**做一次同步守卫 `assertGuard`。
- `frontend/runtime.mjs`：包 B 下断言两个分区是独立 tmpfs 且容量与方案一致。

### 2.3 交付目录（`<UI45>/`）

仓内提供 `prepare.mjs`、`browser-host45.mjs`、`peak-stop.sh` 及测试代码。原始回执、故障定位和日志保留在本机隔离交付目录，不随源码发布。

### 2.4 越界演示入口的加固（`b-guard-exit.mjs`）

该脚本是**可独立调用**的写入入口，因此**任何写入之前**必须先通过全部只读校验；
任一不合规即**显式拒绝且不产生任何文件效果**（不创建、不写、不删、不改名、不截断）。

| 顺序 | 校验 | 不合规时 |
| --- | --- | --- |
| 1 | 参数必须**字面等于**固定路径 `/work/profile/guard-exit`（本次运行的固定 guard 子目录）；外部路径在**触碰文件系统之前**就拒绝 | 65 |
| 2 | 逐级 `lstat`（`/work`、`/work/profile`、`/work/profile/guard-exit`）不得是符号链接，且必须是目录 | 65 |
| 3 | 规范真实路径必须等于该固定路径；父目录规范路径必须等于 `/work/profile` | 65 |
| 4 | 目录必须**已存在且为空**（缺失即拒绝，不创建） | 65 |
| 5 | 目录必须与 profile 分区**同设备**、与安装区**不同设备** | 65 |
| 6 | 环境：两个分区必须是独立 tmpfs 且容量**精确**等于 176+96 MiB（`assertPartition exact`）；`/dev/shm` 必须与安装区同设备 | 65 |
| 7 | 写入**严格限量**：总量 ≤ profile 配额（96 MiB），文件数 ≤ 96；只写自己独占创建的文件 | — |

退出码：缺参数 `64`；路径或环境不合规 `65`；触发守卫 `70`；未触发 `71`（防假通过）。
不读取、不删除任何转储。固定路径之所以是"本次运行"的目录：每次隔离运行都会新建 `/work/profile` 临时盘。

## 3. 复现

### 3.1 准备

```
node <UI45>/prepare.mjs <WORK>
node <UI45>/browser-host45.mjs <WORK>
```

`prepare.mjs` 是 `engineering-inputs/prepare-A.mjs` 的**最小增补**（只在 `files` 列表追加 9 项包 B 文件，
基础 24 项不变，`files` 数组 33 项唯一；另有 2 个 scope 文件与 2 个工作区摘要文件，以及 `inputs.sha256` 各行）。
**不含** run.mjs 补丁、**不含**运行器摘要硬编码、**没有**"缺件也成功"的 `--check` 分支（缺件即失败）。
先按[事务说明](../README.md)和 [A 包](PACK-A.md)建立全新隔离树，使用仓库自带的 `scope/compare.mjs` 与 `scope/steps.mjs`。在仓库根运行准备命令，替换全部占位符。不得复用旧失败配置或自动触发重跑。

### 3.2 轻量单测（本地串行，不占重项额度）

```
cd <UI45>
node --test --test-concurrency=1 *.test.mjs
```

### 3.3 无浏览器预检（重项）

```
systemd-run --user --unit=<预检单元名> \
  -p CPUQuota=200% -p MemoryMax=4G -p MemorySwapMax=0 -p TasksMax=192 -p RuntimeMaxSec=330 \
  -p WorkingDirectory=<WORK> -p ExecStopPost="/bin/sh <UI45>/peak-stop.sh" \
  flock -n .serial taskset -c 0,1 bash <HOST45> \
  node --import tsx tests/retire19/frontend/b-measure.mjs 1 drain
```

### 3.4 真实浏览器实跑（重项，一次性）

```
systemd-run --user --unit=<实跑单元名> \
  -p CPUQuota=200% -p MemoryMax=4G -p MemorySwapMax=0 -p TasksMax=192 -p RuntimeMaxSec=330 \
  -p WorkingDirectory=<WORK> -p ExecStopPost="/bin/sh <UI45>/peak-stop.sh" \
  flock -n .serial taskset -c 0,1 bash <HOST45> \
  node --import tsx tests/retire19/frontend/joint.mjs b-launcher 1 drain
```

`HOST45` 由 `browser-host45.mjs` 独占创建：安装区 `size=176m` + profile 区 `size=96m`，
导出 `R6_BROWSER=1`、`R6_B_PARTITION=1`；旧隔离脚本原样保留、未改动。

### 3.5 峰值采集方法（必须按此，否则读数无效）

- `ExecStopPost` 读**自身 cgroup** 的 `memory.peak`（单调值），单元退出后 `ControlGroup` 变空、
  `systemctl show -p MemoryPeak` 为 `[not set]`，此时再读会**误读根 cgroup**。
- 另用 100 ms 轮询取下界做交叉校验；1 秒轮询会错过短主体（预检主体约 213 ms）。
- 方法有效性由 200 MiB 轻量探针验证过（读数与写入量相符）。
- 入仓命令中 `ExecStopPost` 一律写成 `/bin/sh <路径>/peak-stop.sh`（显式解释器，不依赖脚本自身权限位）。

## 4. 证据

### 4.1 最终预检（无浏览器，退出码 0）

| 项 | 实测 |
| --- | --- |
| 安装区 | 184,549,376 B（176 MiB），tmpfs，基线占用 4,591,616 B |
| profile 区 | 100,663,296 B（96 MiB），tmpfs，与安装区**设备号不同**（独立挂载） |
| profile 实际容量 | 写入 100,663,296 B 后 `ENOSPC`；短写 0 次；账目 over = **0** |
| 安装区实际容量 | 写入 179,306,496 B 后 `ENOSPC`（发生在 179,957,760 B）；**短写 1 次**并按实际返回值累计；账目 over = **-651,264 B** |
| 守卫带正反（profile 带 8,388,608 B） | 空闲 10,485,760 B → 通过；空闲 7,340,032 B → 首次风险，退出码 70 |
| SQLite 下限占位仿真 | 占位 135,249,920 B 后安装区空闲 44,707,840 B（仅仿真，不等于真实峰值） |
| **加固后真实子进程越界** | 零拒绝事件；`{"guardExit":"filled","written":100663296,"files":96,"shortWrites":0,"firstError":null,"limitBytes":100663296,"limitFiles":96}`；随后 `{"bMonitor":"first-risk","exitCode":70,"reasons":["profile 空闲 0 低于守卫带 8388608"]}`；**退出码 70**，`signal = null` |
| 浏览器进程 | 全程峰值 **0**；转储 `[]` |
| 单元内存峰值 | 319,217,664 B（ExecStopPost 与 100 ms 轮询一致），交换 0 |

上一轮预检（加固前、同一单元、journal 另存）读数为：基线占用 4,575,232 B、install 账目 over = -667,648 B、
单元峰值 317,210,624 B；两份 journal 均保留。

### 4.2 轻量单测

`node --test --test-concurrency=1 *.test.mjs`：**108/108 通过**（加固前 86 项 + 新增 22 项负例）。
新增负例覆盖：缺参数 / 空参数 / 五种外部路径 / 父目录与自身为符号链接 / 非目录 / 目录缺失 /
规范真实路径不符 / 父目录规范路径不符 / 目录非空 / 与安装区同设备 / 与 profile 不同设备 /
分区几何不满足 exact / `/dev/shm` 不同设备 / 拒绝路径零文件效果 / 写入严格限量 /
`open` 失败不删同名预存物 / 短写累计 / 触发返回 70 / 未触发返回 71。

### 4.3 真实浏览器实跑（退出码 0，Result=success；加固前完成，未复跑）

监控摘要（journal 留存，122 次采样）：

| 项 | 实测 |
| --- | --- |
| 浏览器进程首次出现 | 4 个进程，VmRSS 合计 199,987,200 B，exe = `<隔离内>/chrome/chrome-headless-shell` |
| 浏览器进程峰值 | 6 个进程，VmRSS 合计 **712,216,576 B**（pid 301/303/304/320/345/361） |
| 安装区最小空闲 | 59,523,072 B（守卫带 12 MiB 之上） |
| profile 区最小空闲 | 41,639,936 B（守卫带 8 MiB 之上） |
| 临时盘占用峰值 | 183,693,312 B |
| 新转储事件 | `[]` |
| 首次风险 | `null`（守卫全程未触发） |
| 单元内存峰值 | 2,084,073,472 B（1.94 GiB，限额 4 GiB 内），交换 0，CPU 1 分 39 秒 |

功能与账本证据（同一 journal）：

- 正式重编：`inputs 404 / emitted 1700 / retained 341`；pins `rows 8da8a3eb…`，`counts [1963,1921,1921]`。
- 双向两组页面：`C→R` 与 `R→C` 各一组，`buy` 判定 `pending`、`vol` 判定 `summary`；
  每组导航后 `window.__loadedVersion` 仍等于客户端版本，且请求失败列表为空。
- 漂移观察：`buy / vol / closed / after-guide` 四个标签在两个方向上均 `changed: []`。
- 原标签续用：浏览器进程集合自首次出现到峰值保持同一批 pid（301/303/304/320 始终在场），未重启浏览器。
- 停机与恢复：三次离线均返回 `status 500`（代理 `ECONNREFUSED`），`before-SIGTERM` → `listener-closed` →
  `installed` → `candidate-ready` → `rollback` → `restored-ready` 全链路完成。
- 重试：两条 `resumed` 记录均为 `duplicate: "same receipt"`、`changed: 409`（幂等重放，非重复入账）。
- 账本：`before 2144 / installed 2804 / restored 2144`、`changes 1921 / applied 1921 / kept 0`、
  `fences 14399`、`interrupt false`、`kind drain`、`cutMs 33128`、`backMs 48452`；
  另有待写排空账目 `pendingBytes 4,148,929 / drainedBytes 12,593,271 / ackConsumed false / denied 403`。

## 5. 限制与未知（不排除任何未证致因）

1. **旧案例合成线程陷阱的根因仍未证。** 离线定位至浏览器共用致命错误路径；未确定具体触发点，无法排除内存或其他因素。新配置下未复现，不能用它证明唯一原因。
2. **profile 96 MiB 只对本次负载成立。** 实跑最小空闲 39.7 MiB，但这不是普遍充分性证明；
   取值依据仍是"第 38 批未出现陷阱、第 41 批 48 MiB 出现陷阱"，而根因未证。
3. **守卫不保证零崩溃。** 受监控的越界被采到后以 70 退出；浏览器内部断言仍可能在两次采样之间触发。
4. **监控逐样本明细未留存。** 报告文件写在临时盘内，单元退出即随挂载销毁；
   留存的只有 journal 中的聚合摘要行（含首末浏览器 pid / exe / RSS）。因此"浏览器实际 RSS 可核"
   的依据是聚合摘要与峰值，而不是逐样本序列。
5. **"历史"证据为间接证据。** 页内历史导航（`history.pushState` + `popstate`）本身不单独打日志；
   留存的是导航后断言通过才打印的四条 `{client,server,id,view}` 记录与 `changed: []` 漂移记录。
6. **安装区账目**：`over` 不含失败块回收前的实际短写。加固后基线 4,591,616 + 完整块 179,306,496 + 短写 651,264 = 184,549,376 字节。不是额外空闲，也不是 SQLite 真实峰值。
7. **加固的复验范围有限**：只重跑了无浏览器预检一次以验证新的子进程 70 断言；
   **未复跑浏览器实跑**（不得再次启动 Chromium），因此 §4.3 的浏览器证据对应的是**加固前**的代码状态。
   加固只触及越界演示入口与其常量、预检接线与单测，不触及浏览器路径。
8. **入仓命令的 `/bin/sh` 形式未在重项单元中复验**：仅做本地等价性检查（以 `/bin/sh` 显式解释器执行该脚本，退出码 0）。
9. **单次实跑，无重复验证。** 不排除更长运行、其他负载或不同数据分布下的不同表现。
10. `RuntimeMaxSec=330` 为不可改限额；实跑在限额内完成，余量未知。
11. 干净准备需真实仓库布局；`prepare.mjs` 继承了包 A 的 `git cat-file blob` 依赖（未新增依赖）。
12. 宿主侧转储元数据由总控核对；本包只按文件名枚举 `*.dmp`，**不读内容、不删除**。

## 6. 变更清单

- 新增：`frontend/b-partition.mjs`、`b-monitor.mjs`、`b-measure.mjs`、`b-guard-exit.mjs` 及 5 个 `b-*.test.mjs`。
- 修改：`run.mjs`（包 B 精确分支）、`frontend/joint.mjs`、`frontend/session.mjs`、`frontend/browser.mjs`、`frontend/runtime.mjs`。
- 入仓辅助：`<UI45>/prepare.mjs`、`<UI45>/browser-host45.mjs`、`<UI45>/peak-stop.sh`。
- 未改动：全部旧隔离脚本、旧输入、旧哈希、旧失败记录。
