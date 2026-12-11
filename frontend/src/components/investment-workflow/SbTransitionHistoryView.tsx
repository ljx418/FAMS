import { Alert, Collapse, Descriptions, Table, Tag } from 'antd'
import type { SbTransitionHistoryDetail } from '../../services/platformWorkflowService'

const labels:Record<string,string>={id:'记录编号',version:'版本',policyId:'政策编号',policyVersion:'政策版本',
  createdAt:'创建时间',confirmedAt:'确认时间',expiresAt:'失效时间',effectiveFrom:'生效时间',validUntil:'有效至',
  decision:'决定',reason:'原因',planId:'计划编号',draftId:'预览编号',supersedesPlanId:'前序计划',
  holdingId:'持仓编号',assetId:'标的编号',sourceRef:'来源',sourceSha256:'来源摘要',sourceSetSha256:'来源集合摘要',
  baselineSnapshotVersion:'基线快照版本',snapshotVersion:'快照版本',selectedStepIds:'已选步骤',obligationIds:'义务编号',
  acceptedQuantity:'接受数量',withdrawnQuantity:'撤回未提交数量',mode:'管理模式',selectedStage:'实施安排',
  cashBufferAmount:'现金缓冲',completionTolerance:'完成容差',stepId:'步骤编号',kind:'类型',quantity:'数量',
  limitPrice:'限价',amount:'金额',currency:'币种',targetBudgetKey:'目标策略',targetAccountId:'目标账户',
  targetWorkbench:'目标工作台',instanceId:'策略仓',runId:'运行编号',ruleId:'规则编号',reasonType:'释放依据',
  roleId:'角色编号',maximumQuantity:'数量上限',minimumNetProfit:'最低净利润',purposeId:'资金用途',
  calendarId:'日历',timezone:'时区',minimumCommonTradingDays:'最少共同交易日',minimumCalendarDays:'最少自然日',
  batchCap:'批次上限',monthCap:'月上限',instrumentCap:'单标的上限',dailyCap:'日上限',holdingIds:'适用持仓',
  eventId:'事件编号',eventType:'事件类型',brokerOrderId:'外部订单',brokerExecutionId:'外部成交',settlementId:'到账编号',
  occurredAt:'发生时间',recordedAt:'记录时间',gross:'总额',fee:'费用',tax:'税费',net:'净额',
  fundingBatchId:'资金批次',sourceAccountId:'来源账户',batchLocalId:'批次标签',releaseRuleId:'释放规则',
  baselineVersion:'基线版本',resultSnapshotVersion:'结果快照版本',snapshotId:'快照编号',asOf:'事实时点',
  sourceSnapshotId:'原快照编号',payloadSha256:'确认内容摘要',obligationId:'执行义务',bindingId:'绑定编号',cashLocation:'现金位置',
  includedFillIds:'已覆盖成交',settledFillIds:'已结算成交',
  availableAmount:'可用现金',frozenAmount:'冻结现金',inTransitAmount:'在途现金',
  symbol:'代码',market:'市场',sellableQuantity:'可卖份额',frozenQuantity:'冻结份额',costAmount:'原成本',
  reservationId:'原预留',legId:'原腿编号',coverageKind:'覆盖类型',coveredQuantity:'覆盖数量',
  coveredGross:'覆盖总额',coveredFee:'覆盖费用',explanation:'原因',transferRef:'转资编号',partId:'转资分项',
  price:'价格',sourcePolicyId:'来源政策编号',fundingBatchRef:'来源批次',runSha256:'运行摘要',
  directiveId:'指令编号',effect:'要求',releaseCondition:'解除条件',independentPurposeId:'独立资金用途',revokedDirectiveIds:'明确撤销的指令',
  fundingSourceRef:'独立资金来源',
  direction:'方向',counterpartyAccountId:'对手账户',includedInBalance:'已含在余额',
  availableBasis:'可用口径',withdrawableAmount:'可取金额',excludedSettlementIds:'已剔除到账',
  includedInAvailable:'已含可用',settlementPartId:'到账分项',fillId:'成交编号'}
const values:Record<string,string>={transition:'过渡管理',target_operating:'目标运行',accepted:'已接受',rejected:'已拒绝',
  accept_subset:'接受所选步骤',withdraw_unsubmitted:'撤回未提交',modified:'修改后接受',release:'释放存量',
  funding_intent:'资金去向意向',transfer_intent:'跨账户转资意向',qualified_run:'策略整份计划',
  allocation_reduction:'配置减量',documented_risk_exit:'有据风险退出',user_selected_release:'手动选定释放',profit_release:'净盈利释放',
  unmanaged_residual:'未接管余量',transition_role:'存量过渡角色',submitted:'已提交',fill:'实际成交',cancel:'确证撤余',settled:'到账',
  settled_exclusive:'已剔除未结款',tradeable_includes_unsettled:'可用可能含未结款',unknown:'未知',
  debit:'转出',credit:'转入',available:'已入可用',inTransit:'在途',not_included:'尚未计入',
  exit:'退出',suspend:'暂停',review_conflict:'复核冲突',
  uncovered:'未覆盖',included_fill:'已含成交',included_settlement:'已含到账',open_order:'未成委托',
  permanent_portfolio:'永久组合',industry_etf_rotation_cn:'A股ETF轮动',qqq_us_index_research:'QQQ策略',
  dividend_low_vol_cn:'红利低波',equity_leader_policy_cycle_cn:'龙头个股',alipay:'支付宝',tonghuashun:'同花顺',hk_us:'港美股'}
const object=(value:unknown):Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{}
const list=(value:unknown)=>Array.isArray(value)?value.map(object):[]
const display=(value:unknown):string=>value===null?'未知 / 未设':typeof value==='boolean'?(value?'是':'否'):
  typeof value==='string'?values[value]??value:typeof value==='number'?String(value):Array.isArray(value)?value.map(display).join('、'):'—'
function Fields({value,fields}:{value:unknown;fields:string[]}){
  const row=object(value)
  return <Descriptions size="small" column={1} items={fields.filter(key=>key in row).map(key=>({key,label:labels[key]??key,children:display(row[key])}))}/>
}
function Rows({value,fields}:{value:unknown;fields:string[]}){
  return <Table size="small" rowKey={(_,index)=>String(index)} pagination={false} scroll={{x:560}}
    dataSource={list(value)} columns={fields.map(key=>({title:labels[key]??key,key,render:(_,row)=>display(row[key])}))}/>
}
function Settlements({value,label}:{value:unknown;label:string}){
  return <>{list(value).filter(item=>Array.isArray(item.parts)).map((item,index)=><section key={String(item.eventId??index)}>
    <h4>{label} · {display(item.settlementId)}</h4>
    <Rows value={item.parts} fields={['settlementPartId','fillId','quantity','gross','fee','tax','net']}/>
  </section>)}</>
}
function ProfitProof({value}:{value:unknown}){
  const proof=object(value),claim=object(proof.claim)
  if(!Object.keys(claim).length)return null
  return <section data-testid="sb-history-profit-proof">
    <h4>{claim.kind==='realized'?'实际损益证据':'获利释放证据'}</h4>
    <Descriptions size="small" column={1} items={[{key:'profit',label:claim.kind==='realized'?'实际净损益':'计划净利润下界',
      children:`${display(proof.netProfit)} ${display(claim.currency)}`} ]}/>
    <Fields value={claim.execution} fields={['quantity','price','gross','fee','tax']}/>
  </section>
}
export function SbTransitionHistoryView({detail}:{detail:SbTransitionHistoryDetail}){
  const row=detail.row,policy=object(row.policy)
  if(detail.redaction?.canonicalPayloadAvailable===false)return <div data-testid="sb-transition-history-restricted">
    <Alert type="info" message="来源账户不可读，仅展示本账户记录摘要"/>
    <Fields value={row} fields={['id','version','policyVersion','createdAt','confirmedAt','recordedAt','decision',
      'quantity','amount','currency','acceptedQuantity','withdrawnQuantity']}/>
  </div>
  const confirmed=detail.confirmedInput?.status==='verified'?detail.confirmedInput.payload:null
  const coverage=object(confirmed?.coverage)
  return <div className="sb-transition-history-detail" data-testid="sb-transition-history-detail">
    <Fields value={row} fields={['id','version','policyId','policyVersion','planId','draftId','supersedesPlanId',
      'createdAt','confirmedAt','recordedAt','expiresAt','decision','reason','baselineSnapshotVersion','resultSnapshotVersion',
      'snapshotVersion','sourceSnapshotId','sourceSetSha256','payloadSha256']}/>
    {detail.kind==='policy'&&<>
      <h4>管理安排</h4><Fields value={policy} fields={['mode','selectedStage','effectiveFrom','validUntil','cashBufferAmount','completionTolerance','sourceRef']}/>
      <h4>实施与最终目标</h4><Table size="small" rowKey={(_,index)=>String(index)} pagination={false} scroll={{x:560}}
        dataSource={list(policy.targets)} columns={[
          {title:'层次',render:(_,r)=>r.layer==='implementation'?'实施目标':'最终目标'},
          {title:'策略 / 桶',render:(_,r)=>`${display(r.budgetKey)}${r.bucket?` · ${({cash:'现金',gold:'黄金',bond:'债券',equity:'权益'} as Record<string,string>)[String(r.bucket)]??r.bucket}`:''}`},
          {title:'金额 / 权重',render:(_,r)=>`${display(r.amount)} ${display(r.currency)} / ${r.weightPercent===null?'未设权重':`${display(r.weightPercent)}%`}`},
        ]}/>
      <h4>释放规则</h4><Rows value={policy.releaseRules} fields={['ruleId','reasonType','holdingIds','maximumQuantity','limitPrice','minimumNetProfit']}/>
      <h4>资金约束</h4><Rows value={policy.rules} fields={['ruleId','calendarId','timezone','minimumCommonTradingDays','minimumCalendarDays','batchCap','monthCap','instrumentCap','dailyCap']}/>
      <h4>资金批次与用途</h4><Rows value={policy.fundingBatches} fields={['batchLocalId','sourceAccountId','releaseRuleId','purposeId']}/>
      <h4>策略运行绑定</h4><Rows value={policy.runFundingBindings} fields={['bindingId','instanceId','runId','batchLocalId']}/>
      <h4>跨账户到账资金绑定</h4>{list(policy.importedFundingBindings).map((binding,index)=><section key={String(binding.bindingId??index)}>
        <Fields value={binding} fields={['bindingId','instanceId','runId','sourcePolicyId','purposeId']}/>
        <Fields value={binding.fundingBatchRef} fields={['sourceAccountId','fundingBatchId']}/>
      </section>)}
      <h4>退出与暂停指令</h4><Rows value={policy.directives} fields={['directiveId','holdingId','effect','effectiveFrom','validUntil','releaseCondition']}/>
      <Fields value={policy} fields={['revokedDirectiveIds']}/>
      <h4>解除绑定与独立资金来源</h4><Rows value={policy.fundingBindingReleases} fields={['bindingId','independentPurposeId','fundingSourceRef']}/>
    </>}
    {detail.kind==='plan'&&<>
      <h4>形成时的步骤与依赖</h4>{list(row.steps).map((step,index)=><section key={String(step.stepId??index)} className="sb-plan-leg">
        <strong>{display(step.stepId)} · {display(object(step.selection).kind)}</strong>
        <Tag>{step.readiness==='ready'?'形成时条件满足':step.readiness==='blocked'?'形成时未满足':'形成时待核'}</Tag>
        <Tag>{Array.isArray(row.selectedStepIds)&&row.selectedStepIds.includes(step.stepId)?'已选入计划':'未选入计划'}</Tag>
        <Fields value={step.selection} fields={['holdingId','quantity','limitPrice','reasonType','targetBudgetKey','amount','currency','targetWorkbench','targetAccountId','instanceId','runId','ruleId']}/>
        <Fields value={object(step.selection).scope} fields={['kind','roleId','quantity']}/>
        <ProfitProof value={step.lotProfitProof}/>
        <div>依赖：{display(step.dependsOnStepIds)||'无'}；形成时待补：{display(step.blockers)||'无'}</div>
      </section>)}
      <Fields value={row} fields={['selectedStepIds','obligationIds']}/>
    </>}
    {detail.kind==='decision'&&<Fields value={row} fields={['selectedStepIds','obligationIds','reason']}/>}
    {detail.kind==='obligation'&&<>
      <h4>原承诺范围</h4><Fields value={row} fields={['holdingId','assetId','acceptedQuantity','withdrawnQuantity','ruleId']}/>
      <Fields value={row.scope} fields={['kind','roleId','quantity']}/>
      <ProfitProof value={row.lotProfitProof}/>
      {list(row.realizedLotProofs).map((proof,index)=><ProfitProof key={index} value={proof}/>)}
      <h4>已记录外部事件</h4><Rows value={row.events} fields={['eventType','eventId','brokerOrderId','brokerExecutionId','settlementId','occurredAt','quantity','gross','fee','tax','net']}/>
      <Settlements value={row.events} label="已记录到账分项"/>
      <Fields value={row} fields={['includedFillIds','settledFillIds']}/>
    </>}
    {detail.kind==='reconciliation'&&<>
      {!confirmed?<Alert type="warning" message="原确认内容不可核验" description={detail.confirmedInput?.status==='unavailable'
        &&detail.confirmedInput.reason==='CONFIRMED_INPUT_NOT_RETAINED'?'原草稿未保留；当前仅能核对不可变收据。':'原草稿与确认摘要不匹配；未展示未经核实的内容。'}/>:<>
        <Tag color="green">确认内容与收据摘要一致</Tag>
        {(list(confirmed.transferParts).length>0||list(confirmed.transferLinks).length>0)&&<section data-testid="sb-history-transfer-summary">
          <h4>转资事实与关联</h4>
          {list(confirmed.transferParts).length>0&&<Rows value={confirmed.transferParts}
            fields={['transferRef','direction','counterpartyAccountId','currency','gross','fee','net','includedInBalance']}/>}
          {list(confirmed.transferLinks).map((link,index)=>{
            const debit=object(link.debit),credit=object(link.credit)
            return <Descriptions key={index} title="已关联转出与到账" size="small" column={{xs:1,md:2}} items={[
              {key:'source',label:'转出账户',children:display(debit.accountId)},
              {key:'target',label:'到账账户',children:display(credit.accountId)},
              {key:'debit',label:'转出总额 / 费用',children:`${display(debit.gross)} / ${display(debit.fee)} ${display(debit.currency)}`},
              {key:'credit',label:'到账净额 / 费用',children:`${display(credit.net)} / ${display(credit.fee)} ${display(credit.currency)}`},
              {key:'time',label:'到账时间',children:display(credit.occurredAt)},
              {key:'effect',label:'本次资金变化',children:'仅关联已确认事实，不重复增减余额'},
            ]}/>
          })}
        </section>}
        <h4>当时确认的快照</h4>{confirmed.snapshot===null?<p>仅登记证据或补关联，未确认新经济快照。</p>:<>
          <Fields value={confirmed.snapshot} fields={['snapshotId','asOf','sourceSetSha256']}/>
          <Fields value={object(confirmed.snapshot).cash} fields={['currency','availableAmount','frozenAmount','inTransitAmount','asOf','sourceRef']}/>
          <Rows value={object(confirmed.snapshot).holdings} fields={['holdingId','symbol','market','quantity','sellableQuantity','frozenQuantity','costAmount']}/>
        </>}
        <h4>原预留与过渡义务覆盖</h4><Fields value={coverage} fields={['baselineSnapshotVersion','sourceSetSha256']}/>
        <Rows value={coverage.originalRows} fields={['coverageKind','reservationId','legId','brokerOrderId','coveredQuantity','coveredGross','coveredFee']}/>
        <Rows value={coverage.transitionRows} fields={['kind','obligationId','eventId','fillId','settlementId','quantity','gross','fee','tax','net','cashLocation']}/>
        <Settlements value={coverage.transitionRows} label="已覆盖到账分项"/>
        <h4>登记的外部事件</h4><Rows value={confirmed.events} fields={['eventType','eventId','obligationId','brokerOrderId','brokerExecutionId','settlementId','occurredAt','quantity','gross','fee','tax','net']}/>
        <Settlements value={confirmed.events} label="本次登记到账分项"/>
        <h4>计划外变化</h4><Rows value={coverage.externalChanges} fields={['eventId','holdingId','kind','explanation']}/>
        <h4>现金包含证明</h4>{confirmed.cashProof===null?<p>本次未附现金证明。</p>:<>
          <Fields value={confirmed.cashProof} fields={['availableBasis','withdrawableAmount','excludedSettlementIds','asOf','sourceRef']}/>
          <Rows value={object(confirmed.cashProof).unsettledSales} fields={['settlementId','net','includedInAvailable']}/>
        </>}
        <Collapse size="small" items={[{key:'confirmed',label:'原确认内容与来源明细',children:<pre className="sb-draft">{JSON.stringify(confirmed,null,2)}</pre>}]}/>
      </>}
      {list(row.transferAvailabilityContinuities).map((proof,index)=>{
        const claim=object(proof.claim)
        return <section key={String(proof.sha256??index)} data-testid="sb-history-transfer-continuity">
          <h4>到账余款核对</h4>
          <Descriptions size="small" column={1} items={[
            {key:'original',label:'原到账净额',children:`${display(claim.originalNet)} ${display(claim.currency)}`},
            {key:'spent',label:'已含实际付款',children:display(claim.includedSpent)},
            {key:'remaining',label:'同笔到账余款',children:display(claim.remainingNet)},
            {key:'bank',label:'确认时银行可用',children:display(proof.bankAvailable)},
          ]}/>
        </section>
      })}
      {list(row.externalPaymentInclusions).map((proof,index)=>{
        const payment=object(proof.payment),cut=object(payment.includedSnapshotPin)
        return <section key={String(proof.factId??index)} data-testid="sb-history-historical-payment">
          <h4>历史付款包含证明</h4>
          <Descriptions size="small" column={1} items={[
            {key:'paid',label:'历史已付（含费用）',children:`${display(payment.paidAmount)} ${display(payment.currency)}`},
            {key:'time',label:'实际借记时间',children:display(payment.debitedAt)},
            {key:'cash',label:'已含付款的现金时点',children:display(cut.cashAsOf)},
            {key:'event',label:'原外部成交',children:display(payment.brokerExecutionId)},
            {key:'effect',label:'本次新增支出 / 资金归因',children:'0 / 未新增'},
          ]}/>
        </section>
      })}
      {list(row.externalSpendAttributions).map((proof,index)=>{
        const claim=object(proof.claim),fact=object(claim.fact),attribution=object(claim.attribution)
        return <section key={String(proof.key??index)} data-testid="sb-history-external-spend">
          <h4>已确认外部支出归因</h4>
          <Descriptions size="small" column={1} items={[
            {key:'paid',label:'已付金额（含费用）',children:`${display(fact.paidAmount)} ${display(claim.currency)}`},
            {key:'instrument',label:'成交标的',children:display(fact.instrumentId)},
            {key:'event',label:'外部成交',children:display(fact.brokerExecutionId)},
            {key:'time',label:'实际成交时间',children:display(fact.occurredAt)},
            {key:'funding',label:'资金归属',children:attribution.kind==='batch'?'原资金批次':attribution.kind==='independent'?'已核独立资金':'待核'},
          ]}/>
        </section>
      })}
      {list(row.externalSpendAliasContinuations).map((proof,index)=>{
        const claim=object(proof.claim),fact=object(claim.fact)
        return <section key={String(proof.attributionKey??index)} data-testid="sb-history-external-spend-alias">
          <h4>既有支出关联补证</h4>
          <Descriptions size="small" column={1} items={[
            {key:'paid',label:'既有实付金额',children:`${display(fact.paidAmount)} ${display(claim.currency)}`},
            {key:'new',label:'本次新增支出',children:`0 ${display(claim.currency)}`},
            {key:'event',label:'原外部成交',children:display(fact.brokerExecutionId)},
            {key:'aliases',label:'新增关联数',children:list(proof.aliases).length},
          ]}/>
        </section>
      })}
    </>}
    <Collapse size="small" items={[{key:'raw',label:'完整不可变记录与来源摘要',children:<pre className="sb-draft">{JSON.stringify(row,null,2)}</pre>}]}/>
  </div>
}
