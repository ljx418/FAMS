// Shared ECharts options for static research exports and the read-only local preview.
export const palette=['#1d4ed8','#047857','#b45309','#9333ea','#be123c','#0e7490','#334155','#65a30d','#c2410c','#7c3aed','#0891b2','#dc2626','#4d7c0f'];
export const pct=v=>v==null?'—':(Number(v)*100).toFixed(2)+'%';
export const number=v=>v==null?'—':Number(v).toLocaleString('en-US',{maximumFractionDigits:2});
export const pointLabel=p=>p.date+(p.phase==='INITIAL_CASH'?' · 0 入场前':' · 1 收盘');
const base=title=>({animation:false,backgroundColor:'#fff',color:palette,title:{text:title,left:12,textStyle:{fontSize:16}},tooltip:{trigger:'axis'},legend:{type:'scroll',top:35},grid:{left:65,right:20,top:85,bottom:70},textStyle:{fontFamily:'sans-serif'},dataZoom:[{type:'inside'},{type:'slider',bottom:12}]});
export function lines(accounts,field,title){
 const dates=[...new Set(accounts.flatMap(a=>a.points.map(pointLabel)))].sort();
 return {...base(title),xAxis:{type:'category',data:dates,axisLabel:{formatter:s=>s.slice(0,10)}},yAxis:{type:'value',name:field==='nav'?'USD':'%'},series:accounts.map(a=>({name:a.config+' · '+a.entry,id:a.key,type:'line',showSymbol:false,connectNulls:false,data:a.points.map((p,i)=>({value:[pointLabel(p),field==='nav'?Number(p.nav):p[field]==null?null:Number(p[field])*100],accountKey:a.key,pointIndex:i}))}))};
}
export function summary(d){return {...base('2016—2025连续账户 · 年化收益与最大回撤'),dataZoom:[],legend:{top:35},grid:{left:65,right:20,top:80,bottom:125},xAxis:{type:'category',data:d.primary.map(r=>r.config),axisLabel:{rotate:38,fontSize:10}},yAxis:{type:'value',name:'%'},series:[{name:'CAGR',type:'bar',data:d.primary.map(r=>Number(r.metrics.cagr)*100)},{name:'最大回撤',type:'bar',data:d.primary.map(r=>Number(r.metrics.mdd)*100)}]};}
export function matrix(d){
 const fields=[['策略',null],['期末资产USD','final_total_nav'],['CAGR','cagr'],['最大回撤','mdd'],['水下自然日','max_observed_underwater_calendar_days'],['Sharpe','sharpe_rf0']];const graphic=[];
 const cells=[fields.map(x=>x[0]),...d.primary.map(r=>fields.map(([name,k])=>!k?r.config:k==='cagr'||k==='mdd'?pct(r.metrics[k]):number(r.metrics[k])))];
 cells.forEach((row,y)=>row.forEach((text,x)=>graphic.push({type:'text',left:20+x*235,top:65+y*31,style:{text:String(text),fill:y===0?'#1e40af':'#111827',font:(y===0?'bold ':'')+'13px sans-serif'}})));
 return {animation:false,backgroundColor:'#fff',title:{text:'候选策略绩效矩阵 · 5000 USD同本金',left:15},graphic};
}
export function heat(d,config,metric='cagrMedian'){
 const years=Array.from({length:10},(_,i)=>2016+i),h=[12,24,36,120];const rows=d.heatmap.filter(r=>r.config===config);const data=rows.filter(r=>r[metric]!=null).map(r=>({value:[years.indexOf(r.year),h.indexOf(r.months),Number(r[metric])*100],completeN:r.completeN,scheduledN:r.scheduledN}));const values=data.map(r=>r.value[2]);let lo=values.length?Math.min(...values):0,hi=values.length?Math.max(...values):1;if(lo===hi){lo-=.01;hi+=.01}
 return {...base(config+' · 入场年×持有期 '+(metric.startsWith('cagr')?'年化收益':'最大回撤')),dataZoom:[],legend:undefined,grid:{left:70,right:90,top:70,bottom:55},xAxis:{type:'category',data:years},yAxis:{type:'category',data:h.map(x=>x+'个月')},visualMap:{min:lo,max:hi,orient:'vertical',right:5,top:70,inRange:{color:['#b91c1c','#f8fafc','#166534']},calculable:false},tooltip:{formatter:p=>`${config}<br>${years[p.value[0]]}入场 / ${h[p.value[1]]}个月<br>${Number(p.value[2]).toFixed(2)}%<br>完整${p.data.completeN}/${p.data.scheduledN}`},series:[{type:'heatmap',data,label:{show:true,formatter:p=>p.value[2].toFixed(1)+'%'}}]};
}
export function distribution(d,config,metric='cagr'){
 const source=d.distributions.filter(r=>r.config===config&&r.metric===metric&&r.box).map(r=>[r.months+'个月',...r.box.map(x=>x*100)]);
 return {...base(config+' · 滚动持有期 '+(metric==='cagr'?'年化收益':'最大回撤')+' 分布'),dataZoom:[],legend:undefined,dataset:{dimensions:['h','min','q1','median','q3','max'],source},xAxis:{type:'category',data:['12个月','24个月','36个月','120个月']},yAxis:{type:'value',name:'%'},series:[{type:'boxplot',encode:{x:'h',y:['min','q1','median','q3','max']}}]};
}
export function weights(a){return {...base(a.config+' · 实际资金权重'),xAxis:{type:'category',data:a.points.map(pointLabel),axisLabel:{formatter:s=>s.slice(0,10)}},yAxis:{type:'value',name:'%',min:0,max:100},series:[['股票','equityWeight'],['现金','cashWeight'],['分红应收','receivableWeight']].map(([name,k])=>({name,type:'line',stack:'assets',areaStyle:{opacity:.3},showSymbol:false,data:a.points.map(p=>p[k]*100)}))};}
