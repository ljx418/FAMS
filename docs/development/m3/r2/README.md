# M3-R2 · 离线候选增量

仅限独立开发验证，不是安装器。Git 历史缺少运行时基线，不能将补丁直接套在 HEAD、现役安装或生产库上。保留 N（M2 后端 + M1-R 六件增量）原件；不在 Git 发布私有安装归档、账本、运行配置或外部依赖。候选 C 只改源码，dist 沿用 N，并未形成发布构建。

## 重建与验证

在有私有基线包的 WSL 本机，使用 Node 22.22.1、Prisma 5.22、支持 user/mount/network/PID namespace 的 Linux。准备输入为同版 backend 的依赖目录与六项静态策略配置；两个 pi 包须为原相对链接结构。脚本不联网安装，不载入宿主 .env。输入摘要覆盖两份完整归档、配置及指定依赖描述，非全部依赖字节认证。

从仓库根执行 `bash docs/development/m3/r2/prepare.sh backend`。脚本校验摘要、在私有状态目录创建独立 N/C、以 -p2 应用补丁、核 17 个输出；只在退出码 0 时进入打印的新目录。不要在仓库根直接运行下列测试。每条命令创建自己的临时文件系统和回环网络；全部串行。

```bash
bash isolate.sh node --max-old-space-size=2600 tests/r2-types.mjs
bash isolate.sh node --import tsx --test --test-concurrency=1 tests/r2budget.test.ts tests/r2health.test.ts tests/r2operation.test.ts tests/r2review.test.ts tests/r2route.test.ts tests/r2a-lifecycle.test.ts tests/r2operation-race.test.ts
bash isolate.sh node --import tsx --test tests/r2server.test.ts
bash isolate.sh env R2_TREE=N node --import tsx --test tests/r2baseline.test.ts
bash isolate.sh env R2_TREE=C node --import tsx --test tests/r2baseline.test.ts
```

- `tests/r2a-*`：启动顺序、失败退出码、锁文件归属及排空。正常退出 0；初始化、监听、抢锁、断连、身份漂移等异常退出 1。确认排空、断连后才释放，非己方锁不删。
- `r2server`：完整临时 schema、真实 TS 入口、竞争启动、读回、重启、暂停和持久暂停；无行情、外部账户或交易。
- `r2operation*`、`r2review`、`r2budget`、`r2route`：租约边界、跨实例竞争、幂等和取消；不以“取消请求已发送”代替终态。
- `r2health`：能力、缓存、研究失联与行情超时。缺少可信研究心跳时不可宣称研究就绪。历史探测仅检查最近 50 条关联日常复盘中能明确归属渠道且非空的报告，阴性不是全库无历史。
- `metrics.json`：每组是两版同样本对照，毫秒，cold 为首次调用，hot 为随后 30 次。合成 Fastify 注入测量，不是页面导航、真实行情或整机启动指标。

回退：停用私有 C，保留 N 及原安装。未切换生产，不执行数据回滚。未经单独审核，不启动 R3。
