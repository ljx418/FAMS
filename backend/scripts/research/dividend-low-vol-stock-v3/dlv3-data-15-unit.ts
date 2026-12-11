#!/usr/bin/env node
import { applyNoTradeBuffer, enforceCaps, preciseBreakerTargets, shockBudgetMaximum } from '../../../src/research/dividend-low-vol-stock-v3/efficiency/targets.js';
const row=(symbol:string,weight:number,industryCode='I',score=1)=>({symbol,weight,industryCode,score});
const target=(date:string,allocations:any[])=>({date,allocations});
const evidence=(targetDate:string,symbol:string,breakerId:number,state:string)=>({decisionDate:targetDate,targetDate,symbol,breakerId,state,values:{},lineage:[],availableAtMax:targetDate,reason:'test'}) as any;
const tests:{id:string,run:()=>boolean}[]=[
{id:'buffer-retains-sub-50bp-change',run:()=>applyNoTradeBuffer([target('d1',[row('A',.03)]),target('d2',[row('A',.026)])],[])[1]!.allocations[0]!.weight===.03},
{id:'buffer-applies-50bp-change',run:()=>applyNoTradeBuffer([target('d1',[row('A',.03)]),target('d2',[row('A',.02)])],[])[1]!.allocations[0]!.weight===.02},
{id:'forced-exit-is-not-buffered',run:()=>applyNoTradeBuffer([target('d1',[row('A',.03)]),target('d2',[])],[evidence('d2','A',2,'evaluable_triggered')])[1]!.allocations.length===0},
{id:'caps-after-buffer',run:()=>{const out=applyNoTradeBuffer([target('d1',[row('A',.03,'I'),row('B',.03,'I')]),target('d2',[row('A',.03,'I'),row('B',.03,'I')])],[],.005,()=>.04)[1]!;return out.allocations.reduce((s,r)=>s+r.weight,0)<=.04+1e-12}},
{id:'dps-only-advisory',run:()=>preciseBreakerTargets([target('d',[row('A',.03)])],[evidence('d','A',1,'evaluable_triggered')])[0]!.allocations.length===1},
{id:'cfo-trigger-excludes',run:()=>preciseBreakerTargets([target('d',[row('A',.03)])],[evidence('d','A',2,'evaluable_triggered')])[0]!.allocations.length===0},
{id:'payout-trigger-excludes',run:()=>preciseBreakerTargets([target('d',[row('A',.03)])],[evidence('d','A',3,'evaluable_triggered')])[0]!.allocations.length===0},
{id:'missing-fails-closed',run:()=>preciseBreakerTargets([target('d',[row('A',.03)])],[evidence('d','A',1,'missing')])[0]!.allocations.length===0},
{id:'shock-formula',run:()=>Math.abs(shockBudgetMaximum(target('d',[row('A',.03)]))-.51)<1e-12},
{id:'shock-bounds',run:()=>shockBudgetMaximum(target('d',[]))===.6},
{id:'deterministic-score-symbol-order',run:()=>enforceCaps(target('d',[row('B',.02,'I',1),row('A',.02,'I',1)])).allocations.map(r=>r.symbol).join(',')==='A,B'}];
const rows=tests.map(t=>{try{return{id:t.id,pass:t.run()}}catch(error){return{id:t.id,pass:false,error:error instanceof Error?error.message:String(error)}}}),failed=rows.filter(r=>!r.pass);console.log(JSON.stringify({total:rows.length,passed:rows.length-failed.length,failed:failed.length,rows}));if(failed.length)process.exitCode=1;
