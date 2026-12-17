# R6a 隔离交付，不可发布

从 R5 5221309d 加载离线基线及依赖。须具备前序包、M2 冻结归档、固定前后端依赖、Linux 用户命名空间、Node 22、原工作台的静态适配器及 Playwright 浏览器。不是纯 Git 全新机器的自包含安装。按顺序在仓库根执行，禁止在现役目录执行构建或运行测试。

```bash
W=$(bash docs/development/m3/r6/prepare.sh backend) || exit 1
cd "$W" || exit 1
bash build.sh
sha256sum compiled.sha256
flock .serial bash isolate6.sh node --import tsx --test tests/r6researchBuild.test.ts
flock .serial bash isolate6.sh node --import tsx --test tests/r6perf.test.ts
flock .serial bash isolate6.sh --decision node --import tsx --test tests/m3r0-recovery.test.ts
flock .serial bash isolate6.sh --decision node --import tsx scripts/platform/verify-two-strategy-decisions.ts --out /tmp/decision
```

每条非零即检查，不使用旧目录重建。前端按 [ui6](ui6/README.md) 的 Cguard 顺序，样本由合成测试生成。实际后端为 build.ready，**不是 C/backend/dist**。保留 legacy.sha256 和 research.sha256 中的冻结依赖，不声明研究模块均已重编。旧版读取只限隔离样本，禁止复制数据库、执行部署或触发交易。

拒绝复现入口（非默认执行）：`flock .serial bash isolate6.sh node --import tsx --test tests/r6switch.test.ts`。耗时数分钟，N 误接纳时应非零；不得修改预期以求通过。首次完整采样见 [evidence.json](evidence.json)，时间属于当时构建，非交付版放行证据。
