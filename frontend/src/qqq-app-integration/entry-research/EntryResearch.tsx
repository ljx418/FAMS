import { useState } from 'react'
import { Alert, Button, Card, Modal, Tag, Tabs, Typography } from 'antd'
import packet from './payload'
import './entryResearch.css'

const arms = ['E0', 'E1', 'E2', 'E3']
const profiles: Record<string,string> = { STANDARD18: '标准收费 · 18美元', TTC_REGULAR: '普通交易荟 · 资格待核', TTC_SELECTED: '优惠交易荟 · 资格/有效期待核' }
const titles: Record<string,string> = { E0:'立即投入', E1:'四次分批', E2:'固定锚再跌5%', E3:'200日均线确认' }
const rules: Record<string,string> = {
 E0:'原首个合法交易日开盘参考，购买费用预留后最大可负担整数份；买后持有至预定研究终点。它是收益比较基准，不代表个人账户应满仓。',
 E1:'首日及其后1/2/3自然月对应日向后首个合法交易日，各批总支出含费不超过1250美元，余款不追加到后续批次。分批改变投入节奏，不提供亏损上限。',
 E2:'从固定起投前常规收盘P0开始，首次完整收盘≤0.95×P0，下一合法开盘参考。当前锚608.45、精确阈值578.0275美元；不是从历史高点跌5%。显示578.03不改变精确比较。最迟原第63交易日开盘参考，不延长等待。',
 E3:'最近完整QQQ收盘严格高于当期因果200交易日均线，下一合法开盘参考；初始已满足则首日。最迟原第63交易日开盘参考。均线随新数据更新，不是固定价格或IXIC的短期均线。仅过滤首次入场，不是Q1的长期退出再入场规则。'
}
const fields = [
 ['permission','美股证券交易权限及QQQ可交易'],['fee','实际费用套餐与有效期'],['cash','已结算美元购买力（金额或范围）'],
 ['bucket','QQQ风险桶上限 / 占可投资资产比例'],['loss','可承受损失金额 / 比例'],['horizon','持有期限及必须用钱日期']
]
export function validPacket(p:any) {
 try {
  const record=(v:any)=>v!==null&&typeof v==='object'&&!Array.isArray(v)
  const decimal=(v:any)=>typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v)&&Number.isFinite(Number(v))
  const date=(v:any)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v
  const timestamp=(v:any)=>typeof v==='string'&&/T.*(?:Z|[+-]00:00)$/.test(v)&&Number.isFinite(Date.parse(v))
  if(!record(p)||p.schema!=='QQQ_ENTRY_RESEARCH_747_V1'||p.researchPrincipalUSD!==5000||p.executionReady!==false||p.sourceFactsSHA256!==packet.sourceFactsSHA256||p.marketAsOfSession!=='2026-11-20'||typeof p.version!=='string'||!p.version||!timestamp(p.snapshotObservedUTC))return false
  if(!Array.isArray(p.allCells)||p.allCells.length!==36||!p.allCells.every((r:any)=>record(r)&&arms.includes(r.arm)&&Object.prototype.hasOwnProperty.call(profiles,r.profile)&&[12,24,36].includes(r.months)&&r.n===({12:108,24:96,36:84} as Record<number,number>)[r.months]&&[r.medianCAGR,r.medianMDD,r.medianDeltaCAGR,r.worstMDD,r.median_totalCost,r.median_maxUnderwaterDays].every(Number.isFinite)&&r.median_maxUnderwaterDays>=0&&r.median_totalCost>=0)||new Set(p.allCells.map((r:any)=>`${r.arm}|${r.profile}|${r.months}`)).size!==36)return false
  if(!record(p.features)||!['QQQ','SPY'].every(symbol=>{const f=p.features[symbol];return record(f)&&f.symbol===symbol&&f.currency==='USD'&&f.asOfSession===p.marketAsOfSession&&decimal(f.P0)&&Number(f.P0)>0&&decimal(f.SMA200)&&Number(f.SMA200)>0}))return false
  if(!record(p.campaign)||!date(p.campaign.deadlineDate)||p.campaign.deadlineSessionOrdinal!==63||p.campaign.researchBucketUSD!=='5000'||p.campaign.anchorSession!==p.marketAsOfSession||!date(p.campaign.firstSession)||!Array.isArray(p.campaign.batches)||p.campaign.batches.length!==4||!p.campaign.batches.every((b:any,i:any)=>record(b)&&b.batch===i+1&&date(b.date)&&b.totalSpendCapUSD==='1250'))return false
  if(!Array.isArray(p.referenceQuotes)||p.referenceQuotes.length!==6||!p.referenceQuotes.every((q:any)=>record(q)&&['E0','E1'].includes(q.arm)&&Object.prototype.hasOwnProperty.call(profiles,q.profile)&&Number.isInteger(q.shares)&&q.shares>=0&&decimal(q.commissionUSD)&&decimal(q.spendUSD)&&q.actualOrderShares===null&&q.referenceOnly===true)||new Set(p.referenceQuotes.map((q:any)=>q.arm+'|'+q.profile)).size!==6)return false
  if(!Array.isArray(p.calendar)||p.calendar.length<=300||!p.calendar.every((r:any,i:any)=>record(r)&&date(r.date)&&timestamp(r.openUTC)&&timestamp(r.closeUTC)&&Date.parse(r.openUTC)<Date.parse(r.closeUTC)&&r.closeUTC.slice(0,10)===r.date&&(i===0||p.calendar[i-1].date<r.date)))return false
  return p.calendar.some((r:any)=>r.date===p.marketAsOfSession)&&p.calendar.some((r:any)=>r.date===p.campaign.deadlineDate)
 } catch {return false}
}

const percent=(n:number)=>`${(n*100).toFixed(2)}%`
const money=(n:number|string)=>Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
export default function EntryResearch() {
 const [profile,setProfile]=useState('STANDARD18'),[months,setMonths]=useState(12),[rule,setRule]=useState<string|null>(null)
 const [answers,setAnswers]=useState<Record<string,string>>({}),[exported,setExported]=useState(false)
 if(!validPacket(packet))return <Alert type="error" showIcon message="建仓研究包身份或字段不符，已停止展示" description="缺失没有填零，也没有生成实际仓位。" />
 const rows=packet.allCells.filter(r=>r.profile===profile&&r.months===months)
 const completed=packet.calendar.filter(r=>Date.parse(r.closeUTC)<=Date.now())
 const freshnessKnown=Date.now()<=Date.parse(packet.calendar[packet.calendar.length-1].closeUTC)
 const snapshotCurrent=freshnessKnown&&completed.at(-1)?.date===packet.marketAsOfSession
 const missing=fields.filter(([key])=>!answers[key]?.trim())
 const download=()=>{
  const b=new Blob([JSON.stringify({type:'QQQ_RESEARCH_REFERENCE_NOT_ORDER',version:packet.version,sourceFactsSHA256:packet.sourceFactsSHA256,marketAsOfSession:packet.marketAsOfSession,researchPrincipalUSD:5000,selectedHistoricalScenario:{profile,months},historicalResults:rows,personalUnverifiedDraft:answers,missing:missing.map(([,label])=>label),executionReady:false,actualOrderShares:null,actualCashUSD:null,actualPositions:null},null,2)],{type:'application/json'})
  const url=URL.createObjectURL(b),a=document.createElement('a');a.href=url;a.download='QQQ研究摘要_非交易指令.json';a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);setExported(true)
 }
 const comparison=<>
  <p>2016—2025月首起点 · 同本金5,000 USD · 整数份额 · 个人税前。此表含汇丰研究费用；下方原六图为佣金0模型，两者分别展示。</p>
  <div className="qqq-entry-controls">
   <label>收费情景 <select aria-label="建仓收费情景" value={profile} onChange={e=>setProfile(e.target.value)}>{Object.entries(profiles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
   <label>历史持有期 <select aria-label="建仓历史持有期" value={months} onChange={e=>setMonths(Number(e.target.value))}>{[12,24,36].map(n=><option key={n} value={n}>{n}个月</option>)}</select></label>
  </div>
  <div className="qqq-entry-table" role="region" aria-label="首次建仓净成本比较表" tabIndex={0}><table data-testid="qqq-entry-comparison"><thead><tr>{['方式/规则','完整N','CAGR中位','对E0配对年化差','MDD中位','最差MDD','最大水下日中位','总费用中位USD'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.arm} data-entry-arm={r.arm}><td><button className="qqq-entry-link" onClick={()=>setRule(r.arm)} aria-label={`查看${r.arm}建仓规则`}>{r.arm} · {titles[r.arm]}</button></td><td>{r.n}</td><td>{percent(r.medianCAGR)}</td><td>{(r.medianDeltaCAGR*100).toFixed(2)}个百分点</td><td>{percent(r.medianMDD)}</td><td>{percent(r.worstMDD)}</td><td>{r.median_maxUnderwaterDays}</td><td>{r.median_totalCost.toFixed(3)}</td></tr>)}</tbody></table></div>
  <p className="qqq-entry-note">原3456条账户路径，288个完整期限起点；72个截尾期限起点未作为完整样本执行。起点/期限重叠，比例不是未来胜率。水下天数为各账户最长观测水下自然日的中位数，未修复不等于已修复。收费是已封存研究模型，优惠资格未确认。</p>
  <Alert showIcon type="warning" message="没有经济晋升：等待或分批未证明稳定优于立即投入" description="标准收费各期限、各方式的最差历史最大回撤均超过30%。降低佣金不等于策略有效，分批也不是亏损保护。" />
 </>
 const conditions=<>
  <Alert type={snapshotCurrent?'info':'warning'} showIcon message={snapshotCurrent?'封存快照覆盖本机日历参考的最新完成交易日':'当前判断暂停：封存快照已过期或日历范围不足'} description="仅按打开页面时的本机时钟与封存日历参考；不是实时行情校验。以下条件与价格保留为历史快照，不生成交易指令。" />
  <div className="qqq-entry-metrics"><div><span>市场数据截止</span><strong>{packet.marketAsOfSession}</strong></div><div><span>QQQ常规收盘 · USD</span><strong>{packet.features.QQQ.P0}</strong></div><div><span>QQQ当期SMA200</span><strong>{packet.features.QQQ.SMA200}</strong></div><div><span>原第63交易日截止</span><strong>{packet.campaign.deadlineDate}</strong></div></div>
  <p>快照观察于{packet.snapshotObservedUTC}。当前展示封存快照，不是实时可成交报价；未来开盘未知。日期过期时不能据此下单，页面不会后台自动更新。</p>
  <div className="qqq-entry-table" role="region" aria-label="近期纸面条件" tabIndex={0}><table data-testid="qqq-entry-conditions"><thead><tr><th>方式</th><th>快照条件</th><th>目标/阈值</th></tr></thead><tbody><tr><td>E0</td><td>原首日纸面条件</td><td>2026-11-23</td></tr><tr><td>E1</td><td>四批排期，每批含费≤1250美元</td><td>11/23、12/23、2027/1/25、2/23</td></tr><tr><td>E2</td><td>未触发 · WAIT_CONDITION</td><td>收盘≤578.0275，或原第63日截止</td></tr><tr><td>E3</td><td>未触发 · 收盘低于200线</td><td>当期收盘严格&gt;当期SMA200，或原第63日截止</td></tr></tbody></table></div>
  <p>错过目标开盘标记late/未确认，不伪造准时成交。E1下一批排期不抹去已过批次。2027日历为规则生成，突发休市或未知公司行动须暂停。</p>
  <h3>固定研究桶的费用与整数参考</h3><p>下列沿用快照的12个月费用准备情景，不随上方历史持有期或个人输入变化，也不是实际最大下单份额。</p>
  <div className="qqq-entry-table" role="region" aria-label="快照整数份额参考" tabIndex={0}><table><thead><tr><th>方式</th><th>收费情景</th><th>参考整数份</th><th>佣金USD</th><th>支出USD</th></tr></thead><tbody>{packet.referenceQuotes.map((q:any)=><tr key={q.arm+q.profile}><td>{q.arm}</td><td>{profiles[q.profile]}</td><td>{q.shares}</td><td>{money(q.commissionUSD)}</td><td>{money(q.spendUSD)}</td></tr>)}</tbody></table></div>
  <Alert type="warning" showIcon message="暂停实际执行：账户条件未核实" description="实际费用资格、已结算现金、个人风险政策、未来开盘与先前实际成交未知。实际现金/持仓/下单份额为未知；executionReady=false。缺数据或null不代表空仓、清仓或卖出信号。" />
 </>
 const readiness=<>
  <p>仅在本页内存填写非秘密摘要，不保存到服务端或浏览器存储。不要填写账号、密码、验证码、税号或证件。美元存款账户不等于已开通美股证券权限。</p>
  <div className="qqq-entry-form">{fields.map(([key,label])=><label key={key}>{label}<input aria-label={label} value={answers[key]||''} maxLength={200} autoComplete="off" onChange={e=>{setAnswers({...answers,[key]:e.target.value});setExported(false)}} placeholder="未知可留空" /></label>)}</div>
  <p role="status" data-testid="qqq-readiness-status">{missing.length?`仍有${missing.length}项未填写`:'摘要已填写，尚未经银行或独立核实'}；执行资格仍未通过。研究本金保持5,000美元，个人输入不改变既有回测或参考份额。</p>
  <Button onClick={download}>导出研究摘要（非交易指令）</Button>{exported&&<p role="status">已生成本地研究摘要；包含你填写的非秘密草稿，请自行保管。</p>}
  <p>报价时段/bid-ask、订单类型、结算、税务及预扣资格须实际执行前向银行核对；本页不提供个人税务结论。填完不构成策略选择或资金授权。</p>
 </>
 const conclusion=<>
  <Typography.Paragraph>技术验收与人工研究接受已完成；正式F、经济晋升和交易资格均未取得。E0保留为收益比较基准；E1是收益/回撤/等待取舍；E2没有总体配对收益优势；E3大量样本初始已满足均线而与E0持平。均不是未来收益预测。</Typography.Paragraph>
  <Typography.Paragraph>原Q0–Q3研究与首次建仓E0–E3研究不同。前者研究长期持有/防守/再平衡，后者只比较首次入场，不能将E3当作持续清仓再入场。截图中的IXIC纳斯达克综合指数也不是QQQ跟踪的纳斯达克100。</Typography.Paragraph>
  <p className="qqq-entry-note">净成本来源691 · 近期输入718/735 · 总研究人工接受745。历史模型2016—2025已暴露且样本重叠，不是新独立hold-out。源事实身份：<code>{packet.sourceFactsSHA256}</code></p>
 </>
 return <Card className="qqq-entry" title="首次建仓研究 · 净成本与准备" extra={<Tag color="blue">零资金研究</Tag>} data-testid="qqq-entry-research" data-version={packet.version}>
  <Tabs items={[{key:'cost',label:'净成本比较',children:comparison},{key:'conditions',label:'近期纸面条件',children:conditions},{key:'readiness',label:'个人准备',children:readiness},{key:'conclusion',label:'研究结论',children:conclusion}]} />
  <Modal title={rule?`${rule} · ${titles[rule]}`:''} open={Boolean(rule)} onCancel={()=>setRule(null)} footer={<Button onClick={()=>setRule(null)}>关闭规则</Button>}><Typography.Paragraph>{rule&&rules[rule]}</Typography.Paragraph><Typography.Paragraph type="secondary">5000美元是假定研究桶；先预留适用费用再求整数份。实际购买力未知，禁止融资、自动下单或将应收当可用现金。</Typography.Paragraph></Modal>
 </Card>
}
