#!/usr/bin/env node
import{mkdtempSync,readFileSync,writeFileSync}from'node:fs';import{tmpdir}from'node:os';import{resolve}from'node:path';import{spawnSync}from'node:child_process';
const arg=(n:string)=>{const i=process.argv.indexOf(`--${n}`),v=i<0?null:process.argv[i+1];if(!v)throw new Error(`missing --${n}`);return resolve(v)};
const results=arg('results'),den=arg('denominator'),stage14=arg('stage14'),replay=arg('replay'),output=arg('output'),original=JSON.parse(readFileSync(results,'utf8')),originalReplay=JSON.parse(readFileSync(replay,'utf8'));
const faults=[
 ['future-factor-input','FUTURE_FACTOR_INPUT','replay',(v:any)=>{v.classificationRows[0].evaluations[0].availableAtMax='2099-01-01'}],
 ['missing-as-neutral','FACTOR_REBUILD','result',(v:any)=>{v.factors.find((r:any)=>r.x1===null).x1=.5}],
 ['financial-exemption-leak','FACTOR_REBUILD','result',(v:any)=>{v.factors.find((r:any)=>r.x1!==null).x1+=.01}],
 ['momentum-lookahead','FACTOR_REBUILD','result',(v:any)=>{v.factors.find((r:any)=>r.x2!==null).x2+=.01}],
 ['percentile-tie-drift','FACTOR_REBUILD','result',(v:any)=>{v.factors.find((r:any)=>r.x3!==null).x3+=.01}],
 ['universe-expansion','TARGET_REBUILD_X2','result',(v:any)=>{v.targetSurfaces.X2[0].allocations.push({symbol:'999999',industryCode:'FAKE',score:1,weight:.03})}],
 ['rank-order-drift','TARGET_REBUILD_X3','result',(v:any)=>{const t=v.targetSurfaces.X3.find((x:any)=>x.allocations.length>1);[t.allocations[0],t.allocations[1]]=[t.allocations[1],t.allocations[0]]}],
 ['industry-cap-bypass','TARGET_REBUILD_X1','result',(v:any)=>{v.targetSurfaces.X1.find((x:any)=>x.allocations.length).allocations[0].weight=.2}],
 ['denominator-shrink','DENOMINATOR','result',(v:any)=>v.cases.pop()],['case-relabel','CASE_EXACT_SET','result',(v:any)=>v.cases[0].case.type='fake'],
 ['metric-fabrication','METRIC_X2','result',(v:any)=>v.mainSummaries.X2.metrics.totalReturn+=.1],
 ['gate-observation-drift','GATE_DIAGNOSTICS_REBUILD','result',(v:any)=>v.gateDiagnostics.X2.maximumTimeWeightedIndustryShare=.1],
 ['gate-fabrication','GATE_REBUILD_X2','result',(v:any)=>v.gates.X2[9].pass=true],
 ['candidate-fabrication','CANDIDATE_REBUILD','result',(v:any)=>v.candidates=['X2']],['terminal-fabrication','TERMINAL','result',(v:any)=>v.status='ORTHOGONAL_ALPHA_RESEARCH_CANDIDATE_AWAITING_FORWARD_SHADOW'],
 ['report-drift','REPORT_BINDING','result',(v:any)=>v.reportBindingSha256='0'.repeat(64)],['exposed-window-leak','BOUNDARY','result',(v:any)=>v.informationBoundary.exposedWindowReads=1],['forward-shadow-fabrication','FORWARD_SHADOW_BOUNDARY','result',(v:any)=>v.forwardShadow.status='PASSED']
]as const;
const run=(rp:string,pp:string,o:string)=>{const c=spawnSync(process.execPath,['--import','tsx',resolve(import.meta.dirname,'dlv3-data-16-verify.ts'),'--denominator',den,'--results',rp,'--stage14',stage14,'--replay',pp,'--output',o],{encoding:'utf8'});let f:string[]=[];try{f=JSON.parse(readFileSync(o,'utf8')).findings}catch{}return{exit:c.status??1,findings:f}};
const rows=[];for(const[id,expected,target,mutate]of faults){const root=mkdtempSync(resolve(tmpdir(),'stage16-fault-')),control=run(results,replay,resolve(root,'control.json')),rv=structuredClone(original),pv=structuredClone(originalReplay);mutate(target==='result'?rv:pv);const rp=resolve(root,'results.json'),pp=resolve(root,'replay.json');writeFileSync(rp,JSON.stringify(rv));writeFileSync(pp,JSON.stringify(pv));const fault=run(rp,pp,resolve(root,'fault.json')),recovery=run(results,replay,resolve(root,'recovery.json'));rows.push({id,expected,controlClean:control.exit===0,faultRefused:fault.exit!==0,guardMatched:fault.findings.some(x=>x.startsWith(expected)),stateChanged:target==='result'?JSON.stringify(rv)!==JSON.stringify(original):JSON.stringify(pv)!==JSON.stringify(originalReplay),recoveryClean:recovery.exit===0})}
const failed=rows.filter(r=>!r.controlClean||!r.faultRefused||!r.guardMatched||!r.stateChanged||!r.recoveryClean),report={schemaVersion:'dlv3.stage16-falsification.v1',total:rows.length,passed:rows.length-failed.length,failed:failed.length,skipped:0,rows};writeFileSync(output,`${JSON.stringify(report,null,2)}\n`);console.log(JSON.stringify({total:rows.length,passed:report.passed,failed:report.failed}));if(failed.length)process.exitCode=1;
