import { Suspense, lazy } from 'react'
import type { FC, ReactNode } from 'react'
import { Alert, Space, Spin } from 'antd'
import { Link, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { Layout } from './components/layout/AppLayout'
import { strategyConflict, strategyLabel } from './navigation/strategyContext'
import { SystemReadinessModal } from './components/system/SystemReadinessModal'
import { isReadOnlyShellPath } from './navigation/readOnlyShell'
import UsIndexResearchPage from './qqq-app-integration/UsIndexResearchPage'
import { isQQQAppIsolation, ResearchScopeNotice } from './qqq-app-integration/isolation'

const Dashboard = lazy(() => import('./pages/Dashboard'))
const Positions = lazy(() => import('./pages/Positions'))
const Transactions = lazy(() => import('./pages/Transactions'))
const Analysis = lazy(() => import('./pages/Analysis'))
const DividendLowVol = lazy(() => import('./pages/DividendLowVol'))
const Backtest = lazy(() => import('./pages/Backtest'))
const Assets = lazy(() => import('./pages/Assets'))
const Operations = lazy(() => import('./pages/Operations'))
const Alerts = lazy(() => import('./pages/Alerts'))
const FundDetail = lazy(() => import('./pages/FundDetail'))
const StockAnalysis = lazy(() => import('./pages/StockAnalysis'))
const DailyReviews = lazy(() => import('./pages/DailyReviews'))
const RelativeRotation = lazy(() => import('./pages/RelativeRotation'))
const InvestmentPolicy = lazy(() => import('./pages/InvestmentPolicy'))
const StrategyWorkspace = lazy(() => import('./pages/StrategyWorkspace'))
const EquityGridResearchResults = lazy(() => import('./pages/EquityGridResearchResults'))
const StrategyPromotion = lazy(() => import('./pages/StrategyPromotion'))
const ResearchHistoryWorkspace = lazy(() => import('./pages/ResearchHistoryWorkspace'))
const StrategyLanding = lazy(() => import('./pages/StrategyLanding'))
const ResearchLanding = lazy(() => import('./pages/StrategyLanding').then((module) => ({ default: module.ResearchLanding })))
const ActualPerformance = lazy(() => import('./pages/ActualPerformance'))
const UserGuide = lazy(() => import('./pages/UserGuide'))

const PageFallback = () => (
  <div className="min-h-[50vh] flex items-center justify-center">
    <Spin size="large" />
  </div>
)

const UnknownStrategyRoute = () => (
  <Alert type="error" showIcon message="未知策略路由" description="该策略没有已注册的版本与研究合同，系统不会回退到其他策略页面。" data-testid="strategy-unknown-route" />
)

const UnknownRoute = () => (
  <div className="fams-page" data-testid="unknown-route-page">
    <Alert
      type="error"
      showIcon
      message="未知路径"
      description="这个地址没有对应的页面。系统不会把你送到其他策略或总览页。"
    />
    <div style={{ marginTop: 12 }}>
      <Space wrap>
        <Link to="/dashboard">回到总览</Link>
        <Link to="/strategy-research">打开策略研究</Link>
        <Link to="/user-guide">打开使用说明</Link>
      </Space>
    </div>
  </div>
)

/**
 * Refuses a deep link whose explicit strategy contradicts the identity of the path.
 *
 * The check happens before the old business page is mounted, so a page of one strategy is
 * never shown under the name of another one.
 */
const StrategyConflictGuard: FC<{ children: ReactNode }> = ({ children }) => {
  const location = useLocation()
  const conflict = strategyConflict(location.pathname, location.search)
  if (!conflict.conflict) return <>{children}</>
  return (
    <div className="fams-page" data-testid="strategy-conflict-guard">
      <Alert
        type="error"
        showIcon
        message="策略与地址冲突"
        description={(
          <span>
            该地址属于 {conflict.implied ? strategyLabel(conflict.implied) : '另一个策略'}，
            而链接要求的是 {conflict.requested}。系统不会把它换成其他策略页面。
          </span>
        )}
      />
    </div>
  )
}

function App() {
  const location = useLocation()
  // The read only paths of this batch never start the old readiness check, so a backend
  // that is still preparing cannot hide the material that is already readable.
  const readOnlyShell = isReadOnlyShellPath(location.pathname, location.search)
  return (
    <>
      {!isQQQAppIsolation() && <SystemReadinessModal enabled={!readOnlyShell} />}
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<Layout />}>
          <Route index element={<Navigate to={isQQQAppIsolation() ? "/research-development" : "/dashboard"} replace />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="user-guide" element={<UserGuide />} />
          <Route path="assets" element={<Assets />} />
          <Route path="positions" element={<Positions />} />
          <Route path="investment-policy" element={<InvestmentPolicy />} />
          <Route path="daily-reviews" element={<DailyReviews />} />
          <Route path="daily-reviews/:reviewId" element={<DailyReviews />} />
          <Route path="fund/:code" element={<FundDetail />} />
          <Route path="stock/:code" element={<StockAnalysis />} />
          <Route path="transactions" element={<Transactions />} />
          <Route path="analysis" element={<Analysis />} />
          <Route path="dividend-low-vol" element={<StrategyConflictGuard><DividendLowVol /></StrategyConflictGuard>} />
          <Route path="relative-rotation" element={<StrategyConflictGuard><RelativeRotation /></StrategyConflictGuard>} />
          <Route path="strategy-run" element={<StrategyLanding mode="run" />} />
          <Route path="strategy-run/portfolio" element={<StrategyConflictGuard><StrategyWorkspace /></StrategyConflictGuard>} />
          <Route path="strategy-run/dividend-low-vol-v3" element={<StrategyConflictGuard><StrategyWorkspace /></StrategyConflictGuard>} />
          <Route path="strategy-run/:strategyId" element={<UnknownStrategyRoute />} />
          <Route path="strategy-research" element={<ResearchLanding />} />
          <Route path="strategy-research/equity-grid" element={<StrategyConflictGuard><EquityGridResearchResults /></StrategyConflictGuard>} />
          <Route path="strategy-research/hk-us" element={<StrategyConflictGuard><StrategyWorkspace /></StrategyConflictGuard>} />
          <Route path="strategy-research/us-index" element={<StrategyConflictGuard><UsIndexResearchPage /></StrategyConflictGuard>} />
          <Route path="strategy-research/history" element={<ResearchHistoryWorkspace />} />
          <Route path="research-development" element={<ResearchScopeNotice />} />
          <Route path="strategy-promotion" element={<StrategyPromotion />} />
          <Route path="alerts" element={<Alerts />} />
          <Route path="operations" element={<Operations />} />
          <Route path="backtest" element={<StrategyConflictGuard><Backtest /></StrategyConflictGuard>} />
          <Route path="actual-performance" element={<ActualPerformance />} />
          <Route path="portfolio-comparison" element={<Navigate to="/backtest?mode=portfolio" replace />} />
          <Route path="portfolios" element={<Navigate to="/positions" replace />} />
          <Route path="*" element={<UnknownRoute />} />
          </Route>
        </Routes>
      </Suspense>
    </>
  )
}

export default App
