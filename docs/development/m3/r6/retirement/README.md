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

文件撤下以同卷硬链接保留原 inode，本身不是独立备份。父进程摘要与测试回调不是实际维护围栏。以下补上独立前像，但仍需接入真实安装、restore、写者排他、索引最后发布和服务排空，验证 Windows 同类卷性能及中断恢复。禁止生产切换。

## 独立前像与混合计划

[实测结果](mixed-results.json)：三段真实撤下清单各加一条合成替换记录。原 createRecovery / recoveryPayload 只接替换，完整 plan.json 由同一摘要约束，撤下项另存独立字节，验证与原 inode 不同、单链接、长度和哈希。撤下后从备份读取全部内容，正常逆向仍使用原 inode。未验证丢失保留槽时的自动重建或断电恢复。

Orca MiniMax M4 初稿以测试自建读者拒绝故障，未作为验收。改为每段抽第一项直接调用 mixedPayload；内容变化、缺失、额外硬链接、软链接及计划遗漏均拒绝。首轮硬链接清理因同 inode 重命名无效而失败，改为移除测试链接再复位，逐次正例读回通过。

复用上方已暂存的隔离输入（WSL 新增约 20 MiB，128 MiB tmpfs 内串行，结束后由总控移出测试树），在 W 根执行：

```bash
cp "$pkg"/{preimage.fragment,mixed.mjs,tamper.mjs} ~/.local/share/fams-platform/sb-account-candidate-20261130-v1/frontend-publication-v2.mjs "$dst/"
flock .serial bash isolate6.sh node tests/retire19/mixed.mjs
```
