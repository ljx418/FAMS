const M=D.model,C=M.components,E=M.contracts
const index=xs=>Object.fromEntries(xs.map(x=>[x.id,x]))
const domains=index(M.domains),components=index(C),agents=index(D.agents),edges=index(E)
const name=id=>components[id]?.label||domains[id]?.label||id
const opts=(id,title,list)=>$(id).innerHTML='<option value="">'+title+'</option>'+list.map(([v,l])=>'<option value="'+v+'">'+esc(l)+'</option>').join('')
opts('#phase','全部阶段',D.steps.map(([id,l])=>[id,id+' '+l]))
opts('#seat','全部职责',D.agents.map(a=>[a.id,a.name]))
opts('#flow','交互流',M.journeys.map((j,i)=>[i,j.title]))
opts('#kind','全部关系',M.kinds.map((l,i)=>[i,l]))
const layers=['当前架构','目标架构','新旧差异','开发阶段','Agent 工作域','阻塞与风险','用户交互']
$('#layers').innerHTML=layers.map((l,i)=>'<button data-layer="'+i+'">'+l+'</button>').join('')
let edgeId='',compact=matchMedia('(max-width:700px)')
let domain='',component='',selected='',layer=1,zoom=1,stack=[]
const unique=a=>[...new Set(a)]
const family=k=>components[k]?[components[k]]:C.filter(c=>c.domain===k)
const group=k=>components[k].domain
const stage=()=>D.steps.find(r=>r[0]===$('#phase').value)
const journey=()=>M.journeys[$('#flow').value]
const related=(e,id)=>e.from===id||e.to===id
const matches=c=>(!stage()||stage()[2].includes(c.id))&&(!$('#seat').value||c.owners.includes($('#seat').value))&&(!journey()||journey().ids.some(i=>related(edges[i],c.id)))&&(layer!==5||c.blockers.length)
const visible=e=>($('#kind').value===''||e.kind===+$('#kind').value)&&(!journey()||journey().ids.includes(e.id))
const jump=(id,text=name(id))=>'<button data-jump="'+id+'">'+esc(text)+'</button>'
const migration=x=>'<details><summary>'+esc(x.id+' · '+x.action)+'</summary><p>'+esc([x.reason,x.impact,x.stage,x.owner,x.test].join(' · '))+'</p>'+x.targets.map(id=>jump(id)).join(' ')+' <a href="../../../'+x.source+'">依据</a></details>'
const owners=cs=>unique(cs.flatMap(c=>c.owners))
const blocks=cs=>D.blockers.filter(b=>cs.some(c=>c.blockers.includes(b.id)))
function summary(cs){
  const old=unique(cs.flatMap(c=>c.old))
  return [old.length+' 项原实体',cs.length+' 组件',old.length+' → '+cs.length+' 映射',unique(cs.flatMap(c=>c.phases)).filter(p=>!stage()||p===stage()[0]).join(' · '),owners(cs).length+' 职责',blocks(cs).length+' 阻塞',cs.filter(matches).length+' 组件'][layer]
}
function inspect(id,open=true){
  selected=id;edgeId=""
  const cs=family(id),c=components[id],old=unique(cs.flatMap(x=>x.old))
  const panel=$('#info')
  if(open)panel.hidden=false
  panel.innerHTML='<h3>'+esc(name(id))+'</h3>'+(component===id?'': '<button data-enter="'+id+'">展开 '+(c?'L2':'L1')+' ↳</button>')+
    (c?'<p>'+esc(c.target+' · '+c.status)+'</p><a href="../../../'+c.source+'">'+esc(c.source)+'</a><p>'+esc(c.input+' → '+c.output)+'<br>例外：'+esc(c.error)+'</p>':cs.map(x=>jump(x.id)).join(' '))+
    blocks(cs).map(b=>'<section><b>'+esc(b.id+' · '+b.action)+'</b><p>'+esc(b.root+'。'+b.impact)+'</p>'+esc(b.owner+'：'+b.resume)+'<p>'+esc(b.options.map(o=>o.name).join(' / '))+'</p><a href="../../FAMS_PLATFORM_COORDINATION_CHECKPOINT.md">检查点</a></section>').join('')+
    '<h4>计划职责 · 非在线状态</h4>'+owners(cs).map(k=>'<p>'+esc(agents[k].name+' · '+agents[k].sessionStatus)+'</p>').join('')+
    '<h4>阶段</h4>'+esc(unique(cs.flatMap(x=>x.phases)).join(' / '))+
    '<h4>现役来源</h4>'+labels(old)+M.migration.nodes.filter(x=>old.includes(x.id)).map(migration).join('')+
    packageRows(M.packages.filter(p=>p.nodes.some(n=>cs.includes(components[n]))))+'<h4>关联工作</h4>'+D.tasks.filter(t=>t.nodes?.some(x=>old.includes(x))).map(t=>'<p>'+esc(t.title+' · '+t.statusLabel)+'</p>').join('')
  panel.scrollTop=0
  highlight()
}
function highlight(){
  const focus=selected||component||domain
  const links=E.filter(visible)
  for(const n of document.querySelectorAll('#sheet [data-node-id]')){
    const id=n.dataset.nodeId,cs=family(id)
    const near=links.some(e=>[e.from,e.to].some(x=>cs.includes(components[x]))&&[e.from,e.to].some(x=>family(focus).includes(components[x])))
    n.classList.toggle('chosen',focus===id)
    n.classList.toggle('muted',!cs.some(matches)||!!focus&&focus!==domain&&focus!==id&&!near&&focus!==component)
    n.setAttribute('aria-pressed',String(focus===id))
  }
  for(const p of document.querySelectorAll('#sheet path[data-edge-from]')){
    const {edgeFrom:a,edgeTo:b}=p.dataset
    const link=links.find(e=>group(e.from)===a&&group(e.to)===b)
    p.style.opacity=link&&(!focus||[a,b].includes(focus))?1:.17
    if(link)p.style.strokeDasharray=['','7 4','2 3','10 3 2 3','4 2','12 4'][link.kind]
    p.classList.toggle('linked',!!focus&&[a,b].includes(focus))
  }
}
function port(e){
  return '<div class="route k'+e.kind+'">'+jump(e.from,name(group(e.from))+' / '+name(e.from))+'<button data-edge="'+e.id+'">'+esc(M.kinds[e.kind]+' · '+e.label)+' →</button>'+jump(e.to,name(group(e.to))+' / '+name(e.to))+'</div>'
}
function contract(e){
  edgeId=e.id
  const panel=$('#info')
  panel.hidden=false
  panel.innerHTML='<h3>'+esc(e.label)+'</h3>'+esc(e.id)+'<p>调用 / 消费 '+jump(e.consumer)+'<br>提供 '+jump(e.provider)+'</p>'+[e.mode,e.input+' → '+e.output,e.version,e.replay,e.error,e.auth,e.compat,'FIP '+e.fip.join(', ')].map(x=>'<p>'+esc(x)+'</p>').join('')
  panel.scrollTop=0
}
function draw(){
  edgeId=''
  const sheet=$('#sheet'),c=components[component],j=journey()
  $('#back').disabled=!stack.length
  $('#bread').innerHTML='<button data-home>L0 八域</button>'+(domain?' / <button data-up>L1 '+name(domain)+'</button>':'')+(c?' / L2 '+c.label:'')
  $('#trail').innerHTML=(stage()?'<b>'+stage()[0]+' · '+esc(stage()[1])+'</b> ':'')+(j?j.nodes.map((n,i)=>jump(n,(i+1)+' '+name(n))).join(' → '):'')
  for(const b of $('#layers').children)b.setAttribute('aria-pressed',String(+b.dataset.layer===layer))
  const list=C.filter(x=>x.domain===domain)
  if(!domain&&compact.matches){
    sheet.innerHTML='<div class="mobileGrid">'+M.domains.map(d=>'<button data-node-id="'+d.id+'"><b>'+d.label+'</b><small>'+summary(family(d.id))+'</small><small>'+M.relations.filter(r=>r.primary&&r.from===d.id).map(r=>'→ '+name(r.to)).join(' ')+'</small></button>').join('')+'</div>'
  }else if(!domain){
    sheet.innerHTML=$('#base').innerHTML
    for(const d of M.domains){
      const n=$('#node-'+d.id),cs=family(d.id),[x,y]=d.pos
      const count=blocks(cs).length
      if(layer===0||layer===2){
        const old=unique(cs.flatMap(c=>c.old))
        n.querySelector('.t-muted').textContent=old.slice(0,2).map(k=>entity(k).label.slice(0,5)).join(' / ')+(old.length>2?'…':'')
      }
      n.querySelector('.t-primary').setAttribute('y',y+44)
      n.querySelector('.t-muted').setAttribute('y',y+65)
      const note=summary(cs)
      n.insertAdjacentHTML('beforeend','<text x="'+(x+95)+'" y="'+(y+92)+'" class="extra" text-anchor="middle">'+esc(note.length>19?note.slice(0,16)+'…':note)+'</text><g transform="translate('+(x+12)+' '+(y+8)+')" stroke="#156965" fill="none" stroke-width="1.7"><title>'+esc(owners(cs).map(k=>agents[k].name).join(' / '))+'</title><circle cx="7" cy="4" r="3"/><path d="M1 14Q7 3 13 14"/></g>'+(count?'<text style="fill:#a42b21;font-weight:bold" x="'+(x+146)+'" y="'+(y+21)+'">⚠ '+count+'</text>':''))
    }
  }else if(!c){
    sheet.innerHTML='<div class="parts">'+list.map(x=>'<button data-node-id="'+x.id+'"><b>'+x.label+'</b><small>'+esc(layer===0?labels(x.old):layer===4?owners([x]).map(k=>agents[k].name).join(' / '):x.phases.join(' · '))+'</small>'+(x.blockers.length?'⚠ '+x.blockers.join(' / '):'')+'</button>').join('')+'</div>'
  }else{
    sheet.innerHTML='<div class="pipeline"><b>'+esc(c.input)+'</b>'+c.parts.map((p,i)=>'<span>↓</span><button data-part="'+i+'">'+(i+1)+' · '+esc(p)+'</button>').join('')+'<span>↓</span><b>'+esc(c.output)+'</b><em>例外 ↳ '+esc(c.error)+'</em></div>'
  }
  if(c){
    const caption=document.createElement('div')
    caption.className='context'
    caption.textContent=[c.steward,summary([c]),matches(c)?'':'当前筛选之外'].filter(Boolean).join(' · ')
    sheet.prepend(caption)
  }
  const links=E.filter(visible).filter(e=>c?related(e,component):domain?[group(e.from),group(e.to)].includes(domain):group(e.from)!==group(e.to))
  const inside=links.filter(e=>group(e.from)===group(e.to))
  const outside=links.filter(e=>!inside.includes(e))
  const legacy=M.migration.nodes.filter(x=>x.targets.some(t=>!domain||(component?t===component:group(t)===domain)))
  const old=legacy.map(x=>x.id)
  const rows=domain?outside.map(port).join(''):M.relations.filter(r=>r.ids.some(id=>outside.includes(edges[id]))).map(r=>{
    const {from:a,to:b}=r,es=r.ids.map(id=>edges[id]).filter(visible)
    return '<details><summary>'+name(a)+' → '+name(b)+' · '+es.length+'　'+unique(es.map(e=>M.kinds[e.kind])).join(' / ')+'</summary>'+es.map(port).join('')+'</details>'
  }).join('')
  $('#ports').innerHTML=([0,2].includes(layer)?'<h4>现役投影 · <a href="fams-architecture-panorama.html">原始拓扑</a></h4>'+legacy.map(migration).join('')+M.migration.edges.filter(x=>x.id.split('>').some(i=>old.includes(i))).map(migration).join(''):'')+
    (inside.length?'<h4>域内接口</h4>'+inside.map(port).join(''):'')+'<h4>跨域合同 · '+outside.length+'</h4>'+rows
  $('#info').hidden=true
  if(selected||component)inspect(selected||component)
  highlight()
  resize()
}
function go(d,k='',id=''){
  stack.push([domain,component,selected,zoom,edgeId,scrollBox.scrollLeft,scrollBox.scrollTop,$('#ports').scrollTop,$('#info').hidden])
  edgeId=''
  domain=d;component=k;selected=id;zoom=1;draw()
  $('#sheet button,#sheet [data-node-id]')?.focus({preventScroll:true})
}
function resize(){
  $('#sheet').style.width=Math.max($('#mapScroll').clientWidth,domain||compact.matches?280:930)*zoom+'px'
}

function enter(k){components[k]?go(group(k),k):go(k)}
function locate(){ $('#architecture').scrollIntoView({block:'start',behavior:'instant'}) }
document.addEventListener('click',event=>{
  const el=event.target.closest('[data-node-id],button')
  if(!el)return
  const ds=el.dataset
  if(ds.nodeId)inspect(ds.nodeId)
  if(ds.enter)enter(ds.enter)
  if(ds.jump){enter(ds.jump);locate()}
  if(ds.edge){contract(edges[ds.edge]);locate()}
  if(ds.home!==undefined)go('')
  if(ds.up!==undefined)go(domain)
  if(ds.part!==undefined){
    inspect(component)
    const c=components[component],i=+ds.part
    $('#info').insertAdjacentHTML('afterbegin','<b>'+esc([c.parts[i-1]||c.input,c.parts[i],c.parts[i+1]||c.output].join(' → '))+'</b>')
    for(const p of document.querySelectorAll('[data-part]'))p.setAttribute('aria-pressed',String(p===el))
  }
  if(ds.layer!==undefined){

    layer=+ds.layer
    if(layer===6&&!journey())$('#flow').value='0'
    if(layer===3&&!stage())$('#phase').value='R6'
    draw()
  }
  if(ds.locate||ds.stage){
    if(ds.locate){layer=4;$('#seat').value=ds.locate}
    else{layer=3;$('#phase').value=ds.stage}
    go('');locate()
  }
})
const scrollBox=$('#mapScroll')
scrollBox.ondblclick=e=>{const n=e.target.closest('[data-node-id]');if(n)enter(n.dataset.nodeId)}
scrollBox.onkeydown=e=>{
  const n=e.target.closest('[data-node-id]')
  if(n&&['Enter',' '].includes(e.key)){e.preventDefault();e.key==='Enter'?enter(n.dataset.nodeId):inspect(n.dataset.nodeId)}
}
for(const el of document.querySelectorAll('#architecture select'))el.onchange=draw
$('#fold').onclick=()=>{if(!$('#info').hidden)$('#info').hidden=true;else inspect(selected||component||domain||'ux')}
$('#back').onclick=()=>{
  if(!stack.length)return
  let key,x,y,t,hidden
  ;[domain,component,selected,zoom,key,x,y,t,hidden]=stack.pop()
  draw()
  if(key)contract(edges[key])
  $('#info').hidden=hidden
  resize()
  scrollBox.scrollTo(x,y);$('#ports').scrollTop=t
  const n=key?$('#info button'):selected?$('#sheet [data-node-id="'+selected+'"]'):scrollBox
  n?.focus({preventScroll:true})
}
compact.onchange=draw
$('#plus').onclick=()=>{zoom=Math.min(3,zoom*1.2);resize()}
$('#minus').onclick=()=>{zoom=Math.max(.3,zoom/1.2);resize()}
$('#fit').onclick=()=>{zoom=Math.min(1,scrollBox.clientWidth/(domain||compact.matches?280:930));resize();scrollBox.scrollTo(0,0)}
$('#full').onclick=()=>document.fullscreenElement?document.exitFullscreen():$('#architecture').requestFullscreen()
new ResizeObserver(resize).observe(scrollBox)
let drag
scrollBox.onpointerdown=e=>{if(e.pointerType==='mouse'&&e.button===0)drag=[e.clientX,e.clientY,scrollBox.scrollLeft,scrollBox.scrollTop]}
scrollBox.onpointermove=e=>{
  if(!drag||!e.buttons)return
  const [x,y,l,t]=drag
  if(Math.hypot(e.clientX-x,e.clientY-y)>5){scrollBox.setPointerCapture(e.pointerId);scrollBox.scrollTo(l+x-e.clientX,t+y-e.clientY)}
}
window.addEventListener('pointerup',()=>drag=null)
$('#matrix').innerHTML='<details><summary>迁移 · 23 实体 / 26 关系</summary>'+[...M.migration.nodes,...M.migration.edges].map(migration).join('')+'</details><details><summary>需求 · 28 FIP / 10 场景</summary>'+M.trace.map(x=>'<details><summary>'+esc(x.id+' · '+x.goal)+'</summary>'+esc(x.cases.join(' / ')+' · '+x.plan+' · '+x.gate)+x.contracts.map(k=>port(edges[k])).join('')+'</details>').join('')+'</details>'
function packageRows(rows){
  if(!rows.length)return ''
  return '<details><summary>实施与验收 · '+rows.length+' 包</summary><small>工作量：M4 为人时，其余为人日</small>'+rows.map(p=>'<details><summary>'+esc(p.cells[0])+'</summary>'+p.cells.slice(1).map(cell=>'<p>'+esc(cell)+'</p>').join('')+'</details>').join('')+'</details>'
}
$('#phaseRows').innerHTML=D.steps.map(([id,title,ids,scope,gate])=>'<div class="stageLine '+(id==='R6'?'current':'')+'"><button class="btn" data-stage="'+id+'">'+esc(id+' · '+title)+'</button><div>'+esc(scope)+'<small>'+ids.map(name).join(' / ')+'</small></div><div>出门 · '+esc(gate)+packageRows(M.packages.filter(p=>p.stage===id))+'</div></div>').join('')
draw()
