/** One fixed continuous diagnostic path. Financial input/output only inside /work offline job. */
import { readFileSync, writeFileSync, createWriteStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { createGzip } from 'node:zlib';
import { once } from 'node:events';
import { initialState, decide, step, metrics, need, PROFILE } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/price-diagnostic-v1/core.js';
import type { PriceData, Day } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/price-diagnostic-v1/core.js';
need(process.env.FAMS_RESEARCH_SANDBOX==='offline-v1','OFFLINE_SANDBOX_REQUIRED');
const INPUT='/repo/backend/data/research/equity-leader-grid-backtest/accepted/LEADER-SIGNAL-MINIMAL-20261114/CODEX_AUDIT/7af98cce3de881ecbe6461564d5f01ef9dccb673e6327fcf76a3ce275f8371d6/canonical-signal-input.json';
const bytes=readFileSync(INPUT);need(createHash('sha256').update(bytes).digest('hex')==='4f03983f6317085da33dd2d0147d40d8a4c8bf1ad44eb48395e6fa41880d68ad','ACCEPTED_PRICE_HASH');const data=JSON.parse(bytes.toString()) as PriceData;
const first=data.calendar.indexOf('2016-10-28'),last=data.calendar.indexOf('2026-10-28');need(first>=121&&last-first+1===2428&&data.symbols.length===100&&new Set(data.symbols).size===100,'FROZEN_WINDOW_UNIVERSE');
const initialDate=data.calendar[first-1];const benchmarkBase=data.benchmarkClose[first-1];need(typeof benchmarkBase==='number'&&benchmarkBase>0,'BASE_BENCHMARK');
let state=initialState();let pending=decide(data,first-1,state,-1);const days:Day[]=[];const gzip=createGzip({level:6});const output=createWriteStream('/work/daily-ledger.jsonl.gz',{flags:'wx'});gzip.pipe(output);const ledgerHash=createHash('sha256');
try{
 for(let index=first;index<=last;index++){
  const result=step(data,index,state,pending,first,last,benchmarkBase!);state=result.state;days.push(result.day);const line=JSON.stringify(result.day)+'\n';ledgerHash.update(line);if(!gzip.write(line))await once(gzip,'drain');
  if(result.day.nextDecision)pending=result.day.nextDecision;
  if(days.length===20)writeFileSync('/work/checkpoint20.json',JSON.stringify({profile:PROFILE,sourceSha256:'4f03983f6317085da33dd2d0147d40d8a4c8bf1ad44eb48395e6fa41880d68ad',lastIndex:index,state,pending,pathsStarted:1,initialCapitalReset:false})+'\n',{flag:'wx'});
 }
 gzip.end();await once(output,'finish');const result=metrics(days,initialDate);writeFileSync('/work/metrics.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});writeFileSync('/work/run-receipt.json',JSON.stringify({state:'ONE_C4_PRICE_DIAGNOSTIC_PATH_COMPLETED',profile:PROFILE,rows:days.length,first,last,initialDate,ledgerLogicalSha256:ledgerHash.digest('hex'),realPathsStarted:1,realPathsCompleted:1,sourcePITQualified:false,executableBacktest:false,originalStrictReplayStillBlocked:true,network:0},null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({state:'ONE_C4_PRICE_DIAGNOSTIC_PATH_COMPLETED',sessions:days.length,finalWealth:result.finalWealth,cagr:result.cagr,maxDrawdown:result.maxDrawdown,maxUnderwaterTradingDays:result.maxUnderwaterTradingDays,priceScreenPass:result.priceScreenPass}));
}catch(error){gzip.end();await once(output,'finish');writeFileSync('/work/partial-failure.json',JSON.stringify({state:'FAILED_NOT_SUCCESS',completedSessions:days.length,error:String(error),lastDate:days.at(-1)?.date??null})+'\n',{flag:'wx'});throw error;}
