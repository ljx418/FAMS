/**
 * Thin preview shell for the G1 read-only research workspace candidate.
 *
 * It reuses the real workspace navigation data (`workspaceNavigationItems`, the leaves and the
 * URL resolution) but deliberately does NOT load AppLayout, SystemReadinessModal, ChatBox, the
 * business alert polling or the QQQ isolation shell, and it never proxies to a normal FAMS
 * service. Menu entries that belong to the normal application stay visible and report that
 * this isolated candidate did not mount them.
 */

import React from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { Alert, ConfigProvider, Menu, Tag } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import {
  findWorkspaceNavigationLeaf,
  resolveWorkspaceNavigation,
  workspaceNavigationItems,
} from '../navigation/workspaceNavigation'
import ResearchHistoryWorkspace from '../pages/ResearchHistoryWorkspace'
import type { ResearchHistoryStrategyKey } from '../services/researchHistoryService'
import '../index.css'
import './g1-preview.css'

const G1_WORKSPACE_PATH = '/strategy-research/history'

/**
 * The leaves this isolated candidate does mount. The alias leaves are resolved through the
 * shared navigation resolution, so an alias is never sent to the "not mounted" notice.
 */
const MOUNTED_LEAVES: Record<string, ResearchHistoryStrategyKey> = {
  'strategy-research-history': 'permanent_portfolio',
  'backtest-permanent-history': 'permanent_portfolio',
  'backtest-industry-etf-history': 'industry_etf_rotation_cn',
}

function NotMountedNotice() {
  const location = useLocation()
  const attempted = new URLSearchParams(location.search).get('path') ?? location.pathname
  return (
    <div className="g1p-not-mounted" data-testid="g1-preview-not-mounted">
      <Alert
        type="info"
        showIcon
        message="此隔离候选未挂载"
        description={`${attempted} 属于正常 FAMS 工作负载。本次 G1 只读候选没有挂载它，不会回退到其他页面，也不代表正常主应用的完整验收。`}
      />
      <p className="g1p-not-mounted-hint">
        本候选只提供只读研究历史工作台：
        <Link to={G1_WORKSPACE_PATH}>策略研究历史</Link>
      </p>
    </div>
  )
}

/** Routes that this candidate mounts are decided by the shared navigation resolution. */
function ResolvedRoute() {
  const location = useLocation()
  const leaf = resolveWorkspaceNavigation(location.pathname, location.search)
  const strategy = MOUNTED_LEAVES[leaf?.key ?? '']
  if (strategy) return <ResearchHistoryWorkspace initialStrategy={strategy} />
  return <NotMountedNotice />
}

function Shell() {
  const navigate = useNavigate()
  const location = useLocation()
  const activeKey = resolveWorkspaceNavigation(location.pathname, location.search)?.key ?? 'dashboard'

  return (
    <div className="g1p-shell">
      <header className="g1p-topbar">
        <div className="g1p-topbar-left">
          <span className="g1p-brand">FAMS</span>
          <span className="g1p-topbar-title">统一只读研究工作台</span>
        </div>
        <Tag color="blue">G1 隔离候选预览 · 仅挂载只读历史工作台</Tag>
      </header>
      <div className="g1p-body">
        <nav className="g1p-nav" aria-label="工作台导航">
          <Menu
            mode="inline"
            items={workspaceNavigationItems}
            selectedKeys={[activeKey]}
            onClick={({ key }) => {
              const leaf = findWorkspaceNavigationLeaf(String(key))
              if (!leaf) {
                navigate(`/not-mounted?path=${encodeURIComponent(String(key))}`)
                return
              }
              if (MOUNTED_LEAVES[leaf.key]) {
                navigate(leaf.path)
                return
              }
              navigate(`/not-mounted?path=${encodeURIComponent(leaf.path)}`)
            }}
          />
        </nav>
        <main className="g1p-main">
          <Routes>
            <Route path="/" element={<Navigate to={G1_WORKSPACE_PATH} replace />} />
            <Route path="/strategy-research/history" element={<ResolvedRoute />} />
            <Route path="/backtest" element={<ResolvedRoute />} />
            <Route path="/not-mounted" element={<NotMountedNotice />} />
            <Route path="*" element={<NotMountedNotice />} />
          </Routes>
        </main>
      </div>
    </div>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('preview root element is missing')
createRoot(container).render(
  <React.StrictMode>
    <ConfigProvider locale={zhCN} theme={{ token: { colorPrimary: '#1d4ed8', borderRadius: 6, fontSize: 14 } }}>
      <BrowserRouter>
        <Shell />
      </BrowserRouter>
    </ConfigProvider>
  </React.StrictMode>,
)
