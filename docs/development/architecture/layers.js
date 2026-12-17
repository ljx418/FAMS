const map=$('#proposal'), board=$('#mapScroll'), modes=$('#layers')
let layer='diff', zoom=1
// Short labels for the Archify nodes. Full scope and decisions come from changes.json.
const notes={
 client:['各端分别解释','统一展示与人工决策','仓位 / 波动'],
 command:['建议绑定受阻','单户入口按意图分流','工程 / 运维'],
 runtime:['恢复逻辑分散','分域就绪与故障隔离','工程 / 运维'],
 release:['源码与安装有差异','逐包发布与回退','运维 / 工程'],
 ledger:['成交证据分散','按批次核账与配对','仓位 / 波动'],
 workflow:['分析和建议分离','流程注册与历史只读','仓位 / 波动'],
 decision:['风险规则跨层','版本注册与风险裁决','策略 / 工作流'],
 promotion:['资格与适用易混淆','分开研究与账户准入','研究 / 工程'],
 data:['多处直接读写','统一仓储与事务边界','工程'],
 market:['价格与报告错期','记录可见时点和缺口','工程 / 研究'],
 models:['模型贡献不清','标明是否参与决策','研究'],
 lab:['历史与本轮范围不同','版本化封存与回放','研究']
}
const activeMap=()=>layer!=='old'&&level===0
const mapNodes=[...board.querySelectorAll('g[data-node-id]')]
const strip=$('#stageStrip')
strip.innerHTML=D.steps.map(([id,name])=>'<button class="btn" data-phase="'+id+'" title="'+esc(name)+'">'+id+'</button>').join('')
strip.onclick=e=>{
  if(!e.target.dataset.phase)return
  $('#stageFilter').value=e.target.dataset.phase
  changeScope()
}
function renderLayer(){
  strip.hidden=layer!=='plan'
  for(const b of strip.children)b.setAttribute('aria-pressed',String(b.dataset.phase===stage))
  const candidates=D.differences.filter(related)
  const d=candidates.find(m=>m.id===moduleId)||D.differences.find(m=>m.id===moduleId)
  const adjacent=new Set()
  for(const edge of board.querySelectorAll('[data-edge-from]')){
    const {edgeFrom:a,edgeTo:b}=edge.dataset
    const hot=a===moduleId||b===moduleId
    if(hot)adjacent.add(a===moduleId?b:a)
    edge.classList.toggle('linked',hot)
    edge.style.opacity=hot||candidates.some(m=>m.id===a||m.id===b)?1:.26
  }
  for(const g of mapNodes){
    const m=D.differences.find(m=>m.id===g.dataset.nodeId)
    const [old,next,owner]=notes[m.id]
    const [title,sub]=g.querySelectorAll('text')
    const y=Number(g.querySelector('rect').getAttribute('y'))
    title.setAttribute('y',y+24)
    sub.setAttribute('y',y+47)
    const extra=g.querySelector('.extra')||g.appendChild(sub.cloneNode())
    extra.setAttribute('class','extra')
    extra.setAttribute('y',y+68)
    sub.textContent=layer==='diff'?old:layer==='plan'?m.phase+' · '+owner:g.dataset.nodeSublabel
    extra.textContent=layer==='diff'?'→ '+next:layer==='plan'?next:m.phase+' · '+D.modules[m.id].at(-1)
    g.classList.toggle('muted',!related(m))
    g.classList.toggle('chosen',m===d)
    g.setAttribute('aria-pressed',String(m===d))
    g.setAttribute('aria-label',[m.label,sub.textContent,extra.textContent].join('，'))
  }
  $('#key').textContent=({diff:'灰色为现状，绿色为拟议变化。连线为目标依赖。',target:'R1 候选 · 模块职责与输出，尚未实施。',plan:'节点标注主改阶段与职责，淡色为筛选范围外。'})[layer]
  const owners=D.modules[d.id][0].split(' ').map(k=>D.agents.find(a=>a.id===k))
  const relevant=D.steps.filter(s=>s[2].split(' ').includes(d.id)&&(!stepNow()||s[0]===stage)&& (stage!=='M3'||s[0].startsWith('R')))
  const side=$('#detailPanel')
  side.innerHTML='<h3>'+esc(d.label)+' · '+esc(d.phase)+'</h3><b>原有实体</b><p>'+labels(d.nodes)+'</p><p>'+esc(d.before)+'</p><b>拟议变化</b><p>'+esc(d.after)+'</p>'+
    '<button class="btn primary" id="inspect">进入 L1 内部架构</button> <button class="btn" id="origin">定位原图</button>'+
    (layer==='plan'?'<h4>阶段任务与出门条件</h4>'+ (relevant.map(([id,title,,delta,gate])=>'<details '+(stepNow()?'open':'')+'><summary>'+esc(id+' '+title)+'</summary>'+esc(delta)+'<p>出门：'+esc(gate)+'</p></details>').join('')||'不在本阶段范围'):'<h4>直接关联</h4>'+[...adjacent].map(id=>'<button class="btn" data-peer="'+id+'">'+esc(D.differences.find(m=>m.id===id).label)+'</button>').join(' '))+
    '<h4>工作域 · 会话状态</h4>'+owners.map(a=>'<div>'+esc(a.name+' · '+a.sessionStatus)+'</div>').join('')+
    blockersFor(d.nodes).map(b=>'<details><summary>'+esc(b.id+' · '+b.action)+'</summary>'+esc(b.root)+'<p>解除：'+esc(b.resume)+'</p></details>').join('')
  side.scrollTop=0
  $('#inspect').onclick=()=>openModule(moduleId)
  $('#origin').onclick=()=>switchLayer('old')
  side.querySelectorAll('[data-peer]').forEach(b=>b.onclick=()=>focusMap(b.dataset.peer))
}
function focusMap(id){
  moduleId=id
  renderLayer()
  const node=mapNodes.find(g=>g.dataset.nodeId===id)
  const r=node.getBoundingClientRect(),box=board.getBoundingClientRect()
  if(r.left<box.left||r.right>box.right)board.scrollLeft+=r.left-box.left+(r.width-box.width)/2
  if(r.top<box.top||r.bottom>box.bottom)board.scrollTop+=r.top-box.top+(r.height-box.height)/2
}
function switchLayer(next){
  if(layer==='old'&&selected)moduleId=(D.differences.find(d=>d.id===moduleId&&d.nodes.includes(selected))||D.differences.find(d=>d.nodes.includes(selected)&&related(d))||D.differences.find(d=>d.nodes.includes(selected))).id
  layer=next
  level=0
  $('#moduleView').hidden=true
  const old=layer==='old'
  map.hidden=old
  frame.classList.toggle('hidden',!old)
  $('#resetGraph').hidden=$('#crumb').hidden=$('#openLayer').hidden=$('#openModule').hidden=!old
  for(const b of modes.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.layer===layer))
  if(old){
    go(0)
    showDeliveryDetails(D.differences.find(d=>d.id===moduleId).nodes[0])
  }else{
    $('#crumb').hidden=false
    $('#crumb').innerHTML='<b>L0 · 系统总图</b>'
    focusMap(moduleId)
  }
}
modes.onclick=e=>{if(e.target.dataset.layer)switchLayer(e.target.dataset.layer)}
let drag
board.onpointerdown=e=>{
  if(e.pointerType==='mouse'&&e.button===0)drag=[e.clientX,e.clientY,board.scrollLeft,board.scrollTop]
}
board.onpointermove=e=>{
  if(!drag||!e.buttons)return
  const dx=drag[0]-e.clientX,dy=drag[1]-e.clientY
  if(Math.abs(dx)+Math.abs(dy)>5){
    board.setPointerCapture(e.pointerId)
    board.scrollTo(drag[2]+dx,drag[3]+dy)
  }
}
board.onpointerup=board.onpointercancel=()=>drag=null
for(const g of mapNodes){
  const box=g.querySelector('rect')
  const expand=document.createElementNS('http://www.w3.org/2000/svg','g')
  expand.setAttribute('transform','translate('+(Number(box.getAttribute('x'))+173)+' '+(Number(box.getAttribute('y'))+4)+')')
  expand.setAttribute('class','expandNode')
  expand.innerHTML='<title>展开 L1 · '+esc(g.dataset.nodeLabel)+'</title><rect width="25" height="25" rx="5"/><path d="M7 12.5h11M12.5 7v11" fill="none" stroke="currentColor" stroke-width="2"/>'
  g.appendChild(expand)
  g.onclick=e=>{
    if(expand.contains(e.target))return openModule(g.dataset.nodeId)
    moduleId=g.dataset.nodeId
    renderLayer()
  }
  g.ondblclick=()=>openModule(g.dataset.nodeId)
  g.onkeydown=e=>{if(e.key==='Enter')openModule(g.dataset.nodeId)}
}
$('#zoomTools').onclick=e=>{
  if(!e.target.dataset.zoom)return
  const by=Number(e.target.dataset.zoom)
  zoom=by?Math.min(2.5,Math.max(.6,zoom+by)):1
  board.querySelector('svg').style.width='max('+Math.round(zoom*100)+'%, '+Math.round(zoom*980)+'px)'
  focusMap(moduleId)
}
board.querySelector('svg').style.width='max(100%, 980px)'
switchLayer(location.hash==='#target'?'target':'diff')
