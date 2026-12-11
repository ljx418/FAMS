import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Collapse, Descriptions, Space, Table, Tag } from 'antd'
import { UploadOutlined } from '@ant-design/icons'
import type { SbTransitionPolicy, SbTransitionRead } from '../../services/platformWorkflowService'
import { assertCandidateScope, parseSbAccountCandidate, sbCandidateLimitBytes, type SbAccountCandidate } from './sbAccountCandidate'

const levels={confirmed_fact:'已收事实',user_intent:'已表达意图',reference:'仅参考',proposed_pending_confirmation:'拟议待确认',unknown:'未知'}
const names={permanent_portfolio:'永久组合',industry_etf_rotation_cn:'A股ETF轮动',qqq_us_index_research:'QQQ',dividend_low_vol_cn:'红利低波',equity_leader_policy_cycle_cn:'龙头个股'}
const display=(value:string|null)=>value??'未知'
export function SbAccountCandidateView({read,contextRevision,snapshotId,locked,onAdopt,onUndo,canUndo,currentPolicy}:{read:SbTransitionRead;
  currentPolicy:SbTransitionPolicy;
  contextRevision:number;snapshotId:string|null;locked:boolean;onAdopt:(candidate:SbAccountCandidate,terminal:boolean)=>void;
  onUndo:()=>void;canUndo:boolean}){
  const [candidate,setCandidate]=useState<SbAccountCandidate|null>(null),[error,setError]=useState(''),[terminal,setTerminal]=useState(false)
  const input=useRef<HTMLInputElement>(null),generation=useRef(0)
  const existing=!!read.policy||currentPolicy.targets.length>0||currentPolicy.mode!=='transition'
  const refs=(ids:string[])=>ids.map(id=><Tag key={id}>{id}</Tag>)
  useEffect(()=>{++generation.current;setCandidate(null);setError('');setTerminal(false);if(input.current)input.current.value=''
    return()=>{++generation.current}
  },[read.principalId,read.accountId,contextRevision,snapshotId,read.modeVersion,read.policyVersion,read.snapshotVersion,
    read.sliceVersion,read.roleVersion,read.planHeadVersion,read.obligationSetVersion,read.current.sourceSetSha256])
  const load=async(file:File)=>{
    const current=++generation.current;setError('');setCandidate(null);setTerminal(false)
    try{
      if(file.size>sbCandidateLimitBytes)throw Error('候选文件超过64KiB')
      const value=parseSbAccountCandidate(await file.text())
      if(current!==generation.current)return
      assertCandidateScope(value,read,contextRevision,snapshotId);setCandidate(value)
    }catch(cause){if(current===generation.current)setError(cause instanceof Error?cause.message:'候选未能载入')}
  }
  return <section aria-label="本账户过渡候选" data-testid="sb-account-candidate">
    <Space wrap><input ref={input} type="file" accept=".json,application/json" aria-label="选择本账户候选JSON" style={{maxWidth:'100%'}}
      onChange={event=>{const file=event.target.files?.[0];if(file)void load(file)}}/>
      <Tag>本地审阅 · 未生效</Tag></Space>
    {error&&<Alert type="error" message={error}/>}
    {candidate&&<>
      <Descriptions size="small" column={{xs:1,md:2}} items={[
        {key:'id',label:'候选',children:candidate.candidateId},{key:'time',label:'原截图观察时点',children:candidate.facts.asOf},
        {key:'basis',label:'事实层级',children:candidate.facts.kind==='amount_observations'?'金额观察，未推算份额':'已确认份额＋原截图显示值'},
        {key:'prepared',label:'准备时间',children:candidate.preparedAt},
      ]}/>
      <Collapse size="small" defaultActiveKey={['intent','decisions']} items={[
        {key:'intent',label:'过渡方向与当前限制',children:candidate.notes.map(row=><p key={row.id}><Tag>{levels[row.level]}</Tag>{row.text}<br/>依据：{refs(row.sourceIds)}</p>)},
        {key:'facts',label:`原账户事实 · ${candidate.facts.rows.length}项`,children:<>
          {candidate.facts.summary.map(row=><p key={row.label}>{row.label}：{display(row.value)} {row.unit} · 来源 {row.sourceId} / {row.rowRef}</p>)}
          <Table size="small" pagination={false} rowKey="rowRef" scroll={{x:800}} dataSource={candidate.facts.rows} columns={[
            {title:'标的',render:(_,row)=>`${row.displayName}${row.symbol?` · ${row.symbol}`:''}`},
            {title:'原金额 CNY',render:(_,row)=>display(row.marketValue)},
            {title:'原份额 / 可卖 / 冻结',render:(_,row)=>[row.quantity,row.sellable,row.frozen].map(display).join(' / ')},
            {title:'严格成本 / 原均价',render:(_,row)=>[row.costAmount,row.unitCost].map(display).join(' / ')},
            {title:'原显示盈亏',render:(_,row)=>row.pnl.map(item=><div key={item.label}>{item.label} {display(item.value)} {item.unit}</div>)},
            {title:'候选方向（拟议未接管）',render:(_,row)=><>{row.candidateStrategy?names[row.candidateStrategy]:'存量过渡 · 归属待定'}{refs(row.mappingSourceIds)}</>},
            {title:'核心 / 波动份额',render:()=> '待选择，不默认划分'},
            {title:'字段来源与原时点',render:(_,row)=><>
              {row.strictBasis&&<div>身份/数量/可卖/冻结/严格成本：{row.strictBasis.sourceId} / {row.strictBasis.rowRef} · {row.strictBasis.asOf}</div>}
              <div>金额/均价/显示价格/盈亏：{row.sourceId} / {row.rowRef} · {candidate.facts.asOf}</div></>},
          ]}/></>},
        {key:'budgets',label:'五策略全局最终上限（非当前现金）',children:<Table size="small" pagination={false} rowKey="strategy" dataSource={candidate.budgets} columns={[
          {title:'策略',render:(_,row)=>names[row.strategy]},{title:'最终上限 CNY',dataIndex:'finalCeiling'},
          {title:'已用额度',render:()=> '未完成跨账户归属，未知'},
          {title:'依据',render:(_,row)=>refs(row.sourceIds)},
        ]}/>},
        {key:'decisions',label:'一次集中待选事项',children:candidate.decisions.map(row=><div key={row.id}><h4>{row.question}</h4>
          <ul>{row.options.map(option=><li key={option}>{option}</li>)}</ul>依据：{refs(row.sourceIds)}</div>)},
        {key:'sources',label:'来源追溯',children:candidate.sources.map(row=><p key={row.id} style={{overflowWrap:'anywhere'}}>
          {row.id} · {row.allowedUse} · {row.ref}<br/>SHA-256：{row.sha256}<br/>原时点：{row.factAsOf??'未记录'}</p>)},
      ]}/>
      {existing&&<Alert type="info" message={read.policy?`保留已确认政策 v${read.policyVersion} 与本地草案，自动采用已禁用`:'保留本地草案，自动采用已禁用'}
        description={<>
          {read.policy&&<div data-testid="candidate-confirmed-policy"><p>已确认 v{read.policyVersion}：{read.policy.policy.mode}；实施段：{read.policy.policy.selectedStage??'未选'}。</p>
            <ul>{read.policy.policy.targets.map((row,index)=><li key={index}>{row.layer} / {names[row.budgetKey]} / {row.bucket??'整个策略'}：{row.weightPercent??'未知'}% / {row.amount??'未知'} {row.currency}</li>)}</ul></div>}
          <div data-testid="candidate-local-policy"><p>本地草案（未提交）：{currentPolicy.mode}；实施段：{currentPolicy.selectedStage??'未选'}。</p>
            <ul>{currentPolicy.targets.map((row,index)=><li key={index}>{row.layer} / {names[row.budgetKey]} / {row.bucket??'整个策略'}：{row.weightPercent??'未知'}% / {row.amount??'未知'} {row.currency}</li>)}</ul></div>
          <p>候选方向：过渡管理；{candidate.accountId==='alipay'?'终局现金10% / 黄金30% / 债券30% / 权益30%，当前段待选':'不新增配置目标，核心/波动份额待选'}。</p>
        </>}/>}
      {candidate.accountId==='alipay'&&<Checkbox checked={terminal} disabled={locked} onChange={event=>setTerminal(event.target.checked)}>
        采用终局方向：现金10% / 黄金30% / 债券30% / 权益30%（不选当前实施段）</Checkbox>}
      <Space wrap><Button icon={<UploadOutlined/>} aria-label="采用已核方向到本地草案" disabled={locked||existing} onClick={()=>{try{
        assertCandidateScope(candidate,read,contextRevision,snapshotId);onAdopt(candidate,terminal);setError('')
      }catch(cause){setError(cause instanceof Error?cause.message:'无法采用候选')}}}>采用已核方向到本地草案</Button></Space>
    </>}
    {canUndo&&<Button disabled={locked} onClick={onUndo}>撤销本次本地采用</Button>}
  </section>
}
