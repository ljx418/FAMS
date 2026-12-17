# R3 隔离候选复现

依赖和私有输入沿用 [R2](../r2/README.md)，包括相同的离线归档、配置和已生成 Prisma 客户端。不是安装器，不向宿主 checkout 套用补丁。单凭公开仓不能还原私有基线。

仓库根执行 `bash docs/development/m3/r3/prepare.sh backend`。仅当退出码为 0，进入打印的新目录。N 为原始对照，R2 为前代，C 为 R3；dist 不是新构建。脚本保留 R2 原始断言，仅在预览对照夹具增加 readSnapshot。输出摘要覆盖 39 个源码和 14 个测试文件。运行以下各组时保持串行，每个专项使用独立临时数据库：

```bash
set -e
run() { flock .serial bash isolate.sh "$@"; }
run node --max-old-space-size=2600 tests/r2-types.mjs
run node --import tsx --test --test-concurrency=1 tests/r2budget.test.ts tests/r2health.test.ts tests/r2operation.test.ts tests/r2review.test.ts tests/r2route.test.ts tests/r2a-lifecycle.test.ts tests/r2operation-race.test.ts
run node --import tsx --test tests/r2server.test.ts
for tree in N C; do
  run env R2_TREE="$tree" node --import tsx --test tests/r2baseline.test.ts
done
for test in C/backend/tests/r3*.test.ts; do
  run node --import tsx --test "tests/${test##*/}"
done
```

性能专项共取三轮，另重复最后的 r3perf 两次。对照 [results.json](results.json) 的计数和分布，不要求复现绝对耗时。旧数据库、服务、发布和外部网络不参与。退出后仅保留个人候选目录，放弃候选无需回滚业务数据。
