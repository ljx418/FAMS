import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Alert, Button, Collapse, Descriptions, Form, Input, Modal, Progress, Select, Space, Table, Tag, Tooltip,Upload } from 'antd'
import { CheckOutlined, CloseOutlined, DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined, PlayCircleOutlined, StopOutlined,UploadOutlined,FileSearchOutlined,LineChartOutlined,LoginOutlined,LogoutOutlined } from '@ant-design/icons'
import { sbWorkflowService, stampSbObservation,expireSbObservation, prepareSbMutation, platformDecimal,parsePlatformJson, platformSha256, PlatformWorkflowError, coordinatedPlanPreviewPayload, coordinatedPlanConfirmPayload, type SbCandidate, type SbResult, type SbMutation, type SbDraft, type PlatformRun, type PlatformAdviceLeg, type SbAssignmentInterval, type SbClosedHolding, type SbRoleRow, type SbRoleAllocation, type SbCoordinationResult, type SbCoordinatedLeg, type SbCoordinatedPlan, type SbChildReservation } from '../../services/platformWorkflowService'
import { TSWFacts, TSWPolicy, TSWExecution, TSWPayloadSummary, clearStrategyWorkspaceDrafts,clearStrategyWorkspaceExecutionDrafts } from '../../pages/StrategyWorkspace'
import './SbAccountWorkspace.css'
import { SbFactsIntake,type SbExtractionReceipt } from './SbFactsIntake'
import { SbRoleAllocationPanel } from './SbRoleAllocationPanel'
import { SbTransitionPanel } from './SbTransitionPanel'
import {SbOperationAuditPanel} from './SbOperationAuditPanel'
import type { SbPreparedFacts, SbIntake,SbCaptureInput,SbCapturePrepared, SbObservationResult } from '../../services/platformWorkflowService'
import {expireSbMaterialIntake,type ScopedSbObservation} from '../../services/platformWorkflowService'

const labels: Record<string,string> = { permanent_portfolio: '永久组合', qqq: 'QQQ策略', industry_etf_rotation_cn: 'A股ETF轮动', dividend_low_vol: '红利低波', a_share_leader_grid: '龙头个股网格' }
const states = [{value:'candidate',label:'研究候选'},{value:'pending_validation',label:'待验证'},{value:'not_applicable',label:'暂不适配'}]
const confirmActions: Record<string,string> = { previewCandidates:'confirmCandidates', previewPolicy:'activatePolicy', previewFacts:'confirmFacts', previewAssignment:'confirmAssignment', previewExecution:'confirmExecution', previewValuation:'confirmValuation',
  previewRoles:'confirmRoles',previewPerformanceSeries:'confirmPerformanceSeries' }
const instanceActions = new Set(['previewPolicy','activatePolicy','startRun','cancelRun','decidePlan','previewExecution','confirmExecution'])
const messageOf = (error: unknown) => error instanceof Error ? error.message : '请求未完成'
const selectionPreferences=new Map<string,{account:string;instance:string}>()
const accountViews=new Map<string,{principalId:string;accountId:string;at:number;result:SbResult}>()
const roleTag=(role:'core'|'swing'|null)=>role==='core'?'核心':role==='swing'?'波动':'未分角色'
// The nominal-to-cents rule of the existing planning kernel. The page only fills the
// amount of an edited leg; the server re-verifies every amount.
const fixedUnits=(value:string)=>{const [whole,fraction='']=value.split('.');return BigInt(whole)*100000000n+BigInt((fraction+'00000000').slice(0,8))}
const coordinatedAmount=(quantity:string,price:string,direction:'buy'|'sell')=>{
  try{
    const cents=(fixedUnits(quantity)*fixedUnits(price)+(direction==='buy'?99999999999999n:0n))/100000000000000n
    const whole=cents/100n,remainder=cents%100n
    if(remainder===0n)return whole.toString()
    return `${whole}.${remainder.toString().padStart(2,'0').replace(/0+$/,'')}`
  }catch{return ''}
}
const legKey=(leg:SbCoordinatedLeg)=>[leg.sourceKind,leg.sourceLegId,leg.instanceId,leg.roleId??''].join('|')

const observationLabels: Record<string, string> = {
  CURRENT_TERMS_UNPROVEN: '当前费率待核', NO_COMMON_CUTOFF: '缺同切面事实', AMOUNT_BASIS_ONLY: '存档只有金额',
  FACT_TIME_MISSING: '缺事实时点', OWNER_HANDOFF_REQUIRED: '波动策略待交接',
  SOURCE_USE_EXPIRED: '存档授权已到期', OBSERVATION_SOURCE_UNAVAILABLE: '此账户没有授权存档',
  OBSERVATION_SOURCE_INVALID: '存档未通过校验', SOURCE_USE_REFUSED: '此存档用途未授权',
  OBSERVATION_VALIDITY_REQUIRED:'材料有效期未获确认或已过期，请重新读取',
}

const attachmentLabels: Record<string, string> = {
  screenshotTotal: '截图总金额', yesterdayChange: '昨日变动', yesterdayNetInflow: '昨日净流入',
  yesterdayFinancialReturn: '昨日理财收益', stockMarketValue: '证券市值', totalAssets: '总资产',
  headerHoldingPnl: '表头持仓盈亏', dailyPnl: '当日盈亏', dailyPnlPct: '当日盈亏率（%）', displayWeightPct: '显示占比（%）',
  yesterdayPnl: '昨日盈亏', holdingPnl: '持有盈亏', holdingPnlPct: '持有盈亏率（%）', cumulativePnl: '累计盈亏',
  displayPnl: '显示盈亏', displayPnlPct: '显示盈亏率（%）', boughtToday: '当日买入', soldToday: '当日卖出',
}

function SbAttachmentRows({ archive }: { archive: NonNullable<SbObservationResult['observation']> }) {
  const attachment = archive.attachment!
  const { userDeclaredFee: fee, userAvailability, pnlConflict } = attachment
  const name = archive.accountGroup === 'alipay' ? '支付宝' : '同花顺'
  const summaries = Object.entries(attachment.summary).map(([key, fact]) => ({
    key, label: attachmentLabels[key], children: fact.value ?? '未知',
  }))
  if (archive.accountGroup === 'tonghuashun') summaries.push(
    ...(['available', 'balance', 'withdrawable', 'frozen'] as const).map((key, index) => ({
      key, label: ['可用现金', '现金余额', '可取现金', '冻结现金'][index], children: archive.cash[key].value ?? '未知',
    })),
  )
  return <section className="sb-archive sb-attachment" data-testid="sb-attachment-observation">
    <h3 className="fams-card-title">{name}最新附件 · 只读观察</h3>
    <p>账户事实时点 <time dateTime={archive.basis.factAt ?? undefined}>{archive.basis.factAt ?? '未知'}</time></p>
    <Descriptions size="small" column={{ xs: 1, md: 2 }} items={summaries} />
    {pnlConflict && <Alert type="warning" data-testid="sb-attachment-pnl-conflict"
      message={`盈亏口径冲突：表头 ${pnlConflict.headerPnl.value}，逐行合计 ${pnlConflict.rowsPnlTotal}`}
      description="两种显示值均保留，需复核后才能用于收益或回本判断。" />}
    <p>用户声明费率 {fee.rate.value ?? '未知'}（金额比例，{fee.chargeBasis === 'one_way' ? '单边' : '计费方向待核'}）。
      最低费及税费口径未知，执行费率待核。</p>
    {fee.sourceLimits.map(limit => <p key={limit}>{limit}</p>)}
    {userAvailability?.allHoldingsAvailable && userAvailability.noFrozenHoldings
      && <p>用户声明无冻结、均可用。基金份额仍待确认。</p>}
    <p>附件未附委托原件。既有无在途、无委托声明与历史义务各自保留。</p>
    <Collapse size="small" defaultActiveKey={['rows']} items={[{ key: 'rows', label: `来源持仓（${attachment.rows.length}）`, children:
      <div className="sb-archive-holdings">{attachment.rows.map(row => <dl key={row.sourceRowRef} data-testid="sb-attachment-row">
        <dt>{row.displayName} {row.symbol} {row.marketLabel}</dt>
        <dd>市值 {row.marketValue.value ?? '未知'} · 数量/份额 {row.total.value ?? '未知'}</dd>
        <dd>可卖 {row.sellable.value ?? '未知'} · 冻结 {row.frozen.value ?? '未知'}</dd>
        {row.priceSemantics && <dd>显示成本 {row.unitCost.value ?? '未知'} · 截图显示价 {row.lastPrice.value ?? '未知'}</dd>}
        {Object.entries(row.displayFacts).map(([key, fact]) => <dd key={key}>{attachmentLabels[key]} {fact.value ?? '未知'}</dd>)}
      </dl>)}</div>,
    }]} />
  </section>
}

function SbArchiveObservation({ result }: { result: SbObservationResult }) {
  const archive = result.observation
  if (!archive) return <Alert type="info" showIcon message={result.blockers.map(code => observationLabels[code] ?? code).join('、')} />
  if (archive.attachment) return <SbAttachmentRows archive={archive} />
  const cashLabels = { available: '可用现金', balance: '现金余额', withdrawable: '可取现金', frozen: '冻结现金' } as const
  const { historicalOrders, userStatement } = archive.obligations
  return <section className="sb-archive" data-testid="sb-archive-observation">
    <h3 className="fams-card-title">FAMS 已有存档</h3>
    <p className="fams-caption">{archive.accountGroup === 'alipay' ? '支付宝' : '同花顺'} · 事实时点 {archive.basis.factAt ?? '未知'}
      {archive.basis.recordedAt && <> · 记录于 <time dateTime={archive.basis.recordedAt}>{archive.basis.recordedAt}</time></>}</p>
    <Space wrap>{result.blockers.map(code => <Tag key={code}>{observationLabels[code] ?? code}</Tag>)}</Space>
    <Descriptions size="small" column={{ xs: 1, md: 2 }} items={Object.entries(cashLabels).map(([key, label]) => ({
        key, label, children: archive.cash[key as keyof typeof cashLabels].value ?? '未知',
      }))} />
      <Collapse size="small" items={[{ key: 'facts', label: `存档持仓（${archive.holdings.length}）`, children:
        <div className="sb-archive-holdings">{archive.holdings.map(row => <dl key={row.holdingId}>
          <dt>{row.symbol ?? '代码待核'} {row.market}</dt>
          <dd>市值 {row.marketValue.value ?? '未知'} · 份额 {row.total.value ?? '未知'}</dd>
          <dd>可卖 {row.sellable.value ?? '未知'} · 冻结 {row.frozen.value ?? '未知'}</dd>
          <dd>单位成本 {row.unitCost.value ?? '未知'} · 现价 {row.lastPrice.value ?? '未知'}</dd>
        </dl>)}</div>,
      }, { key: 'source', label: '义务、费率与政策依据', children: <>
        {userStatement?.noOrders && userStatement.noInTransit && <p>用户声明无在途、无委托，待券商核实。</p>}
        {historicalOrders && <p>旧订单观察 {historicalOrders.observed} 条，其中未结类 {historicalOrders.unresolved} 条待对账。</p>}
        <p>当前费率 {archive.currentFee.value ?? '未知'}{archive.historicalFeeCoverage && <> · 历史记录费用 {archive.historicalFeeCoverage.rows} 笔，非零 {archive.historicalFeeCoverage.nonzeroRows} 笔</>}</p>
        {archive.policies.map(policy => <p key={policy.policyId}>
          {policy.basis.ref === 'managed_config' ? '旧管理配置' : '旧投资政策'} v{policy.version} · {policy.storedState} · <code>{policy.hash}</code>
        </p>)}
      </> }]}/>
  </section>
}

export function SbAccountWorkspace({ mode = 'assignment', initialAccount, initialInstance, onAccountScopeChange,onLegacyViewChange }: { mode?: 'facts'|'assignment'|'policy'|'run'; initialAccount?: string; initialInstance?: string; onAccountScopeChange?:(accountId:string|null)=>void;onLegacyViewChange?:(open:boolean)=>void }) {
  const location=useLocation(),navigate=useNavigate()
  const requestedAccount=initialAccount??new URLSearchParams(location.search).get('accountId')??undefined
  const requestedInstance=initialInstance??new URLSearchParams(location.search).get('instanceId')??undefined
  const [capabilities,setCapabilities]=useState<Awaited<ReturnType<typeof sbWorkflowService.capabilities>>|null>(null)
  const [observation,setObservation]=useState<ScopedSbObservation|null>(null)
  const [observationError,setObservationError]=useState('')
  const [unavailable,setUnavailable]=useState(false)
  const [authRequired,setAuthRequired]=useState(false),[authEpoch,setAuthEpoch]=useState(0)
  const [auditScopeEpoch,setAuditScopeEpoch]=useState(0)
  const [loginEmail,setLoginEmail]=useState(''),[loginPassword,setLoginPassword]=useState(''),[signingIn,setSigningIn]=useState(false)
  const loginAbort=useRef<AbortController|null>(null)
  const [legacyView,setLegacyView]=useState(false)
  const [valuationText,setValuationText]=useState('')
  const [preparedFacts,setPreparedFacts]=useState<SbPreparedFacts|null>(null)
  const [imageResult,setImageResult]=useState<(Pick<SbCapturePrepared,'principalId'|'accountId'|'preparationKey'|'executionDrafts'>&{
    preparationScope:string;preparedSnapshotVersion:number;preparedRevision:number})|null>(null),[captureRow,setCaptureRow]=useState(0)
  const [account,setAccount]=useState(''), [instance,setInstance]=useState('')
  const [data,setData]=useState<SbResult|null>(null), [rows,setRows]=useState<SbCandidate[]>([])
  const [roleRows,setRoleRows]=useState<SbRoleRow[]>([]),[roleReason,setRoleReason]=useState('')
  const [editing,setEditing]=useState(false), [busy,setBusy]=useState(false), [error,setError]=useState('')
  const [draft,setDraft]=useState<SbDraft|null>(null), [retry,setRetry]=useState<SbMutation|null>(null)
  const [run,setRun]=useState<PlatformRun|null>(null), [history,setHistory]=useState<PlatformRun[]>([])
  const [nextCursor,setNextCursor]=useState<string|null>(null), [newId,setNewId]=useState('')
  const [amended,setAmended]=useState<PlatformAdviceLeg[]|null>(null)
  const [runStale,setRunStale]=useState(false)
  // The unified manual plan: named sources, one draft, one decision, one read back.
  const [planRuns,setPlanRuns]=useState<string[]>([]),[planLegacy,setPlanLegacy]=useState<string[]>([]),[planReason,setPlanReason]=useState('')
  const [planDraft,setPlanDraft]=useState<{draftId:string;coordination:SbCoordinationResult}|null>(null)
  const [planLegs,setPlanLegs]=useState<SbCoordinatedLeg[]|null>(null)
  const [backfill,setBackfill]=useState<{principalId:string;accountId:string;reservationId:string;legId:string;instrumentId:string;direction:'buy'|'sell';instanceId:string}|null>(null)
  const generation=useRef(0), detailRequest=useRef(0), abort=useRef<AbortController|null>(null)
  const scope=JSON.stringify([capabilities?.principalId??'',account,instance])
  const currentScope=useRef(scope); currentScope.current=scope
  const scopeEpoch=useRef({scope,version:0})
  if(scopeEpoch.current.scope!==scope)scopeEpoch.current={scope,version:scopeEpoch.current.version+1}
  const renderEpoch=scopeEpoch.current.version
  const ownedConfirmations=useRef(new Set<ReturnType<typeof Modal.confirm>>())
  const closeConfirmations=()=>{for(const modal of ownedConfirmations.current)modal.destroy();ownedConfirmations.current.clear()}
  const assertCurrentRender=()=>{if(currentScope.current!==scope||scopeEpoch.current.version!==renderEpoch)
    throw new PlatformWorkflowError('WORKSPACE_EXPIRED','工作区已变化，请重新读取并发起操作')}
  const confirmInWorkspace=(options:Parameters<typeof Modal.confirm>[0])=>{
    assertCurrentRender()
    const modal=Modal.confirm({...options,onOk:()=>{assertCurrentRender();return options.onOk?.()},
      afterClose:()=>{ownedConfirmations.current.delete(modal);options.afterClose?.()}})
    ownedConfirmations.current.add(modal)
  }
  const invalidateScope=()=>{++scopeEpoch.current.version;++generation.current;++detailRequest.current;abort.current?.abort();closeConfirmations()}
  useEffect(()=>{
    const c=new AbortController()
    sbWorkflowService.capabilities(c.signal).then(value=>{
      setCapabilities(value)
      if(requestedAccount){if(value.allowedAccounts.includes(requestedAccount)){selectionPreferences.set(value.principalId,{account:requestedAccount,instance:requestedInstance??''});onAccountScopeChange?.(requestedAccount);setAccount(requestedAccount);setInstance(requestedInstance??'')}
        else {invalidateScope();clearStrictWorkspace();setObservation(null);setAccount('');setInstance('');onAccountScopeChange?.(null);setError('指定账户不在本次授权范围内')}}
      else{const preference=selectionPreferences.get(value.principalId);if(preference&&value.allowedAccounts.includes(preference.account)){onAccountScopeChange?.(preference.account);setAccount(preference.account);setInstance(preference.instance)}}
    }).catch(e=>{if(!c.signal.aborted){handleScopeFailure(e);setUnavailable(true)}})
    return()=>c.abort()
  },[requestedAccount,requestedInstance,authEpoch])
  useEffect(()=>()=>loginAbort.current?.abort(),[])
  const receive=(result:SbResult)=>{
    setData(result)
    setRoleRows(structuredClone(result.context.roleAllocationSet?.input.rows??[]));setRoleReason('')
    // A source that the new account does not publish is dropped; a source that is still
    // published stays selected. The page never keeps a source of another scope.
    const inputs=result.coordinationInputs??{runs:[],legacyPlans:[]}
    setPlanRuns(old=>old.filter(id=>inputs.runs.some(run=>run.runId===id)))
    setPlanLegacy(old=>old.filter(ref=>inputs.legacyPlans.some(source=>source.ref===ref)))
    setRows((result.context.snapshot?.holdings??[]).filter(h=>h.quantity!=='0').map(h=>{
      const saved=result.context.candidates?.[h.holdingId]
      return {holdingId:h.holdingId,expectedHoldingVersion:h.version,researchCandidates:saved?.researchCandidates??[],
        candidateState:saved?.candidateState??'pending_validation',reason:saved?.reason??'',
        sourceLabel:saved?.sourceLabel??h.symbol,securityIdentityStatus:saved?.securityIdentityStatus??'unverified'}
    }))
  }
  const clearStrictWorkspace=()=>{
    closeConfirmations()
    setData(null);setRows([]);setRoleRows([]);setRoleReason('');setEditing(false)
    setDraft(null);setRetry(null);setRun(null);setRunStale(false);setHistory([]);setNextCursor(null)
    setAmended(null);setBackfill(null);setPreparedFacts(null);setImageResult(null);setCaptureRow(0)
    setValuationText('');setNewId('');setPlanRuns([]);setPlanLegacy([]);setPlanReason('');setPlanDraft(null);setPlanLegs(null)
  }
  const verifyScope=(value:{principalId:string;accountId:string;instanceId?:string|null},expectedInstance?:string|null)=>{
    if(value.principalId!==capabilities?.principalId||value.accountId!==account
      ||(expectedInstance!==undefined&&value.instanceId!==expectedInstance))
      throw new PlatformWorkflowError('ACCOUNT_MISMATCH','响应不属于本次账户或策略仓',false,403)
  }
  const handleScopeFailure=(failure:unknown)=>{
    if(!(failure instanceof PlatformWorkflowError)||![401,403,503].includes(failure.status??0))return false
    if(failure.status===503){
      // Invalidate strict work without aborting an independent, still-authorized
      // observation request in this same load batch.
      ++scopeEpoch.current.version;++detailRequest.current;setBusy(false)
      clearStrategyWorkspaceDrafts()
      for(const [key,value]of accountViews)if(!capabilities||value.principalId===capabilities.principalId)accountViews.delete(key)
      clearStrictWorkspace()
      setObservation(current=>current&&current.principalId===capabilities?.principalId&&current.accountId===account
        &&(!current.observation||current.visibilityDeadline>Date.now())?current:null)
      setError(messageOf(failure));return true
    }
    invalidateScope();setAuditScopeEpoch(value=>value+1);setBusy(false)
    clearStrategyWorkspaceDrafts()
    for(const [key,value] of accountViews)if(!capabilities||value.principalId===capabilities.principalId)accountViews.delete(key)
    if(capabilities)selectionPreferences.delete(capabilities.principalId);else selectionPreferences.clear()
    clearStrictWorkspace();setObservation(null);setObservationError('')
    if(failure.status===401)setAuthRequired(true)
    setLegacyView(false);onLegacyViewChange?.(false)
    setError(messageOf(failure))
    return true
  }
  const load=async(force=false)=>{
    if(!account)return
    const token=++generation.current,epoch=scopeEpoch.current.version
    abort.current?.abort(); const c=new AbortController();abort.current=c
    setBusy(true);setError('')
    const principalId=capabilities?.principalId
    setObservation(current=>current&&current.principalId===principalId&&current.accountId===account
      &&(!current.observation||current.visibilityDeadline>Date.now())?current:null)
    setObservationError('')
    let denied=false
    const denyRead=(e:PlatformWorkflowError)=>{
      denied=true
      handleScopeFailure(e)
    }
    const observationStartedAt=Date.now()
    if(capabilities?.observationsEnabled)void sbWorkflowService.observations(account,c.signal).then(result=>{
      if(denied||token!==generation.current||c.signal.aborted)return
      if(result.accountId!==account||result.principalId!==principalId)throw new PlatformWorkflowError('ACCOUNT_MISMATCH','账户响应范围不匹配',false,403)
      setObservation(stampSbObservation(result,observationStartedAt))
    }).catch(e=>{
      if(token!==generation.current||c.signal.aborted)return
      if(e instanceof PlatformWorkflowError&&(e.status===401||e.status===403))denyRead(e)
      else handleScopeFailure(e)
      setObservationError(messageOf(e))
    })
    try{
      const key=JSON.stringify([capabilities?.principalId,account,instance]),cached=accountViews.get(key)
      const useCache=!force&&cached&&Date.now()-cached.at<30000
      const result=useCache?cached.result:await sbWorkflowService.context(account,instance||undefined,c.signal)
      if(denied||token!==generation.current||epoch!==scopeEpoch.current.version||c.signal.aborted)return
      if(result.accountId!==account||result.principalId!==principalId||result.instanceId!==(instance||null))
        throw new PlatformWorkflowError('ACCOUNT_MISMATCH','账户响应范围不匹配',false,403)
      receive(result)
      accountViews.set(key,{principalId:result.principalId,accountId:account,at:useCache?cached.at:Date.now(),result})
      if(instance){const h=await sbWorkflowService.history(account,instance,null,c.signal);if(token===generation.current&&epoch===scopeEpoch.current.version){verifyScope(h,instance);setHistory(h.runs??[]);setNextCursor(h.nextCursor??null)}}
    }catch(e){
      if(token===generation.current&&!c.signal.aborted){
        if(e instanceof PlatformWorkflowError && (e.status===401 || e.status===403)){
          denyRead(e)
        }else handleScopeFailure(e)
        setError(e instanceof PlatformWorkflowError&&e.code==='PLATFORM_STORAGE_NOT_READY'?'账户工作区存储尚未接入':messageOf(e))
      }
    }
    finally{if(token===generation.current)setBusy(false)}
  }
  useEffect(()=>{
    setDraft(null);setRetry(null);setEditing(false);setRun(null);setRunStale(false);setHistory([]);setNextCursor(null);setData(null);setError('');setAmended(null);setValuationText('');setPreparedFacts(null)
    // A draft, an amendment or a backfill of another scope is dropped with the scope.
    setPlanDraft(null);setPlanLegs(null)
    setBackfill(current=>current&&current.instanceId===instance&&current.accountId===account
      &&current.principalId===capabilities?.principalId?current:null)
    void load()
    return()=>{clearStrategyWorkspaceExecutionDrafts(scope);invalidateScope()}
  },[account,instance,capabilities?.principalId,capabilities?.observationsEnabled])
  useEffect(()=>{
    setImageResult(current=>current&&current.preparationScope===scope&&current.preparedSnapshotVersion===data?.context.snapshotVersion
      &&current.preparedRevision===data?.context.revision?current:null)
    setCaptureRow(0)
  },[scope,data?.context.snapshotVersion,data?.context.revision])
  useEffect(()=>expireSbObservation(observation,()=>setObservation(current=>current===observation?null:current)),[observation])
  useEffect(()=>expireSbMaterialIntake(observation,()=>setObservation(current=>current&&current===observation?{...current,factsIntakeDraft:null}:current)),[observation])
  const execute=async(request:SbMutation)=>{
    assertCurrentRender()
    ++detailRequest.current
    const expected=currentScope.current
    const epoch=scopeEpoch.current.version
    const isCurrent=()=>currentScope.current===expected&&scopeEpoch.current.version===epoch
    setBusy(true);setError('');setRetry(request)
    try{
      const result=await sbWorkflowService.mutate(request)
      if(!isCurrent())return
      verifyScope(result,request.instanceId??null)
      setRetry(null)
      if(request.action==='previewCoordinatedPlan'){
        // The coordinated plan owns its own draft; the generic change dialog would
        // offer a confirmation without the leg list.
        setPlanDraft({draftId:result.draft!.id,coordination:result.coordination!})
        setPlanLegs(null)
        return result
      }
      if(['previewTransitionPolicy','previewTransitionPlan','previewTransitionReconciliation'].includes(request.action))return result
      if(result.draft)setDraft(result.draft)
      else{
        for(const [key,value] of accountViews)if(value.principalId===result.principalId)accountViews.delete(key)
        setDraft(null);setEditing(false)
        if(request.action==='confirmFacts')setPreparedFacts(null)
        if(request.action==='confirmCoordinatedPlan'){setPlanDraft(null);setPlanLegs(null)}
        if(result.run){setRun(result.run);setRunStale(result.stale===true)}
        if(request.action==='activatePolicy'&&request.instanceId){selectionPreferences.set(result.principalId,{account,instance:request.instanceId});setInstance(request.instanceId);setNewId('');return}
        await load(true)
      }
      return result
    }catch(e){if(isCurrent()){handleScopeFailure(e);setError(messageOf(e));if(!(e instanceof PlatformWorkflowError)||!e.retryable)setRetry(null);throw e}}
    finally{if(isCurrent())setBusy(false)}
  }
  const submit=async(action:string,payload:unknown,confirmed=false)=>{
    assertCurrentRender()
    if(!data||data.accountId!==account||data.instanceId!==(instance||null)||data.principalId!==capabilities?.principalId)throw Error('请先选择并读取当前账户/策略仓')
    const id=instanceActions.has(action)?instance||newId.trim():undefined
    const independentFact=['previewExecution','confirmExecution'].includes(action)&&!instance
    if(instanceActions.has(action)&&!id&&!independentFact)throw Error('请先选择策略仓或填写新策略仓标识')
    const preparedContext={...data.context,instances:Object.fromEntries((data.transition?.instances??[]).map(i=>[i.instanceId,i]))}
    const epoch=scopeEpoch.current.version
    try{
      const request=await prepareSbMutation(account,action,payload,preparedContext,independentFact?undefined:id,confirmed)
      if(epoch!==scopeEpoch.current.version)return
      return await execute(request)
    }catch(e){if(epoch===scopeEpoch.current.version)throw e}
  }
  const previewRoles=async()=>{
    if(!data?.context.snapshot)return
    if(!roleReason.trim())throw Error('请填写本次归属调整原因')
    const epoch=scopeEpoch.current.version
    const ordered=[...roleRows].sort((a,b)=>a.roleId<b.roleId?-1:a.roleId>b.roleId?1:0)
    const saved=data.context.roleAllocationSet?.input
    const oldRows=[...(saved?.rows??[])].sort((a,b)=>a.roleId<b.roleId?-1:a.roleId>b.roleId?1:0)
    const unchanged=saved?.sourceSnapshotId===data.context.snapshot.snapshotId&&await platformSha256(ordered)===await platformSha256(oldRows)
    const sourceSha256=unchanged?saved!.sourceSha256:await platformSha256({snapshotId:data.context.snapshot.snapshotId,rows:ordered})
    if(epoch!==scopeEpoch.current.version)return
    await submit('previewRoles',{schemaVersion:'fams.role-allocation.v1',accountId:account,
      sourceSnapshotId:data.context.snapshot.snapshotId,expectedRoleVersion:data.context.roleVersion??0,
      reason:roleReason.trim(),sourceRef:unchanged?saved!.sourceRef:`local-role-config:${account}`,sourceSha256,rows:ordered})
  }
  const previewValuationText=async(text:string)=>{
    const payload=parsePlatformJson(text)
    const series=payload!==null&&typeof payload==='object'&&'schemaVersion' in payload
      &&payload.schemaVersion==='fams.account-performance-series.v1'
    await submit(series?'previewPerformanceSeries':'previewValuation',payload)
  }
  const prepareIntake=async(source:Omit<SbIntake,'accountId'>)=>{
    assertCurrentRender()
    const epoch=scopeEpoch.current.version
    setBusy(true);setError('');setPreparedFacts(null);setImageResult(null);setDraft(null)
    try{
      const result=await sbWorkflowService.prepareIntake({...source,accountId:account},abort.current?.signal)
      if(epoch!==scopeEpoch.current.version)return
      verifyScope(result)
      setPreparedFacts(result);setDraft(null)
    }catch(e){if(epoch===scopeEpoch.current.version){handleScopeFailure(e);throw e}}
    finally{if(epoch===scopeEpoch.current.version)setBusy(false)}
  }
  const prepareCapture=async(source:Omit<SbCaptureInput,'accountId'>,signal:AbortSignal)=>{
    assertCurrentRender()
    const epoch=scopeEpoch.current.version,revision=data?.context.revision
    setBusy(true);setError('');setPreparedFacts(null);setImageResult(null);setDraft(null)
    try{
      const result=await sbWorkflowService.prepareCapture({...source,accountId:account},signal)
      if(epoch!==scopeEpoch.current.version||signal.aborted)return
      verifyScope(result)
      if(result.baseRevision!==revision)throw Error('账户版本已变化，请刷新后重新核对来源')
      setImageResult({...result,preparationScope:scope,preparedSnapshotVersion:data?.context.snapshotVersion??-1,preparedRevision:revision??-1});setCaptureRow(0);setDraft(null)
      setPreparedFacts(result.snapshotDraft?{...result,snapshotDraft:result.snapshotDraft}:null)
    }catch(e){if(epoch===scopeEpoch.current.version&&!signal.aborted){handleScopeFailure(e);throw e}}
    finally{if(epoch===scopeEpoch.current.version)setBusy(false)}
  }
  const prepareReceipt=async(source:SbExtractionReceipt)=>{
    assertCurrentRender()
    const epoch=scopeEpoch.current.version
    setBusy(true);setError('');setPreparedFacts(null);setImageResult(null);setDraft(null)
    try{
      const {executionRows,...facts}=source
      if(facts.rows.length)await prepareIntake(facts)
      if(epoch!==scopeEpoch.current.version)return
      const executionDrafts=executionRows.map(row=>{
        const text=(key:string)=>typeof row.fields[key]==='string'||typeof row.fields[key]==='number'?String(row.fields[key]):undefined
        const matching=(data?.context.snapshot?.holdings??[]).filter(holding=>holding.symbol===text('symbol')&&(text('market')===undefined||holding.market===text('market')))
        const eventType=text('eventType'),direction=text('direction')
        return {rowIndex:row.rowIndex,requiresExplicitEffectConfirmation:true as const,initialValues:{
          reservationId:text('reservationId')??null,legId:text('legId')??null,brokerExecutionId:text('brokerExecutionId'),
          instrumentId:text('instrumentId')??(matching.length===1?matching[0].assetId:undefined),
          eventType:['submitted','fill','cancel','settled'].includes(eventType??'')?eventType as 'submitted'|'fill'|'cancel'|'settled':undefined,
          direction:['buy','sell'].includes(direction??'')?direction as 'buy'|'sell':undefined,
          quantity:text('quantity')??null,grossAmount:text('grossAmount')??null,feeAmount:text('feeAmount')??null,
          occurredAt:text('occurredAt'),relatedFillId:text('relatedFillId')??null,
          evidenceRef:`${source.sourceRef}#sha256=${source.sourceSha256};execution:${row.rowIndex}`,
        }}
      })
      const preparationKey=await platformSha256({accountId:account,revision:data?.context.revision,source,executionDrafts})
      if(epoch!==scopeEpoch.current.version)return
      setImageResult({principalId:capabilities!.principalId,accountId:account,preparationKey,executionDrafts,
        preparationScope:scope,preparedSnapshotVersion:data?.context.snapshotVersion??-1,preparedRevision:data?.context.revision??-1});setCaptureRow(0)
    }catch(failure){if(epoch===scopeEpoch.current.version){handleScopeFailure(failure);throw failure}}
    finally{if(epoch===scopeEpoch.current.version)setBusy(false)}
  }
  useEffect(()=>{
    if(!run||!['queued','running'].includes(run.status)||!instance)return
    const expected=scope,epoch=scopeEpoch.current.version,detail=detailRequest.current,c=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined
    const poll=async()=>{
      try{
        const result=await sbWorkflowService.run(account,instance,run.id,c.signal)
        if(c.signal.aborted||currentScope.current!==expected||epoch!==scopeEpoch.current.version||detail!==detailRequest.current)return
        verifyScope(result,instance)
        if(result.run){setRun(result.run);setRunStale(result.stale===true)}
        if(result.run&&['queued','running'].includes(result.run.status))timer=setTimeout(poll,2000)
        else await load(true)
      }catch(e){if(!c.signal.aborted&&epoch===scopeEpoch.current.version&&detail===detailRequest.current){handleScopeFailure(e);setError(messageOf(e))}}
    }
    timer=setTimeout(poll,1000)
    return()=>{c.abort();if(timer)clearTimeout(timer)}
  },[run?.id,instance,account])
  const enterLegacy=()=>{
    loginAbort.current?.abort();setSigningIn(false)
    invalidateScope();setLegacyView(true);setAccount('');setInstance('');setNewId('');setDraft(null);setRetry(null);setData(null);setBusy(false);setEditing(false)
    if(capabilities)selectionPreferences.delete(capabilities.principalId)
    onAccountScopeChange?.(null);onLegacyViewChange?.(true)
  }
  const legacyButton=onLegacyViewChange?<Button onClick={enterLegacy}>打开旧账户视图</Button>:null
  if(legacyView)return <section className="sb-disconnected" data-testid="sb-legacy-view"><Space wrap><span>旧账户视图</span><Button onClick={()=>{setLegacyView(false);onLegacyViewChange?.(false)}}>返回账户工作区</Button></Space></section>
  if(authRequired)return <section className="sb-workspace" data-testid="sb-session-login">
    <h2>连接账户工作区</h2>
    {error&&<Alert type="error" role="alert" message={error}/>}
    <Space wrap><Button type="primary" icon={<LoginOutlined/>} loading={signingIn} onClick={()=>{
      if(signingIn)return
      const c=new AbortController();loginAbort.current?.abort();loginAbort.current=c
      setSigningIn(true);setError('')
      void sbWorkflowService.connectLocal(c.signal).then(()=>{
        if(c.signal.aborted)return
        clearStrategyWorkspaceDrafts();accountViews.clear();selectionPreferences.clear()
        setCapabilities(null);setUnavailable(false);setAuthRequired(false);setAuthEpoch(value=>value+1)
      }).catch(failure=>{if(!c.signal.aborted)setError(messageOf(failure))}).finally(()=>{if(!c.signal.aborted)setSigningIn(false)})
    }}>连接本机已授权账户</Button>{legacyButton}</Space>
    <Collapse size="small" items={[{key:'existing-user-login',label:'使用已有账号登录',children:<form style={{maxWidth:420}} onSubmit={event=>{
      event.preventDefault()
      if(signingIn)return
      const email=loginEmail.trim(),password=loginPassword,c=new AbortController()
      loginAbort.current?.abort();loginAbort.current=c;setSigningIn(true);setError('');setLoginPassword('')
      void sbWorkflowService.signIn(email,password,c.signal).then(()=>{
        if(c.signal.aborted)return
        clearStrategyWorkspaceDrafts();accountViews.clear();selectionPreferences.clear()
        setCapabilities(null);setUnavailable(false);setAuthRequired(false);setAuthEpoch(value=>value+1)
      }).catch(failure=>{if(!c.signal.aborted)setError(messageOf(failure))})
        .finally(()=>{if(!c.signal.aborted)setSigningIn(false)})
    }}>
      <label>现有FAMS账号邮箱<Input type="email" autoComplete="username" name="email" required value={loginEmail} disabled={signingIn} onChange={event=>setLoginEmail(event.target.value)}/></label>
      <label>密码<Input.Password autoComplete="current-password" name="password" required value={loginPassword} disabled={signingIn} onChange={event=>setLoginPassword(event.target.value)}/></label>
      <Button type="primary" htmlType="submit" icon={<LoginOutlined/>} loading={signingIn}>登录</Button>
    </form>}]} />
  </section>
  if(unavailable)return <div className="sb-disconnected" data-testid="sb-unavailable"><Space wrap><span>该账户闭环尚未接通</span>{legacyButton}</Space></div>
  if(!capabilities)return <div className="sb-disconnected" role="status">正在确认账户工作区…</div>
  const instances=data?.transition?.instances??[]
  const selected=instances.find(i=>i.instanceId===instance)
  const policyContext=data?{...data.context,policy:selected?.policy??null,policyVersion:selected?.policyVersion??0}:null
  const readonly=!capabilities.writeEnabled
  const updateRow=(index:number,change:Partial<SbCandidate>)=>setRows(old=>old.map((r,i)=>i===index?{...r,...change}:r))
  const showRun=async(row:PlatformRun)=>{
    const epoch=scopeEpoch.current.version,token=generation.current,detail=++detailRequest.current
    setRunStale(true);setError('')
    try{const result=await sbWorkflowService.run(account,instance,row.id,abort.current?.signal)
      if(epoch===scopeEpoch.current.version&&token===generation.current&&detail===detailRequest.current){verifyScope(result,instance);if(result.run){setRun(result.run);setRunStale(result.stale===true)}}
    }catch(e){if(epoch===scopeEpoch.current.version&&token===generation.current&&detail===detailRequest.current){handleScopeFailure(e);setError(messageOf(e))}}
  }
  const moreHistory=async()=>{
    const epoch=scopeEpoch.current.version,token=generation.current,cursor=nextCursor
    if(!cursor)return
    try{const result=await sbWorkflowService.history(account,instance,cursor,abort.current?.signal)
      if(epoch!==scopeEpoch.current.version||token!==generation.current)return
      verifyScope(result,instance)
      setHistory(old=>[...old,...(result.runs??[]).filter(row=>!old.some(saved=>saved.id===row.id))]);setNextCursor(result.nextCursor??null)
    }catch(e){if(epoch===scopeEpoch.current.version&&token===generation.current){handleScopeFailure(e);setError(messageOf(e))}}
  }
  const moreAccountHistory=async(kind:'assignment'|'holding')=>{
    const epoch=scopeEpoch.current.version,token=generation.current
    const cursor=kind==='assignment'?data?.assignmentHistoryCursor:data?.closedHoldingsCursor
    if(!cursor)return
    try{
      const result=await sbWorkflowService.accountHistory(account,kind,cursor,kind==='assignment'?instance||undefined:undefined,abort.current?.signal)
      if(epoch!==scopeEpoch.current.version||token!==generation.current)return
      verifyScope(result,kind==='assignment'?instance||null:null)
      setData(current=>{
        if(!current)return current
        if(kind==='assignment'){
          const rows=result.rows.filter((row):row is SbAssignmentInterval=>'effectiveTo' in row)
          return {...current,assignmentHistory:[...(current.assignmentHistory??[]),...rows.filter(row=>!current.assignmentHistory?.some(old=>old.id===row.id))],assignmentHistoryCursor:result.nextCursor}
        }
        const rows=result.rows.filter((row):row is SbClosedHolding=>'holding' in row)
        return {...current,closedHoldings:[...(current.closedHoldings??[]),...rows.filter(row=>!current.closedHoldings?.some(old=>old.id===row.id))],closedHoldingsCursor:result.nextCursor}
      })
    }catch(e){if(epoch===scopeEpoch.current.version&&token===generation.current){handleScopeFailure(e);setError(messageOf(e))}}
  }
  // ------------------------------------------------------------------ unified manual plan
  const coordinationInputs=data?.coordinationInputs??{runs:[],legacyPlans:[]}
  const coreRuns=coordinationInputs.runs
  const legacySources=coordinationInputs.legacyPlans
  const selectedRuns=coreRuns.filter(run=>planRuns.includes(run.runId))
  const selectedLegacy=legacySources.filter(source=>planLegacy.includes(source.ref))
  const planCoordination=planDraft?.coordination??null
  const parentPlans:SbCoordinatedPlan[]=data?.coordinatedPlans??[]
  const coordinatedRunIds=new Set(parentPlans.filter(parent=>parent.decision!=='rejected')
    .flatMap(parent=>parent.request.runRefs.map(ref=>ref.runId)))
  // A run that a unified plan accepted owns child reservations of its own; the run id
  // is not a reservation id of that plan.
  const coordinatedChildOfRun=parentPlans.flatMap(parent=>parent.reservations)
    .find(item=>item.runId===run?.id&&item.legs.length)??null
  const previewPlan=async()=>{
    if(!data)throw Error('请先读取当前账户')
    if(!planReason.trim())throw Error('请填写本次统一计划的原因')
    await submit('previewCoordinatedPlan',coordinatedPlanPreviewPayload({roleVersion:data.context.roleVersion??0,
      reason:planReason.trim(),runs:selectedRuns,legacyPlans:selectedLegacy}))
  }
  const confirmPlan=async(decision:'accepted'|'rejected'|'modified')=>{
    if(!planDraft)throw Error('请先预览统一清单')
    const legs=decision==='modified'?planLegs:null
    if(decision==='modified'&&!legs?.length)throw Error('修改后的计划至少要保留一条腿')
    await submit('confirmCoordinatedPlan',coordinatedPlanConfirmPayload(planDraft.draftId,decision,legs,
      planReason.trim()||'统一计划人工决定'),true)
  }
  const openBackfill=(reservation:SbChildReservation,legId?:string)=>{
    const leg=legId?reservation.legs.find(row=>row.id===legId):reservation.legs.length===1?reservation.legs[0]:undefined
    if(!leg||!reservation.instanceId)return
    const row={principalId:capabilities!.principalId,accountId:account,reservationId:reservation.id,legId:leg.id,instrumentId:leg.instrumentId,direction:leg.direction,instanceId:reservation.instanceId}
    if(reservation.instanceId!==instance){
      selectionPreferences.set(capabilities!.principalId,{account,instance:reservation.instanceId})
      setInstance(reservation.instanceId)
    }
    setBackfill(row)
  }
  const viewReady=data?.accountId===account&&data?.instanceId===(instance||null)&&data?.principalId===capabilities.principalId
  const visibleObservation=observation?.accountId===account&&observation.principalId===capabilities.principalId
    &&(!observation.observation||observation.visibilityDeadline>Date.now())?observation:null
  return <section className="sb-workspace" data-testid="sb-account-workspace" data-mode={mode} data-account={account} data-context-account={viewReady?data?.accountId:''}>
    <header><h2>账户与策略仓</h2><Space wrap>
      <Select aria-label="账户" value={account||undefined} placeholder="选择已授权账户" allowClear onChange={value=>{
        invalidateScope()
        if(value)selectionPreferences.set(capabilities.principalId,{account:value,instance:''});else selectionPreferences.delete(capabilities.principalId)
        onAccountScopeChange?.(value||null);setAccount(value??'');setInstance('');setNewId('')
      }}
        disabled={busy} options={capabilities.allowedAccounts.map(id=>({value:id,label:id}))}/>
      <Select aria-label="策略仓" value={instance||undefined} placeholder="账户总览" allowClear disabled={busy||!account}
        onChange={value=>{invalidateScope();selectionPreferences.set(capabilities.principalId,{account,instance:value??''});setInstance(value??'');setNewId('')}} options={instances.filter(i=>!i.retired).map(i=>({value:i.instanceId,label:`${labels[i.strategyKey]} · ${i.basketId} · v${i.policyVersion}`}))}/>
      <Tooltip title="重新读取此账户"><Button icon={<ReloadOutlined/>} aria-label="刷新账户" disabled={!account} loading={busy} onClick={()=>void load(true)}/></Tooltip>
      {legacyButton}
      <Tooltip title="退出账户工作区"><Button icon={<LogoutOutlined/>} aria-label="退出账户工作区" disabled={busy} onClick={()=>{
        void sbWorkflowService.signOut().then(()=>handleScopeFailure(new PlatformWorkflowError('SESSION_SIGNED_OUT','已退出账户工作区',false,401)))
          .catch(failure=>{handleScopeFailure(new PlatformWorkflowError('SESSION_EXIT_UNCONFIRMED','退出请求未获确认，已清除本页私有资料',false,401));setError(messageOf(failure))})
      }}/></Tooltip>
    </Space></header>
    {capabilities.inputKind==='synthetic_control'&&<Tag color="orange">合成工程控制，不是你的真实账户</Tag>}
    {visibleObservation&&<SbArchiveObservation result={visibleObservation}/>}
    {account&&visibleObservation?.observation&&mode!=='facts'&&<Button data-testid="sb-complete-facts" icon={<FileSearchOutlined/>}
      onClick={()=>navigate(`/assets?accountId=${encodeURIComponent(account)}`)}>核对或补充账户资料</Button>}
    {account&&mode==='facts'&&!capabilities.storageReady&&<Alert type="info" message="账户存储尚未接入，当前材料保持只读；待接入后可预览并确认资料。"/>}
    {observationError&&<Alert type="warning" showIcon message="账户存档读取失败" description={observationError}/>}
    {error&&<Alert type="error" showIcon message={error} action={retry?<Button size="small" disabled={busy} onClick={()=>void execute(retry).catch(()=>undefined)}>重试同一请求</Button>:undefined}/>}
    {instance&&!busy&&error&&<Button onClick={()=>{invalidateScope();setInstance('');selectionPreferences.set(capabilities.principalId,{account,instance:''});
      navigate(`${location.pathname}?accountId=${encodeURIComponent(account)}`,{replace:true})}}>返回此账户总览</Button>}
    {account&&(!data||!viewReady)&&busy&&<div className="sb-empty" role="status">正在读取 {account} 的账户资料…</div>}
    {account&&<SbOperationAuditPanel key={JSON.stringify([capabilities.principalId,account,auditScopeEpoch])} principalId={capabilities.principalId}
      accountId={account} onScopeFailure={handleScopeFailure}/>}
    {!account?<div className="sb-empty">请选择要核对的账户</div>:data&&viewReady&&<>
      <SbTransitionPanel key={JSON.stringify([capabilities.principalId,account,instance,renderEpoch,data.context.revision])}
        principalId={capabilities.principalId} accountId={account} contextRevision={data.context.revision}
        snapshotId={data.context.snapshot?.snapshotId??null}
        snapshotVersion={data.context.snapshotVersion} sliceVersion={data.context.sliceVersion} roleVersion={data.context.roleVersion??0}
        readonly={readonly} busy={busy} run={run} runs={coordinationInputs.runs} roleRows={data.context.roleAllocationSet?.input.rows??[]}
        preparedFacts={preparedFacts}
        onMutate={submit} onScopeFailure={handleScopeFailure}/>
      {data.platformState&&<Descriptions size="small" column={{xs:1,md:3}} data-testid="sb-platform-state" items={[
        {key:'account-state',label:'账户资料',children:({not_recorded:'尚未确认事实',coverage_unverified:'已存资料，完整性待核',recorded:'已确认事实'})[data.platformState.accountState]},
        {key:'configuration-state',label:'政策配置',children:readonly?'只读查看':'可独立配置，不代表建议已启用'},
        {key:'evaluated',label:'本次检查时点',children:data.platformState.evaluatedAt},
      ]}/>}
      {data.strategyStates&&<Collapse size="small" items={[{key:'strategy-states',label:'五策略 · 配置与建议启用状态',children:
        <Table size="small" rowKey="strategyKey" pagination={false} scroll={{x:650}} data-testid="sb-strategy-states" dataSource={data.strategyStates} columns={[
          {title:'策略',render:(_,row)=>labels[row.strategyKey]??row.strategyKey},
          {title:'平台接入',render:(_,row)=>row.implementation==='supported'?'支持政策配置与资格检查':'研究结果待接入，不可运行'},
          {title:'配置版本',render:(_,row)=>row.instances.map(item=>`${item.basketId} · v${item.policyVersion}${item.policyState==='retired'?'（已退役）':''}`).join('；')||'尚未配置'},
          {title:'资格依据 / 当前账户适用',render:(_,row)=>row.instances.map(item=><div key={item.instanceId}>
            <span>{item.qualification==='fixed_evidence_loaded'?'固定依据已载入':item.qualification==='not_evaluated'?'资格未评估':'资格未核实'}</span>
            <Tooltip title={item.accountApplicability?.blockers.join('、')||'当前没有已核实的账户适用结论'}>
              <Tag>{({not_evaluated:'账户适用未评估',unverified:'账户适用未核实',not_ready:'账户条件未满足',applicable:'本次账户适用已核'})[item.accountApplicability?.status??'unverified']}</Tag>
            </Tooltip>
          </div>)},
          {title:'当前建议',render:(_,row)=>!row.instances.length?'尚未配置，建议未启用':row.instances.map(item=><div key={item.instanceId}>
            <Tag color={item.adviceEnabled?'green':'default'}>{item.adviceEnabled?'本次检查可用':item.policyState==='retired'?'仅历史可读':item.qualification==='not_evaluated'?'切换策略仓后检查':'未启用'}</Tag>
            <Button type="link" onClick={()=>{invalidateScope();selectionPreferences.set(capabilities.principalId,{account,instance:item.instanceId});setInstance(item.instanceId)}}>查看此策略仓</Button>
            {item.blockers.length>0&&<Tooltip title={item.blockers.join('、')}><span>待补 {item.blockers.length} 项</span></Tooltip>}
          </div>)},
        ]}/>}]} />}
      <Descriptions size="small" column={{xs:1,md:3}} data-testid="sb-confirmed-account-summary" items={[
        {key:'time',label:'资产时点',children:data.context.snapshot?.asOf??'尚未录入'},
        {key:'cash',label:'共享可用现金',children:data.sharedCash?.usableAmount??'未知'},
        {key:'reserve',label:'内部预留',children:data.sharedCash?.reservedAmount??'未知'},
        {key:'pending-release',label:'冻结待对账',children:data.pendingFrozenReleases?.length
          ?<Tooltip title="以新的已确认现金快照核对解冻；成交或撤单不会自动增加可用现金">{data.pendingFrozenReleases.map(row=>`${row.amount}（${row.brokerOrderId}）`).join('；')}</Tooltip>:'无'},
      ]}/>
      {data.accountRisk&&<Collapse size="small" items={[{key:'account-risk',label:`全账户资产：${data.accountRisk.totalAssetsCny??`已知小计 ${data.accountRisk.knownAssetsCny}`} CNY${data.accountRisk.status==='complete'?'':'（资料不足）'}`,children:<div data-testid="sb-account-risk">
        <Descriptions size="small" column={{xs:1,md:3}} items={[
          {key:'holdings',label:'全部持仓市值（含过渡 / 未分配）',children:data.accountRisk.knownHoldingsCny},
          {key:'cash',label:'现金已知小计 CNY',children:data.accountRisk.knownCashCny},
          {key:'weight',label:'持仓占总资产',children:data.accountRisk.holdingsWeightPercent===null?'资料不足':`${data.accountRisk.holdingsWeightPercent}%`},
          {key:'time',label:'估值 / 现金时点',children:`${data.accountRisk.valuationAsOf??'未知'} / ${data.accountRisk.cashAsOf??'未知'}`},
          ...data.accountRisk.cash.map(row=>({key:row.kind,label:({availableAmount:'可用',frozenAmount:'冻结',inTransitAmount:'在途'} as Record<string,string>)[row.kind],children:`${row.amount??'未知'} ${row.currency??''} / ${row.cnyValue??'未知'} CNY`})),
        ]}/>{data.accountRisk.blockers.map(code=><Tag key={code} color="orange">{code}</Tag>)}
      </div>}]} />}
      {!!data.reservationMaintenance?.expiredUnsubmittedCount&&<Space wrap>
        <Tag color="gold">{data.reservationMaintenance.expiredUnsubmittedCount}项内部预留已到期</Tag>
        <Button disabled={readonly||busy} loading={busy} onClick={()=>void submit('expireReservations',{}).catch(e=>setError(messageOf(e)))}>释放已过期未提交预留</Button>
      </Space>}
      {mode==='assignment'&&<>
        {data.context.snapshot?.accountGroup==='tonghuashun'&&<Collapse size="small" defaultActiveKey={['role-allocation']} items={[{
          key:'role-allocation',label:`核心 / 波动与预算归属 · v${data.context.roleVersion??0}`,children:<div data-testid="sb-role-allocation">
            <SbRoleAllocationPanel holdings={data.context.snapshot.holdings} managedSlices={data.context.managedSlices??[]}
              rows={roleRows} busy={busy} readOnly={readonly} onChange={setRoleRows}
              onPreview={()=>void previewRoles().catch(e=>setError(messageOf(e)))}
              onCancel={()=>{setRoleRows(structuredClone(data.context.roleAllocationSet?.input.rows??[]));setRoleReason('');setDraft(null)}}/>
            <label>调整原因<Input aria-label="核心波动归属调整原因" value={roleReason} disabled={busy||readonly}
              onChange={event=>setRoleReason(event.target.value)} maxLength={4096}/></label>
            {data.roles?.unconfirmedBudgetAttribution&&<Tag color="gold">有未确认预算份额</Tag>}
          </div>}]} />}
        <div className="sb-toolbar"><h3>存量持仓归属</h3><Space>{editing?<>
          <Button icon={<CloseOutlined/>} disabled={busy} onClick={()=>{setEditing(false);receive(data)}}>取消</Button>
          <Button type="primary" icon={<CheckOutlined/>} loading={busy} onClick={()=>void submit('previewCandidates',{expectedCandidateVersion:data.context.candidateVersion??0,rows}).catch(e=>setError(messageOf(e)))}>预览归属变更</Button>
        </>:<Button icon={<EditOutlined/>} aria-label="编辑已确认持仓归属" disabled={readonly||busy||!rows.length} onClick={()=>setEditing(true)}>编辑已确认持仓归属</Button>}</Space></div>
        <Table rowKey="holdingId" size="small" pagination={false} scroll={{x:850}} dataSource={rows} columns={[
          {title:'持仓 / 数量',width:140,render:(_,r)=>{const h=data.context.snapshot?.holdings.find(h=>h.holdingId===r.holdingId);return <span>{h?.symbol}<br/>{h?.quantity}{data.observationOnlyHoldings?.some(item=>item.holdingId===r.holdingId)&&<Tag color="gold">证券身份待核，仅观察</Tag>}</span>}},
          {title:'研究候选',width:250,render:(_,r,index)=>editing?<Select mode="multiple" aria-label={`候选-${r.holdingId}`} value={r.researchCandidates} style={{width:'100%'}} onChange={v=>updateRow(index,{researchCandidates:v})} options={Object.entries(labels).map(([value,label])=>({value,label}))}/>:<>{r.researchCandidates.map(k=><Tag key={k}>{labels[k]}</Tag>)}{data.transition?.holdings.find(h=>h.holdingId===r.holdingId)?.legacyResearchLabels?.map((item,index)=><Tag key={`legacy-${index}`}>旧研究标签：{labels[item.strategyKey]??item.strategyKey}</Tag>)}</>},
          {title:'候选状态',width:130,render:(_,r,index)=>editing?<Select aria-label={`状态-${r.holdingId}`} value={r.candidateState} onChange={v=>updateRow(index,{candidateState:v})} options={states}/>:states.find(s=>s.value===r.candidateState)?.label},
          {title:'过渡原因',width:200,render:(_,r,index)=>editing?<Input aria-label={`原因-${r.holdingId}`} value={r.reason} onChange={e=>updateRow(index,{reason:e.target.value})}/>:r.reason||'待补充'},
          {title:'未分配 / 原累计浮盈亏',render:(_,r)=>{const h=data.transition?.holdings.find(h=>h.holdingId===r.holdingId);return <span>{h?.unallocatedQuantity??'未知'} / {h?.cumulativeUnrealizedPnl??'未知'}</span>}},
          {title:'接管后贡献',render:(_,r)=>{const h=data.transition?.holdings.find(h=>h.holdingId===r.holdingId);return <Tooltip title="按正式归属区间扣除净划入；生效估值或资金流不完整时不计算"><span>{h?.postHandoffPnl??'资料不足'}</span></Tooltip>}},
        ]}/>
        <Collapse size="small" items={[{key:'budget',label:'策略上限与存量占用',children:<Table size="small" rowKey="strategyKey" pagination={false} scroll={{x:900}} dataSource={data.transition?.budgets??[]} columns={[
          {title:'策略',dataIndex:'strategyKey',render:k=>labels[k]},{title:'人民币目标上限',dataIndex:'ceilingCny'},
          {title:'本账户已知占用',dataIndex:'knownOccupiedCny'},{title:'已知超额',dataIndex:'excessCny'},
          {title:'全部账户已知占用',dataIndex:'globalKnownOccupiedCny',render:v=>v??'待汇总'},
          {title:'其中待买预留',dataIndex:'globalPendingBuyCny',render:v=>v??'待汇总'},
          {title:'全局新增空间',render:(_,row)=><span title={row.globalBlockers?.join('、')}>{row.globalHeadroomCny??'待补估值/对账'}</span>},
        ]}/>}]} />
        <Collapse size="small" items={[{key:'managed',label:'正式策略份额（候选标签不会自动接管）',children:
          <Form key={`${account}:${data.context.sliceVersion}`} layout="vertical" disabled={busy||readonly}
            initialValues={{allocations:(data.context.managedSlices??[]).map(row=>({sliceId:row.sliceId,holdingId:row.holdingId,instanceId:row.instanceId,
              allocatedQuantity:row.allocatedQuantity,managedEffectiveFrom:row.managedEffectiveFrom,sourceRef:row.sourceRef})),reason:''}}
            onFinish={values=>void(async()=>{
              if(!data.context.snapshot)throw Error('请先确认账户事实')
              const allocations=values.allocations.map((row:{sliceId:string;holdingId:string;instanceId:string;allocatedQuantity:string;managedEffectiveFrom:string;sourceRef:string})=>{
                const h=data.context.snapshot!.holdings.find(h=>h.holdingId===row.holdingId),i=instances.find(i=>i.instanceId===row.instanceId)
                if(!h||!i)throw Error('持仓或策略仓不属于当前账户')
                return {sliceId:row.sliceId,holdingId:row.holdingId,instanceId:row.instanceId,managedEffectiveFrom:row.managedEffectiveFrom,sourceRef:row.sourceRef,
                  accountId:account,basketId:i.basketId,strategyKey:i.strategyKey,expectedHoldingVersion:h.version,
                  allocatedQuantity:platformDecimal(row.allocatedQuantity,false)}
              })
              await submit('previewAssignment',{sourceSnapshotId:data.context.snapshot.snapshotId,reason:values.reason,allocations,
                ...(values.effectiveAt?{effectiveAt:values.effectiveAt}:{})})
            })().catch(e=>setError(messageOf(e)))}>
            <Form.List name="allocations">{(fields,{add,remove})=><>
              {fields.map(field=><div key={field.key} className="sb-slice-fields">
                <Form.Item name={[field.name,'sliceId']} hidden><Input/></Form.Item>
                <Form.Item name={[field.name,'holdingId']} label="持仓" rules={[{required:true}]}><Select options={(data.context.snapshot?.holdings??[]).map(h=>({value:h.holdingId,label:`${h.symbol} · ${h.quantity}`}))}/></Form.Item>
                <Form.Item name={[field.name,'instanceId']} label="接管策略仓" rules={[{required:true}]}><Select options={instances.map(i=>({value:i.instanceId,label:`${labels[i.strategyKey]} · ${i.basketId}`}))}/></Form.Item>
                <Form.Item name={[field.name,'allocatedQuantity']} label="正式份额" rules={[{required:true}]}><Input aria-label={`正式份额-${field.name}`} inputMode="decimal"/></Form.Item>
                <Form.Item name={[field.name,'managedEffectiveFrom']} label="生效时点（含时区）" rules={[{required:true}]}><Input/></Form.Item>
                <Form.Item name={[field.name,'sourceRef']} label="份额依据" rules={[{required:true}]}><Input/></Form.Item>
                <Tooltip title="移除此份额分配"><Button icon={<DeleteOutlined/>} aria-label={`移除第${field.name+1}份额`} onClick={()=>remove(field.name)}/></Tooltip>
              </div>)}
              <Button icon={<PlusOutlined/>} onClick={()=>add({sliceId:crypto.randomUUID()})}>添加份额分配</Button>
            </>}</Form.List>
            <Form.Item name="reason" label="本次正式接管或更正原因" rules={[{required:true}]}><Input aria-label="正式归属更正原因"/></Form.Item>
            <Form.Item name="effectiveAt" label="本次更正时点（留空使用当前时点）"><Input placeholder="含时区的时间"/></Form.Item>
            <Button htmlType="submit" disabled={!data.context.snapshot||readonly} loading={busy}>预览正式份额</Button>
          </Form> }]} />
        <Collapse size="small" items={[{key:'assignment-history',label:`归属变更历史（${data.assignmentHistory?.length??0}条已载入）`,children:<div data-testid="sb-assignment-history">
          <Table size="small" rowKey="id" pagination={false} scroll={{x:780}} dataSource={data.assignmentHistory??[]} columns={[
            {title:'持仓 / 策略仓',render:(_,row)=><span>{row.holdingId}<br/>{labels[row.strategyKey]} · {row.instanceId}</span>},
            {title:'份额',dataIndex:'allocatedQuantity'},{title:'开始',dataIndex:'intervalFrom'},{title:'结束',dataIndex:'effectiveTo'},
            {title:'原版本',dataIndex:'assignmentVersion'},{title:'变更依据',dataIndex:'closureReason'},
          ]}/>{data.assignmentHistoryCursor&&<Button onClick={()=>void moreAccountHistory('assignment')}>更多归属历史</Button>}
        </div>},{key:'closed-holdings',label:`已关闭持仓记录（${data.closedHoldings?.length??0}条已载入）`,children:<div data-testid="sb-closed-holdings">
          <Table size="small" rowKey="id" pagination={false} scroll={{x:650}} dataSource={data.closedHoldings??[]} columns={[
            {title:'标的',render:(_,row)=>row.holding.symbol},{title:'关仓前记录份额',render:(_,row)=>row.holding.quantity},
            {title:'关仓前记录成本',render:(_,row)=>row.holding.costAmount??'未知'},{title:'关闭时点',dataIndex:'closedAt'},
            {title:'原研究候选',render:(_,row)=>row.candidate?.researchCandidates.map(key=>labels[key]??key).join('、')??'未记录'},
          ]}/>{data.closedHoldingsCursor&&<Button onClick={()=>void moreAccountHistory('holding')}>更多关闭持仓记录</Button>}
        </div>}]} />
        <Collapse size="small" items={[{key:'performance',label:'策略归属区间绩效',children:<div data-testid="sb-performance">
          <Space wrap style={{marginBottom:12}}>
            <Tooltip title={data.activeSeriesId?'读取该账户已确认的序列，不使用研究回测替代':'该账户尚未确认绩效序列'}>
              <Button icon={<LineChartOutlined/>} disabled={!data.activeSeriesId||!data.seriesRange||!data.context.snapshot}
                href={data.seriesRange&&data.context.snapshot?`/actual-performance?${new URLSearchParams({source:'platform',accountId:account,
                  currency:data.context.snapshot.currency,start:data.seriesRange.start,end:data.seriesRange.end})}`:undefined}>
                打开账户实仓绩效
              </Button>
            </Tooltip>
            {data.seriesAsOf&&<span>序列截至 {data.seriesAsOf}</span>}
          </Space>
          {data.performance?.cumulative&&<Descriptions size="small" column={{xs:1,sm:2}} items={[
            {key:'realized',label:'账户累计已实现',children:data.performance.cumulative.realizedPnlCny??'未知'},
            {key:'dividends',label:'账户累计股息',children:data.performance.cumulative.dividendsCny??'未知'},
            {key:'fees',label:'账户累计费用',children:data.performance.cumulative.feesCny??'未知'},
            {key:'external',label:'账户外部净流入',children:data.performance.cumulative.netExternalFlowsCny??'未知'},
            {key:'source',label:'原账来源',children:data.performance.cumulativeSourceRef??'未知'},
          ]}/>}
          <Table size="small" rowKey="intervalKey" pagination={{pageSize:10}} scroll={{x:1050}} dataSource={data.performance?.intervals??[]} columns={[
            {title:'持仓 / 策略',render:(_,row)=><span>{row.holdingId}<br/>{labels[row.strategyKey]} · {row.instanceId}</span>},
            {title:'生效区间',render:(_,row)=><span>{row.from}<br/>{row.to??'缺少结束估值'}</span>},
            {title:'期初净价值',dataIndex:'openingValueCny',render:value=>value??'未知'},
            {title:'期末净价值',dataIndex:'closingValueCny',render:value=>value??'未知'},
            {title:<Tooltip title="策略份额/现金的净划拨，不是账户外部入金，也不是收益">归属净划入</Tooltip>,dataIndex:'netAllocationCny',render:value=>value??'未知'},
            {title:'区间贡献',render:(_,row)=><Tooltip title={row.blockers.join('、')}><span>{row.status==='not_applicable'?'零时长审计版':row.pnlCny??'资料不足'}</span></Tooltip>},
            {title:'分红 / 费用',render:(_,row)=><Tooltip title="已含在净价值中，不再重复加减"><span>{row.dividendsCny??'未知'} / {row.feesCny??'未知'}</span></Tooltip>},
            {title:'账目来源',render:(_,row)=><span title={row.sourceRef??undefined}>{row.ledgerId??'未提供'}</span>},
          ]}/>
          <h3>账户原账历史</h3>
          <Table size="small" rowKey="ledgerId" pagination={{pageSize:10}} scroll={{x:800}} dataSource={data.performance?.cumulativeHistory??[]} columns={[
            {title:'时点',dataIndex:'asOf'},{title:'累计已实现',render:(_,row)=>row.cumulative.realizedPnlCny??'未知'},
            {title:'累计股息 / 费用',render:(_,row)=>`${row.cumulative.dividendsCny??'未知'} / ${row.cumulative.feesCny??'未知'}`},
            {title:'外部净流入',render:(_,row)=>row.cumulative.netExternalFlowsCny??'未知'},
            {title:'来源',render:(_,row)=><span title={row.sourceRef}>{row.ledgerId}</span>},
          ]}/>
        </div>}]} />
      </>}
      {mode==='facts'&&<>
        {visibleObservation?.factsIntakeDraft&&visibleObservation.factsIntakeVisibilityDeadline>Date.now()&&<Space direction="vertical" style={{width:'100%',marginBottom:12}}>
          <Button data-testid="sb-prepare-fixed-material" disabled={busy||readonly} icon={<FileSearchOutlined/>}
            onClick={()=>void(async()=>{
              if(Math.min(visibleObservation.visibilityDeadline,visibleObservation.factsIntakeVisibilityDeadline)<=Date.now())throw Error('账户材料授权已到期，请刷新后重试')
              const {accountId:sourceAccount,...source}=visibleObservation.factsIntakeDraft!
              if(sourceAccount!==account)throw Error('固定材料账户与当前账户不符')
              await prepareIntake(source)
            })().catch(failure=>setError(messageOf(failure)))}>从已收持仓材料准备草案</Button>
          <span>使用已有代码与份额；新建平台技术标识，不替代旧持仓。成本及未记录字段保留未知，预览确认后才保存。</span>
        </Space>}
        <SbFactsIntake key={`${scope}:${data.context.snapshotVersion}`} accountId={account} context={data.context} busy={busy||readonly} prepared={preparedFacts}
          prepare={prepareIntake} onError={setError} capture={capabilities.capture} prepareCapture={prepareCapture} prepareReceipt={prepareReceipt}/>
        {!!imageResult?.executionDrafts.length&&imageResult.accountId===account&&imageResult.preparationScope===scope
          &&imageResult.preparedSnapshotVersion===data.context.snapshotVersion&&imageResult.preparedRevision===data.context.revision
          &&<Collapse size="small" defaultActiveKey={['capture-execution']} items={[{key:'capture-execution',label:`截图提取的外部事实（${imageResult.executionDrafts.length}条待核对）`,children:<>
          <Select aria-label="截图外部事实行" value={captureRow} onChange={setCaptureRow} options={imageResult.executionDrafts.map((row,index)=>({value:index,label:`原件第${row.rowIndex}行 · ${row.initialValues.brokerExecutionId??'外部ID待补'} · ${row.initialValues.eventType??'事件待核对'}`}))}/>
          {!instance&&<Tag color="orange">无策略仓时仅可记录明确的已含成交；其它事件请选原策略仓与预留腿。</Tag>}
          <TSWExecution key={`${scope}:${data.context.revision}:${data.context.snapshotVersion}:${imageResult.preparationKey}:${captureRow}`} busy={busy||readonly||(!instance&&imageResult.executionDrafts[captureRow]?.initialValues.eventType!=='fill')}
            recordOnly={!instance&&imageResult.executionDrafts[captureRow]?.initialValues.eventType==='fill'}
            initialValues={imageResult.executionDrafts[captureRow]?.initialValues}
            cacheKey={`capture:${scope}:${data.context.revision}:${data.context.snapshotVersion}:${imageResult.preparationKey}:${captureRow}`}
            preview={async(action,payload)=>{await submit(action,payload)}}/>
        </>}]} />}
        <TSWFacts key={`${scope}:${data.context.snapshotVersion}:${preparedFacts?.snapshotDraft.snapshotId??'manual'}`} formScope={scope} accountId={account} principalId={data.principalId} context={data.context} busy={busy||readonly}
          coverageRequired={data.platformState?.coverageRequired??false}
          preparedSnapshot={preparedFacts?.snapshotDraft} preparationKey={preparedFacts?String(preparedFacts.snapshotDraft.snapshotId):undefined} coverageLegs={data.pendingCoverageLegs??[]}
          preview={async(action,payload)=>{await submit(action,payload)}}/>
        <Collapse size="small" items={[{key:'valuation-source',label:'估值与绩效来源',children:<Space direction="vertical" style={{width:'100%'}}>
          <Upload accept=".json" showUploadList={false} disabled={busy||readonly} beforeUpload={async file=>{
            const epoch=scopeEpoch.current.version
            try{
              if(file.size>1048576)throw Error('来源文件超过1MB，请按账户与时段拆分')
              const text=await file.text()
              if(epoch!==scopeEpoch.current.version)return false
              setValuationText(text);await previewValuationText(text)
            }catch(error){if(epoch===scopeEpoch.current.version)setError(messageOf(error))}
            return false
          }}><Button icon={<UploadOutlined/>} aria-label="导入估值与绩效账" disabled={busy||readonly}>导入估值与绩效账</Button></Upload>
          <Input.TextArea aria-label="估值与绩效来源JSON" rows={5} value={valuationText} disabled={busy||readonly} onChange={event=>setValuationText(event.target.value)}/>
          <Button icon={<FileSearchOutlined/>} aria-label="预览估值与绩效" loading={busy} disabled={readonly||!valuationText.trim()} onClick={()=>void(async()=>{
            await previewValuationText(valuationText)
          })().catch(error=>setError(messageOf(error)))}>预览估值与绩效</Button>
        </Space>}]} />
      </>}
      {mode==='policy'&&policyContext&&<>
        {!instance&&<Input aria-label="新策略仓标识" placeholder="新策略仓标识（不会创建另一个资金账户）" value={newId} onChange={e=>setNewId(e.target.value)} disabled={busy||readonly}/>}
        <TSWPolicy key={`${scope}:${newId}:${selected?.policyVersion??0}`} formScope={JSON.stringify([data.principalId,account,instance||newId.trim()])} accountId={account} context={policyContext} busy={busy||readonly}
          preview={async(action,payload)=>{await submit(action,payload)}}/>
      </>}
      {mode==='run'&&<>
        {!instance&&<Collapse size="small" items={[{key:'independent-fact',label:'记录已包含在快照中的外部成交',children:
          <TSWExecution key={`${scope}:independent:${data.context.revision}:${data.context.snapshotVersion}`} busy={busy||readonly||!data.context.snapshot}
            cacheKey={`sb:${scope}:independent:${data.context.revision}:${data.context.snapshotVersion}`} recordOnly preview={async(action,payload)=>{await submit(action,payload)}}/>}]} />}
        <Collapse size="small" items={[{key:'execution-receipts',label:`最近已确认外部事实（${data.executionFacts?.length??0}条，最多20条）`,children:
          <Table size="small" rowKey="factId" pagination={false} scroll={{x:800}} data-testid="sb-execution-receipts" dataSource={data.executionFacts??[]} columns={[
            {title:'外部事实ID',dataIndex:'brokerExecutionId'},{title:'标的',dataIndex:'instrumentId'},
            {title:'事件',dataIndex:'eventType'},{title:'数量 / 金额 / 费用',render:(_,row)=>[row.quantity,row.grossAmount,row.feeAmount].map(value=>value??'未知').join(' / ')},
            {title:'发生时点',dataIndex:'occurredAt'},{title:'持仓处理',render:(_,row)=>row.positionEffectPolicy==='record_only'?'仅记录，未重复计入':'按原事件入账'},
            {title:'来源',dataIndex:'evidenceRef'},
          ]}/>}]} />
        <section className="sb-plan" data-testid="sb-unified-plan">
          <div className="sb-toolbar"><h3>统一人工计划（核心＋波动）</h3><Space wrap>
            <Tag data-testid="sb-plan-status" color={!planCoordination?'default':planCoordination.status==='ready'?'green':planCoordination.status==='blocked_external'?'red':'gold'}>
              {!planCoordination?'未预览':planCoordination.status==='ready'?'可确认':planCoordination.status==='blocked_external'?'外部未交接':'待补充'}</Tag>
            <Button type="primary" icon={<FileSearchOutlined/>} aria-label="预览统一清单" loading={busy}
              disabled={readonly||busy||(!selectedRuns.length&&!selectedLegacy.length)}
              onClick={()=>void previewPlan().catch(e=>setError(messageOf(e)))}>预览统一清单</Button>
          </Space></div>
          <Space direction="vertical" style={{width:'100%'}}>
            <label>核心运行来源（具名）
              <Select mode="multiple" aria-label="统一计划核心来源" value={planRuns} onChange={setPlanRuns} disabled={busy}
                placeholder={coreRuns.length?'选择本账户已完成的具名核心运行':'本账户没有已完成的具名核心运行'}
                options={coreRuns.map(item=>({value:item.runId,label:`${labels[item.strategyKey]??item.strategyKey} · ${item.instanceId.slice(0,8)} · 到期 ${item.expiresAt??'未知'}`}))}/>
            </label>
            {run&&coreRuns.some(item=>item.runId===run.id)&&<Button size="small" aria-label="纳入当前运行结果"
              onClick={()=>setPlanRuns(old=>old.includes(run!.id)?old:[...old,run!.id])}>纳入当前运行结果</Button>}
            <label>旧波动来源（已登记）
              <Select mode="multiple" aria-label="统一计划旧波动来源" value={planLegacy} onChange={setPlanLegacy} disabled={busy}
                placeholder={legacySources.length?'选择已登记的旧波动来源':'旧波动来源未交接'}
                options={legacySources.map(source=>({value:source.ref,label:`${source.sourcePlanId} · 角色 ${source.roleId} · 到期 ${source.expiresAt}`}))}/>
            </label>
            {!legacySources.length&&<Tag color="gold" data-testid="sb-legacy-not-handed-over">旧波动来源未交接：本账户没有已登记的旧波动来源。</Tag>}
            <label>本次计划原因
              <Input aria-label="统一计划原因" value={planReason} disabled={busy||readonly} maxLength={4096}
                onChange={event=>setPlanReason(event.target.value)}/>
            </label>
          </Space>
          {planCoordination&&<div data-testid="sb-plan-result">
            <Table size="small" rowKey="key" pagination={false} scroll={{x:1000}}
              dataSource={planCoordination.legs.map(leg=>({key:legKey(leg),leg,standard:leg.leg}))} columns={[
                {title:'来源',render:(_,row)=><Tag color={row.leg.sourceKind==='core'?'blue':'gold'}>{row.leg.sourceKind==='core'?'核心':'波动'}</Tag>},
                {title:'角色',render:(_,row)=><span>{roleTag(data?.roles?.rows.find(item=>item.roleId===row.leg.roleId)?.role??null)} · {row.leg.roleId??'未分角色'}</span>},
                {title:'策略仓',dataIndex:['leg','instanceId']},
                {title:'标的',dataIndex:['standard','instrumentId']},
                {title:'方向',dataIndex:['standard','direction']},
                {title:'数量',dataIndex:['standard','quantity']},
                {title:'参考价',dataIndex:['standard','price']},
                {title:'金额',dataIndex:['standard','amount']},
                {title:'费用',dataIndex:['standard','fee']},
                {title:'来源引用',dataIndex:['leg','sourceRef']},
                {title:'原腿 ID',dataIndex:['leg','sourceLegId']},
              ]}/>
            {!!planCoordination.blockedLegs.length&&<Table size="small" rowKey="key" pagination={false} scroll={{x:900}}
              dataSource={planCoordination.blockedLegs.map(row=>({key:legKey(row.candidate),row}))} columns={[
                {title:'来源',render:(_,row)=>row.row.candidate.sourceKind==='core'?'核心':'波动'},
                {title:'角色',render:(_,row)=>row.row.candidate.roleId??'未分角色'},
                {title:'标的',dataIndex:['row','candidate','leg','instrumentId']},
                {title:'方向',dataIndex:['row','candidate','leg','direction']},
                {title:'数量',dataIndex:['row','candidate','leg','quantity']},
                {title:'阻断原因',render:(_,row)=><Space wrap>{row.row.blockers.map(code=><Tag key={code} color="orange">{code}</Tag>)}</Space>},
              ]}/>}
            {!!planCoordination.conflicts.length&&<ul data-testid="sb-plan-conflicts">{planCoordination.conflicts.map(conflict=>
              <li key={`${conflict.code}:${conflict.legIds.join(',')}`}><Tag color="red">{conflict.code}</Tag> 持仓 {conflict.holdingId??'未知'} · 腿 {conflict.legIds.join('、')}</li>)}</ul>}
            {!!planCoordination.blockers.length&&<Space wrap data-testid="sb-plan-blockers">{planCoordination.blockers.map(code=><Tag key={code} color="orange">{code}</Tag>)}</Space>}
            <Space wrap style={{marginTop:8}}>
              <Button type="primary" aria-label="接受统一计划" disabled={readonly||busy||planCoordination.status!=='ready'||!planCoordination.legs.length}
                onClick={()=>void confirmPlan('accepted').catch(e=>setError(messageOf(e)))}>接受统一计划</Button>
              <Button aria-label="修改统一计划" disabled={readonly||busy||!planCoordination.legs.length}
                onClick={()=>setPlanLegs(structuredClone(planCoordination.legs))}>修改后一次确认</Button>
              <Button aria-label="拒绝统一计划" disabled={readonly||busy}
                onClick={()=>void confirmPlan('rejected').catch(e=>setError(messageOf(e)))}>拒绝并记录</Button>
              <Button aria-label="取消统一计划草稿" disabled={busy}
                onClick={()=>{setPlanDraft(null);setPlanLegs(null)}}>取消草稿</Button>
            </Space>
          </div>}
          <Collapse size="small" items={[{key:'coordinated-history',label:`统一计划历史（${parentPlans.length}份父计划）`,children:<div data-testid="sb-plan-history">
            <Table size="small" rowKey="id" pagination={false} scroll={{x:900}} dataSource={parentPlans} columns={[
              {title:'决定',dataIndex:'decision',render:(value:string)=>({accepted:'已接受',rejected:'已拒绝',modified:'修改后接受'})[value]??value},
              {title:'确认时点',dataIndex:'confirmedAt'},
              {title:'来源',render:(_,row)=>`核心 ${row.request.runRefs.length} 条 / 旧波动 ${row.request.legacyPlanRefs.length} 条`},
              {title:'子预留',render:(_,row)=>row.reservations.map(item=>item.id.slice(0,8)).join('、')||'无'},
              {title:'原因',dataIndex:'reason'},
            ]}/>
            {parentPlans.map(parent=><Table key={parent.id} size="small" rowKey="id" pagination={false} scroll={{x:900}} dataSource={parent.reservations} columns={[
              {title:'子预留 ID',dataIndex:'id'},
              {title:'策略仓',dataIndex:'instanceId'},
              {title:'来源运行',dataIndex:'runId'},
              {title:'腿',render:(_,row)=>row.legs.map(leg=>`${leg.instrumentId} ${leg.direction} ${leg.quantity}`).join('；')},
              {title:'剩余占用',dataIndex:'remainingCash'},
              {title:'回填',render:(_,row)=>row.legs.length===1?<Button size="small" aria-label={`回填外部事实-${row.id}`} onClick={()=>openBackfill(row)}>回填外部事实</Button>:
                <Select aria-label={`选择回填腿-${row.id}`} placeholder="选择具体计划腿" style={{minWidth:180}} value={undefined}
                  options={row.legs.map(leg=>({value:leg.id,label:`${leg.instrumentId} · ${leg.direction==='buy'?'买入':'卖出'} · ${leg.quantity}`}))}
                  onChange={legId=>openBackfill(row,legId)}/>},
            ]}/>)}
          </div>}]} />
          {backfill&&backfill.instanceId===instance&&<Collapse size="small" defaultActiveKey={['coordinated-backfill']} items={[{key:'coordinated-backfill',label:'回填统一计划的外部事实',children:
            <TSWExecution key={`${scope}:${data.context.revision}:${data.context.snapshotVersion}:coordinated:${backfill.reservationId}:${backfill.legId}`} busy={busy||readonly}
              cacheKey={`coordinated:${scope}:${data.context.revision}:${data.context.snapshotVersion}:${backfill.reservationId}:${backfill.legId}`}
              initialValues={{reservationId:backfill.reservationId,legId:backfill.legId,instrumentId:backfill.instrumentId,direction:backfill.direction}}
              preview={async(action,payload)=>{await submit(action,payload)}}/>}]} />}
        </section>
        {!selected?<div className="sb-empty">选择策略仓后查看建议和运行历史；统一计划在上方按账户进行。</div>:<>
          <Space wrap><Button type="primary" icon={<PlayCircleOutlined/>} disabled={readonly||busy} onClick={()=>void submit('startRun',{strategyKey:selected.strategyKey}).catch(e=>setError(messageOf(e)))}>运行{labels[selected.strategyKey]}建议</Button>
            {run&&['queued','running'].includes(run.status)&&<Button icon={<StopOutlined/>} onClick={()=>void submit('cancelRun',{runId:run.id}).catch(e=>setError(messageOf(e)))}>取消本次运行</Button>}
            {run?.status==='succeeded'&&run.decisionStatus&&run.decisionStatus!=='rejected'&&!coordinatedRunIds.has(run.id)&&<Button onClick={()=>confirmInWorkspace({title:'撤回尚未提交到券商的计划？',content:'已有外部委托或成交时不会释放，需先对账。',onOk:()=>submit('cancelRun',{runId:run.id},true)})}>撤回未提交计划</Button>}
          </Space>
          {(data.blockers??[]).length>0&&<Collapse size="small" items={[{key:'missing',label:`当前待补充 ${data.blockers.length} 项`,children:<ul>{data.blockers.map(b=><li key={b}>{b}</li>)}</ul>}]} />}
          {run&&<div className="sb-result"><h3>运行结果</h3><Progress percent={Math.round((run.progress.completedUnits??0)/Math.max(1,run.progress.totalUnits??1)*100)} status={['failed','blocked_external'].includes(run.status)?'exception':run.status==='succeeded'?'success':['running','queued'].includes(run.status)?'active':'normal'}/>
            <p role="status">{run.progress.phase} · {run.status}</p><p className="sb-plan-id">计划标识：{run.id}</p>{run.blockers?.map(b=><Tag key={b} color="orange">{b}</Tag>)}
            <p>原政策：{run.boundPolicy?`v${run.boundPolicy.policyVersion} · ${run.boundPolicy.releaseId}`:'原版本未记录'}{run.sourceSnapshotId?`；资产快照：${run.sourceSnapshotId}`:''}</p>
            {run.advice&&<><Table size="small" pagination={false} rowKey="id" scroll={{x:600}} dataSource={run.advice.legs} columns={[
              {title:'标的',dataIndex:'instrumentId'},{title:'方向',dataIndex:'direction'},{title:'数量',dataIndex:'quantity'},
              {title:'参考价',dataIndex:'price'},{title:'金额',dataIndex:'amount'},{title:'费用',dataIndex:'fee'},
            ]}/>{runStale&&<p role="status">这份历史建议的输入或政策已变化，仅供查阅；请重新运行后再决定。</p>}
              {data.context.roleAllocationSet
                ?<p className="sb-plan-note" data-testid="sb-plan-required">该账户已确认核心/波动角色，单一计划的接受与拒绝由统一计划接管；请在上方统一清单中一次确认。</p>
                :<Space wrap>{(['accepted','rejected'] as const).map(decision=><Button key={decision} disabled={readonly||busy||runStale||!!run.decisionStatus} onClick={()=>confirmInWorkspace({title:decision==='accepted'?'确认接受此计划？':'确认拒绝此计划？',content:`账户 ${account}，策略仓 ${instance}。此操作记录决定，不代表成交。`,onOk:()=>submit('decidePlan',{runId:run.id,decision},true)})}>{decision==='accepted'?'接受计划':'拒绝计划'}</Button>)}
                  <Button disabled={readonly||busy||runStale||!!run.decisionStatus} onClick={()=>setAmended(structuredClone(run.advice!.legs))}>修改后复核</Button>
                </Space>}
            </>}
          </div>}
          <h3>该策略仓历史运行</h3><Table size="small" rowKey="id" pagination={false} dataSource={history} columns={[
            {title:'时间',dataIndex:'createdAt'},{title:'状态',dataIndex:'status'},{title:'查看',render:(_,row)=><Button type="link" onClick={()=>void showRun(row)}>打开运行记录</Button>},
          ]}/>{nextCursor&&<Button onClick={()=>void moreHistory()}>更多历史</Button>}
          <Collapse items={[{key:'fact',label:'回填外部交易事实',children:<TSWExecution key={`${scope}:${data.context.revision}:${data.context.snapshotVersion}:${run?.id??'none'}`} busy={busy||readonly} cacheKey={`sb:${scope}:${data.context.revision}:${data.context.snapshotVersion}:${run?.id??'none'}`}
            initialValues={run?.decisionStatus?{reservationId:coordinatedChildOfRun?.id??run.id,legId:coordinatedChildOfRun?.legs[0]?.id??run.advice?.legs[0]?.id,instrumentId:run.advice?.legs[0]?.instrumentId,direction:run.advice?.legs[0]?.direction}:undefined}
            preview={async(action,payload)=>{await submit(action,payload)}}/>}]} />
        </>}
      </>}
      <Modal open={!!draft} title="确认本次变更" onCancel={()=>setDraft(null)} footer={<Space><Button disabled={busy} onClick={()=>setDraft(null)}>取消，不生效</Button><Button type="primary" loading={busy} onClick={()=>draft&&void submit(confirmActions[draft.kind],{draftId:draft.id},true).catch(e=>setError(messageOf(e)))}>确认本批变更</Button></Space>}>
        <Descriptions size="small" column={1} items={[{key:'a',label:'账户',children:account},{key:'i',label:'策略仓',children:instance||newId||'账户级'},{key:'v',label:'版本',children:`快照 ${data.context.snapshotVersion} / 份额 ${data.context.sliceVersion}`}]}/>
        {draft?.kind==='previewRoles'?<>
          <p>{(draft.payload as SbRoleAllocation).reason}</p>
          <Table size="small" rowKey="roleId" pagination={{pageSize:10}} scroll={{x:720}}
            dataSource={[...new Set([...(data.context.roleAllocationSet?.input.rows??[]).map(row=>row.roleId),
              ...(draft.payload as SbRoleAllocation).rows.map(row=>row.roleId)])].map(roleId=>({roleId,
                before:data.context.roleAllocationSet?.input.rows.find(row=>row.roleId===roleId),
                after:(draft.payload as SbRoleAllocation).rows.find(row=>row.roleId===roleId)}))}
            columns={[
              {title:'持仓',render:(_,row)=>row.after?.holdingId??row.before?.holdingId},
              {title:'角色',render:(_,row)=>`${row.before?.role??'未设置'} → ${row.after?.role??'移除'}`},
              {title:'份额',render:(_,row)=>`${row.before?.quantity??'0'} → ${row.after?.quantity??'0'}`},
              {title:'预算归属',render:(_,row)=>`${row.before?.budgetStrategyKey??'未确认'} → ${row.after?.budgetStrategyKey??'未确认'}`},
              {title:'管理状态',render:(_,row)=>`${row.before?.managementState??'未设置'} → ${row.after?.managementState??'移除'}`},
            ]}/>
        </>:draft?.kind==='previewCandidates'?<ul>{(draft.payload as {rows:SbCandidate[]}).rows.map(r=><li key={r.holdingId}>{r.sourceLabel}：{(data.context.candidates?.[r.holdingId]?.researchCandidates??[]).map(k=>labels[k]).join('、')||'未设置'} → {r.researchCandidates.map(k=>labels[k]).join('、')||'不适配'}；{r.reason}</li>)}</ul>:draft&&['previewFacts','previewPolicy','previewAssignment','previewExecution'].includes(draft.kind)?
          <TSWPayloadSummary kind={draft.kind} payload={draft.payload} context={draft.kind==='previewPolicy'?policyContext??data.context:data.context} preserveAssignments/>:
          <pre className="sb-draft">{JSON.stringify(draft?.payload,null,2)}</pre>}
        {draft&&['previewFacts','previewPolicy','previewAssignment','previewExecution'].includes(draft.kind)&&<Collapse size="small" items={[{key:'technical-draft',label:'技术来源与完整草稿',children:<pre className="sb-draft">{JSON.stringify(draft.payload,null,2)}</pre>}]} />}
      </Modal>
      <Modal open={!!amended} title="修改计划并重新核验风险" onCancel={()=>setAmended(null)} okText="确认修改并复核" confirmLoading={busy}
        onOk={()=>run&&amended&&void submit('decidePlan',{runId:run.id,decision:'modified',legs:amended},true).then(()=>setAmended(null)).catch(e=>setError(messageOf(e)))}>
        {amended?.map((leg,index)=><div key={leg.id}><h3>{leg.instrumentId} · {leg.direction}</h3><div className="sb-slice-fields">{(['quantity','price','fee','amount'] as const).map(field=><label key={field}>{({quantity:'数量',price:'参考价',fee:'费用',amount:'金额'})[field]}
          <Input aria-label={`修改-${leg.id}-${field}`} value={leg[field]} inputMode="decimal" onChange={e=>setAmended(rows=>rows?.map((row,i)=>i===index?{...row,[field]:e.target.value}:row)??null)}/>
        </label>)}</div></div>)}
      </Modal>
      <Modal open={!!planLegs} title="修改统一计划并一次确认" onCancel={()=>setPlanLegs(null)} okText="确认修改并复核" confirmLoading={busy}
        onOk={()=>void confirmPlan('modified').then(()=>setPlanLegs(null)).catch(e=>setError(messageOf(e)))}>
        <p>只改数量、参考价、费用与金额；来源、角色与策略仓不可编辑。服务端会重新核对资格、份额、现金与预算。</p>
        {planLegs?.map((leg,index)=><div key={legKey(leg)} className="sb-plan-leg">
          <Space wrap><Tag color={leg.sourceKind==='core'?'blue':'gold'}>{leg.sourceKind==='core'?'核心':'波动'}</Tag>
            <span>{leg.leg.instrumentId} · {leg.leg.direction}</span>
            <span>角色 {leg.roleId??'未分角色'}</span><span>策略仓 {leg.instanceId}</span>
            <span>来源 {leg.sourceRef} · 原腿 {leg.sourceLegId}</span></Space>
          <div className="sb-slice-fields">{(['quantity','price','fee','amount'] as const).map(field=><label key={field}>{({quantity:'数量',price:'参考价',fee:'费用',amount:'金额'})[field]}
            <Input aria-label={`修改统一计划-${legKey(leg)}-${field}`} value={leg.leg[field]} inputMode="decimal"
              onChange={event=>setPlanLegs(rows=>rows?.map((row,i)=>{
                if(i!==index)return row
                const next={...row.leg,[field]:event.target.value}
                if(field==='quantity'||field==='price')next.amount=coordinatedAmount(next.quantity,next.price,next.direction)
                return {...row,leg:next}
              })??null)}/>
          </label>)}
            <Button danger aria-label={`删除统一计划腿-${legKey(leg)}`} onClick={()=>setPlanLegs(rows=>rows?.filter((_,i)=>i!==index)??null)}>删除此腿</Button>
          </div>
        </div>)}
      </Modal>
    </>}
  </section>
}
