import {build} from './build-development-overview.mjs'
import {steps as stages} from './evolution.mjs'
import {assemble} from './assemble-r1.mjs'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { entities, connections, journeys, sources } from './panorama-spec.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../../..')
const panoramaPath = path.join(here, 'fams-architecture-panorama.html')
const checkpointPath = path.join(root, 'docs/FAMS_PLATFORM_COORDINATION_CHECKPOINT.md')
const outputPath = path.join(here, 'fams-development-overview-v2.html')

const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c])
const parseCheckpoint = source => {
  const block = source.split('<!-- FAMS_STATUS_BEGIN -->')[1]?.split('<!-- FAMS_STATUS_END -->')[0]
  if (!block) throw new Error('Checkpoint status block not found')
  return JSON.parse(block.replace(/```json|```/g, '').trim())
}

const checkpointText = await readFile(checkpointPath, 'utf8')
const status = parseCheckpoint(checkpointText)
build(undefined,true)
const {delivery} = status
const milestones = [...new Set(delivery.rows.map(row=>row[0]))]
const plans = delivery.rows.map(([phase,lane,title,outcome,components,dependency,owner,scope,accept,ref,trace],index,rows) =>
  ({phase,lane,title,outcome,nodes:components.split(' '),dependency,owner,scope,accept,ref,trace,
    number:phase+'.'+(1+rows.slice(0,index).filter(r=>r[0]===phase).length)}))
// Keep historical M3.1–6 references stable and present the prerequisites first.
const preparation = plans.filter(p=>['m3-r0','m3-r1'].includes(p.ref))
for (const p of preparation) {
  p.number = 'M3'
  plans.splice(plans.indexOf(p),1)
}
if (preparation.length) plans.splice(plans.findIndex(p=>p.phase==='M3'),0,...preparation)
const panoramaHtml = await readFile(panoramaPath, 'utf8')
if (!panoramaHtml.includes('FAMS 全景详细架构') || !panoramaHtml.includes('fivd')) throw new Error('Frozen Archify panorama is missing or incomplete')

const domains = {
  ops: { label:'生产运维', color:'red', short:'运维', entities:['workflow','ledger','tasks','account','api','incident'], owners:['ops-recovery-codex','position','volatility'] },
  engineering: { label:'平台工程', color:'teal', short:'工程', entities:['api','tasks','verification','publication','incident','account','history','archive'], owners:['eng-lead'] },
  research: { label:'策略研究', color:'blue', short:'研究', entities:['research','rrg','strategy','policy','release','history','fivd','pilot'], owners:['research-lead','pp','etf','dividend','leader','qqq','vol-study'] }
}
const statusLabel = { blocked:'阻塞', review:'待复核', sent:'已派发', active:'执行中', planned:'待启动', verified:'已核实' }
const agentById = Object.fromEntries(status.agents.map(a => [a.id, a]))
const tasks = status.tasks.map(t => ({ ...t, owner: t.owner || domains[t.lane]?.label || '未指定', statusLabel:statusLabel[t.state] || t.state }))
const blockers = status.blockers
const knownEntityIds = new Set(entities.map(e => e.id))
const unmappedTasks = tasks.filter(t => !(t.nodes || []).some(n => knownEntityIds.has(n)))
const model=assemble(agentById,blockers)
import {reference} from './reference.mjs'
const matrixFile=path.join(here,'../m3/CONTRACTS.md')
if(process.argv.includes('--check')){
  if(await readFile(matrixFile,'utf8')!==reference(model))throw Error('R1 reference drift')
}else await writeFile(matrixFile,reference(model))
const steps=stages.map(([key,name,,scope,gate])=>[key,name,model.components.filter(c=>key==='R1'||c.phases.includes(key)||(['M1','M2','R0'].includes(key)&&c.old.length)).map(c=>c.id),key==='R1'?'八域建模、接口追踪和迁移评审；不切换生产。':scope,gate])
const view=await readFile(path.join(here,'r1-view.js'),'utf8')
const css=await readFile(path.join(here,'r1.css'),'utf8')
const targetPage=await readFile(path.join(here,'../m3/domains.html'),'utf8')
const targetSvg=targetPage.match(/<svg viewBox=[\s\S]*?<\/svg>/)?.[0]
if(!targetSvg)throw Error('Missing Archify SVG')
const data={model,steps,delivery,plans,milestones,domains,
  checkedAt: status.checkedAt || '未声明',
  stopReason: status.stopReason,
  stages: status.stages,
  roadmap: Object.entries(status.roadmap).flatMap(([lane, rows]) => rows.map(r => ({ ...r, lane, laneLabel:domains[lane]?.label || lane, owner:domains[lane]?.owners.map(id => agentById[id]?.name).filter(Boolean).join(' / ') || '未指定' }))),
  tasks,
  unmappedTasks,
  blockers,
  agents: status.agents.map(a => ({ ...a, sessionStatus:delivery.sessions[a.id] || '未知', lastKnown:a.date || '未记录' })),
  entities: entities.map(e => ({ ...e, sources:(sources[e.id] || []).map(p => ({ path:p, href:`../../../${p}` })) })),
  connections,
  journeys,
  currentIds: [...new Set(tasks.filter(t => ['blocked','review','sent','active'].includes(t.state)).flatMap(t => t.nodes || []))]
}

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>FAMS 研发总览</title>
<style>
:root{color-scheme:light;--bg:#f2f6f7;--surface:#fff;--ink:#18242c;--muted:#61717a;--line:#d5e0e4;--teal:#087f8c;--blue:#315f9c;--red:#b33a36;--amber:#9a6510;--green:#287652;--soft:#e8eff1;--shadow:0 4px 16px rgba(25,49,60,.08)}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;letter-spacing:0}
button,select{font:inherit;color:inherit}button{cursor:pointer}a{color:#145f8f;text-decoration:none}a:hover{text-decoration:underline}
.shell{max-width:1760px;margin:auto;padding:20px 24px 48px}.top{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;margin-bottom:18px}.brand{font-size:12px;color:var(--teal);font-weight:700}.title{margin:3px 0;font-size:26px;line-height:1.2}.subtitle{margin:0;color:var(--muted)}.snapshot{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}.pill{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:#fff;border-radius:999px;padding:5px 10px;font-size:12px;color:#42545d}.pill strong{color:var(--ink)}
.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:14px 0 18px}.metric{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:11px 14px;box-shadow:var(--shadow)}.metric b{display:block;font-size:18px;line-height:1.3}.metric span{font-size:12px;color:var(--muted)}
.section{background:var(--surface);border:1px solid var(--line);border-radius:8px;box-shadow:var(--shadow);margin:14px 0;overflow:hidden}.section-head{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 16px;border-bottom:1px solid var(--line)}.section-head h2{font-size:16px;margin:0}.section-head p{margin:2px 0 0;color:var(--muted);font-size:12px}.section-body{padding:14px 16px}
.arch-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:10px}.crumbs{display:flex;align-items:center;gap:7px;color:var(--muted);min-height:34px}.crumbs button{border:0;background:none;color:var(--teal);padding:3px 0}.control{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.control label{font-size:12px;color:var(--muted)}select{min-height:34px;border:1px solid #b9c9cf;background:#fff;border-radius:6px;padding:5px 30px 5px 9px}.btn{border:1px solid #b9c9cf;background:#fff;border-radius:6px;min-height:34px;padding:6px 11px}.btn:hover{border-color:var(--teal);color:var(--teal)}.btn.primary{background:#0d7180;border-color:#0d7180;color:#fff}.canvas-layout{display:grid;grid-template-columns:minmax(0,1fr) 330px;gap:14px;align-items:stretch}.canvas{background:#f9fbfb;border:1px solid #d6e1e4;border-radius:7px;min-height:525px;overflow:hidden;position:relative}.canvas svg{display:block;width:100%;height:auto;max-height:760px}.canvas .archify-frame{width:100%;height:100%;min-height:520px}.detail{border:1px solid var(--line);border-radius:7px;padding:14px;min-height:525px;background:#fff;overflow:auto}.detail h3{font-size:16px;margin:0 0 7px}.detail h4{font-size:12px;margin:15px 0 5px;color:#40535c}.detail p{margin:6px 0;color:#42545d}.detail ul{padding-left:18px;margin:6px 0}.detail li{margin:4px 0}.state{display:inline-block;border-radius:4px;padding:2px 7px;font-size:11px;font-weight:700}.state.red{background:#fde9e7;color:#922c28}.state.amber{background:#fff3d8;color:#7d5208}.state.blue{background:#e5efff;color:#2c5790}.state.green{background:#e4f5eb;color:#206442}.state.gray{background:#edf1f2;color:#56656c}.legend{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:8px;color:#52636b;font-size:11px}.legend i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px}.legend .green{background:#29835d}.legend .blue{background:#356eb2}.legend .amber{background:#b57b12}.legend .red{background:#bd3c38}.legend .gray{background:#88959a}
.tag{font-size:10px;font-weight:700;fill:#fff}.node-status{pointer-events:none}.node-focus .c-frontend,.node-focus .c-backend,.node-focus .c-database,.node-focus .c-cloud,.node-focus .c-security,.node-focus .c-external{stroke:#0b7b85!important;stroke-width:3!important}.node-blocked .c-frontend,.node-blocked .c-backend,.node-blocked .c-database,.node-blocked .c-cloud,.node-blocked .c-security,.node-blocked .c-external{stroke:#b33a36!important;stroke-width:3!important}.node-filtered{opacity:.22}.node-stage{filter:drop-shadow(0 0 4px rgba(8,127,140,.46))}.lgraph{width:100%;height:auto;min-height:520px}.lgraph .edge{stroke:#97aab2;stroke-width:2;fill:none;marker-end:url(#overview-arrow)}.lgraph .card{fill:#fff;stroke:#91a8b1;stroke-width:1.4}.lgraph .card.blocked{stroke:#b33a36;stroke-width:3}.lgraph .card.verified{stroke:#438465}.lgraph text{font-family:system-ui,"Microsoft YaHei",sans-serif;fill:#1d2b31}.lgraph .sub{fill:#65767d;font-size:12px}.lgraph .kind{fill:#087f8c;font-size:11px;font-weight:700}.lgraph .status{font-size:11px;font-weight:700}
.lane-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.lane{border:1px solid var(--line);border-radius:7px;overflow:hidden}.lane h3{font-size:14px;margin:0;padding:10px 12px;background:#edf3f4}.lane-body{padding:10px 12px}.agent{border-top:1px solid #e7edef;padding:8px 0}.agent:first-child{border-top:0}.agent b{display:block;font-size:12px}.agent small{color:var(--muted)}.queue-list{display:grid;gap:8px}.queue-item{border:1px solid var(--line);border-radius:6px;padding:10px 12px;display:grid;grid-template-columns:100px minmax(0,1fr) 140px;gap:10px;align-items:start}.queue-item .meta{font-size:11px;color:var(--muted)}.queue-item h4{font-size:13px;margin:0 0 4px}.queue-item p{margin:3px 0;color:#4b5d65;font-size:12px}.roadmap-tools{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.roadmap-tools .note{font-size:11px;color:var(--muted)}.roadmap-table{width:100%;border-collapse:collapse;font-size:12px}.roadmap-table th,.roadmap-table td{text-align:left;vertical-align:top;border-bottom:1px solid #e3eaec;padding:9px 8px}.roadmap-table th{background:#f3f7f8;position:sticky;top:0;z-index:1}.roadmap-table td:first-child{min-width:92px}.roadmap-table td:nth-child(2){min-width:160px}.roadmap-table td:nth-child(3){min-width:240px}.roadmap-table td:nth-child(4){min-width:210px}.table-wrap{overflow:auto;max-height:680px;border:1px solid var(--line);border-radius:6px}.domain-label{font-size:11px;font-weight:700;color:#37515b}.evidence{font-size:11px;color:var(--muted);display:block;margin-top:4px}.ref-links{display:flex;gap:8px;flex-wrap:wrap}.ref-links a{font-size:12px}
.scenarios{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:9px}.scenario{border:1px solid var(--line);border-radius:6px;padding:10px}.scenario b{display:block;font-size:12px;margin-bottom:5px}.scenario p{font-size:11px;color:var(--muted);margin:0}.unmapped{border-left:4px solid #bc7e14;background:#fff8e8;padding:10px 12px;margin:10px 0;border-radius:4px;font-size:12px}.footnote{color:var(--muted);font-size:11px}.hidden{display:none!important}
/* Archify L0 visual language, scoped to this embedded system diagram. */
#l0Canvas{--grid:#dce5e8;--text:#17272e;--text-muted:#5d7078;--text-dim:#8a9aa0;--mask:#f9fbfb;--frontend-fill:#e2f4f4;--frontend-stroke:#087f8c;--backend-fill:#e4f2e9;--backend-stroke:#287652;--database-fill:#e9eaf8;--database-stroke:#565b9b;--cloud-fill:#fff1d7;--cloud-stroke:#a16b14;--security-fill:#fde9e9;--security-stroke:#b33a36;--messagebus-fill:#ffeadc;--messagebus-stroke:#a85d29;--external-fill:#edf1f2;--external-stroke:#718187;--arrow:#738990;--arrow-emphasis:#087f8c;--lane-fill:#f2f6f7;--lane-stroke:#c7d5da}
#l0Canvas .c-grid{stroke:var(--grid);fill:none}#l0Canvas .c-mask{fill:var(--mask);stroke:none}#l0Canvas .c-frontend{fill:var(--frontend-fill);stroke:var(--frontend-stroke)}#l0Canvas .c-backend{fill:var(--backend-fill);stroke:var(--backend-stroke)}#l0Canvas .c-database{fill:var(--database-fill);stroke:var(--database-stroke)}#l0Canvas .c-cloud{fill:var(--cloud-fill);stroke:var(--cloud-stroke)}#l0Canvas .c-security{fill:var(--security-fill);stroke:var(--security-stroke)}#l0Canvas .c-external{fill:var(--external-fill);stroke:var(--external-stroke)}#l0Canvas .c-region{fill:rgba(255,255,255,.42);stroke:#a7bcc3;stroke-dasharray:8 4}#l0Canvas .a-default{stroke:var(--arrow);fill:none}#l0Canvas .a-emphasis{stroke:var(--arrow-emphasis);fill:none}#l0Canvas .a-dashed{stroke:#7779a3;fill:none;stroke-dasharray:4 4}#l0Canvas .m-default{fill:var(--arrow)}#l0Canvas .m-emphasis{fill:var(--arrow-emphasis)}#l0Canvas .m-dashed{fill:#7779a3}#l0Canvas .t-primary{fill:var(--text)}#l0Canvas .t-muted{fill:var(--text-muted)}#l0Canvas .semantic-sigil{stroke:currentColor;fill:none;color:#526870}
@media(max-width:1050px){.canvas-layout{grid-template-columns:1fr}.detail{min-height:0}.lane-grid{grid-template-columns:1fr}.scenarios{grid-template-columns:repeat(2,minmax(0,1fr))}.queue-item{grid-template-columns:90px minmax(0,1fr)}}
@media(max-width:650px){.shell{padding:12px}.top{display:block}.snapshot{justify-content:flex-start;margin-top:10px}.title{font-size:22px}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.section-body{padding:10px}.canvas{min-height:0;overflow:hidden}.panorama-frame{height:1050px}.queue-item{grid-template-columns:1fr}.scenarios{grid-template-columns:1fr}.roadmap-table{min-width:1000px}}
.panorama-frame{display:block;width:100%;height:1180px;border:0;background:#f5f7f8}.delivery-status-icon{cursor:pointer}.delivery-status-icon:focus{outline:none;filter:drop-shadow(0 0 4px #17242b)}
.shell{max-width:1800px}.canvas-layout{grid-template-columns:minmax(0,1fr) 340px}.canvas,.detail{min-width:0;min-height:0}.detail{max-height:78vh;overflow:auto;overflow-wrap:anywhere}.panorama-frame{height:max(620px,78vh)}.section-head p,.subtitle{max-width:85ch}.phasebar{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}.phasebar button[aria-pressed=true]{background:#115953;color:white}.arch-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.roadmap-table td{width:20%;overflow-wrap:anywhere}.roadmap-table tr.now td:first-child{border-left:4px solid #087e70}.roadmap-table summary,summary{cursor:pointer;color:#15605d}.lane-body,.lane,.agent{overflow-wrap:anywhere;min-width:0}.agent small{display:block}.section-head,.control{flex-wrap:wrap}select{max-width:100%}.hidden{display:none!important}
@media(max-width:1100px){.canvas-layout,.lane-grid{grid-template-columns:minmax(0,1fr)}.detail{max-height:440px}.roadmap-table,.roadmap-table tbody,.roadmap-table tr,.roadmap-table td{display:block;width:100%;min-width:0}.roadmap-table thead{display:none}.roadmap-table tr{border-top:2px solid #c6d8d8}.roadmap-table td{padding:9px}.roadmap-table td:before{display:block;font-weight:bold;color:#47726e;content:attr(data-label)}.panorama-frame{height:740px}}
#roadmapRows tr[hidden]{display:none!important}
#stepInfo{display:grid;grid-template-columns:1fr 1fr;background:#edf6f5;gap:8px 22px;padding:12px 16px;margin:0 0 12px;border-left:3px solid var(--teal)}
#stepInfo b,.delta b{color:#126969;margin-right:8px}
#moduleView{padding:18px;overflow-wrap:anywhere}
.modHead,.modList{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.modHead{justify-content:space-between;color:var(--muted)}
.modHead h3{color:var(--ink);font-size:20px;margin:20px 0 12px}
.modList .btn{font-size:13px}.modList .inScope{background:#e1f2f0;border-color:#84bdb5}
.modList .btn[aria-pressed=true]{background:#106b68;border-color:#106b68;color:white}
.modList span{margin-right:10px}.delta{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.delta div{border-top:2px solid #a3afb7;padding:9px 0}.delta div+div{border-color:var(--teal)}
.flowEnd{text-align:center;color:#285687;padding:8px;background:#eaf1f8}




#moduleView h4{margin:18px 0 8px}#moduleView details{border-bottom:1px solid var(--line);padding:7px 0}
.network{display:grid;grid-template-columns:1fr .65fr 1fr .65fr 1fr;align-items:center;gap:5px;padding:22px 0}
.network:not(.chain){grid-template-columns:1fr .7fr 1fr}
.stack{display:grid;gap:16px;grid-template-rows:88px 88px;align-items:center}
.vertex{padding:10px 7px;background:white;color:#14364b;border:1px solid #7aa7ae;border-radius:6px;min-height:88px;font-weight:600;cursor:pointer;overflow-wrap:anywhere}
.vertex:is(:hover,:focus-visible,[aria-pressed=true]){background:#def5ee;border-color:#0e766d}
.vertex small{display:block;color:#126d6c;margin-bottom:7px}
.wire{display:block;position:relative;text-align:center;color:#256868;font-size:12px;padding-bottom:8px;border-bottom:2px solid #528588}
.wire:after{content:'';position:absolute;bottom:-5px;right:0;border:4px solid transparent;border-left:7px solid #528588;border-right:0}
.network:not(.chain)>.vertex{height:100%;max-height:192px}
.bypass{padding:8px 10px;border-left:3px solid #c98c40;background:#fff8eb}
#crumb{display:flex;gap:6px;align-items:center;flex-wrap:wrap;color:#305664}
#crumb[hidden]{display:none}
@media(max-width:850px){#stepInfo,.delta{grid-template-columns:1fr}#moduleView{padding:10px}.modList{gap:5px}
.chain{grid-template-columns:1fr;padding:10px 0}.chain .vertex{min-height:54px}.chain small{display:inline;margin-right:10px}
.chain .wire{border:0;padding:2px 0}.chain .wire:after{content:' ↓';position:static;border:0}.network:not(.chain){grid-template-columns:1fr .8fr 1fr}.vertex{font-size:13px}}
.stageLine{display:grid;grid-template-columns:145px 1fr 1fr;gap:16px;border-bottom:1px solid var(--line);padding:14px 8px;align-items:start}
.stageLine b{color:#126969;display:block}.stageLine.current{background:#edf6f5}.stageLine small{display:block;margin-top:6px}
@media(max-width:850px){.stageLine{grid-template-columns:1fr;gap:8px}}
#layers{margin:0}#layers button{font-weight:600}#mapScroll{overflow:auto;max-height:72vh;cursor:grab;user-select:none;background:#fbfdfd}
#mapScroll svg{max-height:none}
#mapScroll [data-legend],#architecture:has(#proposal:not([hidden])) .legend,#architecture:has(#moduleView:not([hidden])) .legend{display:none}
#mapScroll text.t-muted{font-size:14px}
#stageStrip{display:flex;gap:5px;flex-wrap:wrap;padding:8px 12px;border-top:1px solid var(--line)}
#stageStrip[hidden]{display:none}#stageStrip button[aria-pressed=true]{background:#115953;color:white}
#mapScroll .c-grid{stroke:#dce7eb;fill:none}#mapScroll .c-mask{fill:white}
#mapScroll path[data-edge-from]{stroke:#8da2ae;fill:none}#mapScroll .m-default{fill:#728893}
#mapScroll path.linked{stroke:#087973;stroke-width:2.5}
#mapScroll text{font-size:13px;fill:#526675}
#mapScroll .semantic-sigil{display:none}
.expandNode{color:#086f67}.expandNode rect{fill:#e7f4f1}.expandNode:hover rect{fill:#c2e6db}
#nodeContract{display:none}
@media(max-width:1100px){#nodeContract:not(:empty){display:block;padding:10px;margin-bottom:12px;border-left:3px solid #087973;background:#fff}#nodeContract p{margin:4px 0}}
#mapScroll g[data-node-id]{cursor:pointer;outline:none}
#mapScroll g[data-node-id]>rect+rect{fill:white;stroke:#adbfcb}
#mapScroll g:is(.chosen,:hover,:focus-visible)[data-node-id]>rect+rect{stroke:#077871;stroke-width:2.5;fill:#e4f6f0}
#mapScroll .t-primary{fill:#193751;font-size:17px;font-weight:700}
#mapScroll .extra{fill:#006a5b;font-size:14px;font-weight:600}
#mapScroll .muted:not(.chosen):not(:hover){opacity:.33}
.mapTools{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;padding:10px 14px;color:#506276;font-size:13px;background:white}
#zoomTools{white-space:nowrap}#detailPanel button{margin:2px 0}
.canvas-layout:has(#proposal:not([hidden])) :is(.canvas,.detail){min-height:0}
.canvas-layout:has(#proposal:not([hidden])) .detail{max-height:540px}
@media(max-width:700px){#layers button{font-size:12px;padding:5px 7px}#layers{gap:3px}#mapScroll{max-height:410px}}
${css}
</style>
</head>
<body><main class="shell">
<header class="top"><div><h1 class="title">FAMS · 研发总览</h1><p class="subtitle">${escapeHtml(status.stopReason)}</p></div><div class="snapshot"><span class="pill">${escapeHtml(delivery.observed)} 快照</span><a class="pill" href="../m3/PRD_REVIEW.md">重构复审</a><a class="pill" href="#timeline">阶段对照</a><a class="pill" href="#changes">R1 差异</a><a class="pill" href="#roadmap">开发与验收</a><a class="pill" href="#agents">分工</a><a class="pill" href="../../FAMS_PLATFORM_COORDINATION_CHECKPOINT.md">证据</a></div></header>
<section class="section" id="architecture">
<div class="section-head"><h2 id="target">系统架构</h2><div class="control" id="layers"></div></div>
<div class="mapTools"><div class="control"><select id="phase" aria-label="架构阶段"></select><select id="seat" aria-label="负责人"></select><select id="flow" aria-label="交互流"></select><select id="kind" aria-label="关系类型"></select></div>
<div class="control"><button id="back">返回</button><button id="minus" aria-label="缩小">−</button><button id="fit">适配</button><button id="plus" aria-label="放大">+</button><button id="full">全屏</button><button id="fold">详情</button></div></div>
<div id="pathbar"><nav id="bread"></nav><div id="trail"></div></div>
<div id="workspace"><div><div id="mapScroll" tabindex="0"><div id="sheet"></div></div><div id="ports"></div></div>
<aside id="info" hidden></aside></div><template id="base">${targetSvg}</template></section>
<section class="section" id="changes"><div class="section-head"><h2>R1 第三稿 · 已批准</h2><div class="ref-links"><a href="../m3/R6.md">R6 进展</a><a href="../m3/R5.md">R5 验收</a><a href="../m3/R4.md">R4 验收</a><a href="../m3/R3.md">R3 验收</a><a href="../m3/R2.md">R2 验收</a><a href="../m3/README.md">设计与裁决</a><a href="../m3/domains.html">Archify</a><a href="../m3/CONTINUITY.md">连续性</a><a href="../m3/EXTENSIONS.md">扩展</a><a href="../m3/ROLLOUT.md">实施</a><a href="../m3/CONTRACTS.md">合同与矩阵</a></div></div><div id="matrix" class="section-body"></div></section>
<section class="section" id="timeline"><div class="section-head"><h2>架构迭代与出门条件</h2><p>M3 分为 R0 至 R6，R2 隔离功能 73/73 通过 · c05adce2。R3 隔离专项 70/70 通过，R4 隔离通过：旧决策 19/19、R0 24/24、新增 64/64。未上线，R5 88/88 · 5221309d。${escapeHtml(status.stopReason)}</p></div><div class="section-body" id="phaseRows"></div></section>
<section class="section" id="agents"><div class="section-head"><h2>职责与接续</h2><p>角色不等于在岗。仅展示快照时可核实的活动。</p></div><div class="section-body"><div class="lane-grid" id="agentLanes"></div></div></section>
<section class="section" id="roadmap"><div class="section-head"><h2>开发与验收</h2><p>恢复 → 稳定基线 → 重构与研究并行 → 平台。M 为交付顺序，原 S 编号保留在检查点。</p></div><div class="section-body">
<p><a href="../../FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md#forecast">总计划与工期</a> / <a href="../m3/R6.md#r6-forecast">R6 排期与备选</a> / <a href="../m3/ROLLOUT.md#r6-human">人工验收单</a> · ${escapeHtml(delivery.forecast)}</p>
<p><a href="../../FAMS_INVESTMENT_PLATFORM_PRD.md">PRD 28 项 · 10 个场景</a> / <a href="../../FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md">原 S-A 至 S-F</a> / <a href="../STRATEGY-OUTCOMES-AND-DELEGATION.md">研究口径</a>。共 ${plans.length} 个工作包，映射不等于验收。未来负责人为计划职责。</p><div>路线版本筛选</div><div class="phasebar" id="roadmapVersion"></div>
<div class="table-wrap"><table class="roadmap-table"><thead><tr><th>阶段 / 交付</th><th>用户结果</th><th>组件 / 依赖</th><th>责任 / 范围</th><th>验收步骤 / 证据</th></tr></thead><tbody id="roadmapRows"></tbody></table></div>
<p>未映射任务：${data.unmappedTasks.map(t=>escapeHtml(t.title)).join('、')||'无'}</p></div></section>
<section class="section"><div class="section-head"><div><h2>设计、计划与验收依据</h2><p>目标采用八域图，原始架构底图保持冻结；旧研发总览留存，待用户体验确认后才退役。</p></div></div><div class="section-body"><div class="ref-links"><a href="../../FAMS_INVESTMENT_PLATFORM_PRD.md">PRD</a><a href="../../FAMS_PLATFORM_TARGET_ARCHITECTURE.md">目标架构</a><a href="CURRENT_IMPLEMENTATION.md">当前实现与目标</a><a href="../../FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md">实施与验收计划</a><a href="../../DEVELOPMENT_AND_ACCEPTANCE_WORKFLOW.md">开发流程</a><a href="../../PRD_COMPLETION_TRACEABILITY_MATRIX.md">PRD 追踪矩阵</a><a href="../../FAMS_PLATFORM_COORDINATION_CHECKPOINT.md">当前检查点</a><a href="fams-architecture-panorama.html">冻结架构全景图</a><a href="fams-development-overview.html">旧版研发总览（待确认后退役）</a><a href="panorama-spec.mjs">Archify 图源</a></div><p class="footnote">检查点核对日期：${escapeHtml(data.checkedAt)}。本页构建时读取原始 Archify 架构页面及图源。未检查到当前 Agent 会话回执者显示“未知”。图源路径：${escapeHtml(path.relative(root, panoramaPath))}，结构源：${escapeHtml(path.relative(root, path.join(here,'panorama-spec.mjs')))}。</p></div></section>
</main><script>window.FAMS_OVERVIEW=${JSON.stringify(data).replace(/</g,'\\u003c')};</script>
<script>
(()=>{
const D=window.FAMS_OVERVIEW
const entity=id=>D.entities.find(e=>e.id===id)
const task=p=>D.tasks.find(t=>t.id===p.ref)
const labels=nodes=>nodes.map(id=>esc(entity(id)?.label||id)).join('、')
const $=s=>document.querySelector(s), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
${view}
const focusRefs=new Set(D.delivery.focusRefs)
const taskDetails=t=>'<details class="agent"><summary>'+esc(t.title+' · '+t.statusLabel)+'</summary><p>'+esc(t.owner+' · '+t.next)+'</p><small>'+esc(t.evidence)+'</small></details>'
function renderAgents(){
  $('#agentLanes').innerHTML=Object.entries(D.domains).map(([lane,m])=>{
    const seats=D.agents.filter(a=>a.lane===lane)
    const rows=D.tasks.filter(t=>t.lane===lane && (focusRefs.has(t.id)||['blocked','active','accepted','sent','ready'].includes(t.state)))
    const reviews=D.tasks.filter(t=>t.lane===lane && t.state==='review' && !focusRefs.has(t.id))
    return '<section class="lane"><h3>'+esc(m.label)+'</h3><div class="lane-body">'+
      (rows.map(taskDetails).join('')||'<p>无本期任务或在办回执</p>')+
      (reviews.length?'<details><summary>其他复核记录（'+reviews.length+'）</summary>'+reviews.map(taskDetails).join('')+'</details>':'')+
      seats.map(a=>'<div class="agent"><b>'+esc(a.name)+'</b><small>'+esc(a.sessionStatus)+'</small><p>'+esc(a.scope)+'</p><button class="btn" data-locate="'+a.id+'">定位工作域</button>').join('')+'</div></section>'
  }).join('')
}
function renderRoadmap(){
  const cols=[...document.querySelectorAll('.roadmap-table th')]
  $('#roadmapRows').innerHTML=D.plans.map(p=>{
    const t=task(p), now=p.phase===D.delivery.current && focusRefs.has(p.ref)
    const stage=p.phase==='M3'?p.title.split(' · ')[0]:p.phase
    const note=D.delivery.stageLabels?.[stage] || t?.statusLabel || '未核实'
    const cells=['<b>'+esc(p.number+' · '+p.title)+'</b><p>'+esc(p.lane+(now?' · 本期':'')+' · '+note)+'</p><small>'+esc(p.trace.replace(' ',' · FIP ').replace(/ (E[0-9])/,' · $1'))+'</small>',esc(p.outcome),labels(p.nodes)+'<p>依赖：'+esc(p.dependency)+'</p>',esc(p.owner)+'<p>'+esc(p.scope)+'</p>',esc(p.accept)+(t?'<details><summary>关联证据（非本包验收）</summary>'+esc(t.evidence)+'<p>'+esc(t.ref||'')+'</p><a href="../../FAMS_PLATFORM_COORDINATION_CHECKPOINT.md">查看检查点</a></details>':'<p>待交付 · 未验收</p>')]
    return '<tr class="'+(now?'now':'')+'" data-version="'+p.phase+'">'+cells.map((c,i)=>'<td data-label="'+esc(cols[i].textContent)+'">'+c+'</td>').join('')+'</tr>'
  }).join('')
  for(const v of ['全部',...D.milestones]){
    const b=document.createElement('button')
    b.className='btn';b.textContent=v;b.setAttribute('aria-pressed',String(v==='全部'))
    b.onclick=()=>{
      for(const x of b.parentNode.children)x.setAttribute('aria-pressed',String(x===b))
      for(const row of $('#roadmapRows').children)row.hidden=v!=='全部'&&row.dataset.version!==v
    }
    $('#roadmapVersion').append(b)
  }
}
renderAgents()
renderRoadmap()
})();
</script></body></html>`

if (process.argv.includes('--check')) {
  if (await readFile(outputPath,'utf8')!==html) throw Error('Overview v2 is stale')
} else await writeFile(outputPath, html)
console.log(JSON.stringify({ output:outputPath, checkedAt:data.checkedAt, tasks:tasks.length, blockers:blockers.length, agents:data.agents.length, panoramaEntities:entities.length, panoramaConnections:connections.length, bytes:Buffer.byteLength(html) }, null, 2))
