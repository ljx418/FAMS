# S-C 正常 MCP 入口：授权、研究档案与取消验证

用户要求验证三项，不部署、不修改产品行为。沿原 S-C/A1/A4，根
`/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1`。
只可新增 `backend/scripts/platform/verify-sc-normal-mcp-boundaries.ts` 作决定性验证，
及控制根回执 `/mnt/c/workspace/financial-asset-manager/docs/audits/platform-productization-2026-11-21/SC_NORMAL_MCP_BOUNDARIES_RETURN.md`。
沿用原 SDK 与既有工具链，不下载、不启动浏览器、不重跑候选正常发现测试、不接触生产凭据、账户、配置、服务或数据库。

1. **正常授权。** 使用真实正常 HTTP 路由和 stdio 启动路径，临时 loopback 及合成账户。
   用测试内一次性授权走真实认证与账户绑定逻辑，不 mock 鉴权方法输出；正向限定账户工具可用，
   反向无/错 bearer、错账户或只读转写拒绝，必要时验证 stdio 不匹配主体时不挂账户工具。
   如只能用合成持久层，可验真实授权调用路径，但必须明确不是现役 token 验收。
   若正常入口无法隔离加载，报告具体依赖与最小缺件，不静默替换授权逻辑。
2. **研究档案注册。** 用官方客户端实际 tools/list / resources/list，检查普通入口是否具名暴露研究档案入口。
   若有，验已准入合成证据和错作用域/未准入拒绝；若无，记录发现结果及真实源码接点。
   不把已有账户历史工具误当研究档案，不注册 QQQ 804。
3. **取消传播。** 在已进入的合成下游读取放可观测信号：客户端取消后，用独立事件证明服务端见
   abort、退出读取、零副作用；HTTP/stdio 分别报告。客户端提前返回或夹具最后手动释放不得计为传播。
   若现版未传 signal，可给出最小反控（含原入口与真实缺失段），仍保存已验读回；不为了绿色改产品。

先查安全资源和 scope，可在无持久化数据路径复用 bounded Node 小跑；有实际库依赖时仅允许受控可回收合成夹具，
拿不准就停止该分支。回执分列三项实际命令、源 pin、正反控、资源和进程/监听清退、未证事项。
拒绝运行/证明不了及实际反例都如实回交，不重复整项目回归。
