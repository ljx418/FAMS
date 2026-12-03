export type EquityResearchGroupId =
  | 'ai_value_chain'
  | 'embodied_automation'
  | 'new_energy_vehicle'
  | 'healthcare'
  | 'mass_consumption'
  | 'logistics_platform'
  | 'power_grid_energy'
  | 'materials_resources'
  | 'aerospace_equipment'
  | 'financial_leaders'
  | 'communication_infrastructure'
  | 'infrastructure_transport'
  | 'chemical_agriculture'

export type EquityResearchAsset = {
  symbol: string
  name: string
  groupId: EquityResearchGroupId
  valueChainRole: string
}

export const equityResearchGroups = [
  { id: 'ai_value_chain', name: 'AI价值链', policyBasis: '人工智能+、高端芯片、光电子、云计算、基础软件与工业软件', operatingKpis: ['资本开支与订单', '算力/芯片出货与利用率', '收入增速和毛利率', '研发费用率'], capitalLogic: '风险偏好、产业资本开支和国产替代预期共同驱动估值；拥挤交易退潮时估值压缩通常快于业绩变化。', falsifiers: ['订单或资本开支连续两个报告期低于预期', '毛利率和经营现金流同时恶化', '估值扩张但盈利预测下修'] },
  { id: 'embodied_automation', name: '具身智能与自动化', policyBasis: '具身智能、机器人+、工业母机、高端仪器仪表和智能制造', operatingKpis: ['订单/合同负债', '工业自动化需求', '核心零部件国产化率', '库存与应收周转'], capitalLogic: '制造业设备更新和机器人量产预期推动资金进入；量产推迟、价格战与应收恶化会触发撤离。', falsifiers: ['订单增速转负', '应收账款增速长期高于收入', '新产品放量时间连续推迟'] },
  { id: 'new_energy_vehicle', name: '新能源汽车链', policyBasis: '智能网联新能源汽车、新型储能与车路云一体化', operatingKpis: ['销量/装机量', '单车盈利与毛利率', '库存周转', '海外收入与价格'], capitalLogic: '销量、渗透率和智能化催化资金流入；降价竞争、产能过剩及海外壁垒压制估值。', falsifiers: ['销量份额连续下降', '降价导致单车利润持续恶化', '库存与资本开支逆势上升'] },
  { id: 'healthcare', name: '医疗医药', policyBasis: '生物医药、生物制造、高端医疗器械与人工智能+医疗', operatingKpis: ['研发管线里程碑', '产品放量和院内覆盖', '研发费用与现金储备', '集采/专利风险'], capitalLogic: '产品获批、临床数据和出海授权形成事件驱动；研发失败、集采降价和现金消耗带来跳跃风险。', falsifiers: ['核心临床终点失败', '核心产品销售不及预期', '现金储备不足以覆盖研发周期'] },
  { id: 'mass_consumption', name: '大宗消费龙头', policyBasis: '扩大内需、消费提质与耐用消费品更新', operatingKpis: ['同店/销量增长', '渠道库存', '毛利率与现金流', '品牌价格带'], capitalLogic: '收入稳定性、分红与消费复苏吸引防守资金；渠道压货、需求降级和品牌力削弱导致估值下修。', falsifiers: ['渠道库存连续上升', '经营现金流显著弱于利润', '主力产品量价齐跌'] },
  { id: 'logistics_platform', name: '物流与平台经济', policyBasis: '现代物流、生产性服务业、数字平台与全国统一大市场', operatingKpis: ['件量/活跃用户', '单票收入与成本', '履约时效', '自由现金流'], capitalLogic: '需求复苏、网络效率和单位成本改善推动重估；价格战、监管变化和资本开支失控造成资金撤出。', falsifiers: ['量增但单位利润持续下降', '资本开支无法转化为现金流', '服务质量与客户留存恶化'] },
  { id: 'power_grid_energy', name: '电力电网与新能源', policyBasis: '新型能源基础设施、数字电网、源网荷储和新能源', operatingKpis: ['电网投资与订单', '在手订单覆盖期', '设备毛利率', '应收与回款'], capitalLogic: '电网投资和新能源装机带来确定性订单；招标降价、回款放缓与产能过剩压制利润。', falsifiers: ['新增订单连续下降', '回款周期明显拉长', '收入增长但毛利率持续下滑'] },
  { id: 'materials_resources', name: '先进材料与资源', policyBasis: '先进材料、新能源材料、产业链安全与资源保障', operatingKpis: ['商品价格', '单位成本', '产量与资源储量', '资本开支与负债'], capitalLogic: '商品价格、供给约束和美元周期驱动利润弹性；扩产周期、需求下行会放大盈利回撤。', falsifiers: ['产品价格跌破现金成本区间', '高位大规模扩产并举债', '库存与供给同时快速增加'] },
  { id: 'aerospace_equipment', name: '航空航天与高端装备', policyBasis: '航空航天、低空经济、重大技术装备和产业基础再造', operatingKpis: ['订单与合同负债', '交付节奏', '预付款与现金流', '型号进展'], capitalLogic: '长周期订单与政策资本开支支撑估值；交付延迟、订单确认慢和高估值拥挤带来回撤。', falsifiers: ['合同负债下降且交付推迟', '现金流长期弱于利润', '订单催化未兑现但估值继续扩张'] },
  { id: 'financial_leaders', name: '金融行业龙头', policyBasis: '金融服务实体经济、资本市场与风险防范', operatingKpis: ['净息差/手续费', '不良率与拨备', '资本充足率', '成交额与风险偏好'], capitalLogic: '利率、信用周期、市场成交与分红决定资金偏好；资产质量恶化或资本市场降温压低估值。', falsifiers: ['不良生成率持续上升', '净息差与手续费同步恶化', '资本充足率接近约束'] },
  { id: 'communication_infrastructure', name: '通信与数字基础设施', policyBasis: '新一代通信、云计算、数据基础设施、6G与数字产业集群', operatingKpis: ['算力/云收入', '资本开支', '用户ARPU', '设备订单和研发投入'], capitalLogic: '算力网络建设、运营商云增长与国产设备份额推动估值；资本开支下行、价格竞争和应收恶化形成压力。', falsifiers: ['云与算力收入增速持续下降', '资本开支下降且订单未被海外需求弥补', '研发投入无法形成产品份额'] },
  { id: 'infrastructure_transport', name: '基建、运输与地产链', policyBasis: '现代化综合交通、现代化基础设施、城市更新和统一大市场', operatingKpis: ['新签合同/货运量', '订单现金转化', '负债与融资成本', '土地储备与销售回款'], capitalLogic: '财政投资、运价与信用周期影响订单和估值；低毛利扩张、高杠杆和回款恶化会吞噬利润。', falsifiers: ['经营现金流持续弱于利润', '有息负债上升而订单/货运量下降', '销售回款不足以覆盖债务到期'] },
  { id: 'chemical_agriculture', name: '化工与农业', policyBasis: '先进材料、粮食安全、传统产业高端化智能化绿色化', operatingKpis: ['产品价差', '开工率和库存', '单位成本', '产能投放与环保约束'], capitalLogic: '价差、供给约束和农业周期推动盈利弹性；逆周期扩产与库存累积会快速压缩现金流。', falsifiers: ['产品价差跌破历史低位且库存上升', '高位扩产导致自由现金流恶化', '成本优势或生物安全假设被破坏'] },
] as const

const rows: Array<[EquityResearchGroupId, string, string, string]> = [
  ['ai_value_chain','688981','中芯国际','晶圆制造'],['ai_value_chain','603501','豪威集团','视觉芯片'],['ai_value_chain','688041','海光信息','国产算力芯片'],['ai_value_chain','688256','寒武纪','AI加速芯片'],['ai_value_chain','002371','北方华创','半导体设备'],['ai_value_chain','000977','浪潮信息','AI服务器'],['ai_value_chain','603019','中科曙光','算力基础设施'],['ai_value_chain','300308','中际旭创','光模块'],['ai_value_chain','601138','工业富联','服务器制造'],['ai_value_chain','002230','科大讯飞','大模型与应用'],['ai_value_chain','688111','金山办公','AI软件'],['ai_value_chain','002415','海康威视','视觉AI'],['ai_value_chain','300496','中科创达','端侧操作系统'],
  ['embodied_automation','300124','汇川技术','工业自动化'],['embodied_automation','002747','埃斯顿','工业机器人'],['embodied_automation','688017','绿的谐波','减速器'],['embodied_automation','300024','机器人','机器人本体'],['embodied_automation','002050','三花智控','热管理与执行器'],['embodied_automation','601100','恒立液压','液压执行部件'],['embodied_automation','000425','徐工机械','工程机械'],['embodied_automation','600031','三一重工','工程机械'],['embodied_automation','000157','中联重科','工程机械'],
  ['new_energy_vehicle','300750','宁德时代','动力电池'],['new_energy_vehicle','002594','比亚迪','整车与电池'],['new_energy_vehicle','601127','赛力斯','智能汽车整车'],['new_energy_vehicle','601633','长城汽车','汽车整车'],['new_energy_vehicle','600104','上汽集团','汽车整车'],['new_energy_vehicle','600741','华域汽车','汽车零部件'],['new_energy_vehicle','002920','德赛西威','智能座舱与驾驶'],['new_energy_vehicle','601689','拓普集团','底盘与机器人零部件'],['new_energy_vehicle','002812','恩捷股份','电池隔膜'],['new_energy_vehicle','002709','天赐材料','电解液材料'],
  ['healthcare','600276','恒瑞医药','创新药'],['healthcare','300760','迈瑞医疗','医疗器械'],['healthcare','603259','药明康德','医药研发服务'],['healthcare','688271','联影医疗','医学影像设备'],['healthcare','300015','爱尔眼科','医疗服务'],['healthcare','000661','长春高新','生物制药'],['healthcare','600436','片仔癀','品牌中药'],['healthcare','300122','智飞生物','疫苗'],['healthcare','688180','君实生物','创新生物药'],
  ['mass_consumption','600519','贵州茅台','高端白酒'],['mass_consumption','000333','美的集团','家电与自动化'],['mass_consumption','000651','格力电器','家电'],['mass_consumption','600887','伊利股份','乳制品'],['mass_consumption','600690','海尔智家','家电与海外品牌'],['mass_consumption','603288','海天味业','调味品'],['mass_consumption','600660','福耀玻璃','汽车玻璃消费制造'],['mass_consumption','603605','珀莱雅','美妆'],['mass_consumption','000568','泸州老窖','白酒'],['mass_consumption','002714','牧原股份','生猪养殖'],
  ['logistics_platform','002352','顺丰控股','综合物流'],['logistics_platform','600233','圆通速递','快递网络'],['logistics_platform','603128','华贸物流','跨境物流'],['logistics_platform','300413','芒果超媒','内容平台'],['logistics_platform','002027','分众传媒','线下流量平台'],
  ['power_grid_energy','600900','长江电力','水电运营'],['power_grid_energy','600406','国电南瑞','电网自动化'],['power_grid_energy','002028','思源电气','电网设备'],['power_grid_energy','000400','许继电气','特高压设备'],['power_grid_energy','600089','特变电工','输变电与能源'],['power_grid_energy','300274','阳光电源','逆变器与储能'],['power_grid_energy','601012','隆基绿能','光伏硅片组件'],['power_grid_energy','688599','天合光能','光伏组件'],
  ['materials_resources','601899','紫金矿业','铜金资源'],['materials_resources','601088','中国神华','煤炭与电力'],['materials_resources','601600','中国铝业','铝资源'],['materials_resources','600111','北方稀土','稀土材料'],['materials_resources','603799','华友钴业','新能源金属'],['materials_resources','002466','天齐锂业','锂资源'],['materials_resources','601857','中国石油','油气资源'],['materials_resources','600028','中国石化','炼化与销售'],
  ['aerospace_equipment','600893','航发动力','航空发动机'],['aerospace_equipment','600760','中航沈飞','航空整机'],['aerospace_equipment','002179','中航光电','高可靠连接器'],['aerospace_equipment','600118','中国卫星','卫星制造'],['aerospace_equipment','600150','中国船舶','船舶制造'],['aerospace_equipment','600482','中国动力','动力装备'],
  ['financial_leaders','601318','中国平安','综合金融'],['financial_leaders','600036','招商银行','零售银行'],['financial_leaders','600030','中信证券','证券'],['financial_leaders','300059','东方财富','互联网券商'],['financial_leaders','601166','兴业银行','股份制银行'],
  ['communication_infrastructure','600941','中国移动','通信运营与算力网络'],['communication_infrastructure','601728','中国电信','通信运营与云'],['communication_infrastructure','600050','中国联通','通信运营'],['communication_infrastructure','000063','中兴通讯','通信设备'],['communication_infrastructure','000938','紫光股份','网络与算力设备'],
  ['infrastructure_transport','601668','中国建筑','建筑工程'],['infrastructure_transport','601390','中国中铁','轨道交通建设'],['infrastructure_transport','601800','中国交建','交通基建'],['infrastructure_transport','601919','中远海控','集装箱航运'],['infrastructure_transport','600009','上海机场','航空枢纽'],['infrastructure_transport','000002','万科A','房地产开发'],['infrastructure_transport','600048','保利发展','房地产开发'],
  ['chemical_agriculture','600309','万华化学','聚氨酯与新材料'],['chemical_agriculture','600989','宝丰能源','煤化工'],['chemical_agriculture','000792','盐湖股份','钾肥与锂资源'],['chemical_agriculture','300498','温氏股份','畜禽养殖'],['chemical_agriculture','600426','华鲁恒升','煤化工与新材料'],
]

export const explainableEquityUniverse: EquityResearchAsset[] = rows.map(([groupId, symbol, name, valueChainRole]) => ({ groupId, symbol, name, valueChainRole }))
