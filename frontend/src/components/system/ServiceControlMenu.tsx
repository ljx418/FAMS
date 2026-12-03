import { ApiOutlined, PoweroffOutlined, ReloadOutlined } from '@ant-design/icons'
import { Badge, Button, Dropdown, Modal, Space, Tag, message } from 'antd'
import { useCallback, useEffect, useState } from 'react'

const CONTROLLER_URL = import.meta.env.VITE_FAMS_CONTROLLER_URL || `${window.location.protocol}//${window.location.hostname}:4011`

type ControllerStatus = {
  controller?: { status?: string }
  frontend?: { healthy?: boolean; running?: boolean; owned?: boolean }
  backend?: { healthy?: boolean; running?: boolean; owned?: boolean }
}

export function ServiceControlMenu({ compact = false }: { compact?: boolean }) {
  const [status, setStatus] = useState<ControllerStatus | null>(null)
  const [working, setWorking] = useState(false)

  const loadStatus = useCallback(async () => {
    try {
      await fetch(`${CONTROLLER_URL}/session`, { credentials: 'include', cache: 'no-store' })
      const response = await fetch(`${CONTROLLER_URL}/status`, { credentials: 'include', cache: 'no-store' })
      if (!response.ok) throw new Error(`controller_${response.status}`)
      setStatus(await response.json())
    } catch {
      setStatus(null)
    }
  }, [])

  useEffect(() => {
    void loadStatus()
    const timer = window.setInterval(() => void loadStatus(), 15_000)
    return () => window.clearInterval(timer)
  }, [loadStatus])

  const execute = (target: 'frontend' | 'backend' | 'all', action: 'stop' | 'restart') => {
    Modal.confirm({
      title: `${action === 'restart' ? '重启' : '关闭'}${target === 'all' ? '前后端' : target === 'frontend' ? '前端' : '后端'}？`,
      content: target === 'all' || target === 'frontend'
        ? '页面会进入独立恢复页。未保存的表单内容不会自动保存，请先确认。'
        : '后端会先检查正在运行和排队的任务；有活动任务时会拒绝关闭。',
      okText: action === 'restart' ? '确认重启' : '确认关闭',
      cancelText: '取消',
      okButtonProps: { danger: action === 'stop' },
      async onOk() {
        setWorking(true)
        try {
          const response = await fetch(`${CONTROLLER_URL}/commands`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ target, action, requestId: crypto.randomUUID() }),
          })
          const payload = await response.json()
          if (!response.ok) throw new Error(payload.error || `controller_${response.status}`)
          if (target === 'frontend' || target === 'all') {
            window.location.assign(`${CONTROLLER_URL}/recovery?commandId=${encodeURIComponent(payload.commandId)}`)
            return
          }
          message.info(`后端${action === 'restart' ? '重启' : '关闭'}命令已提交`)
          window.setTimeout(() => void loadStatus(), 2_000)
        } catch (error) {
          message.error(error instanceof Error ? error.message : '服务控制失败')
        } finally {
          setWorking(false)
        }
      },
    })
  }

  const ready = status?.controller?.status === 'ready'
  const menu = {
    items: [
      { key: 'state', type: 'group' as const, label: <Space><Tag color={status?.frontend?.healthy ? 'green' : 'red'}>前端</Tag><Tag color={status?.backend?.healthy ? 'green' : 'red'}>后端</Tag></Space> },
      { type: 'divider' as const },
      { key: 'restart-frontend', icon: <ReloadOutlined />, label: '重启前端', onClick: () => execute('frontend', 'restart') },
      { key: 'restart-backend', icon: <ReloadOutlined />, label: '重启后端', onClick: () => execute('backend', 'restart') },
      { key: 'restart-all', icon: <ReloadOutlined />, label: '重启前后端', onClick: () => execute('all', 'restart') },
      { type: 'divider' as const },
      { key: 'stop-frontend', icon: <PoweroffOutlined />, danger: true, label: '关闭前端', onClick: () => execute('frontend', 'stop') },
      { key: 'stop-backend', icon: <PoweroffOutlined />, danger: true, label: '关闭后端', onClick: () => execute('backend', 'stop') },
      { key: 'stop-all', icon: <PoweroffOutlined />, danger: true, label: '关闭前后端', onClick: () => execute('all', 'stop') },
    ],
  }

  return (
    <Dropdown menu={menu} trigger={['click']} disabled={!ready || working}>
      <Badge dot color={ready ? '#059669' : '#dc2626'} offset={[-3, 3]}>
        <Button icon={<ApiOutlined />} loading={working} aria-label="前后端服务控制">
          {compact ? null : ready ? '服务控制' : '控制器未连接'}
        </Button>
      </Badge>
    </Dropdown>
  )
}

