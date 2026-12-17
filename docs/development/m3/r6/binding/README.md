# R6a · 双路候选关联修复

在 [next](../next/README.md) 的私有 W 上应用，保留上一次完整输出。仅用于隔离演练；不写 N 或兼容回退包。需要本机原 G1 两策略应用源码（SHA-256 ab9e95bbfd754afb6ac2b64e5d18c6fb96df1ce6ac52ac55508ff8605f140314），不依赖其运行服务。缺源码或工具链不匹配时停止，不从运行进程提取或放宽摘要。

```bash
pkg=$PWD/docs/development/m3/r6/binding
cd "$W"
set -euo pipefail
test ! -e build.before-binding
test ! -e before-binding.sha256
sha256sum -c "$pkg/../next/compiled-pin.sha256"
git apply --check "$pkg/candidate.patch"
git apply "$pkg/candidate.patch"
flock -n .serial mv -T build.ready build.before-binding
mv compiled.sha256 before-binding.sha256
bash build.sh
sha256sum -c "$pkg/compiled-pin.sha256"
node -p 'require(process.argv[1]).results.map(x=>x.suite).join("\n")' "$pkg/tests.json" |
while read -r suite; do
  flock .serial bash isolate6.sh node --import tsx --test "tests/$suite.test.ts"
done
```

- **支付宝**：原 prepare-b-position-read-kernel.cjs 固定 B 代输入，不能直接套用 G1。保留旧只读核的事务和账户限制，构建时由 TypeScript AST 提取同一服务中的正式七参数关联检查与两个调用点，固定前后摘要。原证据无关联时不得解锁。合成正例仅验证关联可满足，资格集合为空；真实 V2 入口缺匹配实例时预览拒绝，当前计划读取不转成可执行建议。
- **同花顺**：原周首完成复盘转为已解决重锚父记录时失去周首资格，实测 VOL_WEEK_OPENING_REQUIRED。现仅限同户确认、逐项决定、唯一双向关联的续办，后续另核成功封存，保留原周首资产，不改变成交归属。未实跑完整行情调度。
- **验证**：9 个差分文件在干净最小前像应用后与隔离工作区逐字节一致；同工作区两次全新编译清单相同，实际仅 3 个 JS 和 5 个声明或映射改变。[23 组 160 项](tests.json)，stageKernel 包含 stageBinding，未重复计数。不是全系统回归、正式证据资格或生产放行。
