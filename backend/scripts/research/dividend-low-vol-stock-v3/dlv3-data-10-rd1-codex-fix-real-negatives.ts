#!/usr/bin/env node
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const backend=resolve(import.meta.dirname,'../../..');
const source=join(backend,'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE10-RD1-CODEX-FIX-20261028T150000Z');
const stage10=join(backend,'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE10-C0-20261028T000000Z');
const tsx=join(backend,'node_modules/tsx/dist/loader.mjs');
const run=join(backend,'scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-rd1-run.ts');
const verify=join(backend,'scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-rd1-verify.ts');
const output=resolve(process.argv[2]!); type C={id:string;exitCode:number|null;guard:string;detected:boolean;observed:string};const cases:C[]=[];
const load=(p:string)=>JSON.parse(readFileSync(p,'utf8'));const save=(p:string,x:any)=>writeFileSync(p,`${JSON.stringify(x)}\n`);
function one(id:string,mutate:(r:string)=>void,entry:string,guard:string){const parent=mkdtempSync(join(tmpdir(),`rd1-${id}-`)),root=join(parent,'DLV3-STAGE10-RD1-CODEX-FIX-20261028T150000Z');cpSync(source,root,{recursive:true});mutate(root);const r=spawnSync(process.execPath,['--import',tsx,entry,'--root',root,'--stage10',stage10],{cwd:backend,encoding:'utf8'});const observed=`${r.stdout}\n${r.stderr}`;cases.push({id,exitCode:r.status,guard,detected:(r.status??0)!==0&&observed.includes(guard),observed:observed.slice(-1200)})}
one('missing-trade-state-row',r=>{const p=join(r,'trade-state/000333.json'),x=load(p);x.rows.pop();x.rowCount=x.rows.length;save(p,x)},run,'RD1_TRADE_STATE_INCOMPLETE');
one('warmup-below-250',r=>{const p=join(r,'warmup/000333.json'),x=load(p);x.rows=x.rows.slice(-249);x.rowCount=249;save(p,x)},run,'RD1_WARMUP_INVALID');
one('zero-orders-with-selections',r=>{const p=join(r,'result/cell-R0.json'),x=load(p);x.orders=0;save(p,x)},verify,'CELL_TERMINAL:R0');
one('best-of-three-promotion',r=>{const p=join(r,'result/diagnostic-summary.json'),x=load(p);x.bestOfThreeUsed=true;x.promotionEligible=true;save(p,x)},verify,'PROMOTION_LEAK');
const report={schemaVersion:'dlv3.stage10-rd1.real-negative-evidence.v1',candidateBytesMutated:false,tempCopiesOnly:true,allDetected:cases.every(x=>x.detected),cases};writeFileSync(output,`${JSON.stringify(report,null,2)}\n`);console.log(JSON.stringify(report,null,2));if(!report.allDetected)process.exitCode=1;
