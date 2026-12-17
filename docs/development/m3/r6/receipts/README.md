# R6a · 支付宝回退入口

范围仅为[同类卷演练](../volume/README.md)的 check13 回退副本；不替换 N，不部署，不新建服务。MiniMax Code M4 编写事务、租约和测试片段，总控按现有 C 四字段合同纠正预检顺序、重复校验、父租约归属和合成测试类型，并在隔离环境执行。

- 回退 MCP 原先先预检、同键只比用户，创建不检查共享预算。现在内外查重均核对用户、请求键、时段和持仓变化标志，创建与预算同事务，仅创建者派发。
- 一键入口只豁免同用户、运行中、未取消、令牌匹配且未过期的 MCP 父记录。受限任务提交前也核预算。该受限路径另需特定隔离授权，未启用或模拟其生产许可。
- normalServer 已在自动恢复前排除排队、运行、取消中、待定和持有令牌的任务。未改启动代码，未决拒绝通过不等于所有异常状态均已实测。
- 首个 MCP 夹具缺默认用户，外键失败；改用 ensureUser。测试真实回执复用、异参拒绝、受限任务占用、有效/错令牌及过期父租约。未借助伪造合格策略测试正向新开仓。

[结果](results.json)：重锚修复后、此次 MCP 增量前，独立合成账三场故障恢复 35.838 / 35.142 / 56.487 秒，均核对只读产物后回收。MCP 增量后 9 组 35 项通过。计时不跨版本沿用；最新完整发布器与服务一体演练仍待验。

## 在一次性复建工作区重现

从上一包已应用 concurrent.patch、已有 check13 副本、原 isolate6.sh 保持不变的 W 开始。仅用于脱机合成环境；仓库之外的临时工作区必须不在任何 Git 工作树内。

```bash
set -euo pipefail
pkg=$PWD/docs/development/m3/r6/receipts
cd "$W"
[[ $PWD == "$HOME"/.local/state/fams/r2-replay.* && $PWD == "$(pwd -P)" ]]
test ! -e anchor13.sh
digest() {
  (cd check13/rollback
   find N/backend/dist -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1)
}
[[ $(digest) == 05676fe24168e3b9b0e54281db836b43291a2e8b85c2c54f8281babf3ab60fa1 ]]
(cd check13/rollback/N/backend/dist
 git apply --check "$pkg/rollback.patch"
 git apply "$pkg/rollback.patch")
[[ $(digest) == 698d1a18056453829f52ea6492dda24c7551f909166a34f2c11e7e92b19c58a1 ]]
git apply --check "$pkg/test.patch"
git apply "$pkg/test.patch"
sed 's|mount_ro "$artifacts/rollback/N/backend/dist"|mount_ro "$base/check13/rollback/N/backend/dist"|' isolate6.sh > anchor13.sh
for n in Mcp Anchor AnchorNegative W Boot Ledger Account Capture H; do
  flock .serial bash anchor13.sh --rollback node --import tsx --test "tests/r6rollback$n.test.ts"
done
```
