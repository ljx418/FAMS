import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert, Button, Card, Checkbox, Col, Descriptions, Divider, Input, Row, Select, Space, Statistic, Table, Tag, Typography, message,
} from 'antd'
import { assetStrategyService, ApiError, isMigrationRequired, type AccountBasketOption, type AssetStrategy, type C4DailyCycleReadiness, type C4ForwardDailyCycleResult, type C4ResearchReadiness, type DatabaseIntegrityState, type ForwardPerformanceReport, type FormalProviderPreflight, type OperationalReadiness, type DuplicateExposure, type EffectiveStrategy, type ForwardVirtualStatus, type LegacyAssignment, type ShadowRunResult } from '../../services/assetStrategyService'
import {
  c4ScopeEligible, comparisonRows, cycleAxisText, cycleStageText, cycleTriggerReason, duplicateWarningText,
  formatRatioAsPercent, historicalMetricRows, inheritanceText, layerRequirementText, lifecycleBadge,
  missingLayerFields, pendingMessage, robustnessRows,
} from './c4ShadowDisplay'

const { Text, Paragraph } = Typography

/**
 * The database-integrity evidence, exactly as the backend reported it.
 *
 * The same structured reason the API returns is shown here: the status, the classification,
 * the index that is affected, and whether the single-index repair is eligible for the human
 * gate. It is a REPORT of persisted evidence; the panel never scans the database.
 */
function DatabaseIntegrityAlert({ state }: { state?: DatabaseIntegrityState }) {
  if (!state) {
    return (
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 8 }}
        message="数据库完整性：暂无证据"
        description="尚未采集 WAL-aware 完整性证据；生产可运行维度会因此阻断。"
      />
    )
  }
  const healthy = state.status === 'integrity_ok'
  const maxAgeHours = (state.evidenceMaxAgeMs / 3600_000).toFixed(1)
  const detail = [
    `状态 ${state.status}`,
    state.classification ? `分类 ${state.classification}` : null,
    state.indexNames.length > 0 ? `索引 ${state.indexNames.join('、')}` : null,
    state.messageCount !== null ? `完整性消息 ${state.messageCount} 条` : null,
    state.capturedAt ? `采集于 ${state.capturedAt}` : null,
    `最大证据年龄 ${maxAgeHours} 小时`,
    state.evidenceBodySha256 ? `正文摘要 ${state.evidenceBodySha256.slice(0, 12)}` : null,
    state.evidenceFileSha256 ? `文件摘要 ${state.evidenceFileSha256.slice(0, 12)}` : null,
    state.trust ? `采集时源库静止 ${state.trust.sourceQuiescent === true ? '是' : '否'}` : null,
    state.productionIndexRepairEligibility
      ? '单索引修复已具备生产资格，等待人工授权'
      : (state.repairCandidate ? '形状可修复，但不具备生产资格（需要静止窗口重新采集）' : null),
  ].filter(Boolean).join('，')
  return (
    <Alert
      type={healthy ? 'success' : 'warning'}
      showIcon
      style={{ marginBottom: 8 }}
      message={`数据库完整性：${healthy ? '证据为 ok' : state.status}`}
      description={`${detail}${state.blockingReason ? `；阻断原因 ${state.blockingReason}` : ''}`}
    />
  )
}

type Scope = 'account' | 'basket' | 'instrument'

interface Props {
  userId: string
  /** The instrument the surrounding page is focused on, if any. */
  symbol?: string
}

/**
 * The C4 forward shadow panel.
 *
 * Three things this panel deliberately does:
 *
 * 1. It saves the assignment at whichever layer is selected, requiring exactly the fields
 *    that layer is defined by — an account needs no symbol, a basket needs a basket, an
 *    instrument needs a symbol.
 * 2. It reads the account and basket options from the real account data, never from a
 *    hardcoded list, and it lets the user type a basket that does not exist yet.
 * 3. It shows ONE effective strategy per instrument, resolved across the layer table and
 *    the legacy per-position table, and surfaces an explicit conflict when they disagree.
 *
 * It never renders a control that can place an order.
 *
 * The FSI-3 section renders the daily cycle's OWN stage and coverage. It never derives a
 * status locally: the button is enabled only when the backend readiness says a trigger is
 * legal, and when it is disabled the concrete reason from that same endpoint is shown, so the
 * panel cannot claim a cycle is runnable when the server would refuse it.
 */
/** Today in Asia/Shanghai, so the UI and the backend agree on which session is meant. */
function shanghaiToday(): string {
  return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)
}

export function C4ShadowStrategyPanel({ userId, symbol }: Props) {
  const [strategies, setStrategies] = useState<AssetStrategy[]>([])
  const [accounts, setAccounts] = useState<AccountBasketOption[]>([])
  const [baskets, setBaskets] = useState<Array<{ accountKey: string; basketId: string; symbolCount: number }>>([])
  const [unresolved, setUnresolved] = useState<string[]>([])
  const [legacy, setLegacy] = useState<LegacyAssignment[]>([])
  const [duplicates, setDuplicates] = useState<DuplicateExposure[]>([])
  const [readiness, setReadiness] = useState<C4ResearchReadiness | null>(null)
  // FSI-5A: the three dimensions are held apart so "waiting for data" never reads as
  // "development is not ready", and neither reads as "the strategy works".
  const [ops, setOps] = useState<OperationalReadiness | null>(null)
  const [performance, setPerformance] = useState<ForwardPerformanceReport | null>(null)
  const [preflight, setPreflight] = useState<FormalProviderPreflight | null>(null)
  const [effective, setEffective] = useState<EffectiveStrategy | null>(null)
  const [run, setRun] = useState<ShadowRunResult | null>(null)
  const [virtualStatus, setVirtualStatus] = useState<ForwardVirtualStatus | null>(null)
  const [migrationReady, setMigrationReady] = useState(true)
  const [migrationMissing, setMigrationMissing] = useState<string[]>([])
  const [tradingDate, setTradingDate] = useState<string | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [running, setRunning] = useState(false)
  const [advancing, setAdvancing] = useState(false)
  const [cycleReadiness, setCycleReadiness] = useState<C4DailyCycleReadiness | null>(null)
  const [cycle, setCycle] = useState<C4ForwardDailyCycleResult | null>(null)
  const [cycling, setCycling] = useState(false)
  /**
   * Asking the formal providers for listing / suspend / limit facts is opt-in and OFF by
   * default. It is a visible, auditable choice rather than an implicit behaviour: with it off
   * the cycle still refreshes qfq / raw / benchmark and FSI-2 simply stays blocked on the
   * order path. Every provider still fails closed, so a missing credential cannot become
   * `valid` just because this is on.
   */
  const [cycleRefreshTradeability, setCycleRefreshTradeability] = useState(false)

  const [scope, setScope] = useState<Scope>('instrument')
  const [accountKey, setAccountKey] = useState('')
  const [basketId, setBasketId] = useState('')
  const [basketInput, setBasketInput] = useState('')
  const [symbolInput, setSymbolInput] = useState('')
  const [strategyId, setStrategyId] = useState('')

  const c4 = useMemo(() => strategies.find((entry) => entry.strategyId === 'a_share_industry_leader_c4_shadow'), [strategies])
  const selectedStrategy = useMemo(() => strategies.find((entry) => entry.strategyId === strategyId) ?? null, [strategies, strategyId])

  const basketOptions = useMemo(() => {
    const fromData = baskets.filter((entry) => entry.accountKey === accountKey).map((entry) => entry.basketId)
    const fromAccount = accounts.find((entry) => entry.accountKey === accountKey)?.baskets ?? []
    const merged = [...new Set([...fromData, ...fromAccount])]
    // A basket the user is currently typing is kept as an option so the save does not
    // silently drop it.
    if (basketInput && !merged.includes(basketInput)) merged.push(basketInput)
    return merged
  }, [accounts, baskets, accountKey, basketInput])

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      // readiness and the catalog never depend on the new tables, so they always load.
      const [catalog, readinessData, opsData, perfData, preflightData] = await Promise.all([
        assetStrategyService.listStrategies(),
        assetStrategyService.getC4ResearchReadiness(),
        assetStrategyService.getOperationalReadiness({ userId, accountKey, basketId }),
        assetStrategyService.getForwardPerformance({ userId, accountKey, basketId }),
        assetStrategyService.getFormalProviderPreflight({ tradeDate: shanghaiToday() }),
      ])
      setOps(opsData)
      setPerformance(perfData)
      setPreflight(preflightData)
      setStrategies(catalog.strategies)
      setReadiness(readinessData)
      setMigrationReady(readinessData.migrationReady)
      setMigrationMissing(readinessData.missingTables)
      setTradingDate((current) => current ?? readinessData.suggestedTradingDate ?? undefined)

      // The rest does depend on them. An unmigrated database is a normal, reported state.
      if (readinessData.migrationReady) {
        const [accountData, legacyData, duplicateData, virtualData] = await Promise.all([
          assetStrategyService.getAccounts(userId),
          assetStrategyService.getLegacyAssignments(userId),
          assetStrategyService.getDuplicateExposureWarnings(userId),
          assetStrategyService.getC4VirtualStatus(userId),
        ])
        setAccounts(accountData.accounts)
        setBaskets(accountData.baskets)
        setUnresolved(accountData.unresolved)
        setLegacy(legacyData.assignments)
        setDuplicates(duplicateData.duplicateExposureWarning)
        setVirtualStatus(virtualData)
        setAccountKey((current) => current || accountData.accounts[0]?.accountKey || '')
      } else {
        setAccounts([])
        setBaskets([])
        setLegacy([])
        setDuplicates([])
        setVirtualStatus(null)
      }
      setStrategyId((current) => current || 'a_share_industry_leader_c4_shadow')
      // Daily-cycle readiness is read-only and answers even on an unmigrated database, so it
      // is loaded outside the migration branch: the panel must be able to SAY why the
      // trigger is unavailable instead of silently hiding the control.
      await assetStrategyService.getC4DailyCycleReadiness({ userId }).then(setCycleReadiness).catch(() => undefined)
    } catch (error) {
      if (isMigrationRequired(error)) {
        setMigrationReady(false)
        setMigrationMissing(error.details?.missingTables ?? [])
      } else {
        message.error(error instanceof ApiError ? error.message : '读取策略配置失败')
      }
    } finally {
      setLoading(false)
    }
  }, [userId, accountKey, basketId])

  useEffect(() => { void loadAll() }, [loadAll])
  useEffect(() => { setSymbolInput(symbol || symbolInput) }, [symbol])

  const resolveEffective = useCallback(async (nextSymbol: string, nextAccount: string, nextBasket: string) => {
    if (!nextSymbol) { setEffective(null); return }
    try {
      setEffective(await assetStrategyService.getEffectiveStrategy({
        userId, symbol: nextSymbol, accountKey: nextAccount, basketId: nextBasket,
      }))
    } catch {
      setEffective(null)
    }
  }, [userId])

  const saveAssignment = async () => {
    if (!migrationReady) {
      message.warning('数据库迁移尚未执行，暂时无法保存策略配置。')
      return
    }
    const missing = missingLayerFields(scope, { accountKey, basketId: basketInput || basketId, symbol: symbolInput })
    if (missing.length > 0) {
      message.warning(`${layerRequirementText(scope)} 缺少：${missing.join('、')}`)
      return
    }
    if (!strategyId) {
      message.warning('请选择策略。')
      return
    }
    try {
      await assetStrategyService.saveAssignment({
        userId,
        scope,
        accountKey,
        basketId: scope === 'basket' ? (basketInput || basketId) : undefined,
        symbol: scope === 'instrument' ? symbolInput : undefined,
        strategyId,
      })
      message.success('已保存策略配置（仅配置，不产生任何订单）')
      if (scope === 'instrument') await resolveEffective(symbolInput, accountKey, basketInput || basketId)
      await loadAll()
    } catch (error) {
      if (isMigrationRequired(error)) {
        setMigrationReady(false)
        setMigrationMissing(error.details?.missingTables ?? [])
        message.warning('数据库迁移尚未执行，暂时无法保存策略配置。')
      } else {
        message.error(error instanceof ApiError ? error.message : '保存失败')
      }
    }
  }

  const runShadow = async () => {
    if (!migrationReady) {
      message.warning('数据库迁移尚未执行，暂时无法运行影子评估。')
      return
    }
    if (!accountKey) {
      message.warning('请先选择账户。')
      return
    }
    if (!tradingDate) {
      message.warning('后端尚未给出可用的已收盘交易日，影子评估不可运行。')
      return
    }
    setRunning(true)
    try {
      const result = await assetStrategyService.runC4ShadowReview({
        userId,
        accountKey,
        basketId: basketInput || basketId || undefined,
        // The date always comes from the backend's real canonical sessions.
        tradingDate,
        runKey: `manual-${Date.now()}`,
      })
      setRun(result)
      if (result.status === 'completed') message.success('C4 影子评估已完成（未创建订单、未成交）')
      else if (result.status === 'partial') message.warning('C4 影子评估部分完成，存在被阻断的标的')
      else message.info(`C4 影子评估：${result.status}（${result.blockedReasons.join('；')}）`)
    } catch (error) {
      if (isMigrationRequired(error)) {
        setMigrationReady(false)
        setMigrationMissing(error.details?.missingTables ?? [])
        message.warning('数据库迁移尚未执行，暂时无法运行影子评估。')
      } else {
        message.error(error instanceof ApiError ? error.message : '影子评估失败')
      }
    } finally {
      setRunning(false)
    }
  }

  const advanceVirtualLedger = async () => {
    if (!accountKey || !tradingDate) {
      message.warning('请选择账户和后端提供的已收盘交易日。')
      return
    }
    setAdvancing(true)
    try {
      const advanced = await assetStrategyService.advanceC4VirtualLedger({
        userId,
        accountKey,
        basketId: basketInput || basketId || undefined,
        executionDate: tradingDate,
        advanceKey: `manual-virtual-${Date.now()}`,
      })
      if (advanced.status === 'advanced') message.success(`已推进 ${advanced.advancedPortfolioCount} 个虚拟组合；未创建真实订单。`)
      else if (advanced.status === 'partial') message.warning(`虚拟账本已推进，但存在阻断：${advanced.blockedReasons.join('；')}`)
      else if (advanced.status === 'already_recorded') message.info('该交易日已记录，未重复写入。')
      else message.warning(`虚拟账本未推进：${advanced.blockedReasons.join('；') || advanced.status}`)
      setVirtualStatus(await assetStrategyService.getC4VirtualStatus(userId, accountKey, basketInput || basketId || undefined))
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '虚拟账本推进失败')
    } finally {
      setAdvancing(false)
    }
  }

  const runDailyCycle = async () => {
    if (!accountKey) {
      message.warning('请先选择账户。')
      return
    }
    if (cycleReadiness && !cycleReadiness.triggerAllowed) {
      message.warning(`当前不可触发：${cycleTriggerReason(cycleReadiness.triggerBlockedReason)}`)
      return
    }
    setCycling(true)
    try {
      const result = await assetStrategyService.runC4DailyCycle({
        userId,
        accountKey,
        basketId: basketInput || basketId || undefined,
        tradeDate: tradingDate,
        refreshTradeability: cycleRefreshTradeability,
      })
      setCycle(result)
      // A repeat call on a finished day returns the stored result unchanged. It is a success
      // for the operator, and it must never be shown as a downgrade to `partial`.
      if (result.alreadyRecorded && result.stage === 'completed') message.success('该交易日已按同一身份完成：返回原记录，未重复抓取或降级。')
      else if (result.stage === 'completed') message.success('日终闭环已完成（未创建任何订单或成交）')
      else if (result.stage === 'before_close') message.info('尚未收盘，未触发任何抓取或写入。')
      else if (result.stage === 'non_trading_day') message.info('provider 终局响应确认该日无 session：不是已确认交易日。')
      else if (result.stage === 'already_running') message.info('该交易日的闭环正在运行中，已返回同一个 operation。')
      else message.warning(`日终闭环：${result.stage}；FSI-1=${result.fsi1Status ?? '未运行'}，FSI-2=${result.fsi2Status ?? '未运行'}`)
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '日终闭环触发失败')
    } finally {
      setCycling(false)
      setCycleReadiness(await assetStrategyService.getC4DailyCycleReadiness({ userId }).catch(() => null))
    }
  }

  const c4Eligible = c4ScopeEligible(effective?.effectiveStrategyId)
  const pending = readiness?.readiness === 'pending_first_post_freeze_trading_day'
  const suggestedDate = readiness?.suggestedTradingDate ?? null
  const availableDates = readiness?.availableTradingDates ?? []
  const decision = run?.portfolioDecision ?? null

  return (
    <Card
      title="A股行业龙头个股（C4影子）· 策略配置与只读前瞻评估"
      loading={loading}
      extra={<Tag color="blue">只读影子，不产生订单</Tag>}
      style={{ marginTop: 16 }}
    >
      <Alert
        type="info"
        showIcon
        message="本面板只写入策略配置与影子审计记录，不创建订单、不成交、不改变任何真实持仓。"
        description={readiness ? (
          <Space direction="vertical" size={2}>
            <span>{`研究冻结日 ${readiness.researchFreezeDate}；${pendingMessage(readiness.researchFreezeDate, pending)}`}</span>
            <span>{'上方 FSI-1 单日决策层没有虚拟成交，不能据此计算前瞻收益；下方 FSI-2 另行记录虚拟成交与跨日净值。两者都不会创建真实订单。'}</span>
          </Space>
        ) : undefined}
        style={{ marginBottom: 16 }}
      />

      {!migrationReady && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message="数据库迁移尚未执行：C4 影子相关的数据表不存在"
          description={(
            <Space direction="vertical" size={4}>
              <Text type="secondary">缺少的表：{migrationMissing.join('、') || '未知'}</Text>
              <Text type="secondary">迁移脚本：{readiness?.migrationGuide.sqlPath ?? 'backend/prisma/manual-migrations/20261018_fsi1_c4_forward_shadow.sql'}</Text>
              <Text type="secondary">本阶段不执行生产迁移，请由有权限的人先备份再执行。</Text>
            </Space>
          )}
        />
      )}

      <Divider orientation="left">策略分配（账户 / 篮子 / 标的 三层）</Divider>
      <Row gutter={16}>
        <Col xs={24} md={6}>
          <Text type="secondary">层级</Text>
          <Select
            style={{ width: '100%' }}
            value={scope}
            onChange={setScope}
            options={[
              { value: 'account', label: '账户层' },
              { value: 'basket', label: '篮子层' },
              { value: 'instrument', label: '标的层' },
            ]}
          />
        </Col>
        <Col xs={24} md={6}>
          <Text type="secondary">账户（来自真实账户数据）</Text>
          <Select
            style={{ width: '100%' }}
            value={accountKey || undefined}
            placeholder="选择账户"
            onChange={(value) => { setAccountKey(value); setBasketId(''); setBasketInput('') }}
            options={accounts.map((entry) => ({ value: entry.accountKey, label: `${entry.accountKey}（${entry.symbolCount} 个标的）` }))}
          />
        </Col>
        <Col xs={24} md={6}>
          <Text type="secondary">篮子（可选择，也可自行输入）</Text>
          {scope === 'basket' ? (
            <Select
              style={{ width: '100%' }}
              value={basketInput || undefined}
              showSearch
              placeholder="选择或输入篮子"
              onChange={setBasketInput}
              onSearch={setBasketInput}
              options={basketOptions.map((entry) => ({ value: entry, label: entry }))}
              filterOption={(input, option) => String(option?.value ?? '').includes(input)}
            />
          ) : (
            <Select
              style={{ width: '100%' }}
              value={basketId || undefined}
              placeholder="可选：先选篮子再选账户"
              onChange={setBasketId}
              options={baskets.map((entry) => ({ value: entry.basketId, label: `${entry.accountKey}/${entry.basketId}` }))}
            />
          )}
        </Col>
        <Col xs={24} md={6}>
          <Text type="secondary">策略（来自策略目录）</Text>
          <Select
            style={{ width: '100%' }}
            value={strategyId || undefined}
            onChange={setStrategyId}
            options={strategies.map((entry) => ({
              value: entry.strategyId,
              label: `${entry.displayName}（${entry.lifecycle}）`,
              disabled: entry.lifecycle === 'blocked',
            }))}
          />
        </Col>
      </Row>

      {scope === 'instrument' && (
        <Row gutter={16} style={{ marginTop: 12 }}>
          <Col xs={24} md={12}>
            <Text type="secondary">标的代码（仅标的层需要）</Text>
            <Input
              value={symbolInput}
              placeholder="例如 600519"
              onChange={(event) => {
                setSymbolInput(event.target.value)
                void resolveEffective(event.target.value, accountKey, basketInput || basketId)
              }}
            />
          </Col>
        </Row>
      )}

      <Paragraph type="secondary" style={{ marginTop: 8 }}>{layerRequirementText(scope)}</Paragraph>
      <Space>
        <Button type="primary" onClick={saveAssignment} disabled={!migrationReady}>保存策略配置</Button>
        <Button onClick={() => void resolveEffective(symbolInput, accountKey, basketInput || basketId)} disabled={!symbolInput}>
          刷新有效策略
        </Button>
      </Space>

      {selectedStrategy && (
        <Descriptions size="small" column={3} style={{ marginTop: 16 }} bordered>
          <Descriptions.Item label="生命周期">
            <Tag color={lifecycleBadge(selectedStrategy.lifecycle).color}>{lifecycleBadge(selectedStrategy.lifecycle).label}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="执行模式">{selectedStrategy.executionMode}</Descriptions.Item>
          <Descriptions.Item label="可运行">{selectedStrategy.runnable ? '是' : '否'}</Descriptions.Item>
        </Descriptions>
      )}

      <Divider orientation="left">该标的的有效策略（层级表 + 旧持仓策略统一解析）</Divider>
      {effective ? (
        <Descriptions size="small" column={2} bordered>
          <Descriptions.Item label="生效策略">{effective.effectiveStrategyId || '未配置'}</Descriptions.Item>
          <Descriptions.Item label="来源">{inheritanceText(effective.inheritedFrom)}（{effective.resolutionSource}）</Descriptions.Item>
          <Descriptions.Item label="考虑到的层级">
            {effective.consideredLayers.length > 0
              ? effective.consideredLayers.map((layer) => `${layer.scope}:${layer.strategyId}`).join('，')
              : '无'}
          </Descriptions.Item>
          <Descriptions.Item label="阻断原因">{effective.blockingReasons.join('，') || '无'}</Descriptions.Item>
          {effective.conflict && (
            <Descriptions.Item label="冲突" span={2}>
              <Tag color="orange">explicit_conflict</Tag>
              层级配置 {effective.conflict.layerStrategyId} 与旧持仓策略 {effective.conflict.legacyStrategyId}
              （状态 {effective.conflict.legacyStatus}）不一致；已保留旧配置，不做静默覆盖。
            </Descriptions.Item>
          )}
        </Descriptions>
      ) : (
        <Text type="secondary">填写标的代码后显示有效策略。</Text>
      )}

      <Divider orientation="left">重复暴露（仅提示）</Divider>
      {duplicates.length === 0
        ? <Text type="secondary">当前未发现重复暴露。</Text>
        : (
          <ul>
            {duplicates.map((entry) => (
              <li key={entry.symbol}>
                {entry.symbol}：{duplicateWarningText(entry.locations)}
              </li>
            ))}
          </ul>
        )}

      {unresolved.length > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginTop: 12 }}
          message="以下标的无法确定账户归属，已阻断，未自动归入任何账户"
          description={unresolved.join('、')}
        />
      )}

      <Divider orientation="left">运营就绪（三条独立的完成线）</Divider>
      {ops ? (
        <>
          <Alert
            type={ops.developmentReady.ready ? 'success' : 'warning'}
            showIcon
            style={{ marginBottom: 8 }}
            message={`开发就绪：${ops.developmentReady.ready ? '已就绪' : '未就绪'}`}
            description={ops.developmentReady.blockingReasons.length > 0 ? ops.developmentReady.blockingReasons.join('；') : '代码、迁移、首条真实 FSI-1 决策、数据库与权限边界均正常。市场时间与凭据不影响这一条。'}
          />
          <Alert
            type={ops.productionRunReady.ready ? 'success' : 'info'}
            showIcon
            style={{ marginBottom: 8 }}
            message={`生产可运行：${ops.productionRunReady.ready ? '可运行' : '等待数据'}`}
            description={ops.productionRunReady.blockingReasons.length > 0
              ? ops.productionRunReady.blockingReasons.join('；')
              : '收盘确认、四轴覆盖与上一日 canonical 决策资格均已就绪。'}
          />
          <DatabaseIntegrityAlert state={ops.productionRunReady.evidence?.databaseIntegrity as DatabaseIntegrityState | undefined} />
          <Alert
            type={ops.forwardEvidenceSufficient.ready ? 'success' : 'info'}
            showIcon
            style={{ marginBottom: 8 }}
            message={`前瞻证据：${ops.forwardEvidenceSufficient.ready ? '样本充足' : '样本不足'}`}
            description={`真实前瞻决策 ${ops.forwardCounts.completedDecisionSessions} 个、前瞻 NAV ${ops.forwardCounts.navSessions} 个，观察门槛 ${ops.forwardCounts.minimumForStatement} 个 session。${ops.forwardEvidenceSufficient.blockingReasons.join('；') || '未做年化或收益推断。'}`}
          />
        </>
      ) : (
        <Text type="secondary">正在读取运营就绪状态…</Text>
      )}

      <Divider orientation="left">前瞻绩效与历史冷启动（分栏，互不混合）</Divider>
      {performance ? (
        <>
          <Row gutter={16}>
            <Col xs={12}>
              <Statistic title="真实前瞻 session" value={performance.forward.sessionCount} suffix={`/ ${performance.forward.minimumForStatement}`} />
            </Col>
            <Col xs={12}>
              <Statistic title="历史冷启动 session" value={performance.historicalBootstrap.sessionCount} />
            </Col>
          </Row>
          <Paragraph type="secondary" style={{ marginTop: 8 }}>
            {performance.forward.statementEmitted
              ? '样本已达门槛，可给出初步前瞻描述。'
              : `样本未达门槛，暂不给出收益或年化结论：${performance.forward.suppressedReason ?? ''}`}
            {' '}历史冷启动记录不计入前瞻样本，也永不用于晋级或收益统计。
          </Paragraph>
          <Table
            size="small"
            pagination={false}
            rowKey="portfolioId"
            dataSource={performance.forward.portfolios}
            columns={[
              { title: '候选', dataIndex: 'candidateId' },
              { title: '成本', dataIndex: 'costScenarioBps', render: (value: number) => `${value}bp` },
              { title: 'session', dataIndex: 'sessionCount' },
              { title: '最新净值', dataIndex: 'latestEquity', render: (value: number | null) => (value === null ? '—' : value.toFixed(2)) },
              { title: '累计收益', dataIndex: 'cumulativeReturn', render: (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(2)}%`) },
              { title: '最大回撤', dataIndex: 'maxDrawdown', render: (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(2)}%`) },
            ]}
          />
        </>
      ) : (
        <Text type="secondary">尚无虚拟账本记录。</Text>
      )}

      <Divider orientation="left">正式可交易性来源预检</Divider>
      {preflight ? (
        <>
          <Space wrap>
            <Tag color={preflight.credentialPresent ? 'green' : 'orange'}>
              凭据：{preflight.credentialStatus === 'available' ? '已配置' : '缺失（external_credentials_missing）'}
            </Tag>
            <Tag color={preflight.usableForFsi2 ? 'green' : 'orange'}>可用于 FSI-2：{preflight.usableForFsi2 ? '是' : '否'}</Tag>
            <Tag>本次发起网络请求：{preflight.networkRequestsIssued}</Tag>
            <Tag>最新正式事实日期：{preflight.observed.latestTradeabilityDate ?? '无'}</Tag>
          </Space>
          <Paragraph type="secondary" style={{ marginTop: 8 }}>
            需要 listing / suspend / limit 三类证据齐备且限价为有限正数才可用于虚拟成交；缺凭据时不盲试、不降级为启发式。
          </Paragraph>
        </>
      ) : (
        <Text type="secondary">正在读取来源预检…</Text>
      )}

      <Divider orientation="left">研究证据（历史参考，不是前瞻结果）</Divider>
      {readiness && (
        <Row gutter={16}>
          <Col xs={24} md={8}>
            <Statistic title="冻结研究池" value={readiness.frozenUniverse.symbolCount} suffix={`只 / ${readiness.frozenUniverse.groupCount} 个行业`} />
          </Col>
          <Col xs={24} md={8}>
            <Statistic title="基准" value={readiness.frozenUniverse.benchmark.seriesId} />
          </Col>
          <Col xs={24} md={8}>
            <Statistic title="模型组合状态日期" value={readiness.modelPortfolioState?.c4?.stateAsOf || readiness.modelPortfolioState?.baseline?.stateAsOf || '-'} />
          </Col>
        </Row>
      )}
      {c4?.researchEvidence && (
        <>
          <Table
            size="small"
            style={{ marginTop: 12 }}
            pagination={false}
            rowKey="key"
            dataSource={historicalMetricRows((c4.researchEvidence.historicalMetrics as any)?.fiveBp ?? (c4.researchEvidence.historicalMetrics as any)?.twentyBp)}
            columns={[{ title: '历史指标（百分点）', dataIndex: 'label' }, { title: '数值', dataIndex: 'value' }]}
          />
          <Table
            size="small"
            style={{ marginTop: 8 }}
            pagination={false}
            rowKey="key"
            dataSource={robustnessRows(c4.researchEvidence.robustness)}
            columns={[{ title: '稳健性', dataIndex: 'label' }, { title: '结果', dataIndex: 'value' }]}
          />
        </>
      )}

      <Divider orientation="left">只读前瞻影子评估</Divider>
      <Paragraph type="secondary">
        仅当账户内标的的有效策略为 {c4?.displayName || 'a_share_industry_leader_c4_shadow'} 时，才会进入 C4 影子评估。
        评估只记录组合层面的选择与目标权重，影子实际成交恒为 null。
      </Paragraph>
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <Space wrap>
          <Text type="secondary">运行交易日（来自后端真实规范行情）</Text>
          <Select
            style={{ minWidth: 220 }}
            placeholder={suggestedDate ? undefined : '后端尚未给出可用交易日'}
            value={tradingDate}
            disabled={!migrationReady || availableDates.length === 0}
            onChange={setTradingDate}
            options={availableDates.map((date) => ({ value: date, label: date }))}
          />
          <Text type="secondary">
            最新可用 {readiness?.latestAvailableTradingDate ?? '无'}；
            最新已收盘完整 {readiness?.latestClosedCompleteTradingDate ?? '无'}；
            建议 {suggestedDate ?? '无'}
          </Text>
        </Space>
        <Space wrap>
          <Button onClick={runShadow} loading={running} disabled={!migrationReady || !accountKey || !tradingDate}>
            运行 C4 影子评估
          </Button>
          {!suggestedDate && <Tag color="orange">当前没有满足条件（冻结日后、已收盘、有基准、满足最小窗口）的交易日</Tag>}
          {effective && !c4Eligible && (
            <Tag color="orange">当前标的有效策略不是 C4，不会进入影子评估范围</Tag>
          )}
        </Space>
      </Space>

      {decision && (
        <Descriptions size="small" column={3} bordered style={{ marginTop: 16 }}>
          <Descriptions.Item label="运行状态">{run?.status}</Descriptions.Item>
          <Descriptions.Item label="决策日">{run?.decisionDate}</Descriptions.Item>
          <Descriptions.Item label="预定执行日">{run?.intendedExecutionDate || '无（下一交易日尚未产生）'}</Descriptions.Item>
          <Descriptions.Item label="市场状态">{decision.regime}</Descriptions.Item>
          <Descriptions.Item label="C4 目标总仓位">{formatRatioAsPercent(decision.candidate.targetExposure)}</Descriptions.Item>
          <Descriptions.Item label="基线目标总仓位">{formatRatioAsPercent(decision.baseline.targetExposure)}</Descriptions.Item>
          <Descriptions.Item label="选中行业" span={3}>{decision.selectedGroupIds.join('、') || '无'}</Descriptions.Item>
          <Descriptions.Item label="评估范围" span={3}>{run?.scope.expectedSymbols.join('、') || '无'}</Descriptions.Item>
          {run?.blockedReasons.length ? (
            <Descriptions.Item label="阻断原因" span={3}>{run.blockedReasons.join('；')}</Descriptions.Item>
          ) : null}
        </Descriptions>
      )}

      {decision && (
        <Table
          size="small"
          style={{ marginTop: 12 }}
          pagination={false}
          rowKey="symbol"
          dataSource={decision.candidate.rows}
          columns={[
            { title: '代码', dataIndex: 'symbol' },
            { title: '行业', dataIndex: 'groupId' },
            { title: '选中', dataIndex: 'selected', render: (value: boolean) => (value ? '是' : '否') },
            { title: 'C4 目标权重', dataIndex: 'weight', render: (value: number) => formatRatioAsPercent(value) },
            { title: '模型持仓权重', dataIndex: 'heldWeight', render: (value: number) => formatRatioAsPercent(value) },
            { title: '偏离', dataIndex: 'weightDelta', render: (value: number) => formatRatioAsPercent(value) },
            { title: '触发调仓带', dataIndex: 'tradeBandBreached', render: (value: boolean) => (value ? '是' : '否') },
          ]}
        />
      )}

      {run?.status === 'completed' && (
        <Table
          size="small"
          style={{ marginTop: 12 }}
          pagination={false}
          rowKey="symbol"
          dataSource={comparisonRows({
            candidateTargetWeight: decision?.candidate.rows[0]?.weight ?? null,
            baselineTargetWeight: decision?.baseline.rows[0]?.weight ?? null,
            rawReferencePrice: null,
            actualShadowFill: null,
            intendedExecutionDate: run.intendedExecutionDate,
            groupId: decision?.candidate.rows[0]?.groupId ?? null,
            selectedByCandidate: decision?.candidate.rows[0]?.selected ?? false,
            selectedByBaseline: decision?.baseline.rows[0]?.selected ?? false,
          }, false)}
          columns={[{ title: '对照项', dataIndex: 'label' }, { title: '数值', dataIndex: 'value' }]}
        />
      )}

      <Divider orientation="left">FSI-3 日终前瞻闭环（非实盘）</Divider>
      <Alert
        type="info"
        showIcon
        message="日终闭环只写行情事实、Operation 审计与影子账本记录，不创建订单、成交、持仓或交易流水。"
        description="顺序固定为：收盘校验 → 一次有界基准/session 探测 → 冻结100只+沪深300的增量刷新 → 四轴覆盖审计 → 先推进 FSI-2（消费上一交易日的资格凭据）→ 再生成当日 FSI-1 决策 revision。canonical 身份由服务端派生，调用方无法指定。"
        style={{ marginBottom: 12 }}
      />
      <Descriptions bordered size="small" column={{ xs: 1, sm: 2, lg: 4 }} style={{ marginBottom: 12 }}>
        <Descriptions.Item label="就绪状态">{cycleReadiness ? cycleStageText(cycleReadiness.stage) : '读取中'}</Descriptions.Item>
        <Descriptions.Item label="目标交易日">{cycleReadiness?.tradeDate ?? cycle?.tradeDate ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="收盘确认">{cycleReadiness?.sessionFinality === 'complete' ? '已确认' : '未确认'}</Descriptions.Item>
        <Descriptions.Item label="本周日/休市">
          {cycleReadiness ? `${cycleReadiness.isWeekend ? '是' : '否'} / ${cycleReadiness.knownLocalClosure ? '是' : '否'}` : '—'}
        </Descriptions.Item>
      </Descriptions>

      <Space wrap style={{ marginBottom: 12 }}>
        <Button
          onClick={runDailyCycle}
          loading={cycling}
          disabled={cycling || !migrationReady || !accountKey || !cycleReadiness?.triggerAllowed}
        >
          手动触发日终闭环
        </Button>
        <Checkbox
          checked={cycleRefreshTradeability}
          disabled={cycling}
          onChange={(event) => setCycleRefreshTradeability(event.target.checked)}
        >
          同时刷新正式可交易性（provider: exchange_public / tushare）
        </Checkbox>
        {cycleReadiness && !cycleReadiness.triggerAllowed && (
          <Text type="secondary">{`当前不可触发：${cycleTriggerReason(cycleReadiness.triggerBlockedReason)}`}</Text>
        )}
        {/* Coverage gaps are what the refresh is FOR, so they never disable the button — they
            are stated instead, so the operator knows what starting it will actually fetch. */}
        {cycleReadiness?.triggerAllowed && (cycleReadiness.pendingRefresh?.length ?? 0) > 0 && (
          <Text type="secondary">{`触发后将做有界刷新：${cycleReadiness.pendingRefresh.join('、')}`}</Text>
        )}
        {cycleReadiness?.triggerAllowed && (cycleReadiness.pendingRefresh?.length ?? 0) === 0 && (
          <Text type="secondary">四轴覆盖已完整，触发只会复核而不会产生新的行情写入。</Text>
        )}
        {!cycleRefreshTradeability && (
          <Text type="secondary">未开启正式可交易性刷新时，FSI-2 的下单路径仍按缺证据阻断（关闭状态不会让任何来源变成 valid）。</Text>
        )}
      </Space>

      {cycle && (
        <Space direction="vertical" size={4} style={{ width: '100%', marginBottom: 12 }}>
          <Space wrap>
            <Tag color={cycle.stage === 'completed' ? 'green' : cycle.stage === 'blocked' ? 'red' : 'gold'}>
              闭环状态：{cycleStageText(cycle.stage)}
            </Tag>
            {/* Two separate statuses: one chain completing must never be read as the other. */}
            <Tag color={cycle.fsi1Status === 'completed' ? 'green' : 'default'}>FSI-1：{cycle.fsi1Status ?? '未运行'}</Tag>
            <Tag color={cycle.fsi2Status === 'advanced' ? 'green' : 'default'}>FSI-2：{cycle.fsi2Status ?? '未运行'}</Tag>
            <Tag>上一交易日：{cycle.previousTradingDate ?? '无'}</Tag>
            {cycle.resumed && <Tag color="blue">续跑（已成功单元未重复抓取）</Tag>}
          </Space>
          {/* The canonical cycle identity and its run references. These are what an operator
              quotes when auditing which revision actually ran for the day. */}
          <Descriptions bordered size="small" column={1} style={{ marginBottom: 8 }}>
            <Descriptions.Item label="闭环幂等键">{cycle.cycleIdempotencyKey || '—'}</Descriptions.Item>
            <Descriptions.Item label="运行引用">
              {cycle.runRef
                ? `${cycle.runRef}${cycle.operationId ? `（operation ${cycle.operationId}）` : ''}`
                : '—'}
            </Descriptions.Item>
          </Descriptions>
          <Text type="secondary">
            {`qfq ${cycleAxisText(cycle.coverage?.qfq)} ｜ raw ${cycleAxisText(cycle.coverage?.raw)} ｜ 基准 ${cycleAxisText(cycle.coverage?.benchmark)} ｜ 正式可交易性 ${cycleAxisText(cycle.coverage?.tradeability)}`}
          </Text>
          <Text type="secondary">
            {`刷新单元：需要 ${cycle.refresh.requiredUnits}、已满足 ${cycle.refresh.alreadySatisfiedUnits}、写入 ${cycle.refresh.writtenUnits}、复用 ${cycle.refresh.reusedUnits}、拒绝 ${cycle.refresh.rejectedUnits}、失败 ${cycle.refresh.failedUnits}、漂移 ${cycle.refresh.driftUnits}`}
          </Text>
          {cycle.sessionProbe && (
            <Text type="secondary">
              {`session 探测：${cycle.sessionProbe.outcome}${cycle.sessionProbe.reason ? `（${cycle.sessionProbe.reason}）` : ''}；是否终局=${cycle.sessionProbe.conclusive ? '是' : '否'}`}
            </Text>
          )}
          {cycle.fsi1?.disclosureReasons?.length ? (
            <Text type="secondary">{`FSI-1 披露（不阻断完成）：${cycle.fsi1.disclosureReasons.join('；')}`}</Text>
          ) : null}
          {cycle.fsi2?.uncommittedPortfolioCount ? (
            <Text type="secondary">
              {`FSI-2 有 ${cycle.fsi2.uncommittedPortfolioCount} 个组合未提交（未写 NAV、未推进 stateAsOf、未占用最终唯一键）；补数据后可按同一幂等键重跑。`}
            </Text>
          ) : null}
          {cycle.blockedReasons.length > 0 && (
            <Text type="danger">{`阻断原因：${cycle.blockedReasons.join('；')}`}</Text>
          )}
          {cycle.nextActions.length > 0 && <Text>{`下一步：${cycle.nextActions.join(' / ')}`}</Text>}
        </Space>
      )}

      <Divider orientation="left">FSI-2 虚拟成交与跨日净值（非实盘）</Divider>
      <Alert
        type="warning"
        showIcon
        message="虚拟成交严格隔离于真实持仓、订单和交易"
        description="选定日期被视为执行日：系统只会使用前一真实交易日已经完成的 FSI-1 决策，按 ARC-1 的下一交易日 raw 收盘价口径推进 C4/基线 × 5bp/20bp 四个影子组合。缺正式成交状态、价格或连续状态时失败关闭。"
        style={{ marginBottom: 12 }}
      />
      <Space wrap>
        <Button
          onClick={advanceVirtualLedger}
          loading={advancing}
          disabled={!migrationReady || !accountKey || !tradingDate}
        >
          推进所选日虚拟账本
        </Button>
        <Text type="secondary">执行日：{tradingDate || '未选择'}；需要前一交易日已有 completed 决策。</Text>
      </Space>
      <Table
        size="small"
        style={{ marginTop: 12 }}
        pagination={false}
        rowKey="portfolioId"
        dataSource={virtualStatus?.portfolios ?? []}
        locale={{ emptyText: '尚无真实冻结日后的虚拟组合记录' }}
        columns={[
          { title: '候选', dataIndex: 'candidateId' },
          { title: '成本', dataIndex: 'costScenarioBps', render: (value: number) => `${value}bp` },
          { title: '状态日', dataIndex: 'stateAsOf' },
          { title: '净值', dataIndex: 'equity', render: (value: number) => value.toFixed(2) },
          { title: '累计收益', dataIndex: 'cumulativeReturn', render: (value: number) => formatRatioAsPercent(value) },
          { title: '累计费用', dataIndex: 'cumulativeFees', render: (value: number) => value.toFixed(2) },
          { title: '持仓数', dataIndex: 'positionCount' },
          { title: 'NAV记录', dataIndex: 'navCount' },
        ]}
      />

      {legacy.length > 0 && (
        <>
          <Divider orientation="left">旧持仓策略（兼容适配，不静默覆盖）</Divider>
          <Table
            size="small"
            pagination={false}
            rowKey="positionId"
            dataSource={legacy}
            columns={[
              { title: '代码', dataIndex: 'symbol' },
              { title: '策略族', dataIndex: 'strategyFamily' },
              { title: '状态', dataIndex: 'status' },
              { title: '来源', dataIndex: 'source' },
            ]}
          />
        </>
      )}
    </Card>
  )
}

export default C4ShadowStrategyPanel
