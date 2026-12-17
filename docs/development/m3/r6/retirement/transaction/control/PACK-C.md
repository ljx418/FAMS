# PACK-C · 维护接管与运行集成（第 46 批）

可入仓说明。路径均为仓库相对路径；摘要为交付时的 sha256。

## 1. 范围

- 真实接管一律经 `fams-service-controller.executeCommand → lifecycle.fence / drain / lifecycle.stop / launch`。
- 直接发信号只用于 `refuse` 收尾的紧急自有进程清场，以及 `isolate` 的故障诱因（受控后端进程组可控正常退场，不制造崩溃）。
- `ownsWriter` 三条件在原隔离树内的等价临时合成布局中保留全部真实检查；已结案前置状态只由隔离脚本在新根内创建
  `TEST_ONLY / SYNTHETIC / NOT_AN_APPROVAL` 夹具（源码该处只做 `stat` 存在性检查），宿主与任何真实目录均不创建。
- 不含任何删除或放宽 `ownsWriter` 检查的变体；不改 N / 现役 / 别包已验语义。
- A 正式组合在本进程内由 `F/rebuild` 正式重编（pins 固定断言），十项 C 侧增量只写入本次私有临时根 `/work/C/app`；
  不经 journal 转发、不落任何宿主路径。

## 2. 变更清单

| 文件 | 变更 | sha256 |
| --- | --- | --- |
| `C/backend/tests/retire19/control/c46.mjs` | 控制面：写入前隔离核验、正式产物装载与组合证明、控制器排空、`refuse` / `fixture` / `isolate` 三场景、受限停止确认接入 | `f139230389c261283b09418f4c6f515af0b96d26308e6aa3ebf6f0960e21022c` |
| `C/backend/tests/retire19/control/stopConfirmation.mjs` | 新增：受限停止确认 v2（`fams.c46.stop-confirmation.v2`），供 E/F 复用 | `7dddc31379e6f0a85aa5e778ef2b53bb4127ccb4a8dde0a6d250e5cfc7e714de` |
| `C/backend/tests/retire19/control/stopConfirmation.test.mjs` | 新增：32 项确定性单测（含验收退回的四个误接纳负例） | `469a10e2924f6e44c0392e8a668b5f28c12aadcfbcaeff0db126ea39f1d2dd50` |
| `ui46/control-host4.mjs` | 新增：隔离入口生成器（`--guard-workspace-mounts` / `--dry-run`） | `818b7b798395e40342ed4b5e57badc65c6143792592cbeef6395aed2b1b00a2a` |
| `control46-v5.sh` | 新增：交付入口（守卫两处工作区相关挂载） | `c47577687d6160a211c18b5a606d30438533503480e77a72232fa58a450230dc` |

保留未覆盖：`control46-v3.sh`（`db285559…`）、`control46-v4.sh`（`d6e6d7ee…`）、`control46.sh` v2（`123e41d5…`）、`ui46/control46.v1.sh`（`37781ca8…`）、`ui46/control-host3.mjs`（`7d7e0f6d…`）。

## 3. 复现路径

仓内此目录对应隔离工作根下两处：将三个 `c46.mjs` / `stopConfirmation*.mjs` 文件放在
`C/backend/tests/retire19/control/`，将 `control-host4.mjs` 与 `peak-stop.sh` 放在 `ui46/`。
下列命令在已有钉住的 `list42.sh`、隔离编译输入与依赖的工作根执行，不在生产检出或空目录运行。
`N` 要换成未使用的运行序号，场景参数每次只取一个值。生成的脚本和原始日志仅本地留证。

```bash
# 1) 生成隔离入口（独占创建，绝不覆盖；默认输出与 v4 逐字节一致）
node ui46/control-host4.mjs control46-v5.sh --guard-workspace-mounts
node ui46/control-host4.mjs --dry-run            # 只打印摘要，不写文件

# 2) 受限停止确认单测（仓库形态，无需隔离）
node --test C/backend/tests/retire19/control/stopConfirmation.test.mjs

# 3) 重项（每轮唯一 unit 与日志；--wait 阻塞，输出只进 journal）
U=fams-c46-N
systemd-run --user --unit=$U --wait \
  -p CPUQuota=200% -p MemoryMax=4G -p MemorySwapMax=0 -p TasksMax=192 -p RuntimeMaxSec=330 \
  -p WorkingDirectory=$PWD -p ExecStopPost="/bin/sh ui46/peak-stop.sh" \
  flock -n .serial taskset -c 0,1 bash control46-v5.sh \
  node --import tsx tests/retire19/control/c46.mjs <refuse|fixture|isolate>
(set -C; journalctl --user -u "$U" --no-pager -o cat > "ui46/evidence-$U.log")
```

生成器从仓库相对路径自举（向上查找 `list42.sh`，并固定断言其摘要 `a8fc5932…`），不依赖任何个人临时目录名、
不依赖上一次尝试；输出以 `wx` 独占创建。`--guard-workspace-mounts` 把源脚本中两处指向特定工作区的绝对挂载
（`inputs/old`、`inputs/new`，路径取自源行本身）改为“源存在才挂载”，使入口可在没有该工作区的新目录重建。

## 4. 证据索引

| 场景 | unit | 证据 | 关键结论 |
| --- | --- | --- | --- |
| `fixture` | `fams-c46-20` | `ui46/evidence-c46-20.log` | 真实在途 + 控制器排空 + 接管 + 重复恢复 + 幂等/冲突 + 正常停止；`ownsWriter` 三条件实测为真 |
| `isolate` | `fams-c46-21` | `ui46/evidence-c46-21.log` | 无在途后意外离线 → 原控制器识别失败且无重放 → 同控制链恢复单写者 → 读回同一业务 ID → 重复恢复无副作用 |
| `refuse` | `fams-c46-22` | `ui46/evidence-c46-22.log` | 拒绝矩阵、`controllerStart` 真实缺口、`ownsWriter` 条件2 缺失、紧急清场、控制器与后台均退出 |

历史证据 `ui46/evidence-c46-1..19.log` 全部保留，未覆盖。`ui46/READY-FINAL.md` 为最终验收说明；`ui46/READY.md` 为 v1 确认实现时的记录。

总控按三份原始 journal 核对：接管排空 12,593,271 字节，冲突返回 409，离线恢复读回同 ID；
缺前置标记时 202 只表示受理，终态为 `failed/writer_admission_busy`，待清场的自有进程已回收。
另核四个误接受反例均拒绝，仓内单测 32/32。仅验收隔离控制链，不是生产可切换证明。
部署保留的环境边界支持 DELETE；实际发布须只有一个规范库路径，不得用别名推断 WAL 可用。

## 5. E/F 复用约定（必须遵守）

- 停止确认必须加载同一实现：`import { createStopConfirmation, confirmPendingStop } from '<repo>/C/backend/tests/retire19/control/stopConfirmation.mjs'`。
  不得各自重写、不得内联简化。
- `confirmPendingStop` 只接受“同一已发 SIGTERM 的最终确认失败”：`code=SERVICE_STOP_PENDING`、**无 cause**、`signalStarted !== false`、
  消息为 `Previous SIGTERM is unconfirmed: <side>` 或 `Stop identity could not be verified: <side>`。不得仅凭 code 判定。
- 必须传入 `recordsBefore`（停止前的 `records(side)` 快照）与 `budget = { timeoutMs, startedAt }`（原总时限）；
  确认期间不得再发任何信号、不得延长时限、不得把未知成员 / 身份不可读或冲突 / 失锁 / 漂移降级为“已退出”。
- 拒绝优先：任何不合格条件必须抛出 `STOP_CONFIRMATION_REFUSED`（`reason` + `originalError` + `detail`），
  不得吞掉任意错误当作维护成功。
- 回执必须区分首次确认与受限确认：`{ stopped, pid, verifiedBy: 'lifecycle.stop' | 'restricted-confirmation', mode, lifecycleStopError, confirmation }`。

## 6. 限制

- 未修改原生命周期组件：`fams-lifecycle-coordination.stop()` + `mainline-publication-safety.stopOwnedGroup()` 在进程退出窗口
  （mm 已拆除 / fd 未关闭 / 身份不可读）下会返回 `SERVICE_STOP_PENDING`；本包只在维护入口侧做受限确认。
  若后续要在生命周期侧修复，需先评估对 N/C/R 全部停止路径的影响。
- 被包裹 cause 的失败（未知组成员、身份冲突、停止超时、信号失败）在 v2 下一律拒绝，不再降级观察。
- 合成布局要求同一库以两种拼写打开（测试夹具硬编码 `/work/C/test.db`；后端与 `ownsWriter` 库路径条件要求 `<cwd>/prisma/dev.db`，二者同 inode），
  SQLite 的 WAL/SHM 侧车按路径字符串解析会分裂，因此本轮显式使用源码支持的 `FAMS_SQLITE_JOURNAL_MODE=DELETE`；
  WAL 模式下的跨拼写可见性未覆盖。
- `phase-read-manifest.json` 不落盘（与 `D/manifest.json` 摘要一致），与隔离既有 C dist 一致。
- C 的范围不替代 E 的最终故障三轮。

## 7. 撤回项（不进入交付与复现路径）

- `C/backend/tests/retire19/control/c46-prep.mjs`（journal 分块转发方案，已不批准，未运行）
- `ui46/formal-extract.mjs`（未运行）、`ui46/formal-c/`（空目录）
- `ui46/control-host2.mjs` 与 `control46.sh` v2（含已弃用的 formal-c 挂载）
- `ui46/control-host.mjs`（v1 生成器，已由 v3/v4 取代）
