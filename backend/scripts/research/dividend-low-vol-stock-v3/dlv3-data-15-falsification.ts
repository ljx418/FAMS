#!/usr/bin/env node
import{mkdtempSync,readFileSync,writeFileSync}from'node:fs';import{tmpdir}from'node:os';import{resolve}from'node:path';import{spawnSync}from'node:child_process';
const arg=(n:string)=>{const i=process.argv.indexOf(`--${n}`),v=i<0?null:process.argv[i+1];if(!v)throw new Error(`missing --${n}`);return resolve(v)};
const results=arg('results'),den=arg('denominator'),stage14=arg('stage14'),output=arg('output'),original=JSON.parse(readFileSync(results,'utf8'));
const change=(arm:string,fn:(s:any[])=>void)=>(v:any)=>fn(v.targetSurfaces[arm]);
const faults=[
 ['report-drift','REPORT_BINDING',(v:any)=>v.reportBindingSha256='0'.repeat(64)],
 ['denominator-shrink','DENOMINATOR',(v:any)=>v.cases.pop()],
 ['case-relabel','CASE_EXACT_SET',(v:any)=>v.cases[0].case.type='fake'],
 ['metric-fabrication','METRIC_V2',(v:any)=>v.mainSummaries.V2.metrics.totalReturn+=.1],
 ['baseline-drift','TARGET_REBUILD_V0',change('V0',s=>s[0].allocations.pop())],
 ['buffer-bypass','TARGET_REBUILD_V1',change('V1',s=>s[1].allocations[0].weight+=.001)],
 ['forced-exit-suppression','TARGET_REBUILD_V1',change('V1',s=>s[1].allocations.push({...s[0].allocations[0]}))],
 ['post-buffer-cap-violation','TARGET_REBUILD_V1',change('V1',s=>s[0].allocations[0].weight=.2)],
 ['breaker-or-substitution','TARGET_REBUILD_V2',change('V2',s=>s[0].allocations.pop())],
 ['missing-as-clear','TARGET_REBUILD_V2',change('V2',s=>s[0].allocations.push({...original.targetSurfaces.V0[0].allocations[0]}))],
 ['shock-formula-drift','TARGET_REBUILD_V3',change('V3',s=>s[0].allocations[0].weight=.2)],
 ['target-hash-drift','TARGET_HASH_V2',(v:any)=>v.targetHashes.V2='0'.repeat(64)],
 ['gate-value-drift','GATE_REBUILD_V3',(v:any)=>v.gates.V3[0].pass=!v.gates.V3[0].pass],
 ['candidate-fabrication','CANDIDATE_REBUILD',(v:any)=>v.candidates=['V3']],
 ['terminal-fabrication','TERMINAL',(v:any)=>v.status='EFFICIENCY_RESILIENCE_CANDIDATE_AWAITING_HUMAN'],
 ['boundary-leak','BOUNDARY',(v:any)=>v.informationBoundary.finalExposedWindowReads=1]
]as const;
const run=(p:string,o:string)=>{const c=spawnSync(process.execPath,['--import','tsx',resolve(import.meta.dirname,'dlv3-data-15-verify.ts'),'--denominator',den,'--results',p,'--stage14',stage14,'--output',o],{encoding:'utf8'});let f:string[]=[];try{f=JSON.parse(readFileSync(o,'utf8')).findings}catch{}return{exit:c.status??1,findings:f}};
const rows=[];for(const[id,expected,mutate]of faults){const root=mkdtempSync(resolve(tmpdir(),'stage15-fault-')),control=run(results,resolve(root,'control.json')),value=structuredClone(original);mutate(value);const p=resolve(root,'fault-results.json');writeFileSync(p,JSON.stringify(value));const fault=run(p,resolve(root,'fault.json')),recovery=run(results,resolve(root,'recovery.json'));rows.push({id,expected,controlClean:control.exit===0,faultRefused:fault.exit!==0,guardMatched:fault.findings.some(x=>x.startsWith(expected)),stateChanged:JSON.stringify(value)!==JSON.stringify(original),recoveryClean:recovery.exit===0})}
const failed=rows.filter(r=>!r.controlClean||!r.faultRefused||!r.guardMatched||!r.stateChanged||!r.recoveryClean),report={schemaVersion:'dlv3.stage15-falsification.v2',total:rows.length,passed:rows.length-failed.length,failed:failed.length,skipped:0,rows};writeFileSync(output,`${JSON.stringify(report,null,2)}\n`);console.log(JSON.stringify({total:rows.length,passed:rows.length-failed.length,failed:failed.length}));if(failed.length)process.exitCode=1;
