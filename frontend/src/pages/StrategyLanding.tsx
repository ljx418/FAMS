import React, { lazy, Suspense, useMemo } from 'react'
import { Alert, Button, Card, Space, Spin, Tag, Tooltip } from 'antd'
import {
  ExperimentOutlined,
  HistoryOutlined,
  PlayCircleOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  STRATEGY_CATALOG,
  navigationTarget,
  readStrategyParam,
  readWorkspaceContext,
  workspaceStrategyReference,
  type StrategyMeta,
} from '../navigation/strategyContext'

/**
 * The in-page strategy selection of the running and the research domain.
 *
 * Contract: FAMS mainline integration contract v1.1 sections 4 and 4.1 and the R1
 * addendum.
 *
 * The five strategies are selectable inside the page. The first visit without a strategy
 * shows the directory; it never sends the user to the ETF rotation, the dividend strategy
 * or the portfolio backtest by default. An unknown or conflicting strategy value is
 * refused explicitly instead of being resolved to another strategy.
 *
 * The research home shows the real accepted G1 catalogue. It does not write a second,
 * static copy of the archives. The old modules and the advanced qualification entry stay
 * reachable from the same page.
 *
 * The page only navigates. It never starts a run, never refreshes a market price and
 * never writes an account.
 */

const ResearchHistoryWorkspace = lazy(() => import('./ResearchHistoryWorkspace'))

type StrategyLandingProps = {
  mode: 'run' | 'research'
}

const ADVICE_LABEL: Record<'run' | 'research', string> = {
  run: '运行入口',
  research: '当前研究入口',
}

function StrategyEntry({
  meta,
  mode,
  onOpen,
}: {
  meta: StrategyMeta
  mode: 'run' | 'research'
  onOpen: (path: string) => void
}) {
  const target = mode === 'run' ? meta.runPath : meta.researchPath ?? meta.archivePath
  const targetLabel = mode === 'run'
    ? '打开运行页'
    : meta.researchPath
      ? '打开研究入口'
      : '打开研究档案'

  return (
    <Card
      className="fams-card"
      data-testid="strategy-landing-entry"
      data-strategy-key={meta.key}
      title={(
        <span className="fams-card-title">{meta.productName}</span>
      )}
      extra={<span className="fams-caption">{meta.accountLabel}</span>}
    >
      <div className="fams-body-text" style={{ minHeight: 48 }}>{meta.capability}</div>
      <div style={{ marginTop: 12 }}>
        <Space size={6} wrap>
          <Tag>{meta.runPath ? '有运行入口' : '暂无运行入口'}</Tag>
          <Tag color="blue">档案与证据</Tag>
        </Space>
      </div>
      <div style={{ marginTop: 14 }}>
        <Space size={8} wrap>
          {target ? (
            <Button
              type="primary"
              icon={mode === 'run' ? <PlayCircleOutlined /> : <ExperimentOutlined />}
              data-testid="strategy-landing-open"
              onClick={() => onOpen(target)}
            >
              {targetLabel}
            </Button>
          ) : (
            <Tooltip title="该策略当前没有可用的入口；系统不会把它送到别的策略页面。">
              <Button disabled icon={<PlayCircleOutlined />} data-testid="strategy-landing-open-disabled">
                {ADVICE_LABEL[mode]}
              </Button>
            </Tooltip>
          )}
          <Button
            icon={<HistoryOutlined />}
            data-testid="strategy-landing-archive"
            onClick={() => onOpen(meta.archivePath)}
          >
            查看档案与证据
          </Button>
        </Space>
      </div>
    </Card>
  )
}

/**
 * The old modules and the advanced qualification entry.
 *
 * They are old versions and a research stage. They stay reachable and they keep their
 * own identity: entering them is not a read of an admitted report and it does not raise
 * the qualification of a strategy.
 */
const OLD_RESEARCH_ENTRIES = [
  {
    key: 'hk-us',
    title: '港美股组合（旧版模块）',
    description: '原有的港美股组合视图。它是旧模块，未桥接为当前 QQQ 策略的身份。',
    path: '/strategy-research/hk-us',
  },
  {
    key: 'us-index',
    title: 'QQQ美股指数策略（原隔离入口）',
    description: '原来的 QQQ 隔离研究入口与插件保持不变；进入它不等于读取了准入报告。',
    path: '/strategy-research/us-index',
  },
  {
    key: 'equity-grid',
    title: 'A股龙头个股网格（旧版结果）',
    description: '旧版网格结果，明确标识为旧版；正式研究未准入，不产生选股或行情结果。',
    path: '/strategy-research/equity-grid',
  },
]

const StrategyLanding: React.FC<StrategyLandingProps> = ({ mode }) => {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()

  const rawStrategy = readStrategyParam(searchParams.toString())
  const reference = useMemo(() => workspaceStrategyReference(rawStrategy), [rawStrategy])
  const context = useMemo(() => readWorkspaceContext(searchParams.toString()), [searchParams])

  const title = mode === 'run' ? '策略运行' : '策略研究'
  const subtitle = mode === 'run'
    ? '先选择要运行的策略。页面只做导航，不会自动启动任务，也不会替你选择账户。'
    : '先选择要研究的策略。研究资格与可运行资格分开：可见不等于可运行。'

  const open = (path: string) => {
    navigate(navigationTarget(path, context))
  }

  const select = (key: string) => {
    const next = new URLSearchParams(searchParams)
    next.set('strategy', key)
    next.delete('version')
    next.delete('scenario')
    setSearchParams(next)
  }

  return (
    <div className="fams-page" data-testid="strategy-landing" data-mode={mode}>
      <header style={{ marginBottom: 16 }}>
        <div className="fams-eyebrow">
          {mode === 'run' ? <SafetyCertificateOutlined /> : <ExperimentOutlined />} 仓位策略 / {title}
        </div>
        <h1 className="fams-page-title" style={{ margin: '10px 0 6px' }}>{title}</h1>
        <p className="fams-body-text" style={{ margin: 0 }}>{subtitle}</p>
      </header>

      {reference.raw !== null && !reference.known ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message="未知策略"
          description={`strategy=${reference.raw} 未在五策略目录中登记。系统不会回退到其他策略，请重新选择。`}
          data-testid="strategy-landing-unknown-strategy"
        />
      ) : null}

      {reference.known && reference.meta ? (
        <div style={{ marginBottom: 18 }}>
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div className="fams-caption">
              当前选择：{reference.meta.productName}
              {reference.alias ? '（旧别名已明确对应）' : ''}
            </div>
            <Button onClick={() => { const next = new URLSearchParams(searchParams); next.delete('strategy'); setSearchParams(next) }}>
              重新选择策略
            </Button>
          </Space>
        </div>
      ) : null}

      <div
        style={{
          display: 'grid',
          gap: 12,
          gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
        }}
      >
        {STRATEGY_CATALOG.map((meta) => (
          <div key={meta.key} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <StrategyEntry meta={meta} mode={mode} onOpen={open} />
            <Button
              size="small"
              data-testid="strategy-landing-select"
              data-strategy-key={meta.key}
              onClick={() => select(meta.key)}
              disabled={reference.key === meta.key}
            >
              选为当前策略
            </Button>
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * The research home.
 *
 * The body is the real accepted G1 catalogue, so the research home and the research
 * archive are one and the same reader. The old modules and the advanced qualification
 * entry stay reachable beside it.
 */
const ResearchLanding: React.FC = () => {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const context = useMemo(() => readWorkspaceContext(searchParams.toString()), [searchParams])

  return (
    <div className="fams-page" data-testid="research-landing">
      <header style={{ marginBottom: 16 }}>
        <div className="fams-eyebrow"><ExperimentOutlined /> 仓位策略 / 策略研究</div>
        <h1 className="fams-page-title" style={{ margin: '10px 0 6px' }}>策略研究</h1>
        <p className="fams-body-text" style={{ margin: 0 }}>
          五策略档案与证据在这里读取。首次进入显示目录，不会默认打开某个策略；
          没有准入逐点源的策略不画线，也不因此取得任何资格。
        </p>
      </header>

      <section style={{ marginBottom: 18 }}>
        <h2 className="fams-section-title">旧版模块与高级资格入口</h2>
        <p className="fams-body-text">
          这些入口保持原来的身份与能力限制。进入它们不等于读取了准入报告，也不改变任何策略资格。
        </p>
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
          {OLD_RESEARCH_ENTRIES.map((entry) => (
            <Card key={entry.key} className="fams-card" data-testid="research-landing-old-entry" data-entry={entry.key}>
              <div className="fams-card-title">{entry.title}</div>
              <p className="fams-body-text">{entry.description}</p>
              <Button
                data-testid="research-landing-old-open"
                data-entry={entry.key}
                onClick={() => navigate(navigationTarget(entry.path, context))}
              >
                打开
              </Button>
            </Card>
          ))}
          <Card className="fams-card" data-testid="research-landing-old-entry" data-entry="promotion">
            <div className="fams-card-title">策略晋升复核（高级入口）</div>
            <p className="fams-body-text">研究支线的高级资格入口，保留原直链与原资格门槛。</p>
            <Button
              data-testid="research-landing-old-open"
              data-entry="promotion"
              onClick={() => navigate(navigationTarget('/strategy-promotion', context))}
            >
              打开
            </Button>
          </Card>
        </div>
      </section>

      <section>
        <h2 className="fams-section-title">策略档案与证据</h2>
        <Suspense fallback={<div style={{ padding: '32px 0', textAlign: 'center' }}><Spin /></div>}>
          <ResearchHistoryWorkspace />
        </Suspense>
      </section>
    </div>
  )
}

export default StrategyLanding
export { ResearchLanding }
