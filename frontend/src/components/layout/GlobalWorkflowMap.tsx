import {
  AuditOutlined,
  BankOutlined,
  ExperimentOutlined,
  ExpandAltOutlined,
  FundProjectionScreenOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  WalletOutlined,
} from '@ant-design/icons'
import { Button, Collapse, Segmented, Tooltip } from 'antd'
import type { ReactNode } from 'react'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { resolveWorkspaceNavigation } from '../../navigation/workspaceNavigation'
import { navigationTarget, readWorkspaceContext, strategyMeta } from '../../navigation/strategyContext'

/**
 * The workflow map of the top of the application.
 *
 * Contract: FAMS mainline integration contract v1.1 section 4.
 *
 * The map is the same directed graph as the sidebar, not a second navigation system. It
 * only navigates: it never starts a run, never refreshes a market price and never writes
 * an account.
 *
 * The graph follows the confirmed experience contract:
 *   日常主线：资产管理 → 仓位管理 → 策略配置 → 策略运行 → 执行治理
 *   研究支线：策略研究 → 策略回测 → 资格复核 → 确认配置
 *   反馈关系：执行治理 → 策略回测（复盘与实仓绩效）
 *
 * The real connections, the arrows, the hover / focus / selected relation and the parent
 * width stay. The narrow viewport keeps the relations too: the geometry is measured in
 * every layout instead of being cleared.
 */

type WorkflowNode = {
  key: string
  title: string
  detail: string
  /** The default navigation target. */
  path: string
  area: string
  lane: 'facts' | 'production' | 'research'
  icon: ReactNode
}

type WorkflowEdge = {
  key: string
  from: string
  to: string
  label?: string
  route: 'main' | 'research'
}

type EdgeGeometry = WorkflowEdge & {
  path: string
  labelX: number
  labelY: number
}

const nodes: WorkflowNode[] = [
  { key: 'assets', title: '资产管理', detail: '导入、编辑与价格', path: '/assets', area: 'assets', lane: 'facts', icon: <BankOutlined /> },
  { key: 'positions', title: '仓位管理', detail: '份额、篮子与归属', path: '/positions', area: 'positions', lane: 'facts', icon: <WalletOutlined /> },
  { key: 'investment-policy', title: '策略配置', detail: '政策、参数与版本', path: '/investment-policy', area: 'policy', lane: 'facts', icon: <SettingOutlined /> },
  { key: 'strategy-running', title: '策略运行', detail: '生成可复核建议', path: '/strategy-run', area: 'running', lane: 'production', icon: <FundProjectionScreenOutlined /> },
  { key: 'execution-governance', title: '执行治理', detail: '复盘、记录与告警', path: '/daily-reviews', area: 'governance', lane: 'production', icon: <AuditOutlined /> },
  { key: 'strategy-research', title: '策略研究', detail: '档案、版本与证据', path: '/strategy-research', area: 'research', lane: 'research', icon: <ExperimentOutlined /> },
  { key: 'strategy-backtest', title: '策略回测', detail: '研究、复盘、实仓与历史', path: '/backtest', area: 'backtest', lane: 'research', icon: <FundProjectionScreenOutlined /> },
  { key: 'strategy-promotion', title: '资格复核', detail: '核对资格与阻断', path: '/strategy-promotion', area: 'promotion', lane: 'research', icon: <SafetyCertificateOutlined /> },
]

const edges: WorkflowEdge[] = [
  { key: 'assets-positions', from: 'assets', to: 'positions', route: 'main' },
  { key: 'positions-policy', from: 'positions', to: 'investment-policy', route: 'main' },
  { key: 'policy-running', from: 'investment-policy', to: 'strategy-running', route: 'main' },
  { key: 'running-governance', from: 'strategy-running', to: 'execution-governance', route: 'main' },
  { key: 'positions-research', from: 'positions', to: 'strategy-research', label: '候选策略', route: 'research' },
  { key: 'research-backtest', from: 'strategy-research', to: 'strategy-backtest', route: 'research' },
  { key: 'backtest-promotion', from: 'strategy-backtest', to: 'strategy-promotion', route: 'research' },
  { key: 'promotion-policy', from: 'strategy-promotion', to: 'investment-policy', label: '确认配置', route: 'research' },
  { key: 'governance-backtest', from: 'execution-governance', to: 'strategy-backtest', label: '反馈：复盘 / 实仓', route: 'research' },
]

/** The governance leaves. The governance node keeps the one that is open. */
const GOVERNANCE_PATHS = ['/daily-reviews', '/transactions', '/alerts', '/operations']

const routeNodes = {
  main: ['assets', 'positions', 'investment-policy', 'strategy-running', 'execution-governance'],
  research: ['assets', 'positions', 'strategy-research', 'strategy-backtest', 'strategy-promotion', 'investment-policy', 'strategy-running', 'execution-governance'],
} as const

/** The nodes that belong to the research支线. The configuration is on the daily line. */
const researchOnlyNodes = new Set(['strategy-research', 'strategy-backtest', 'strategy-promotion'])

type Point = { x: number; y: number }

function anchor(rect: DOMRect, side: 'right' | 'left' | 'top' | 'bottom'): Point {
  if (side === 'right') return { x: rect.right, y: rect.top + rect.height / 2 }
  if (side === 'left') return { x: rect.left, y: rect.top + rect.height / 2 }
  if (side === 'bottom') return { x: rect.left + rect.width / 2, y: rect.bottom }
  return { x: rect.left + rect.width / 2, y: rect.top }
}

/**
 * The orthogonal connector. It follows the dominant direction between the two nodes, so
 * the same edge stays readable in the wide and in the narrow layout.
 */
function orthogonalPath(from: Point, to: Point, vertical: boolean): string {
  if (vertical) {
    const middle = (from.y + to.y) / 2
    return `M ${from.x} ${from.y} V ${middle} H ${to.x} V ${to.y}`
  }
  const middle = (from.x + to.x) / 2
  return `M ${from.x} ${from.y} H ${middle} V ${to.y} H ${to.x}`
}

export function GlobalWorkflowMap() {
  const location = useLocation()
  const navigate = useNavigate()
  const active = resolveWorkspaceNavigation(location.pathname, location.search)
  // Only the most specific node is selected. The qualification review wins over its
  // research parent, and the four backtest views belong to the backtest node.
  const activeNode = active.mapNode || null
  const [focusedRoute, setFocusedRoute] = useState<'all' | 'main' | 'research'>('all')
  const [hoveredNode, setHoveredNode] = useState<string | null>(null)
  const [geometry, setGeometry] = useState<EdgeGeometry[]>([])
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 })
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const nodeRefs = useRef<Record<string, HTMLElement | null>>({})

  /**
   * The navigation target of a node.
   *
   * A node without an applicable strategy goes to the selection page. The map never
   * guesses a strategy and never starts a task.
   */
  const context = useMemo(() => readWorkspaceContext(location.search), [location.search])
  const selectedStrategy = useMemo(() => strategyMeta(context.strategyKey), [context.strategyKey])
  /**
   * The navigation target of a node.
   *
   * A node without an applicable strategy goes to the selection page. The map never
   * guesses a strategy and never starts a task. Every target keeps the part of the
   * current context that applies to it.
   */
  const targetOf = useCallback((key: string): string => {
    if (key === 'strategy-running') {
      return navigationTarget(selectedStrategy?.runPath ?? '/strategy-run', context)
    }
    if (key === 'strategy-research') {
      return navigationTarget(
        selectedStrategy?.researchPath ?? selectedStrategy?.archivePath ?? '/strategy-research',
        context,
      )
    }
    if (key === 'execution-governance') {
      // The governance node keeps the record or the list that is currently open.
      const current = location.pathname
      if (GOVERNANCE_PATHS.some((item) => current === item || current.startsWith(`${item}/`))) {
        return navigationTarget(current, context)
      }
      return navigationTarget('/daily-reviews', context)
    }
    const node = nodes.find((item) => item.key === key)
    return navigationTarget(node?.path ?? '/dashboard', context)
  }, [selectedStrategy, context, location.pathname])

  const measure = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const root = canvas.getBoundingClientRect()
    // The narrow layout is a single column. Its relations are drawn in a left rail so
    // that every connection and every arrow stays visible; the geometry is never cleared.
    const compact = window.matchMedia('(max-width: 760px)').matches
    const rail = 16
    setCanvasSize({ width: root.width, height: root.height })
    setGeometry(edges.flatMap((edge) => {
      const fromNode = nodeRefs.current[edge.from]
      const toNode = nodeRefs.current[edge.to]
      if (!fromNode || !toNode) return []
      const fromRect = fromNode.getBoundingClientRect()
      const toRect = toNode.getBoundingClientRect()
      const fromCenter = { x: fromRect.left - root.left + fromRect.width / 2, y: fromRect.top - root.top + fromRect.height / 2 }
      const toCenter = { x: toRect.left - root.left + toRect.width / 2, y: toRect.top - root.top + toRect.height / 2 }
      if (compact) {
        const fromLeft = fromRect.left - root.left
        const toLeft = toRect.left - root.left
        return [{
          ...edge,
          path: `M ${fromLeft} ${fromCenter.y} H ${rail} V ${toCenter.y} H ${toLeft}`,
          labelX: rail,
          labelY: (fromCenter.y + toCenter.y) / 2,
        }]
      }
      const dx = toCenter.x - fromCenter.x
      const dy = toCenter.y - fromCenter.y
      const vertical = Math.abs(dy) >= Math.abs(dx)
      const fromSide = vertical ? (dy >= 0 ? 'bottom' : 'top') : (dx >= 0 ? 'right' : 'left')
      const toSide = vertical ? (dy >= 0 ? 'top' : 'bottom') : (dx >= 0 ? 'left' : 'right')
      const from = anchor(fromRect, fromSide)
      const to = anchor(toRect, toSide)
      return [{
        ...edge,
        path: orthogonalPath(
          { x: from.x - root.left, y: from.y - root.top },
          { x: to.x - root.left, y: to.y - root.top },
          vertical,
        ),
        labelX: (from.x + to.x) / 2 - root.left,
        labelY: (from.y + to.y) / 2 - root.top,
      }]
    }))
  }, [])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    Object.values(nodeRefs.current).forEach((node) => node && observer.observe(node))
    measure()
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [measure])

  const tracedNodes = useMemo(() => {
    const focus = hoveredNode || activeNode
    if (!focus) return new Set<string>()
    const route = researchOnlyNodes.has(focus) ? routeNodes.research : routeNodes.main
    const index = (route as readonly string[]).indexOf(focus)
    return new Set(index >= 0 ? (route as readonly string[]).slice(0, index + 1) : [focus])
  }, [activeNode, hoveredNode])

  const isEdgeEmphasized = (edge: WorkflowEdge) => {
    if (focusedRoute !== 'all') return edge.route === focusedRoute
    return tracedNodes.has(edge.from) && tracedNodes.has(edge.to)
  }

  return (
    <div data-testid="global-workflow-map" className="relative z-[19] border-b border-slate-200 bg-[#f4f7fb]/95 px-4 py-2 backdrop-blur md:sticky md:top-14 md:px-6">
      <Collapse
        className="fams-global-flow w-full"
        size="small"
        defaultActiveKey={window.localStorage.getItem('fams.globalWorkflow.collapsed') === 'true' ? [] : ['flow']}
        onChange={(keys) => window.localStorage.setItem('fams.globalWorkflow.collapsed', String(!keys.includes('flow')))}
        items={[{
          key: 'flow',
          label: <span className="fams-global-flow-heading">工作流程 <span>当前：{active.label}</span></span>,
          extra: (
            <Tooltip title="打开可缩放、可聚焦的完整流程图">
              <Button
                type="text"
                size="small"
                icon={<ExpandAltOutlined />}
                aria-label="查看投资工作流完整图"
                onClick={(event) => {
                  event.stopPropagation()
                  window.open('/diagrams/fams-investment-workflow.html', '_blank', 'noopener,noreferrer')
                }}
              />
            </Tooltip>
          ),
          children: (
            <section aria-label="工作流程有向流程图">
              <div className="fams-workflow-toolbar">
                <Segmented
                  size="small"
                  value={focusedRoute}
                  onChange={(value) => setFocusedRoute(value as 'all' | 'main' | 'research')}
                  options={[
                    { label: '全部流程', value: 'all' },
                    { label: '日常使用', value: 'main' },
                    { label: '研究验证', value: 'research' },
                  ]}
                />
                <div className="fams-workflow-legend" aria-label="流程图图例">
                  <span><i className="is-main" />日常使用</span>
                  <span><i className="is-research" />研究验证</span>
                </div>
              </div>
              <div ref={canvasRef} className={`fams-workflow-dag is-focus-${focusedRoute}`}>
                <div className="fams-workflow-lane fams-workflow-lane-main"><span>日常主线</span></div>
                <div className="fams-workflow-lane fams-workflow-lane-research"><span>研究支线</span></div>
                {geometry.length > 0 && (
                  <svg className="fams-workflow-dag-lines" viewBox={`0 0 ${canvasSize.width} ${canvasSize.height}`} aria-hidden="true">
                    <defs>
                      <marker id="fams-flow-arrow-main" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" /></marker>
                      <marker id="fams-flow-arrow-research" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" /></marker>
                      <marker id="fams-flow-arrow-active" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" /></marker>
                    </defs>
                    {geometry.map((edge) => {
                      const emphasized = isEdgeEmphasized(edge)
                      const muted = focusedRoute !== 'all' && edge.route !== focusedRoute
                      return (
                        <g key={edge.key} data-flow-edge={edge.key} className={`${edge.route} ${emphasized ? 'is-emphasized' : ''} ${muted ? 'is-muted' : ''}`}>
                          <path className="fams-workflow-edge-hit" d={edge.path} />
                          <path className="fams-workflow-edge" d={edge.path} />
                          {edge.label && (
                            <g className="fams-workflow-edge-label" transform={`translate(${edge.labelX} ${edge.labelY})`}>
                              <rect x="-52" y="-10" width="104" height="20" rx="4" />
                              <text textAnchor="middle" dominantBaseline="central">{edge.label}</text>
                            </g>
                          )}
                        </g>
                      )
                    })}
                  </svg>
                )}
                {nodes.map((node) => {
                  const activeNodeState = node.key === activeNode
                  const traced = tracedNodes.has(node.key)
                  const muted = focusedRoute !== 'all' && !(routeNodes[focusedRoute] as readonly string[]).includes(node.key)
                  return (
                    <Tooltip key={node.key} title={`${node.title}：${node.detail}`} mouseEnterDelay={0.35}>
                      <Button
                        ref={(element) => { nodeRefs.current[node.key] = element }}
                        aria-current={activeNodeState ? 'page' : undefined}
                        data-flow-node={node.key}
                        onMouseEnter={() => setHoveredNode(node.key)}
                        onMouseLeave={() => setHoveredNode(null)}
                        onFocus={() => setHoveredNode(node.key)}
                        onBlur={() => setHoveredNode(null)}
                        onClick={() => navigate(targetOf(node.key))}
                        className={`fams-global-flow-node lane-${node.lane} ${activeNodeState ? 'is-active' : ''} ${traced ? 'is-traced' : ''} ${muted ? 'is-muted' : ''}`}
                        style={{ gridArea: node.area }}
                      >
                        <span className="fams-global-flow-icon">{node.icon}</span>
                        <span className="min-w-0"><span className="fams-global-flow-title">{node.title}</span><span className="fams-global-flow-detail">{node.detail}</span></span>
                      </Button>
                    </Tooltip>
                  )
                })}
              </div>
            </section>
          ),
        }]}
      />
    </div>
  )
}
