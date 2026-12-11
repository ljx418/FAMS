import { z } from 'zod'
import { parsePlatformJson, type SbTransitionPolicy, type SbTransitionRead } from '../../services/platformWorkflowService'

const text=z.string().min(1).max(1200),id=z.string().min(1).max(180)
const sha=z.string().regex(/^[a-f0-9]{64}$/),time=z.string().datetime({offset:true})
const version=z.number().int().nonnegative(),decimal=z.string().regex(/^-?\d+(?:\.\d{1,8})?$/).max(50).nullable()
const strategy=z.enum(['permanent_portfolio','industry_etf_rotation_cn','qqq_us_index_research','dividend_low_vol_cn','equity_leader_policy_cycle_cn'])
const holding=z.object({holdingId:id,version,quantity:z.string().regex(/^\d+(?:\.\d{1,8})?$/).max(50)}).strict()
const sourceIds=z.array(id).min(1).max(12)
export const sbAccountCandidateSchema=z.object({
  schemaVersion:z.literal('fams.sb-account-transition-candidate.v1'),candidateId:id,preparedAt:time,
  principalId:id,accountId:z.enum(['alipay','tonghuashun']),
  baseline:z.object({contextRevision:version,snapshotId:id.nullable(),modeVersion:version,policyVersion:version,
    snapshotVersion:version,sliceVersion:version,roleVersion:version,planHeadVersion:version,obligationSetVersion:version,
    sourceSetSha256:sha.nullable(),holdings:z.array(holding).max(100)}).strict(),
  sources:z.array(z.object({id,ref:text,sha256:sha,kind:z.enum(['fams_capture','user_material','workflow','prd','handoff']),
    factAsOf:time.nullable(),allowedUse:z.enum(['evidence','reference','intent'])}).strict()).min(1).max(20),
  facts:z.object({asOf:time,kind:z.enum(['amount_observations','strict_holdings_with_observations']),
    summary:z.array(z.object({label:id,value:decimal,unit:id,sourceId:id,rowRef:id}).strict()).max(24),
    rows:z.array(z.object({rowRef:id,sourceId:id,displayName:id,symbol:id.nullable(),holdingId:id.nullable(),holdingVersion:version.nullable(),
      strictBasis:z.object({sourceId:id,rowRef:id,asOf:time}).strict().nullable(),mappingSourceIds:z.array(id).max(12),
      quantity:decimal,sellable:decimal,frozen:decimal,marketValue:decimal,costAmount:decimal,unitCost:decimal,lastPrice:decimal,
      pnl:z.array(z.object({label:id,value:decimal,unit:id}).strict()).max(10),candidateStrategy:strategy.nullable(),
      coreQuantity:z.null(),swingQuantity:z.null()}).strict()).min(1).max(100)}).strict(),
  notes:z.array(z.object({id,level:z.enum(['confirmed_fact','user_intent','reference','proposed_pending_confirmation','unknown']),
    text,sourceIds}).strict()).min(1).max(30),
  budgets:z.array(z.object({strategy,currency:z.literal('CNY'),scope:z.literal('global_core_swing_transition_combined'),
    finalCeiling:z.string().regex(/^\d+$/),currentUsed:z.null(),sourceIds}).strict()).length(5),
  decisions:z.array(z.object({id,question:text,options:z.array(text).min(2).max(6),choice:z.null(),sourceIds}).strict()).min(1).max(12),
}).strict().superRefine((value,ctx)=>{
  const reject=(message:string)=>ctx.addIssue({code:'custom',message})
  const unique=(rows:string[],name:string)=>{if(new Set(rows).size!==rows.length)reject(`${name}重复`)}
  unique(value.sources.map(row=>row.id),'来源');unique(value.facts.rows.map(row=>row.rowRef),'事实行')
  unique(value.notes.map(row=>row.id),'说明');unique(value.decisions.map(row=>row.id),'选择')
  unique(value.baseline.holdings.map(row=>row.holdingId),'持仓');unique(value.budgets.map(row=>row.strategy),'预算策略')
  const refs=new Set(value.sources.map(row=>row.id))
  const sources=new Map(value.sources.map(row=>[row.id,row]))
  const isObservation=(sourceId:string)=>{
    const source=sources.get(sourceId)
    return source?.kind==='fams_capture'&&source.allowedUse==='evidence'&&
      source.ref===`FAMS scoped GET /observations?accountId=${value.accountId}`&&source.factAsOf===value.facts.asOf
  }
  unique(value.sources.filter(row=>row.kind==='fams_capture').map(row=>row.ref),'捕获出处')
  for(const ref of [...value.facts.summary.map(row=>row.sourceId),...value.facts.rows.map(row=>row.sourceId),
    ...value.facts.rows.flatMap(row=>[...(row.strictBasis?[row.strictBasis.sourceId]:[]),...row.mappingSourceIds]),
    ...[...value.notes,...value.budgets,...value.decisions].flatMap(row=>row.sourceIds)])if(!refs.has(ref))reject('引用了不存在的来源')
  const limits={permanent_portfolio:'400000',industry_etf_rotation_cn:'20000',qqq_us_index_research:'30000',dividend_low_vol_cn:'20000',equity_leader_policy_cycle_cn:'10000'}
  for(const row of value.facts.summary)if(!isObservation(row.sourceId))reject('摘要字段须关联本账户的观察捕获及原时点')
  for(const row of value.budgets)if(row.finalCeiling!==limits[row.strategy])reject('候选不符合已确认的全局最终上限')
  if(value.accountId==='alipay'&&(value.facts.kind!=='amount_observations'||value.facts.rows.some(row=>
    row.holdingId!==null||row.holdingVersion!==null||row.strictBasis!==null||row.quantity!==null||row.sellable!==null||row.frozen!==null||row.costAmount!==null)))reject('金额观察不能冒作严格份额或成本')
  if(value.accountId==='tonghuashun'){
    const baseline=new Map(value.baseline.holdings.map(row=>[row.holdingId,row]))
    if(value.facts.kind!=='strict_holdings_with_observations'||value.facts.rows.length!==baseline.size)reject('严格持仓覆盖不完整')
    unique(value.facts.rows.map(row=>row.holdingId??''),'事实持仓')
    for(const row of value.facts.rows){const item=baseline.get(row.holdingId??'')
      if(!item||item.version!==row.holdingVersion||item.quantity!==row.quantity||!row.strictBasis||row.strictBasis.rowRef!==row.holdingId)reject('事实与基线持仓不一致')}
  }
  for(const row of value.facts.rows){
    if(row.candidateStrategy!==null&&row.mappingSourceIds.length===0)reject('候选归属缺少意图或交接来源')
    const observed=sources.get(row.sourceId),strict=row.strictBasis?sources.get(row.strictBasis.sourceId):null
    if(!isObservation(row.sourceId))
      reject('观察字段须关联本账户的观察捕获及原时点')
    if(row.strictBasis&&(strict?.kind!=='fams_capture'||strict.allowedUse!=='evidence'||
      strict.ref!==`FAMS scoped GET /transition?accountId=${value.accountId}`||strict.factAsOf!==row.strictBasis.asOf||
      strict.sha256===observed?.sha256))reject('严格字段须关联独立的本账户过渡捕获及原时点')
    for(const ref of row.mappingSourceIds){const source=sources.get(ref)
      if(!source||!['prd','handoff'].includes(source.kind)||!['intent','reference'].includes(source.allowedUse))
        reject('拟议策略映射只能引用产品意图或规则交接，不得引用截图观察')}
  }
})
export type SbAccountCandidate=z.infer<typeof sbAccountCandidateSchema>
export const sbCandidateLimitBytes=65536
export function parseSbAccountCandidate(raw:string):SbAccountCandidate{
  if(new TextEncoder().encode(raw).length>sbCandidateLimitBytes)throw Error('候选文件超过64KiB')
  return sbAccountCandidateSchema.parse(parsePlatformJson(raw))
}
export function candidateBaseline(read:SbTransitionRead,contextRevision:number,snapshotId:string|null):SbAccountCandidate['baseline']{
  return {contextRevision,snapshotId,modeVersion:read.modeVersion,policyVersion:read.policyVersion,
    snapshotVersion:read.snapshotVersion,sliceVersion:read.sliceVersion,roleVersion:read.roleVersion,
    planHeadVersion:read.planHeadVersion,obligationSetVersion:read.obligationSetVersion,
    sourceSetSha256:read.current.sourceSetSha256,holdings:(read.current.holdings??[]).map(({holdingId,version,quantity})=>({holdingId,version,quantity}))}
}
function orderedBaseline(value:SbAccountCandidate['baseline']){
  return {...value,holdings:[...value.holdings].sort((a,b)=>a.holdingId.localeCompare(b.holdingId))}
}
export function assertCandidateScope(candidate:SbAccountCandidate,read:SbTransitionRead,contextRevision:number,snapshotId:string|null){
  if(candidate.principalId!==read.principalId||candidate.accountId!==read.accountId)throw Error('候选所属主体或账户不匹配')
  const expected=orderedBaseline(candidateBaseline(read,contextRevision,snapshotId)),actual=orderedBaseline(candidate.baseline)
  if(Object.keys(expected).some(key=>JSON.stringify(expected[key as keyof typeof expected])!==JSON.stringify(actual[key as keyof typeof actual])))
    throw Error('候选账户版本或事实切面已变化，请准备受影响的新候选')
}
export function projectCandidate(candidate:SbAccountCandidate,policy:SbTransitionPolicy,read:SbTransitionRead,
  contextRevision:number,snapshotId:string|null,includeTerminal:boolean):SbTransitionPolicy{
  assertCandidateScope(candidate,read,contextRevision,snapshotId)
  if(read.policy||policy.mode!=='transition'||policy.targets.length)throw Error('已有政策或本地目标，请保留原内容，不自动合并')
  // Only approved intent is projected. Provenance admission and financial commands remain on the original path.
  const result=structuredClone(policy)
  if(includeTerminal){
    if(candidate.accountId!=='alipay')throw Error('四桶终局方向仅适用于支付宝账户')
    result.targets=(['cash','gold','bond','equity'] as const).map((bucket,index)=>({layer:'terminal',budgetKey:'permanent_portfolio',
      bucket,currency:'CNY',amount:null,priority:null,weightPercent:index===0?10:30}))
  }
  return result
}
