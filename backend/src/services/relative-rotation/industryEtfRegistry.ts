import { prisma } from '../../db/prisma.js'

export type IndustryEtfCluster = 'technology' | 'advanced_manufacturing' | 'energy_transition' | 'defense_space' | 'finance' | 'consumption' | 'healthcare' | 'resources' | 'real_estate'

export interface IndustryEtfRegistration {
  symbol: string
  name: string
  cluster: IndustryEtfCluster
  theme: string
  source: 'curated' | 'saved_research'
  minTradingDays: number
  policyPillar?: string
  exposureType?: 'direct' | 'proxy'
  proxyFor?: string[]
}

const seed = (
  symbol: string,
  name: string,
  cluster: IndustryEtfCluster,
  theme: string,
  policy?: Pick<IndustryEtfRegistration, 'policyPillar' | 'exposureType' | 'proxyFor'>,
): IndustryEtfRegistration => ({
  symbol, name, cluster, theme, source: 'curated', minTradingDays: 80, ...policy,
})

export interface IndustryEtfPolicyCoverage {
  area: string
  category: 'emerging_pillar' | 'future_industry' | 'enabling_infrastructure'
  coverage: 'direct' | 'proxy' | 'monitor_no_pure_etf'
  representativeSymbols: string[]
  note: string
}

// One liquid/representative instrument per theme.  Duplicate funds tracking the
// same index are intentionally not added because they manufacture breadth.
export const curatedIndustryEtfRegistry: IndustryEtfRegistration[] = [
  seed('512800', '银行ETF', 'finance', 'bank'),
  seed('512000', '券商ETF', 'finance', 'broker'),
  seed('159851', '金融科技ETF', 'technology', 'fintech'),
  seed('512200', '房地产ETF', 'real_estate', 'real_estate'),
  seed('512690', '酒ETF', 'consumption', 'liquor'),
  seed('159928', '消费ETF', 'consumption', 'broad_consumption'),
  seed('512170', '医疗ETF', 'healthcare', 'medical'),
  seed('512480', '半导体ETF', 'technology', 'semiconductor', { policyPillar: '集成电路', exposureType: 'direct' }),
  seed('515070', '人工智能ETF', 'technology', 'artificial_intelligence', { policyPillar: '新一代信息技术', exposureType: 'direct' }),
  seed('159890', '云计算ETF', 'technology', 'cloud_computing', { policyPillar: '新一代信息技术', exposureType: 'direct' }),
  seed('159852', '软件ETF', 'technology', 'software', { policyPillar: '新一代信息技术', exposureType: 'direct' }),
  seed('512980', '传媒ETF', 'technology', 'media'),
  seed('515400', '大数据ETF', 'technology', 'data_infrastructure', { policyPillar: '新一代信息技术', exposureType: 'direct' }),
  seed('515880', '通信ETF（6G产业链代理）', 'technology', 'next_generation_communications', { policyPillar: '第六代移动通信', exposureType: 'proxy', proxyFor: ['6G'] }),
  seed('562500', '机器人ETF', 'advanced_manufacturing', 'robotics', { policyPillar: '机器人与具身智能', exposureType: 'direct' }),
  seed('159638', '高端装备ETF', 'advanced_manufacturing', 'high_end_equipment', { policyPillar: '高端装备', exposureType: 'direct' }),
  seed('159667', '工业母机ETF', 'advanced_manufacturing', 'industrial_machine_tools', { policyPillar: '高端装备', exposureType: 'direct' }),
  seed('158027', '工业互联网ETF（新上市孵化）', 'advanced_manufacturing', 'industrial_internet', { policyPillar: '新型工业化', exposureType: 'direct' }),
  seed('512660', '军工ETF', 'defense_space', 'defense'),
  seed('159206', '卫星ETF（商业航天代理）', 'defense_space', 'commercial_space_proxy', { policyPillar: '航空航天', exposureType: 'proxy', proxyFor: ['商业航天'] }),
  seed('159267', '航天ETF', 'defense_space', 'commercial_space', { policyPillar: '航空航天', exposureType: 'direct' }),
  seed('159283', '通用航空ETF（低空经济）', 'defense_space', 'low_altitude_economy', { policyPillar: '低空经济', exposureType: 'direct' }),
  seed('512400', '有色金属ETF', 'resources', 'nonferrous_metals'),
  seed('159763', '新材料ETF', 'resources', 'advanced_materials', { policyPillar: '新材料', exposureType: 'direct' }),
  seed('516150', '稀土ETF', 'resources', 'rare_earth_materials', { policyPillar: '新材料', exposureType: 'direct' }),
  seed('515220', '煤炭ETF', 'resources', 'coal'),
  seed('159611', '电力ETF', 'energy_transition', 'power'),
  seed('516160', '新能源ETF', 'energy_transition', 'new_energy', { policyPillar: '新能源', exposureType: 'direct' }),
  seed('515790', '光伏ETF', 'energy_transition', 'solar', { policyPillar: '新能源', exposureType: 'direct' }),
  seed('515030', '新能源车ETF', 'energy_transition', 'new_energy_vehicle', { policyPillar: '智能网联新能源汽车', exposureType: 'direct' }),
  seed('159872', '智能网联汽车ETF', 'advanced_manufacturing', 'intelligent_connected_vehicle', { policyPillar: '智能网联新能源汽车', exposureType: 'direct' }),
  seed('159566', '储能电池ETF', 'energy_transition', 'energy_storage', { policyPillar: '新型储能', exposureType: 'direct' }),
  seed('561380', '电网设备ETF', 'energy_transition', 'grid_equipment', { policyPillar: '新型能源基础设施', exposureType: 'direct' }),
  seed('159326', '特高压代理（电网设备主题ETF）', 'energy_transition', 'ultra_high_voltage_proxy', { policyPillar: '新型能源基础设施', exposureType: 'proxy', proxyFor: ['特高压'] }),
  seed('512580', '环保ETF', 'energy_transition', 'green_environmental', { policyPillar: '绿色低碳', exposureType: 'direct' }),
  seed('512290', '生物医药ETF', 'healthcare', 'biomedicine', { policyPillar: '生物医药', exposureType: 'direct' }),
  seed('159992', '创新药ETF', 'healthcare', 'innovative_drugs', { policyPillar: '生物医药', exposureType: 'direct' }),
  seed('516500', '生物科技ETF（生物制造代理）', 'healthcare', 'biomanufacturing_proxy', { policyPillar: '生物制造', exposureType: 'proxy', proxyFor: ['生物制造'] }),
  seed('159883', '医疗器械ETF（脑机接口代理）', 'healthcare', 'brain_computer_interface_proxy', { policyPillar: '脑机接口', exposureType: 'proxy', proxyFor: ['脑机接口'] }),
]

// Themes without a sufficiently pure listed ETF stay visible here instead of
// silently entering a backtest through a hindsight-selected broad proxy.
export const industryEtfPolicyCoverage: IndustryEtfPolicyCoverage[] = [
  { area: '集成电路', category: 'emerging_pillar', coverage: 'direct', representativeSymbols: ['512480'], note: '半导体产业ETF直接覆盖。' },
  { area: '航空航天与商业航天', category: 'emerging_pillar', coverage: 'direct', representativeSymbols: ['159267', '159206'], note: '新ETF不足80日时由明确标注的卫星代理观察。' },
  { area: '生物医药', category: 'emerging_pillar', coverage: 'direct', representativeSymbols: ['512290', '159992'], note: '分别覆盖生物医药与创新药。' },
  { area: '低空经济', category: 'emerging_pillar', coverage: 'direct', representativeSymbols: ['159283'], note: '通用航空主题直接覆盖低空产业链。' },
  { area: '新一代信息技术', category: 'emerging_pillar', coverage: 'direct', representativeSymbols: ['515070', '515400', '159890', '159852'], note: '覆盖AI、数据、云与软件，避免只看单一AI指数。' },
  { area: '新能源与新型储能', category: 'emerging_pillar', coverage: 'direct', representativeSymbols: ['516160', '515790', '159566'], note: '新能源、光伏与储能电池分开观察。' },
  { area: '新材料', category: 'emerging_pillar', coverage: 'direct', representativeSymbols: ['159763', '516150'], note: '综合新材料与稀土关键材料。' },
  { area: '智能网联新能源汽车', category: 'emerging_pillar', coverage: 'direct', representativeSymbols: ['515030', '159872'], note: '整车电动化与智能网联分别观察。' },
  { area: '机器人与具身智能', category: 'future_industry', coverage: 'direct', representativeSymbols: ['562500'], note: '机器人ETF作为具身智能硬件链代表。' },
  { area: '高端装备与工业母机', category: 'emerging_pillar', coverage: 'direct', representativeSymbols: ['159638', '159667', '158027'], note: '高端装备、工业母机和工业互联网分层覆盖。' },
  { area: '第六代移动通信', category: 'future_industry', coverage: 'proxy', representativeSymbols: ['515880'], note: '尚无纯6G ETF，以通信设备产业链代理并明确标注。' },
  { area: '生物制造', category: 'future_industry', coverage: 'proxy', representativeSymbols: ['516500', '512290'], note: '尚无纯生物制造ETF，以生物科技和生物医药代理。' },
  { area: '脑机接口', category: 'future_industry', coverage: 'proxy', representativeSymbols: ['159883', '512170'], note: '尚无纯脑机接口ETF，以医疗器械和医疗ETF代理。' },
  { area: '氢能与核聚变能', category: 'future_industry', coverage: 'monitor_no_pure_etf', representativeSymbols: ['516160', '561380'], note: '不把宽基新能源误称为氢能或核聚变ETF，仅作为产业链邻近观察。' },
  { area: '量子科技', category: 'future_industry', coverage: 'monitor_no_pure_etf', representativeSymbols: [], note: '当前不以科创宽基冒充量子科技，等待纯度可核验的指数ETF。' },
  { area: '绿色低碳与新型能源基础设施', category: 'enabling_infrastructure', coverage: 'direct', representativeSymbols: ['512580', '561380', '159326'], note: '覆盖环保、电网设备与特高压。' },
]

function classify(name: string): Pick<IndustryEtfRegistration, 'cluster' | 'theme'> | null {
  const rules: Array<[RegExp, IndustryEtfCluster, string]> = [
    [/半导体|芯片/, 'technology', 'semiconductor'], [/人工智能|\bAI\b/i, 'technology', 'artificial_intelligence'],
    [/金融科技/, 'technology', 'fintech'], [/6G|通信/, 'technology', 'next_generation_communications'], [/工业互联网/, 'advanced_manufacturing', 'industrial_internet'], [/云计算|大数据|数据/, 'technology', 'cloud_computing'], [/软件/, 'technology', 'software'], [/传媒/, 'technology', 'media'],
    [/工业母机|机床/, 'advanced_manufacturing', 'industrial_machine_tools'], [/高端装备|智能制造/, 'advanced_manufacturing', 'high_end_equipment'], [/机器人|具身智能/, 'advanced_manufacturing', 'robotics'], [/低空|通用航空/, 'defense_space', 'low_altitude_economy'], [/航天|卫星/, 'defense_space', 'commercial_space_proxy'], [/军工/, 'defense_space', 'defense'],
    [/智能网联汽车|智能汽车/, 'advanced_manufacturing', 'intelligent_connected_vehicle'], [/新能源车/, 'energy_transition', 'new_energy_vehicle'], [/储能|电池/, 'energy_transition', 'energy_storage'], [/特高压/, 'energy_transition', 'ultra_high_voltage_proxy'], [/电网/, 'energy_transition', 'grid_equipment'], [/光伏/, 'energy_transition', 'solar'], [/新能源/, 'energy_transition', 'new_energy'], [/环保|绿色低碳/, 'energy_transition', 'green_environmental'], [/电力/, 'energy_transition', 'power'],
    [/新材料/, 'resources', 'advanced_materials'], [/稀土|稀有金属/, 'resources', 'rare_earth_materials'], [/有色/, 'resources', 'nonferrous_metals'], [/煤炭/, 'resources', 'coal'], [/创新药/, 'healthcare', 'innovative_drugs'], [/生物制造|生物科技/, 'healthcare', 'biomanufacturing_proxy'], [/医疗器械|脑机/, 'healthcare', 'brain_computer_interface_proxy'], [/生物医药/, 'healthcare', 'biomedicine'], [/医疗|医药/, 'healthcare', 'medical'],
    [/银行/, 'finance', 'bank'], [/券商|证券/, 'finance', 'broker'], [/消费|酒/, 'consumption', 'consumption'], [/房地产/, 'real_estate', 'real_estate'],
  ]
  const match = rules.find(([pattern]) => pattern.test(name))
  return match ? { cluster: match[1], theme: match[2] } : null
}

export async function resolveIndustryEtfRegistry(userId: string) {
  const studies = await prisma.relativeRotationResearchStudy.findMany({
    where: { userId, market: 'CN' }, include: { targets: true },
  })
  const bySymbol = new Map(curatedIndustryEtfRegistry.map(item => [item.symbol, item]))
  for (const target of studies.flatMap(study => study.targets)) {
    if (target.kind !== 'equity' || !/^\d{6}$/.test(target.symbol) || bySymbol.has(target.symbol)) continue
    const classification = classify(target.name)
    if (!classification) continue
    bySymbol.set(target.symbol, {
      symbol: target.symbol, name: target.name, ...classification,
      source: 'saved_research', minTradingDays: 80,
    })
  }
  return [...bySymbol.values()]
}

export const clusterForIndustryEtf = (symbol: string) => curatedIndustryEtfRegistry.find(item => item.symbol === symbol)?.cluster || symbol

