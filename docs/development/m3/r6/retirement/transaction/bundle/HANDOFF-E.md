# 交接给 E：相对输入、绝对路径变量与复验命令（47g 修正版）

本文件只描述交接面。E 的职责范围（双轨 API 与 5 入口导航的浏览器实测、以及裁决中排除的 2 项性能与
6 项环境项）不在 D 的范围内，本包不含相关结论。

**本版相对 47f 版的修正（已核事实，不是推测）**

1. 47f 版把 `--tools tools`（相对路径）传给只接受绝对路径的入口。四个入口
   （`tools/d47f-preflight.sh`、`tools/d47f-entry.sh`、`tools/d47f-wf-entry.sh`、`tools/d47g-diag-entry.sh`）
   都对 `--tools` / `--bundle` / `--increment` / `--installed` / `--out` 逐个执行绝对路径检查：
   三个入口脚本以 **退出码 5** 拒绝，`d47f-preflight.sh` 以 **退出码 2** 拒绝。因此 47f 版的命令形状必然失败。
2. `tools/d47f-heavy.sh` 与 `tools/d47g-heavy.sh` 以 `-p WorkingDirectory="$workdir"` 启动 systemd-run，
   命令的 cwd 被改成工作根；所以「`bash` 加包内相对脚本路径」这类写法**在围栏内同样无法解析**。
3. 因此本版要求：所有路径参数一律用「进入该目录后 `pwd -P`」得到的绝对路径变量传入，
   并把 **preflight 放在安装之前**（47f 版把它排在最后）。

## 1. 相对输入（仓外，按工作区根的相对约定）

工作区根下有且仅有一个「本批会话目录」，其下按批号存放 `ui47e/`、`ui47f/`、`ui47g/` 等。
**会话目录名是运行时生成的随机串，不得写死、也不得写进任何脚本或文档。**
定位方法：在工作区根执行 `ls -d */ui47g`，取唯一命中项的父目录；
或按内容定位——会话目录内必然同时存在 `ui47e/READY.md`、`ui47f/READY.md`、`ui47g/READY.md`。

| 输入 | 相对约定 | 说明 |
| --- | --- | --- |
| 封版 23 卷 | `<工作区根>/d47/bundle` | 只读；含 manifest/bundle.json 与 payload/*.tar.xz |
| 增补包 | `<工作区根>/d47/release-tools/increment` | 只读；manifest.json、files.txt、payload/ |
| 47e 冻结与导出 | `<会话目录>/ui47e/FROZEN.md`、`<会话目录>/ui47e/export` | 只读 |
| 47f 冻结与导出 | `<会话目录>/ui47f/READY.md`、`<会话目录>/ui47f/export` | 只读；47g 不覆盖 |
| 已验收冻结态 | `<工作区根>/d47/acceptance/frozen/D` | 只读 |
| 已安装态（47e） | `<工作区根>/d47/final` | 只读；47g 最小诊断的 `--installed` |
| 本包工具 | 本包内 `tools/` | 可直接使用 |

## 2. 绝对路径变量（进入目录后 `pwd -P`，一次设定、全程复用）

```bash
# 1) 进入交付包根（含 PACK-D.md 与 tools/），取包根与工具目录
cd <本包目录>            && PKG=$(pwd -P)
cd "$PKG/tools"           && TOOLS=$(pwd -P)

# 2) 工作根与回执根（都必须是已存在的普通目录，不是符号链接）
cd <工作根>              && WORK=$(pwd -P)
cd <回执根>              && LOGROOT=$(pwd -P)

# 3) 载荷（只读输入）
cd <封版 23 卷目录>       && BUNDLE=$(pwd -P)
cd <增补包目录>           && INC=$(pwd -P)
cd <已安装态根>           && INSTALLED=$(pwd -P)

# 4) 自检：任何一项不是绝对路径都不得继续
for v in "$PKG" "$TOOLS" "$WORK" "$LOGROOT" "$BUNDLE" "$INC" "$INSTALLED"; do
  case $v in /*) : ;; *) echo "REFUSE: 非绝对路径：$v"; exit 2 ;; esac
  case $v in *..*) echo "REFUSE: 含 .. 段：$v"; exit 2 ;; esac
done
```

## 3. 复验命令（preflight 必须在安装之前）

围栏需要两个环境变量：`D47F_WORKDIR`（工作根，须为普通目录）与 `D47F_LOGDIR`（日志目录）。
47g 的围栏脚本 `tools/d47g-heavy.sh` 用 `D47G_WORKDIR` / `D47G_LOGDIR`，其余逐条相同。

```bash
# (0) 前置检查：只读 + 一个易失 tmpfs 探针。--out 必须是【尚不存在】的文件（写入用 wx）
D47F_WORKDIR="$WORK" D47F_LOGDIR="$LOGROOT" bash "$TOOLS/d47f-heavy.sh" preflight \
  bash "$TOOLS/d47f-preflight.sh" --tools "$TOOLS" --bundle "$BUNDLE" --increment "$INC" \
  --out "$LOGROOT/preflight.json"

# (1) 正式空根安装验收（唯一有效验收）。--out 必须是【已存在的空目录】，每次重跑另建新目录
mkdir "$LOGROOT/empty-root-rN"
D47F_WORKDIR="$WORK" D47F_LOGDIR="$LOGROOT" bash "$TOOLS/d47f-heavy.sh" empty-root-rN \
  bash "$TOOLS/d47f-entry.sh" --tools "$TOOLS" --bundle "$BUNDLE" --increment "$INC" \
  --out "$LOGROOT/empty-root-rN"

# (2) 两工作流安装后复验（同一围栏、独立新根、专门一轮）
mkdir "$LOGROOT/wf-rN"
D47F_WORKDIR="$WORK" D47F_LOGDIR="$LOGROOT" bash "$TOOLS/d47f-heavy.sh" wf-rN \
  bash "$TOOLS/d47f-wf-entry.sh" --tools "$TOOLS" --bundle "$BUNDLE" --increment "$INC" \
  --out "$LOGROOT/wf-rN"

# (3) 47g 新增：同版隔离最小诊断（复用已安装态 + 增补覆盖层，只查原因与关键项）
mkdir "$LOGROOT/diag-rN"
D47G_WORKDIR="$WORK" D47G_LOGDIR="$LOGROOT" bash "$TOOLS/d47g-heavy.sh" diag-rN \
  bash "$TOOLS/d47g-diag-entry.sh" --tools "$TOOLS" --installed "$INSTALLED" --increment "$INC" \
  --out "$LOGROOT/diag-rN"
```

## 4. `--out` 与 `.serial` 的硬约定

- **preflight 的 `--out` 是文件且必须尚不存在**（`wx` 写入）；三个入口的 `--out` 是**已存在的空目录**，
  非空即以 **退出码 9** 拒绝（拒绝覆盖旧回执）。两者不可互换。
- **`.serial` 全局共用**：围栏以 `flock -n .serial` 串行化，锁文件位于 `$WORK/.serial`。
  因此**全部重项必须使用同一个 `$WORK`**；换一个工作根就等于换一把锁，互斥失效。
  同一时刻只允许一个重项 unit 在跑（preflight 会核 `fams-d47f-*` 在跑数量必须恰为 1）。
- 围栏判定口径（必须沿用）：真实退出码以 systemd-run 自身 rc 为准；结果与终止方式从 `--pipe` 的
  `Finished with result:` / `Main processes terminated with:` 解析；**不得**用 `--collect` 之后的
  `systemctl show`。rc=0 时必须核到峰值与 `Memory swap peak: 0B`；OOM / 超时 / 被杀 / ENOSPC / swap 一律非零。

## 5. 包内可直接使用的工具

- `tools/d47f-heavy.sh`、`tools/d47g-heavy.sh`：资源围栏（systemd-run --user 唯一 unit、`flock -n .serial`、
  taskset -c 0,1、MemoryMax=4G、MemorySwapMax=0、TasksMax=192、RuntimeMaxSec=330）。两者逐条同等，仅单元前缀不同。
- `tools/d47f-preflight.sh`、`tools/d47f-entry.sh` + `tools/d47f-isolate.sh`：前置检查、正式空根验收入口与隔离内层。
- `tools/d47f-wf-entry.sh` + `tools/d47f-wf-isolate.sh` + `tools/d47f-wf-seed.mjs` + `tools/d47f-wf-verify.mjs`：
  两工作流安装后复验入口、隔离内层、合成种子与复验用例（**21 项同花顺 + 15 项支付宝检查，本轮未改动**）。
- `tools/d47g-diag-entry.sh` + `tools/d47g-diag-isolate.sh` + `tools/d47g-diag-verify.mjs` +
  `tools/d47g-diag-result.mjs` + `tools/d47g-diag-summary.mjs` + `tools/d47g-overlay-verify.mjs`：
  47g 新增的同版隔离最小诊断（见 EXPLAIN-BLOCKED-COMPLETED.md）。
- `tools/d47f-install-empty-root.sh`、`tools/d47f-assemble.mjs`、`tools/d47f-verify-trees.mjs`、
  `tools/d47f-owneraudit.mjs`、`tools/d47f-linkaudit.mjs`、`tools/d47f-negatives.mjs`、`tools/d47f-negatives-post.mjs`、
  `tools/d47f-tar-sample.sh`、`tools/d47f-loopback-probe.sh`、`tools/d47f-archive-meta.mjs`、
  `tools/d47f-exit-check.mjs`、`tools/d47f-contract.mjs`、`tools/d47f-increment-build.mjs`、
  `tools/d47f-increment-apply.mjs` 等。

## 6. 已由 D 完成、E 不必重跑

- 正式空根安装验收（r5）与两工作流安装后复验（wf-r1）：结论与回执见本包 PACK-D.md §4 与 `receipts/`。
- 47e 已验收项：106 单元全量回归、官方 A→D、冲突/后代、三并发等；106 单元原始结果与复算器见 `regression/`。

## 7. 一致清单（本文件表述 ↔ 工具实际行为）

| 本文件表述 | 工具实际行为 | 核对位置 |
| --- | --- | --- |
| 路径参数必须是绝对路径 | 三个入口 `die 5`；preflight `die 2` | d47f-entry.sh / d47f-wf-entry.sh / d47g-diag-entry.sh / d47f-preflight.sh 的参数循环 |
| 路径不得含 `..` 段 | 同上，同一循环内 `case "$v" in *..*)` | 同上 |
| preflight 的 `--out` 必须尚不存在 | `[[ ! -e $OUT && ! -L $OUT ]] || die 9`，写入用 `flag:"wx"` | d47f-preflight.sh |
| 入口的 `--out` 必须是已存在的空目录 | `[[ -d $OUT && ! -L $OUT ]]`，非空 `die 9` | 三个入口脚本 |
| preflight 必须在安装之前 | preflight 只读且核内存/磁盘/tmpfs/外部命令/唯一 unit/包身份；安装会写根 | d47f-preflight.sh 与 d47f-install-empty-root.sh |
| 围栏改 cwd，故相对脚本路径无效 | `systemd-run ... -p WorkingDirectory="$workdir"` | d47f-heavy.sh / d47g-heavy.sh |
| `.serial` 全局共用 | `flock -n .serial`，锁文件落在 `$WORK` | d47f-heavy.sh / d47g-heavy.sh |
| 判定以 systemd-run rc 与 `--pipe` 为准 | 同左；`.status` 仅留档 | d47f-heavy.sh 注释与判定段 |
| 21 + 15 项检查未改动 | `tools/d47f-wf-verify.mjs` 字节未变；包内 `receipts/wf-r1/*.json` 仍为 21 / 15 项 | PACK-D.md §2、selfcheck.json |

## 8. 纪律与边界

- 不得改产品、服务、账号、数据、资格、交易纪律与测试时限；不得伪造资格或供应商。
- 不得重封 23 卷、不得在磁盘复制依赖/载荷整树、不得做全包解压、不得递归清空或覆盖旧回执。
- 失败不可冒充通过；不得以「重跑挑绿」替代如实记录。
- 本包不含导出器与收口自检器（私有侧）；E 如需再生本包，按 PACK-D.md §7 的私有侧命令执行。

## 9. 源与摘要

- 47f 版原文保留在 `<会话目录>/ui47f/docs/HANDOFF-E.md` 与 `<会话目录>/ui47f/export/HANDOFF-E.md`，**未被覆盖**；
  本文件是 47g 的修正替代件，仅存在于 47g 包内。
- 47f 版 `HANDOFF-E.md` 的 sha256 与字节数记录在 47g 包的 `evidence/handoff-e-47f.json`；
  47g 版自身的 sha256 见本包 `DIGESTS.md` 与 `SHA256SUMS.txt`。
