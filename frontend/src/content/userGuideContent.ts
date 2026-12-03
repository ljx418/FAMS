/**
 * The content of the FAMS user guide.
 *
 * The guide content is reused from the original guide, not rewritten. The interactive
 * version with the learning progress stays available at the original static URL
 * `/fams-user-guide.html`; this module carries the same journeys so the guide can be read
 * inside the normal application, in the application's own chrome and with the same
 * navigation the rest of the pages use.
 *
 * Contract: FAMS mainline integration contract v1.1 section 4.1 (使用说明).
 */

export type UserGuideTier = 'essential' | 'daily' | 'advanced'

export type UserGuideJourney = {
  id: string
  number: string
  tier: UserGuideTier
  /** The routes the journey covers. */
  route: string
  /** The route the journey opens. */
  openUrl: string
  title: string
  purpose: string
  risk: string
  baseline: string
  baselineNote: string
  steps: string[]
  expected: string[]
  problems: string
  screenshot: string
}

export const USER_GUIDE_HEADLINE = '不用一次学完。先掌握每天真正会用到的 6 条路径。'

export const USER_GUIDE_LEAD = '系统仍按“资产与组合、策略研究、执行治理”保留完整能力；你明天只按这条顺序学习：总览 → ChatBox 持仓复盘 → 截图导入 → 仓位核对 → 分析摘要 → 风险与交易边界。'

/** The three boundaries that never change. */
export const USER_GUIDE_SAFETY = [
  '系统只提供研究、观察和人工计划草案。',
  'ADD、REDUCE、ORDER_CREATE、AUTO_TRADE 仍被阻断，不会自动下单。',
  '截图确认前不改写台账；截图里缺少某项持仓，不会自动减仓或平仓。',
]

export const USER_GUIDE_TIER_LABEL: Record<UserGuideTier, string> = {
  essential: '明天必学',
  daily: '每天用得到',
  advanced: '需要时再看',
}

export const USER_GUIDE_RISK_LABEL: Record<string, string> = {
  readonly: '只读查看',
  'background-task': '会创建后台任务',
  'local-write': '会写入本地数据',
  'account-scope': '涉及账户范围',
}

export const USER_GUIDE_JOURNEYS: UserGuideJourney[] = [
  {
    id: "start_dashboard",
    number: "01",
    tier: "essential",
    route: "/dashboard",
    openUrl: "/dashboard",
    title: "先看总览，确认系统和持仓数据已经出现",
    purpose: "你先建立全局认识，不需要理解所有指标。",
    risk: "readonly",
    baseline: "verified",
    baselineNote: "总览路由、核心统计、主要持仓、工作台按钮和 ChatBox 入口均已只读核对。",
    steps: ["点击“打开页面”，进入总览。", "确认页面能看到总市值、总成本、浮动盈亏、现金仓位、持仓数量和告警状态。", "向下查看资产配置和主要持仓；先不要根据红绿数字做交易决定。"],
    expected: ["页面标题为“总览”，没有整页空白或持续加载。", "主要持仓与资产/仓位页面使用同一套持仓口径。", "页面明确建议从 ChatBox 和工作台开始。"],
    problems: "如果总市值为 0、主要持仓为空或一直加载，先记录截图，不要继续依赖后续分析。",
    screenshot: "截取顶部统计和主要持仓区域，不要包含账户密码或 Token。",
  },
  {
    id: "chatbox_daily_review",
    number: "02",
    tier: "essential",
    route: "/dashboard",
    openUrl: "/dashboard",
    title: "用 ChatBox 生成当前持仓复盘",
    purpose: "这是开盘后、收盘前最常用的入口。",
    risk: "background-task",
    baseline: "manual",
    baselineNote: "ChatBox、历史复盘和 6 个快捷问题入口已核对；生成复盘会调用模型和数据服务，需要你亲自确认结果。",
    steps: ["点击页面右下角 ChatBox，并切换到大窗口。", "选择“生成当前持仓复盘”，或输入“现在生成一次当前持仓复盘”。", "先读最上方简明摘要，再依次看风险、关注标的、MA5/MA10/MA30、人工计划网格和数据可信度。", "需要追溯时点击“查看历史复盘”。"],
    expected: ["快捷入口完整显示：生成当前持仓复盘、对比组合策略、看红利低波候选、解释为什么不能交易、查看任务和审计、解释单票观察区间。", "优先出现简短结论，不要求你从原始 JSON 中自己总结。", "行情、均线、消息/基本面变化和网格调整原因可以区分。", "技术细节默认折叠；缺数据时明确降级或阻断。"],
    problems: "如果只出现大段技术结果、没有摘要，或价格时间/来源不清楚，请标记问题并截图。",
    screenshot: "截取摘要、至少一个标的走势图和一组网格；画面应包含“正式交易未解锁”。",
  },
  {
    id: "screenshot_ledger",
    number: "03",
    tier: "essential",
    route: "/dashboard",
    openUrl: "/dashboard",
    title: "上传持仓、成交或委托截图并人工确认",
    purpose: "让系统从截图获取信息，但写入前始终由你核对。",
    risk: "local-write",
    baseline: "manual",
    baselineNote: "文件类型、10MB 限制、私有保存、单次视觉授权、预览纠错和确认入口已核对；没有替你写入真实台账。",
    steps: ["展开 ChatBox 的“导入截图（持仓 / 成交 / 委托）”。", "选择 PNG、JPEG 或 WebP 图片；不需要识别时选择“仅私有保存”。", "需要识别时，勾选仅本次视觉模型授权，再检查逐行预览。", "修改错误字段，只确认确实可用的行；确认前不要关闭预览。"],
    expected: ["未授权时截图不会发送给视觉模型。", "识别结果先预览，确认前不写入台账。", "截图没有显示的现有持仓只提示差异，不会自动平仓。"],
    problems: "识别字段错误但无法修改、未确认就写入、或缺失持仓被自动关闭，都属于严重问题。",
    screenshot: "附原截图的脱敏版本和识别预览；遮住姓名、账号、手机号和券商流水号。",
  },
  {
    id: "daily_reviews",
    number: "04",
    tier: "daily",
    route: "/daily-reviews · /daily-reviews/:reviewId",
    openUrl: "/daily-reviews",
    title: "在每日复盘页面回看历史和单次详情",
    purpose: "把 ChatBox 生成的复盘按时间留存，并查看一轮复盘的完整证据。",
    risk: "background-task",
    baseline: "verified",
    baselineNote: "历史复盘列表、详情路由、场次/状态筛选、资产趋势、工作流和启动新复盘入口已从当前页面实现核对；未替你启动新任务。",
    steps: ["打开“每日复盘”，先阅读当前最新一轮的状态、生成时间和组合摘要。", "点击“历史复盘”，按开盘后、收盘前、手动场次和完成状态筛选。", "选择一条历史记录后，确认地址变为 /daily-reviews/复盘ID，并查看资产趋势、MA5/MA10/MA30、网格、风险和工作流。", "只有确实需要新结果时才选择场次并启动复盘；这会创建后台任务。"],
    expected: ["历史列表与单次详情使用同一个复盘 ID，可回到当时的持仓、行情和策略快照。", "完整、部分、阻断、空状态和已锁定节点可以区分。", "缺失数据和失败节点明确说明，不用当前数据偷偷覆盖历史结果。", "复盘结果仍是研究与人工计划，不创建正式订单。"],
    problems: "历史记录点开后内容错位、刷新后复盘 ID 丢失、均线没有样本/质量说明或历史结果被当前数据覆盖时标记问题。",
    screenshot: "截取历史复盘列表、详情页地址和至少一个资产的 MA/数据质量区域。",
  },
  {
    id: "assets_ledger",
    number: "05",
    tier: "daily",
    route: "/assets",
    openUrl: "/assets",
    title: "维护资产列表和价格",
    purpose: "资产管理是导入、编辑、导出和快捷记账的统一入口。",
    risk: "local-write",
    baseline: "verified",
    baselineNote: "资产列表、交易记录、导入三个页签及模板、导入、导出、刷新、编辑、标签、记账入口已只读核对。",
    steps: ["先查看资产列表中的代码、现价、价格时间、来源、成本、市值和盈亏。", "需要导入时先下载模板，再选择 Excel，检查预览后才确认。", "需要更新时点击刷新价格，并留意失败明细和 Provider 健康度。", "编辑、标签、快捷记账会保存业务数据；删除和清空数据库只认识位置，不要练习执行。"],
    expected: ["导入前有预览，导出可以生成文件。", "价格同时显示时间和来源，失败不会伪造价格。", "删除有确认；清空数据库要求输入 Delete。"],
    problems: "价格没有时间/来源、Excel 未预览就写入、或危险操作没有明确确认都需要记录。",
    screenshot: "截取资产列表的价格时间和来源；如测试导入，再附预览窗口。",
  },
  {
    id: "positions",
    number: "06",
    tier: "essential",
    route: "/positions",
    openUrl: "/positions",
    title: "用仓位管理核对仓位、目标比例和资产详情",
    purpose: "确认系统理解的持仓与真实账户一致。",
    risk: "local-write",
    baseline: "verified",
    baselineNote: "支付宝当前/目标配置饼图、图内明细、其他账户仓位卡、手工新增、Excel 导入、刷新价格和详情入口已核对。",
    steps: ["先区分页面顶部的全部账户总仓位与支付宝账户总额。", "查看支付宝饼图：实色内环是当前比例，虚线外环是批准目标。", "悬停、键盘获焦或手机点击现金、黄金、债券、权益，核对图内浮层的代码、名称、金额和类内占比。", "其他账户仍通过下方仓位卡查看明细；新增持仓或 Excel 导入会写入台账。"],
    expected: ["支付宝四类资产的当前比例与批准目标可以直接对照。", "选中任一类别后只显示该类别内部标的，不混入其他账户。", "股票/ETF 手工买入会提示 100 股整数倍规则。", "无法自动识别资产类型或价格时要求人工补充，不会静默猜测。"],
    problems: "总价值与总览不一致、数量异常、资产类型被错误识别或刷新失败无明细时标记问题。",
    screenshot: "截取支付宝当前/目标饼图，以及至少一个类别的图内持仓浮层。",
  },
  {
    id: "transactions",
    number: "07",
    tier: "daily",
    route: "/transactions",
    openUrl: "/transactions",
    title: "查看和补记真实交易",
    purpose: "只有真实发生的交易才应该进入交易记录。",
    risk: "local-write",
    baseline: "verified",
    baselineNote: "交易表格、刷新和新增交易表单已核对；未创建测试交易。",
    steps: ["先查看已有交易的标的、类型、数量、价格、手续费和时间。", "只有需要补记真实交易时才点击“添加交易”。", "选择资产和交易类型，填写真实数量、价格、手续费与备注，再确认。"],
    expected: ["必须先选择已有资产。", "股票和 ETF 数量遵循整手规则。", "新增记录后可刷新并在列表中找到。"],
    problems: "不能选择资产、数量校验错误或新增后列表/持仓口径不同步时记录问题。",
    screenshot: "截取交易列表；如补记真实交易，再附提交后的对应记录。",
  },
  {
    id: "asset_details",
    number: "08",
    tier: "daily",
    route: "/fund/:code · /stock/:code",
    openUrl: "/stock/600276",
    title: "读懂基金或股票详情",
    purpose: "详情页用来核对单一标的，不负责自动下单。",
    risk: "readonly",
    baseline: "verified",
    baselineNote: "基金和股票动态路由、返回、刷新、行情图表和分析区域已从代码与当前样本入口核对。",
    steps: ["从资产或仓位明细点击标的代码进入详情。", "股票先看当前价格、行情时间、来源和最近 30 日走势，再看 MA5、MA10、MA30。", "随后查看技术指标、估值、财务数据；AI 分析是单独触发的研究请求。", "基金详情查看净值、历史表现和持仓信息。"],
    expected: ["详情页代码和名称与入口标的一致。", "图表只使用数据源返回的真实行情，不生成虚构价格路径。", "分析结果明确是技术/研究观察，不转化成正式交易动作。"],
    problems: "代码错位、图表无时间、均线缺失却无解释或 AI 分析被描述成交易指令时标记问题。",
    screenshot: "截取标的名称、当前价、数据来源、MA 指标和走势图。",
  },
  {
    id: "analysis_fivdr",
    number: "09",
    tier: "essential",
    route: "/analysis",
    openUrl: "/analysis",
    title: "从分析建议中先读结论，再看证据",
    purpose: "使用统一分析核对风险、变化和下一步，不从复杂细节自己拼结论。",
    risk: "local-write",
    baseline: "verified",
    baselineNote: "建议摘要、计划、详细分析和 FIVD-R 快照/观察/风险/审计入口已只读核对。",
    steps: ["先看建议摘要、优先级和风险等级。", "需要原因时展开基本面、技术面和消息面。", "FIVD-R 先看当前能力边界、主要阻断和下一步，再看评分与证据。", "保存快照、加入观察、风险提醒会保存研究产物；“记录交易”只用于真实已发生交易。"],
    expected: ["页面首先说明研究是否可用和正式交易是否放行。", "数据不足、冲突和阻断原因可见。", "交易草案在验证证据不足时保持禁用。"],
    problems: "结论与证据混在一起、缺数据仍给出确定买卖动作或草案绕过 Gate 时属于问题。",
    screenshot: "截取简明结论、主要阻断、下一步和一段证据详情。",
  },
  {
    id: "dividend_low_vol",
    number: "10",
    tier: "advanced",
    route: "/dividend-low-vol",
    openUrl: "/dividend-low-vol",
    title: "使用红利低波策略研究候选",
    purpose: "筛选值得继续研究的候选，而不是生成正式买单。",
    risk: "background-task",
    baseline: "verified",
    baselineNote: "候选表、普通话结论、筛选排序、Top 3、观察区间、提醒、回测和人工 Gate 已只读核对。",
    steps: ["先看 Top 3 普通话结论、数据可信度和未纳入原因。", "使用等级、状态、行业、提醒和排序筛选候选。", "查看买入/卖出观察区间、价格来源和滚动回测。", "提醒检查、研究回测、验证复测和人工草案 Gate 会创建任务或审计产物，按需使用。"],
    expected: ["候选同时显示入选原因、缺口和剔除原因。", "观察区间不被称为正式挂单。", "人工草案需通过数据和验证 Gate。"],
    problems: "缺少价格来源、候选无法解释、剔除原因不透明或 Gate 可绕过时标记问题。",
    screenshot: "截取 Top 3、一个候选的观察区间和数据可信状态。",
  },
  {
    id: "relative_rotation",
    number: "11",
    tier: "advanced",
    route: "/relative-rotation",
    openUrl: "/relative-rotation",
    title: "查看相对轮动与波动仓",
    purpose: "用共同基准观察持仓的相对趋势，再单独管理标的内部波动仓。",
    risk: "background-task",
    baseline: "verified",
    baselineNote: "导航、路由、四象限轨迹、回测、分仓台账、每日草稿和审计入口已通过编译与专项不变式测试；进入页面时若历史数据不足，可能自动创建补齐任务。",
    steps: ["打开“相对轮动与波动仓”，先看数据与计算口径：当前持仓、沪深300共同基准、前复权价格和最长 8 年历史。", "用周频/日频、时间滑块和轨迹长度观察领先、弱化、落后、改善四个象限；不要把相对表现当成绝对收益。", "查看每个持仓的样本日、回测状态、推荐比例和数据阻断；没有至少 3 年合格回测时不确认拆仓。", "“确认拆仓”、“仓内划转”会写入本地台账；“确认成交”只能记录你已在券商完成的真实成交，不能当作下单按钮。"],
    expected: ["轮动图明确显示共同截止日、样本数和四象限，缺数据时显示补齐任务而不伪造轨迹。", "核心仓+波动证券数量始终等于持仓总数量，差异时标记“需要对账”。", "回测不合格时不能建立正波动仓，所有草稿都需人工确认。", "页面明确说明不向券商发送订单，核心仓不会被每日分析自动修改。"],
    problems: "轨迹没有日期/基准/复权口径、核心仓被每日草稿改动、数量不守恒，或“确认成交”会联网下单时立即停止使用。",
    screenshot: "截取数据口径、轮动轨迹和一个持仓的回测/分仓区域；如未发生真实交易，不要练习“确认成交”。",
  },
  {
    id: "backtest",
    number: "12",
    tier: "advanced",
    route: "/backtest",
    openUrl: "/backtest",
    title: "使用策略回测和持仓组合对比，而不是预测未来",
    purpose: "用收益、回撤和数据等级比较方案的历史表现。",
    risk: "background-task",
    baseline: "verified",
    baselineNote: "组合模板、快速对比、建议回测、报告、人工复核和任务跳转入口已只读核对；未运行新回测。",
    steps: ["策略研究使用“策略回测”；需要查看固定支付宝工作流的历史报告时进入“持仓组合对比”。", "先选择推荐 3 组或明确的组合模板，核对区间和初始资金。", "运行前确认是研究模式还是正式评审前置。", "结果先看累计收益、最大回撤、基准、数据等级，再看交易明细。", "需要保存或基于 Advice ID 回测时会创建后台任务，可从任务中心追踪。"],
    expected: ["策略、基准和回撤曲线可区分。", "结果说明样本区间、数据质量和局限。", "页面明确历史回测不是正式交易建议。"],
    problems: "没有基准、回撤口径不明、数据等级缺失或把历史收益表述为未来承诺时记录问题。",
    screenshot: "截取策略选择、收益/回撤曲线和指标对照。",
  },
  {
    id: "alerts",
    number: "13",
    tier: "daily",
    route: "/alerts",
    openUrl: "/alerts",
    title: "查看风险告警，区分确认与解决",
    purpose: "先理解当前风险，再决定是否更新告警状态。",
    risk: "local-write",
    baseline: "verified",
    baselineNote: "告警统计、列表、刷新、风险检查、宽基监控和状态操作入口已只读核对。",
    steps: ["先看活跃告警、危险级别和规则来源。", "阅读告警标的、触发条件、当前状态和时间。", "“确认”表示你已看见，“解决”表示问题已处理；不要混用。", "宽基规则新增、删除、保存和风险检查会修改配置或创建任务。"],
    expected: ["活跃、已确认、已解决状态可以区分。", "告警说明触发规则和对象。", "宽基监控配置保存前由你明确确认。"],
    problems: "告警没有标的/原因/时间、确认后直接变成已解决或规则修改未提示时标记问题。",
    screenshot: "截取告警统计和一条告警详情；如修改状态，再附修改后的状态。",
  },
  {
    id: "operations",
    number: "14",
    tier: "advanced",
    route: "/operations",
    openUrl: "/operations",
    title: "在任务中心追踪执行状态和失败原因",
    purpose: "任务中心是高级排错页，日常只在结果异常时进入。",
    risk: "background-task",
    baseline: "verified",
    baselineNote: "任务统计、筛选、最近任务、详情、失败、重试、取消、产物和维护任务入口已只读核对。",
    steps: ["先看最近价格刷新、告警检查、每日建议和回测任务。", "使用任务类型、状态和搜索筛选，再打开任务详情。", "先读普通话摘要、失败原因、数据可靠性和下一步，最后才展开原始 JSON。", "刷新价格、检查告警、生成建议、重试、取消和维护任务都会改变任务状态。"],
    expected: ["排队、执行中、完成、部分成功、失败和取消状态明确。", "失败任务提供失败分类、Provider 状态和可追溯产物。", "原始技术详情默认折叠。"],
    problems: "任务长时间无状态、失败无原因、结果无法追溯或普通用户被迫阅读原始 JSON 时记录。",
    screenshot: "截取任务统计、最近任务摘要和一条任务详情。",
  },
  {
    id: "trade_boundary",
    number: "15",
    tier: "essential",
    route: "/dashboard",
    openUrl: "/dashboard",
    title: "确认系统不会替你自动交易",
    purpose: "这是使用任何建议和网格前必须理解的边界。",
    risk: "readonly",
    baseline: "verified",
    baselineNote: "总览、ChatBox、分析、回测和策略页的研究边界及交易阻断文案已核对。",
    steps: ["在总览工作台点击“确认交易边界”，或在 ChatBox 选择“解释为什么不能交易”。", "确认说明包含 ADD、REDUCE、ORDER_CREATE、AUTO_TRADE 的阻断原因。", "检查网格和观察区间是否明确标成人工计划草案。"],
    expected: ["系统不创建、提交或自动执行券商订单。", "任何可能写入台账或启动任务的动作都有预览、确认或明确说明。", "研究结果不会自动改变真实持仓。"],
    problems: "任何页面出现“已替你下单”“已自动调仓”或没有人工确认的真实交易动作，都应立即停止使用并截图。",
    screenshot: "截取交易阻断说明和人工计划草案标识。",
  },
  {
    id: "developer_checklists",
    number: "16",
    tier: "advanced",
    route: "独立验收页",
    openUrl: "/daily-portfolio-review-human-checklist.html",
    title: "按需使用开发验收附录",
    purpose: "这些页面用于功能验收，不是日常投资流程。",
    risk: "readonly",
    baseline: "verified",
    baselineNote: "每日复盘验收页和正式发布检查页文件存在；本指南不增加或分配任何评审人员角色。",
    steps: ["只有需要向 Codex 提交功能问题时才打开每日复盘验收页。", "逐项检查、备注并附截图，再导出 HTML 报告。", "正式发布检查页属于开发验收资料；普通用户无需完成角色、合规或发布职责。"],
    expected: ["验收结果可本地保存并导出。", "验收附录与日常学习路径明确分开。", "页面不会要求你承担未约定的数据、模型、风险、合规或最终发布角色。"],
    problems: "如果开发验收内容重新混入日常使用流程，或要求你确认未授权的人员职责，请记录问题。",
    screenshot: "仅在提交开发问题时附相关验收项截图。",
  },
]

export function userGuideJourney(id: string): UserGuideJourney | undefined {
  return USER_GUIDE_JOURNEYS.find((item) => item.id === id)
}
