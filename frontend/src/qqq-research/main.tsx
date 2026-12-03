import { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

const base = '/api/qqq-research'
async function get(path:string) { const r=await fetch(base+path); const data=await r.json(); if(!r.ok) throw new Error(data.error || `HTTP ${r.status}`); return data }
const configs=['Q0','Q1','Q2','Q3','S0','S1','S2','CASH','STATIC_0256892_BH','STATIC_0256892_M','STATIC_050_M','STATIC_090_M','SPY_BH']
const percent=(v:any)=>v==null?'—':`${(Number(v)*100).toFixed(3)}%`
const value=(v:any)=>v==null?'—':typeof v==='object'?JSON.stringify(v):String(v)
const label:Record<string,string>={COMPLETE:'完整',NO_TRADE:'无交易',BLOCKED:'受阻',CENSORED:'期限未观察完整',COMMON_COMPLETE:'共同完整',BLOCKED_PAIRED_INPUT:'配对输入受阻'}
function Select({title,value:current,onChange,options}:any){return <label>{title}<select aria-label={title} value={current} onChange={e=>onChange(e.target.value)}>{options.map((x:any)=><option key={Array.isArray(x)?x[0]:x} value={Array.isArray(x)?x[0]:x}>{Array.isArray(x)?x[1]:x}</option>)}</select></label>}
function Table({rows,columns,caption}:any){return <div className="table-scroll" tabIndex={0} aria-label={caption}><table><caption>{caption}</caption><thead><tr>{columns.map((c:any)=><th key={c[0]} scope="col">{c[1]}</th>)}</tr></thead><tbody>{rows.map((r:any,i:number)=><tr key={r.id||r.economicKey||i}>{columns.map((c:any)=><td key={c[0]} className={r[c[0]]!==null&&typeof r[c[0]]==='object'?'structured':'scalar'}>{c[2]?c[2](r[c[0]],r):value(r[c[0]])}</td>)}</tr>)}</tbody></table>{!rows.length&&<p className="empty">该范围没有记录；不以零代替缺失结果。</p>}</div>}

function Plot({rows,field,title}:any){
 if(!rows?.length)return <p>无已封存路径。</p>
 const points=rows.map((r:any)=>Number(r[field])), lo=Math.min(...points),hi=Math.max(...points)
 const path=points.map((v:number,i:number)=>`${i?'L':'M'}${50+i/Math.max(1,points.length-1)*890},${185-(v-lo)/(hi-lo||1)*150}`).join(' ')
 return <figure><figcaption>{title} <span>{rows[0].date} 至 {rows.at(-1).date}</span></figcaption><svg viewBox="0 0 980 230" role="img" aria-label={`${title}，${points.length}个已封存每日观测，起点${points[0]}，末值${points.at(-1)}`}><line x1="50" x2="940" y1="185" y2="185" stroke="#cbd5e1"/><path d={path} fill="none" stroke="#1d4ed8" strokeWidth="2.5"/><text x="50" y="22">{hi.toFixed(2)}</text><text x="50" y="210">{lo.toFixed(2)}</text><text x="940" y="210" textAnchor="end">末值 {points.at(-1)?.toFixed(2)}</text></svg><p className="muted">仅绘制封存每日值；未在页面重算收益或研究指标。</p></figure>
}

function App(){
 const [data,setData]=useState<any>(null),[definitions,setDefinitions]=useState<any>(null),[identity,setIdentity]=useState<any>(null),[error,setError]=useState(''),[tab,setTab]=useState('比较')
 const [chain,setChain]=useState('A'),[model,setModel]=useState('P0'),[months,setMonths]=useState('12'),[candidate,setCandidate]=useState('Q1'),[benchmark,setBenchmark]=useState('Q0')
 const [status,setStatus]=useState('COMPLETE'),[offset,setOffset]=useState(0),[tasks,setTasks]=useState<any>(null),[account,setAccount]=useState<any>(null),[accountBusy,setAccountBusy]=useState(false),[ledger,setLedger]=useState('signals'),[field,setField]=useState('total_nav'),[report,setReport]=useState(''),[evidence,setEvidence]=useState<any>(null)
 const accountEpoch=useRef(0)
 const [taskError,setTaskError]=useState(''),[detailError,setDetailError]=useState(''),[pair,setPair]=useState<any>(null)
 useEffect(()=>{Promise.all([get('/summary'),get('/profiles'),get('/identity')]).then(([a,b,c])=>{setData(a);setDefinitions(b);setIdentity(c)}).catch(e=>setError(e.message))},[])
 useEffect(()=>{if(tab!=='账户')return;let live=true;setTasks(null);setTaskError('');setAccount(null);const q=new URLSearchParams({chain,paymentModel:model,config:candidate,months,status,offset:String(offset),limit:'20'});get('/tasks?'+q).then(x=>live&&setTasks(x)).catch(e=>live&&setTaskError(e.message));return()=>{live=false}},[tab,chain,model,candidate,months,status,offset])
 useEffect(()=>{accountEpoch.current++;setOffset(0);setAccount(null);setAccountBusy(false);setDetailError('');setPair(null)},[chain,model,candidate,months,status])
 useEffect(()=>{if(tab!=='证据')return;let live=true;Promise.all([fetch(base+'/report').then(async r=>{if(!r.ok)throw Error('报告读取失败');return r.text()}),get('/evidence')]).then(([r,e])=>{if(live){setReport(r);setEvidence(e)}}).catch(e=>live&&setError(e.message));return()=>{live=false}},[tab])
 async function openAccount(task:any){const id=task.economicKey;const epoch=++accountEpoch.current;setAccountBusy(true);setAccount(null);setPair(null);setDetailError('');try{const a=await get('/account/'+id);if(epoch!==accountEpoch.current)return;setAccount({...a,requestedTask:task});const q=new URLSearchParams({chain,paymentModel:model,candidate,months,benchmark:'Q0',start:a.plan.entry});const list=await get('/comparisons?'+q);if(list.items[0]?.blob){const pairId=list.items[0].blob.split('/').at(-1).replace('.json.gz','');const p=await get('/comparison/'+pairId);if(epoch===accountEpoch.current)setPair(p)}}catch(e:any){if(epoch===accountEpoch.current)setDetailError(e.message)}finally{if(epoch===accountEpoch.current)setAccountBusy(false)}}
 if(error&&!data)return <main className="error" role="alert"><h1>研究结果暂不可用</h1><p>{error}</p><p>请核对封存输入及manifest身份后重新加载。页面未使用替代数据。</p><button onClick={()=>location.reload()}>重新加载</button></main>
 if(!data)return <main aria-busy="true"><p role="status">正在核验并读取封存研究结果…</p></main>
 const groups=Object.values(data.pairGroups).filter((g:any)=>g.chain===chain&&g.paymentModel===model&&g.months===Number(months)&&g.benchmark===benchmark) as any[]
 const group=data.pairGroups[[chain,model,candidate,benchmark,months].join('|')]
 const accounts=account?.account
 const filters=<div className="filters"><Select title="数据链" value={chain} onChange={setChain} options={['A','B']}/><Select title="付款情景" value={model} onChange={setModel} options={['P0','P1','P2','P3']}/><Select title="持有期限（月）" value={months} onChange={setMonths} options={['12','24','36']}/><Select title="配置" value={candidate} onChange={setCandidate} options={configs}/>{tab==='比较'&&<Select title="对照" value={benchmark} onChange={setBenchmark} options={configs}/>}</div>
 return <><header><a className="brand" href="/">FAMS <span>研究档案</span></a><span className="badge">历史条件研究 · INCONCLUSIVE</span><span className="asof">行情截至2015-12-31</span></header><main>
  <section className="heading"><div><h1>QQQ固定规则研究</h1><p>从共同样本比较到每一笔历史账户记录。</p></div><a className="button" href={base+'/download?file=report.md'} download>下载研究报告</a></section>
  <aside className="qualification"><strong>技术已验收，正式F / QQQ-1 / QQQ-2未通过</strong><p>Q1–Q3开发样本相对Q0的配对CAGR差中位均为负；S0–S2缺1999起合法前史，完整原家族结论仍不确定。这里的信号、目标仓位与成交均为历史离线模拟，不能作为当前交易建议。</p></aside>
  <section className="scope" aria-label="完整任务分母"><div><strong>{data.totalTaskRows.toLocaleString()}</strong><span>原计划任务</span></div>{Object.entries(data.taskCounts).map(([k,n]:any)=><div key={k}><strong>{n.toLocaleString()}</strong><span>{label[k]} <small>{k}</small></span></div>)}</section>
  <p className="muted scope-note">49个定义 · 13配置 · {data.canonicalAccounts.toLocaleString()}个不同有效输入账户 · {data.aliasedEligibleTasks.toLocaleString()}个复用引用不增加独立样本 · {data.comparisonRows.toLocaleString()}条比较记录</p>
  <nav aria-label="研究视图">{['比较','配置与规则','账户','证据'].map(t=><button key={t} aria-current={tab===t?'page':undefined} onClick={()=>setTab(t)}>{t}</button>)}</nav>
  {error&&<p role="alert" className="error">{error}</p>}
  {(tab==='比较'||tab==='账户')&&filters}
  {tab==='比较'&&<section><div className="section-title"><h2>共同样本比较</h2><span>候选 − 对照；不作显著性或晋升推断</span></div><p>链A：QQQ/SPY 2003-09-10至2015-12-31；链B：仅QQQ 2004-12-01至2011-03-22。A/B可经济使用的重叠段同源，不构成独立验证。</p>
   {group?<><div className="comparison-strip"><div><span>{candidate} / {benchmark}</span><strong>{group.pairedComplete} / {group.scheduled}</strong><span>共同完整 / 原计划配对</span></div><div><span>CAGR差中位</span><strong className={group.pairedDeltaDistributions.cagr.p50<0?'negative':''}>{group.pairedDeltaDistributions.cagr.p50==null?'—':(group.pairedDeltaDistributions.cagr.p50*100).toFixed(3)+' pp/年'}</strong><span>有效N {group.pairedDeltaDistributions.cagr.n}</span></div><div><span>配对受阻</span><strong>{group.blockedPaired}</strong><span>{group.firstCommonStart||'无共同起点'} 至 {group.lastCommonStart||'无共同起点'}</span></div></div>
   <Table caption="封存配对差分布；先逐账户相减，再取nearest-rank分位数" rows={Object.entries(group.pairedDeltaDistributions).map(([name,d]:any)=>({name,...d}))} columns={[["name","指标"],["n","有效N"],...[['p25','下四分位'],['p50','中位'],['p75','上四分位'],['min','最小'],['max','最大']].map(([k,l])=>[k,l,(v:any)=>v==null?'—':Number(v).toFixed(6)]),['nullReason','缺失原因']]}/></>:<p className="empty" role="status">此配置/对照/付款情景没有登记配对，不能据此推导零收益。P2/P3仅为SPY固定争议付款日账本控制。</p>}
   <Table caption={`链${chain} / ${model} / ${months}月 / 对照${benchmark}全部已登记比较；CAGR差为百分点/年，MDD绝对值为百分比`} rows={groups} columns={[["candidate","配置"],["pairedComplete","共同N"],["scheduled","原计划N"],["blockedPaired","受阻N"],["pairedDeltaDistributions","CAGR差中位 (pp/年)",(d:any)=>d.cagr.p50==null?'—':(d.cagr.p50*100).toFixed(3)],["candidateMedianAbsMDD","候选|MDD|",percent],["benchmarkMedianAbsMDD","对照|MDD|",percent]]}/>
   <p className="note">重叠持有窗口并非独立样本。上表原始差分布为封存指标单位：收益/回撤/暴露为小数，成本为USD，其他为原指标比率。仅CAGR摘要换算为百分点，不将中位差误作中位数之差。</p>
  </section>}
  {tab==='配置与规则'&&<section><h2>全部13配置与49个预注册定义</h2><p>冻结合同09；真实研究合同hash：<code>{definitions.researchContractSHA256}</code>。本页未修改规则或运行参数搜索。</p><div className="rules">{configs.map(c=><article key={c}><h3>{c}<span className={'tag '+(c.startsWith('S')&&c!=='SPY_BH'?'blocked':'')}>{['S0','S1','S2'].includes(c)?'前史受阻':'冻结规则'}</span></h3><p>{definitions.rules[c]}</p></article>)}</div>
   <Table caption="全部49定义及自身原计划分母；控制角色不等于新增经济证据" rows={definitions.definitions.map((p:any)=>({...p,...data.profiles[p.id]}))} columns={[["id","定义"],["role","角色"],["scheduled","原计划N"],["states","全部状态"],["actualEconomicValuesOpened","有实际值"],["months","各期限分母"]]}/>
  </section>}
  {tab==='账户'&&<section><h2>历史账户与执行记录</h2><p>5000 USD模拟本金；整数份额、next-open、每边5bps滑点、佣金0、零现金息/rf、理论瞬时结算；未付应收不可融资。到期按预定收盘退出。</p><div className="filters"><Select title="任务状态" value={status} onChange={setStatus} options={Object.keys(label).slice(0,4).map(k=>[k,label[k]])}/></div>
   {taskError?<p role="alert" className="error">任务读取失败：{taskError}</p>:!tasks?<p role="status">正在读取历史任务…</p>:<><p role="status">筛选结果 {tasks.total} 条；显示 {tasks.total?offset+1:0}–{Math.min(offset+20,tasks.total)}。受阻及期限不足任务不生成账户。</p><Table caption="原计划任务；复用标志不增加独立账户" rows={tasks.items} columns={[["start","起投日"],["end","到期日"],["status","状态",(v:string)=>label[v]],["alias","复用"],["reason","原因"],["economicKey","明细",(id:string,row:any)=>id?<button className="link-button" onClick={()=>openAccount(row)}>查看账户 {id.slice(0,8)}</button>:'无可执行账户']]}/><div className="pagination"><button disabled={!offset} onClick={()=>setOffset(Math.max(0,offset-20))}>上一页</button><button disabled={offset+20>=tasks.total} onClick={()=>setOffset(offset+20)}>下一页</button></div></>}
   {accountBusy&&<p role="status">正在校验账户结果…</p>}{detailError&&<p role="alert" className="error">账户读取失败：{detailError}</p>}
   {accounts&&<article className="account" data-testid="account"><h2>{accounts.config} 历史模拟账户</h2><p><code>{account.economicKey}</code></p><p>{account.plan.entry} 至 {account.plan.end} · {label[accounts.status]} · 请求付款情景 {account.requestedTask.paymentModel}</p><p className="note">请求任务 <code>{account.requestedTask.id}</code>；封存代表账户的付款标记为 {account.inputIdentity.paymentModel}。{account.requestedTask.alias?'此任务复用相同有效输入账户，不增加独立样本；所选情景不改写代表账户原始身份。':'此任务引用自身代表账户。'}</p><Select title="历史路径" value={field} onChange={setField} options={[["total_nav","总净值（USD）"],["cash","可用现金（USD）"],["shares","持有份额"],["receivable","应收（USD）"],["securities","证券市值（USD）"]]}/><Plot rows={accounts.daily} field={field} title={{total_nav:'总净值（USD）',cash:'可用现金（USD）',shares:'持有份额',receivable:'应收（USD）',securities:'证券市值（USD）'}[field]}/>
    <Table caption="封存账户指标；—保留null，不代零" rows={Object.entries(accounts.metrics).filter(([k])=>k!=='drawdown_episodes').map(([k,v])=>({k,v}))} columns={[["k","指标"],["v","封存值"]]}/>
    {pair&&<Table caption="同起点/期限/情景对Q0的封存配对指标；仅描述，不作alpha显著性推断" rows={Object.entries(pair.metrics).map(([k,v])=>({k,v}))} columns={[["k","指标"],["v","封存值"]]}/>}
    <Table caption="封存回撤段（未重算）" rows={accounts.metrics.drawdown_episodes||[]} columns={Object.keys(accounts.metrics.drawdown_episodes?.[0]||{reason:''}).map(k=>[k,k])}/>
    <div className="ledger-tabs" aria-label="账户记录类型">{[['signals','历史信号/目标动作'],['orders','订单'],['fills','成交'],['events','事件'],['daily','逐日账本']].map(([k,l])=><button aria-pressed={ledger===k} key={k} onClick={()=>setLedger(k)}>{l} ({accounts[k]?.length||0})</button>)}</div>
    <Table caption={`历史${ledger}完整记录；表格内滚动查看`} rows={accounts[ledger]||[]} columns={Array.from(new Set((accounts[ledger]||[]).flatMap((r:any)=>Object.keys(r)))).map(k=>[k,k])}/>
    <details><summary>独立证明与输入身份</summary><pre>{JSON.stringify({inputIdentity:account.inputIdentity,fileIdentity:account.fileIdentity,proof:account.proof},null,2)}</pre></details>
   </article>}
  </section>}
  {tab==='证据'&&<section><h2>报告、假设与可复现证据</h2><p>正式研究manifest：<code>{identity.resultManifestSHA256}</code></p><p>publication manifest：<code>{identity.publicationManifestSHA256}</code></p><p>原目录114条分配不等于完整事件史；SPY 2006-06-16付款日未知，遗漏事件效应未量化。供应商日线未证实为正常交易时段。A/B同源的一致性不能消除共同错误。</p><p>P0：已列候选付款日入现金，未知留应收；P1：所有分配留应收；两者非严格收益上下界。P2/P3：仅SPY争议事件分别假设2006-06-16/2006-07-31，属于固定账本控制，不是历史修订。</p><p>付款敏感性分组及全部假设直接保留在summary导出；控制路径相同不证明现金约束未来无影响。原保守余额2经济/0控制保持休眠。</p>
   <div className="downloads">{['report.md','summary.json','profiles.json','task-index.jsonl','canonical-index.jsonl','comparison-index.jsonl','payment-controls.jsonl'].map(f=><a className="button" key={f} href={base+'/download?file='+f} download>下载 {f}</a>)}</div><p>下载为完整未筛选封存索引，包含原始分母与身份；不导出原始行情输入。每个文件的bytes和SHA256见正式证据索引。</p><a className="button" href={base+'/evidence'} download="qqq-evidence.json">下载证据索引</a><details><summary>原始条件研究报告</summary><pre className="report">{report||'正在读取…'}</pre></details><details><summary>付款敏感性与全部假设</summary><pre>{JSON.stringify({paymentSensitivity:data.paymentSensitivity,assumptions:data.assumptions,budgets:data.budgets},null,2)}</pre></details><details><summary>正式输入身份</summary><pre>{JSON.stringify(evidence?.inputIdentities||{},null,2)}</pre></details>
  </section>}
  <footer>QQQ封存研究只读视图 · 2016+验证及最终holdout未打开 · 未部署生产、未发送订单、未分配资金。<br/><code>{identity.resultManifestSHA256}</code></footer>
 </main></>
}
createRoot(document.getElementById('root')!).render(<App/>);
