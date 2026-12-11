/**
 * LEADER-RESULTS-UI-20261115 — the page of the sealed results read model.
 *
 * The page is a pure reader of the frozen read-only API. It never collects data, never runs a
 * backtest, never calls a business endpoint, never opens a socket and never writes to any
 * persistent storage. Every number it shows comes from an accepted response; the browser only
 * formats it.
 *
 * Selection discipline:
 *   - the profile, the case and the arm are three separate selections;
 *   - changing any of them clears the date, the symbol and the chain, so a late response of the
 *     previous scope can never be shown as the content of the new scope;
 *   - every request carries its own AbortController and its own generation number, so a
 *     response that arrives after the selection changed is discarded instead of rendered;
 *   - the stylesheet of this page is imported here, so the authorized lazy route of the normal
 *     application and the standalone entry load exactly the same styling.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Select, Tabs } from 'antd'

import type {
  ResultsArmOverview,
  ResultsCatalog,
  ResultsHealthResponse,
  ResultsIdentity,
  ResultsProfileResponse,
} from '../../../backend/src/research/equity-leader-grid-backtest/results-product/contracts'

import {
  describeError,
  fetchCatalog,
  fetchHealth,
  fetchProfile,
  isAbortedError,
  modeText,
  type ResultsScopeRequest,
} from '../services/researchResultsService'
import { ResearchOverview } from '../components/research-results/ResearchOverview'
import { ResearchCurves } from '../components/research-results/ResearchCurves'
import { ResearchDrilldown } from '../components/research-results/ResearchDrilldown'
import { ResearchGridPanel } from '../components/research-results/ResearchGridPanel'
import { ResearchEvidence } from '../components/research-results/ResearchEvidence'
import { SelectionDiagnosticPanel } from '../components/research-results/SelectionDiagnosticPanel'
import { C4SealedPriceReport } from '../components/research-results/C4SealedPriceReport'
import '../components/research-results/researchResults.css'

/** The profile that the page opens with. */
const DEFAULT_PROFILE_ID = 'conditional-5bp'

/** One qualification sentence of one read model mode. */
function qualificationText(mode: string, state: string): { text: string; tone: 'normal' | 'engineering' | 'blocked' } {
  if (mode === 'ENGINEERING_FIXTURE') {
    return {
      tone: 'engineering',
      text:
        '当前是股份生命周期工程夹具：下列数值属非市场绩效，只用于验证工程行为，也不是选股排名或任何策略结论。',
    }
  }
  if (mode === 'BLOCKED_REAL_REPLAY' || state === 'BLOCKED') {
    return {
      tone: 'blocked',
      text:
        '当前是真实母集回放阻断：真实两臂尚未回放，全部经济指标为空。缺证原因逐条列在缺口清单，不用夹具或历史数据补齐。',
    }
  }
  if (mode === 'CONDITIONAL_FIXED_POOL_DIAGNOSTIC') {
    return {
      tone: 'normal',
      text:
        '当前是固定8只标的的条件诊断：使用原日期、原费用档位和原模型选股口径；它不能代表完整真实选股策略，也不是alpha结论。',
    }
  }
  if (mode === 'FIXED_UNIVERSE_STATELESS_SIGNAL') {
    return {
      tone: 'normal',
      text:
        '当前是固定母集的无状态信号：该分栏只保存信号与截面排名，从不产生持仓或成交，因此没有净值、收益与回撤。',
    }
  }
  if (mode === 'FACT_RECOVERY_ONLY') {
    return {
      tone: 'normal',
      text: '当前只是事实恢复：只有已接受的事实行与公司行动行，没有策略曲线、持仓与经济绩效。',
    }
  }
  return {
    tone: 'normal',
    text: '当前是已封存的诊断结果：只显示被接受的口径，不做新的绩效计算或资格升级。',
  }
}

/** The page of the sealed results read model. */
function LegacyResearchResults(): JSX.Element {
  const [health, setHealth] = useState<ResultsHealthResponse | null>(null)
  const [identity, setIdentity] = useState<ResultsIdentity | null>(null)
  const [catalog, setCatalog] = useState<ResultsCatalog | null>(null)
  const [profileResponse, setProfileResponse] = useState<ResultsProfileResponse | null>(null)

  const [profileId, setProfileId] = useState<string>(DEFAULT_PROFILE_ID)
  const [caseId, setCaseId] = useState<string | null>(null)
  const [armId, setArmId] = useState<string | null>(null)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null)
  const [selectedChainId, setSelectedChainId] = useState<string | null>(null)
  const [requestedEvidenceId, setRequestedEvidenceId] = useState<string | null>(null)
  const [requestedEvidenceNonce, setRequestedEvidenceNonce] = useState(0)

  const [bootError, setBootError] = useState<string | null>(null)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [booting, setBooting] = useState(true)
  const [activeTab, setActiveTab] = useState<string>('curves')
  const [bootNonce, setBootNonce] = useState(0)
  const bootGeneration = useRef(0)
  const profileGeneration = useRef(0)

  // ---- boot: health first, because health establishes the identity of every later response.
  useEffect(() => {
    const generation = ++bootGeneration.current
    const controller = new AbortController()
    setBooting(true)
    setBootError(null)
    const run = async (): Promise<void> => {
      try {
        const probe = await fetchHealth(controller.signal)
        if (generation !== bootGeneration.current) return
        setHealth(probe)
        setIdentity(probe.identity)
        const catalogResponse = await fetchCatalog(controller.signal, probe.identity)
        if (generation !== bootGeneration.current) return
        setCatalog(catalogResponse.catalog)
        const preferred =
          catalogResponse.catalog.profiles.find((entry) => entry.profileId === DEFAULT_PROFILE_ID) ??
          catalogResponse.catalog.profiles[0]
        if (preferred !== undefined) {
          setProfileId(preferred.profileId)
          setCaseId(preferred.cases[0]?.caseId ?? null)
        }
      } catch (error) {
        if (generation !== bootGeneration.current || isAbortedError(error)) return
        setBootError(describeError(error))
      } finally {
        if (generation !== bootGeneration.current) return
        setBooting(false)
      }
    }
    void run()
    return () => {
      controller.abort()
      bootGeneration.current += 1
    }
  }, [bootNonce])

  // ---- the selected case of the selected profile.
  useEffect(() => {
    const generation = ++profileGeneration.current
    setProfileResponse(null)
    setProfileError(null)
    if (identity === null || profileId === null || caseId === null) {
      return () => {
        profileGeneration.current += 1
      }
    }
    const controller = new AbortController()
    fetchProfile(profileId, caseId, controller.signal, identity)
      .then((response) => {
        if (generation !== profileGeneration.current) return
        setProfileResponse(response)
      })
      .catch((error: unknown) => {
        if (generation !== profileGeneration.current || isAbortedError(error)) return
        setProfileError(describeError(error))
      })
    return () => {
      controller.abort()
      profileGeneration.current += 1
    }
  }, [identity, profileId, caseId])

  const arms: ResultsArmOverview[] = useMemo(() => profileResponse?.arms ?? [], [profileResponse])

  // ---- keep the arm inside the arms of the selected case.
  useEffect(() => {
    if (profileResponse === null) return
    if (arms.length === 0) {
      setArmId(null)
      return
    }
    if (armId === null || !arms.some((arm) => arm.armId === armId)) {
      setArmId(arms[0]!.armId)
    }
  }, [profileResponse, arms, armId])

  const arm: ResultsArmOverview | null = useMemo(
    () => arms.find((entry) => entry.armId === armId) ?? null,
    [arms, armId],
  )

  // ---- the selected date must always be one of the accepted dates of the selected arm. The
  // dates of an arm exist independently of its curve, so an arm whose accepted signals have no
  // NAV curve still offers every accepted day.
  useEffect(() => {
    if (arm === null) {
      setSelectedDate(null)
      return
    }
    if (selectedDate !== null && arm.dates.includes(selectedDate)) return
    setSelectedDate(arm.dates.length > 0 ? arm.dates[arm.dates.length - 1]! : null)
  }, [arm, selectedDate])

  const scope: ResultsScopeRequest | null = useMemo(
    () =>
      profileId !== null && caseId !== null && armId !== null ? { profileId, caseId, armId } : null,
    [profileId, caseId, armId],
  )

  const catalogProfile = useMemo(
    () => catalog?.profiles.find((entry) => entry.profileId === profileId) ?? null,
    [catalog, profileId],
  )

  const handleProfileChange = useCallback(
    (nextProfileId: string) => {
      const next = catalog?.profiles.find((entry) => entry.profileId === nextProfileId)
      setProfileId(nextProfileId)
      setCaseId(next?.cases[0]?.caseId ?? null)
      setArmId(null)
      setProfileResponse(null)
      setSelectedDate(null)
      setSelectedSymbol(null)
      setSelectedChainId(null)
      setRequestedEvidenceId(null)
    },
    [catalog],
  )

  const handleCaseChange = useCallback((nextCaseId: string) => {
    setCaseId(nextCaseId)
    setArmId(null)
    setProfileResponse(null)
    setSelectedDate(null)
    setSelectedSymbol(null)
    setSelectedChainId(null)
    setRequestedEvidenceId(null)
  }, [])

  const handleArmChange = useCallback((nextArmId: string) => {
    setArmId(nextArmId)
    setSelectedDate(null)
    setSelectedSymbol(null)
    setSelectedChainId(null)
  }, [])

  const handleSymbolChange = useCallback((nextSymbol: string | null) => {
    setSelectedSymbol(nextSymbol)
  }, [])

  const handleChainChange = useCallback((nextChainId: string | null) => {
    setSelectedChainId(nextChainId)
  }, [])

  const handleOpenEvidence = useCallback((evidenceId: string) => {
    setRequestedEvidenceId(evidenceId)
    setRequestedEvidenceNonce((previous) => previous + 1)
    setActiveTab('evidence')
  }, [])

  const handleOpenChains = useCallback(() => {
    setActiveTab('grid')
  }, [])

  const qualification = catalogProfile === null ? null : qualificationText(catalogProfile.mode, catalogProfile.state)

  const profileOptions = useMemo(
    () =>
      (catalog?.profiles ?? []).map((entry) => ({
        value: entry.profileId,
        label: `${entry.label}（${modeText(entry.mode)}${entry.state === 'BLOCKED' ? '·已阻断' : ''}）`,
      })),
    [catalog],
  )

  const caseOptions = useMemo(
    () =>
      (catalogProfile?.cases ?? []).map((entry) => ({
        value: entry.caseId,
        label: `${entry.label}（${entry.window.startDate} → ${entry.window.endDate}）`,
      })),
    [catalogProfile],
  )

  const armOptions = useMemo(
    () =>
      arms.map((entry) => {
        const descriptor = catalogProfile?.arms.find((item) => item.armId === entry.armId)
        return {
          value: entry.armId,
          label: `${entry.armId}（${descriptor?.label ?? entry.armId}）`,
        }
      }),
    [arms, catalogProfile],
  )

  return (
    <div className="rr-page" data-testid="rr-page">
      <header className="rr-header">
        <div>
          <h1 className="rr-title">龙头个股网格研究</h1>
          <p className="rr-subtitle">
            只读研究结果页：选择分栏与日期，逐层查看已封存的曲线、账务链、网格层与证据出处。本页只读取研究读模型接口，不采集、不回测、不下单，也不使用任何业务接口。
          </p>
        </div>
        <div className="rr-header-actions">
          <button
            type="button"
            className="rr-action"
            data-testid="rr-open-evidence"
            onClick={() => setActiveTab('evidence')}
          >
            查看来源与缺口
          </button>
        </div>
      </header>

      {booting ? (
        <div className="rr-empty" data-testid="rr-loading">
          正在读取只读研究接口…
        </div>
      ) : null}

      {bootError !== null ? (
        <Alert
          type="error"
          showIcon
          data-testid="rr-boot-error"
          message="无法读取只读研究接口"
          description={
            <>
              <div style={{ marginBottom: 8 }}>{bootError}</div>
              <button type="button" className="rr-action" onClick={() => setBootNonce((value) => value + 1)}>
                重试读取
              </button>
            </>
          }
        />
      ) : null}

      {qualification !== null ? (
        <section
          className={`rr-banner${qualification.tone === 'engineering' ? ' rr-banner-engineering' : ''}${
            qualification.tone === 'blocked' ? ' rr-banner-blocked' : ''
          }`}
          data-testid="rr-qualification-banner"
          data-qualification-tone={qualification.tone}
        >
          <span className="rr-banner-label">当前资格说明</span>
          <p className="rr-banner-text">{qualification.text}</p>
          {catalogProfile !== null && catalogProfile.gaps.length > 0 ? (
            <ul className="rr-banner-list">
              {catalogProfile.gaps.slice(0, 3).map((gap) => (
                <li key={`${gap.id}-${gap.axis}`}>
                  {gap.id}（{gap.axis}）：{gap.message}
                </li>
              ))}
              {catalogProfile.gaps.length > 3 ? (
                <li>其余 {catalogProfile.gaps.length - 3} 条缺口见「证据与缺口」。</li>
              ) : null}
            </ul>
          ) : null}
        </section>
      ) : null}

      {profileError !== null ? (
        <Alert
          type="error"
          showIcon
          data-testid="rr-profile-error"
          message="该分栏读取失败"
          description={profileError}
        />
      ) : null}

      <section className="rr-controls" data-testid="rr-controls">
        <label className="rr-field">
          <span className="rr-field-label">结果类型（分栏）</span>
          <Select
            data-testid="rr-profile-select"
            value={profileId}
            options={profileOptions}
            onChange={handleProfileChange}
            disabled={catalog === null}
            aria-label="结果类型"
          />
        </label>
        <label className="rr-field">
          <span className="rr-field-label">样本 / 夹具</span>
          <Select
            data-testid="rr-case-select"
            value={caseId ?? undefined}
            options={caseOptions}
            onChange={handleCaseChange}
            disabled={catalogProfile === null}
            aria-label="样本或夹具"
          />
        </label>
        <label className="rr-field">
          <span className="rr-field-label">策略臂</span>
          <Select
            data-testid="rr-arm-select"
            value={armId ?? undefined}
            options={armOptions}
            onChange={handleArmChange}
            disabled={arms.length === 0}
            aria-label="策略臂"
          />
          <span className="rr-field-note">只比较同一分栏同一本内的原臂；不同费用档位是不同分栏，不叠加。</span>
        </label>
      </section>

      {catalogProfile !== null && profileResponse !== null ? (
        <section className="rr-meta" data-testid="rr-meta">
          <div className="rr-meta-item">
            <span className="rr-meta-key">来源版本</span>
            <span className="rr-meta-value">
              {catalogProfile.strategyVersion}（{catalogProfile.label}）
            </span>
          </div>
          <div className="rr-meta-item">
            <span className="rr-meta-key">观察窗口</span>
            <span className="rr-meta-value">
              {profileResponse.case.window.startDate} → {profileResponse.case.window.endDate}
              （{profileResponse.case.window.observedSessionCount}/{profileResponse.case.window.expectedSessionCount}{' '}
              个交易日）
            </span>
          </div>
          <div className="rr-meta-item">
            <span className="rr-meta-key">母集</span>
            <span className="rr-meta-value">
              {catalogProfile.universeId}（母集 {catalogProfile.parentCount}
              {catalogProfile.observableCount === null ? '' : `，可观察 ${catalogProfile.observableCount}`}）
            </span>
          </div>
          <div className="rr-meta-item">
            <span className="rr-meta-key">费用口径</span>
            <span className="rr-meta-value">
              {catalogProfile.costBps === null ? '该分栏无费用档位' : `${catalogProfile.costBps} bp`}
            </span>
          </div>
          <div className="rr-meta-item">
            <span className="rr-meta-key">现金与税</span>
            <span className="rr-meta-value">{catalogProfile.cashTaxPolicy}</span>
          </div>
          <div className="rr-meta-item">
            <span className="rr-meta-key">资格</span>
            <span className="rr-meta-value">正式数据/PIT/alpha/前瞻/生产全部为否；本页只读，不写入任何状态</span>
          </div>
        </section>
      ) : null}

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'curves',
            label: '曲线与日期',
            children: (
              <ResearchCurves
                arm={arm}
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                onOpenEvidence={handleOpenEvidence}
              />
            ),
          },
          {
            key: 'holdings',
            label: '持仓与选股',
            children: (
              <ResearchDrilldown
                identity={identity}
                scope={scope}
                dates={arm?.dates ?? []}
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                selectedSymbol={selectedSymbol}
                onSelectSymbol={handleSymbolChange}
                selectedChainId={selectedChainId}
                onSelectChain={handleChainChange}
                onOpenEvidence={handleOpenEvidence}
                onOpenChains={handleOpenChains}
              />
            ),
          },
          {
            key: 'grid',
            label: '网格与订单链',
            children: (
              <ResearchGridPanel
                identity={identity}
                scope={scope}
                arm={arm}
                selectedDate={selectedDate}
                selectedSymbol={selectedSymbol}
                onSelectSymbol={handleSymbolChange}
                selectedChainId={selectedChainId}
                onSelectChain={handleChainChange}
                onOpenEvidence={handleOpenEvidence}
              />
            ),
          },
          {
            key: 'overview',
            label: '概览与风险容忍',
            children: (
              <ResearchOverview
                identity={identity}
                health={health}
                profileResponse={profileResponse}
                arm={arm}
                catalogProfile={catalogProfile}
                onOpenEvidence={handleOpenEvidence}
              />
            ),
          },
          {
            key: 'evidence',
            label: '证据与缺口',
            children: (
              <ResearchEvidence
                identity={identity}
                catalog={catalog}
                profileId={profileId}
                caseId={caseId}
                profileResponse={profileResponse}
                arm={arm}
                requestedEvidenceId={requestedEvidenceId}
                requestedEvidenceNonce={requestedEvidenceNonce}
              />
            ),
          },
        ]}
      />
    </div>
  )
}

/** Each lane has its own lifecycle, identity and loading/error state. */
export default function EquityGridResearchResults(): JSX.Element {
  const [lane,setLane] = useState('price')
  return <><nav className="sd-lanes" aria-label="研究证据泳道">
    <button type="button" aria-pressed={lane==='price'} onClick={()=>setLane('price')}>十年价格诊断</button>
    <button type="button" aria-pressed={lane==='diagnostic'} onClick={()=>setLane('diagnostic')}>选股评分诊断</button>
    <button type="button" aria-pressed={lane==='legacy'} onClick={()=>setLane('legacy')}>既有组合与网格结果</button>
  </nav>{lane==='price'?<C4SealedPriceReport/>:lane==='diagnostic'?<main className="rr-page"><h1 className="rr-title">龙头个股研究：选股评分诊断</h1><p className="rr-subtitle">五年封存价格标签与排名证据，独立于组合、成交和网格绩效。</p><SelectionDiagnosticPanel/></main>:<LegacyResearchResults/>}</>
}
