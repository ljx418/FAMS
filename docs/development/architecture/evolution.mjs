// Candidate overlay only. Keys are Archify component IDs, not deployment claims.
export const modules = {
  client: ['position volatility eng-lead ops-recovery-codex','截图 / 请求','宿主识图与录入','渠道请求适配','复盘与限制展示','人工判断'],
  command: ['eng-lead ops-lead ops-recovery-codex','渠道与意图','能力目录与主体解析','唯一账户匹配','差异确认与权限分流','请求上下文'],
  runtime: ['eng-lead ops-lead ops-recovery-codex','命令键与摘要','分域就绪与写者检查','任务认领与取消','未知效果对账','操作 ID / 状态'],
  release: ['ops-lead eng-lead ops-recovery-codex','候选包与前像','同源及兼容核对','单写者计时切换','旧版续办与回退','安装记录'],
  ledger: ['position volatility eng-lead','来源行与成交','去重与价量核验','分仓与批次配对','预约与净到账','账户快照'],
  workflow: ['position volatility ops-lead ops-recovery-codex','快照与策略版本','流程注册与对账','仓位过渡 / 波动复盘','建议或封存只读投影','复盘 ID / 失效条件'],
  decision: ['pp vol-study position volatility eng-lead','策略与持仓','策略注册与版本选择','风险与核心仓保护','候选排序与互斥','限制链 / 建议'],
  promotion: ['research-lead eng-lead ops-lead','独立研究证据','样本外裁决','版本发布资格','账户适用性复核','可用版本引用'],
  data: ['eng-lead ops-recovery-codex','事务上下文','事务仓储 / 历史读器','版本冲突检查','事实和回执同提交','新版本 / 原回执'],
  market: ['eng-lead etf leader qqq position volatility','价格与报告','交易日历对齐','复权 / 单位净值','时效和穿透质量','可见时点快照'],
  models: ['research-lead etf dividend leader qqq','点时输入','估值与股指特征','FiveD-R / RRG','贡献与缺失标注','解释或数值证据'],
  lab: ['research-lead pp vol-study etf dividend leader qqq','获准样本','样本与版本登记','隔离历史回放','评估与版本化结果封存','研究裁决包']
}

// Stage, title, affected modules, architectural delta, exit criteria.
export const steps = [
  ['M1','恢复','runtime command ledger workflow','事故限制转为按对象处置，恢复双路读取。','旧对象不重放；双路新 ID 独立读回；普通启动可用。'],
  ['M2','稳定基线','runtime release data','固定安装版本和差异，保留恢复点。','代码摘要可核，隔离回退成立；备份可定位，服务健康。'],
  ['R0','业务基线','client command runtime release ledger workflow decision data market','保存当前行为与已知反例，不改变生产路径。','两份真实回执、80 项明细匹配；正负例及回退可复验，反例单列。'],
  ['R1','架构评审',Object.keys(modules).join(' '),'现有 23 个实体映射至 12 个候选模块；只发布设计。','接口、责任、迁移及回退可追溯；用户审核 D1–D5 并明确 R2 范围。'],
  ['R2','任务隔离','runtime command release','分离启动和任务状态机，异常只冻结受影响对象。','研究失联不阻双路；单实例；外锁不抢；中断按原键查证；并发取消和无关任务通过。'],
  ['R3','账户与数据','command ledger data market','统一单户事实，查询与派生写分开，收敛两个价量校验点。','两条错误价量反例均被拒；合法舍入、重复导入、资金守恒及并发预留通过。'],
  ['R4','双工作流','client command workflow ledger market decision','登记只读流程，多端共用复盘用例，区分分析、建议、确认和事实更新。','原决策套件失败逐项消解；跨端同输入一致；到期拒绝、父腿互斥、非零与冻结均验证。'],
  ['R5','策略内核','decision promotion models market lab','登记候选与回测读器，拆开策略计算、模型证据和账户晋级。','退役后旧结果可查；同版同刻回放一致；模型未参与可见，研究不能改生产政策。'],
  ['R6','生产切换','release runtime workflow command data','按包替换，保留旧读取合同。','三轮隔离计时回退、差分和旧版续办通过；双路真实运行与同 ID 读回，服务健康且无重复写。'],
  ['M4','策略研究','lab models promotion decision market','独立研究库向生产交版本化证据，不直接激活。','本期研究与产品名单分列；五支逐一给出可复核裁决、模型贡献与回退依据；缺证待查不算完成。'],
  ['M5','平台交付','client workflow command ledger decision lab market models promotion release','接入资产工作台、回测、策略治理与人工计划。','M3、M4 前置结论齐备；28 项需求、10 场景及目标环境人工验收通过。']
]
