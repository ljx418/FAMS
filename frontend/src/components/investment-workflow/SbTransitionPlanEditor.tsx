import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Descriptions, Input, Select, Space, Table, Tag, Tooltip } from 'antd'
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { platformDecimal, platformSha256, sbWorkflowService, type PlatformRun, type SbCoordinationRun, type SbBudgetStrategyKey, type SbResult,
  type SbTransitionRead, type SbTransitionSelection, type SbTransitionStep, type SbTransitionWorkspaces } from '../../services/platformWorkflowService'

const names:Record<string,string>={release:'释放存量',funding_intent:'资金去向意向',transfer_intent:'跨账户转资意向',qualified_run:'策略整份计划',
  permanent_portfolio:'永久组合',industry_etf_rotation_cn:'A股ETF轮动',qqq_us_index_research:'QQQ策略',dividend_low_vol_cn:'红利低波',equity_leader_policy_cycle_cn:'龙头个股'}
type Row={id:string;kind:SbTransitionSelection['kind'];source:string;quantity:string;amount:string;target:SbBudgetStrategyKey;
  workbench:'alipay'|'tonghuashun'|'hk_us';targetAccount:string;batch:string;binding:string;dependencies:string[];profitChoice:string;runSource:string}
type ProofPin={id:string;stepId:string;deadline:number;validUntil:string;input:string}
type Draft={id:string;steps:SbTransitionStep[];expiresAt:string|null;effects:Record<string,unknown>;proofPins?:ProofPin[];
  comparison?:SbTransitionRead['comparison'];withdrawals?:Array<{obligationId:string;expectedVersion:number;quantity:string}>}
export type SbTransitionMutate=(action:string,payload:unknown,confirmed?:boolean)=>Promise<SbResult|undefined>
const positive=(value:string)=>{const result=platformDecimal(value,false)!;if(/^0(?:\.0+)?$/.test(result))throw Error('数量必须大于零');return result}
export function SbTransitionPlanEditor({read,directory,readonly,busy,run,runs=[],withdrawOnly=false,onMutate}:{read:SbTransitionRead;
  directory:SbTransitionWorkspaces|null;readonly:boolean;busy:boolean;run:PlatformRun|null;runs?:SbCoordinationRun[];withdrawOnly?:boolean;onMutate:SbTransitionMutate}){
  const [rows,setRows]=useState<Row[]>([]),[draft,setDraft]=useState<Draft|null>(null),[selected,setSelected]=useState<string[]>([])
  const [reason,setReason]=useState(''),[error,setError]=useState(''),[pending,setPending]=useState(false)
  const [withdrawId,setWithdrawId]=useState(''),[withdrawQuantity,setWithdrawQuantity]=useState('')
  const [expiredSteps,setExpiredSteps]=useState<string[]>([])
  const scope=useRef(0),sequence=useRef(0)
  const latestRead=useRef(read);latestRead.current=read
  const pinsValid=(pins:ProofPin[])=>pins.every(pin=>{
    const choice=latestRead.current.fundingChoices?.find(row=>row.id===pin.id)
    return choice?.status==='ready'&&choice.lockedInput&&choice.validUntil===pin.validUntil
      &&Math.min(choice.visibilityDeadline??0,pin.deadline)>Date.now()&&JSON.stringify(choice.lockedInput)===pin.input
  })
  const expiredFor=(value:Draft)=>{
    const expired=new Set((value.proofPins??[]).filter(pin=>!pinsValid([pin])).map(pin=>pin.stepId))
    for(let changed=true;changed;){changed=false
      for(const step of value.steps)if(!expired.has(step.stepId)&&step.dependsOnStepIds.some(id=>expired.has(id))){
        expired.add(step.stepId);changed=true
      }
    }
    return [...expired]
  }
  const selectedProofIdentity=JSON.stringify([...new Set([...rows.filter(row=>row.kind==='release'&&row.profitChoice).map(row=>row.profitChoice),
    ...(draft?.proofPins??[]).map(pin=>pin.id)])].map(id=>{
    const proof=read.fundingChoices?.find(proof=>proof.id===id)
    return {id,status:proof?.status,deadline:proof?.visibilityDeadline,input:proof?.lockedInput}
  }))
  useEffect(()=>{++scope.current;setRows([]);setDraft(null);setSelected([]);setReason('');setError('');setPending(false)
    setWithdrawId('');setWithdrawQuantity('');setExpiredSteps([]);return()=>{++scope.current}
  },[read.principalId,read.accountId,read.snapshotVersion,read.sliceVersion,read.roleVersion,read.policyVersion,read.planHeadVersion])
  useEffect(()=>{
    const selectedRows=JSON.parse(selectedProofIdentity) as Array<{id:string;status?:string;deadline?:number;input?:unknown}>
    setExpiredSteps([])
    if(!selectedRows.length)return
    let timer:ReturnType<typeof setTimeout>|undefined
    const check=()=>{
      const expired=draft?expiredFor(draft):[]
      if(expired.length){
        setExpiredSteps(expired);setSelected(old=>old.filter(id=>!expired.includes(id)))
        if(draft!.steps.length&&draft!.steps.every(step=>expired.includes(step.stepId)))setDraft(null)
        setError('部分获利步骤证据已失效；无关步骤与选择保留，请重新核验失效步骤')
      }
      const future=[...selectedRows.map(row=>row.status==='ready'&&row.input?(row.deadline??0)-Date.now():0),
        ...(draft?.proofPins??[]).map(pin=>pin.deadline-Date.now())].filter(value=>value>0)
      if(future.length){timer=setTimeout(check,Math.min(...future,2147483647));return}
      // An unrelated withdrawal or in-flight response does not depend on these proofs.
      setError('所选获利证据已失效，原编辑步骤保留，请重新核验证据')
    }
    check();return()=>clearTimeout(timer)
  },[selectedProofIdentity,draft?.id])
  const locked=readonly||busy||pending
  const policy=read.policy,definition=policy?.policy
  const destinationAccounts=directory?.principalId===read.principalId?directory.workspaces.flatMap(group=>
    group.accounts.filter(account=>account.accountId!==read.accountId).map(account=>({...account,workbench:group.workbench}))):[]
  const runBindings=[...(definition?.runFundingBindings??[]).map(binding=>({...binding,
    batchRef:policy?.fundingBatches.find(batch=>batch.batchLocalId===binding.batchLocalId)?.batchRef,label:binding.batchLocalId})),
    ...(definition?.importedFundingBindings??[]).map(binding=>({...binding,batchRef:binding.fundingBatchRef,
      label:`来源账户 ${binding.fundingBatchRef.sourceAccountId}`}))]
    .filter(binding=>binding.batchRef?.principalId===read.principalId)
  const choices=(definition?.scope??[]).flatMap(scopeRow=>(definition?.releaseRules??[])
    .filter(rule=>rule.holdingIds.includes(scopeRow.holdingId)).map(rule=>{
      const holding=read.current.holdings?.find(row=>row.holdingId===scopeRow.holdingId)
      return {value:JSON.stringify([scopeRow.holdingId,scopeRow.roleId,rule.ruleId]),scope:scopeRow,rule,holding,
        label:`${holding?.symbol??scopeRow.holdingId} · ${scopeRow.roleId?`过渡角色 ${scopeRow.roleId}`:'未接管余量'} · ${rule.ruleId}`}
    }))
  const currentProofs=(read.fundingChoices??[]).filter(row=>row.kind==='profit_release'
    &&row.versions.snapshotVersion===read.snapshotVersion&&row.versions.sliceVersion===read.sliceVersion
    &&row.versions.roleVersion===read.roleVersion&&row.versions.policyVersion===read.policyVersion
    &&row.versions.planHeadVersion===read.planHeadVersion)
  const proofFor=(row:Row)=>currentProofs.find(choice=>choice.id===row.profitChoice&&choice.status==='ready'
    &&choice.lockedInput&&(choice.visibilityDeadline??0)>Date.now())
  const readyRun=!!run?.contextHash&&run.status==='succeeded'&&!run.decisionStatus
  const runChoices=[...runs,...(readyRun&&run?.instanceId&&!runs.some(row=>row.runId===run.id&&row.instanceId===run.instanceId)
    ?[{runId:run.id,instanceId:run.instanceId,strategyKey:run.strategyKey,completedAt:run.completedAt,expiresAt:run.expiresAt}]:[])]
    .filter(row=>row.expiresAt!==null&&Date.parse(row.expiresAt)>Date.parse(read.fundingChoicesEvaluatedAt??''))
  const runKey=(row:SbCoordinationRun)=>JSON.stringify([row.instanceId,row.runId])
  const rowRun=(row:Row)=>runChoices.find(candidate=>runKey(candidate)===row.runSource)
  const change=(id:string,patch:Partial<Row>)=>{setRows(old=>old.map(row=>row.id===id?{...row,...patch}:row));setDraft(null);setSelected([]);setError('')}
  const add=()=>{setRows(old=>[...old,{id:`ui-step-${++sequence.current}`,kind:'funding_intent',source:'',quantity:'',amount:'',
    target:'permanent_portfolio',workbench:'alipay',targetAccount:'',batch:'',binding:'',dependencies:[],profitChoice:'',
    runSource:readyRun&&run?.instanceId?JSON.stringify([run.instanceId,run.id]):''}]);setDraft(null);setSelected([])}
  const perform=async(work:()=>Promise<void>)=>{const generation=scope.current;setPending(true);setError('')
    try{await work()}catch(cause){if(generation===scope.current)setError(cause instanceof Error?cause.message:'操作未完成')}
    finally{if(generation===scope.current)setPending(false)}
  }
  const preview=async(suggested?:SbTransitionSelection[])=>{
    if(!policy)throw Error('请先确认账户过渡政策')
    const generation=scope.current,selection:SbTransitionSelection[]=[],proofPins:ProofPin[]=[]
    const stepIds=new Map(rows.map(row=>[row.id,proofFor(row)?.lockedInput?.stepId??row.id]))
    if(new Set(stepIds.values()).size!==rows.length)throw Error('同一获利证据步骤不能重复选入')
    if(suggested){
      selection.push(...suggested)
      for(const step of suggested)if(step.kind==='release'&&step.reasonType==='profit_release'){
        const proof=currentProofs.find(choice=>JSON.stringify(choice.lockedInput)===JSON.stringify(step))
        if(!proof?.lockedInput||proof.status!=='ready'||(proof.visibilityDeadline??0)<=Date.now())throw Error('所选获利证据已失效，请重新读取下一步')
        proofPins.push({id:proof.id,stepId:step.stepId,deadline:proof.visibilityDeadline!,validUntil:proof.validUntil,input:JSON.stringify(step)})
      }
    }
    for(const row of suggested?[]:rows){
      if(row.kind==='release'){
        const choice=choices.find(choice=>choice.value===row.source)
        if(!choice?.holding)throw Error('请选择当前政策允许的持仓与释放规则')
        if(choice.rule.reasonType==='profit_release'){
          const proof=proofFor(row),input=proof?.lockedInput
          if(!proof||!input||input.holdingId!==choice.holding.holdingId||input.ruleId!==choice.rule.ruleId
            ||input.scope.kind==='transition_role'&&input.scope.roleId!==choice.scope.roleId
            ||input.scope.kind==='unmanaged_residual'&&choice.scope.roleId!==null)
            throw Error('请选择当前持仓与范围的有效获利证据')
          proofPins.push({id:proof.id,stepId:input.stepId,deadline:proof.visibilityDeadline!,validUntil:proof.validUntil,input:JSON.stringify(input)})
          selection.push(input);continue
        }
        const quantity=positive(row.quantity)
        const batch=row.batch?policy.fundingBatches.find(batch=>batch.batchLocalId===row.batch)?.batchRef:null
        if(row.batch&&!batch)throw Error('所选资金批次已变化，请重新读取')
        selection.push({kind:'release',stepId:row.id,holdingId:choice.holding.holdingId,expectedHoldingVersion:choice.holding.version,
          scope:choice.scope.roleId?{kind:'transition_role',roleId:choice.scope.roleId,roleVersion:read.roleVersion,quantity}
            :{kind:'unmanaged_residual',quantity},ruleId:choice.rule.ruleId,quantity,limitPrice:choice.rule.limitPrice,
          reasonType:choice.rule.reasonType,fundingBatchRef:batch??null})
      }else if(row.kind==='qualified_run'){
        const source=rowRun(row)
        if(!source)throw Error('请选择本账户完整可核验且尚未接受的有效建议')
        const result=await sbWorkflowService.run(read.accountId,source.instanceId,source.runId)
        if(generation!==scope.current)return
        const selectedRun=result.run
        if(!selectedRun||result.stale||selectedRun.id!==source.runId||selectedRun.instanceId!==source.instanceId||!selectedRun.contextHash
          ||selectedRun.status!=='succeeded'||selectedRun.decisionStatus||!selectedRun.expiresAt)
          throw Error('所选运行已变化，请重新读取本账户建议')
        const binding=runBindings.find(binding=>binding.bindingId===row.binding&&binding.instanceId===source.instanceId)
        if(!binding?.batchRef)throw Error('请选当前策略仓已确认的资金绑定')
        selection.push({kind:'qualified_run',stepId:row.id,dependsOnStepIds:row.dependencies.map(id=>stepIds.get(id)??id),instanceId:source.instanceId,runId:source.runId,
          runSha256:await platformSha256(selectedRun),bindingId:binding.bindingId,fundingBatchRef:binding.batchRef})
      }else if(row.kind==='funding_intent')selection.push({kind:row.kind,stepId:row.id,dependsOnStepIds:row.dependencies.map(id=>stepIds.get(id)??id),
        targetBudgetKey:row.target,amount:platformDecimal(row.amount),currency:read.currency??''})
      else{
        if(row.targetAccount&&!destinationAccounts.some(account=>account.accountId===row.targetAccount&&account.workbench===row.workbench))
          throw Error('目标账户已不在当前授权工作台内，请重新选择或保留待定')
        selection.push({kind:row.kind,stepId:row.id,dependsOnStepIds:row.dependencies.map(id=>stepIds.get(id)??id),targetAccountId:row.targetAccount||null,
          targetWorkbench:row.workbench,amount:platformDecimal(row.amount),currency:read.currency??''})
      }
    }
    if(!selection.length)throw Error('请至少添加一个步骤')
    if(!pinsValid(proofPins))throw Error('所选获利证据已失效，请重新核验；原步骤保留')
    if(generation!==scope.current)return
    const result=await onMutate('previewTransitionPlan',{intent:'propose',expectedPlanHeadVersion:read.planHeadVersion,
      policyId:policy.id,policyVersion:policy.version,supersedesPlanId:read.planHeadId,selection})
    if(generation!==scope.current||!result)return
    if(!result.draft||!result.steps)throw Error('服务没有返回完整的计划预览')
    const nextDraft:Draft={id:result.draft.id,steps:result.steps,expiresAt:definition?.validUntil??null,effects:result.effects??{},proofPins,
      comparison:result.comparison}
    const expired=expiredFor(nextDraft)
    setSelected([]);setExpiredSteps(expired)
    if(nextDraft.steps.length&&nextDraft.steps.every(step=>expired.includes(step.stepId))){
      setDraft(null);throw Error('所选获利证据已失效，请重新核验；原步骤保留')
    }
    setDraft(nextDraft)
    if(expired.length)setError('部分获利步骤证据已失效；无关步骤与选择保留，请重新核验失效步骤')
  }
  const withdraw=async()=>{
    const obligation=read.obligations.find(row=>row.id===withdrawId)
    if(!obligation)throw Error('请选择需要撤回的义务')
    if(!reason.trim())throw Error('请填写本次决定原因')
    const generation=scope.current,withdrawals=[{obligationId:obligation.id,expectedVersion:obligation.version,quantity:positive(withdrawQuantity)}]
    const result=await onMutate('previewTransitionPlan',{intent:'withdraw_unsubmitted',expectedPlanHeadVersion:read.planHeadVersion,withdrawals,reason:reason.trim()})
    if(generation!==scope.current||!result)return
    if(!result.draft)throw Error('服务没有返回撤回预览')
    setDraft({id:result.draft.id,steps:[],expiresAt:null,effects:result.effects??{},withdrawals});setSelected([])
  }
  const decide=async(decision:'accept_subset'|'reject'|'withdraw_unsubmitted')=>{
    if(!draft||!reason.trim())throw Error('请填写本次决定原因')
    const expired=expiredFor(draft)
    if(decision==='accept_subset'&&selected.some(id=>expired.includes(id))){
      setExpiredSteps(expired);setSelected(old=>old.filter(id=>!expired.includes(id)))
      throw Error('所选步骤依赖的获利证据已失效，请重新核验；无关步骤保留')
    }
    const generation=scope.current
    const result=await onMutate('decideTransitionPlan',{draftId:draft.id,decision,
      selectedStepIds:decision==='accept_subset'?selected:[],withdrawals:decision==='withdraw_unsubmitted'?draft.withdrawals??[]:[],reason:reason.trim()},true)
    if(generation!==scope.current||!result)return
    setDraft(null);setRows([]);setSelected([]);setWithdrawId('');setWithdrawQuantity('')
  }
  const missingDependencies=draft?.steps.filter(step=>selected.includes(step.stepId))
    .flatMap(step=>step.dependsOnStepIds.filter(id=>!selected.includes(id)))??[]
  const fundingDescription=(choice:Extract<SbTransitionSelection,{kind:'funding_intent'}>,comparison:SbTransitionRead['comparison'])=>{
    const row=choice.comparisonRef?comparison?.rows.find(row=>row.id===choice.comparisonRef!.rowId):null
    const bucket=row?.bucket?` · ${({cash:'现金',gold:'黄金',bond:'债券',equity:'权益'})[row.bucket]}`:''
    return `${names[choice.targetBudgetKey]??choice.targetBudgetKey}${bucket} · ${choice.amount??'金额待定'} ${choice.currency}`
      +(choice.comparisonRef?` · 当前 ${row?.currentAmount??'待核'} / 目标 ${row?.targetAmount??'待核'} / 差额 ${row?.differenceAmount??'待核'}`
        +` · 快照 ${row?.source.snapshotId??'未知'} · 估值 ${row?.source.valuationAsOf??'未知'} · 来源 ${choice.comparisonRef.basisSha256}`:' · 用户自定非占用意向')
  }
  return <section className="sb-transition-editor" data-testid="sb-transition-editor" aria-label="编辑过渡计划">
    {error&&<Alert type="error" message={error}/>}
    {!policy&&<p>尚未确认账户过渡政策。</p>}
    {policy&&!draft&&!withdrawOnly&&<>
      {!!read.nextActions?.length&&<div data-testid="sb-transition-next-actions">
        <h4>按当前账户准备下一步</h4>
        {read.nextActions.map(action=><div key={action.id}>
          <span>{action.label}</span>{' '}
          {action.selection?.kind==='funding_intent'&&<p>{fundingDescription(action.selection,read.comparison)}</p>}
          <Tag>{action.readiness==='ready'?'可预览核对':action.readiness==='conditional'?'条件待核':'尚不满足'}</Tag>
          {action.selection&&<Button size="small" disabled={locked} aria-label={`预览下一步 ${action.id}`}
            onClick={()=>void perform(()=>preview([action.selection!]))}>采用并预览</Button>}
          {!!action.blockers.length&&<p>{action.blockers.join('、')}</p>}
        </div>)}
      </div>}
      {rows.map((row,index)=><div className="sb-plan-leg" key={row.id} data-testid="sb-transition-edit-step">
        <div className="sb-toolbar"><strong>步骤 {index+1}</strong><Tooltip title="移除此步骤"><Button icon={<DeleteOutlined/>}
          aria-label={`移除步骤 ${index+1}`} disabled={locked} onClick={()=>{setRows(old=>old.filter(item=>item.id!==row.id)
            .map(item=>({...item,dependencies:item.dependencies.filter(id=>id!==row.id)})));setError('')}}/></Tooltip></div>
        <div className="sb-transition-fields">
          <label>步骤类型<Select aria-label={`步骤 ${index+1} 类型`} value={row.kind} disabled={locked}
            options={['release','funding_intent','transfer_intent','qualified_run'].map(value=>({value,label:names[value],
              disabled:value==='qualified_run'&&!runChoices.length}))}
            onChange={kind=>change(row.id,{kind:kind as Row['kind'],profitChoice:'',dependencies:kind==='release'?[]:row.dependencies})}/></label>
          {row.kind==='release'&&<>
            <label>持仓与释放规则<Select aria-label={`步骤 ${index+1} 释放规则`} value={row.source||undefined} disabled={locked}
              options={choices.map(({value,label})=>({value,label}))} onChange={source=>change(row.id,{source,batch:'',profitChoice:''})}/></label>
            <label>释放数量<Input aria-label={`步骤 ${index+1} 释放数量`} value={row.quantity} inputMode="decimal" disabled={locked}
              onChange={event=>change(row.id,{quantity:event.target.value,profitChoice:''})}/></label>
            <label>到账资金批次<Select aria-label={`步骤 ${index+1} 资金批次`} value={row.batch||undefined} allowClear disabled={locked}
              options={definition?.fundingBatches.filter(batch=>batch.releaseRuleId===choices.find(choice=>choice.value===row.source)?.rule.ruleId)
                .map(batch=>({value:batch.batchLocalId,label:`${batch.batchLocalId} · ${batch.purposeId}`}))}
              onChange={batch=>change(row.id,{batch:batch??'',profitChoice:''})}/></label>
            {choices.find(choice=>choice.value===row.source)?.rule.reasonType==='profit_release'&&<label>获利份额证据
              <Select aria-label={`步骤 ${index+1} 获利证据`} value={row.profitChoice||undefined} disabled={locked} allowClear
                options={currentProofs.filter(proof=>{const choice=choices.find(item=>item.value===row.source)
                  const input=proof.lockedInput
                  return proof.holdingId===choice?.holding?.holdingId&&proof.ruleId===choice.rule.ruleId
                    &&(!input||(input.scope.kind==='unmanaged_residual'?choice?.scope.roleId===null:input.scope.roleId===choice?.scope.roleId))})
                  .map(proof=>({value:proof.id,label:proof.label+(proof.status==='pending'?' · '+proof.blockers.join('、'):''),
                    disabled:proof.status!=='ready'||(proof.visibilityDeadline??0)<=Date.now()}))}
                onChange={id=>{
                  const proof=currentProofs.find(item=>item.id===id),input=proof?.lockedInput
                  const batch=input?.fundingBatchRef
                  const local=policy?.fundingBatches.find(item=>batch&&item.batchRef.principalId===batch.principalId
                    &&item.batchRef.sourceAccountId===batch.sourceAccountId&&item.batchRef.fundingBatchId===batch.fundingBatchId)
                  change(row.id,{profitChoice:id??'',...(input?{quantity:input.quantity,batch:local?.batchLocalId??''}:{})})
                }}/>
            </label>}
          </>}
          {row.kind==='funding_intent'&&<label>目标策略<Select aria-label={`步骤 ${index+1} 目标策略`} value={row.target} disabled={locked}
            options={Object.entries(names).filter(([key])=>!['release','funding_intent','transfer_intent','qualified_run'].includes(key))
              .map(([value,label])=>({value,label}))} onChange={target=>change(row.id,{target})}/></label>}
          {row.kind==='transfer_intent'&&<>
            <label>目标工作台<Select aria-label={`步骤 ${index+1} 目标工作台`} value={row.workbench} disabled={locked}
              options={[{value:'alipay',label:'支付宝'},{value:'tonghuashun',label:'同花顺'},{value:'hk_us',label:'港美股'}]}
              onChange={workbench=>change(row.id,{workbench,targetAccount:''})}/></label>
            <label>目标账户（未知可留空）<Select aria-label={`步骤 ${index+1} 目标账户`} value={row.targetAccount||undefined} disabled={locked}
              allowClear placeholder="目标账户待定" options={destinationAccounts.filter(account=>account.workbench===row.workbench)
                .map(account=>({value:account.accountId,label:`${account.accountId} · ${account.currency??'币种未知'}`}))}
              onChange={targetAccount=>change(row.id,{targetAccount:targetAccount??''})}/></label>
          </>}
          {['funding_intent','transfer_intent'].includes(row.kind)&&<label>意向金额 · {read.currency??'币种待核'}<Input aria-label={`步骤 ${index+1} 意向金额`}
            value={row.amount} inputMode="decimal" disabled={locked} placeholder="待定可留空" onChange={event=>change(row.id,{amount:event.target.value})}/></label>}
          {row.kind==='qualified_run'&&<>
            <label>账户策略运行<Select aria-label={`步骤 ${index+1} 策略运行`} value={row.runSource||undefined} disabled={locked}
              options={runChoices.map(source=>({value:runKey(source),label:`${names[source.strategyKey]??source.strategyKey} · ${source.instanceId} · ${source.runId}`}))}
              onChange={runSource=>change(row.id,{runSource,binding:''})}/></label>
            <label>所选运行的资金绑定<Select aria-label={`步骤 ${index+1} 运行资金绑定`} value={row.binding||undefined}
              disabled={locked||!rowRun(row)} options={runBindings.filter(binding=>binding.instanceId===rowRun(row)?.instanceId)
                .map(binding=>({value:binding.bindingId,label:`${binding.bindingId} · ${binding.label}`}))}
              onChange={binding=>change(row.id,{binding})}/></label>
          </>}
          {row.kind!=='release'&&<label>依赖步骤<Select aria-label={`步骤 ${index+1} 依赖步骤`} mode="multiple" value={row.dependencies} disabled={locked}
            options={rows.slice(0,index).map((item,i)=>({value:item.id,label:`步骤 ${i+1} · ${names[item.kind]}`}))}
            onChange={dependencies=>change(row.id,{dependencies})}/></label>}
        </div>
        {proofFor(row)&&<Descriptions size="small" column={{xs:1,md:3}} data-testid="sb-profit-evidence-summary" items={[
          {key:'quantity',label:'锁定份额',children:proofFor(row)!.summary.quantity},
          {key:'cost',label:'购入本金',children:proofFor(row)!.summary.costAmount},
          {key:'buy-fee',label:'购入费用',children:proofFor(row)!.summary.buyFeeAmount},
          {key:'price',label:'卖价下界',children:proofFor(row)!.summary.limitPrice},
          {key:'sell-fee',label:'卖费 / 税费',children:`${proofFor(row)!.summary.fee??'未知'} / ${proofFor(row)!.summary.tax??'未知'}`},
          {key:'dividend',label:'可加分红',children:proofFor(row)!.summary.dividendAmount},
          {key:'profit',label:'净利润下界',children:`${proofFor(row)!.summary.netProfitLowerBound??'待核'} ${proofFor(row)!.summary.currency}`},
          {key:'until',label:'有效至',children:proofFor(row)!.validUntil},
        ]}/>}
      </div>)}
      <Space wrap><Button icon={<PlusOutlined/>} aria-label="添加过渡步骤" disabled={locked} onClick={add}>添加过渡步骤</Button>
        <Button type="primary" disabled={locked||!rows.length} onClick={()=>void perform(()=>preview())}>预览过渡计划</Button></Space>
    </>}
    {!draft&&<div className="sb-transition-withdraw">
      <h4>撤回尚未提交的义务</h4><div className="sb-transition-fields">
        <label>原义务<Select aria-label="待撤回过渡义务" disabled={locked} value={withdrawId||undefined}
          options={read.obligations.filter(row=>!/^0(?:\.0+)?$/.test(row.progress.unsubmittedQuantity))
            .map(row=>({value:row.id,label:`${row.holdingId} · 未提交 ${row.progress.unsubmittedQuantity} · ${row.id}`}))}
          onChange={setWithdrawId}/></label>
        <label>撤回数量<Input aria-label="过渡撤回数量" value={withdrawQuantity} disabled={locked} inputMode="decimal"
          onChange={event=>setWithdrawQuantity(event.target.value)}/></label>
      </div><Button disabled={locked||!withdrawId} onClick={()=>void perform(withdraw)}>预览未提交撤回</Button>
    </div>}
    <label className="sb-transition-reason">本次决定原因<Input.TextArea aria-label="过渡计划决定原因" value={reason} disabled={locked}
      maxLength={4096} autoSize={{minRows:2,maxRows:4}} onChange={event=>setReason(event.target.value)}/></label>
    {draft&&<div data-testid="sb-transition-plan-preview">
      <Descriptions size="small" column={1} items={[
        {key:'id',label:'预览编号',children:draft.id},{key:'until',label:'有效至',children:draft.expiresAt??'确认时重新核对原义务'},
        ...Object.entries(draft.effects).map(([key,value])=>({key,label:({bankBalanceChange:'银行余额变更',holdingQuantityChange:'持仓数量变更',reservedQuantity:'本次预览预留'} as Record<string,string>)[key]??key,children:String(value)})),
      ]}/>
      {draft.withdrawals?<Table size="small" rowKey="obligationId" pagination={false} scroll={{x:500}} dataSource={draft.withdrawals}
        columns={[{title:'原义务',dataIndex:'obligationId'},{title:'预期版本',dataIndex:'expectedVersion'},{title:'撤回未提交数量',dataIndex:'quantity'}]}/>
        :<Table size="small" rowKey="stepId" pagination={false} scroll={{x:600}} dataSource={draft.steps} columns={[
          {title:'选入',render:(_,step)=><Checkbox aria-label={`选入 ${step.stepId}`} disabled={locked||step.readiness!=='ready'||expiredSteps.includes(step.stepId)}
            checked={selected.includes(step.stepId)} onChange={event=>setSelected(old=>event.target.checked?[...old,step.stepId]:old.filter(id=>id!==step.stepId))}/>},
          {title:'步骤',render:(_,step)=>`${step.stepId} · ${names[step.selection.kind]}`},
          {title:'内容',render:(_,step)=>{
            const choice=step.selection
            if(choice.kind==='release')return `${read.current.holdings?.find(row=>row.holdingId===choice.holdingId)?.symbol??choice.holdingId} · ${choice.quantity}份 · ${choice.limitPrice===null?'限价待定':`限价 ${choice.limitPrice}`} · ${choice.scope.kind==='transition_role'?choice.scope.roleId:'未接管余量'}`
            if(choice.kind==='funding_intent')return fundingDescription(choice,draft.comparison)
            if(choice.kind==='transfer_intent')return `${({alipay:'支付宝',tonghuashun:'同花顺',hk_us:'港美股'})[choice.targetWorkbench]} · ${choice.targetAccountId??'账户待定'} · ${choice.amount??'金额待定'} ${choice.currency} → ${step.transferTarget?.currency??'目的币种待核'}`
            return `${choice.instanceId} · 运行 ${choice.runId} · 绑定 ${choice.bindingId}`
          }},
          {title:'准备度',render:(_,step)=><Tag>{expiredSteps.includes(step.stepId)?'证据已失效':step.readiness==='ready'?'本次条件满足':'尚不满足'}</Tag>},
          {title:'依赖 / 待补',render:(_,step)=>[...step.dependsOnStepIds,...step.blockers].join('、')||'无'},
        ]}/>}
      {!!missingDependencies.length&&<Alert type="warning" message={`还需显式选入依赖：${[...new Set(missingDependencies)].join('、')}`}/>}
      <Space wrap><Button disabled={locked} onClick={()=>{setDraft(null);setSelected([])}}>取消，不生效</Button>
        <Button disabled={locked||!reason.trim()} onClick={()=>void perform(()=>decide('reject'))}>记录拒绝</Button>
        <Button type="primary" loading={pending} disabled={locked||!reason.trim()||(!draft.withdrawals&&(!selected.length||!!missingDependencies.length))}
          onClick={()=>void perform(()=>decide(draft.withdrawals?'withdraw_unsubmitted':'accept_subset'))}>
          {draft.withdrawals?'确认撤回未提交义务':'确认所选过渡步骤'}</Button></Space>
    </div>}
  </section>
}
