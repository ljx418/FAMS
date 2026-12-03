import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { SbTransitionPolicyEditor } from '../src/components/investment-workflow/SbTransitionPolicyEditor'
import type { SbTransitionPolicy, SbTransitionRead } from '../src/services/platformWorkflowService'
import alipay from '/candidate-inputs/alipay-transition.json'
import ths from '/candidate-inputs/tonghuashun-transition.json'
import alipayCandidate from '/candidate-inputs/alipay-candidate-v2.json'
import thsCandidate from '/candidate-inputs/tonghuashun-candidate-v2.json'
import '../src/components/investment-workflow/SbAccountWorkspace.css'

function Control(){
  const [account,setAccount]=useState('alipay'),[readonly,setReadonly]=useState(false),[revisionDelta,setRevisionDelta]=useState(0)
  const [calls,setCalls]=useState(0),[busy,setBusy]=useState(false),[established,setEstablished]=useState(false)
  const source=(account==='alipay'?alipay:ths) as SbTransitionRead
  const policy:SbTransitionPolicy={schemaVersion:'fams.transition-policy.v1',mode:'transition',selectedStage:'SYNTHETIC_CONFIRMED_STAGE',
    effectiveFrom:'2026-11-28T15:00:00+08:00',validUntil:'2026-12-31T23:59:59+08:00',sourceRef:'synthetic-guard-only',sourceSha256:'a'.repeat(64),rowId:'synthetic',asOf:'2026-11-28T15:00:00+08:00',
    cashBufferAmount:null,completionTolerance:null,scope:[],targets:[],templateRefs:[],releaseRules:[],fundingBatches:[],runFundingBindings:[],rules:[]}
  const read:SbTransitionRead=established?{...source,policyVersion:1,policy:{id:'synthetic-existing',version:1,confirmedAt:policy.asOf,fundingBatches:[],policy}}:source
  const candidate=account==='alipay'?alipayCandidate:thsCandidate
  return <main style={{padding:16,maxWidth:'100%',boxSizing:'border-box'}}>
    <h1 style={{fontSize:20}}>原政策编辑器 · 隔离真实候选交互检查</h1>
    <p>使用固定FAMS只读捕获，不是现役页面或业务确认。此处不连接业务API。</p>
    <button onClick={()=>{setAccount(account==='alipay'?'tonghuashun':'alipay');setRevisionDelta(0)}}>切换测试账户</button>
    <button onClick={()=>setReadonly(!readonly)}>切换只读</button>
    <button onClick={()=>setBusy(!busy)}>切换忙碌</button>
    <button onClick={()=>setEstablished(!established)}>切换已确认政策反控</button>
    <button onClick={()=>setRevisionDelta(revisionDelta+1)}>模拟上下文版本变化</button>
    <output data-testid="candidate-control-account">{account}</output>
    <output data-testid="candidate-control-requests">{calls}</output>
    <SbTransitionPolicyEditor read={read} contextRevision={candidate.baseline.contextRevision+revisionDelta}
      snapshotId={candidate.baseline.snapshotId} roleRows={[]} readonly={readonly} busy={busy}
      onMutate={async()=>{setCalls(old=>old+1);throw Error('隔离控制禁止金融调用')}}/>
  </main>
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Control/></React.StrictMode>)
