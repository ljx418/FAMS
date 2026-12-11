import type { MenuProps } from 'antd'
import {
  AlertOutlined,
  AuditOutlined,
  BankOutlined,
  BarChartOutlined,
  DashboardOutlined,
  ExperimentOutlined,
  FundProjectionScreenOutlined,
  HistoryOutlined,
  LineChartOutlined,
  ReadOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  SwapOutlined,
  WalletOutlined,
} from '@ant-design/icons'

/**
 * The workspace navigation.
 *
 * Contract: FAMS mainline integration contract v1.1 section 4 and the frozen old entry map
 * in section 4.1.
 *
 * The visible sidebar is a two/three level tree:
 *
 *   总览 / 使用说明
 *   资产、仓位、策略管理 -> 资产管理 / 仓位管理 / 策略配置
 *   仓位策略 -> 策略运行 / 策略研究 / 策略回测 -> 研究回测 / 建议复盘 / 实仓绩效 / 历史运行
 *   执行治理 -> 每日复盘 / 交易记录与对账 / 风险告警 / 任务中心
 *
 * The old deep links stay reachable. They are not a second parallel menu: a legacy deep
 * link selects the visible menu item of its own domain, so the sidebar never lists a
 * strategy ten times and never shows the old 2.1 / 3.1 numbering.
 */

export type WorkspaceNavigationLeaf = {
  key: string
  label: string
  path: string
  /** The menu parents that have to be open while this leaf is open. */
  parentKeys: string[]
  /** The visible menu item that is selected while this leaf is open. */
  menuKey: string
  /** The most specific workflow map node for this leaf. Only one node is ever selected. */
  mapNode: string
  /** True for a deep link that is reachable but is not a menu entry of its own. */
  legacy: boolean
}

/* -------------------------------------------------------------- the visible menu */

export const workspaceNavigationItems: MenuProps['items'] = [
  { key: 'dashboard', icon: <DashboardOutlined />, label: '总览' },
  { key: 'fams-user-guide', icon: <ReadOutlined />, label: '使用说明' },
  {
    key: 'asset-strategy-management',
    icon: <BankOutlined />,
    label: '资产、仓位、策略管理',
    children: [
      { key: 'assets', icon: <BankOutlined />, label: '资产管理' },
      { key: 'positions', icon: <WalletOutlined />, label: '仓位管理' },
      { key: 'investment-policy', icon: <SettingOutlined />, label: '策略配置' },
    ],
  },
  {
    key: 'position-strategy',
    icon: <FundProjectionScreenOutlined />,
    label: '仓位策略',
    children: [
      { key: 'strategy-running', icon: <SafetyCertificateOutlined />, label: '策略运行' },
      { key: 'strategy-research', icon: <ExperimentOutlined />, label: '策略研究' },
      {
        key: 'strategy-backtest',
        icon: <FundProjectionScreenOutlined />,
        label: '策略回测',
        children: [
          { key: 'backtest-research', icon: <BarChartOutlined />, label: '研究回测' },
          { key: 'backtest-review', icon: <LineChartOutlined />, label: '建议复盘' },
          { key: 'actual-performance', icon: <WalletOutlined />, label: '实仓绩效' },
          { key: 'backtest-history', icon: <HistoryOutlined />, label: '历史运行' },
        ],
      },
    ],
  },
  {
    key: 'execution-governance',
    icon: <AuditOutlined />,
    label: '执行治理',
    children: [
      { key: 'daily-reviews', icon: <AuditOutlined />, label: '每日复盘' },
      { key: 'transactions', icon: <SwapOutlined />, label: '交易记录与对账' },
      { key: 'alerts', icon: <AlertOutlined />, label: '风险告警' },
      { key: 'operations', icon: <HistoryOutlined />, label: '任务中心' },
    ],
  },
]

/* ------------------------------------------------------------------- the leaves */

const leaf = (
  key: string,
  label: string,
  path: string,
  parentKeys: string[],
  menuKey: string,
  mapNode: string,
  legacy = false,
): WorkspaceNavigationLeaf => ({ key, label, path, parentKeys, menuKey, mapNode, legacy })

export const workspaceNavigationLeaves: WorkspaceNavigationLeaf[] = [
  /* the daily entry points */
  leaf('dashboard', '总览', '/dashboard', [], 'dashboard', ''),
  leaf('fams-user-guide', '使用说明', '/user-guide', [], 'fams-user-guide', ''),

  /* assets, positions and the strategy configuration */
  leaf('assets', '资产管理', '/assets', ['asset-strategy-management'], 'assets', 'assets'),
  leaf('positions', '仓位管理', '/positions', ['asset-strategy-management'], 'positions', 'positions'),
  leaf('investment-policy', '策略配置', '/investment-policy', ['asset-strategy-management'], 'investment-policy', 'investment-policy'),

  /* the running and the research entry points */
  leaf('strategy-running', '策略运行', '/strategy-run', ['position-strategy'], 'strategy-running', 'strategy-running'),
  leaf('strategy-research', '策略研究', '/strategy-research', ['position-strategy'], 'strategy-research', 'strategy-research'),

  /* the four backtest views */
  leaf('backtest-research', '研究回测', '/backtest?mode=research', ['position-strategy', 'strategy-backtest'], 'backtest-research', 'strategy-backtest'),
  leaf('backtest-review', '建议复盘', '/backtest?mode=review', ['position-strategy', 'strategy-backtest'], 'backtest-review', 'strategy-backtest'),
  leaf('actual-performance', '实仓绩效', '/actual-performance', ['position-strategy', 'strategy-backtest'], 'actual-performance', 'strategy-backtest'),
  leaf('backtest-history', '历史运行', '/backtest?mode=history', ['position-strategy', 'strategy-backtest'], 'backtest-history', 'strategy-backtest'),

  /* the execution governance */
  leaf('daily-reviews', '每日复盘', '/daily-reviews', ['execution-governance'], 'daily-reviews', 'execution-governance'),
  leaf('transactions', '交易记录与对账', '/transactions', ['execution-governance'], 'transactions', 'execution-governance'),
  leaf('alerts', '风险告警', '/alerts', ['execution-governance'], 'alerts', 'execution-governance'),
  leaf('operations', '任务中心', '/operations', ['execution-governance'], 'operations', 'execution-governance'),

  /* --------------------------------------------------------- the legacy deep links */
  leaf('relative-rotation', '行业 ETF 轮动策略', '/relative-rotation', ['position-strategy', 'strategy-running'], 'strategy-running', 'strategy-running', true),
  leaf('strategy-run-portfolio', '投资组合策略', '/strategy-run/portfolio', ['position-strategy', 'strategy-running'], 'strategy-running', 'strategy-running', true),
  leaf('strategy-run-dividend-low-vol-v3', '红利低波 v3', '/strategy-run/dividend-low-vol-v3', ['position-strategy', 'strategy-running'], 'strategy-running', 'strategy-running', true),
  leaf('dividend-low-vol', 'A股红利低波动态', '/dividend-low-vol', ['position-strategy', 'strategy-research'], 'strategy-research', 'strategy-research', true),
  leaf('strategy-research-equity-grid', 'A股龙头个股网格', '/strategy-research/equity-grid', ['position-strategy', 'strategy-research'], 'strategy-research', 'strategy-research', true),
  leaf('strategy-research-hk-us', '港美股组合', '/strategy-research/hk-us', ['position-strategy', 'strategy-research'], 'strategy-research', 'strategy-research', true),
  leaf('strategy-research-us-index', 'QQQ美股指数策略', '/strategy-research/us-index', ['position-strategy', 'strategy-research'], 'strategy-research', 'strategy-research', true),
  leaf('strategy-research-history', '策略研究历史', '/strategy-research/history', ['position-strategy', 'strategy-research'], 'strategy-research', 'strategy-research', true),
  leaf('strategy-promotion', '策略晋升复核', '/strategy-promotion', ['position-strategy', 'strategy-research'], 'strategy-research', 'strategy-promotion', true),
  leaf('analysis', '综合分析', '/analysis', ['position-strategy', 'strategy-research'], 'strategy-research', 'strategy-research', true),
  leaf('research-development', '研究开发验收', '/research-development', ['position-strategy', 'strategy-research'], 'strategy-research', 'strategy-research', true),
  leaf('backtest-portfolio', '组合专属回测', '/backtest?mode=portfolio', ['position-strategy', 'strategy-backtest'], 'backtest-research', 'strategy-backtest', true),
  leaf('backtest-dividend-low-vol-v3', '红利低波 v3 深度回测', '/backtest?mode=dividend-low-vol-v3', ['position-strategy', 'strategy-backtest'], 'backtest-research', 'strategy-backtest', true),
  leaf('backtest-permanent-history', '永久组合封存历史', '/backtest?mode=permanent-history', ['position-strategy', 'strategy-backtest'], 'backtest-research', 'strategy-backtest', true),
  leaf('backtest-industry-etf-history', '行业ETF封存历史', '/backtest?mode=industry-etf-history', ['position-strategy', 'strategy-backtest'], 'backtest-research', 'strategy-backtest', true),
]

const LEAF_BY_KEY = new Map(workspaceNavigationLeaves.map((item) => [item.key, item]))

const BACKTEST_MODES: Record<string, string> = {
  research: 'backtest-research',
  review: 'backtest-review',
  portfolio: 'backtest-portfolio',
  history: 'backtest-history',
  'dividend-low-vol-v3': 'backtest-dividend-low-vol-v3',
  'permanent-history': 'backtest-permanent-history',
  'industry-etf-history': 'backtest-industry-etf-history',
}

function findByPath(pathname: string): WorkspaceNavigationLeaf | undefined {
  return workspaceNavigationLeaves.find((item) => item.path === pathname)
}

/**
 * Resolves the route to exactly one leaf.
 *
 * An unknown backtest mode, an unknown strategy deep link or an unknown path never falls
 * back to another strategy: it resolves to the domain of the path so the page can refuse
 * it explicitly.
 */
export function resolveWorkspaceNavigation(pathname: string, search: string): WorkspaceNavigationLeaf {
  const mode = new URLSearchParams(search).get('mode')

  if (pathname === '/backtest') {
    const key = mode ? BACKTEST_MODES[mode] : undefined
    if (key) return LEAF_BY_KEY.get(key) as WorkspaceNavigationLeaf
    // The bare URL and an unknown mode both belong to the backtest domain. The page
    // refuses an unknown mode explicitly; the navigation only selects the domain.
    return LEAF_BY_KEY.get('backtest-research') as WorkspaceNavigationLeaf
  }

  if (pathname.startsWith('/fund/')) return LEAF_BY_KEY.get('assets') as WorkspaceNavigationLeaf
  if (pathname.startsWith('/stock/')) return LEAF_BY_KEY.get('analysis') as WorkspaceNavigationLeaf
  if (pathname.startsWith('/daily-reviews/')) return LEAF_BY_KEY.get('daily-reviews') as WorkspaceNavigationLeaf

  if (pathname.startsWith('/strategy-run/')) {
    const direct = findByPath(pathname)
    if (direct) return direct
    // An unknown strategy deep link belongs to the running domain and is refused by the
    // page; it never resolves to another strategy.
    return LEAF_BY_KEY.get('strategy-running') as WorkspaceNavigationLeaf
  }

  if (pathname.startsWith('/strategy-research/')) {
    const direct = findByPath(pathname)
    if (direct) return direct
    return LEAF_BY_KEY.get('strategy-research') as WorkspaceNavigationLeaf
  }

  if (pathname === '/strategy-run') return LEAF_BY_KEY.get('strategy-running') as WorkspaceNavigationLeaf
  if (pathname === '/strategy-research') return LEAF_BY_KEY.get('strategy-research') as WorkspaceNavigationLeaf
  if (pathname === '/portfolio-comparison') return LEAF_BY_KEY.get('backtest-portfolio') as WorkspaceNavigationLeaf
  if (pathname === '/portfolios') return LEAF_BY_KEY.get('positions') as WorkspaceNavigationLeaf

  return findByPath(pathname) ?? (LEAF_BY_KEY.get('dashboard') as WorkspaceNavigationLeaf)
}

export function findWorkspaceNavigationLeaf(key: string): WorkspaceNavigationLeaf | undefined {
  return LEAF_BY_KEY.get(key)
}

/**
 * The visible menu keys that have to be open while a leaf is open.
 *
 * The leaf carries its own parents. The user still decides whether a parent stays open:
 * the layout opens a parent once when the route needs it and never re-adds it on every
 * render.
 */
export function workspaceNavigationOpenKeys(leafValue: WorkspaceNavigationLeaf): string[] {
  return [leafValue.menuKey, ...leafValue.parentKeys]
}

/**
 * The labels of the visible groups. A group is a folder in the menu: it is opened and
 * collapsed, it never navigates.
 */
const WORKSPACE_GROUPS: Record<string, string> = {
  'asset-strategy-management': '资产、仓位、策略管理',
  'position-strategy': '仓位策略',
  'strategy-backtest': '策略回测',
  'execution-governance': '执行治理',
}

/**
 * The breadcrumb of a leaf. The names come from the same navigation configuration, so the
 * sidebar, the breadcrumb, the page heading and the workflow map never disagree.
 */
export function workspaceNavigationBreadcrumb(leafValue: WorkspaceNavigationLeaf): { label: string; path: string | null }[] {
  const crumbs: { label: string; path: string | null }[] = []
  for (const parent of leafValue.parentKeys) {
    if (parent === leafValue.menuKey) continue
    const groupLabel = WORKSPACE_GROUPS[parent]
    if (groupLabel) {
      crumbs.push({ label: groupLabel, path: null })
      continue
    }
    const parentLeaf = LEAF_BY_KEY.get(parent)
    if (parentLeaf) crumbs.push({ label: parentLeaf.label, path: parentLeaf.path })
  }
  if (leafValue.menuKey !== leafValue.key) {
    const domain = LEAF_BY_KEY.get(leafValue.menuKey)
    if (domain) crumbs.push({ label: domain.label, path: domain.path })
  }
  crumbs.push({ label: leafValue.label, path: leafValue.path })
  return crumbs
}
