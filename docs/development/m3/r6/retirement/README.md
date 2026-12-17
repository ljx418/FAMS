# R6a · 撤下旧文件和中断续撤

2026-12-17，基于 6a22182e 三段[清单](../scope/summary.json)。Orca 工程平台两个 MiniMax Code M4 窗口分别交付移动函数和冲突测试。总控补四份前端说明页、每步路径及双端身份复核、目录同步、子进程中断与直接反向恢复。仅追加至原发布器隔离副本，不改老工具签名所覆盖的源码段，不接生产。

| 方向 | 原件副本数 | 撤下一半直接反向 | 继续撤下 / 继续恢复 | 三次重复的变更数 |
|---|---:|---:|---:|---:|
| N 到 C | 978 | 490 | 489 / 489 | 0 |
| C 到 R | 319 | 160 | 160 / 160 | 0 |
| R 到 C | 979 | 490 | 490 / 490 | 0 |

[回执](results.json)：三段各九个子进程。每段在新增硬链接已同步、尚未解除原链接时退出 73，首次直接反向，第二次继续撤下，第三次在恢复方向中断再续办。逐项读回 SHA、长度、设备、inode、模式、链接数及对侧缺失，最后保留槽为空。额外硬链接、软链接、同字节异 inode、复核期间替换和回退目标被占用均拒绝，保留外来文件。

## 复现

仅限原有私有 W（本轮候选）、U（两套 UI）、G（G1）环境。W 使用原 isolate6.sh 和独立临时挂载，串行运行。20 MiB 隔离样本在 W，128 MiB tmpfs 内运行，工作结束后移出测试树留存；不接生产库。以下从项目根目录执行，目标目录必须全新：

```bash
pkg=$PWD/docs/development/m3/r6/retirement
dst=$W/C/backend/tests/retire19
mkdir "$dst"
mkdir "$dst/scripts"
cp "$G/scripts/mainline-native-publication.mjs" "$dst/scripts/"
git -C "$dst" apply "$pkg/retire.patch"
cp "$pkg"/{exercise,conflict}.mjs "$dst/"
node "$pkg/stage.mjs" "$W" "$U" "$G/scripts/mainline-native-publication.mjs"
cd "$W"
flock .serial bash isolate6.sh node tests/retire19/exercise.mjs
```

## 仍需集成

此处仅测试清单中 after=null 的路径，非整个安装。使用同卷硬链接保留原 inode，不是独立备份，也不保证断电恢复。身份记录摘要由父测试进程持有，测试回调不是实际维护写者；未证明 Windows 卷链接、同步、真实性能和外部并发排他。原 createRecovery、recoveryPayload、restore 仍假设 next 非空。下一步要把撤下记录和独立前像绑定至同一恢复计划，在真实写者围栏内执行，合并替换、新增、索引最后发布、服务排空及恢复联验。不授权生产。
