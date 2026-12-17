# R6a · 2026-12-17 隔离性能和业务路径

在本目录执行 `node --test proof.test.mjs` 和 `node check-perf.mjs < api.json`。退出 0 通过、1 未达标、2 记录不完整或矛盾。输入脚本在隔离根运行 sha256sum -c 对照 inputs.sha256。不是对现役的探测。

- HTTP：fams-r6-perf31api-1797511361.service / 24e5d0e100ae4195bbd62ef3fd08df59，退出 0，36794.885313 ms。断网 WSL、合成 SQLite、安装产物 N 后 C，执行 `flock -n .serial bash isolate6.sh node --import tsx --test tests/r6perf.test.ts`。每入口就绪后首次、预热 10、热样本 60。首调不含启动（N 16193.4285、C 16631.3165 ms）。无 API 绝对预算，不外推到 Windows、生产或回退版 R。
- api.json：按升序第 57 个样本复算 P95，候选/原版上限 1.2；仅在舍入边界 0.00011 内参考原始裁定。五项均通过，历史列表余量仅 0.0202 ms，不能推断长期稳定。M4 初稿分子分母反向，集成已纠正并加入超限反例。
- navigation.json：复用 ui6 的 Nbaseline 与 Cguard 已封存 paired.json，原环境 `bash ui6/run.sh compare-guard Nbaseline` 无阻塞。本次未重启浏览器。复盘、历史、指南各 30 热样本，P95 分别 81→82、49→48、49→49 ms，首次均在 3 秒内。合成 HTTP，不等于全栈实盘。
- journeys.json：按 Position、PositionObserved、Research、Vol 顺序分别运行 `bash isolate6.sh node --import tsx --test tests/r6journeyNAME.test.ts`，保留 TAP 摘要。支付宝拒绝建议为预期；研究心跳失效不复活过期计划；同花顺重锚、续办与下一次复盘均为合成数据。外部行情 DNS 在隔离中不可用，未验证在线行情。没有提交交易。
