# FAMS 全量开发资产包

这里覆盖原有业务、三账户五策略平台、独立研究、外部 Agent 和运行维护。不是只有本次 Agent 迭代。
全量包以四篇整合正文和下列精确规格为一套；整合正文不替代冻结接口和历史证据。

| 正文 | 内容 | 规范来源 |
| --- | --- | --- |
| [FAMS 顶层架构](../FAMS_PLATFORM_TARGET_ARCHITECTURE.md) | 13 个当前实现平面、源码清册、全景/QQQ/FIVD-R 图、目标权限与恢复 | [当前实现正文](architecture/CURRENT_IMPLEMENTATION.md) |
| [全量 PRD](02-PRD.md) | 用户从资产到复盘的完整旅程、28 项需求与存量能力 | [平台总 PRD](../FAMS_INVESTMENT_PLATFORM_PRD.md) |
| [全量开发及验收计划](03-DEVELOPMENT-AND-ACCEPTANCE.md) | 六个里程碑、验收步骤、证据、人验、未决及回退 | [统一总计划](../FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md) |
| [全量开发流程](04-DEVELOPMENT-WORKFLOW.md) | 文档审核、实施、分工、验收、发布、复盘、存储 | [工作流规范](../DEVELOPMENT_AND_ACCEPTANCE_WORKFLOW.md) · [多 Agent 分工](../FAMS_RESEARCH_DEVELOPMENT_ORCHESTRATION.md) |

**阅读顺序：**明确目标读 PRD → 查硬边界与实体读架构 → 排交付与测试读计划 → 实际执行读流程、冻结合同和检查点。

**冲突处理：**最新明确的人类决定和已批准合同优先；当前执行态取[平台检查点](../FAMS_PLATFORM_COORDINATION_CHECKPOINT.md)，
具体操作取[工作流注册表](../workflows/REGISTRY.md)。同一要求只维护一处规范来源；
本包的表格是跨域追踪，历史里程碑、源文件识别、生产状态和研究结果不在本包另起一份台账。
旧文档评审期不是现行统一前置；实际已准范围以用户决定和检查点为准。本包本身不批准代码、运行、数据使用或生产变更。

**当前审查：**按用户要求暂停工作流恢复，先读[恢复前简化审计](RECOVERY_SIMPLIFICATION_AUDIT_20261209.md)。
该审计不是新架构规范或生产放行，不取代上表各规范来源。
本次顶层整改的审阅入口：[可缩放交互总图](architecture/fams-architecture-panorama.html) ·
[Agent 记忆审计与方案](AGENT_OPERATING_MODEL.md) · [目录盘点](DOCS_LAYOUT_20261209.md) ·
[接续 Goal](NEXT-GOAL-AFTER-DOCS-REVIEW.md)。

**查找旧文件：**[历史目录](../history/README.md) · [文档分类目录](CATALOG.md) · [物理整理记录](DOCS_ORGANIZATION.md) · [此前归档回执](../FAMS_DEVELOPMENT_ASSETS.md#归档处置)。

**当前接续：**[五策略研究目标和自主分工](STRATEGY-OUTCOMES-AND-DELEGATION.md)；
具体在役任务以原检查点为准，不依据计划重复启动。

**文档核验：**PRD 追踪覆盖原 28 项编号；分类目录保留迁移条目并链接实际位置。
这是文档完整性核对，不是代码、生产或全量功能验收。
