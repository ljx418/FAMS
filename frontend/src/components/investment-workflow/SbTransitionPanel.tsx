import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Collapse, Descriptions, Modal, Select, Space, Table, Tag, Tooltip } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { PlatformWorkflowError, sbWorkflowService, type SbTransitionHistoryDetail, type SbTransitionHistoryKind,
  type SbTransitionHistoryRow, type SbTransitionRead, type SbTransitionTarget, type SbTransitionWorkspaces, type PlatformRun, type SbCoordinationRun, type SbRoleRow, type SbPreparedFacts } from '../../services/platformWorkflowService'
import { SbTransitionHistoryView } from './SbTransitionHistoryView'
import { SbTransitionPlanEditor, type SbTransitionMutate } from './SbTransitionPlanEditor'
import { SbTransitionPolicyEditor } from './SbTransitionPolicyEditor'
import { SbTransitionReconciliationEditor } from './SbTransitionReconciliationEditor'

const strategyNames:Record<string,string>={permanent_portfolio:'永久组合',industry_etf_rotation_cn:'A股ETF轮动',
  qqq_us_index_research:'QQQ策略',dividend_low_vol_cn:'红利低波',equity_leader_policy_cycle_cn:'龙头个股'}
const buckets:Record<string,string>={cash:'现金',gold:'黄金',bond:'债券',equity:'权益'}
const kinds:Array<{value:SbTransitionHistoryKind;label:string}>=[{value:'policy',label:'过渡政策'},{value:'plan',label:'过渡计划'},
  {value:'decision',label:'决定记录'},{value:'obligation',label:'执行义务'},{value:'reconciliation',label:'事实对账'}]
const facts:Record<string,string>={missing:'尚未录入',partial:'完整性待核',confirmed:'已确认',unbound:'未绑定',
  unsupported_group:'当前仅可查看',binding_conflict:'账户绑定冲突'}
const readiness:Record<string,string>={reference:'参考',conditional:'条件待核',ready:'本次可确认',blocked:'尚不满足'}
const actions:Record<string,string>={release:'释放存量',funding_intent:'资金去向',transfer_intent:'跨账户转资意向',qualified_run:'策略整份计划'}
const text=(value:unknown)=>typeof value==='string'||typeof value==='number'?String(value):value===null?'未知':'—'
const failMessage=(error:unknown)=>error instanceof Error?error.message:'读取未完成'
function Targets({rows}:{rows:SbTransitionTarget[]}){
  return <Table size="small" rowKey={row=>`${row.layer}:${row.budgetKey}:${row.bucket??''}`} pagination={false}
    locale={{emptyText:'尚无已确认目标'}} dataSource={rows} columns={[
      {title:'策略 / 桶',render:(_,row)=><>{strategyNames[row.budgetKey]??row.budgetKey}{row.bucket?` · ${buckets[row.bucket]}`:''}</>},
      {title:'目标',render:(_,row)=><>{row.amount===null?'金额待定':`${row.amount} ${row.currency}`}
        {row.weightPercent===null?'':` / ${row.weightPercent}%`}</>},
    ]}/>
}
export function SbTransitionPanel({principalId,accountId,contextRevision,snapshotId,snapshotVersion,sliceVersion,roleVersion,readonly,busy,run,runs,roleRows,preparedFacts,onMutate,onScopeFailure}:{principalId:string;
  snapshotId:string|null;
  accountId:string;contextRevision:number;snapshotVersion:number;sliceVersion:number;roleVersion:number;readonly:boolean;busy:boolean;
  run:PlatformRun|null;runs:SbCoordinationRun[];roleRows:SbRoleRow[];preparedFacts:SbPreparedFacts|null;onMutate:SbTransitionMutate;onScopeFailure:(failure:unknown)=>boolean}){
  const [read,setRead]=useState<SbTransitionRead|null>(null),[directory,setDirectory]=useState<SbTransitionWorkspaces|null>(null)
  const [loading,setLoading]=useState(true),[error,setError]=useState(''),[refresh,setRefresh]=useState(0)
  const [kind,setKind]=useState<SbTransitionHistoryKind>('policy'),[history,setHistory]=useState<SbTransitionHistoryRow[]>([])
  const [cursor,setCursor]=useState<string|null>(null),[historyLoaded,setHistoryLoaded]=useState(false)
  const [historyBusy,setHistoryBusy]=useState(false),[historyError,setHistoryError]=useState('')
  const [detail,setDetail]=useState<SbTransitionHistoryDetail|null>(null)
  const epoch=useRef(0),historyRequest=useRef(0),historyAbort=useRef<AbortController|null>(null)
  const failure=useRef(onScopeFailure);failure.current=onScopeFailure
  useEffect(()=>{
    const current=++epoch.current,controller=new AbortController()
    ++historyRequest.current;historyAbort.current?.abort()
    setRead(null);setDirectory(null);setLoading(true);setError('');setHistory([]);setCursor(null)
    setHistoryLoaded(false);setHistoryBusy(false);setHistoryError('');setDetail(null)
    void Promise.all([sbWorkflowService.getTransition(accountId,controller.signal),
      sbWorkflowService.getTransitionWorkspaces(controller.signal)]).then(([result,workspaces])=>{
      if(controller.signal.aborted||current!==epoch.current)return
      if(result.principalId!==principalId||workspaces.principalId!==principalId)
        throw new PlatformWorkflowError('ACCOUNT_MISMATCH','过渡工作区主体不匹配',false,403)
      if(result.snapshotVersion!==snapshotVersion||result.sliceVersion!==sliceVersion||result.roleVersion!==roleVersion)
        throw new PlatformWorkflowError('VERSION_CONFLICT','账户事实版本已变化，请刷新账户资料',true,409)
      setRead(result);setDirectory(workspaces)
    }).catch(cause=>{
      if(controller.signal.aborted||current!==epoch.current)return
      failure.current(cause);setError(failMessage(cause))
    }).finally(()=>{if(!controller.signal.aborted&&current===epoch.current)setLoading(false)})
    return()=>{++epoch.current;++historyRequest.current;controller.abort();historyAbort.current?.abort()}
  },[principalId,accountId,contextRevision,snapshotVersion,sliceVersion,roleVersion,refresh])
  const loadHistory=async(next:string|null=null,entryId?:string)=>{
    const current=epoch.current,request=++historyRequest.current,controller=new AbortController()
    historyAbort.current?.abort();historyAbort.current=controller;setHistoryBusy(true);setHistoryError('')
    try{
      const value=entryId?await sbWorkflowService.getTransitionHistoryEntry(accountId,kind,entryId,controller.signal)
        :await sbWorkflowService.getTransitionHistory(accountId,kind,20,next,controller.signal)
      if(controller.signal.aborted||current!==epoch.current||request!==historyRequest.current)return
      if(value.principalId!==principalId)throw new PlatformWorkflowError('ACCOUNT_MISMATCH','过渡历史主体不匹配',false,403)
      if('row'in value)setDetail(value)
      else{setHistory(old=>next?[...old,...value.runs.filter(row=>!old.some(prior=>prior.id===row.id))]:value.runs)
        setCursor(value.nextCursor);setHistoryLoaded(true)}
    }catch(cause){if(!controller.signal.aborted&&current===epoch.current&&request===historyRequest.current){
      failure.current(cause);setHistoryError(failMessage(cause))
    }}finally{if(!controller.signal.aborted&&current===epoch.current&&request===historyRequest.current)setHistoryBusy(false)}
  }
  const changeKind=(value:SbTransitionHistoryKind)=>{
    ++historyRequest.current;historyAbort.current?.abort();setKind(value);setHistory([]);setCursor(null)
    setHistoryLoaded(false);setHistoryBusy(false);setHistoryError('');setDetail(null)
  }
  const restricted=read?.redaction?.canonicalPayloadAvailable===false
  const localObligations=read?.obligations??[]
  const historyContent=<div data-testid="sb-transition-history"><Space wrap>
    <Select aria-label="过渡历史类型" value={kind} options={kinds} disabled={historyBusy} onChange={changeKind}/>
    <Button aria-label="读取过渡历史" aria-busy={historyBusy} onClick={()=>void loadHistory()} loading={historyBusy}>读取过渡历史</Button>
  </Space>{historyError&&<Alert type="warning" message={historyError}/>}
    {historyLoaded&&<Table size="small" rowKey="id" pagination={false} dataSource={history} locale={{emptyText:'此类型暂无记录'}} columns={[
      {title:'记录',render:(_,row)=><Button type="link" disabled={historyBusy} onClick={()=>void loadHistory(null,row.id)}>{row.id}</Button>},
      {title:'版本 / 决定',render:(_,row)=>text(row.version??row.decision??null)},
      {title:'时间',render:(_,row)=>text(row.confirmedAt??row.createdAt??row.recordedAt??null)},
    ]}/>}{cursor&&<Button loading={historyBusy} onClick={()=>void loadHistory(cursor)}>更多过渡历史</Button>}
  </div>
  return <section className="sb-transition-panel" data-testid="sb-transition-panel" data-account={accountId}
    data-snapshot-version={read?.snapshotVersion??''} data-obligation-set-version={read?.obligationSetVersion??''} aria-label="账户过渡计划">
    <div className="sb-toolbar"><h3>账户过渡计划</h3><Space>
      {read&&<Tag>{read.mode==='transition'?'过渡中':'目标运行'}{read.source==='default_not_persisted'?' · 默认未持久化':''}</Tag>}
      <Tooltip title="重新读取过渡计划"><Button icon={<ReloadOutlined/>} aria-label="刷新过渡计划" loading={loading}
        disabled={busy} onClick={()=>setRefresh(value=>value+1)}/></Tooltip>
    </Space></div>
    {loading&&<div role="status">正在读取过渡计划…</div>}
    {error&&<Alert type="warning" message="过渡计划读取未完成" description={error}/>}
    {read&&restricted&&<div data-testid="sb-transition-restricted">
      <Alert type="info" message="来源账户不可读，关联计划待核"/>
      <Descriptions size="small" items={[
        {key:'at',label:'本账户事实时点',children:read.current?.asOf??'未知'},
        {key:'cash',label:'本账户银行可用',children:read.current?.cash?.availableAmount??'未知'},
      ]}/>
      <Table size="small" rowKey="holdingId" pagination={false} dataSource={read.current?.holdings??[]} columns={[
        {title:'本账户标的',dataIndex:'symbol'},{title:'持有',dataIndex:'quantity'},{title:'可卖',dataIndex:'sellableQuantity'},
      ]}/>
      <Collapse size="small" items={[
        ...(localObligations.length?[{key:'withdraw',label:'撤回本账户未提交义务',children:
          <SbTransitionPlanEditor read={{...read,obligations:localObligations}} directory={directory} readonly={readonly} busy={busy} run={null} withdrawOnly onMutate={onMutate}/>}]:[]),
        {key:'reconcile',label:'登记本账户执行与补证',children:
          <SbTransitionReconciliationEditor read={{...read,obligations:localObligations}} preparedFacts={preparedFacts}
            readonly={readonly} busy={busy} onMutate={onMutate}/>},
        {key:'history',label:'本账户历史摘要',children:historyContent}]}/>
    </div>}
    {read&&!restricted&&<>
      <Descriptions size="small" column={{xs:1,md:3}} items={[
        {key:'facts',label:'账户事实',children:facts[read.factsStatus]??read.factsStatus},
        {key:'asOf',label:'事实时点',children:read.current.asOf??'未知'},
        {key:'policy',label:'过渡政策',children:read.policy?`v${read.policyVersion}`:'尚未确认'},
        {key:'bank',label:'银行可用',children:read.sharedCash.availableAmount??'未知'},
        {key:'usable',label:'约束后可承诺',children:read.sharedCash.usableForTransition??'待核'},
        {key:'reserve',label:'原计划预留 / 过渡保护',children:`${read.sharedCash.reservedAmount} / ${read.sharedCash.transitionProtectedAmount}`},
      ]}/>
      {!!read.sharedCash.transitionBlockers.length&&<Space wrap>{read.sharedCash.transitionBlockers.map(code=><Tag key={code} color="orange">{code}</Tag>)}</Space>}
      <div className="sb-transition-layers" data-testid="sb-transition-layers">
        <section><h4>当前事实</h4><Table size="small" rowKey="holdingId" pagination={false}
          locale={{emptyText:'尚无已确认持仓'}} dataSource={read.current.holdings??[]} columns={[
            {title:'标的',dataIndex:'symbol'},{title:'持有',dataIndex:'quantity'},
            {title:'可卖',render:(_,row)=>row.sellableQuantity??'未知'},
          ]}/></section>
        <section><h4>实施目标</h4><p>{read.implementation.selectedStage??'当前实施安排尚未确认'}</p><Targets rows={read.implementation.targets}/></section>
        <section><h4>最终目标</h4><Targets rows={read.terminal.targets}/></section>
      </div>
      {read.comparison&&<section data-testid="sb-transition-comparison">
        <h4>当前持仓归属与目标差额</h4>
        <p>估值截至 {read.comparison.rows.find(row=>row.source.valuationAsOf)?.source.valuationAsOf??'待补估值'}；
          当前金额为已确认策略归属的持仓市值，不含未归属现金或预计释放款。</p>
        <Table size="small" rowKey="id" pagination={false} scroll={{x:720}} dataSource={read.comparison.rows} columns={[
          {title:'层次 / 策略',render:(_,row)=><>{row.layer==='implementation'?'实施':'终局'} · {strategyNames[row.budgetKey]??row.budgetKey}
            {row.bucket?` · ${buckets[row.bucket]}`:''}</>},
          {title:'当前 / 已知部分',render:(_,row)=>`${row.currentAmount??'未知'} / ${row.knownCurrentAmount??'未知'} ${row.currency}`},
          {title:'目标',render:(_,row)=>`${row.targetAmount??'待核'} ${row.currency}${row.weightPercent===null?'':` · ${row.weightPercent}%`}`},
          {title:'差额',render:(_,row)=>`${({increase:'待增加',reduce:'需收敛',at_target:'已对齐',unknown:'未知'} as Record<string,string>)[row.direction]??row.direction} ${row.differenceAmount??''}`},
          {title:'待补条件',render:(_,row)=>row.blockers.join('、')||'同口径可比较'},
        ]}/>
      </section>}
      <Collapse size="small" items={[
        ...((read.directives??[]).length?[{key:'directives',label:`退出与暂停指令 · ${read.directives!.length}`,children:
          <Table size="small" rowKey="directiveId" pagination={false} dataSource={read.directives} columns={[
            {title:'标的 / 范围',render:(_,row)=><>{read.current.holdings?.find(holding=>holding.holdingId===row.holdingId)?.symbol??row.security.assetId}
              {' · '}{row.scope.kind==='unmanaged_residual'?'未接管余量':row.scope.roleId}</>},
            {title:'指令',render:(_,row)=>({exit:'退出',suspend:'暂停',review_conflict:'冲突待复核'}[row.effect])},
            {title:'状态',render:(_,row)=><Tag color={row.status==='active'?'orange':undefined}>
              {{active:'生效',scheduled:'尚未生效',expired:'已过期',source_unavailable:'来源待核'}[row.status]}</Tag>},
            {title:'解除条件',dataIndex:'releaseCondition'},
          ]}/>}]:[]),
        {key:'policy-edit',label:'配置账户过渡政策',children:<SbTransitionPolicyEditor read={read} roleRows={roleRows}
          contextRevision={contextRevision} snapshotId={snapshotId} readonly={readonly} busy={busy} onMutate={onMutate}/>},
        {key:'edit',label:'编制与确认过渡计划',children:<SbTransitionPlanEditor key={JSON.stringify([principalId,accountId,contextRevision,refresh])}
          read={read} directory={directory} readonly={readonly} busy={busy} run={run} runs={runs} onMutate={onMutate}/>},
        {key:'reconcile',label:'登记执行与核对账户事实',children:<SbTransitionReconciliationEditor read={read}
          preparedFacts={preparedFacts} readonly={readonly} busy={busy} onMutate={onMutate}/>},
        {key:'reference',label:read.policy?'过渡依赖参考':'过渡依赖参考 · 未确认政策',children:<ol className="sb-transition-reference">
          {read.referenceSteps.map(step=><li key={step.stepId}><strong>{step.label}</strong>
            <span>{step.dependsOnStepIds.map(id=>read.referenceSteps.find(item=>item.stepId===id)?.label??id).join('、')||'起点'}</span>
            <Tag>{readiness[step.readiness]??step.readiness}</Tag></li>)}</ol>},
        {key:'plan',label:`当前计划 v${read.planHeadVersion} · 执行义务 ${read.obligations.length}`,children:<>
          {read.plans.map(plan=><div key={plan.id}><p>计划 {plan.id} · 前序 {plan.supersedesPlanId??'无'}</p>
            <Table size="small" rowKey="stepId" pagination={false} dataSource={plan.steps} columns={[
              {title:'步骤',render:(_,row)=>actions[row.selection.kind]??row.selection.kind},
              {title:'形成时状态',render:(_,row)=><>{row.readiness==='ready'?'形成时条件满足':readiness[row.readiness]??row.readiness}{plan.selectedStepIds.includes(row.stepId)?' · 已选':''}</>},
              {title:'依赖 / 待补',render:(_,row)=>[...row.dependsOnStepIds,...row.blockers].join('、')||'无'},
            ]}/></div>)}
          {!read.plans.length&&<p>尚无已接受的过渡计划</p>}
          {!!read.obligations.length&&<Table size="small" rowKey="id" pagination={false} scroll={{x:640}} dataSource={read.obligations} columns={[
            {title:'持仓',dataIndex:'holdingId'},{title:'接受 / 未提交',render:(_,row)=>`${row.progress.acceptedQuantity} / ${row.progress.unsubmittedQuantity}`},
            {title:'实成 / 未成',render:(_,row)=>`${row.progress.filledQuantity} / ${row.progress.openQuantity}`},
            {title:'结清状态',render:(_,row)=>row.progress.closed?'已核结清':row.progress.blockers.join('、')||'待执行或对账'},
          ]}/>}</>},
        {key:'history',label:'过渡政策与执行历史',children:historyContent},
        {key:'directory',label:'三账户工作台绑定',children:<><Descriptions size="small" column={1} items={directory?.workspaces.map(group=>({
          key:group.workbench,label:({alipay:'支付宝',tonghuashun:'同花顺',hk_us:'港美股'})[group.workbench],
          children:group.accounts.length?group.accounts.map(row=><div key={row.accountId}>{row.accountId} · {row.currency??'币种未知'} · {facts[row.factsStatus]??row.factsStatus}</div>):'未绑定',
        }))}/>{!!directory?.unclassifiedAccounts.length&&<p>账户组待核：{directory.unclassifiedAccounts.map(row=>row.accountId).join('、')}</p>}</>},
      ]}/>
    </>}
    <Modal title={kinds.find(item=>item.value===detail?.kind)?.label??'过渡历史'} open={detail!==null} footer={null}
      width={900} styles={{body:{maxHeight:'70vh',overflowY:'auto'}}} onCancel={()=>setDetail(null)} destroyOnClose>
      {detail&&<SbTransitionHistoryView detail={detail}/>}
    </Modal>
  </section>
}
