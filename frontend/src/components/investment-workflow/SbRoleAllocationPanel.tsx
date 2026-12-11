import { useMemo } from 'react'
import { Alert, Button, Input, Select, Space, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'

// Controlled editor for the role / budget attribution of existing shares.
// It never calls an API, never prices a holding and never decides a management fact:
// the authoritative conservation check stays on the server. The parent owns the single
// preview and the single confirmation.

export type SbRoleBudgetKey =
  | 'permanent_portfolio'
  | 'qqq_us_index_research'
  | 'industry_etf_rotation_cn'
  | 'dividend_low_vol_cn'
  | 'equity_leader_policy_cycle_cn'

export type SbRoleAllocationRow = {
  roleId: string
  holdingId: string
  expectedHoldingVersion: number
  quantity: string
  role: 'core' | 'swing' | null
  budgetStrategyKey: SbRoleBudgetKey | null
  managementState: 'legacy' | 'transition' | 'managed' | 'paused' | 'unassigned'
  managedSliceId: string | null
  policyRef: string | null
  policySha256: string | null
}

export type SbRoleHolding = {
  holdingId: string
  symbol: string
  quantity: string
  version: number
}

export type SbRoleManagedSlice = {
  sliceId: string
  holdingId: string
  instanceId: string
  strategyKey: string
  allocatedQuantity: string
}

export type SbRoleAllocationPanelProps = {
  holdings: SbRoleHolding[]
  managedSlices: SbRoleManagedSlice[]
  rows: SbRoleAllocationRow[]
  busy: boolean
  readOnly: boolean
  error?: string
  onChange: (rows: SbRoleAllocationRow[]) => void
  onPreview: () => void
  onCancel: () => void
}

const BUDGET_LABELS: Record<string, string> = {
  permanent_portfolio: '永久组合',
  qqq_us_index_research: 'QQQ美股指数研究',
  industry_etf_rotation_cn: 'A股行业ETF轮动',
  dividend_low_vol_cn: '红利低波',
  equity_leader_policy_cycle_cn: 'A股龙头政策周期',
}

// The internal historical keys map onto the same five canonical budget keys.
const BUDGET_ALIASES: Record<string, SbRoleBudgetKey> = {
  qqq: 'qqq_us_index_research',
  dividend_low_vol: 'dividend_low_vol_cn',
  a_share_leader_grid: 'equity_leader_policy_cycle_cn',
}

const UNKNOWN_BUDGET = '未知预算归属'

const BUDGET_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'permanent_portfolio', label: BUDGET_LABELS.permanent_portfolio },
  { value: 'qqq_us_index_research', label: BUDGET_LABELS.qqq_us_index_research },
  { value: 'industry_etf_rotation_cn', label: BUDGET_LABELS.industry_etf_rotation_cn },
  { value: 'dividend_low_vol_cn', label: BUDGET_LABELS.dividend_low_vol_cn },
  { value: 'equity_leader_policy_cycle_cn', label: BUDGET_LABELS.equity_leader_policy_cycle_cn },
  { value: 'none', label: UNKNOWN_BUDGET },
]

const ROLE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'core', label: '核心' },
  { value: 'swing', label: '波动' },
  { value: 'none', label: '未设角色' },
]

const STATE_LABELS: Record<SbRoleAllocationRow['managementState'], string> = {
  legacy: '存量',
  transition: '过渡',
  managed: '管理',
  paused: '暂停',
  unassigned: '未分配',
}

// Without a formal slice a row may only be 存量 / 过渡 / 暂停 / 未分配. 管理 is derived
// from a selected formal slice and is never granted by the editor.
const STATE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'legacy', label: STATE_LABELS.legacy },
  { value: 'transition', label: STATE_LABELS.transition },
  { value: 'managed', label: STATE_LABELS.managed },
  { value: 'paused', label: STATE_LABELS.paused },
  { value: 'unassigned', label: STATE_LABELS.unassigned },
]

const canonicalBudget = (key: string): SbRoleBudgetKey | null => {
  if (key in BUDGET_LABELS) return key as SbRoleBudgetKey
  return BUDGET_ALIASES[key] ?? null
}

const budgetLabel = (key: string | null): string => {
  if (key === null) return UNKNOWN_BUDGET
  const canonical = canonicalBudget(key)
  if (canonical === null) return `${UNKNOWN_BUDGET}（${key}）`
  return BUDGET_LABELS[canonical]
}

const toUnits = (value: string): bigint => {
  const text = (value ?? '').trim()
  if (!/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,8})?$/.test(text)) return 0n
  const [whole, fraction = ''] = text.split('.')
  return BigInt(whole) * 10n ** 8n + BigInt(fraction.padEnd(8, '0'))
}

const fromUnits = (value: bigint): string => {
  const negative = value < 0n
  const absolute = negative ? -value : value
  const padded = absolute.toString().padStart(9, '0')
  const fraction = padded.slice(-8).replace(/0+$/, '')
  return `${negative ? '-' : ''}${padded.slice(0, -8)}${fraction ? `.${fraction}` : ''}`
}

export function SbRoleAllocationPanel({
  holdings,
  managedSlices,
  rows,
  busy,
  readOnly,
  error,
  onChange,
  onPreview,
  onCancel,
}: SbRoleAllocationPanelProps) {
  const locked = busy || readOnly

  const holdingStatus = useMemo(() => {
    const status = new Map<string, { total: bigint; formal: bigint; roleTotal: bigint; unlinked: bigint }>()
    for (const holding of holdings) {
      status.set(holding.holdingId, { total: toUnits(holding.quantity), formal: 0n, roleTotal: 0n, unlinked: 0n })
    }
    for (const slice of managedSlices) {
      const entry = status.get(slice.holdingId)
      if (entry) entry.formal += toUnits(slice.allocatedQuantity)
    }
    for (const row of rows) {
      const entry = status.get(row.holdingId)
      if (!entry) continue
      entry.roleTotal += toUnits(row.quantity)
      if (row.managedSliceId === null) entry.unlinked += toUnits(row.quantity)
    }
    return status
  }, [holdings, managedSlices, rows])

  const update = (index: number, change: Partial<SbRoleAllocationRow>) =>
    onChange(rows.map((row, position) => (position === index ? { ...row, ...change } : row)))

  const changeHolding = (index: number, holdingId: string) => {
    const holding = holdings.find(item => item.holdingId === holdingId)
    const current = rows[index]
    update(index, {
      holdingId,
      expectedHoldingVersion: holding?.version ?? current.expectedHoldingVersion,
      managedSliceId: null,
      budgetStrategyKey: null,
      managementState: current.managementState === 'managed' ? 'unassigned' : current.managementState,
    })
  }

  const changeSlice = (index: number, sliceId: string | null) => {
    const current = rows[index]
    if (sliceId === null) {
      update(index, {
        managedSliceId: null,
        budgetStrategyKey: null,
        managementState: current.managementState === 'managed' ? 'unassigned' : current.managementState,
      })
      return
    }
    const slice = managedSlices.find(item => item.sliceId === sliceId)
    update(index, {
      managedSliceId: sliceId,
      budgetStrategyKey: slice ? canonicalBudget(slice.strategyKey) : null,
      managementState: current.managementState === 'unassigned' ? 'transition' : current.managementState,
    })
  }

  const addRow = () => {
    const holding = holdings[0]
    if (!holding) return
    onChange([...rows, {
      roleId: crypto.randomUUID(),
      holdingId: holding.holdingId,
      expectedHoldingVersion: holding.version,
      quantity: '',
      role: 'core',
      budgetStrategyKey: null,
      managementState: 'unassigned',
      managedSliceId: null,
      policyRef: null,
      policySha256: null,
    }])
  }

  const removeRow = (index: number) => onChange(rows.filter((_, position) => position !== index))

  const columns: ColumnsType<SbRoleAllocationRow> = [
    {
      title: '角色',
      key: 'role',
      width: 120,
      render: (_, row, index) => (
        <Select
          aria-label={`角色-${row.roleId}`}
          className="w-full"
          size="small"
          disabled={locked}
          value={row.role ?? 'none'}
          options={ROLE_OPTIONS}
          onChange={value => update(index, { role: value === 'none' ? null : (value as 'core' | 'swing') })}
        />
      ),
    },
    {
      title: '持仓',
      key: 'holding',
      width: 180,
      render: (_, row, index) => (
        <Select
          aria-label={`持仓-${row.roleId}`}
          className="w-full"
          size="small"
          disabled={locked}
          value={row.holdingId}
          options={holdings.map(holding => ({ value: holding.holdingId, label: `${holding.symbol} · ${holding.quantity}` }))}
          onChange={value => changeHolding(index, value)}
        />
      ),
    },
    {
      title: '数量',
      key: 'quantity',
      width: 140,
      render: (_, row, index) => (
        <Input
          aria-label={`数量-${row.roleId}`}
          size="small"
          inputMode="decimal"
          disabled={locked}
          value={row.quantity}
          onChange={event => update(index, { quantity: event.target.value })}
        />
      ),
    },
    {
      title: '管理状态',
      key: 'managementState',
      width: 130,
      render: (_, row, index) => (
        <Select
          aria-label={`管理状态-${row.roleId}`}
          className="w-full"
          size="small"
          disabled={locked}
          value={row.managementState}
          options={STATE_OPTIONS.filter(option => option.value === 'managed' ? row.managedSliceId !== null : true)}
          onChange={value => update(index, { managementState: value as SbRoleAllocationRow['managementState'] })}
        />
      ),
    },
    {
      title: '正式份额',
      key: 'managedSliceId',
      width: 190,
      render: (_, row, index) => (
        <Select
          aria-label={`正式份额-${row.roleId}`}
          className="w-full"
          size="small"
          allowClear
          disabled={locked}
          value={row.managedSliceId ?? undefined}
          placeholder="未链接正式份额"
          options={managedSlices
            .filter(slice => slice.holdingId === row.holdingId)
            .map(slice => ({ value: slice.sliceId, label: `${budgetLabel(canonicalBudget(slice.strategyKey))} · ${slice.allocatedQuantity}` }))}
          onChange={value => changeSlice(index, value ?? null)}
        />
      ),
    },
    {
      title: '预算归属',
      key: 'budgetStrategyKey',
      width: 170,
      render: (_, row, index) => (
        <Select
          aria-label={`预算归属-${row.roleId}`}
          className="w-full"
          size="small"
          disabled={locked || row.managedSliceId !== null}
          value={row.budgetStrategyKey ?? 'none'}
          options={BUDGET_OPTIONS}
          onChange={value => update(index, { budgetStrategyKey: value === 'none' ? null : (value as SbRoleBudgetKey) })}
        />
      ),
    },
    {
      title: '份额状态',
      key: 'shareStatus',
      render: (_, row) => {
        const status = holdingStatus.get(row.holdingId)
        if (!status) return <span className="text-xs text-slate-500">未知持仓</span>
        const remainder = status.total > status.formal ? status.total - status.formal : 0n
        const over = status.roleTotal > status.total
        return (
          <span className="text-xs text-slate-600">
            总量 {fromUnits(status.total)} · 正式 {fromUnits(status.formal)} · 角色 {fromUnits(status.roleTotal)} ·
            未分配 {fromUnits(remainder - status.unlinked)}
            {over && <Tag color="danger" className="ml-1">超出持仓总量</Tag>}
          </span>
        )
      },
    },
    {
      title: '操作',
      key: 'actions',
      width: 70,
      render: (_, row, index) => (
        <Button
          size="small"
          aria-label={`移除角色行-${row.roleId}`}
          icon={<DeleteOutlined />}
          disabled={locked}
          onClick={() => removeRow(index)}
        />
      ),
    },
  ]

  return (
    <section aria-label="核心波动角色与预算归属" data-testid="sb-role-allocation-panel">
      <div className="mb-3 flex flex-col gap-2 text-xs text-slate-600">
        {holdings.map(holding => {
          const status = holdingStatus.get(holding.holdingId)
          if (!status) return null
          const remainder = status.total > status.formal ? status.total - status.formal : 0n
          return (
            <div key={holding.holdingId} className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-slate-900">{holding.symbol}</span>
              <span>持仓总量 {fromUnits(status.total)}</span>
              <span>正式份额 {fromUnits(status.formal)}</span>
              <span>角色合计 {fromUnits(status.roleTotal)}</span>
              <span>未分配 {fromUnits(remainder - status.unlinked)}</span>
            </div>
          )
        })}
      </div>
      {error && <Alert className="mb-3" type="error" showIcon message={error} />}
      <Table<SbRoleAllocationRow>
        rowKey="roleId"
        size="small"
        pagination={false}
        scroll={{ x: 1080 }}
        dataSource={rows}
        columns={columns}
      />
      <Space wrap className="mt-3">
        <Button icon={<PlusOutlined />} aria-label="新增角色行" disabled={locked || !holdings.length} onClick={addRow}>
          新增角色行
        </Button>
        <Button type="primary" disabled={locked} onClick={onPreview}>预览本次归属</Button>
        <Button disabled={busy} onClick={onCancel}>取消</Button>
      </Space>
    </section>
  )
}
