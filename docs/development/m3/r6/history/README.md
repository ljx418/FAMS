# R6a · 原只读历史详情联验

在 [候选增量](../next/README.md) 的私有 W 已建好 Nbaseline、Cguard 后，从仓根运行：

```bash
pkg=$PWD/docs/development/m3/r6/history
repo=$PWD/frontend/platform-readonly/repository
cd "$W"
git apply --check "$pkg/browser.patch"
git apply "$pkg/browser.patch"
bash ui6/sealedHistory.sh "$repo"
bash ui6/liveHistory.sh
```

第一个入口仅在独立挂载命名空间只读挂入 10 份既有展示件，核对固定插件、运行时及内嵌准入摘要；第二个入口使用原合成坏件，验证退出后未替换原文件。Chromium 在断网空间，经 Unix 套接字连原插件。无账户、生产服务、重新回测或晋级动作。

[回执](evidence.json) 对比原界面和候选界面的固定链接、版本号、场景及其曲线、观察窗口和不可执行标记。首轮指标表不可见，核实为默认折叠，改为先展开再核对 11 行。两条有曲线的默认场景检查画布像素，其余三条检查空态且无图表。仅覆盖这五个已封存版本，不推断其他历史或现场安装。
