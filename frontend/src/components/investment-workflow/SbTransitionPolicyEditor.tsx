import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Collapse, Input, InputNumber, Select, Space, Tooltip } from 'antd'
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { parsePlatformJson, platformDecimal, type SbRoleRow, type SbTransitionPolicy, type SbTransitionRead,
  type SbTransitionSource, type SbTransitionTarget } from '../../services/platformWorkflowService'
import { SbTransitionHistoryView } from './SbTransitionHistoryView'
import type { SbTransitionMutate } from './SbTransitionPlanEditor'
import { SbAccountCandidateView } from './SbAccountCandidateView'
import { projectCandidate } from './sbAccountCandidate'

const strategies=[{value:'permanent_portfolio',label:'永久组合'},{value:'industry_etf_rotation_cn',label:'A股ETF轮动'},
  {value:'qqq_us_index_research',label:'QQQ策略'},{value:'dividend_low_vol_cn',label:'红利低波'},
  {value:'equity_leader_policy_cycle_cn',label:'龙头个股'}]
const sourceFields=[['sourceRef','来源引用'],['sourceSha256','来源SHA-256'],['rowId','来源行编号'],['asOf','来源事实时点']] as const
const arrays=['templateRefs','releaseRules','directives','revokedDirectiveIds','fundingBatches','runFundingBindings','importedFundingBindings','fundingBindingReleases','rules'] as const
const arrayLabels={templateRefs:'采用的参考规则',releaseRules:'存量释放规则',fundingBatches:'资金批次与用途',
  directives:'退出与暂停指令',revokedDirectiveIds:'明确撤销的指令编号',
  runFundingBindings:'策略运行资金绑定',importedFundingBindings:'跨账户到账资金绑定',
  fundingBindingReleases:'解除绑定与独立资金来源',rules:'冷静期与资金限额'}
const empty=():SbTransitionPolicy=>({schemaVersion:'fams.transition-policy.v1',mode:'transition',selectedStage:null,
  effectiveFrom:'',validUntil:'',sourceRef:'',sourceSha256:'',rowId:'',asOf:'',cashBufferAmount:null,completionTolerance:null,
  scope:[],targets:[],templateRefs:[],releaseRules:[],fundingBatches:[],runFundingBindings:[],rules:[]})
function initial(read:SbTransitionRead){
  const policy=structuredClone(read.policy?.policy??empty())
  policy.fundingBatches=policy.fundingBatches.map(row=>({...row,existingBatchRef:
    read.policy?.fundingBatches.find(batch=>batch.batchLocalId===row.batchLocalId)?.batchRef??row.existingBatchRef}))
  policy.fundingBindingReleases=[]
  policy.directives=[]
  policy.revokedDirectiveIds=[]
  return policy
}
function SourceFields({value,disabled,onChange}:{value:SbTransitionSource;disabled:boolean;onChange:(patch:Partial<SbTransitionSource>)=>void}){
  return <div className="sb-transition-fields">{sourceFields.map(([key,label])=><label key={key}>{label}
    <Input aria-label={`过渡政策${label}`} value={value[key]} disabled={disabled} autoComplete="off"
      placeholder={key==='asOf'?'2026-11-29T07:00:00+08:00':undefined} onChange={event=>onChange({[key]:event.target.value})}/>
  </label>)}</div>
}
export function SbTransitionPolicyEditor({read,roleRows,readonly,busy,onMutate,contextRevision,snapshotId}:{read:SbTransitionRead;roleRows:SbRoleRow[];
  contextRevision:number;snapshotId:string|null;
  readonly:boolean;busy:boolean;onMutate:SbTransitionMutate}){
  const [policy,setPolicy]=useState(()=>initial(read)),[json,setJson]=useState<Record<string,string>>({})
  const [draft,setDraft]=useState<{id:string;policy:SbTransitionPolicy}|null>(null)
  const [error,setError]=useState(''),[pending,setPending]=useState(false),generation=useRef(0)
  const [fundingChoice,setFundingChoice]=useState<string|null>(null)
  const [beforeAdopt,setBeforeAdopt]=useState<SbTransitionPolicy|null>(null)
  useEffect(()=>{
    ++generation.current;const value=initial(read);setPolicy(value)
    setJson(Object.fromEntries(arrays.map(key=>[key,JSON.stringify(value[key]??[],null,2)])))
    setDraft(null);setError('');setPending(false);setFundingChoice(null);setBeforeAdopt(null);return()=>{++generation.current}
  },[read.principalId,read.accountId,contextRevision,snapshotId,read.modeVersion,read.policyVersion,read.snapshotVersion,read.sliceVersion,read.roleVersion,
    read.planHeadVersion,read.obligationSetVersion,read.current.sourceSetSha256])
  const locked=readonly||busy||pending
  const patch=(value:Partial<SbTransitionPolicy>)=>{setPolicy(old=>({...old,...value}));setDraft(null);setError('');setBeforeAdopt(null)}
  const scopeChoices=(read.current.holdings??[]).flatMap(holding=>[
    {value:JSON.stringify([holding.holdingId,null]),label:`${holding.symbol} · 未接管余量`},
    ...roleRows.filter(role=>role.holdingId===holding.holdingId&&role.managedSliceId===null)
      .map(role=>({value:JSON.stringify([holding.holdingId,role.roleId]),label:`${holding.symbol} · ${role.role==='swing'?'波动':'核心/待定'} · ${role.roleId}`})),
  ])
  const perform=async(work:()=>Promise<void>)=>{
    const epoch=generation.current;setPending(true);setError('')
    try{await work()}catch(cause){if(epoch===generation.current)setError(cause instanceof Error?cause.message:'操作未完成')}
    finally{if(epoch===generation.current)setPending(false)}
  }
  const preview=async()=>{
    const epoch=generation.current,sections:Record<string,unknown>={}
    for(const key of arrays){const value=parsePlatformJson(json[key]??'[]');if(!Array.isArray(value))throw Error(`${arrayLabels[key]}必须为数组`);sections[key]=value}
    const submitted={...policy,...sections,selectedStage:policy.selectedStage?.trim()||null,
      cashBufferAmount:platformDecimal(policy.cashBufferAmount??''),completionTolerance:platformDecimal(policy.completionTolerance??''),
      targets:policy.targets.map(row=>({...row,amount:platformDecimal(row.amount??'')}))}
    const result=await onMutate('previewTransitionPolicy',{expectedModeVersion:read.modeVersion,
      expectedTransitionPolicyVersion:read.policyVersion,policy:submitted})
    if(epoch!==generation.current||!result)return
    const payload=result.draft?.payload as {policy?:SbTransitionPolicy}|undefined
    if(result.draft?.kind!=='previewTransitionPolicy'||!payload?.policy)throw Error('服务没有返回完整的政策预览')
    setDraft({id:result.draft.id,policy:payload.policy})
  }
  const target=(index:number,update:Partial<SbTransitionTarget>)=>patch({targets:policy.targets.map((row,i)=>i===index?{...row,...update}:row)})
  return <section data-testid="sb-transition-policy-editor" aria-label="编辑账户过渡政策" className="sb-transition-editor">
    <SbAccountCandidateView read={read} currentPolicy={policy} contextRevision={contextRevision} snapshotId={snapshotId} locked={locked||!!draft}
      canUndo={beforeAdopt!==null} onUndo={()=>{if(beforeAdopt){setPolicy(beforeAdopt);setBeforeAdopt(null);setDraft(null)}}}
      onAdopt={(candidate,terminal)=>{const next=projectCandidate(candidate,policy,read,contextRevision,snapshotId,terminal)
        setBeforeAdopt(structuredClone(policy));setPolicy(next);setDraft(null);setError('')}}/>
    {error&&<Alert type="error" message={error}/>}
    {!draft?<>
      <div className="sb-transition-fields">
        <label>账户管理模式<Select aria-label="过渡政策管理模式" disabled={locked} value={policy.mode}
          options={[{value:'transition',label:'过渡管理'},{value:'target_operating',label:'目标运行（须满足完成条件）'}]}
          onChange={mode=>patch({mode})}/></label>
        <label>当前实施安排<Input aria-label="过渡政策实施安排" value={policy.selectedStage??''} disabled={locked}
          onChange={event=>patch({selectedStage:event.target.value||null})}/></label>
        <label>生效时间<Input aria-label="过渡政策生效时间" value={policy.effectiveFrom} disabled={locked}
          placeholder="2026-11-29T07:00:00+08:00" onChange={event=>patch({effectiveFrom:event.target.value})}/></label>
        <label>有效至<Input aria-label="过渡政策有效至" value={policy.validUntil} disabled={locked}
          placeholder="2026-12-31T23:59:59+08:00" onChange={event=>patch({validUntil:event.target.value})}/></label>
        <label>现金缓冲 · {read.currency??'币种待核'}<Input aria-label="过渡政策现金缓冲" value={policy.cashBufferAmount??''} disabled={locked}
          inputMode="decimal" placeholder="未知可留空" onChange={event=>patch({cashBufferAmount:event.target.value||null})}/></label>
        <label>目标完成容差 · {read.currency??'币种待核'}<Input aria-label="过渡政策完成容差" value={policy.completionTolerance??''} disabled={locked}
          inputMode="decimal" placeholder="未知可留空" onChange={event=>patch({completionTolerance:event.target.value||null})}/></label>
      </div>
      <h4>政策依据</h4><SourceFields value={policy} disabled={locked} onChange={patch}/>
      <h4>允许管理的存量范围</h4><Checkbox.Group disabled={locked} options={scopeChoices}
        value={policy.scope.map(row=>JSON.stringify([row.holdingId,row.roleId]))} onChange={values=>patch({scope:values.map(value=>{
          const [holdingId,roleId]=JSON.parse(String(value)) as [string,string|null];return {holdingId,roleId}
        })})}/>
      <h4>实施与最终目标</h4>{policy.targets.map((row,index)=><div key={index} className="sb-plan-leg">
        <div className="sb-toolbar"><strong>目标 {index+1}</strong><Tooltip title="移除此目标"><Button icon={<DeleteOutlined/>}
          aria-label={`移除过渡目标 ${index+1}`} disabled={locked} onClick={()=>patch({targets:policy.targets.filter((_,i)=>i!==index)})}/></Tooltip></div>
        <div className="sb-transition-fields">
          <label>目标层次<Select aria-label={`过渡目标 ${index+1} 层次`} value={row.layer} disabled={locked}
            options={[{value:'implementation',label:'实施目标'},{value:'terminal',label:'最终目标'}]} onChange={layer=>target(index,{layer})}/></label>
          <label>策略<Select aria-label={`过渡目标 ${index+1} 策略`} value={row.budgetKey} disabled={locked} options={strategies}
            onChange={budgetKey=>target(index,{budgetKey})}/></label>
          <label>配置桶<Select<NonNullable<SbTransitionTarget['bucket']>|'strategy'> aria-label={`过渡目标 ${index+1} 配置桶`} value={row.bucket??'strategy'} disabled={locked}
            options={[{value:'strategy',label:'整个策略'},{value:'cash',label:'现金'},{value:'gold',label:'黄金'},
              {value:'bond',label:'债券'},{value:'equity',label:'权益'}]} onChange={bucket=>target(index,{bucket:bucket==='strategy'?null:bucket})}/></label>
          <label>金额<Input aria-label={`过渡目标 ${index+1} 金额`} value={row.amount??''} disabled={locked} inputMode="decimal"
            placeholder="待定可留空" onChange={event=>target(index,{amount:event.target.value||null})}/></label>
          <label>币种<Select aria-label={`过渡目标 ${index+1} 币种`} value={row.currency} disabled={locked}
            options={['CNY','HKD','USD'].map(value=>({value,label:value}))} onChange={currency=>target(index,{currency})}/></label>
          <label>权重 %<InputNumber aria-label={`过渡目标 ${index+1} 权重`} value={row.weightPercent} disabled={locked} min={0} max={100}
            onChange={weightPercent=>target(index,{weightPercent})}/></label>
          <label>分配优先级<InputNumber aria-label={`过渡目标 ${index+1} 优先级`} value={row.priority} disabled={locked} min={0} precision={0}
            onChange={priority=>target(index,{priority})}/></label>
        </div>
      </div>)}
      <Button icon={<PlusOutlined/>} aria-label="添加过渡目标" disabled={locked} onClick={()=>patch({targets:[...policy.targets,
        {layer:'implementation',budgetKey:'permanent_portfolio',bucket:null,currency:read.currency??'CNY',amount:null,weightPercent:null,priority:null}]})}>添加目标</Button>
      <div className="sb-transition-fields"><label>建议与资金来源<Select aria-label="建议与资金来源" disabled={locked}
        value={fundingChoice} placeholder="选择当前建议及其原资金来源"
        options={(read.fundingBindingChoices??[]).map(choice=>({value:choice.id,label:choice.label}))}
        onChange={value=>{setFundingChoice(value);setError('');setDraft(null);setBeforeAdopt(null)}}/></label>
        <Button icon={<PlusOutlined/>} aria-label="添加资金绑定" disabled={locked||!fundingChoice} onClick={()=>{
          try{
            const choice=read.fundingBindingChoices?.find(row=>row.id===fundingChoice)
            if(!choice||(choice.visibilityDeadline??0)<=Date.now())throw Error('建议或来源已过期，请刷新后重新选择')
            const rows=parsePlatformJson(json[choice.kind]??'[]')
            if(!Array.isArray(rows)||rows.some(row=>row===null||typeof row!=='object'||Array.isArray(row)))throw Error('原资金绑定格式有误，请先核对')
            const old=rows.find(row=>row.bindingId===choice.binding.bindingId)
            if(old&&JSON.stringify(old)!==JSON.stringify(choice.binding))throw Error('同编号绑定已有不同内容，请核对原历史')
            setJson(values=>({...values,[choice.kind]:JSON.stringify(old?rows:[...rows,choice.binding],null,2)}))
            setFundingChoice(null);setDraft(null);setError('');setBeforeAdopt(null)
          }catch(cause){setError(cause instanceof Error?cause.message:'资金绑定未添加')}
        }}>添加资金绑定</Button>
      </div>
      <Collapse size="small" items={arrays.map(key=>({key,label:arrayLabels[key],children:<Input.TextArea
        aria-label={`过渡政策${arrayLabels[key]}`} value={json[key]??'[]'} disabled={locked} autoSize={{minRows:4,maxRows:14}}
        spellCheck={false} onChange={event=>{setJson(old=>({...old,[key]:event.target.value}));setError('');setBeforeAdopt(null)}}/>}))}/>
      <Button type="primary" disabled={locked} onClick={()=>void perform(preview)}>预览账户过渡政策</Button>
    </>:<div data-testid="sb-transition-policy-preview">
      <SbTransitionHistoryView detail={{schemaVersion:'fams.transition-history.v1',principalId:read.principalId,accountId:read.accountId,
        kind:'policy',row:{id:draft.id,policy:draft.policy},executionBoundary:read.executionBoundary}}/>
      <Space wrap><Button disabled={locked} onClick={()=>setDraft(null)}>取消政策预览，不生效</Button>
        <Button type="primary" loading={pending} disabled={locked} onClick={()=>void perform(async()=>{
          await onMutate('confirmTransitionPolicy',{draftId:draft.id},true)
        })}>确认账户过渡政策</Button></Space>
    </div>}
  </section>
}
