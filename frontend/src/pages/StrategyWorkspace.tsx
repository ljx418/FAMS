import { Alert, Button, Card, Descriptions, Empty, Modal, Progress, Space, Spin, Statistic, Table, Tag, message } from 'antd'
import { ArrowRightOutlined, BarChartOutlined, ExperimentOutlined, ReloadOutlined } from '@ant-design/icons'
import axios from 'axios'
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { readPageCache, writePageCache } from '../utils/pageCache'
import { observeOperation } from '../services/mainlineOperationObserver'
import { navigationTarget, readWorkspaceContext } from '../navigation/strategyContext'
import { PortfolioExecutionObservability } from '../components/strategy/PortfolioExecutionObservability'
import { DividendLowVolV3Workspace } from '../components/backtest/DividendLowVolV3Workspace'
import { Checkbox, Collapse, Form, Input, InputNumber, Select, Tabs, Tooltip } from 'antd'
import { CheckOutlined, CloseOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, FileSearchOutlined, FolderOpenOutlined, HistoryOutlined, PartitionOutlined, PlayCircleOutlined, PlusOutlined, StopOutlined, UploadOutlined, WalletOutlined } from '@ant-design/icons'
import { useRef } from 'react'
import { parsePlatformJson, platformDecimal, platformSha256, platformWorkflowService, PlatformWorkflowError, preparePlatformMutation } from '../services/platformWorkflowService'
import { SbAccountWorkspace } from '../components/investment-workflow/SbAccountWorkspace'
import type { PlatformAction, PlatformAdviceLeg, PlatformContext, PlatformDraft, PlatformExecution, PlatformMutation, PlatformResult, PlatformRun, PlatformStrategyKey,SbContext } from '../services/platformWorkflowService'

const tswStrategies = [
  { value: 'permanent_portfolio', label: '永久组合' },
  { value: 'industry_etf_rotation_cn', label: 'A股行业 ETF 轮动' },
]
const tswCurrencies = ['CNY', 'USD', 'HKD'].map(value => ({ value, label: value }))
const tswStatuses: Record<string, string> = { succeeded: '已完成', insufficient: '待补充', queued: '排队中', running: '运行中', blocked_external: '外部材料待补', failed: '失败', cancelled: '已取消', confirmation_required: '待确认', denied: '无权限' }
const tswPhases: Record<string, string> = { queued: '排队', running: '运行', readiness: '核对输入', complete: '完成', ...tswStatuses }
const tswReasons: Record<string, string> = {
  NOT_INITIALIZED: '账户尚未确认资产事实', ACCOUNT_INPUT_REQUIRED: '请先确认账户持仓与现金',
  POLICY_NOT_CONFIRMED: '请预览并确认当前政策', POLICY_STAGE_REQUIRED: '请明确当前政策阶段',
  ASSIGNMENT_REQUIRED: '请确认策略分份', ALLOCATION_REQUIRED: '请确认策略分份',
  QUALIFICATION_REQUIRED: '缺少适用于当前账户的策略资格凭据', MARKET_FACT_REQUIRED: '缺少合格行情',
  MARKET_DATA_REQUIRED: '缺少合格行情', INPUT_INSUFFICIENT: '费用、结算或风险输入不完整',
  STALE_INPUT: '输入已过期，请补充最新事实', INPUT_BINDING_MISMATCH: '输入版本已变化，请重新检查',
  VERSION_CONFLICT: '账户版本已变化，请重新读取并预览', ACCOUNT_MISMATCH: '账户范围不匹配，请核对当前账户',
  STRATEGY_CONTEXT_MISMATCH: '当前政策与所选策略不一致', MCP_SCOPE_REQUIRED: '当前会话缺少所需权限',
  CONFIRMATION_REQUIRED: '请核对预览后确认', UNRECONCILED_RESERVATION: '存在未对账的内部预留，请先补充外部事实',
  SLICE_OVERALLOCATED: '策略分份超过源持仓数量', POLICY_WEIGHTS_MUST_SUM_TO_100: '四桶权重合计必须为 100%',
  DRAFT_MISMATCH: '草稿内容不匹配，请重新预览', DRAFT_NOT_FOUND: '草稿不可用，请重新预览',
  RUN_NOT_FOUND: '未找到该账户运行记录', RELEASE_MISMATCH: '策略规则或注册池版本不匹配',
  SNAPSHOT_NOT_CONFIRMED: '资产快照尚未确认', STALE_ACCOUNT_INPUT: '账户事实已过期，请确认最新快照',
  CASH_INPUT_INSUFFICIENT: '可用、冻结或在途现金仍有未知项', UNRECONCILED_EXECUTION_FACTS: '外部委托尚未完成对账',
  CURRENT_MARKET_AND_EXECUTION_INPUTS_REQUIRED: '缺少当前行情及适用费用、结算资料',
  RISK_INPUT_INSUFFICIENT: '风险穿透资料不完整或超过政策上限', ENGINE_INPUT_MISMATCH: '策略输出与输入版本不一致',
  EXECUTION_TERMS_REQUIRED: '缺少适用的交易费用、结算或冷静期资料', SELLABLE_QUANTITY_INSUFFICIENT: '可卖或策略分配份额不足',
  VALUATION_INPUT_INSUFFICIENT: '缺少持仓估值资料', LOT_RULE_VIOLATION: '数量不符合最小交易单位',
  AMOUNT_MISMATCH: '数量、价格和金额不一致', PRICE_OUTSIDE_BOUND: '价格超出允许范围',
  SINGLE_AMOUNT_LIMIT: '单次金额超过政策上限', BATCH_AMOUNT_LIMIT: '批次金额超过政策上限',
  INSTRUMENT_POSITION_LIMIT: '标的权重超过政策上限', PLATFORM_REQUEST_INVALID: '输入格式不符合合同，请核对字段和来源',
  IDEMPOTENCY_CONFLICT: '请求标识对应的内容发生变化，请核对原记录',
}
const tswReason = (code: string) => tswReasons[code] || '尚缺适用输入或证据，请核对详情后补充'
const tswRunning = (run?: PlatformRun | null) => run?.status === 'queued' || run?.status === 'running'
const tswEmptyContext = (): PlatformContext => ({ revision: 0, snapshotVersion: 0, policyVersion: 0, sliceVersion: 0, snapshot: null, policy: null, assignment: null })
const tswVersionKey = (accountId: string, ctx: PlatformContext) => `${ctx.snapshot?.principalId || 'uninitialized'}:${accountId}:${ctx.policy?.releaseId || 'none'}:${ctx.policy?.policyHash || 'none'}:${ctx.snapshot?.sourceSetSha256 || 'none'}:${ctx.revision}:${ctx.snapshotVersion}:${ctx.policyVersion}:${ctx.sliceVersion}`
let tswSessionScope = ''
const tswFormCache = new Map<string, any>()
export function clearStrategyWorkspaceDrafts() {
  tswFormCache.clear()
  tswCache.clear()
  tswLatest.clear()
  tswSessionScope = ''
}
const tswText = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !value.trim()) throw new PlatformWorkflowError('INPUT_REQUIRED', `请填写${label}`)
  return value.trim()
}
const tswNumber = (value: unknown, label: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new PlatformWorkflowError('INPUT_REQUIRED', `请填写${label}`)
  return value
}
const tswDownload = (name: string, value: unknown) => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a'); link.href = url; link.download = name; link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
type TSWField = { name: string; label: string; kind?: 'number' | 'select'; options?: { value: string; label: string }[]; optional?: boolean }
function TSWFields({ fields, prefix = [] }: { fields: TSWField[]; prefix?: (string | number)[] }) {
  return <div className="tsw-fields">{fields.map(field => <Form.Item key={field.name} name={[...prefix, ...field.name.split('.')]} label={field.label} rules={field.optional ? [] : [{ required: true, message: `请填写${field.label}` }]}>
    {field.kind === 'select' ? <Select aria-label={field.label} options={field.options} allowClear /> : field.kind === 'number' ? <InputNumber aria-label={field.label} min={0} style={{ width: '100%' }} /> : <Input aria-label={field.label} autoComplete="off" />}
  </Form.Item>)}</div>
}
function TSWRows({ name, label, fields, defaults = () => ({}) }: { name: string; label: string; fields: TSWField[]; defaults?: () => Record<string, unknown> }) {
  return <Form.List name={name}>{(rows, { add, remove }) => <section className="tsw-row-section">
    <div className="tsw-toolbar"><h3>{label}</h3><Button icon={<PlusOutlined />} title={`添加${label}`} onClick={() => add(defaults())} data-testid={`two-strategy-add-${name}`}>添加行</Button></div>
    <Table size="small" pagination={false} rowKey="key" dataSource={rows} scroll={{ x: fields.length * 155 + 64 }} locale={{ emptyText: `暂无${label}` }} columns={[
      ...fields.map(field => ({ title: field.label, key: field.name, width: 155, render: (_: unknown, row: { name: number }) => <Form.Item name={[row.name, field.name]} rules={field.optional ? [] : [{ required: true, message: '必填' }]} style={{ marginBottom: 0 }}>
        {field.kind === 'select' ? <Select aria-label={field.label} options={field.options} allowClear /> : field.kind === 'number' ? <InputNumber aria-label={field.label} min={0} style={{ width: '100%' }} /> : <Input aria-label={field.label} autoComplete="off" />}
      </Form.Item> })),
      { title: '', key: 'remove', width: 64, render: (_: unknown, row: { name: number }) => <Tooltip title="删除行"><Button aria-label={`删除${label}第${row.name + 1}行`} icon={<DeleteOutlined />} onClick={() => remove(row.name)} /></Tooltip> },
    ]} />
  </section>}</Form.List>
}

type TSWPreview = (action: PlatformAction, payload: unknown) => Promise<void>
export function canonicalFactContent(principalId:string,accountId:string,value:any){
  const asOf=value.asOf??null
  return {principalId,accountId,accountGroup:value.accountGroup??null,currency:value.currency??null,asOf,
    holdings:(value.holdings??[]).map((row:any)=>({holdingId:row.holdingId??null,assetId:row.assetId??null,symbol:row.symbol??null,
      market:row.market??null,currency:row.currency??null,quantity:row.quantity??null,sellableQuantity:row.sellableQuantity??null,
      frozenQuantity:row.frozenQuantity??null,costAmount:row.costAmount??null,sourceRef:row.sourceRef??null,asOf:row.asOf||asOf})),
    cash:{availableAmount:value.cash?.availableAmount??null,frozenAmount:value.cash?.frozenAmount??null,
      inTransitAmount:value.cash?.inTransitAmount??null,sourceRef:value.cash?.sourceRef??null,asOf:value.cash?.asOf||asOf},
    pendingOrders:(value.pendingOrders??[]).map((row:any)=>({orderId:row.orderId??null,holdingId:row.holdingId??null,direction:row.direction??null,
      quantity:row.quantity??null,amount:row.amount??null,status:row.status??null}))}
}
export function clearStrategyWorkspaceExecutionDrafts(scope:string){
  for(const key of tswFormCache.keys())if(/^(capture|coordinated|sb):/.test(key)&&key.includes(`:${scope}:`))tswFormCache.delete(key)
}
export function TSWFacts({ accountId, principalId, context, busy, preview, preparedSnapshot, preparationKey, coverageLegs, formScope,coverageRequired=false,legacySourceIdentity=false }: {
  accountId: string; principalId: string; context: PlatformContext; busy: boolean; preview: TSWPreview;
  preparedSnapshot?: Record<string,unknown>; preparationKey?:string;
  coverageLegs?:Array<{reservationId:string;legId:string;instanceId:string;instrumentId:string;direction:string;quantity:string}>;
  formScope?:string;
  coverageRequired?:boolean;
  legacySourceIdentity?:boolean;
}) {
  const [form] = Form.useForm()
  const snapshot = context.snapshot
  const formKey = `${formScope??principalId}:${tswVersionKey(accountId, context)}:facts:${preparationKey??'manual'}`
  const initialSnapshot=preparedSnapshot??snapshot,previousCoverage=(context as SbContext).factCoverage
  const inheritedCoverage=initialSnapshot&&previousCoverage&&previousCoverage.snapshotId===initialSnapshot.snapshotId
    &&previousCoverage.sourceSetSha256===initialSnapshot.sourceSetSha256?previousCoverage:undefined
  const submit = async (values: any) => {
    const asOf = tswText(values.asOf, '快照时点')
    const holdings = (values.holdings || []).map((row: any) => ({
      holdingId: tswText(row.holdingId, '持仓 ID'), version: tswNumber(row.version, '持仓版本'), assetId: tswText(row.assetId, '资产 ID'),
      symbol: tswText(row.symbol, '代码'), market: tswText(row.market, '市场'), currency: tswText(row.currency, '币种'),
      quantity: platformDecimal(row.quantity, false), sellableQuantity: platformDecimal(row.sellableQuantity), frozenQuantity: platformDecimal(row.frozenQuantity),
      costAmount: platformDecimal(row.costAmount), sourceRef: tswText(row.sourceRef, '持仓来源'), asOf: row.asOf || asOf,
    }))
    const cash = { availableAmount: platformDecimal(values.cash?.availableAmount), frozenAmount: platformDecimal(values.cash?.frozenAmount), inTransitAmount: platformDecimal(values.cash?.inTransitAmount), asOf: values.cash?.asOf || asOf, sourceRef: tswText(values.cash?.sourceRef, '现金来源') }
    const pendingOrders = (values.pendingOrders || []).map((row: any) => ({ orderId: row.orderId, holdingId: row.holdingId, direction: row.direction, quantity: platformDecimal(row.quantity), amount: platformDecimal(row.amount), status: row.status }))
    const content=canonicalFactContent(principalId,accountId,{...values,asOf,holdings,cash,pendingOrders})
    const inputDigest=await platformSha256(content),basis=preparedSnapshot??snapshot
    const unchanged=basis&&await platformSha256(canonicalFactContent(principalId,accountId,basis))===inputDigest
    const sourceSetSha256=legacySourceIdentity?(values.sourceSetSha256||inputDigest):unchanged?String(basis.sourceSetSha256):inputDigest
    const snapshotId=!legacySourceIdentity&&unchanged?String(basis.snapshotId):`manual-${sourceSetSha256.slice(0,32)}`
    const snapshotPayload = { schemaVersion: 'fams.account-snapshot.v1', snapshotId, principalId, accountId,
      accountGroup: values.accountGroup, currency: values.currency, asOf, recordedAt: new Date().toISOString(), sourceSetSha256, holdings, cash, pendingOrders, confirmedInputReceiptRef: null }
    const coverage=(values.reconciliationRows??[]).map((row:any)=>({...row,coveredGross:platformDecimal(row.coveredGross,false),coveredFee:platformDecimal(row.coveredFee,false),coveredQuantity:platformDecimal(row.coveredQuantity,false)}))
    const completeness=coverageRequired?{holdingsComplete:values.coverage?.holdingsComplete===true,
      ordersComplete:values.coverage?.ordersComplete===true,sourceRef:`user-confirmed-coverage:${sourceSetSha256}`}:undefined
    await preview('previewFacts', coverage.length||completeness ? {snapshot:snapshotPayload,reconciliation:{rows:coverage},...(completeness?{coverage:completeness}:{})} : snapshotPayload)
  }
  return <Form form={form} layout="vertical" disabled={busy} initialValues={tswFormCache.get(formKey) || {...(initialSnapshot??{holdings:[],pendingOrders:[]}),...(legacySourceIdentity?{sourceSetSha256:undefined}:{}),coverage:inheritedCoverage}} onValuesChange={(changed, values) => {
    if(legacySourceIdentity&&!Object.prototype.hasOwnProperty.call(changed,'sourceSetSha256')){form.setFieldValue('sourceSetSha256',undefined);tswFormCache.set(formKey,{...values,sourceSetSha256:undefined})}
    else tswFormCache.set(formKey,values)
  }} onFinish={values => { void submit(values).catch(error => Modal.error({ title: '资产输入未完成', content: error.message })) }} data-testid="two-strategy-facts-form">
    <div className="tsw-toolbar"><h2>资产事实</h2><Space wrap>{snapshot && <Button icon={<DownloadOutlined />} title="下载当前快照" onClick={() => tswDownload(`${accountId}-snapshot.json`, snapshot)}>下载快照</Button>}</Space></div>
    <TSWFields fields={[{ name: 'accountGroup', label: '账户渠道', kind: 'select', options: [{ value: 'alipay', label: '支付宝' }, { value: 'tonghuashun', label: '同花顺' }] }, { name: 'currency', label: '账户币种', kind: 'select', options: tswCurrencies }, { name: 'asOf', label: '快照时点（含时区）' }]} />
    {legacySourceIdentity?<Form.Item name="sourceSetSha256" label="原件 SHA256（已核实，可选）" rules={[{pattern:/^[a-f0-9]{64}$/,message:'请填写64位小写SHA256'}]}><Input aria-label="原件SHA256"/></Form.Item>
      :<Form.Item label="原件参考 SHA256"><Input aria-label="原件参考SHA256" readOnly value={String((preparedSnapshot??snapshot)?.sourceSetSha256??'')}/></Form.Item>}
    <TSWRows name="holdings" label="持仓" defaults={() => ({ holdingId: crypto.randomUUID(), version: 1 })} fields={[
      { name: 'holdingId', label: '持仓 ID' }, { name: 'version', label: '来源内版本', kind: 'number' }, { name: 'assetId', label: '资产 ID' }, { name: 'symbol', label: '代码' }, { name: 'market', label: '市场' }, { name: 'currency', label: '币种', kind: 'select', options: tswCurrencies },
      { name: 'quantity', label: '持有份额' }, { name: 'sellableQuantity', label: '可卖（未知留空）', optional: true }, { name: 'frozenQuantity', label: '冻结（未知留空）', optional: true }, { name: 'costAmount', label: '成本（未知留空）', optional: true }, { name: 'sourceRef', label: '来源 / 行号' }, { name: 'asOf', label: '时点（留空同快照）', optional: true },
    ]} />
    <h3>现金</h3><TSWFields prefix={['cash']} fields={[{ name: 'availableAmount', label: '可用金额（未知留空）', optional: true }, { name: 'frozenAmount', label: '冻结金额（未知留空）', optional: true }, { name: 'inTransitAmount', label: '在途金额（未知留空）', optional: true }, { name: 'sourceRef', label: '现金来源 / 行号' }, { name: 'asOf', label: '现金时点（留空同快照）', optional: true }]} />
    <TSWRows name="pendingOrders" label="外部在途委托" fields={[{ name: 'orderId', label: '外部委托 ID' }, { name: 'holdingId', label: '持仓 ID' }, { name: 'direction', label: '方向', kind: 'select', options: [{ value: 'buy', label: '买入' }, { value: 'sell', label: '卖出' }] }, { name: 'quantity', label: '数量（未知留空）', optional: true }, { name: 'amount', label: '金额（未知留空）', optional: true }, { name: 'status', label: '委托状态', kind: 'select', options: [{ value: 'submitted', label: '已委托' }, { value: 'partial', label: '部分成交' }] }]} />
    {coverageLegs&&<Collapse size="small" items={[{key:'coverage',label:`委托 / 成交覆盖（${coverageLegs.length}条待核腿）`,children:<>
      <Table size="small" rowKey={row=>`${row.reservationId}:${row.legId}`} pagination={false} scroll={{x:800}} dataSource={coverageLegs} columns={[
        {title:'预留 ID',dataIndex:'reservationId'},{title:'计划腿 ID',dataIndex:'legId'},{title:'策略仓',dataIndex:'instanceId'},
        {title:'标的',dataIndex:'instrumentId'},{title:'方向 / 数量',render:(_,row)=>`${row.direction} / ${row.quantity}`},
      ]}/>
      <TSWRows name="reconciliationRows" label="快照逐腿覆盖" fields={[
        {name:'reservationId',label:'预留 ID'},{name:'legId',label:'计划腿 ID'},{name:'instanceId',label:'策略仓 ID'},
        {name:'brokerOrderId',label:'外部委托 ID'},{name:'eventId',label:'覆盖事实 ID'},
        {name:'coverageKind',label:'覆盖类型',kind:'select',options:[{value:'open_order',label:'仍挂单'},{value:'included_fill',label:'快照已含成交'},{value:'uncovered',label:'未反映在快照'}]},
        {name:'coveredGross',label:'覆盖本金'},{name:'coveredFee',label:'覆盖费用'},{name:'coveredQuantity',label:'覆盖数量'},
        {name:'occurredAt',label:'事实时点（含时区）'},{name:'evidenceRef',label:'覆盖来源'},
      ]}/>
    </>}]} />}
    {coverageRequired&&<section aria-label="账户事实覆盖">
      <Form.Item name={['coverage','holdingsComplete']} valuePropName="checked" rules={[{validator:(_,value)=>value===true?Promise.resolve():Promise.reject(Error('资料不完整时请保留准备态，不确认完整账户'))}]}>
        <Checkbox>本次列明账户全部持仓，未把未知或遗漏的持仓当作零</Checkbox>
      </Form.Item>
      <Form.Item name={['coverage','ordersComplete']} valuePropName="checked" rules={[{validator:(_,value)=>value===true?Promise.resolve():Promise.reject(Error('请核对全部外部委托及原未结义务'))}]}>
        <Checkbox>已核对该时点全部外部委托与在途；无委托声明不自动关闭旧义务</Checkbox>
      </Form.Item>
    </section>}
    <Button htmlType="submit" type="primary" icon={<FileSearchOutlined />} title="预览资产事实" loading={busy} disabled={!principalId} data-testid="two-strategy-preview-facts">预览资产事实</Button>
  </Form>
}

function TSWAssignment({ accountId, context, busy, preview }: { accountId: string; context: PlatformContext; busy: boolean; preview: TSWPreview }) {
  const holdings = context.snapshot?.holdings || []
  const formKey = `${tswVersionKey(accountId, context)}:assignment`
  return <Form layout="vertical" disabled={busy} initialValues={tswFormCache.get(formKey) || context.assignment || { allocations: [] }} onValuesChange={(_, values) => tswFormCache.set(formKey, values)} onFinish={values => {
    void (async () => {
      if (!context.snapshot) throw new PlatformWorkflowError('ACCOUNT_INPUT_REQUIRED', tswReason('ACCOUNT_INPUT_REQUIRED'))
      const allocations = (values.allocations || []).map((row: any) => {
        const holding = holdings.find(item => item.holdingId === row.holdingId)
        if (!holding) throw new PlatformWorkflowError('HOLDING_REQUIRED', '请选择当前账户的持仓')
        return { sliceId: row.sliceId, holdingId: row.holdingId, accountId, basketId: row.basketId, strategyKey: row.strategyKey, allocatedQuantity: platformDecimal(row.allocatedQuantity, false), expectedHoldingVersion: holding.version, sourceRef: row.sourceRef }
      })
      await preview('previewAssignment', { sourceSnapshotId: context.snapshot.snapshotId, allocations, reason: values.reason })
    })().catch(error => Modal.error({ title: '分份输入未完成', content: error.message }))
  }}>
    <h3>策略分份</h3>
    <TSWRows name="allocations" label="分份" defaults={() => ({ sliceId: crypto.randomUUID() })} fields={[{ name: 'sliceId', label: '分份 ID' }, { name: 'holdingId', label: '来源持仓', kind: 'select', options: holdings.map(row => ({ value: row.holdingId, label: `${row.symbol} · ${row.quantity}` })) }, { name: 'basketId', label: '策略篮子 ID' }, { name: 'strategyKey', label: '策略', kind: 'select', options: tswStrategies }, { name: 'allocatedQuantity', label: '分配份额' }, { name: 'sourceRef', label: '分份依据' }]} />
    <TSWFields fields={[{ name: 'reason', label: '本次分份原因' }]} />
    <Button htmlType="submit" type="primary" title="预览分份" icon={<FileSearchOutlined />} disabled={!context.snapshot} loading={busy} data-testid="two-strategy-preview-assignment">预览分份</Button>
  </Form>
}

export function TSWPolicy({ accountId, context, busy, preview, formScope }: { accountId: string; context: PlatformContext; busy: boolean; preview: TSWPreview; formScope?:string }) {
  const [form] = Form.useForm()
  const strategyKey = Form.useWatch('strategyKey', form)
  const current = context.policy
  const formKey = `${formScope??'legacy'}:${tswVersionKey(accountId, context)}:policy`
  return <Form form={form} layout="vertical" disabled={busy} initialValues={tswFormCache.get(formKey) || (current ? { ...current, policyVersion: context.policyVersion + 1 } : { constraints: { instrumentCaps: [] } })} onValuesChange={(_, values) => tswFormCache.set(formKey, values)} onFinish={values => {
    void (async () => {
      const c = values.constraints || {}
      const weights = (value: any) => Object.fromEntries(['cash', 'gold', 'bond', 'equity'].map(key => [key, tswNumber(value?.[key], '四桶权重')]))
      const policyCore = { policyId: values.policyId || crypto.randomUUID(), policyVersion: context.policyVersion + 1, accountId, basketId: values.basketId, strategyKey: values.strategyKey,
        releaseId: values.releaseId, activeStageId: values.activeStageId || null,
        constraints: { weights: values.strategyKey === 'permanent_portfolio' ? weights(c.weights) : null, terminalWeights: values.strategyKey === 'permanent_portfolio' ? weights(c.terminalWeights) : null,
          driftThresholdPercentagePoints: tswNumber(c.driftThresholdPercentagePoints, '漂移阈值'), maxSingleAmount: platformDecimal(c.maxSingleAmount, false), maxBatchAmount: platformDecimal(c.maxBatchAmount, false), cashCapacity: platformDecimal(c.cashCapacity, false), maxLossPercent: tswNumber(c.maxLossPercent, '最大风险'), instrumentCaps: c.instrumentCaps || [], frequency: c.frequency, ruleSha256: c.ruleSha256, registrySha256: c.registrySha256 || null } }
      await preview('previewPolicy', { ...policyCore, policyHash: await platformSha256(policyCore), activatedAt: null, humanReceiptRef: null })
    })().catch(error => Modal.error({ title: '政策输入未完成', content: error.message }))
  }}>
    <h3>当前政策</h3>
    <TSWFields fields={[{ name: 'strategyKey', label: '策略', kind: 'select', options: tswStrategies }, { name: 'basketId', label: '策略篮子 ID' }, { name: 'releaseId', label: '固定规则 Release ID' }, { name: 'activeStageId', label: '明确当前阶段 ID' }]} />
    {strategyKey === 'permanent_portfolio' && <>{(['weights', 'terminalWeights'] as const).map(group => <section key={group}><h3>{group === 'weights' ? '当前四桶目标（%）' : '终局四桶目标（%）'}</h3><TSWFields prefix={['constraints', group]} fields={[{ name: 'cash', label: '现金 %', kind: 'number' }, { name: 'gold', label: '黄金 %', kind: 'number' }, { name: 'bond', label: '债券 %', kind: 'number' }, { name: 'equity', label: '权益 %', kind: 'number' }]} /></section>)}</>}
    <TSWFields prefix={['constraints']} fields={[{ name: 'driftThresholdPercentagePoints', label: '漂移阈值（百分点）', kind: 'number' }, { name: 'maxSingleAmount', label: '单次金额上限' }, { name: 'maxBatchAmount', label: '批次金额上限' }, { name: 'cashCapacity', label: '现金容量' }, { name: 'maxLossPercent', label: '最大风险 %', kind: 'number' }, { name: 'frequency', label: '频率 ID' }, { name: 'ruleSha256', label: '固定规则 SHA256' }, { name: 'registrySha256', label: '注册池 SHA256', optional: strategyKey !== 'industry_etf_rotation_cn' }]} />
    <Form.List name={['constraints', 'instrumentCaps']}>{(rows, { add, remove }) => <section><div className="tsw-toolbar"><h3>标的上限</h3><Button icon={<PlusOutlined />} title="添加标的上限" onClick={() => add({})}>添加行</Button></div>{rows.map(row => <div className="tsw-cap-row" key={row.key}><Form.Item name={[row.name, 'instrumentId']} label="标的 ID" rules={[{ required: true }]}><Input /></Form.Item><Form.Item name={[row.name, 'maxWeightPercent']} label="最大权重 %" rules={[{ required: true }]}><InputNumber min={0} max={100} /></Form.Item><Button aria-label="删除标的上限" title="删除标的上限" icon={<DeleteOutlined />} onClick={() => remove(row.name)} /></div>)}</section>}</Form.List>
    <Button htmlType="submit" type="primary" title="预览政策" icon={<FileSearchOutlined />} loading={busy} data-testid="two-strategy-preview-policy">预览政策 v{context.policyVersion + 1}</Button>
  </Form>
}

export function TSWExecution({ busy, preview, cacheKey, initialValues,recordOnly=false }: { busy: boolean; preview: TSWPreview; cacheKey: string; initialValues?:Partial<PlatformExecution>;recordOnly?:boolean }) {
  const [form] = Form.useForm()
  const eventType = Form.useWatch('eventType', form)
  const included = Form.useWatch('snapshotIncludesExecution', form)
  return <Form form={form} layout="vertical" disabled={busy} initialValues={tswFormCache.get(cacheKey)??(recordOnly?{...initialValues,eventType:'fill'}:initialValues)} onValuesChange={(changed, values) => {
    if (Object.prototype.hasOwnProperty.call(changed, 'eventType')) {
      form.setFieldsValue({ snapshotIncludesExecution: undefined, positionEffectPolicy: undefined })
      tswFormCache.set(cacheKey, { ...values, snapshotIncludesExecution: undefined, positionEffectPolicy: undefined })
    } else tswFormCache.set(cacheKey, values)
  }} onFinish={values => {
    void (async () => {
      if (values.positionEffectPolicy === undefined || values.snapshotIncludesExecution === undefined) throw new PlatformWorkflowError('INPUT_REQUIRED', '请明确持仓处理方式及快照是否已含此事实')
      if (values.eventType !== 'fill' && (values.positionEffectPolicy === 'record_only' || values.snapshotIncludesExecution)) throw new PlatformWorkflowError('EXECUTION_EFFECT_INVALID', '仅实际成交可选择快照已含及仅记录模式')
      const payload: PlatformExecution = { reservationId: values.reservationId || null, legId: values.legId || null, brokerExecutionId: values.brokerExecutionId,
        eventType: values.eventType, instrumentId: values.instrumentId, direction: values.direction, quantity: platformDecimal(values.quantity), grossAmount: platformDecimal(values.grossAmount), feeAmount: platformDecimal(values.feeAmount), occurredAt: values.occurredAt, evidenceRef: values.evidenceRef,
        relatedFillId: values.relatedFillId || null, positionEffectPolicy: values.snapshotIncludesExecution ? 'record_only' : values.positionEffectPolicy, snapshotIncludesExecution: values.snapshotIncludesExecution }
      if(recordOnly&&(payload.eventType!=='fill'||payload.reservationId!==null||payload.legId!==null||payload.relatedFillId!==null
        ||!payload.snapshotIncludesExecution||payload.positionEffectPolicy!=='record_only'))throw Error('此入口仅记录已含在账户快照、无内部预留关联的真实成交；有关联的事件请从原计划回填')
      await preview('previewExecution', payload)
    })().catch(error => Modal.error({ title: '外部事实输入未完成', content: error.message }))
  }} data-testid="two-strategy-execution-form">
    <h2>外部事实</h2>
    {recordOnly&&<p>仅记录已包含在已确认快照中的真实成交，不改变持仓和现金；有原预留关联的事件从对应计划回填。</p>}
    <TSWFields fields={[{ name: 'eventType', label: '事件类型', kind: 'select', options: [{ value: 'submitted', label: '已提交委托（非成交）' }, { value: 'fill', label: '实际成交' }, { value: 'cancel', label: '已撤单' }, { value: 'settled', label: '已结算到账' }] }, { name: 'brokerExecutionId', label: '外部唯一事实 ID' }, { name: 'instrumentId', label: '标的 ID' }, { name: 'direction', label: '方向', kind: 'select', options: [{ value: 'buy', label: '买入' }, { value: 'sell', label: '卖出' }] }, { name: 'quantity', label: '数量（未知留空）', optional: true }, { name: 'grossAmount', label: '总金额（未知留空）', optional: true }, { name: 'feeAmount', label: '费用（未知留空）', optional: true }, { name: 'occurredAt', label: '发生时点（含时区）' }, { name: 'evidenceRef', label: '真实外部证据引用' }, { name: 'reservationId', label: '关联内部预留 ID', optional: true }, { name: 'legId', label: '关联建议腿 ID', optional: true }, { name: 'relatedFillId', label: '关联成交 ID', optional: eventType !== 'settled' }]} />
    <Form.Item name="snapshotIncludesExecution" label="当前资产快照是否已包含此成交" rules={[{ required: true, message: '请选择' }]}><Select aria-label="快照是否已含此成交" options={[...(eventType === 'fill' ? [{ value: true, label: '已包含，仅记录，不重复增减持仓' }] : []), { value: false, label: eventType === 'fill' ? '未包含' : '不适用（不是成交事件）' }]} onChange={value => { if (value) form.setFieldValue('positionEffectPolicy', 'record_only') }} /></Form.Item>
    <Form.Item name="positionEffectPolicy" label="持仓处理方式" rules={[{ required: true, message: '请选择' }]}><Select aria-label="持仓处理方式" disabled={included === true} options={[{ value: 'apply', label: '由服务端按事件类型核验入账' }, ...(eventType === 'fill' ? [{ value: 'record_only', label: '仅记录，不改变经济数量' }] : [])]} /></Form.Item>
    <Button htmlType="submit" type="primary" title="预览外部事实" icon={<FileSearchOutlined />} loading={busy} data-testid="two-strategy-preview-execution">预览外部事实</Button>
  </Form>
}

type TSWCacheEntry = {
  contextResult?: PlatformResult; readiness?: PlatformResult; history?: PlatformResult
  runResult?: PlatformResult; pending?: PlatformMutation; view?: string
}
// Account/version-scoped memory only: account facts are never placed in browser storage.
const tswCache = new Map<string, TSWCacheEntry>()
const tswLatest = new Map<string, string>()
const tswVersionMatches = (left: PlatformContext, right: PlatformContext) => left.revision === right.revision && left.snapshotVersion === right.snapshotVersion && left.policyVersion === right.policyVersion && left.sliceVersion === right.sliceVersion

function TSWBlockers({ result, navigate }: { result?: PlatformResult; navigate: (view: string) => void }) {
  const blockers = [...new Set([...(result?.blockers || []), ...(result?.nextActions || []).map(item => item.code).filter((code): code is string => !!code)])]
  if (!blockers.length && !result?.nextActions?.length) return null
  return <aside className="tsw-next" data-testid="two-strategy-next-actions"><h3>待补充与下一步</h3><ul>{blockers.map(code => {
    const next = result?.nextActions?.find(item => item.code === code)
    const target = code === 'NOT_INITIALIZED' || code === 'ACCOUNT_INPUT_REQUIRED' || next?.action === 'import_facts' ? 'facts' : code.includes('POLICY') || code.includes('ASSIGN') || code.includes('ALLOCATION') || next?.action === 'confirm_policy' ? 'policy' : null
    return <li key={code}><span>{next?.message || tswReason(code)}</span>{target && <Button size="small" type="link" icon={<ArrowRightOutlined />} title="补充资料" onClick={() => navigate(target)}>补充资料</Button>}</li>
  })}{(result?.nextActions || []).filter(item => !item.code).map((item, index) => <li key={`next-${index}`}>{item.message || '请补充当前账户适用证据'}</li>)}</ul><Collapse ghost size="small" items={[{ key: 'codes', label: '诊断详情', children: <code className="tsw-code">{blockers.join('\n')}</code> }]} /></aside>
}

export function TSWPayloadSummary({ kind, payload: raw, context, preserveAssignments=false }: { kind: string; payload: any; context: PlatformContext; preserveAssignments?:boolean }) {
  const payload = kind === 'previewFacts' && raw?.snapshot ? raw.snapshot : raw
  if (!payload || typeof payload !== 'object') return <Alert type="error" message="草稿内容不完整" />
  if (kind === 'previewFacts') {
    const rows = [...(payload.holdings || []), ...(context.snapshot?.holdings || []).filter(old => !(payload.holdings || []).some((row: any) => row.holdingId === old.holdingId)).map(old => ({ ...old, removed: true }))]
    return <>
    <Descriptions size="small" column={1} items={[
      { key: 'time', label: '事实时点', children: payload.asOf }, { key: 'currency', label: '币种', children: payload.currency },
      { key: 'cash', label: '可用 / 冻结 / 在途', children: `${context.snapshot ? [context.snapshot.cash.availableAmount, context.snapshot.cash.frozenAmount, context.snapshot.cash.inTransitAmount].map(value => value ?? '未知').join(' / ') + ' → ' : ''}${[payload.cash?.availableAmount, payload.cash?.frozenAmount, payload.cash?.inTransitAmount].map(value => value ?? '未知').join(' / ')}` },
      { key: 'change', label: '持仓行数', children: `${context.snapshot?.holdings.length ?? 0} → ${payload.holdings?.length ?? 0}` },
      { key: 'orders', label: '在途委托', children: `${payload.pendingOrders?.length ?? 0} 行` },
    ]} />
    <Table size="small" pagination={false} rowKey="holdingId" scroll={{ x: 700 }} dataSource={rows} columns={[
      { title: '代码', dataIndex: 'symbol' }, { title: '原持有', render: (_: unknown, row: any) => context.snapshot?.holdings.find(item => item.holdingId === row.holdingId)?.quantity ?? '未存档' }, { title: '新持有', render: (_: unknown, row: any) => row.removed ? '从快照移除' : row.quantity }, { title: '原成本 → 新成本', render: (_: unknown, row: any) => `${context.snapshot?.holdings.find(item=>item.holdingId===row.holdingId)?.costAmount??'未知'} → ${row.removed?'移除':row.costAmount??'未知'}` }, { title: '可卖', dataIndex: 'sellableQuantity', render: (value: string | null) => value ?? '未知' }, { title: '冻结', dataIndex: 'frozenQuantity', render: (value: string | null) => value ?? '未知' }, { title: '来源', dataIndex: 'sourceRef' },
    ]} />
    {raw?.reconciliation&&<Descriptions size="small" column={1} items={[
      {key:'coverage',label:'委托 / 成交覆盖',children:`${raw.reconciliation.rows?.length??0}条；服务端同事务核对原预留与已含事实`},
    ]}/>}
    {!!raw?.reconciliation?.rows?.length&&<Table data-testid="facts-reconciliation-summary" size="small" pagination={false} scroll={{x:1000}}
      rowKey={(row:any)=>`${row.reservationId}:${row.legId}:${row.eventId}`} dataSource={raw.reconciliation.rows} columns={[
        {title:'原预留 / 计划腿',render:(_:unknown,row:any)=>`${row.reservationId} / ${row.legId}`},
        {title:'策略仓',dataIndex:'instanceId'},
        {title:'覆盖类型',render:(_:unknown,row:any)=>({open_order:'仍挂单',included_fill:'快照已含成交',uncovered:'未反映在快照'} as Record<string,string>)[row.coverageKind]??row.coverageKind},
        {title:'数量 / 本金 / 费用',render:(_:unknown,row:any)=>`${row.coveredQuantity??'未知'} / ${row.coveredGross??'未知'} / ${row.coveredFee??'未知'}`},
        {title:'外部委托 / 事实',render:(_:unknown,row:any)=>`${row.brokerOrderId??'无'} / ${row.eventId??'无'}`},
        {title:'事实时点',dataIndex:'occurredAt'},{title:'覆盖来源',dataIndex:'evidenceRef'},
      ]}/>}
    {raw?.coverage&&<Descriptions size="small" column={1} items={[
      {key:'complete-holdings',label:'持仓覆盖确认',children:raw.coverage.holdingsComplete?'全部持仓已列明':'资料不完整'},
      {key:'complete-orders',label:'委托 / 在途核对',children:raw.coverage.ordersComplete?'已核对；不自动关闭旧义务':'尚未完整核对'},
    ]}/>}
    {context.assignment && <Alert type="info" showIcon message={preserveAssignments?'原归属、角色和未结义务由服务端连续性校验；不会因本次预览自动清空。':'确认新快照后，原分份会清空，需要重新确认策略分份。'} />}
  </>
  }
  if (kind === 'previewAssignment') return <><Descriptions size="small" column={1} items={[{ key: 'source', label: '源快照', children: payload.sourceSnapshotId }, { key: 'reason', label: '分份原因', children: payload.reason },{key:'effective',label:'归属生效时点',children:payload.effectiveAt??'按本次确认规则'}]} /><Table size="small" pagination={false} rowKey="sliceId" scroll={{ x: 650 }} dataSource={payload.allocations || []} columns={[
    { title: '持仓 ID', dataIndex: 'holdingId' }, { title: '策略', dataIndex: 'strategyKey', render: (value: string) => tswStrategies.find(item => item.value === value)?.label || value }, { title: '原分份', render: (_: unknown, row: any) => context.assignment?.allocations.find(item => item.sliceId === row.sliceId)?.allocatedQuantity ?? '未分配' }, { title: '新分份', dataIndex: 'allocatedQuantity' }, { title: '篮子', dataIndex: 'basketId' },
  ]} /></>
  if (kind === 'previewPolicy') return <Descriptions size="small" column={1} items={[
    { key: 'strategy', label: '策略', children: tswStrategies.find(item => item.value === payload.strategyKey)?.label },
    { key: 'version', label: '政策版本', children: `${context.policyVersion} → ${payload.policyVersion}` }, { key: 'stage', label: '当前阶段', children: `${context.policy?.activeStageId ?? '未确认'} → ${payload.activeStageId ?? '未指定'}` },
    ...(['weights', 'terminalWeights'] as const).filter(key => payload.constraints?.[key]).map(key => ({ key, label: key === 'weights' ? '当前四桶 %' : '终局四桶 %', children: `${['cash', 'gold', 'bond', 'equity'].map(bucket => context.policy?.constraints[key]?.[bucket as 'cash'|'gold'|'bond'|'equity']??'未知').join(' / ')} → ${['cash', 'gold', 'bond', 'equity'].map(bucket => payload.constraints[key][bucket]).join(' / ')}` })),
    ...(['maxSingleAmount', 'maxBatchAmount', 'cashCapacity', 'maxLossPercent', 'driftThresholdPercentagePoints'] as const).map((key, index) => ({ key, label: ['单次上限', '批次上限', '现金容量', '最大风险 %', '漂移阈值'][index], children: `${context.policy?.constraints[key] ?? '未知'} → ${payload.constraints?.[key] ?? '未知'}` })),
    { key: 'release', label: '固定规则', children: payload.releaseId }, { key: 'weights-note', label: '桶顺序', children: '现金 / 黄金 / 债券 / 权益' },
  ]} />
  return <Descriptions size="small" column={1} items={[
    { key: 'type', label: '事件', children: ({ submitted: '提交委托（不是成交）', fill: '实际成交', cancel: '撤单', settled: '结算到账' } as Record<string, string>)[payload.eventType] },
    {key:'reservation',label:'原预留 / 计划腿',children:`${payload.reservationId??'无内部预留'} / ${payload.legId??'无关联腿'}`},
    {key:'external-id',label:'外部唯一事实',children:payload.brokerExecutionId},
    { key: 'instrument', label: '标的 / 方向', children: `${payload.instrumentId} / ${payload.direction === 'buy' ? '买入' : '卖出'}` },
    { key: 'quantity', label: '数量 / 金额 / 费用', children: [payload.quantity, payload.grossAmount, payload.feeAmount].map(value => value ?? '未知').join(' / ') },
    { key: 'effect', label: '持仓处理', children: payload.positionEffectPolicy === 'record_only' ? '仅记录，不改变经济数量' : '服务端核验后应用事实' },
    { key: 'included', label: '快照已含此事实', children: payload.snapshotIncludesExecution ? '是' : '否' },
    { key: 'time', label: '发生时点', children: payload.occurredAt }, { key: 'fill', label: '关联成交', children: payload.relatedFillId ?? '无' }, { key: 'evidence', label: '外部证据', children: payload.evidenceRef },
  ]} />
}

function TSWJsonImport({ busy, preview }: { busy: boolean; preview: TSWPreview }) {
  const [kind, setKind] = useState<PlatformAction>('previewFacts')
  const [source, setSource] = useState('')
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const importFile = async (file?: File) => {
    if (!file) return
    try {
      if (file.size > 512 * 1024) throw new Error('单个 JSON 文件不能超过 512 KiB')
      const content = await file.text(); parsePlatformJson(content); setSource(content); setError('')
    } catch (err) { setError(err instanceof Error ? err.message : '文件读取失败') }
  }
  return <Collapse className="tsw-import" items={[{ key: 'import', label: '本机 JSON 导入 / 高级编辑', children: <Space direction="vertical" style={{ width: '100%' }}>
    <div className="tsw-toolbar"><Select aria-label="导入内容类型" value={kind} onChange={setKind} options={[{ value: 'previewFacts', label: '资产快照' }, { value: 'previewAssignment', label: '策略分份' }, { value: 'previewPolicy', label: '政策' }, { value: 'previewExecution', label: '外部事实' }]} /><Button icon={<UploadOutlined />} title="选择本机 JSON" disabled={busy} onClick={() => input.current?.click()}>选择文件</Button></div>
    <input ref={input} type="file" accept=".json,application/json" hidden onChange={event => { void importFile(event.target.files?.[0]); event.target.value = '' }} />
    <Input.TextArea aria-label="高级 JSON 编辑" value={source} onChange={event => setSource(event.target.value)} autoSize={{ minRows: 4, maxRows: 12 }} spellCheck={false} />
    {error && <Alert type="error" message={error} />}
    <Button icon={<FileSearchOutlined />} title="预览导入内容" disabled={!source || busy} data-testid="two-strategy-preview-import" onClick={() => {
      void (async () => {
        let payload = parsePlatformJson(source)
        if (kind === 'previewPolicy' && payload && typeof payload === 'object' && !Array.isArray(payload)) {
          const core: Record<string, unknown> = { ...payload }
          delete core.policyHash; delete core.activatedAt; delete core.humanReceiptRef
          payload = { ...core, policyHash: await platformSha256(core), activatedAt: null, humanReceiptRef: null }
        }
        await preview(kind, payload); setError('')
      })().catch(err => setError(err instanceof Error ? err.message : '导入失败'))
    }}>预览导入内容</Button>
  </Space> }]} />
}

function TSWAccountWorkspace({ accountId }: { accountId: string }) {
  const cached = tswCache.get(tswLatest.get(accountId) || '')
  const [contextResult, setContextResult] = useState<PlatformResult | undefined>(cached?.contextResult)
  const [readiness, setReadiness] = useState<PlatformResult | undefined>()
  const [history, setHistory] = useState<PlatformResult | undefined>(cached?.history)
  const [runResult, setRunResult] = useState<PlatformResult | undefined>(cached?.runResult ? { ...cached.runResult, stale: true } : undefined)
  const [view, setView] = useState(cached?.view || 'facts')
  const [strategy, setStrategy] = useState<PlatformStrategyKey>(cached?.contextResult?.context?.policy?.strategyKey || 'permanent_portfolio')
  const [loading, setLoading] = useState(!cached?.contextResult)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<PlatformWorkflowError | null>(null)
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState<PlatformMutation | undefined>(cached?.pending)
  const [draft, setDraft] = useState<{ value: PlatformDraft; context: PlatformContext } | null>(null)
  const [decision, setDecision] = useState<'accepted' | 'rejected' | 'modified' | null>(null)
  const [editedLegs, setEditedLegs] = useState<PlatformAdviceLeg[]>([])
  const [pollStopped, setPollStopped] = useState(false)
  const [mutationResult, setMutationResult] = useState<PlatformResult | undefined>()
  const mounted = useRef(true)
  const actionLock = useRef(false)
  const loadSequence = useRef(0)
  const controllers = useRef(new Set<AbortController>())
  const context = contextResult?.context || tswEmptyContext()
  const contextRef = useRef(context); contextRef.current = context
  const stateRef = useRef<TSWCacheEntry>({}); stateRef.current = { contextResult, readiness, history, runResult, pending, view }
  const run = runResult?.run
  const versionKey = tswVersionKey(accountId, context)
  const isStale = runResult?.stale !== false || !!(run?.expiresAt && Date.parse(run.expiresAt) <= Date.now())
  const validLegs = !!run?.advice?.legs?.length && run.status === 'succeeded' && !run.decisionStatus && !run.blockers?.length && !isStale
    && readiness?.currentManualPlanningEligible === true && run.planningIdentity === contextResult?.planningSourceIdentity
  const reportError = (err: unknown) => { if (mounted.current) setError(err instanceof PlatformWorkflowError ? err : new PlatformWorkflowError('LOCAL_ERROR', err instanceof Error ? err.message : '操作未完成')) }
  const withController = async <T,>(work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const controller = new AbortController(); controllers.current.add(controller)
    try { return await work(controller.signal) } finally { controllers.current.delete(controller) }
  }
  const mergeRun = (result: PlatformResult) => {
    if (!mounted.current) return
    setRunResult(result)
    if (result.run) setHistory(previous => previous ? { ...previous, runs: [result.run!, ...(previous.runs || []).filter(row => row.id !== result.run!.id)] } : previous)
  }
  const load = async () => {
    if (actionLock.current) return
    const sequence = ++loadSequence.current
    setLoading(true); setError(null)
    try {
      const [c, r, h] = await withController(signal => Promise.all([platformWorkflowService.context(accountId, signal), platformWorkflowService.readiness(accountId, signal), platformWorkflowService.history(accountId, null, signal)]))
      if (!mounted.current || sequence !== loadSequence.current) return
      if (!c.context || c.accountId !== accountId || r.accountId !== accountId || h.accountId !== accountId) throw new PlatformWorkflowError('ACCOUNT_MISMATCH', '服务返回的账户或上下文不匹配')
      const hash = await platformSha256(c.context)
      if (!mounted.current || sequence !== loadSequence.current) return
      setContextResult(c); setReadiness(r); setHistory(h); setStrategy(c.context.policy?.strategyKey || strategy)
      setDraft(null); setDecision(null); setMutationResult(undefined)
      const latest = h.runs?.[0]
      setRunResult(latest ? { ...h, run: latest, stale: latest.contextHash !== hash || latest.planningIdentity !== c.planningSourceIdentity, runId: latest.id, operationId: latest.operationId } : undefined)
      setPollStopped(false)
    } catch (err) { if (sequence === loadSequence.current) reportError(err) } finally { if (mounted.current && sequence === loadSequence.current) setLoading(false) }
  }
  useEffect(() => {
    mounted.current = true
    // Hot navigation reuses the exact account/version. No focus-based refresh or retry loop.
    if (!cached?.contextResult) void load()
    else {
      // Cached content is historical until a cheap current identity/readiness probe agrees.
      setReadiness(undefined); setRunResult(previous => previous ? { ...previous, stale: true } : previous)
      void withController(signal => platformWorkflowService.context(accountId, signal)).then(async current => {
        if (!mounted.current || current.accountId !== accountId || !current.context) return
        if (tswVersionKey(accountId, current.context) !== tswVersionKey(accountId, cached.contextResult!.context!)) { await load(); return }
        const currentHash = await platformSha256(current.context)
        if (!mounted.current) return
        setContextResult(current); setReadiness(current.currentReadiness)
        setRunResult(previous => previous?.run ? { ...previous, stale: previous.run.contextHash !== currentHash || previous.run.planningIdentity !== current.planningSourceIdentity } : previous)
      }).catch(reportError)
    }
    return () => {
      mounted.current = false; loadSequence.current++; controllers.current.forEach(controller => controller.abort()); controllers.current.clear()
      const state = stateRef.current
      if (state.contextResult?.context) {
        const key = tswVersionKey(accountId, state.contextResult.context)
        tswLatest.set(accountId, key); tswCache.set(key, state)
      }
    }
    // Account identity is the lifecycle boundary; switching accounts remounts this component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId])
  useEffect(() => {
    tswLatest.set(accountId, versionKey); tswCache.set(versionKey, stateRef.current)
  }, [accountId, versionKey, contextResult, readiness, history, runResult, pending, view])

  const readRun = async (runId: string, signal?: AbortSignal) => {
    const result = await platformWorkflowService.run(accountId, runId, signal)
    if (!mounted.current || signal?.aborted) return result
    if (result.accountId !== accountId) throw new PlatformWorkflowError('ACCOUNT_MISMATCH', '运行记录账户不匹配')
    mergeRun(result)
    if (result.context) {
      if (!tswVersionMatches(result.context, contextRef.current)) setReadiness(undefined)
      setContextResult(previous => previous ? { ...previous, context: result.context } : result)
    }
    return result
  }
  useEffect(() => {
    if (!run || !tswRunning(run) || pollStopped) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let inFlight = false
    const controller = new AbortController(); controllers.current.add(controller)
    const delay = Math.max(2000, runResult?.pollAfterMs || 2000)
    // A false connectivity hint can coexist with a working loopback API.
    // Actual request failures stop polling; hidden views still pause.
    const schedule = () => { if (!disposed && document.visibilityState === 'visible') timer = setTimeout(() => { void tick() }, delay) }
    const tick = async () => {
      if (disposed || inFlight || document.visibilityState !== 'visible') return
      inFlight = true
      try {
        const result = await platformWorkflowService.run(accountId, run.id, controller.signal)
        if (disposed) return
        if (result.accountId !== accountId) throw new PlatformWorkflowError('ACCOUNT_MISMATCH', '运行记录账户不匹配')
        mergeRun(result)
        if (tswRunning(result.run)) schedule()
      } catch (err) { if (!disposed) { reportError(err); setPollStopped(true) } }
      finally { inFlight = false }
    }
    const resume = () => { if (timer) clearTimeout(timer); if (document.visibilityState === 'visible') void tick() }
    document.addEventListener('visibilitychange', resume); window.addEventListener('online', resume)
    schedule()
    return () => { disposed = true; if (timer) clearTimeout(timer); controller.abort(); controllers.current.delete(controller); document.removeEventListener('visibilitychange', resume); window.removeEventListener('online', resume) }
    // A single timer owns this run; progress updates do not restart its polling interval.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, run?.id, run?.status, pollStopped])

  const send = async (mutation: PlatformMutation) => {
    setPending(mutation)
    // Persist before fetch, including when navigation interrupts a response after the server commits.
    stateRef.current.pending = mutation
    tswCache.set(versionKey, { ...stateRef.current, pending: mutation })
    try {
      const result = await withController(signal => platformWorkflowService.mutate(mutation, signal))
      if (!mounted.current) return
      if (result.accountId !== accountId) throw new PlatformWorkflowError('ACCOUNT_MISMATCH', '操作返回了其他账户')
      setPending(undefined); stateRef.current.pending = undefined
      setMutationResult(result)
      if (result.context) { setContextResult(previous => ({ ...(previous || result), ...result, context: result.context })); setReadiness(undefined) }
      if (result.run) { mergeRun({ ...result, stale: result.stale ?? (mutation.action === 'startRun' ? false : runResult?.stale ?? true) }); setPollStopped(false) }
      if (['failed', 'denied', 'insufficient', 'blocked_external'].includes(result.status)) {
        throw new PlatformWorkflowError('ACTION_INCOMPLETE', '操作尚未完成，请核对待补充项')
      }
      if (result.draft) setDraft({ value: result.draft, context: contextRef.current })
      if (mutation.action === 'startRun' && !result.run && result.runId) {
        await withController(signal => readRun(result.runId!, signal)); setPollStopped(false)
      }
      if (result.status === 'succeeded' && ['confirmFacts', 'confirmAssignment', 'activatePolicy', 'confirmExecution'].includes(mutation.action)) {
        setDraft(null); setRunResult(previous => previous ? { ...previous, stale: true } : previous)
        setNotice('已保存确认记录。请检查下一步就绪状态。')
      }
      if (result.status === 'succeeded' && mutation.action === 'decidePlan') { setDecision(null); setNotice('决定已保存。内部预留不代表券商委托或实际成交。') }
    } catch (err) {
      if (err instanceof PlatformWorkflowError && !err.retryable) { if (mounted.current) setPending(undefined); stateRef.current.pending = undefined }
      throw err
    }
  }
  const mutate = async (action: PlatformAction, payload: unknown, confirmed = false, expected = contextRef.current) => {
    if (actionLock.current || pending) return
    actionLock.current = true; setBusy(true); setError(null); setNotice('')
    try { await send(await preparePlatformMutation(accountId, action, payload, expected, confirmed)) }
    catch (err) { reportError(err) }
    finally { actionLock.current = false; if (mounted.current) setBusy(false) }
  }
  const preview: TSWPreview = async (action, payload) => {
    if (action === 'previewExecution' && payload && typeof payload === 'object') {
      const fact = payload as PlatformExecution
      if (fact.eventType !== 'fill' && (fact.positionEffectPolicy === 'record_only' || fact.snapshotIncludesExecution)) throw new PlatformWorkflowError('EXECUTION_EFFECT_INVALID', '仅实际成交可使用仅记录模式')
      if (fact.snapshotIncludesExecution && fact.positionEffectPolicy !== 'record_only') throw new PlatformWorkflowError('EXECUTION_EFFECT_INVALID', '快照已含成交时必须仅记录')
      if (fact.eventType === 'settled' && !fact.relatedFillId) throw new PlatformWorkflowError('RELATED_FILL_REQUIRED', '结算事件必须关联真实成交 ID')
    }
    await mutate(action, payload)
  }
  const confirmDraft = async () => {
    if (!draft) return
    if (!tswVersionMatches(draft.context, contextRef.current)) { reportError(new PlatformWorkflowError('VERSION_CONFLICT', tswReason('VERSION_CONFLICT'))); setDraft(null); return }
    const action = ({ previewFacts: 'confirmFacts', previewAssignment: 'confirmAssignment', previewPolicy: 'activatePolicy', previewExecution: 'confirmExecution' } as Partial<Record<PlatformAction, PlatformAction>>)[draft.value.kind]
    if (action) await mutate(action, { draftId: draft.value.id }, true, draft.context)
  }
  const retry = async () => {
    if (!pending || actionLock.current) return
    actionLock.current = true; setBusy(true); setError(null)
    try { await send(pending) } catch (err) { reportError(err) } finally { actionLock.current = false; if (mounted.current) setBusy(false) }
  }
  const openRun = async (row: PlatformRun) => {
    if (busy || loading) return
    setLoading(true); setError(null)
    try { await withController(signal => readRun(row.id, signal)); setView('advice'); setPollStopped(false) }
    catch (err) { reportError(err) } finally { if (mounted.current) setLoading(false) }
  }
  const checkReadiness = async () => {
    setLoading(true); setError(null)
    try {
      const result = await withController(signal => platformWorkflowService.readiness(accountId, signal))
      if (!mounted.current) return
      if (result.accountId !== accountId || !result.context) throw new PlatformWorkflowError('ACCOUNT_MISMATCH', '就绪结果账户不匹配')
      const identity = await platformSha256(result.context)
      if (!mounted.current) return
      setReadiness(result); setContextResult(previous => ({ ...(previous || result), ...result }))
      setRunResult(previous => previous?.run ? { ...previous, stale: previous.run.contextHash !== identity || previous.run.planningIdentity !== result.planningSourceIdentity } : previous)
    } catch (err) { reportError(err) } finally { if (mounted.current) setLoading(false) }
  }
  const loadMore = async () => {
    if (!history?.nextCursor || loading) return
    setLoading(true)
    try {
      const next = await withController(signal => platformWorkflowService.history(accountId, history.nextCursor!, signal))
      if (mounted.current) {
        if (next.accountId !== accountId) throw new PlatformWorkflowError('ACCOUNT_MISMATCH', '历史记录账户不匹配')
        setHistory(previous => ({ ...next, runs: [...(previous?.runs || []), ...(next.runs || []).filter(row => !previous?.runs?.some(old => old.id === row.id))] }))
      }
    } catch (err) { reportError(err) } finally { if (mounted.current) setLoading(false) }
  }
  const historyTable = (rows: PlatformRun[]) => <Table size="small" rowKey="id" pagination={false} dataSource={rows} scroll={{ x: 640 }} locale={{ emptyText: '暂无已保存运行' }} columns={[
    { title: '创建时点', dataIndex: 'createdAt', width: 210 }, { title: '策略', dataIndex: 'strategyKey', render: (value: string) => tswStrategies.find(item => item.value === value)?.label || value },
    { title: '状态', dataIndex: 'status', render: (value: string) => <Tag color={value === 'succeeded' ? 'green' : value === 'failed' ? 'red' : 'default'}>{tswStatuses[value] || '未知'}</Tag> },
    { title: '记录', key: 'open', width: 100, render: (_: unknown, row: PlatformRun) => <Button icon={<FolderOpenOutlined />} title="只读查看运行" disabled={loading || busy} onClick={() => { void openRun(row) }} data-testid={`two-strategy-open-run-${row.id}`}>查看</Button> },
  ]} />
  const shownBlockers = mutationResult?.blockers?.length ? mutationResult : readiness || contextResult
  const allRuns = history?.runs || []
  const failedRuns = allRuns.filter(row => ['failed', 'cancelled', 'blocked_external'].includes(row.status))
  const locked = busy || loading || !!pending || !contextResult
  return <>
    <div className="tsw-account-line"><span>账户：<strong data-testid="two-strategy-active-account">{accountId}</strong></span><span data-testid="two-strategy-context-version">快照 v{context.snapshotVersion} · 政策 v{context.policyVersion} · 分份 v{context.sliceVersion}</span><Button icon={<ReloadOutlined />} title="手动重新读取账户" disabled={busy || !!pending} loading={loading} onClick={() => { void load() }} data-testid="two-strategy-refresh">重新读取</Button></div>
    {error && <Alert type="error" showIcon message={tswReasons[error.code] || (/^[A-Z][A-Z0-9_]+$/.test(error.message) ? '操作未完成，请核对输入或重新读取账户' : error.message)} description={<Space wrap>{error.retryable && <span>未自动重试</span>}<Collapse ghost size="small" items={[{ key: 'code', label: '诊断详情', children: <code>{error.code}</code> }]} />{pending && <Button icon={<ReloadOutlined />} title="以原幂等请求重试" loading={busy} onClick={() => { void retry() }} data-testid="two-strategy-retry-mutation">重试原请求</Button>}{!pending && <Button icon={<ReloadOutlined />} title="重新读取状态" disabled={busy} onClick={() => { void load() }}>重新读取</Button>}</Space>} />}
    {pending && !error && <Alert type="info" message="请求正在处理；中断后可使用同一请求标识重试。" action={!busy ? <Button icon={<ReloadOutlined />} title="重试原请求" onClick={() => { void retry() }}>重试原请求</Button> : undefined} />}
    {notice && <Alert type="success" showIcon message={notice} closable onClose={() => setNotice('')} />}
    {loading && !contextResult ? <div className="tsw-loading"><Spin tip="读取账户" /></div> : <>
      <Tabs activeKey={view} onChange={key => { setView(key); setDecision(null) }} data-testid="two-strategy-navigation" items={[
        { key: 'facts', label: <span><WalletOutlined /> 资产事实</span>, children: <div data-testid="two-strategy-view-facts"><TSWFacts key={`facts-${versionKey}`} accountId={accountId} principalId={contextResult?.principalId || ''} context={context} busy={locked} preview={preview} legacySourceIdentity /><TSWJsonImport busy={locked} preview={preview} /></div> },
        { key: 'policy', label: <span><PartitionOutlined /> 份额与政策</span>, children: <div data-testid="two-strategy-view-policy"><h2>份额与政策</h2><TSWAssignment key={`assignment-${versionKey}`} accountId={accountId} context={context} busy={locked} preview={preview} /><div className="tsw-divider" /><TSWPolicy key={`policy-${versionKey}`} accountId={accountId} context={context} busy={locked} preview={preview} /></div> },
        { key: 'advice', label: <span><FileSearchOutlined /> 建议 / 确认</span>, children: <div data-testid="two-strategy-view-advice"><div className="tsw-toolbar"><h2>建议与确认</h2><Space wrap><Select aria-label="选择策略" value={strategy} onChange={setStrategy} disabled={locked || tswRunning(run)} options={tswStrategies} /><Button icon={<FileSearchOutlined />} title="检查当前就绪状态" disabled={locked} onClick={() => {
          void checkReadiness()
        }} data-testid="two-strategy-check-readiness">就绪检查</Button><Button type="primary" icon={<PlayCircleOutlined />} title="启动本次建议核对" disabled={locked || tswRunning(run)} loading={busy} onClick={() => { void mutate('startRun', { strategyKey: strategy }) }} data-testid="two-strategy-start-run">开始核对</Button></Space></div>
          {readiness && <Tag color={readiness.currentManualPlanningEligible === true ? 'green' : 'gold'}>{readiness.currentManualPlanningEligible === true ? '当前输入具备人工计划条件' : '当前输入尚不完整'}</Tag>}
          {run ? <section className="tsw-run" data-testid="two-strategy-run"><div className="tsw-toolbar"><h3>{tswStrategies.find(item => item.value === run.strategyKey)?.label} · {tswStatuses[run.status]}</h3><Space wrap>{tswRunning(run) && <Button icon={<StopOutlined />} title="取消运行" disabled={locked} onClick={() => { void mutate('cancelRun', { runId: run.id }) }} data-testid="two-strategy-cancel-run">取消</Button>}<Button icon={<ReloadOutlined />} title="读取本次运行，不重新启动" disabled={busy || loading} onClick={() => { void openRun(run) }} data-testid="two-strategy-read-run">读取状态</Button><Button icon={<DownloadOutlined />} title="下载运行审阅记录" onClick={() => tswDownload(`${accountId}-${run.id}.json`, runResult)}>下载记录</Button></Space></div>
            <Descriptions column={1} size="small" items={[{ key: 'id', label: '运行 ID', children: run.id }, { key: 'operation', label: '任务 ID', children: run.operationId }, { key: 'time', label: '创建时点', children: run.createdAt }, { key: 'phase', label: '实际进度', children: `${tswPhases[run.progress?.phase] || run.progress?.phase || '未知'} · ${run.progress?.completedUnits ?? '未知'} / ${run.progress?.totalUnits ?? '未知'}` }]} />
            {run.progress?.totalUnits != null && run.progress.totalUnits > 0 && run.progress.completedUnits != null && <Progress percent={Math.max(0, Math.min(100, Math.floor(run.progress.completedUnits / run.progress.totalUnits * 100)))} status={run.status === 'failed' ? 'exception' : tswRunning(run) ? 'active' : 'normal'} />}
            {isStale && <Alert type="warning" showIcon message="此记录与当前版本不一致或已过期，仅供历史审阅。" />}
            {pollStopped && tswRunning(run) && <Alert type="warning" message="状态查询已暂停，请手动读取一次以恢复。" />}
            <TSWBlockers result={{ ...(runResult || contextResult!), blockers: run.blockers || [] }} navigate={setView} />
            {run.advice?.legs?.length ? <><Table size="small" rowKey="id" pagination={false} scroll={{ x: 760 }} dataSource={run.advice.legs} columns={[{ title: '标的', dataIndex: 'instrumentId' }, { title: '方向', dataIndex: 'direction', render: (value: string) => value === 'buy' ? '买入' : '卖出' }, { title: '数量', dataIndex: 'quantity' }, { title: '价格', dataIndex: 'price' }, { title: '金额', dataIndex: 'amount' }, { title: '费用', dataIndex: 'fee' }, { title: '依据', dataIndex: 'sourceRef' }]} />
              {validLegs && <Space wrap className="tsw-actions"><Button type="primary" icon={<CheckOutlined />} title="审阅并接受计划" disabled={locked} onClick={() => { setDecision('accepted'); setEditedLegs(run.advice!.legs.map(leg => ({ ...leg }))) }} data-testid="two-strategy-accept-plan">审阅并接受</Button><Button icon={<EditOutlined />} title="修改计划后确认" disabled={locked} onClick={() => { setDecision('modified'); setEditedLegs(run.advice!.legs.map(leg => ({ ...leg }))) }} data-testid="two-strategy-modify-plan">修改</Button><Button danger icon={<CloseOutlined />} title="拒绝计划" disabled={locked} onClick={() => { setDecision('rejected'); setEditedLegs(run.advice!.legs.map(leg => ({ ...leg }))) }} data-testid="two-strategy-reject-plan">拒绝</Button></Space>}
            </> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有可接受的交易建议" />}
            <Collapse ghost items={[{ key: 'evidence', label: '运行依据与原始详情', children: <pre className="tsw-code">{JSON.stringify(run, null, 2)}</pre> }]} />
          </section> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无已保存结果" />}
        </div> },
        { key: 'execution', label: <span><CheckOutlined /> 外部事实</span>, children: <div data-testid="two-strategy-view-execution"><TSWExecution key={`execution-${versionKey}`} cacheKey={`${versionKey}:execution`} busy={locked} preview={preview} /></div> },
        { key: 'history', label: <span><HistoryOutlined /> 历史</span>, children: <div data-testid="two-strategy-view-history"><div className="tsw-toolbar"><h2>已保存历史</h2><Button icon={<DownloadOutlined />} title="下载当前历史页" disabled={!allRuns.length} onClick={() => tswDownload(`${accountId}-history.json`, history)}>下载本页</Button></div>{historyTable(allRuns.filter(row => !failedRuns.includes(row)))}{failedRuns.length > 0 && <Collapse items={[{ key: 'failed', label: `失败 / 取消 / 缺项记录（${failedRuns.length}）`, children: historyTable(failedRuns) }]} />}{history?.nextCursor && <Button icon={<HistoryOutlined />} title="读取下一页历史" loading={loading} onClick={() => { void loadMore() }} data-testid="two-strategy-history-more">下一页</Button>}</div> },
      ]} />
      <TSWBlockers result={shownBlockers} navigate={setView} />
    </>}
    {mutationResult?.plan != null && <Collapse items={[{ key: 'receipt', label: '已保存决定 / 内部预留回执', children: <pre className="tsw-code" data-testid="two-strategy-plan-receipt">{JSON.stringify(mutationResult.plan, null, 2)}</pre> }]} />}
    <Modal open={!!draft} title="核对本次变更" onCancel={() => { if (!busy) setDraft(null) }} footer={<Space wrap><Button icon={<CloseOutlined />} title="返回修改" disabled={busy} onClick={() => setDraft(null)}>返回修改</Button><Button type="primary" icon={<CheckOutlined />} title="确认此批变更" loading={busy} disabled={!!pending || !draft} onClick={() => { void confirmDraft() }} data-testid="two-strategy-confirm-draft">确认此批变更</Button></Space>} width={880} destroyOnClose maskClosable={!busy}>
      {draft && <div className="tsw"><div className="tsw-account-line">账户：<strong>{accountId}</strong><span>快照 v{draft.context.snapshotVersion} · 政策 v{draft.context.policyVersion} · 分份 v{draft.context.sliceVersion}</span></div><TSWPayloadSummary kind={draft.value.kind} payload={draft.value.payload} context={draft.context} /><Collapse ghost items={[{ key: 'raw', label: '完整草稿与摘要', children: <><code className="tsw-code">{draft.value.payloadHash}</code><pre className="tsw-code">{JSON.stringify(draft.value.payload, null, 2)}</pre></> }]} /></div>}
    </Modal>
    <Modal open={!!decision} title={decision === 'modified' ? '修改并确认计划' : decision === 'rejected' ? '确认拒绝计划' : '确认接受计划'} width={880} destroyOnClose onCancel={() => { if (!busy) setDecision(null) }} footer={<Space wrap><Button icon={<CloseOutlined />} title="返回" disabled={busy} onClick={() => setDecision(null)}>返回</Button><Button type="primary" danger={decision === 'rejected'} icon={<CheckOutlined />} title="保存本次决定" loading={busy} disabled={!!pending || !validLegs} data-testid="two-strategy-confirm-decision" onClick={() => {
      if (!run || !decision || !validLegs) return
      if (run.expiresAt && Date.parse(run.expiresAt) <= Date.now()) { setDecision(null); setRunResult(previous => previous ? { ...previous, stale: true } : previous); reportError(new PlatformWorkflowError('STALE_INPUT', tswReason('STALE_INPUT'))); return }
      try {
        const legs = editedLegs.map(leg => ({ ...leg, quantity: platformDecimal(leg.quantity, false)!, price: platformDecimal(leg.price, false)!, amount: platformDecimal(leg.amount, false)!, fee: platformDecimal(leg.fee, false)! }))
        void mutate('decidePlan', { runId: run.id, decision, ...(decision === 'modified' ? { legs } : {}) }, true)
      } catch (err) { reportError(err) }
    }}>保存决定</Button></Space>}>
      <div className="tsw"><p>账户：<strong>{accountId}</strong> · {decision === 'rejected' ? '拒绝本次建议' : '仅保存人工计划和内部预留，不创建券商订单'}</p><Table size="small" rowKey="id" pagination={false} dataSource={editedLegs} scroll={{ x: 730 }} columns={[
        { title: '标的', dataIndex: 'instrumentId', width: 160 }, { title: '方向', dataIndex: 'direction', width: 70, render: (value: string) => value === 'buy' ? '买入' : '卖出' },
        ...(['quantity', 'price', 'amount', 'fee'] as const).map((key, index) => ({ title: ['数量', '价格', '金额', '费用'][index], key, width: 140, render: (_: unknown, row: PlatformAdviceLeg) => decision === 'modified' ? <div><span className="tsw-before">原 {run?.advice?.legs.find(leg => leg.id === row.id)?.[key]}</span><Input aria-label={`${row.instrumentId}${['数量', '价格', '金额', '费用'][index]}`} value={row[key]} onChange={event => setEditedLegs(previous => previous.map(leg => leg.id === row.id ? { ...leg, [key]: event.target.value } : leg))} /></div> : row[key] })),
      ]} /></div>
    </Modal>
  </>
}

/** Development-only account workflow; the legacy/default strategy workspace stays unchanged. */
export function TwoStrategyWorkspace() {
  const [accounts, setAccounts] = useState<string[]>([])
  const [inputKind, setInputKind] = useState('unverified')
  const [sessionScope, setSessionScope] = useState('')
  const [accountId, setAccountId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const listAbort = useRef<AbortController | null>(null)
  const loadAccounts = async () => {
    listAbort.current?.abort()
    const controller = new AbortController(); listAbort.current = controller
    setLoading(true); setError('')
    try {
      const result = await platformWorkflowService.accounts(controller.signal)
      if (controller.signal.aborted) return
      const scope = JSON.stringify([result.principalId, [...result.scopes].sort(), [...result.allowedAccounts].sort()])
      if (scope !== tswSessionScope) { tswCache.clear(); tswLatest.clear(); tswFormCache.clear(); tswSessionScope = scope }
      setSessionScope(scope)
      setInputKind(result.inputKind)
      const ids = [...new Set(result.allowedAccounts || [])]
      setAccounts(ids); setAccountId(previous => ids.includes(previous) ? previous : ids[0] || '')
    } catch (err) { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '账户读取失败') }
    finally { if (!controller.signal.aborted) setLoading(false) }
  }
  useEffect(() => { void loadAccounts(); return () => listAbort.current?.abort() }, [])
  return <main className="tsw" data-testid="two-strategy-workspace">
    <style>{`
      .tsw{width:100%;min-width:0;color:#202621;font-size:14px;letter-spacing:0}
      .tsw *{box-sizing:border-box;letter-spacing:0}
      .tsw h1{font-size:22px;line-height:1.4;margin:0;font-weight:650}
      .tsw h2{font-size:18px;line-height:1.5;margin:0 0 14px;font-weight:600}
      .tsw h3{font-size:14px;line-height:1.5;margin:12px 0;font-weight:600}
      .tsw p{font-size:14px;line-height:1.6}
      .tsw .ant-form-item-label>label,.tsw .ant-input,.tsw .ant-select,.tsw .ant-btn,.tsw .ant-table,.tsw .ant-descriptions,.tsw .ant-tabs-tab{font-size:14px}
      .tsw .ant-form-item-label{white-space:normal;overflow:visible}
      .tsw .ant-form-item-label>label{height:auto;white-space:normal;line-height:1.5}
      .tsw .ant-btn{white-space:normal;min-height:32px;height:auto;line-height:1.4;padding-top:5px;padding-bottom:5px}
      .tsw .ant-btn-icon-only{width:32px;height:32px;padding:4px}
      .tsw .ant-form-item{margin-bottom:14px;min-width:0}
      .tsw .ant-alert{margin:12px 0;border-radius:6px}
      .tsw .ant-alert-message,.tsw .ant-alert-description,.tsw .ant-descriptions-item-content{overflow-wrap:anywhere}
      .tsw .ant-table-wrapper{max-width:100%;min-width:0;margin-bottom:14px}
      .tsw .ant-table-cell{overflow-wrap:anywhere}
      .tsw .ant-tabs-content-holder,.tsw .ant-tabs-tabpane,.tsw .ant-space-item{min-width:0}
      .tsw .ant-collapse{border-radius:6px;margin:14px 0;background:#fff}
      .tsw .ant-input-number{max-width:100%}
      .tsw-header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:4px 0 18px;border-bottom:1px solid #dce3de}
      .tsw-heading{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
      .tsw-account-picker{width:270px;max-width:100%}
      .tsw-account-line{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:12px 0;color:#546057;overflow-wrap:anywhere}
      .tsw-account-line strong{color:#202621}
      .tsw-fields{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0 14px}
      .tsw-toolbar{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin:8px 0 14px;min-width:0}
      .tsw-toolbar h2,.tsw-toolbar h3{margin:0}
      .tsw-toolbar .ant-select{min-width:180px;max-width:100%}
      .tsw-row-section{min-width:0;margin:12px 0 20px}
      .tsw-divider{border-top:1px solid #dce3de;margin:24px 0}
      .tsw-cap-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
      .tsw-cap-row>.ant-form-item{flex:1;min-width:160px}
      .tsw-cap-row>.ant-btn{align-self:center}
      .tsw-next{margin-top:20px;border-top:1px solid #dce3de;padding:4px 0 0}
      .tsw-next ul{padding-left:20px;margin:6px 0;line-height:1.8}
      .tsw-next li{overflow-wrap:anywhere}
      .tsw-next h3{color:#835a00}
      .tsw-code{display:block;white-space:pre-wrap;overflow-wrap:anywhere;max-height:320px;overflow:auto;font-size:12px;line-height:1.6;margin:6px 0}
      .tsw-run{padding:12px 0;border-top:1px solid #dce3de;margin-top:14px}
      .tsw-actions{margin:12px 0}
      .tsw-before{display:block;font-size:12px;color:#606b63;margin-bottom:4px}
      .tsw-loading{padding:64px 12px;text-align:center}
      @media(max-width:1000px){.tsw-fields{grid-template-columns:repeat(2,minmax(0,1fr))}}
      @media(max-width:540px){.tsw-header{align-items:flex-start}.tsw-account-picker{width:100%}.tsw-fields{grid-template-columns:minmax(0,1fr)}.tsw h1{font-size:20px}.tsw-toolbar>.ant-space{width:100%}.tsw-account-line{gap:8px}.tsw .ant-tabs-nav{margin-bottom:16px}.tsw .ant-tabs-tab{padding:10px 0}.tsw .ant-tabs-tab+.ant-tabs-tab{margin-left:18px}}
    `}</style>
    <header className="tsw-header"><div className="tsw-heading"><h1>两策略账户工作台</h1><Tag color="cyan" data-testid="two-strategy-candidate-label">隔离开发候选</Tag>{inputKind === 'synthetic_control' && <Tag color="gold">合成工程控制 · 非实仓</Tag>}{inputKind === 'authorized_archive' && <Tag>存档估算 · 非最新实仓</Tag>}</div><Select className="tsw-account-picker" aria-label="选择授权账户" placeholder="选择授权账户" value={accountId || undefined} onChange={setAccountId} loading={loading} options={accounts.map(value => ({ value, label: value }))} data-testid="two-strategy-account-select" /></header>
    {error && <Alert type="error" showIcon message={error} action={<Button icon={<ReloadOutlined />} title="重试读取授权账户" loading={loading} onClick={() => { void loadAccounts() }}>重试</Button>} />}
    {accountId ? <TSWAccountWorkspace key={`${sessionScope}:${accountId}`} accountId={accountId} /> : loading ? <div className="tsw-loading"><Spin /></div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前会话没有可用授权账户" />}
  </main>
}

type StrategyEntry = {
  strategyId: string
  displayName: string
  lifecycle: string
  runnable: boolean
  historicalValidation: string
  forwardValidation: string
  blockingReasons?: string[]
  researchEvidence?: { available?: boolean; limitations?: string[] }
}

const workspaceByPath = {
  '/strategy-run/portfolio': {
    strategyId: 'defensive_permanent_portfolio',
    title: '支付宝保守分阶段投资组合策略',
    badge: '策略运行',
    description: '读取穿透快照和10/30/30/30终局政策，按保守阶段、解禁、到账与冷静期生成小批复核建议；不会创建订单。',
  },
  '/strategy-research/equity-grid': {
    strategyId: 'a_share_industry_leader_c4_shadow',
    title: 'A股龙头个股网格',
    badge: '研究中',
    description: '展示历史研究和前向影子验证状态。未完成前向验证前，不进入策略运行。',
  },
  '/strategy-research/hk-us': {
    strategyId: 'hk_us_portfolio',
    title: '港美股投资组合',
    badge: '待研究',
    description: '保留稳定入口与研究边界；当前没有足够真实研究证据，不生成策略建议。',
  },
} as const

const STRATEGY_VERSION_STATUS_LABELS: Record<string, string> = {
  active: '生效中',
  reference: '参考快照',
  invalidated_recovery_version_collision: '恢复冲突，已失效',
}

const strategyVersionStatusLabel = (status: unknown) => {
  const value = String(status || '未标记')
  return STRATEGY_VERSION_STATUS_LABELS[value] || value
}

function portfolioResultMetric(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
    ? { value, precision: 2, suffix: '%' }
    : { value: '未提供' }
}

async function readPortfolioResult(operationId: string, signal: AbortSignal, expectedStatus?: string) {
  let result
  try {
    const detail = await axios.get(`/api/v1/portfolio-backtest/alipay-comparison/runs/${encodeURIComponent(operationId)}`,
      { params: { userId: 'default' }, signal, timeout: 15_000 })
    result = detail.data
  } catch {
    throw new Error('未能读取组合结果，请从历史运行重新打开。')
  }
  if (result?.operationId !== operationId || !['completed', 'partial'].includes(result?.status)
    || (expectedStatus !== undefined && result.status !== expectedStatus) || !result?.study
    || typeof result.study !== 'object' || Array.isArray(result.study)
    || typeof result.study.period?.startDate !== 'string' || !result.study.period.startDate.trim()
    || typeof result.study.period?.endDate !== 'string' || !result.study.period.endDate.trim()
    || !Array.isArray(result.study.strategies) || !result.study.strategies.length
    || !result.study.strategies.every((item: any) => item && typeof item.strategyId === 'string' && item.strategyId.trim())) {
    throw new Error('组合结果身份或内容不完整，请从历史运行重新打开。')
  }
  return result
}

type PortfolioResultView = { kind: 'run' | 'history'; operationId: string; result?: any; error?: string }

function LegacyStrategyWorkspace() {
  const location = useLocation()
  const rawNavigate = useNavigate()
  const navigate = (target: string) => rawNavigate(navigationTarget(target, readWorkspaceContext(location.search)))
  const config = workspaceByPath[location.pathname as keyof typeof workspaceByPath] || workspaceByPath['/strategy-research/hk-us']
  const isPortfolio = location.pathname === '/strategy-run/portfolio'
  const scopeKey = JSON.stringify([config.strategyId, location.search])
  const [catalog, setCatalog] = useState<StrategyEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [policyState, setPolicyState] = useState<any | null>(null)
  const [history, setHistory] = useState<any[]>([])
  const [activePlan, setActivePlan] = useState<any | null>(null)
  const [executionBatches, setExecutionBatches] = useState<any[]>([])
  const [versions, setVersions] = useState<any[]>([])
  const [performance, setPerformance] = useState<any[]>([])
  const [resultView, setResultView] = useState<PortfolioResultView | null>(null)
  const [selectedVersion, setSelectedVersion] = useState<any | null>(null)
  const [cacheStatus, setCacheStatus] = useState<{ readAt: string | null; stale: boolean } | null>(null)
  /**
   * The state of the run.
   *
   * `progress` is null when the backend did not report a real percentage. The bar is then
   * indeterminate; it never shows a fabricated number.
   */
  const [runState, setRunState] = useState<{ operationId?: string; status: 'idle' | 'submitting' | 'running' | 'reading' | 'completed' | 'partial' | 'failed' | 'stopped'; progress: number | null; message: string; error?: string }>({ status: 'idle', progress: null, message: '' })
  const running = ['submitting', 'running', 'reading'].includes(runState.status)
  const runControllerRef = useRef<AbortController | null>(null)
  // The current intent owns the result slot. A historical read does not own the active run.
  const resultIntentRef = useRef<{ kind: 'run' | 'history'; controller: AbortController } | null>(null)

  const cancelPortfolioRequests = () => {
    const run = runControllerRef.current
    const intent = resultIntentRef.current
    runControllerRef.current = null
    resultIntentRef.current = null
    run?.abort()
    if (intent?.kind === 'history') intent.controller.abort()
  }
  // The parent keys this workspace by pathname and search, so a scope change is an unmount.
  useLayoutEffect(() => cancelPortfolioRequests, [])

  const load = useCallback(async (force = false, signal?: AbortSignal) => {
    const cacheKey = `strategy-workspace.${scopeKey}`
    const cached = readPageCache<any>(cacheKey, 2 * 60_000)
    if (cached) {
      setCacheStatus({ readAt: cached.data.readAt || null, stale: !cached.fresh })
      setCatalog(cached.data.catalog || []); setVersions(cached.data.versions || []); setPerformance(cached.data.performance || [])
      if (isPortfolio) { setPolicyState(cached.data.policyState || null); setHistory(cached.data.history || []); setActivePlan(cached.data.activePlan || null); setExecutionBatches(cached.data.executionBatches || []) }
    }
    if (cached && !force) return
    if (!signal) setLoading(!cached)
    setError('')
    try {
      const requests: Promise<any>[] = [
        axios.get('/api/v1/investment-workflow/asset-strategies', { signal }),
        axios.get(`/api/v1/investment-workflow/asset-strategy-config/${config.strategyId}/versions`, { params: { userId: 'default' }, signal }),
        axios.get('/api/v1/investment-workflow/strategy-performance', { params: { userId: 'default' }, signal }),
      ]
      if (isPortfolio) {
        requests.push(axios.get('/api/v1/investment-policy/current', { params: { userId: 'default' }, signal }))
        requests.push(axios.get('/api/v1/portfolio-backtest/alipay-comparison/runs', { params: { userId: 'default', limit: 10 }, signal }))
        requests.push(axios.get('/api/v1/portfolio-backtest/alipay-comparison/active-plan', { params: { userId: 'default' }, signal }).catch(() => ({ data: null })))
      }
      const [catalogResponse, versionsResponse, performanceResponse, policyResponse, historyResponse, activePlanResponse] = await Promise.all(requests)
      if (signal?.aborted) return
      setCatalog(catalogResponse.data?.strategies || [])
      setVersions(versionsResponse.data?.versions || [])
      setPerformance((performanceResponse.data?.entries || []).filter((item: any) => item.strategyId === config.strategyId))
      const nextPerformance = (performanceResponse.data?.entries || []).filter((item: any) => item.strategyId === config.strategyId)
      const nextHistory = isPortfolio ? (historyResponse?.data?.runs || historyResponse?.data || []) : []
      let nextExecutionBatches: any[] = []
      if (isPortfolio) {
        setPolicyState(policyResponse?.data || null)
        setHistory(nextHistory)
        const nextActivePlan = activePlanResponse?.data?.plan ? {
          ...activePlanResponse.data.plan,
          decisionSnapshot: activePlanResponse.data.decisionSnapshot || null,
          decisionSnapshotStatus: activePlanResponse.data.decisionSnapshotStatus || 'missing_for_active_plan',
          decisionSnapshotId: activePlanResponse.data.decisionSnapshotId || null,
          decisionKernelHash: activePlanResponse.data.decisionKernelHash || null,
          decisionKernelBindingValid: activePlanResponse.data.decisionKernelBindingValid === true,
          decisionBindingValid: activePlanResponse.data.decisionBindingValid === true,
          executionEligible: activePlanResponse.data.executionEligible === true,
        } : null
        setActivePlan(nextActivePlan)
        if (nextActivePlan?.planHash) {
          const batchesResponse = await axios.get('/api/v1/portfolio-execution/batches', { params: { userId: 'default', planHash: nextActivePlan.planHash, limit: 50 }, signal }).catch(() => ({ data: [] }))
          if (signal?.aborted) return
          nextExecutionBatches = Array.isArray(batchesResponse.data) ? batchesResponse.data : batchesResponse.data?.batches || []
          setExecutionBatches(nextExecutionBatches)
        } else setExecutionBatches([])
      }
      const readAt = new Date().toISOString()
      setCacheStatus({ readAt, stale: false })
      writePageCache(cacheKey, { readAt, catalog: catalogResponse.data?.strategies || [], versions: versionsResponse.data?.versions || [], performance: nextPerformance, policyState: policyResponse?.data || null, history: nextHistory, activePlan: activePlanResponse?.data?.plan ? { ...activePlanResponse.data.plan, decisionSnapshot: activePlanResponse.data.decisionSnapshot || null, decisionSnapshotStatus: activePlanResponse.data.decisionSnapshotStatus || 'missing_for_active_plan', decisionSnapshotId: activePlanResponse.data.decisionSnapshotId || null, decisionKernelHash: activePlanResponse.data.decisionKernelHash || null, decisionKernelBindingValid: activePlanResponse.data.decisionKernelBindingValid === true, decisionBindingValid: activePlanResponse.data.decisionBindingValid === true, executionEligible: activePlanResponse.data.executionEligible === true } : null, executionBatches: nextExecutionBatches })
    } catch (requestError) {
      if (!signal?.aborted) setError(axios.isAxiosError(requestError) ? requestError.message : '策略目录加载失败')
    } finally {
      if (!signal) setLoading(false)
    }
  }, [config.strategyId, isPortfolio, scopeKey])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (resultView?.kind === 'history' && resultView.result) {
      document.getElementById('portfolio-suggestion-result')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [resultView])
  const strategy = useMemo(() => catalog.find((item) => item.strategyId === config.strategyId), [catalog, config.strategyId])
  const runPortfolioStrategy = async () => {
    cancelPortfolioRequests()
    const controller = new AbortController()
    runControllerRef.current = controller
    resultIntentRef.current = { kind: 'run', controller }
    const ownsRun = () => runControllerRef.current === controller && !controller.signal.aborted
    let observing = true
    setResultView(null)
    // The task has to be started by an explicit click. The observation of it is bounded
    // and really abortable.
    setRunState({ status: 'submitting', progress: null, message: '正在创建建议任务并读取真实持仓…' })
    try {
      const idempotencyKey = `portfolio-strategy-ui:${window.crypto.randomUUID()}`
      const submission = await axios.post('/api/v1/portfolio-backtest/alipay-comparison/run', { userId: 'default', idempotencyKey }, { signal: controller.signal })
      if (!ownsRun()) return
      const operationId = submission.data?.operationId
      if (typeof operationId !== 'string' || !operationId.trim()) throw new Error('任务未返回有效运行编号')
      setRunState({ operationId, status: 'running', progress: null, message: '建议任务已启动，正在等待真实结果…' })

      const { promise } = observeOperation({
        key: `portfolio-strategy-run:${operationId}`,
        signal: controller.signal,
        pollIntervalMs: 1_500,
        read: async (signal) => {
          const operation = await axios.get(`/api/v1/operations/${encodeURIComponent(operationId)}`, { signal })
          if (operation.data?.id !== operationId) throw new Error('任务状态与本次运行编号不匹配')
          return operation.data as { status: string; progressPct?: number; progressMessage?: string; errorSummary?: string }
        },
        onProgress: (state) => {
          if (!ownsRun() || !observing) return
          const awaitingResult = ['completed', 'succeeded', 'partial'].includes(state.status)
          setRunState({
            operationId,
            status: awaitingResult ? 'reading' : 'running',
            progress: awaitingResult ? null : typeof state.progressPct === 'number' ? state.progressPct : null,
            message: awaitingResult ? '计算已结束，正在读取本次结果…' : state.progressMessage || '建议任务运行中…',
          })
        },
      })
      const observation = await promise
      observing = false
      if (!ownsRun()) return
      if (observation.stopped) {
        const stoppedMessage = observation.reason ?? '已停止观察任务，请在任务中心继续查看。'
        setRunState({ operationId, status: 'stopped', progress: null, message: stoppedMessage })
        message.warning(stoppedMessage)
        return
      }
      const status = observation.operation.status
      if (status === 'failed' || status === 'cancelled' || status === 'blocked' || status === 'expired') {
        throw new Error(observation.operation.errorSummary || `任务状态：${status}`)
      }
      const expectedStatus = status === 'succeeded' ? 'completed' : status
      if (!['completed', 'partial'].includes(expectedStatus)) throw new Error('任务未达到可读取的终态')
      setRunState({ operationId, status: 'reading', progress: null, message: '计算已结束，正在读取本次结果…' })
      const result = await readPortfolioResult(operationId, controller.signal, expectedStatus)
      if (!ownsRun()) return
      if (resultIntentRef.current?.controller === controller) {
        setResultView({ kind: 'run', operationId, result })
      }
      if (expectedStatus === 'partial') {
        message.warning('历史比较已保存，当前建议未执行。')
        setRunState({ operationId, status: 'partial', progress: null, message: observation.operation.progressMessage || '历史比较已保存，当前建议未执行' })
      } else {
        const completedMessage = result.tradeAdvice ? '投资组合建议已生成并留档' : '历史比较已保存，当前结果不含可用建议'
        message.success(completedMessage)
        setRunState({ operationId, status: 'completed', progress: null, message: completedMessage })
      }
      void load(true, controller.signal)
    } catch (requestError) {
      if (!ownsRun()) return
      const apiMessage = axios.isAxiosError(requestError) ? requestError.response?.data?.message || requestError.response?.data?.technicalMessage || requestError.message : requestError instanceof Error ? requestError.message : '运行失败'
      setRunState(previous => ({ ...previous, status: 'failed', progress: null, message: '组合建议生成失败', error: apiMessage }))
      message.error(apiMessage)
    } finally {
      observing = false
    }
  }

  const loadSuggestionResult = async (operationId: string) => {
    const previous = resultIntentRef.current
    const controller = new AbortController()
    resultIntentRef.current = { kind: 'history', controller }
    if (previous?.kind === 'history') previous.controller.abort()
    const ownsResult = () => resultIntentRef.current?.controller === controller && !controller.signal.aborted
    setResultView({ kind: 'history', operationId })
    try {
      const result = await readPortfolioResult(operationId, controller.signal)
      if (ownsResult()) setResultView({ kind: 'history', operationId, result })
    } catch (requestError) {
      if (!ownsResult()) return
      const error = requestError instanceof Error ? requestError.message : '未能读取组合结果，请从历史运行重新打开。'
      setResultView({ kind: 'history', operationId, error })
      message.error(error)
    }
  }

  const suggestionResult = resultView?.result
  const viewingHistory = resultView?.kind === 'history'
  const suggestionStudy = suggestionResult?.study || null
  const suggestionTarget = suggestionStudy?.strategies?.find((item: any) => item.group === 'target') || suggestionStudy?.strategies?.[0]
  const suggestionCurrent = suggestionStudy?.strategies?.find((item: any) => item.strategyId === 'current_alipay_buy_hold')
    || suggestionStudy?.strategies?.find((item: any) => item.group === 'baseline')
  const portfolioAdvice = suggestionResult?.status === 'completed' ? suggestionResult.tradeAdvice || null : null
  const currentAdviceReadiness = suggestionResult?.currentAdviceReadiness?.status === 'blocked'
    ? suggestionResult.currentAdviceReadiness : null
  const nextPlanPhase = useMemo(() => {
    const phases = portfolioAdvice?.nearTermPlan || portfolioAdvice?.fourMonthPlan || []
    return [...phases].sort((left: any, right: any) => String(left.scheduledDate).localeCompare(String(right.scheduledDate)))[0] || null
  }, [portfolioAdvice])

  return (
    <div className="fams-page space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="fams-eyebrow">{config.badge}</div>
          <h1 className="fams-page-title mb-0">{config.title}</h1>
        </div>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load(true)}>刷新状态</Button>
      </div>
      {cacheStatus ? <div className="text-xs text-slate-600" role="status">状态读取于 {cacheStatus.readAt ? new Date(cacheStatus.readAt).toLocaleString('zh-CN') : '旧缓存未记录'}{cacheStatus.stale ? ' · 缓存已过期，点击刷新状态读取最新结果' : ''}</div> : null}

      <Alert
        type={isPortfolio ? 'info' : 'warning'}
        showIcon
        message={config.description}
        description="策略建议与执行权限彼此独立；正式交易、自动交易和订单创建持续锁定。"
      />

      <Spin spinning={loading}>
          {error ? <Alert type="error" showIcon message="无法读取策略目录" description={error} action={<Button onClick={() => void load(true)}>重试</Button>} /> : null}
        <Card title="策略资格与证据" className="fams-card">
          {strategy ? (
            <Descriptions column={{ xs: 1, md: 2 }} bordered size="small">
              <Descriptions.Item label="策略 ID">{strategy.strategyId}</Descriptions.Item>
              <Descriptions.Item label="生命周期"><Tag>{strategy.lifecycle}</Tag></Descriptions.Item>
              <Descriptions.Item label="建议运行"><Tag color={strategy.runnable ? 'green' : 'gold'}>{strategy.runnable ? '可运行' : '阻断'}</Tag></Descriptions.Item>
              <Descriptions.Item label="历史验证">{strategy.historicalValidation}</Descriptions.Item>
              <Descriptions.Item label="前向验证">{strategy.forwardValidation}</Descriptions.Item>
              <Descriptions.Item label="研究证据">{strategy.researchEvidence?.available ? '已登记' : '尚未登记'}</Descriptions.Item>
              <Descriptions.Item label="阻断原因" span={2}>{strategy.blockingReasons?.join('；') || '无建议生成阻断；交易权限仍独立锁定'}</Descriptions.Item>
            </Descriptions>
          ) : (
            <Empty description="当前目录尚未登记此策略；页面不会伪造可运行状态。" />
          )}
        </Card>
      </Spin>

      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(380px,0.85fr)]">
        <Card title="参数版本" extra={<Tag color="blue">双击版本查看计划</Tag>} className="fams-card min-w-0 overflow-hidden" data-testid="strategy-version-card">
          <div className="min-w-0 max-w-full overflow-hidden">
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              tableLayout="fixed"
              scroll={{ x: 650 }}
              dataSource={versions.slice(0, 5)}
              onRow={(record) => ({
                tabIndex: 0,
                className: 'cursor-pointer hover:bg-blue-50 focus:bg-blue-50 focus:outline-none',
                onDoubleClick: () => setSelectedVersion(record),
                onKeyDown: (event) => { if (event.key === 'Enter') setSelectedVersion(record) },
              })}
              columns={[
                { title: '版本', dataIndex: 'version', width: 50, render: value => `v${value}` },
                { title: '角色', key: 'role', width: 86, render: (_, record) => record.config?.role === 'current_snapshot' ? <Tag color="blue">当前快照</Tag> : record.config?.role === 'target_policy' ? <Tag color="gold">目标策略</Tag> : <Tag>参数</Tag> },
                { title: '四桶权重', key: 'weights', width: 145, render: (_, record) => record.config?.weights ? <span className="whitespace-nowrap">{record.config.weights.cash}/{record.config.weights.gold}/{record.config.weights.bond}/{record.config.weights.equity}</span> : '-' },
                {
                  title: '状态',
                  dataIndex: 'status',
                  width: 145,
                  render: value => <Tag title={String(value || '')} color={value === 'active' ? 'green' : value === 'reference' ? 'blue' : undefined}>{strategyVersionStatusLabel(value)}</Tag>,
                },
                { title: '变更原因', dataIndex: 'reason', width: 224, render: value => <span className="block whitespace-normal break-all leading-5" title={String(value || '')}>{value || '-'}</span> },
              ]}
              locale={{ emptyText: '尚无参数版本，可在投资策略中从受控模板创建。' }}
            />
          </div>
          <div className="mt-2 text-xs leading-5 text-slate-500">目标策略版本中固化了终局权重、目标标的、六阶段梯度与复核时间表；双击行或聚焦后按 Enter 查看。版本内容按哈希不可变，页面不从活动计划猜测补齐。</div>
        </Card>
        <Card title="绩效证据" className="fams-card min-w-0 overflow-hidden" data-testid="strategy-performance-card">
          <div className="min-w-0 max-w-full overflow-hidden">
            <Table rowKey="kind" size="small" pagination={false} tableLayout="fixed" scroll={{ x: 360 }} dataSource={performance} columns={[
              { title: '类型', dataIndex: 'kind', width: 140, render: value => <span className="block break-all">{value || '-'}</span> },
              { title: '覆盖', key: 'coverage', width: 95, render: (_, record) => <Tag color={record.coverage?.status === 'sufficient' ? 'green' : 'gold'}>{record.coverage?.status || 'insufficient'}</Tag> },
              { title: '数据截至', dataIndex: 'asOf', width: 125, render: value => value ? new Date(value).toLocaleString() : '-' },
            ]} />
          </div>
          <div className="mt-3 text-sm text-slate-500">回测、建议模拟、前向影子与实仓分别展示；证据不足时不计算或代填收益。</div>
        </Card>
      </div>

      <Card title={isPortfolio ? '当前可用工作入口' : '下一步研究入口'} className="fams-card">
        <Space wrap>
          {isPortfolio ? (
            <>
              <Button type="primary" loading={running} data-testid="portfolio-suggestion-run" onClick={() => void runPortfolioStrategy()}>运行当前组合建议</Button>
              <Button type="primary" icon={<BarChartOutlined />} onClick={() => navigate('/backtest?mode=portfolio')}>查看经典组合与当前组合回测</Button>
              <Button icon={<ArrowRightOutlined />} onClick={() => navigate('/investment-policy')}>查看投资政策</Button>
              <Button onClick={() => navigate('/daily-reviews')}>进入每日复盘</Button>
            </>
          ) : (
            <>
              <Button type="primary" icon={<ExperimentOutlined />} onClick={() => navigate('/backtest?mode=history')}>查看研究历史</Button>
              <Button onClick={() => navigate('/analysis')}>打开综合分析</Button>
            </>
          )}
        </Space>
        {isPortfolio && runState.status !== 'idle' ? (
          <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-4" data-testid="portfolio-suggestion-progress">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-slate-950">{runState.message}</span>
              {runState.operationId ? <Button size="small" onClick={() => navigate(`/operations?operationId=${runState.operationId}`)}>查看任务</Button> : null}
            </div>
            {runState.progress === null && running ? (
              <div
                className="fams-indeterminate-progress-track mt-2 h-1 w-full overflow-hidden rounded bg-blue-100"
                role="progressbar"
                aria-valuetext={runState.status === 'reading' ? '正在读取运行结果' : '执行中，进度未知'}
                data-testid="portfolio-suggestion-indeterminate"
              >
                <div className="fams-indeterminate-progress h-full w-1/3 bg-blue-600" />
              </div>
            ) : runState.progress !== null ? (
              <Progress className="mb-0 mt-2" percent={runState.progress} status={runState.status === 'failed' ? 'exception' : runState.status === 'completed' ? 'success' : runState.status === 'partial' ? 'normal' : 'active'} />
            ) : (
              <Tag className="mt-2" color={runState.status === 'failed' ? 'error' : runState.status === 'completed' ? 'success' : 'warning'} data-testid="portfolio-suggestion-terminal">
                {runState.status === 'failed' ? '运行失败' : runState.status === 'stopped' ? '已停止观察' : runState.status === 'partial' ? '历史已保存／建议未执行' : '已完成'}
              </Tag>
            )}
            {runState.error ? <div className="mt-2 text-sm text-red-700">{runState.error}</div> : null}
            {runState.operationId ? <div className="fams-caption mt-1 font-mono">任务 {runState.operationId}</div> : null}
          </div>
        ) : null}
        {isPortfolio && viewingHistory && !suggestionStudy ? (
          <Alert className="mt-4" showIcon type={resultView.error ? 'error' : 'info'} data-testid="portfolio-history-read-state"
            message={resultView.error || '正在读取历史运行…'} description={`历史运行 ${resultView.operationId}`} />
        ) : null}
        {isPortfolio && suggestionStudy && resultView ? (
          <section id="portfolio-suggestion-result" className="mt-4 rounded-md border border-blue-200 bg-blue-50 p-4" data-testid="portfolio-suggestion-result">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-blue-700" data-testid="portfolio-result-source">
                  {viewingHistory ? '正在查看历史运行' : portfolioAdvice ? '本次组合建议' : '本次历史比较'}
                </div>
                <h3 className="mb-0 mt-1 text-lg font-semibold text-slate-950">{suggestionStudy.conclusion?.headline || '组合比较已完成'}</h3>
                <div className="fams-caption break-all font-mono" data-testid="portfolio-result-operation">运行 {resultView.operationId}</div>
              </div>
              <Tag color="blue">数据截至 {suggestionResult?.summary?.period?.endDate || suggestionStudy?.period?.endDate || '-'}</Tag>
            </div>
            {!portfolioAdvice ? <Alert className="mt-3" type="warning" showIcon data-testid="portfolio-history-only-note"
              message="历史比较已保存，当前结果不含可用的当前建议"
              description={<>
                {currentAdviceReadiness ? <>
                  <div>实际历史截止 {currentAdviceReadiness.historicalThrough || '未记录'}；本次未新增配置计划或决策快照。</div>
                  <details><summary>查看行情限制</summary><ul className="my-2 pl-5">
                    {(currentAdviceReadiness.blockers || []).map((item: any) => <li key={item.assetId}>
                      {item.symbol || '标的'} {item.name || ''}：{({ calendar_unverified: '估值日或交易日尚未核实', stale: '缺少应有日期的数据',
                        source_not_yet_published: '净值或收盘尚未发布', source_failed: '行情来源暂不可用', future_observation: '观察日期异常',
                        future_daily_bar_evidence: '日线证据时点不一致', intraday_daily_bar: '仅有盘中日线', daily_bar_completion_unverified: '已完成日线尚未核实' } as Record<string, string>)[item.reason] || '行情尚未就绪'}
                      ；应有 {item.requiredSessionDate || '未记录'}，观察 {item.observedSessionDate || '未记录'}
                    </li>)}
                  </ul></details>
                </> : null}
                <div>历史曲线不代表当前可执行计划。下方已有计划需单独核对版本和有效性。</div>
              </>} /> : null}
            {portfolioAdvice ? (
              <div className="mt-4 rounded-xl border border-blue-300 bg-white p-4 shadow-sm" data-testid="portfolio-decision-summary">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold tracking-wide text-blue-700">{viewingHistory ? '归档建议摘要' : '先看结论 · 本次该怎么做'}</div>
                    <div className="mt-1 text-base font-semibold text-slate-950">
                      继续执行“{portfolioAdvice.implementationTarget?.stageName || '当前保守阶段'}”，不一次性追到终局仓位
                    </div>
                  </div>
                  <Tag color={portfolioAdvice.transactionReadiness?.isTransactionGrade ? 'green' : 'gold'}>
                    {portfolioAdvice.transactionReadiness?.isTransactionGrade ? '可进入人工交易复核' : '仅条件式人工计划'}
                  </Tag>
                </div>
                <div className="mt-3 grid gap-3 md:grid-cols-3">
                  <div className="rounded-lg bg-slate-50 p-3">
                    <div className="text-xs text-slate-500">当前实施锚点</div>
                    <div className="mt-1 font-semibold">{Object.values(portfolioAdvice.targetWeights || {}).join('/') || '—'}</div>
                    <div className="mt-1 text-xs leading-5 text-slate-600">{portfolioAdvice.implementationTarget?.objective || '按穿透缺口和门禁逐批复核。'}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <div className="text-xs text-slate-500">最近一个计划节点</div>
                    <div className="mt-1 font-semibold">{nextPlanPhase ? `${nextPlanPhase.scheduledDate} · ${nextPlanPhase.summary}` : '当前没有到期节点'}</div>
                    <div className="mt-1 text-xs leading-5 text-slate-600">日期只触发核对；到账、冷静期、价格和压力门禁未通过时不执行。</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <div className="text-xs text-slate-500">长期目标与下次复核</div>
                    <div className="mt-1 font-semibold">现金/黄金/债券/权益 10/30/30/30</div>
                    <div className="mt-1 text-xs leading-5 text-slate-600">下一周度候选复核：{portfolioAdvice.priceAwareExecutionPolicy?.nextReviewDate || '待共同交易日确认'}；终局最早 {portfolioAdvice.transitionPolicy?.targetCompletionNotBefore || '—'} 人工确认。</div>
                  </div>
                </div>
                <Alert
                  className="mt-3"
                  type="warning"
                  showIcon
                  message="这不是可直接照抄下单的金额单"
                  description={`当前仍有 ${(portfolioAdvice.transactionReadiness?.blockingGates || []).length} 项交易级门禁待闭合。所有金额都是复核上限，必须在开放份额、在途、到账、当日总资产和风险状态重新核对后再决定；系统不会创建订单。`}
                />
              </div>
            ) : <Alert className="mt-4" type="warning" showIcon message="本次结果只有研究比较，尚未形成当前组合计划摘要" description="不要依据下面的历史绩效数字推导交易金额；请重新运行当前组合建议并核对持仓、在途和开放份额。" />}
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Statistic title="当前持仓研究年化" {...portfolioResultMetric(suggestionCurrent?.metrics?.annualizedReturnPercent)} />
              <Statistic title="当前持仓研究最大回撤" {...portfolioResultMetric(suggestionCurrent?.metrics?.maxDrawdownPercent ?? suggestionCurrent?.metrics?.monthlyMaxDrawdownPercent)} />
              <Statistic title="目标策略研究年化" {...portfolioResultMetric(suggestionTarget?.metrics?.annualizedReturnPercent)} />
              <Statistic title="目标策略研究最大回撤" {...portfolioResultMetric(suggestionTarget?.metrics?.maxDrawdownPercent ?? suggestionTarget?.metrics?.monthlyMaxDrawdownPercent)} />
            </div>
            {portfolioAdvice ? (
              <div className="mt-5 rounded-lg border border-blue-200 bg-white p-4" data-testid="portfolio-concrete-trade-advice">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <strong className="text-base text-slate-950">具体调仓步骤</strong>
                    <div className="mt-1 text-sm text-slate-600">当前快照 v{portfolioAdvice.currentStrategyVersion?.version} → 保守阶段 {portfolioAdvice.implementationTarget?.stageId || '-'} → 终局策略 v{portfolioAdvice.targetStrategyVersion?.version}；金额均为复核上限。</div>
                  </div>
                  <Space wrap>
                    <Tag color="blue">当前阶段 {portfolioAdvice.implementationTarget?.stageName || '-'}</Tag>
                    <Tag color="gold">阶段目标 {Object.values(portfolioAdvice.targetWeights || {}).join('/')}</Tag>
                    <Tag>终局 10/30/30/30</Tag>
                  </Space>
                </div>
                <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {(portfolioAdvice.bucketGaps || []).map((gap: any) => {
                    const actionableAmount = gap.recommendedAdjustmentAmount
                    return <div key={gap.bucket} className="rounded-md bg-slate-50 p-3">
                      <div className="text-xs text-slate-500">{({ cash: '现金', gold: '黄金', bond: '债券', equity: '权益' } as any)[gap.bucket]}</div>
                      <div className="mt-1 font-semibold text-slate-950">{Number(gap.currentWeightPercent).toFixed(2)}% → {Number(gap.targetWeightPercent).toFixed(2)}%</div>
                      {actionableAmount == null
                        ? <div className="mt-1 text-xs text-slate-500">未严格超过 ±{Number(gap.trigger?.thresholdPercentagePoints || 3).toFixed(0)}pp，仅观察，不生成金额</div>
                        : <div className={`mt-1 text-xs ${Number(actionableAmount) >= 0 ? 'text-red-700' : 'text-emerald-700'}`}>{Number(actionableAmount) >= 0 ? '触发增加上限' : '触发减少上限'} ¥{Math.abs(Number(actionableAmount)).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}</div>}
                    </div>
                  })}
                </div>
                <PortfolioExecutionObservability advice={portfolioAdvice} />
                <div className="mt-4">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-sm text-slate-900">保守迁移阶段</strong>
                    <span className="text-xs text-slate-500">最早完成确认：{portfolioAdvice.transitionPolicy?.targetCompletionNotBefore || '-'}</span>
                  </div>
                  <Table
                    rowKey="stageId"
                    size="small"
                    pagination={false}
                    scroll={{ x: 860 }}
                    dataSource={portfolioAdvice.transitionPolicy?.stages || []}
                    rowClassName={(record: any) => record.stageId === portfolioAdvice.implementationTarget?.stageId ? 'bg-blue-50' : ''}
                    columns={[
                      { title: '阶段', key: 'stage', width: 190, render: (_: unknown, record: any) => <div><div className="font-medium">{record.name}</div><div className="font-mono text-xs text-slate-500">{record.stageId}</div></div> },
                      { title: '时间窗', key: 'period', width: 200, render: (_: unknown, record: any) => `${record.startDate} 至 ${record.endDate || '长期'}` },
                      { title: '现金/黄金/债券/权益', key: 'weights', width: 210, render: (_: unknown, record: any) => `${record.weights?.cash}/${record.weights?.gold}/${record.weights?.bond}/${record.weights?.equity}` },
                      { title: '同步压力估算', dataIndex: 'estimatedSynchronizedStressLossPercent', width: 120, render: (value: number) => `${Number(value).toFixed(2)}%` },
                      { title: '阶段目的', dataIndex: 'objective' },
                    ]}
                  />
                  <Alert className="mt-2" type="info" showIcon message="批次纪律" description="赎回与买入分离；到账后至少5个共同交易日再复核。风险桶单批≤1.5%，黄金+权益月度新增≤3%，同桶间隔≥20日；任一标的单批≤3%，单次复核全部买入≤4%。日期到达不会自动交易。" />
                </div>
                {portfolioAdvice.transactionReadiness ? (
                  <Alert
                    className="mt-4"
                    type="warning"
                    showIcon
                    message="当前为条件式人工调仓草案，不是可直接下单的交易级指令"
                    description={`金额精度：到账日重算。下单前仍需完成：${(portfolioAdvice.transactionReadiness.blockingGates || []).join('；')}`}
                  />
                ) : null}
                {portfolioAdvice.disasterRiskAssessment ? (
                  <Alert
                    className="mt-4"
                    type={['danger', 'blocked'].includes(portfolioAdvice.disasterRiskAssessment.status) ? 'error' : portfolioAdvice.disasterRiskAssessment.status === 'warning' ? 'warning' : 'success'}
                    showIcon
                    message={`实时动作等级：${portfolioAdvice.disasterRiskAssessment.status}；假设压力承受等级：${portfolioAdvice.disasterRiskAssessment.stressLevel || '未计算'}`}
                    description={`黄金现货/AISC ${Number(portfolioAdvice.disasterRiskAssessment.metrics?.spotToIndustryAisc || 0).toFixed(2)}倍；黄金占组合累计盈利 ${Number(portfolioAdvice.disasterRiskAssessment.metrics?.goldShareOfTotalPnlPercent || 0).toFixed(1)}%；2026年高点回撤 ${Number(portfolioAdvice.disasterRiskAssessment.metrics?.drawdownFrom2026PeakPercent || 0).toFixed(1)}%；最坏预设灾年组合损失 ${Number(Math.min(...(portfolioAdvice.disasterRiskAssessment.stressScenarios || []).map((item: any) => Number(item.estimatedPortfolioLossPercent || 0)), 0)).toFixed(1)}%。实时等级决定今天允许做什么，压力等级说明假设灾年会有多痛。当前规则：预警期新增黄金最多补至27%，更高仓位需要再次人工确认；不会自动卖出现有黄金。`}
                  />
                ) : null}
                <Table
                  className="mt-4"
                  rowKey="id"
                  size="small"
                  pagination={false}
                  scroll={{ x: 1080, y: 440 }}
                  dataSource={portfolioAdvice.tradeAdvice || []}
                  columns={[
                    { title: '计划日期', dataIndex: 'scheduledDate', width: 110, fixed: 'left' },
                    { title: '阶段', dataIndex: 'stageId', width: 190, render: (value: string, record: any) => <div><div>{record.stageName}</div><div className="font-mono text-xs text-slate-500">{value}</div></div> },
                    { title: '动作', dataIndex: 'action', width: 80, render: (value: string) => <Tag color={value === 'buy' ? 'red' : value === 'redeem' ? 'blue' : 'gold'}>{({ buy: '买入', redeem: '赎回', reserve: '留存现金', review: '复核', verify: '核对' } as any)[value] || value}</Tag> },
                    { title: '标的', key: 'instrument', width: 250, render: (_: unknown, record: any) => <div><div className="font-medium">{record.name}</div><div className="font-mono text-xs text-slate-500">{record.symbol}</div></div> },
                    { title: '份额', dataIndex: 'quantity', width: 105, render: (value: number | null) => value == null ? '—' : Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) },
                    { title: '基准/本次上限', key: 'amount', width: 160, render: (_: unknown, record: any) => record.estimatedAmount == null ? '到账日重算' : <div><div>基准 ¥{Number(record.estimatedAmount).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}</div>{record.action === 'buy' && record.implementationApprovedAmount != null ? <div className="text-xs text-amber-700">最终复核上限 ¥{Number(record.implementationApprovedAmount).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}</div> : <div className="text-xs text-amber-700">非下单金额</div>}</div> },
                    { title: '状态', dataIndex: 'executionStatus', width: 150, render: (value: string) => <Tag color={value === 'planned' ? 'blue' : value === 'due' ? 'red' : value === 'blocked' ? 'volcano' : value === 'observe' ? 'default' : 'gold'}>{({ planned: '计划中', due: '今日待办', review: '待复核', observe: '带宽内观察', blocked: '条件阻断', price_evidence_pending: '到期重算', risk_review_required: '额度/门禁复核', overdue_requires_reconciliation: '逾期需核账' } as any)[value] || value}</Tag> },
                    { title: '执行条件与原因', key: 'condition', render: (_: unknown, record: any) => <div><div>{record.condition}</div><div className="mt-1 text-xs text-slate-500">{record.reason}</div></div> },
                  ]}
                />
                <Alert className="mt-3" type="warning" showIcon message="执行边界" description={(portfolioAdvice.explanation || []).join('；')} />
              </div>
            ) : <Alert className="mt-4" type="warning" showIcon message="该历史运行尚未包含具体交易建议" description="请点击“运行当前组合建议”生成带策略版本和分阶段交易步骤的新记录。" />}
            {(suggestionStudy.conclusion?.mainVersusComparators || []).length > 0 ? (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead><tr className="border-b border-blue-200"><th className="py-2">对比策略</th><th>收益差</th><th>回撤差</th><th>判断</th></tr></thead>
                  <tbody>{suggestionStudy.conclusion.mainVersusComparators.map((item: any) => <tr key={item.comparatorStrategyId || item.strategyId} className="border-b border-blue-100"><td className="py-2">{item.comparatorName || item.displayName || item.comparatorStrategyId}</td><td>{item.annualizedReturnDifferencePercentagePoints == null ? '-' : `${Number(item.annualizedReturnDifferencePercentagePoints).toFixed(2)} 个百分点`}</td><td>{item.monthlyDrawdownDifferencePercentagePoints == null ? '-' : `${Number(item.monthlyDrawdownDifferencePercentagePoints).toFixed(2)} 个百分点`}</td><td>{item.summary || item.judgment || '-'}</td></tr>)}</tbody>
                </table>
              </div>
            ) : null}
            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <div><strong className="text-sm text-slate-900">有利条件</strong><div className="mt-1 text-sm text-slate-600">{(suggestionStudy.conclusion?.bullCase || []).join('；') || '无额外结论'}</div></div>
              <div><strong className="text-sm text-slate-900">风险条件</strong><div className="mt-1 text-sm text-slate-600">{(suggestionStudy.conclusion?.bearCase || []).join('；') || '无额外结论'}</div></div>
              <div><strong className="text-sm text-slate-900">需重新评估</strong><div className="mt-1 text-sm text-slate-600">{(suggestionStudy.conclusion?.thesisBreakers || []).join('；') || '无额外结论'}</div></div>
            </div>
            {(suggestionTarget?.components || []).length > 0 ? <div className="mt-4"><strong className="text-sm text-slate-900">{portfolioAdvice ? '建议目标结构' : '历史比较中的目标结构'}</strong><div className="mt-2 flex flex-wrap gap-2">{suggestionTarget.components.map((item: any) => <Tag key={item.symbol} color="blue">{item.name} {Number(item.targetWeightPercent || 0).toFixed(1)}%</Tag>)}</div></div> : null}
          </section>
        ) : null}
      </Card>

      <Modal
        width={Math.min(1180, window.innerWidth - 24)}
        open={Boolean(selectedVersion)}
        onCancel={() => setSelectedVersion(null)}
        footer={<Button onClick={() => setSelectedVersion(null)}>关闭</Button>}
        styles={{ body: { maxHeight: 'calc(100vh - 190px)', overflowY: 'auto', paddingRight: 8 } }}
        title={selectedVersion ? `参数版本 v${selectedVersion.version} · ${selectedVersion.config?.role === 'target_policy' ? '目标计划' : selectedVersion.config?.role === 'current_snapshot' ? '当前快照' : '策略参数'}` : '参数版本详情'}
      >
        {selectedVersion ? <StrategyVersionDetail version={selectedVersion} /> : null}
      </Modal>

      {isPortfolio ? (
        <>
          <Card title="当前活动交易计划" className="fams-card">
            {activePlan ? <>
              {currentAdviceReadiness || running || viewingHistory || runState.status === 'partial' ? (
                <Alert className="mb-3" type="info" showIcon
                  message={running ? '以下为此前保存的计划，本次运行结果尚未读取完成。'
                    : viewingHistory ? '以下为当前保存的计划，与正在查看的历史运行分开核对。'
                    : '以下为此前保存的计划，本次历史比较未更新该计划。'} />
              ) : null}
              <Descriptions bordered column={{ xs: 1, md: 2 }} size="small">
                <Descriptions.Item label="计划版本">v{activePlan.version} · <Tag color={activePlan.status === 'active' ? 'green' : 'red'}>{activePlan.status}</Tag></Descriptions.Item>
                <Descriptions.Item label="来源运行"><span className="font-mono text-xs">{activePlan.sourceOperationId || '未记录'}</span></Descriptions.Item>
                <Descriptions.Item label="计划哈希"><span className="font-mono text-xs">{String(activePlan.planHash || '').slice(0, 16)}…</span></Descriptions.Item>
                <Descriptions.Item label="计划期">{activePlan.plan?.planningHorizon?.startDate || '-'} 至 {activePlan.plan?.planningHorizon?.endDate || '-'}</Descriptions.Item>
                <Descriptions.Item label="当前阶段">{activePlan.plan?.implementationTarget?.stageName || '-'} · {Object.values(activePlan.plan?.targetWeights || {}).join('/')}</Descriptions.Item>
                <Descriptions.Item label="终局目标">现金/黄金/债券/权益 10/30/30/30；最早 {activePlan.plan?.transitionPolicy?.targetCompletionNotBefore || '-'} 人工确认</Descriptions.Item>
                <Descriptions.Item label="灾年预警"><Space wrap><Tag color={['danger', 'blocked'].includes(activePlan.plan?.disasterRiskAssessment?.status) ? 'red' : activePlan.plan?.disasterRiskAssessment?.status === 'warning' ? 'gold' : 'green'}>实时 {activePlan.plan?.disasterRiskAssessment?.status || '未记录'}</Tag><Tag color={activePlan.plan?.disasterRiskAssessment?.stressLevel === 'danger' ? 'red' : activePlan.plan?.disasterRiskAssessment?.stressLevel === 'warning' ? 'gold' : 'green'}>压力 {activePlan.plan?.disasterRiskAssessment?.stressLevel || '未记录'}</Tag></Space></Descriptions.Item>
                <Descriptions.Item label="动态有效性"><Tag color={activePlan.dynamicValidity?.status === 'ready_for_manual_review' ? 'green' : 'red'}>{activePlan.dynamicValidity?.status || '未校验'}</Tag>{(activePlan.dynamicValidity?.reasons || []).join('；')}</Descriptions.Item>
                <Descriptions.Item label="决策快照"><Space wrap><Tag color={activePlan.decisionSnapshot?.integrity?.status === 'verified' ? 'green' : 'red'}>{activePlan.decisionSnapshotStatus || 'missing'}</Tag><span className="font-mono text-xs">ID {String(activePlan.decisionSnapshot?.id || activePlan.decisionSnapshotId || '—')}</span></Space></Descriptions.Item>
                <Descriptions.Item label="决策内核"><Space wrap><Tag color={activePlan.decisionKernelBindingValid ? 'green' : 'red'}>{activePlan.decisionKernelBindingValid ? '哈希绑定一致' : '绑定失败'}</Tag><span className="font-mono text-xs">{String(activePlan.decisionKernelHash || '').slice(0, 16) || '—'}</span></Space></Descriptions.Item>
                <Descriptions.Item label="执行资格" span={2}><Space wrap><Tag color={activePlan.executionEligible ? 'green' : 'gold'}>{activePlan.executionEligible ? '具备人工事实登记资格' : '仅研究/人工复核'}</Tag><span>外部订单创建和自动交易始终锁定</span></Space></Descriptions.Item>
              </Descriptions>
              {!portfolioAdvice && activePlan.plan ? <PortfolioExecutionObservability advice={activePlan.plan} /> : null}
              <div className="mt-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm text-slate-900">人工成交事实链</strong>
                  <span className="text-xs text-slate-500">只记录平台事实，不创建订单；批次必须绑定本计划哈希</span>
                </div>
                <Table
                  rowKey="id"
                  size="small"
                  pagination={false}
                  dataSource={executionBatches}
                  locale={{ emptyText: '尚无与当前计划绑定的成交事实批次' }}
                  scroll={{ x: 760 }}
                  columns={[
                    { title: '标的', key: 'instrument', render: (_: unknown, row: any) => <div><div>{row.name || row.symbol}</div><div className="font-mono text-xs text-slate-500">{row.symbol} · 腿 {row.planBinding?.legId || '-'}</div></div> },
                    { title: '动作', dataIndex: 'action', width: 90, render: (value: string) => <Tag>{value === 'buy' ? '买入事实' : '赎回事实'}</Tag> },
                    { title: '状态', dataIndex: 'status', width: 150 },
                    { title: '事实版本', dataIndex: 'version', width: 90, render: (value: number) => `v${value}` },
                    { title: '更新', dataIndex: 'updatedAt', width: 180, render: (value: string) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '-' },
                    { title: '边界', key: 'boundary', width: 150, render: () => <Tag color="gold">不创建订单</Tag> },
                  ]}
                />
              </div>
              <div className="mt-3 text-xs text-slate-500">计划内容按哈希不可变保存；持仓、在途、解禁或风险状态变化会生成新版本，不覆盖历史版本。</div>
            </> : <Empty description="尚无已保存的活动计划；运行当前组合建议后生成。" />}
          </Card>
          <Card title="当前投资政策" className="fams-card">
            <Descriptions bordered column={{ xs: 1, md: 2 }} size="small">
              <Descriptions.Item label="活动版本">{policyState?.activePolicy ? `v${policyState.activePolicy.version} · ${policyState.activePolicy.name}` : '尚无活动政策'}</Descriptions.Item>
              <Descriptions.Item label="待确认草案">{policyState?.latestDraft ? `v${policyState.latestDraft.version} · ${policyState.latestDraft.name}` : '无'}</Descriptions.Item>
              <Descriptions.Item label="历史政策">{policyState?.legacyPortfolioPlan?.name || '无'}</Descriptions.Item>
              <Descriptions.Item label="迁移方式">{policyState?.policyTransition?.mode || '明确确认'}</Descriptions.Item>
            </Descriptions>
          </Card>
          <Card title="最近建议运行" extra={<Button onClick={() => void load(true)}>刷新</Button>} className="fams-card">
            <Table
              rowKey={(record) => record.operationId || record.id}
              dataSource={history}
              pagination={false}
              size="small"
              scroll={{ x: 760, y: 280 }}
              columns={[
                { title: '运行', key: 'id', render: (_, record) => <span className="font-mono text-xs">{String(record.operationId || record.id || '').slice(0, 12)}</span> },
                { title: '状态', dataIndex: 'status', render: (value) => <Tag>{value}</Tag> },
                { title: '数据截至', key: 'asOf', render: (_, record) => record.marketDataAsOf || record.summary?.asOf || '-' },
                { title: '创建时间', key: 'createdAt', render: (_, record) => record.requestedAt ? new Date(record.requestedAt).toLocaleString() : '-' },
                { title: '结果', key: 'result', render: (_, record) => <Button size="small" onClick={() => void loadSuggestionResult(String(record.operationId || record.id))}>页面内查看</Button> },
                { title: '报告', key: 'report', render: (_, record) => <Button size="small" onClick={() => window.open(`/api/v1/portfolio-backtest/alipay-comparison/runs/${encodeURIComponent(record.operationId || record.id)}/report?userId=default`, '_blank')}>打开报告</Button> },
              ]}
              locale={{ emptyText: <Empty description="尚无持久化建议运行" /> }}
            />
          </Card>
        </>
      ) : null}
    </div>
  )
}

export default function StrategyWorkspace() {
  const location = useLocation()
  const [sbAccount,setSbAccount]=useState<string|null>(null)
  const [legacyView,setLegacyView]=useState(false)
  if (location.pathname === '/strategy-run/dividend-low-vol-v3') return <DividendLowVolV3Workspace view="strategy" />
  const params = new URLSearchParams(location.search)
  if (params.has('accountId') && params.get('accountId') !== 'default' && !params.has('version') && !params.has('runId') && !params.has('start') && !params.has('end'))
    return <SbAccountWorkspace key={location.search} mode="run" initialAccount={params.get('accountId')!} initialInstance={params.get('instanceId')??undefined}/>
  if ((params.has('accountId') && params.get('accountId') !== 'default') || params.has('version')
    || params.has('runId') || params.has('start') || params.has('end')) {
    return <Alert type="warning" showIcon message="该旧建议入口尚不支持此范围" description="未按指定范围自动读取默认账户或最新建议。历史结果请从研究历史或运行记录入口查看。" data-testid="legacy-strategy-scope-unavailable" />
  }
  return <><SbAccountWorkspace mode="run" onAccountScopeChange={setSbAccount} onLegacyViewChange={setLegacyView}/>{legacyView&&!sbAccount&&<LegacyStrategyWorkspace key={`${location.pathname}:${location.search}`} />}</>
}

const BUCKET_LABELS: Record<string, string> = { cash: '现金', gold: '黄金', bond: '债券', equity: '权益' }
const EVENT_LABELS: Record<string, string> = { release: '解禁/赎回', post_settlement_review: '到账后复核', stage_review: '阶段复核' }
const ACTION_LABELS: Record<string, string> = { buy: '拟买入', redeem: '拟赎回', reserve: '保留现金', review: '复核', verify: '核对' }

function StrategyVersionDetail({ version }: { version: any }) {
  const config = version.config || {}
  const isTarget = config.role === 'target_policy'
  const transitionPolicy = config.transitionPolicy
  const transitionSchedule = Array.isArray(config.transitionSchedule) ? config.transitionSchedule : []
  const instruments = Array.isArray(config.instrumentSlices) ? config.instrumentSlices : []
  const weights = config.weights
  const formatWeights = (value: any) => value
    ? ['cash', 'gold', 'bond', 'equity'].map((bucket) => Number(value[bucket] || 0).toFixed(1).replace('.0', '')).join('/')
    : '—'

  return <div className="space-y-4" data-testid="portfolio-strategy-version-detail" data-version-id={version.id}>
    <Descriptions bordered size="small" column={{ xs: 1, md: 2 }}>
      <Descriptions.Item label="版本">v{version.version} · <Tag color={version.status === 'active' ? 'green' : version.status === 'reference' ? 'blue' : undefined}>{version.status}</Tag></Descriptions.Item>
      <Descriptions.Item label="角色">{isTarget ? '目标策略与迁移计划' : config.role === 'current_snapshot' ? '当前穿透快照' : '一般参数'}</Descriptions.Item>
      <Descriptions.Item label="四桶权重">现金/黄金/债券/权益 {formatWeights(weights)}</Descriptions.Item>
      <Descriptions.Item label="数据截至">{config.asOf || '—'}</Descriptions.Item>
      <Descriptions.Item label="再平衡">{config.rebalance ? `周末共同交易日检查；偏离严格大于 ${config.rebalance.driftThresholdPercentagePoints}pp 才进入计算` : '—'}</Descriptions.Item>
      <Descriptions.Item label="外部现金">{config.outsideCashIncluded === false ? '不参与；仅使用支付宝账户内资金' : '未明确'}</Descriptions.Item>
      <Descriptions.Item label="版本哈希" span={2}><span className="break-all font-mono text-xs">{version.configHash || '—'}</span></Descriptions.Item>
      <Descriptions.Item label="变更原因" span={2}>{version.reason || '—'}</Descriptions.Item>
    </Descriptions>

    {isTarget && transitionPolicy ? <>
      <Alert
        type="info"
        showIcon
        message={`${transitionPolicy.name}：终局 ${formatWeights(weights)}，最早 ${transitionPolicy.targetCompletionNotBefore} 人工确认`}
        description="阶段权重是实施上限与复核锚点，不是到日期必须补足的指令。解禁只形成现金；到账后还要等待冷静期，并重新检查穿透缺口、价格、回撤、灾年压力和批次额度。"
      />

      <section>
        <div className="mb-2 font-semibold text-slate-950">目标计划摘要</div>
        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm"><div className="text-xs text-slate-500">计划期间</div><div className="mt-1 font-semibold">{transitionPolicy.startDate} 起，最早 {transitionPolicy.targetCompletionNotBefore} 完成</div></div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm"><div className="text-xs text-slate-500">风险批次纪律</div><div className="mt-1 font-semibold">单风险桶≤{transitionPolicy.controls?.maxRiskBucketIncreasePerBatchPercent}%；黄金+权益每月≤{transitionPolicy.controls?.maxCombinedGoldEquityIncreasePerCalendarMonthPercent}%</div></div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm"><div className="text-xs text-slate-500">到账纪律</div><div className="mt-1 font-semibold">至少等待 {transitionPolicy.controls?.settlementCoolingOffCommonTradingDays} 个共同交易日；同桶间隔≥{transitionPolicy.controls?.minimumDaysBetweenSameRiskBucketAdds}日</div></div>
        </div>
      </section>

      <section>
        <div className="mb-2 font-semibold text-slate-950">阶段仓位切换时间表</div>
        <Table
          rowKey="stageId"
          size="small"
          pagination={false}
          scroll={{ x: 900 }}
          dataSource={transitionPolicy.stages || []}
          columns={[
            { title: '阶段', key: 'stage', width: 190, render: (_: unknown, row: any) => <div><div className="font-medium">{row.name}</div><div className="font-mono text-xs text-slate-500">{row.stageId}</div></div> },
            { title: '时间窗', key: 'period', width: 190, render: (_: unknown, row: any) => `${row.startDate} 至 ${row.endDate || '长期'}` },
            { title: '现金/黄金/债券/权益', key: 'weights', width: 190, render: (_: unknown, row: any) => formatWeights(row.weights) },
            { title: '同步压力估算', dataIndex: 'estimatedSynchronizedStressLossPercent', width: 120, render: (value: number) => `${Number(value).toFixed(2)}%` },
            { title: '阶段目的', dataIndex: 'objective' },
          ]}
        />
      </section>

      <section>
        <div className="mb-2 font-semibold text-slate-950">解禁、到账与复核时间表</div>
        <Table
          rowKey={(row: any) => `${row.scheduledDate}:${row.stageId}:${row.eventType}`}
          size="small"
          pagination={false}
          scroll={{ x: 1080, y: 420 }}
          dataSource={transitionSchedule}
          columns={[
            { title: '计划日', dataIndex: 'scheduledDate', width: 110, fixed: 'left' },
            { title: '事件', dataIndex: 'eventType', width: 120, render: (value: string) => <Tag color={value === 'release' ? 'blue' : 'gold'}>{EVENT_LABELS[value] || value}</Tag> },
            { title: '阶段', dataIndex: 'stageId', width: 185, render: (value: string) => <span className="font-mono text-xs">{value}</span> },
            { title: '计划摘要', dataIndex: 'summary', width: 260 },
            { title: '标的与动作', key: 'legs', render: (_: unknown, row: any) => <div className="space-y-1">{(row.legs || []).map((leg: any, index: number) => <div key={`${leg.symbol}:${leg.action}:${index}`} className="text-xs leading-5"><Tag>{ACTION_LABELS[leg.action] || leg.action}</Tag><span className="font-medium">{leg.name}</span> <span className="font-mono text-slate-500">{leg.symbol}</span>{leg.estimatedAmount == null ? '' : ` · 计划基准 ¥${Number(leg.estimatedAmount).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`}</div>)}</div> },
            { title: '成立条件', key: 'conditions', width: 320, render: (_: unknown, row: any) => <div className="space-y-1 text-xs leading-5 text-slate-600">{(row.legs || []).map((leg: any, index: number) => <div key={`${leg.symbol}:condition:${index}`}>{leg.condition}</div>)}</div> },
          ]}
        />
        <div className="mt-2 text-xs leading-5 text-slate-500">时间表保存的是计划节点和复核上限。日期到达不会自动交易；金额必须在实际到账日按最新总资产、穿透仓位、在途和风险门禁重算。</div>
      </section>
    </> : <Alert type="warning" showIcon message="该版本不是目标迁移计划" description="此处只展示该版本自身保存的当前快照与标的切面；系统不会从活动计划或静态模板猜测补齐目标时间表。" />}

    <section>
      <div className="mb-2 font-semibold text-slate-950">{isTarget ? '终局目标标的切面' : '版本标的切面'}</div>
      <Table
        rowKey={(row: any) => `${row.symbol}:${row.bucket || row.role || ''}`}
        size="small"
        pagination={false}
        scroll={{ x: 760 }}
        dataSource={instruments}
        locale={{ emptyText: '该版本没有保存标的切面' }}
        columns={[
          { title: '代码', dataIndex: 'symbol', width: 120, render: (value: string) => <span className="font-mono">{value}</span> },
          { title: '名称', dataIndex: 'name', width: 260 },
          { title: '资产桶', dataIndex: 'bucket', width: 100, render: (value: string) => BUCKET_LABELS[value] || value || '穿透映射' },
          { title: '目标比例', dataIndex: 'targetWeightPercent', width: 110, render: (value: number) => value == null ? '按当前穿透' : `${Number(value).toFixed(2)}%` },
          { title: '策略角色', dataIndex: 'role' },
        ]}
      />
    </section>
  </div>
}

