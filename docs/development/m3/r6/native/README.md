# R6a · 原发布器进程中断测试

在隔离 [R6a 增量](../next/README.md) 私有工作区 W，依赖本机已有 G1 工具与恢复库；native.sha256 核对五份已有工具字节，只挂入 chroot 私有临时卷。不可在宿主直接调用合成脚本。

```bash
pkg=$PWD/docs/development/m3/r6/native
cd "$W"
git apply --check "$pkg/interruption.patch"
git apply "$pkg/interruption.patch"
flock .serial bash isolate6.sh node --test tests/r6native.test.mjs
```

[六进程回执](evidence.json)：原 syntheticPublication 按原合成合同处理 30 项后端和 64 项前端，两项后端实际改变（替换一项、新增一项）。撤回第一项后由维护子进程退出 73，独立进程凭原计划和持久记录续撤其余一项，复核全部前像及新增项消失，再次撤回恢复 0 项。第二个独立场景中，更换文件身份与缺失提交证据均保留为 ROLLBACK_PENDING。

本例的静默、审批与停机 hooks 是合成协议，不对应真实授权。尚未将 R6 完整产物、真实服务和部署同类卷连续切换置于同一演练。不能凭此绕过原发布范围、抢锁、恢复数据库或宣布生产切换就绪。
