import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Collapse, Descriptions, Input, Select, Space, Table, Tooltip } from 'antd'
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { parsePlatformJson, platformDecimal, type SbPreparedFacts, type SbTransitionRead, type SbTransitionRealizedCostChoice,
  type SbTransitionSource } from '../../services/platformWorkflowService'
import type { SbTransitionMutate } from './SbTransitionPlanEditor'

type EventKind='submitted'|'fill'|'cancel'|'settled'
type SettlementRow={key:number;settlementPartId:string;fillId:string;quantity:string;gross:string;fee:string;tax:string;net:string}
type EventRow={key:number;eventType:EventKind;obligationId:string;eventId:string;brokerNamespace:string;brokerOrderId:string;
  occurredAt:string;recordedAt:string;quantity:string;externalId:string;gross:string;fee:string;tax:string;net:string;parts:string;
  partsMode:'form'|'json';settlementRows:SettlementRow[];source:SbTransitionSource}
type Payload={snapshot:Record<string,unknown>|null;expectedObligationVersions:Array<{obligationId:string;expectedVersion:number}>;
  coverage:{baselineSnapshotVersion:number;sourceSetSha256:unknown;factCoverage:unknown;originalRows:Record<string,unknown>[];
    transitionRows:Record<string,unknown>[];externalChanges:Record<string,unknown>[]};events:Record<string,unknown>[];
  cashProof:Record<string,unknown>|null;transferParts:Record<string,unknown>[];transferLinks:Record<string,unknown>[];
  transferPartSelections?:string[];
  lotExecutionEvidence:Array<NonNullable<SbTransitionRealizedCostChoice['lockedInput']>>;
  externalSpendEvidence?:Array<{ref:string;sha256:string}>;externalPaymentEvidence?:Array<{ref:string;sha256:string}>}
type Draft={id:string;payload:Payload;progress:Array<Record<string,unknown>>;economicEffect:'snapshot_once'|'none'}
const labels:Record<EventKind,string>={submitted:'外部已提交',fill:'实际成交',cancel:'确证撤余',settled:'结算到账'}
const advancedLabels={originalRows:'原策略订单覆盖',transitionRows:'过渡执行覆盖',externalChanges:'计划外变化',
  cashProof:'现金可用证明',transferParts:'本侧转资分项',transferLinks:'已确认两侧转资关联'}
type AdvancedKey=keyof typeof advancedLabels
const defaults=()=>({originalRows:'[]',transitionRows:'[]',externalChanges:'[]',cashProof:'null',transferParts:'[]',transferLinks:'[]'})
const sourceFields=[['sourceRef','来源引用'],['sourceSha256','来源SHA-256'],['rowId','来源行编号'],['asOf','来源事实时点']] as const
const object=(value:unknown,label:string):Record<string,unknown>=>{
  if(value===null||typeof value!=='object'||Array.isArray(value))throw Error(`${label}必须为对象`)
  return value as Record<string,unknown>
}
const array=(text:string,label:string)=>{
  const value=parsePlatformJson(text)
  if(!Array.isArray(value))throw Error(`${label}必须为数组`)
  return value.map(row=>object(row,label))
}
const uniqueEvidence=(rows:Array<{ref:string;sha256:string}>)=>{
  const result=new Map<string,{ref:string;sha256:string}>()
  for(const row of rows){if(result.has(row.ref)&&result.get(row.ref)!.sha256!==row.sha256)throw Error('所选证据身份冲突，请重新选择');result.set(row.ref,row)}
  return [...result.values()]
}
const money=(text:string)=>{const value=platformDecimal(text);if(value!==null&&!/^\d+(?:\.\d{1,2})?$/.test(value))
  throw Error('金额、费用和税费最多两位小数');return value}
const quantity=(text:string)=>{const value=platformDecimal(text,false)!;if(value==='0')throw Error('数量必须大于零');return value}
const settlementLabels={settlementPartId:'到账分项编号',fillId:'原成交编号',quantity:'数量',gross:'总额',fee:'费用',tax:'税费',net:'净额'} as const
const requiredText=(value:string,label:string)=>{if(!value.trim())throw Error(`请填写${label}`);return value.trim()}
const settlementParts=(row:EventRow)=>{
  if(row.partsMode==='json')return array(row.parts,'到账分项')
  if(!row.settlementRows.length)throw Error('请添加至少一个到账分项')
  const seen=new Set<string>()
  return row.settlementRows.map(part=>{
    const settlementPartId=requiredText(part.settlementPartId,'到账分项编号')
    if(seen.has(settlementPartId))throw Error('到账分项编号不能重复')
    seen.add(settlementPartId)
    const gross=money(part.gross)
    if(gross===null)throw Error('请填写到账分项总额')
    return {settlementPartId,fillId:requiredText(part.fillId,'原成交编号'),quantity:quantity(part.quantity),
      gross,fee:money(part.fee),tax:money(part.tax),net:money(part.net)}
  })
}
export function SbTransitionReconciliationEditor({read,preparedFacts,readonly,busy,onMutate}:{read:SbTransitionRead;
  preparedFacts:SbPreparedFacts|null;readonly:boolean;busy:boolean;onMutate:SbTransitionMutate}){
  const [mode,setMode]=useState<'events'|'snapshot'>('events'),[snapshotJson,setSnapshotJson]=useState('')
  const [rows,setRows]=useState<EventRow[]>([]),[advanced,setAdvanced]=useState(defaults)
  const [holdingsComplete,setHoldingsComplete]=useState(false),[ordersComplete,setOrdersComplete]=useState(false)
  const [coverageSource,setCoverageSource]=useState(''),[draft,setDraft]=useState<Draft|null>(null)
  const [error,setError]=useState(''),[pending,setPending]=useState(false),[receipt,setReceipt]=useState<string|null>(null)
  const [selectedCosts,setSelectedCosts]=useState<string[]>([])
  const [selectedSpends,setSelectedSpends]=useState<string[]>([])
  const [selectedPayments,setSelectedPayments]=useState<string[]>([])
  const [selectedContinuities,setSelectedContinuities]=useState<string[]>([])
  const [selectedTransfers,setSelectedTransfers]=useState<string[]>([])
  const generation=useRef(0),sequence=useRef(0)
  const costIdentity=(read.realizedCostChoices??[]).map(choice=>`${choice.id}:${choice.status}:${choice.visibilityDeadline}`).join('|')
  const spendIdentity=(read.externalSpendChoices??[]).map(choice=>`${choice.id}:${choice.status}:${choice.visibilityDeadline}`).join('|')
  const paymentIdentity=(read.externalPaymentChoices??[]).map(choice=>`${choice.id}:${choice.status}:${choice.visibilityDeadline}`).join('|')
  const continuityIdentity=(read.transferContinuityChoices??[]).map(choice=>`${choice.id}:${choice.visibilityDeadline}`).join('|')
  const transferIdentity=(read.transferChoices??[]).map(choice=>`${choice.id}:${choice.status}:${choice.visibilityDeadline}`).join('|')
  useEffect(()=>{
    ++generation.current;setMode('events');setSnapshotJson('');setRows([]);setAdvanced(defaults());setDraft(null)
    setHoldingsComplete(false);setOrdersComplete(false);setCoverageSource('');setError('');setPending(false);setReceipt(null);setSelectedCosts([]);setSelectedSpends([]);setSelectedPayments([]);setSelectedContinuities([]);setSelectedTransfers([])
    return()=>{++generation.current}
  },[read.principalId,read.accountId,read.snapshotVersion,read.sliceVersion,read.roleVersion,read.obligationSetVersion])
  useEffect(()=>{++generation.current;setSelectedCosts([]);setSelectedSpends([]);setSelectedPayments([]);setSelectedContinuities([]);setSelectedTransfers([]);setDraft(null)},[costIdentity,spendIdentity,paymentIdentity,continuityIdentity,transferIdentity])
  const costs=(read.realizedCostChoices??[]).filter(choice=>choice.versions.snapshotVersion===read.snapshotVersion
    &&choice.versions.sliceVersion===read.sliceVersion&&choice.versions.roleVersion===read.roleVersion
    &&choice.versions.policyVersion===read.policyVersion&&choice.versions.planHeadVersion===read.planHeadVersion
    &&choice.versions.obligationSetVersion===read.obligationSetVersion)
  const selectedProofs=costs.filter(choice=>selectedCosts.includes(choice.id))
  const spends=(read.externalSpendChoices??[]).filter(choice=>choice.versions.snapshotVersion===read.snapshotVersion
    &&choice.versions.sliceVersion===read.sliceVersion&&choice.versions.roleVersion===read.roleVersion
    &&choice.versions.policyVersion===read.policyVersion&&choice.versions.planHeadVersion===read.planHeadVersion
    &&choice.versions.obligationSetVersion===read.obligationSetVersion)
  const selectedSpendProofs=spends.filter(choice=>selectedSpends.includes(choice.id))
  const payments=(read.externalPaymentChoices??[]).filter(choice=>choice.versions.snapshotVersion===read.snapshotVersion
    &&choice.versions.sliceVersion===read.sliceVersion&&choice.versions.roleVersion===read.roleVersion
    &&choice.versions.policyVersion===read.policyVersion&&choice.versions.planHeadVersion===read.planHeadVersion
    &&choice.versions.obligationSetVersion===read.obligationSetVersion)
  const selectedPaymentProofs=payments.filter(choice=>selectedPayments.includes(choice.id))
  const continuities=(read.transferContinuityChoices??[]).filter(choice=>choice.versions.snapshotVersion===read.snapshotVersion
    &&choice.versions.sliceVersion===read.sliceVersion&&choice.versions.roleVersion===read.roleVersion
    &&choice.versions.policyVersion===read.policyVersion&&choice.versions.planHeadVersion===read.planHeadVersion
    &&choice.versions.obligationSetVersion===read.obligationSetVersion)
  const selectedContinuityProofs=continuities.filter(choice=>selectedContinuities.includes(choice.id))
  const transfers=(read.transferChoices??[]).filter(choice=>choice.versions.snapshotVersion===read.snapshotVersion
    &&choice.versions.sliceVersion===read.sliceVersion&&choice.versions.roleVersion===read.roleVersion
    &&choice.versions.policyVersion===read.policyVersion&&choice.versions.planHeadVersion===read.planHeadVersion
    &&choice.versions.obligationSetVersion===read.obligationSetVersion)
  const selectedTransferProofs=transfers.filter(choice=>selectedTransfers.includes(choice.id))
  useEffect(()=>{
    const deadlines=[...selectedProofs,...selectedSpendProofs,...selectedPaymentProofs,...selectedContinuityProofs,...selectedTransferProofs].map(choice=>choice.visibilityDeadline??0)
    if(!deadlines.length)return
    const expire=()=>{++generation.current;setSelectedCosts([]);setSelectedSpends([]);setSelectedPayments([]);setSelectedContinuities([]);setSelectedTransfers([]);setDraft(null);setPending(false);setError('所选补证已过期，请刷新后重新选择')}
    const remaining=Math.min(...deadlines)-Date.now()
    if(remaining<=0){expire();return}
    const timer=setTimeout(expire,Math.min(remaining,2147483647));return()=>clearTimeout(timer)
  },[costIdentity,spendIdentity,paymentIdentity,continuityIdentity,transferIdentity,selectedCosts.join('|'),selectedSpends.join('|'),selectedPayments.join('|'),selectedContinuities.join('|'),selectedTransfers.join('|')])
  const locked=readonly||busy||pending
  const prepared=preparedFacts?.principalId===read.principalId&&preparedFacts.accountId===read.accountId?preparedFacts:null
  const change=(key:number,patch:Partial<EventRow>)=>{setRows(old=>old.map(row=>row.key===key?{...row,...patch}:row));setError('');setDraft(null)}
  const perform=async(work:()=>Promise<void>)=>{const current=generation.current;setPending(true);setError('')
    try{await work()}catch(cause){if(current===generation.current)setError(cause instanceof Error?cause.message:'对账未完成')}
    finally{if(current===generation.current)setPending(false)}
  }
  const preview=async()=>{
    const current=generation.current,snapshot=mode==='snapshot'?object(parsePlatformJson(snapshotJson),'新账户快照'):null
    if(snapshot&&(snapshot.principalId!==read.principalId||snapshot.accountId!==read.accountId))throw Error('新快照不属于当前主体及账户')
    const events=rows.map(row=>{
      const obligation=read.obligations.find(item=>item.id===row.obligationId)
      if(!obligation)throw Error('请选择当前账户的执行义务')
      const base={eventId:row.eventId,obligationId:obligation.id,legId:obligation.releaseLegId,brokerNamespace:row.brokerNamespace,
        market:obligation.market,brokerOrderId:row.brokerOrderId,occurredAt:row.occurredAt,
        recordedAt:row.recordedAt,currency:obligation.currency,source:row.source}
      if(row.eventType==='settled')return {...base,eventType:row.eventType,settlementId:row.externalId,parts:settlementParts(row)}
      if(row.eventType==='fill')return {...base,eventType:row.eventType,brokerExecutionId:row.externalId,quantity:quantity(row.quantity),
        gross:money(row.gross),fee:money(row.fee),tax:money(row.tax),net:money(row.net)}
      if(row.eventType==='cancel')return {...base,eventType:row.eventType,cancelId:row.externalId,quantity:quantity(row.quantity)}
      return {...base,eventType:row.eventType,quantity:quantity(row.quantity)}
    })
    const transitionRows=array(advanced.transitionRows,'过渡执行覆盖')
    const transferInputs=selectedTransfers.map(id=>{
      const choice=transfers.find(row=>row.id===id)
      if(choice?.status!=='ready'||!choice.lockedInput||(choice.visibilityDeadline??0)<=Date.now())throw Error('转资来源已变化，请重新选择')
      if(choice.requiredSnapshot&&(!snapshot||snapshot.snapshotId!==choice.requiredSnapshot.snapshotId
        ||snapshot.sourceSetSha256!==choice.requiredSnapshot.sourceSetSha256))throw Error('请先载入与转资事实对应的新账户快照，不能用转资金额推算余额')
      return choice.lockedInput
    })
    const continuityInputs=selectedContinuities.map(id=>{
      const choice=continuities.find(row=>row.id===id)
      if(!choice?.lockedInput||(choice.visibilityDeadline??0)<=Date.now())throw Error('到账余款证据已变化，请刷新后重新选择')
      return choice.lockedInput
    })
    const lotExecutionEvidence=selectedCosts.map(id=>{
      const choice=costs.find(row=>row.id===id)
      if(choice?.status!=='ready'||!choice.lockedInput||(choice.visibilityDeadline??0)<=Date.now())
        throw Error('实际成本证据已变化，请刷新后重新选择')
      return choice.lockedInput
    })
    const externalSpendEvidence=uniqueEvidence([...selectedSpends.map(id=>{
      const choice=spends.find(row=>row.id===id)
      if(choice?.status!=='ready'||!choice.lockedInput||(choice.visibilityDeadline??0)<=Date.now())
        throw Error('外部支出证据已变化，请刷新后重新选择')
      return choice.lockedInput
    }),...continuityInputs.flatMap(row=>row.externalSpendEvidence)])
    const externalPaymentEvidence=uniqueEvidence([...selectedPayments.map(id=>{
      const choice=payments.find(row=>row.id===id)
      if(choice?.status!=='ready'||!choice.lockedInput||(choice.visibilityDeadline??0)<=Date.now())
        throw Error('历史付款证据已变化，请刷新后重新选择')
      return choice.lockedInput
    }),...continuityInputs.flatMap(row=>row.externalPaymentEvidence)])
    const affected=new Set([...events.map(row=>row.obligationId),...transitionRows.map(row=>row.obligationId),
      ...lotExecutionEvidence.filter(row=>row.ownerKind==='transition').map(row=>row.ownerId)])
    const expectedObligationVersions=[...affected].map(id=>{
      const obligation=read.obligations.find(row=>row.id===id)
      if(!obligation)throw Error('覆盖引用了不属于当前账户的义务')
      return {obligationId:obligation.id,expectedVersion:obligation.version}
    })
    const proof=parsePlatformJson(advanced.cashProof)
    const payload:Payload={snapshot,expectedObligationVersions,events,lotExecutionEvidence,externalSpendEvidence,externalPaymentEvidence,
      coverage:{baselineSnapshotVersion:read.snapshotVersion,sourceSetSha256:snapshot?.sourceSetSha256??null,
        factCoverage:snapshot&&coverageSource.trim()?{holdingsComplete,ordersComplete,sourceRef:coverageSource.trim()}:null,
        originalRows:array(advanced.originalRows,'原策略订单覆盖'),transitionRows,
        externalChanges:array(advanced.externalChanges,'计划外变化')},
      cashProof:proof===null?null:object(proof,'现金可用证明'),
      transferParts:[...array(advanced.transferParts,'本侧转资分项'),...transferInputs.flatMap(row=>row.transferParts)],
      transferPartSelections:transferInputs.flatMap(row=>row.transferPartSelections??[]),
      transferLinks:[...array(advanced.transferLinks,'两侧转资关联'),...transferInputs.flatMap(row=>row.transferLinks),
        ...continuityInputs.map(row=>row.transferLink)]}
    if(!snapshot&&(!events.length&&!payload.transferParts.length&&!payload.transferPartSelections?.length&&!payload.transferLinks.length&&!lotExecutionEvidence.length&&!externalSpendEvidence.length&&!externalPaymentEvidence.length))throw Error('请添加真实事件、转资事实、补证或新来源快照')
    if(snapshot&&(holdingsComplete||ordersComplete)&&!coverageSource.trim())throw Error('声明完整覆盖时必须填写覆盖依据')
    const result=await onMutate('previewTransitionReconciliation',payload)
    if(current!==generation.current||!result)return
    const returned=result as typeof result&{economicEffect?:unknown;progress?:Array<Record<string,unknown>>}
    if(result.draft?.kind!=='previewTransitionReconciliation'||!result.draft.payload
      ||!['snapshot_once','none'].includes(String(returned.economicEffect)))throw Error('服务没有返回完整对账预览')
    setDraft({id:result.draft.id,payload:result.draft.payload as Payload,progress:returned.progress??[],
      economicEffect:returned.economicEffect as Draft['economicEffect']})
  }
  const confirm=async()=>{
    if(!draft)return
    const current=generation.current,result=await onMutate('confirmTransitionReconciliation',{draftId:draft.id},true)
    if(current!==generation.current||!result)return
    const recorded=(result as typeof result&{reconciliation?:{id?:string}}).reconciliation?.id
    setReceipt(recorded??'已完成，详见事实对账历史');setRows([]);setSelectedCosts([]);setSelectedSpends([]);setSelectedPayments([]);setSelectedContinuities([]);setSelectedTransfers([]);setDraft(null)
  }
  const costSummaries=<>{selectedProofs.map(choice=><Descriptions key={choice.id} size="small" column={{xs:1,md:3}}
    data-testid="sb-realized-cost-summary" title={choice.label} items={[
      {key:'quantity',label:'成交份额',children:choice.summary.quantity},{key:'cost',label:'购入本金',children:choice.summary.costAmount??'待核'},
      {key:'buy-fee',label:'购入费用',children:choice.summary.buyFeeAmount??'待核'},
      {key:'gross',label:'成交总额',children:choice.summary.gross},
      {key:'fee',label:'卖费 / 税费',children:`${choice.summary.fee??'未知'} / ${choice.summary.tax??'未知'}`},
      {key:'dividend',label:'可加分红',children:choice.summary.dividendAmount??'待核'},
      {key:'profit',label:'实际净损益',children:`${choice.summary.actualNetProfit??'待核'} ${choice.summary.currency}`},
    ]}/>)}</>
  const spendSummaries=<>{selectedSpendProofs.map(choice=><Descriptions key={choice.id} size="small" column={{xs:1,md:3}}
    data-testid="sb-external-spend-summary" title={choice.label} items={[
      {key:'instrument',label:'成交标的',children:choice.summary.instrumentId},
      {key:'time',label:'实际成交时间',children:choice.summary.occurredAt},
      {key:'paid',label:'已付金额（含费用）',children:`${choice.summary.paidAmount} ${choice.summary.currency}`},
      {key:'funding',label:'资金归属',children:choice.summary.fundingKind==='batch'?'原资金批次':'已核独立资金'},
    ]}/>)}</>
  const paymentSummaries=<>{selectedPaymentProofs.map(choice=><Descriptions key={choice.id} size="small" column={{xs:1,md:3}}
    data-testid="sb-historical-payment-summary" title={choice.label} items={[
      {key:'paid',label:'历史已付（含费用）',children:`${choice.summary.paidAmount} ${choice.summary.currency}`},
      {key:'time',label:'实际借记时间',children:choice.summary.debitedAt},
      {key:'cut',label:'已含付款的现金时点',children:choice.summary.includedCashAsOf},
      {key:'effect',label:'本次效果',children:'补历史包含证明，不新增支出或资金归因'},
    ]}/>)}</>
  const continuitySummaries=<>{selectedContinuityProofs.map(choice=><Descriptions key={choice.id} size="small" column={{xs:1,md:3}}
    data-testid="sb-transfer-continuity-summary" title={choice.label} items={[
      {key:'original',label:'原到账净额',children:`${choice.summary.originalNet} ${choice.summary.currency}`},
      {key:'spent',label:'已含实际付款',children:choice.summary.includedSpent},
      {key:'remaining',label:'同笔到账余款',children:choice.summary.remainingNet},
      {key:'bank',label:'当前银行可用',children:choice.summary.bankAvailable??'待核'},
    ]}/>)}</>
  return <section className="sb-transition-editor" data-testid="sb-transition-reconciliation-editor" aria-label="执行登记与账户对账">
    {error&&<Alert type="error" message={error}/>}{receipt&&<Alert type="success" message={`已保存对账：${receipt}`}/>}
    {!draft?<>
      <div className="sb-transition-fields"><label>本次处理<Select aria-label="对账处理方式" value={mode} disabled={locked}
        options={[{value:'events',label:'只登记执行证据，不改持仓与余额'},{value:'snapshot',label:'以新来源快照统一核对'}]}
        onChange={value=>{setMode(value);setError('')}}/></label></div>
      {mode==='snapshot'&&<>
        <Space wrap><Button disabled={locked||!prepared} onClick={()=>setSnapshotJson(JSON.stringify(prepared!.snapshotDraft,null,2))}>
          使用本次准备的资产快照</Button>{prepared&&<span>{prepared.sourceRef}</span>}</Space>
        <Input.TextArea aria-label="对账新来源快照" value={snapshotJson} disabled={locked} autoSize={{minRows:4,maxRows:10}}
          onChange={event=>{setSnapshotJson(event.target.value);setDraft(null)}}/>
        <div className="sb-transition-fields"><label>完整性覆盖依据<Input aria-label="对账完整性覆盖依据" value={coverageSource} disabled={locked}
          onChange={event=>setCoverageSource(event.target.value)}/></label></div>
        <Space wrap><Checkbox checked={holdingsComplete} disabled={locked} onChange={event=>setHoldingsComplete(event.target.checked)}>持仓完整性已核对</Checkbox>
          <Checkbox checked={ordersComplete} disabled={locked} onChange={event=>setOrdersComplete(event.target.checked)}>委托完整性已核对</Checkbox></Space>
      </>}
      {rows.map((row,index)=><section className="sb-plan-leg" key={row.key}>
        <div className="sb-toolbar"><h4>执行事件 {index+1}</h4><Tooltip title="移除此事件"><Button icon={<DeleteOutlined/>}
          aria-label={`移除对账事件 ${index+1}`} disabled={locked} onClick={()=>setRows(old=>old.filter(item=>item.key!==row.key))}/></Tooltip></div>
        <div className="sb-transition-fields">
          <label>执行义务<Select aria-label={`对账事件 ${index+1} 义务`} value={row.obligationId||undefined} disabled={locked}
            options={read.obligations.map(item=>({value:item.id,label:`${read.current.holdings?.find(holding=>holding.holdingId===item.holdingId)?.symbol??item.holdingId} · ${item.id} · v${item.version}`}))}
            onChange={obligationId=>change(row.key,{obligationId})}/></label>
          <label>事件类型<Select aria-label={`对账事件 ${index+1} 类型`} value={row.eventType} disabled={locked}
            options={Object.entries(labels).map(([value,label])=>({value,label}))} onChange={value=>change(row.key,{eventType:value as EventKind})}/></label>
          {([['eventId','事件编号'],['brokerNamespace','券商命名空间'],['brokerOrderId','真实外部订单编号'],['occurredAt','实际发生时间'],['recordedAt','原证据记录时间']] as const).map(([key,label])=><label key={key}>{label}
            <Input aria-label={`对账事件 ${index+1} ${label}`} value={row[key]} disabled={locked} onChange={event=>change(row.key,{[key]:event.target.value})}/></label>)}
          {row.eventType!=='settled'&&<label>数量<Input aria-label={`对账事件 ${index+1} 数量`} value={row.quantity} disabled={locked}
            inputMode="decimal" onChange={event=>change(row.key,{quantity:event.target.value})}/></label>}
          {row.eventType!=='submitted'&&<label>{row.eventType==='fill'?'外部成交编号':row.eventType==='cancel'?'撤余编号':'到账编号'}
            <Input aria-label={`对账事件 ${index+1} 外部事实编号`} value={row.externalId} disabled={locked} onChange={event=>change(row.key,{externalId:event.target.value})}/></label>}
          {row.eventType==='fill'&&(['gross','fee','tax','net'] as const).map(key=><label key={key}>{({gross:'成交总额',fee:'费用',tax:'税费',net:'净额'})[key]}
            <Input aria-label={`对账事件 ${index+1} ${key}`} value={row[key]} disabled={locked} inputMode="decimal"
              placeholder={key==='gross'?undefined:'未知留空'} onChange={event=>change(row.key,{[key]:event.target.value})}/></label>)}
          {sourceFields.map(([key,label])=><label key={key}>{label}<Input aria-label={`对账事件 ${index+1} ${label}`} value={row.source[key]} disabled={locked}
            onChange={event=>change(row.key,{source:{...row.source,[key]:event.target.value}})}/></label>)}
        </div>
        {row.eventType==='settled'&&<>
          <div className="sb-transition-fields"><label>到账分项录入方式<Select aria-label={`对账事件 ${index+1} 到账分项录入方式`}
            value={row.partsMode} disabled={locked} options={[{value:'form',label:'逐项填写'},{value:'json',label:'导入 JSON'}]}
            onChange={partsMode=>change(row.key,{partsMode})}/></label></div>
          {row.partsMode==='json'?<label>逐成交到账分项<Input.TextArea aria-label={`对账事件 ${index+1} 到账分项`} value={row.parts} disabled={locked}
            autoSize={{minRows:3,maxRows:8}} onChange={event=>change(row.key,{parts:event.target.value})}/></label>:<>
            {row.settlementRows.map((part,partIndex)=><section key={part.key} className="sb-plan-leg" aria-label={`到账分项 ${index+1}-${partIndex+1}`}>
              <div className="sb-toolbar"><h4>到账分项 {partIndex+1}</h4><Tooltip title="移除此到账分项"><Button icon={<DeleteOutlined/>}
                aria-label={`移除到账分项 ${index+1}-${partIndex+1}`} disabled={locked}
                onClick={()=>change(row.key,{settlementRows:row.settlementRows.filter(item=>item.key!==part.key)})}/></Tooltip></div>
              <div className="sb-transition-fields">{(Object.keys(settlementLabels) as Array<keyof typeof settlementLabels>).map(field=><label key={field}>
                {settlementLabels[field]}<Input aria-label={`到账分项 ${index+1}-${partIndex+1} ${settlementLabels[field]}`} value={part[field]} disabled={locked}
                  inputMode={field==='settlementPartId'||field==='fillId'?'text':'decimal'}
                  placeholder={field==='fee'||field==='tax'||field==='net'?'未知留空':undefined}
                  onChange={event=>change(row.key,{settlementRows:row.settlementRows.map(item=>item.key===part.key?{...item,[field]:event.target.value}:item)})}/>
              </label>)}</div>
            </section>)}
            <Button icon={<PlusOutlined/>} aria-label={`对账事件 ${index+1} 添加到账分项`} disabled={locked}
              onClick={()=>change(row.key,{settlementRows:[...row.settlementRows,{key:++sequence.current,settlementPartId:'',fillId:'',quantity:'',gross:'',fee:'',tax:'',net:''}]})}>添加到账分项</Button>
          </>}
        </>}
      </section>)}
      <Button aria-label="添加执行事件" icon={<PlusOutlined/>} disabled={locked||!read.obligations.length} onClick={()=>setRows(old=>[...old,{key:++sequence.current,
        eventType:'submitted',obligationId:'',eventId:'',brokerNamespace:'',brokerOrderId:'',occurredAt:'',recordedAt:'',quantity:'',externalId:'',
        gross:'',fee:'',tax:'',net:'',parts:'[]',partsMode:'form',settlementRows:[],source:{sourceRef:'',sourceSha256:'',rowId:'',asOf:''}}])}>添加执行事件</Button>
      {!!costs.length&&<div className="sb-transition-fields"><label>实际成交成本证据<Select mode="multiple" aria-label="实际成交成本证据"
        value={selectedCosts} disabled={locked} options={costs.map(choice=>({value:choice.id,
          label:choice.label+(choice.status==='pending'?` · ${choice.blockers.join('、')||'待核'}`:''),disabled:choice.status!=='ready'}))}
        onChange={value=>{setSelectedCosts(value);setDraft(null);setError('')}}/></label></div>}
      {costSummaries}
      {!!spends.length&&<div className="sb-transition-fields"><label>外部实际支出归因<Select mode="multiple" aria-label="外部实际支出归因"
        value={selectedSpends} disabled={locked} options={spends.map(choice=>({value:choice.id,
          label:choice.label+(choice.status==='pending'?` · ${choice.blockers.join('、')||'待核'}`:''),disabled:choice.status!=='ready'}))}
        onChange={value=>{setSelectedSpends(value);setDraft(null);setError('')}}/></label></div>}
      {spendSummaries}
      {!!payments.length&&<div className="sb-transition-fields"><label>历史付款包含证据<Select mode="multiple" aria-label="历史付款包含证据"
        value={selectedPayments} disabled={locked} options={payments.map(choice=>({value:choice.id,
          label:choice.label+(choice.status==='pending'?` · ${choice.blockers.join('、')||'待核'}`:''),disabled:choice.status!=='ready'}))}
        onChange={value=>{setSelectedPayments(value);setDraft(null);setError('')}}/></label></div>}
      {paymentSummaries}
      {!!continuities.length&&<div className="sb-transition-fields"><label>到账余款核对<Select mode="multiple" aria-label="到账余款核对"
        value={selectedContinuities} disabled={locked} options={continuities.map(choice=>({value:choice.id,label:choice.label}))}
        onChange={value=>{setSelectedContinuities(value);setDraft(null);setError('')}}/></label></div>}
      {continuitySummaries}
      <div className="sb-transition-fields"><label>转资事实与双方关联<Select mode="multiple" aria-label="转资事实与双方关联"
        value={selectedTransfers} disabled={locked} placeholder="选择已准入分项或双方已确认的转资"
        options={transfers.map(choice=>({value:choice.id,disabled:choice.status!=='ready',
          label:choice.label+(choice.status==='pending'?` · ${choice.blockers.join('、')||'待核'}`:choice.requiredSnapshot?' · 需匹配新快照':'')}))}
        onChange={value=>{
          setSelectedTransfers(value);setDraft(null);setError('')
          const required=transfers.filter(row=>value.includes(row.id)&&row.requiredSnapshot)
          if(required.length&&prepared&&required.every(row=>row.requiredSnapshot!.snapshotId===prepared.snapshotDraft.snapshotId
            &&row.requiredSnapshot!.sourceSetSha256===prepared.snapshotDraft.sourceSetSha256)){
            setMode('snapshot');setSnapshotJson(JSON.stringify(prepared.snapshotDraft,null,2))
          }
        }}/></label></div>
      {selectedTransferProofs.map(choice=><Descriptions key={choice.id} size="small" column={{xs:1,md:3}}
        data-testid="sb-transfer-choice-summary" title={choice.label} items={[
          {key:'direction',label:'本次操作',children:choice.kind==='transfer_link'?'关联双方已确认事实':choice.summary.direction==='debit'?'登记本侧转出':'登记本侧到账'},
          {key:'amount',label:'净额',children:`${choice.summary.amount} ${choice.summary.currency}`},
          {key:'fee',label:'费用',children:choice.summary.fee??'未知'},
          {key:'time',label:'发生时间',children:choice.summary.occurredAt},
          {key:'target',label:'对方账户',children:choice.summary.counterpartyVisibility==='restricted'?'仅展示本侧':choice.summary.counterpartyAccountId??'未指定'},
          {key:'snapshot',label:'快照要求',children:choice.requiredSnapshot?'匹配新的账户来源':'当前已确认账户来源'},
        ]}/>)}
      <Collapse size="small" items={[{key:'coverage',label:'覆盖、现金证明与跨账户事实',children:<div className="sb-transition-fields">
        {(Object.keys(advancedLabels) as AdvancedKey[]).map(key=><label key={key}>{advancedLabels[key]}
          <Input.TextArea aria-label={`对账${advancedLabels[key]}`} value={advanced[key]} disabled={locked}
            autoSize={{minRows:2,maxRows:8}} onChange={event=>{setAdvanced(old=>({...old,[key]:event.target.value}));setDraft(null)}}/></label>)}
      </div>}]}/>
      <Button type="primary" aria-label="预览执行与事实对账" aria-busy={pending} disabled={locked} loading={pending} onClick={()=>void perform(preview)}>预览执行与事实对账</Button>
    </>:<div data-testid="sb-transition-reconciliation-preview">
      <h4>待确认的执行与事实对账</h4>
      <Alert type="info" message={draft.economicEffect==='none'?'只登记证据：不改变持仓与余额':'新来源快照：确认后统一核对一次，不叠加成交金额'}/>
      <Descriptions size="small" column={{xs:1,md:3}} items={[
        {key:'id',label:'预览编号',children:draft.id},{key:'base',label:'基线快照版本',children:draft.payload.coverage.baselineSnapshotVersion},
        {key:'snapshot',label:'新快照',children:String(draft.payload.snapshot?.snapshotId??'无')},
        {key:'source',label:'快照来源集合',children:String(draft.payload.snapshot?.sourceSetSha256??'无')},
        {key:'holding',label:'新快照持仓行',children:Array.isArray(draft.payload.snapshot?.holdings)?draft.payload.snapshot.holdings.length:'无'},
        {key:'coverage',label:'过渡覆盖行',children:draft.payload.coverage.transitionRows.length},
        {key:'transfer',label:'本侧转资 / 两侧关联',children:`${draft.payload.transferParts.length+(draft.payload.transferPartSelections?.length??0)} / ${draft.payload.transferLinks.length}`},
        {key:'costs',label:'实际成本补证',children:draft.payload.lotExecutionEvidence?.length??0},
        {key:'spends',label:'外部支出归因',children:draft.payload.externalSpendEvidence?.length??0},
        {key:'payments',label:'历史付款包含证明',children:draft.payload.externalPaymentEvidence?.length??0},
      ]}/>
      {costSummaries}
      {spendSummaries}
      {paymentSummaries}
      {continuitySummaries}
      <Table size="small" rowKey={(_,index)=>String(index)} pagination={false} scroll={{x:640}} dataSource={draft.payload.events} columns={[
        {title:'事件',render:(_,row)=>labels[row.eventType as EventKind]??String(row.eventType)},
        {title:'义务 / 外部订单',render:(_,row)=>`${row.obligationId} / ${row.brokerOrderId}`},
        {title:'数量 / 总额 / 净额',render:(_,row)=>`${row.quantity??'见分项'} / ${row.gross??'见分项'} / ${row.net??'未知'}`},
        {title:'实际发生时间',render:(_,row)=>String(row.occurredAt)},
      ]}/>
      {draft.payload.events.filter(row=>row.eventType==='settled').map((row,index)=><section key={String(row.eventId)}>
        <h4>到账分项 · {String(row.settlementId)}</h4>
        <Table size="small" aria-label={`到账预览 ${index+1}`} rowKey="settlementPartId" pagination={false} scroll={{x:600}}
          dataSource={Array.isArray(row.parts)?row.parts as Array<Record<string,unknown>>:[]} columns={[
            {title:'分项 / 原成交',render:(_,part)=>`${part.settlementPartId} / ${part.fillId}`},
            {title:'数量',dataIndex:'quantity'},{title:'总额',dataIndex:'gross'},
            {title:'费用',render:(_,part)=>part.fee===null?'未知':String(part.fee)},
            {title:'税费',render:(_,part)=>part.tax===null?'未知':String(part.tax)},
            {title:'净额',render:(_,part)=>part.net===null?'未知':String(part.net)},
          ]}/>
      </section>)}
      <Collapse size="small" items={[{key:'payload',label:'逐项核对完整提交内容与预期执行进度',children:<>
        <pre className="sb-draft">{JSON.stringify(draft.payload,null,2)}</pre><pre className="sb-draft">{JSON.stringify(draft.progress,null,2)}</pre>
      </>}]}/>
      <Space wrap><Button disabled={locked} onClick={()=>setDraft(null)}>取消对账预览，不生效</Button>
        <Button type="primary" aria-label="确认执行与事实对账" aria-busy={pending} disabled={locked} loading={pending} onClick={()=>void perform(confirm)}>确认执行与事实对账</Button></Space>
    </div>}
  </section>
}
