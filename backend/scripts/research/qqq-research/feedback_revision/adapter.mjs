// Presentation revision only; parent v2 and original accepted sources remain immutable.
import {deploymentAdapter} from '../deployment_v2/adapter.mjs'
const labels={Q0:'Q0',Q1:'Q1',Q2:'Q2',Q3:'Q3',S0:'S0',S1:'S1',S2:'S2',CASH:'现金',STATIC_0256892_BH:'25.69%买持',STATIC_0256892_M:'25.69%月调',STATIC_050_M:'50%月调',STATIC_090_M:'90%月调',SPY_BH:'SPY买持'}
const common='同本金5000美元、整数份额、不借贷，每边5bps滑点、佣金0；收盘信号后下一合法交易日开盘成交，预定到期收盘退出。分红按P0登记现金或不可用应收；未知付款不捏造到账；现金息与无风险收益情景为0。'
const rules={
Q0:'起投日开盘买入可负担的最大整数QQQ份额，之后不主动调仓；分配留现金，到期卖出。没有均线预热要求。',
Q1:'仅在月末比较当日信号收盘与含当日的200日均线：高于均线目标100%QQQ，否则（含相等）目标0%。起投前最后已完成月末须有200个合法session；不足则受阻。下一开盘执行，其他日不因日内价格穿越交易。',
Q2:'月末高于SMA200的101%进入100%QQQ，低于99%退出为现金；处在99%至101%滞回带内保持原状态。新账户初始现金，带内不继承旧账户持仓。需200日及合法月末预热，下一开盘执行。',
Q3:'沿Q1月末趋势过滤：非正趋势目标0%；正趋势时权重min(100%,15%/最近20日年化波动率)。20个收益需21个合法收盘，样本标准差乘sqrt252；零波动权重100%，非法输入受阻。每个月末均再平衡，即使目标权重相同；不开杠杆。下一开盘用当时权益、费用及可用现金求可负担整数份额，未付应收不用于买入。',
S0:'起投前H为从QQQ首个1999年合法session起的因果信号历史最高收盘；首档前可创新高，首档后锁定。回撤30%至70%每5个百分点买初始本金10%，每档一次，最多90%。首档后跟踪信号收盘低点L；反弹每20%一档卖剩余股数15%向下取整。新低重置卖档、不重置买预算；首档后收复H下一开盘清仓。期限内只有一轮，清仓后持现金，不自动重启。当前缺合格1999早期H前史，受阻；不能用2003后局部高点替代。',
S1:'沿S0的H锁定、低点反弹卖剩余15%、收复H退出和单轮生命周期；买档改为回撤15/20/25%各买初始本金5%，30/35/40%各买10%，45%买5%，最多50%。每档仅一次，不自动补预算或重启。当前缺1999起合法H前史，受阻。',
S2:'H更新/锁定沿S0：回撤10%与20%分别买初始本金16.1304%与9.5588%，各档一次。相对加权买入成本上涨20%卖floor(60%持仓)，上涨35%卖余量；两线同日跨过合并全卖。首次止盈取消剩余买档；仅买第一档也可止盈，清仓后不rearm。S2没有S0/S1的收复H额外退出。当前缺1999起合法H前史，受阻。',
CASH:'零息现金对照：全期持有5000美元现金，没有证券成交；0收益是该完整无交易账户的真实结果，不代表其他策略缺失样本可填0。',
STATIC_0256892_BH:'起投日用约25.6892%本金买QQQ整数份额，其余现金；此后不再平衡，实际权重随行情变化，不保证一直等于目标。',
STATIC_0256892_M:'QQQ目标25.6892%，余量现金；每月末生成再平衡，下一开盘按实际权益、成本与可用现金求整数份额，不用未来收盘价格决定开盘数量。',
STATIC_050_M:'QQQ目标50%，其余现金；每月末再平衡，下一开盘执行。它是Q1/Q2/Q3原冻结统一资格静态对照，用于区分降低暴露与择时效果。',
STATIC_090_M:'QQQ目标90%，其余现金；每月末再平衡，下一开盘执行。用于S0的固定暴露对照，不按策略实际平均仓位事后调整目标。',
SPY_BH:'起投日开盘买入可负担的最大整数SPY份额，分红留现金，到期收盘卖出；使用SPY自身的价格与事件，不用QQQ价格替代。'
}
const css='.six .summary-strategies{display:flex;flex-wrap:nowrap;gap:6px;overflow-x:auto;max-width:100%;padding:10px 0;scrollbar-width:thin}.six .summary-strategies button{flex:0 0 auto;white-space:nowrap;min-height:44px;padding:8px 10px;font-size:13px}.six .summary-strategies button[aria-pressed="true"]{background:#1d4ed8;color:#fff;border-color:#1d4ed8}.six .summary-strategies button:focus-visible,.six .compare-options summary:focus-visible{outline:3px solid #2563eb;outline-offset:2px}.six .strategy-selector{position:static;max-height:none}.six .compare-options{margin:16px 0}.six .compare-options summary{cursor:pointer;min-height:44px;padding:12px;background:#eef3f8}.six .section-title{display:block}.six .strategy-detail-button{margin:8px 0}.six .summary-strategies small{margin-left:3px}'
export function feedbackAdapter(frontend,options={}){
 const base=deploymentAdapter(frontend,options);let source=base.adapted
 function replace(from,to){if(source.split(from).length!==2)throw Error('FEEDBACK_ANCHOR:'+from.slice(0,70));source=source.replace(from,to)}
 const originalRules=source.match(/const RULES:Record<string,string>=\{[^\n]+\}\n/);if(!originalRules)throw Error('FEEDBACK_RULES');replace(originalRules[0],'const RULES:Record<string,string>='+JSON.stringify(rules)+'\nconst SHORT_NAMES:Record<string,string>='+JSON.stringify(labels)+'\nconst COMMON_RULES='+JSON.stringify(common)+'\nconst FEEDBACK_CSS='+JSON.stringify(css)+'\n')
 replace('return <div className="six"><header>','return <div className="six"><style>{FEEDBACK_CSS}</style><header>')
 replace('<Select label="摘要策略" value={focusStrategy} onChange={setFocusStrategy} options={data.profiles.map((p:any)=>p.config)}/>','')
 const control='<div className="summary-strategies" role="group" aria-label="摘要策略">{data.profiles.map((p:any)=><button type="button" key={p.config} data-strategy={p.config} aria-label={p.config+" 策略摘要"} aria-pressed={focusStrategy===p.config} onClick={()=>setFocusStrategy(p.config)} onDoubleClick={()=>{setFocusStrategy(p.config);setSummaryModal(data.primary.find((r:any)=>r.config===p.config))}}>{SHORT_NAMES[p.config]||p.config}{["S0","S1","S2"].includes(p.config)&&<small>受阻</small>}</button>)}</div><button className="strategy-detail-button" type="button" onClick={()=>setSummaryModal(data.primary.find((r:any)=>r.config===focusStrategy))}>查看所选策略说明</button><p className="note">单击选择摘要，双击策略按钮查看运行规则；键盘或触屏可使用“查看所选策略说明”。</p>'
 replace('<h2>1. 回测范围与结论摘要</h2></div>','<h2>1. 回测范围与结论摘要</h2></div>'+control)
 const selector=source.match(/  <div className="strategy-selector" aria-label="比较策略">[^\n]+<\/div>\n/);if(!selector)throw Error('FEEDBACK_COMPARISON');replace(selector[0],'');replace('<div className="starts">','<details className="compare-options"><summary>比较策略（多选）</summary>'+selector[0].trim()+'</details><div className="starts">')
 replace('<p>{RULES[summaryModal.config]}</p>','<p>{RULES[summaryModal.config]}</p><p>{COMMON_RULES}</p><p>摘要单选只改变摘要指标；比较策略多选单独控制曲线。该说明不是当前交易建议，受阻项不显示虚构绩效。</p>')
 replace('该策略没有合格主回放，保留受阻，不填零。','该策略没有合格主回放：历史H缺失、预热不足或来源字段未合格会阻塞账户；保留原始原因，不填零。')
 replace('空白不等于0%。','空白不等于0%。可能为历史H缺失、预热不足、来源字段未合格或持有期尚不完整（截尾），请结合完整/计划N及状态分母查看。')
 return {...base,adapted:source,plugin:{...base.plugin,name:'qqq-feedback-revision-v1',load(id){if(id==='\0qqq-accepted-app')return source}}}
}
