# R4 · 离线重建

沿用 [R3 先决条件](../r3/README.md)，另需匹配 inputs.sha256 的既有宿主前端、R0 测试、Skill 以及前端依赖。公开仓没有私有基线，不能直接部署。五份补丁仅针对新建的 C，保留 R3 作对照；输出摘要覆盖 45 文件，dist 未更新。

从仓库根运行 `bash docs/development/m3/r4/prepare.sh backend`。仅在成功后进入打印的私有目录，沿用 R3 回归命令，并串行执行：

```bash
set -e
run() { flock .serial bash isolate.sh "$@"; }
run --decision node --import tsx scripts/platform/verify-two-strategy-decisions.ts --out /work/results
run --decision node --import tsx --test tests/m3r0-recovery.test.ts
for f in C/backend/tests/{m3r0-position*,m3r0-volatility,r4*}.test.ts; do
  run node --import tsx --test "tests/${f##*/}"
done
```

每次新建网络与挂载命名空间，库、写入、临时结果随进程退出销毁。不要裸跑。浏览器另用独立网络空间，将本目录 browser 复制到私有目录作为 w4，设置 PLAYWRIGHT_MODULE（已安装模块绝对路径）、ARCHIFY_CHROME（本地 headless shell 路径），进入 w4 执行：

```bash
flock ../.serial unshare -Urn env -i PATH=/usr/bin:/bin HOME="$PWD" TMPDIR="$PWD" PLAYWRIGHT_MODULE="$PLAYWRIGHT_MODULE" ARCHIFY_CHROME="$ARCHIFY_CHROME" node browser.cjs
```

回退：停止候选，不复用进程或临时库，按上一版 prepare 重建。撤登记仅终止新请求，保留已接收调用。禁止将候选直接套到安装目录。
