import { CheckCircleOutlined, LoadingOutlined, ReloadOutlined, WarningOutlined } from '@ant-design/icons'
import { Alert, Button, Modal, Space, Tag } from 'antd'
import { useCallback, useEffect, useRef, useState } from 'react'
import { API_BASE } from '../../config/api'

type HealthState = 'checking' | 'ready' | 'degraded' | 'waiting'

type HealthPayload = {
  status?: string
  database?: string
  operations?: {
    runningOperations?: number
    queuedOperations?: number
  }
}

const POLL_INTERVAL_MS = 1_000
const MODAL_DELAY_MS = 600
/** After this many seconds the user may browse the application while the check runs. */
const BROWSE_AFTER_SECONDS = 8

/**
 * The global readiness check.
 *
 * Contract: FAMS mainline integration contract v1.1 section 4 and the R1 addendum.
 *
 * The check is a background state, never a gate:
 *  - it is bound to one start of the application. It does not restart on every route
 *    change and it does not reopen the modal once the user dismissed it;
 *  - only one health request is in flight. Switching the mode or an explicit retry aborts
 *    the previous one;
 *  - the read only paths of this batch switch it off, so they never start the old health
 *    request and are never covered by the modal;
 *  - every timer is cleared when the check succeeds and when the component leaves.
 */
export function SystemReadinessModal({ enabled = true }: { enabled?: boolean }) {
  const [visible, setVisible] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [state, setState] = useState<HealthState>('checking')
  const [health, setHealth] = useState<HealthPayload | null>(null)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const startedAt = useRef(Date.now())
  const modalTimer = useRef<number | null>(null)
  const readyTimer = useRef<number | null>(null)
  const elapsedTimer = useRef<number | null>(null)
  const pollTimer = useRef<number | null>(null)
  const inFlight = useRef<AbortController | null>(null)
  const completed = useRef(false)
  /** The current mode. The callback reads it without capturing a stale value. */
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled

  const clearTimers = useCallback(() => {
    if (modalTimer.current !== null) { window.clearTimeout(modalTimer.current); modalTimer.current = null }
    if (readyTimer.current !== null) { window.clearTimeout(readyTimer.current); readyTimer.current = null }
    if (elapsedTimer.current !== null) { window.clearInterval(elapsedTimer.current); elapsedTimer.current = null }
    if (pollTimer.current !== null) { window.clearInterval(pollTimer.current); pollTimer.current = null }
  }, [])

  const abortInFlight = useCallback(() => {
    inFlight.current?.abort()
    inFlight.current = null
  }, [])

  const checkHealth = useCallback(async () => {
    if (completed.current) return
    if (!enabledRef.current) return
    // One health request at a time. A second call does not start another one.
    if (inFlight.current) return
    const controller = new AbortController()
    inFlight.current = controller
    const timeout = window.setTimeout(() => controller.abort(), 2_500)
    try {
      const response = await fetch(`${API_BASE}/health`, {
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!response.ok) throw new Error(`health_${response.status}`)
      const payload = await response.json() as HealthPayload
      const serviceable = ['ok', 'degraded'].includes(String(payload.status)) && payload.database === 'ok'
      if (!serviceable) throw new Error('health_not_ready')
      completed.current = true
      if (modalTimer.current !== null) {
        window.clearTimeout(modalTimer.current)
        modalTimer.current = null
      }
      setHealth(payload)
      setState(payload.status === 'ok' ? 'ready' : 'degraded')
      window.dispatchEvent(new CustomEvent('fams:backend-ready', { detail: payload }))
      if (readyTimer.current !== null) window.clearTimeout(readyTimer.current)
      readyTimer.current = window.setTimeout(() => {
        setVisible(false)
      }, payload.status === 'ok' ? 300 : 600)
      // A successful check keeps no timer alive.
      if (elapsedTimer.current !== null) { window.clearInterval(elapsedTimer.current); elapsedTimer.current = null }
      if (pollTimer.current !== null) { window.clearInterval(pollTimer.current); pollTimer.current = null }
    } catch {
      if (!controller.signal.aborted) setState('waiting')
    } finally {
      window.clearTimeout(timeout)
      if (inFlight.current === controller) inFlight.current = null
    }
  }, [])

  useEffect(() => {
    if (!enabled) {
      // The read only paths of this batch never start the old health request, and the
      // check keeps its own state so that a later route does not restart it.
      abortInFlight()
      clearTimers()
      setVisible(false)
      return undefined
    }
    modalTimer.current = window.setTimeout(() => {
      modalTimer.current = null
      if (!completed.current && !dismissed) setVisible(true)
    }, MODAL_DELAY_MS)
    elapsedTimer.current = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt.current) / 1_000))
    }, 1_000)
    void checkHealth()
    pollTimer.current = window.setInterval(() => void checkHealth(), POLL_INTERVAL_MS)
    return () => {
      abortInFlight()
      clearTimers()
    }
  }, [attempt, checkHealth, enabled, dismissed, abortInFlight, clearTimers])

  const retry = () => {
    abortInFlight()
    completed.current = false
    startedAt.current = Date.now()
    setElapsedSeconds(0)
    setState('checking')
    setDismissed(false)
    setVisible(true)
    setAttempt((value) => value + 1)
  }

  const serviceable = state === 'ready' || state === 'degraded'
  const degraded = state === 'degraded'
  const statusText = state === 'ready'
    ? '系统已就绪'
    : degraded
      ? '系统可用，部分重任务受限'
      : state === 'checking'
        ? '正在检查系统状态'
        : '后台服务正在准备'

  if (dismissed && !serviceable) {
    // The dismissal stays until an explicit retry. The check keeps running in the
    // background, but it never covers the page again on its own.
    return (
      <Button
        size="small"
        icon={<ReloadOutlined />}
        data-testid="system-readiness-retry"
        onClick={retry}
        style={{ position: 'fixed', right: 16, bottom: 16, zIndex: 1100 }}
      >
        系统未就绪 · 重新检查
      </Button>
    )
  }

  return (
    <Modal
      open={visible}
      title={(
        <Space>
          {state === 'ready'
            ? <CheckCircleOutlined className="text-emerald-600" />
            : degraded
              ? <WarningOutlined className="text-amber-600" />
              : <LoadingOutlined className="text-blue-700" />}
          <span>{statusText}</span>
        </Space>
      )}
      footer={(
        <Space>
          {!serviceable && elapsedSeconds >= BROWSE_AFTER_SECONDS ? <Button onClick={() => { setDismissed(true); setVisible(false) }}>先浏览页面</Button> : null}
          {!serviceable ? <Button icon={<ReloadOutlined />} onClick={retry}>重新检查</Button> : null}
        </Space>
      )}
      closable={!serviceable && elapsedSeconds >= BROWSE_AFTER_SECONDS}
      maskClosable={false}
      onCancel={() => { setDismissed(true); setVisible(false) }}
      width={520}
      destroyOnHidden={false}
      data-testid="system-readiness-modal"
    >
      <div className="space-y-4 pt-2">
        <div className="grid grid-cols-2 gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-600">前端页面</span>
            <Tag color="success">已打开</Tag>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-600">后台接口</span>
            <Tag color={state === 'ready' ? 'success' : degraded ? 'warning' : 'processing'}>{state === 'ready' ? '可用' : degraded ? '受限可用' : '连接中'}</Tag>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-600">本地数据库</span>
            <Tag color={health?.database === 'ok' ? 'success' : 'default'}>{health?.database === 'ok' ? '正常' : '等待检查'}</Tag>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-600">任务队列</span>
            <Tag>{serviceable ? `${health?.operations?.runningOperations ?? 0} 运行 / ${health?.operations?.queuedOperations ?? 0} 排队` : '等待连接'}</Tag>
          </div>
        </div>
        {!serviceable ? (
          <Alert
            type={elapsedSeconds >= 30 ? 'warning' : 'info'}
            showIcon
            icon={elapsedSeconds >= 30 ? <WarningOutlined /> : undefined}
            message={`已等待 ${elapsedSeconds} 秒`}
            description="页面已经可以浏览；涉及真实数据的查询和回测会在后台服务就绪后恢复。请勿重复点击桌面图标。"
          />
        ) : degraded ? (
          <Alert type="warning" showIcon message="基础查询可用；恢复备份或重任务资格尚未就绪。" />
        ) : (
          <Alert type="success" showIcon message="真实数据服务和本地数据库均已就绪。" />
        )}
      </div>
    </Modal>
  )
}
