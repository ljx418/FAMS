import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Outlet } from 'react-router-dom'
import { Breadcrumb, Button, Drawer, Layout as AntLayout, Menu, notification } from 'antd'
import { ApiOutlined, MenuOutlined, QuestionCircleOutlined } from '@ant-design/icons'
import { useNavigate, useLocation } from 'react-router-dom'
import { FamsChatBox } from '../chat/FamsChatBox'
import { API_BASE } from '../../config/api'
import { businessGlossary } from '../../content/businessGlossary'
import {
  findWorkspaceNavigationLeaf,
  resolveWorkspaceNavigation,
  workspaceNavigationBreadcrumb,
  workspaceNavigationItems,
  workspaceNavigationOpenKeys,
} from '../../navigation/workspaceNavigation'
import { isReadOnlyShellPath } from '../../navigation/readOnlyShell'
import { navigationTarget, readWorkspaceContext } from '../../navigation/strategyContext'
import { ServiceControlMenu } from '../system/ServiceControlMenu'
import { GlobalWorkflowMap } from './GlobalWorkflowMap'
import GlobalRequestProgress from '../common/GlobalRequestProgress'
import { isQQQAppIsolation, isQQQAppPath, ResearchScopeNotice } from '../../qqq-app-integration/isolation'

const { Sider, Content } = AntLayout

/**
 * The application shell.
 *
 * Contract: FAMS mainline integration contract v1.1 section 4.
 *
 * The shell owns the navigation, the breadcrumb, the workflow map and the service control
 * entry. It never starts a task: the workflow map only navigates and the service control
 * is mounted after the user asked for it, so a read only page never polls the controller.
 */

function readStoredOpenKeys(): string[] {
  try {
    const raw = window.localStorage.getItem('fams.navigation.openKeys.v3')
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function ServiceControlEntry({ compact }: { compact: boolean }) {
  const [mounted, setMounted] = useState(false)
  return mounted ? <ServiceControlMenu compact={compact} /> : (
    <Button icon={<ApiOutlined />} data-testid="service-control-lazy-trigger" onClick={() => setMounted(true)}>
      服务控制
    </Button>
  )
}

export function Layout() {
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [glossaryOpen, setGlossaryOpen] = useState(false)
  const [notificationApi, notificationContext] = notification.useNotification({ maxCount: 1 })
  const notifiedReminderIds = useRef(new Set<string>())
  const navigate = useNavigate()
  const location = useLocation()
  const activeNavigation = useMemo(
    () => resolveWorkspaceNavigation(location.pathname, location.search),
    [location.pathname, location.search],
  )
  const [openKeys, setOpenKeys] = useState<string[]>(readStoredOpenKeys)

  const requiredOpenKeys = useMemo(
    () => workspaceNavigationOpenKeys(activeNavigation),
    [activeNavigation],
  )
  const requiredSignature = requiredOpenKeys.join('|')
  const appliedSignatureRef = useRef<string>('')

  // The parent of the current route is opened once when the route needs it. The user
  // still decides to keep a parent open: the parent is never re-added on every render,
  // so a folder can be closed again.
  useEffect(() => {
    if (appliedSignatureRef.current === requiredSignature) return
    appliedSignatureRef.current = requiredSignature
    setOpenKeys((keys) => Array.from(new Set([...keys, ...requiredOpenKeys])))
  }, [requiredSignature, requiredOpenKeys])

  const selectedKey = activeNavigation.menuKey
  const currentLabel = activeNavigation.label
  const breadcrumbItems = useMemo(
    () => workspaceNavigationBreadcrumb(activeNavigation),
    [activeNavigation],
  )
  const readOnlyShell = isReadOnlyShellPath(location.pathname, location.search)
  /**
   * The travelling context of the current route. Every navigation carries the part of it
   * that applies to the target, so the scope survives the menu, the workflow map, the
   * breadcrumb and the browser history.
   */
  const workspaceContext = useMemo(
    () => readWorkspaceContext(location.search),
    [location.search],
  )

  const [compactHeader, setCompactHeader] = useState(() => window.matchMedia('(max-width: 767px)').matches)
  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)')
    const update = () => setCompactHeader(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  const handleNavigate = (key: string) => {
    const leaf = findWorkspaceNavigationLeaf(key)
    if (!leaf) return
    navigate(navigationTarget(leaf.path, workspaceContext))
    setMobileNavOpen(false)
  }
  const handleOpenChange = (keys: string[]) => {
    setOpenKeys(keys)
    try {
      window.localStorage.setItem('fams.navigation.openKeys.v3', JSON.stringify(keys))
    } catch {
      // a browser that refuses local storage simply loses the preference
    }
  }
  useEffect(() => {
    if (isQQQAppIsolation()) return
    if (readOnlyShell) return
    let cancelled = false
    let inFlight: AbortController | null = null
    const storageKey = 'fams.brokerReviewReminder.seen.v1'
    try {
      notifiedReminderIds.current = new Set(JSON.parse(window.localStorage.getItem(storageKey) || '[]'))
    } catch {
      notifiedReminderIds.current = new Set()
    }
    const poll = async () => {
      try {
        inFlight?.abort()
        const controller = new AbortController()
        inFlight = controller
        const response = await fetch(`${API_BASE}/api/v1/alerts/unread?userId=default&limit=30`, {
          signal: controller.signal,
        })
        if (!response.ok || cancelled) return
        const alerts = await response.json() as Array<{ id: string; title: string; message: string }>
        const reminders = alerts.filter((item) => item.title.startsWith('[券商复盘提醒]'))
        const newestUnseen = reminders.find((item) => !notifiedReminderIds.current.has(item.id))
        if (!newestUnseen) return

        for (const reminder of reminders) notifiedReminderIds.current.add(reminder.id)
        const kept = [...notifiedReminderIds.current].slice(-40)
        notifiedReminderIds.current = new Set(kept)
        window.localStorage.setItem(storageKey, JSON.stringify(kept))
        notificationApi.info({
          key: 'broker-review-reminder',
          message: '券商波动交易复盘提醒',
          description: newestUnseen.message,
          duration: 0,
          actions: <Button type="primary" size="small" onClick={() => navigate('/daily-reviews')}>进入每日复盘</Button>,
        })
        if ('Notification' in window && window.Notification.permission === 'granted') {
          new window.Notification('FAMS 券商复盘提醒', { body: newestUnseen.message, tag: newestUnseen.id })
        }
        window.dispatchEvent(new CustomEvent('fams:broker-review-reminder', { detail: newestUnseen }))
      } catch {
        // 后端暂不可用时保持静默，下一个轮询周期会重试。
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 60_000)
    return () => {
      cancelled = true
      inFlight?.abort()
      window.clearInterval(timer)
    }
  }, [navigate, notificationApi, readOnlyShell])
  const navigationMenu = (
    <nav aria-label="FAMS 主导航">
      <Menu
        mode="inline"
        selectedKeys={[selectedKey]}
        openKeys={openKeys}
        items={workspaceNavigationItems}
        onClick={({ key }) => handleNavigate(String(key))}
        onOpenChange={(keys) => handleOpenChange(keys.map(String))}
        className="bg-transparent border-0 mt-2"
        theme="light"
      />
    </nav>
  )

  const serviceControl = (compact: boolean) => !isQQQAppIsolation() && compact === compactHeader && (
    <ServiceControlEntry key={location.key} compact={compact} />
  )

  return (
    <AntLayout className="min-h-screen min-w-0">
      <GlobalRequestProgress />
      {notificationContext}
      <Sider
        width={248}
        breakpoint="md"
        collapsedWidth={0}
        trigger={null}
        className="border-r border-slate-200 bg-white"
        theme="light"
      >
        <div className="flex h-16 items-center justify-center border-b border-slate-200">
          <span className="text-lg font-bold text-slate-950">FAMS</span>
        </div>
        {navigationMenu}
        <div className="border-t border-slate-200 p-3">
          <Button block icon={<QuestionCircleOutlined />} onClick={() => setGlossaryOpen(true)}>
            业务术语表
          </Button>
        </div>
      </Sider>
      <AntLayout className="min-w-0 bg-[#f4f7fb]">
        <header className="sticky top-0 z-20 hidden h-14 items-center justify-between border-b border-slate-200 bg-white/95 px-6 md:flex">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-slate-950">{currentLabel}</div>
            <Breadcrumb
              className="fams-breadcrumb"
              items={breadcrumbItems.map((item) => ({
                title: item.path
                  ? <Link to={navigationTarget(item.path, workspaceContext)}>{item.label}</Link>
                  : item.label,
              }))}
            />
          </div>
          {serviceControl(false)}
        </header>
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-slate-200 bg-white/95 px-4 md:hidden">
          <Button
            type="text"
            icon={<MenuOutlined />}
            aria-label="打开导航菜单"
            onClick={() => setMobileNavOpen(true)}
            className="text-slate-950"
          />
          <div className="min-w-0 text-center">
            <div className="text-sm font-semibold text-slate-950">{currentLabel}</div>
            <div className="text-[11px] text-slate-500">研究与组合管理</div>
          </div>
          {serviceControl(true)}
        </header>
        <Drawer
          title="FAMS 导航"
          placement="left"
          open={mobileNavOpen}
          onClose={() => setMobileNavOpen(false)}
          width={280}
          styles={{ body: { padding: 0, background: '#ffffff' }, header: { background: '#ffffff', borderBottomColor: '#e2e8f0' } }}
        >
          {navigationMenu}
        </Drawer>
        <Drawer
          title="业务术语表"
          placement="right"
          open={glossaryOpen}
          onClose={() => setGlossaryOpen(false)}
          width={380}
        >
          <div className="space-y-3">
            {Object.entries(businessGlossary).map(([id, item]) => (
              <section key={id} className="border-b border-slate-200 pb-3">
                <h2 className="m-0 text-sm font-semibold text-slate-950">{item.label}</h2>
                <p className="mb-0 mt-1 text-sm leading-6 text-slate-600">{item.explanation}</p>
              </section>
            ))}
          </div>
        </Drawer>
        {!isQQQAppIsolation() && <GlobalWorkflowMap />}
        <Content className="fams-content min-w-0 overflow-x-clip p-4 md:p-6">
          {isQQQAppIsolation() && !isQQQAppPath(location.pathname) ? <ResearchScopeNotice /> : <Outlet />}
        </Content>
        {!isQQQAppIsolation() && !readOnlyShell && <FamsChatBox />}
      </AntLayout>
    </AntLayout>
  )
}
