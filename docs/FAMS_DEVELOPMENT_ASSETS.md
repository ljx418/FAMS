# FAMS 唯一现行开发资产包

整套系统先读[全量开发资产包](development/README.md)；本文保留原权威文件映射及本批 Archify 评审、归档回执，
不是另一个计划。

本页是历史映射和归档回执，不是第二套阅读入口、计划、审批或状态台账。Agent 优先最初待审是该批历史，
不覆盖后来的批准。现行规范从[全量开发资产包](development/README.md)进入，执行状态只查[平台检查点](FAMS_PLATFORM_COORDINATION_CHECKPOINT.md)。

| 唯一权威职责 | 文档 |
| --- | --- |
| 产品范围与 FIP 追踪 | [总 PRD](FAMS_INVESTMENT_PLATFORM_PRD.md) |
| 开发规则 | [开发与验收流程](DEVELOPMENT_AND_ACCEPTANCE_WORKFLOW.md) |
| S-A…S-F、里程碑、研究与验收场景 | [统一开发与验收总计划首页现行基线](FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md) |
| 目标架构与实体差距 | [架构正文](FAMS_PLATFORM_TARGET_ARCHITECTURE.md) |
| 双工作空间与多 Agent 分工 | [三级协作规范](FAMS_RESEARCH_DEVELOPMENT_ORCHESTRATION.md) |

审阅同一包的派生件：[六章 HTML](FAMS_AGENT_FIRST_GAP.html)、
[六页 Draw.io](FAMS_AGENT_FIRST_GAP.drawio)、[Archify 总览](FAMS_AGENT_FIRST_ARCHITECTURE.html)。
阶段冻结合同、已接受验收、执行记录、在研资产继续从原引用访问，不作为平行现行总 PRD、计划或分工。
旧 N/P/G、旧产品化计划、旧 UX 方案的排期不再执行；如其中仍有冻结规格或由结果引用的内容，
保留原字节原路径，不能凭文件年龄或已归档同名对象随意删。候选/现役配置、源码、业务库、真实样本均不在本批。

## 归档处置

仅归档无当前精确文件名引用、与 Git HEAD 字节一致且已被现行验收顺序取代的旧
`docs/UX_F7_IMPLEMENTATION_SUBSTAGE_PLAN.md`（2758 B，SHA-256
`c1aa54a1de7adc4e6b147897ed70240a19af05a385b551693eed22409c9acd20`）。
核对范围：README、AGENTS、docs、backend/src、frontend/src、scripts 文档和常用源码后缀；
未声称覆盖第三方工作区。先核路径、文件类型、单链接与源指纹，再在 J 盘以单条目 tar.gz 存档；
精确列出成员，完整读回的 SHA 与源相同，随后只移除该本地草案。

- Windows 归档：`J:\workspace\fams\fams-retired-development-docs-agent-first-20261205.tar.gz`，1672 B。
- 压缩包 SHA-256：`38fdd685991b5c29dabd4681f58a611a75b3949aedb625408ab3f81a11be26cb`。
- 恢复：只将包内唯一成员解压到独立审阅目录，核上述源 SHA 后再决定是否重入项目；不覆盖现行文档。

保留举例：V1 MVP 被原型资产引用；原平台开发计划、架构再评估与冻结收据相互引用；
旧多策略方案被历史审查引用。先标历史，不破坏可追溯性。此次只处置文档，未进行数据库或大型证据清理。

## 文档验收顺序

1. 从 HTML 的 01–02 核对：同花顺三策略只管 core，原波动仍能独立工作，合并计额和冲突裁决均保留。
2. 看 03–04：逐条核实际代码与拟增点、Agent 状态恢复、五策略正负／不足均如实表述。
3. 看 05–06：核原阶段未新增，真实 Agent 首发、最小网页确认、完整网页终验分别可操作可判定。
4. 核退役清单仅含上列一项；认可文档不等于批准代码、生产或交易。

本轮静态审计：Draw.io 6 页、50 个节点（含标题/验收说明）、14 条有效边、无重叠节点或越界；
HTML 同一 6 章节、12 条本地引用有效；总 PRD 仍有 28 个不同 FIP 编号。
Archify showcase 检查 9/9、0 错误、0 警告，源 SHA-256
`e38c1bbe059ce6da413c9badf831529b1c971c40ec3ff9dd222d47dfffe5fc4d`，HTML SHA-256
`e75c0248528158d91100e3c38019ab70cc6aa284eecb38c26b0ce4552aa7a6a4`。
因现有 WSL 浏览器止损且无等价隔离，本轮不运行 visual-check；视觉可读性待用户审阅，
不把静态制品检查当浏览器或产品 E2E。未启动现役服务、交易或研究。
