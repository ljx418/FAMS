# R5 隔离复验

适用 8a32aa1a 的 R4 离线构建输入，先核对 [原说明](../r4/README.md)。不提供私有基线、凭据、生产库或真实授权包。不可把补丁直接用于运行目录。WSL 需要 user namespace、mount、chroot、ip、flock、Node 和原锁定依赖。浏览器需指定本地 Playwright 和 Chromium。

从项目根执行，任一步非零停止。临时目录按实际输出取值；不要重复使用已变更工作树。

```bash
set -eu
work=$(bash docs/development/m3/r5/prepare.sh backend)
cp -r docs/development/m3/r5/browser "$work/"
cd "$work"
flock .serial bash isolate.sh node --max-old-space-size=2600 tests/r2-types.mjs
for f in C/backend/tests/r5*.test.ts; do
  flock .serial bash isolate.sh node --import tsx --test "${f#C/backend/}"
done
flock .serial bash isolate.sh --decision node --import tsx scripts/platform/verify-two-strategy-decisions.ts --out /work/results
bash browser/run.sh
```

- inputs.sha256 相对 R4 根，outputs.sha256 相对 C 根。包内补丁只增改源码和隔离测试，不含数据库迁移。
- r5integration 通过真实回环 HTTP 使用前端解码器，验证配对试算、封存、撤回和历史读回。浏览器另用合成响应验证实际组件，不能证明生产接入。
- 旧回归按 R2–R4 原命令，在本次 C 中执行。测试按入口独立挂载，临时库随命名空间退出销毁。检查退出码、失败、跳过与取消；参见 results.json。
- 撤销方式：保持 N 服务不变，停止使用候选。不要向真实库回灌隔离记录。跨版本生产回退演练属于 R6。
