// Included inside the overview's closure. Keep delivery data local to the HTML.
const seat = $('#seatFilter')
seat.innerHTML += D.agents.map(a=>'<option value="'+esc(a.id)+'">'+esc(a.name)+'</option>').join('')
$('#openLayer').onclick=()=>go(1)
const stepOf = p => p.phase==='M3' ? p.title.match(/^R\d/)?.[0] : p.phase
const stepNow = () => D.steps.find(row=>row[0]===stage)
const related = d => (!stepNow() || stepNow()[2].split(' ').includes(d.id)) &&
  (!seat.value || D.modules[d.id][0].split(' ').includes(seat.value))
const affected = () => new Set(D.differences.filter(related).flatMap(d=>d.nodes))
const stepPlans = () => D.plans.filter(p=>stage==='all'||stage===p.phase||stage===stepOf(p))
let moduleId = 'workflow'

function drawStage(){
  const row = stepNow()
  const agent = D.agents.find(a=>a.id===seat.value)
  const work = stepPlans()
  $('#stepInfo').innerHTML = (row ?
    '<div><b>'+esc(row[0]+' · '+row[1])+'</b> '+esc(row[3])+'</div><div><b>出门条件</b> '+esc(row[4])+'</div>'
    : '<div><b>架构演进</b> '+(stage==='M3'?'R0 基线 → R1 设计 → R2 隔离 → R3 账户 → R4 工作流 → R5 内核 → R6 切换':'M1 恢复 → M2 基线 → M3 重构与 M4 研究并行 → M5 平台')+'</div>')+
    '<details><summary>开发内容与逐项验收 · '+work.length+' 项</summary>'+work.map(p=>'<p><b>'+esc(p.title+' / '+p.owner)+'</b> '+esc(p.scope)+'<br>验收：'+esc(p.accept)+'</p>').join('')+'</details>'+
    (agent?'<div><b>'+esc(agent.name)+'</b> '+esc(agent.scope)+' · '+esc(agent.sessionStatus)+'<br>本阶段涉及：'+(D.differences.filter(related).map(d=>esc(d.label)).join('、')||'无交集')+'</div>':'')
}

let branch=-1
function openModule(id,index=-1){
  moduleId=id
  branch=index
  level=index<0?1:2
  map.hidden=true
  frame.classList.add('hidden')
  const view=$('#moduleView'), side=$('#detailPanel'), crumb=$('#crumb')
  view.hidden=crumb.hidden=false
  const d=D.differences.find(m=>m.id===id)
  const [owners,input,...parts]=D.modules[id]
  const output=parts.pop()
  const networks=D.hierarchy[id]
  const [a,b,c,e,f]=networks[index+1]
  const route=D.routes[index<0?id:id+'.'+index]||'chain'
  const nodes=index<0?parts:[a,c,f]
  const edges=index<0?networks[0]:[b,e]
  const pairs=route==='fork'?[[0,1],[0,2]]:route==='join'?[[0,2],[1,2]]:[[0,1],[1,2]]
  const links=D.candidateEdges.filter(x=>x.from===id||x.to===id)
  const plans=stepPlans().filter(p=>p.nodes.some(n=>d.nodes.includes(n)))
  const name=key=>esc(D.differences.find(m=>m.id===key).label)
  crumb.innerHTML='<button class="btn" data-level="0">L0 系统</button> › <button class="btn" data-up="1">L1 '+name(id)+'</button>'+
    (index<0?'':' › L2 '+esc(parts[index]))
  const vertex=i=>'<button class="vertex" data-vertex="'+i+'"><small>'+level+'.'+(i+1)+(index<0?'　↗':'')+'</small>'+esc(nodes[i])+'</button>'
  const edge=i=>'<span class="wire">'+esc(edges[i])+'</span>'
  const stack=(a,b)=>'<div class="stack">'+a+b+'</div>'
  const net=route==='chain'?vertex(0)+edge(0)+vertex(1)+edge(1)+vertex(2):
    route==='fork'?vertex(0)+stack(edge(0),edge(1))+stack(vertex(1),vertex(2)):
    stack(vertex(0),vertex(1))+stack(edge(0),edge(1))+vertex(2)
  const peers=links.map(x=>{
    const key=x.from===id?x.to:x.from
    return '<button class="btn" data-module="'+key+'">'+(x.from===id?esc(x.label)+' → '+name(key):name(key)+' → '+esc(x.label))+'</button>'
  }).join('')
  view.innerHTML='<div class="modHead"><h3>L'+level+' · '+esc(index<0?d.label:parts[index])+'</h3><span>'+esc(d.phase)+' · R1 候选'+(related(d)?'':' · 范围外')+'</span></div>'+
    (index<0?'':'<div class="modList">'+parts.map((part,i)=>'<button class="btn" data-branch="'+i+'" aria-pressed="'+(i===index)+'">'+esc(part)+'</button>').join('')+'</div>')+
    '<div class="flowEnd">模块输入 · '+esc(input)+'</div><div class="network '+route+'">'+net+'</div>'+
    '<div id="nodeContract" aria-live="polite"></div><div class="flowEnd">模块输出 · '+esc(output)+'</div>'+
    (D.exceptions[id]?'<p class="bypass">'+esc(D.exceptions[id])+'</p>':'')+
    '<h4>模块间接口</h4><div class="modList">'+peers+'</div>'+
    '<h4>工作域</h4><div class="modList">'+owners.split(' ').map(k=>'<button class="btn" data-seat="'+k+'" aria-pressed="'+(seat.value===k)+'">'+esc(D.agents.find(x=>x.id===k).name)+'</button>').join('')+'</div>'+
    '<details><summary>切换模块</summary><div class="modList">'+D.differences.map(m=>'<button class="btn" data-module="'+m.id+'">'+name(m.id)+'</button>').join('')+'</div></details>'
  function inspect(i){
    for(const n of view.querySelectorAll('.vertex'))n.setAttribute('aria-pressed',String(Number(n.dataset.vertex)===i))
    const contracts=pairs.map(([from,to],k)=>i!==from&&i!==to?'':'<p>'+esc(nodes[from])+' → '+esc(nodes[to])+'<br><b>'+esc(edges[k])+'</b></p>').join('')
    $('#nodeContract').innerHTML=i<0?'':'<b>'+esc(nodes[i])+'</b>'+contracts
    side.innerHTML='<h3>'+esc(i<0?d.label:nodes[i])+'</h3>'+
      (i<0?'<p>'+esc(d.before)+' → '+esc(d.after)+'</p>':'<h4>直接依赖</h4>'+contracts)+
      '<h4>对应原架构</h4>'+labels(d.nodes)+
      '<h4>关联工作与出门条件</h4>'+ (plans.map(p=>'<details><summary>'+esc(p.title+' · '+p.owner)+'</summary><p>'+esc(p.scope)+'</p>'+esc(p.accept)+'</details>').join('')||'当前阶段无直接工作包')+
      '<h4>现状源码</h4>'+[...new Map(d.nodes.flatMap(k=>entity(k).sources.map(s=>[s.path,s]))).values()].map(s=>'<p><a href="'+esc(s.href)+'">'+esc(s.path)+'</a></p>').join('')+
      '<a href="../m3/README.md">R1 设计合同</a>'
    side.scrollTop=0
  }
  inspect(index<0?-1:0)
  if(view.getBoundingClientRect().top<0)crumb.scrollIntoView({block:'start',behavior:'instant'})
  view.onclick=event=>{
    const el=event.target.closest('button')
    if(!el)return
    const k=el.dataset
    if(k.module)openModule(k.module)
    if(k.branch!==undefined)openModule(id,Number(k.branch))
    if(k.vertex!==undefined){
      if(index<0)openModule(id,Number(k.vertex))
      else inspect(Number(k.vertex))
    }
    if(k.seat){seat.value=seat.value===k.seat?'':k.seat;changeScope()}
  }
}
function drill(id){
  const choices=D.differences.filter(d=>d.nodes.includes(id))
  openModule((choices.find(related)||choices[0]).id,layer==='old'?0:-1)
}
function changeScope(){
  stage=$('#stageFilter').value
  drawStage()
  const candidates=D.differences.filter(related)
  if(activeMap())return focusMap((candidates.find(d=>d.id===moduleId)||candidates[0])?.id||moduleId)
  if(!$('#moduleView').hidden){
    openModule(moduleId,branch)
  }else{
    const ids=affected()
    showDeliveryDetails(ids.has(selected)?selected:[...ids][0]||selected||'tasks')
  }
}
$('#openModule').onclick=()=>drill(selected||'workflow')
seat.onchange=changeScope
$('#stageFilter').onchange=changeScope
$('#phaseRows').innerHTML=D.steps.map(([id,title,keys,delta,exit])=>{
  const names=keys.split(' ').map(key=>D.differences.find(d=>d.id===key).label)
  const packages=D.plans.filter(p=>stepOf(p)===id)
  return '<div class="stageLine '+(id==='R1'?'current':'')+'"><button class="btn" data-step="'+id+'">'+esc(id+' '+title)+'</button>'+
    '<div><b>架构变化</b>'+esc(delta)+'<small>'+esc(names.join('、'))+'</small>'+
    '<details><summary>开发内容 · '+packages.length+' 项</summary>'+packages.map(p=>'<p>'+esc(p.title+' / '+p.owner)+'<br>'+esc(p.scope)+'</p>').join('')+'</details></div>'+
    '<div><b>出门条件</b>'+esc(exit)+'</div></div>'
}).join('')
function locate(stageId,agentId){
  $('#stageFilter').value=stageId
  seat.value=agentId
  changeScope()
  openModule(D.differences.find(related).id)
  $('#architecture').scrollIntoView()
}
$('#phaseRows').onclick=e=>{if(e.target.dataset.step)locate(e.target.dataset.step,'')}
$('#agentLanes').onclick=e=>{if(e.target.dataset.locate)locate('all',e.target.dataset.locate)}
drawStage()
