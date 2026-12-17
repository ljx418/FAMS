# R6a 候选增量：不改变回退包

只在既有 R6 合成复建目录操作。先按上级 README 准备 W 并运行 build.sh，再从仓根执行：

```bash
bash docs/development/m3/r6/rollback/prepare.sh "$W"
bash docs/development/m3/r6/next/prepare.sh "$W" frontend
```

W 中按 evidence.json 的 name 逐个执行，每次单独命名空间。仅 r6roundCold、r6roundDrain、r6roundHot 在 isolate6.sh 后加 --rollback。例：

```bash
flock .serial bash isolate6.sh node --import tsx --test tests/r6reanchor.test.ts
flock .serial bash isolate6.sh --rollback node --import tsx --test tests/r6roundDrain.test.ts
```

浏览器先按 ../ui6/README.md 准备 Nbaseline 和 Cguard，在 W 执行：

```bash
bash -euo pipefail -c 'capture=$(flock .serial bash isolate6.sh node --import tsx --test tests/r6liveUi.test.ts)
bash ui6/live.sh <<< "$capture"'
bash ui6/liveHistory.sh
```

只使用合成数据。live.sh 消费当次合成 HTTP 捕获，不把响应落入仓库。直接业务 API 的历史会话返回 404；liveHistory.sh 单独接原只读插件验证同源会话和目录 200、错误资料 409、无会话 401、错误来源 403。无正式准入详情正例。旧 /health 仍可能写配置，因此测量其影响后才开始计算业务读取零写。

编译清单两次一致；后续仅调整浏览器捕获输入方式并实跑，未变更编译输入。57 项含断点和拒绝证据，非全量验收。计时基于隔离临时卷，不代表生产卷。r6resumeFiles.mjs 仅在测试中核对前端文件逆序恢复，无生产后端安装权限。不得用本目录直接切换。
