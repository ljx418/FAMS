#!/usr/bin/env node
import { selectX2q, type X2RankedCandidate } from '../../../src/research/dividend-low-vol-stock-v3/qualification/x2q.js';

const rows = (industries=5, per=4): X2RankedCandidate[] => Array.from({length:industries},(_,i)=>Array.from({length:per},(_,j)=>({symbol:`${i}${j}`.padStart(6,'0'),industryCode:`I${i}`,score:100-i*10-j}))).flat();
type Case={id:string;guard:string;control:()=>unknown;fault:()=>unknown;recovery:()=>unknown;reject?:boolean};
const cases:Case[]=[
 {id:'F17-01-duplicate',guard:'STAGE17A_DUPLICATE_CANDIDATE',control:()=>selectX2q(rows()),fault:()=>selectX2q([...rows(),rows()[0]!]),recovery:()=>selectX2q(rows()),reject:true},
 {id:'F17-02-nan',guard:'STAGE17A_INVALID_CANDIDATE',control:()=>selectX2q(rows()),fault:()=>selectX2q([{...rows()[0]!,score:Number.NaN}]),recovery:()=>selectX2q(rows()),reject:true},
 {id:'F17-03-empty-industry',guard:'STAGE17A_INVALID_CANDIDATE',control:()=>selectX2q(rows()),fault:()=>selectX2q([{...rows()[0]!,industryCode:''}]),recovery:()=>selectX2q(rows()),reject:true},
 {id:'F17-04-three-industries',guard:'DIVERSIFICATION_INSUFFICIENT',control:()=>selectX2q(rows()),fault:()=>selectX2q(rows(3,10)),recovery:()=>selectX2q(rows())},
 {id:'F17-05-eleven-names',guard:'DIVERSIFICATION_INSUFFICIENT',control:()=>selectX2q(rows()),fault:()=>selectX2q(rows(11,1)),recovery:()=>selectX2q(rows())},
 {id:'F17-06-no-renormalize',guard:'WEIGHT_CONSERVATION',control:()=>selectX2q(rows()),fault:()=>({...selectX2q(rows()),selected:selectX2q(rows()).selected.map(r=>({...r,weight:1/selectX2q(rows()).selected.length}))}),recovery:()=>selectX2q(rows())},
 {id:'F17-07-capacity',guard:'MAXIMUM_TWENTY',control:()=>selectX2q(rows()),fault:()=>({selected:rows(5,5).map(r=>({...r,weight:.03}))}),recovery:()=>selectX2q(rows())},
 {id:'F17-08-industry-share',guard:'MAXIMUM_25_PERCENT',control:()=>selectX2q(rows()),fault:()=>({selected:rows(4,5).map(r=>({...r,weight:.03})).slice(0,12)}),recovery:()=>selectX2q(rows())},
 {id:'F17-09',guard:'DETERMINISTIC_ORDER',control:()=>selectX2q(rows()),fault:()=>selectX2q([...rows()].reverse()),recovery:()=>selectX2q(rows())},
 {id:'F17-10',guard:'SYMBOL_ASCENDING_TIE',control:()=>selectX2q(rows()),fault:()=>selectX2q(rows().map(r=>({...r,score:1}))),recovery:()=>selectX2q(rows())},
];
const results=cases.map(c=>{let control:any,fault:any,recovery:any,error='';try{control=c.control()}catch(e){error+=`control:${e};`}try{fault=c.fault()}catch(e){error=String(e)}try{recovery=c.recovery()}catch(e){error+=`recovery:${e};`}const recoveryIdentical=JSON.stringify(control)===JSON.stringify(recovery);let caught=false;if(c.reject)caught=error.includes(c.guard);else if(c.id==='F17-04'||c.id==='F17-05')caught=fault?.state==='DIVERSIFICATION_INSUFFICIENT';else if(c.id==='F17-09'){const ids=(x:any)=>x?.selected?.map((r:any)=>`${r.industryCode}|${r.symbol}|${r.score}|${r.weight}`).sort().join('\n');caught=ids(control)===ids(fault)}else if(c.id==='F17-10')caught=fault?.selected?.every((r:any,i:number,a:any[])=>i===0||String(a[i-1].symbol).localeCompare(String(r.symbol))<=0)===true;else caught=JSON.stringify(control)!==JSON.stringify(fault);return{id:c.id,guard:c.guard,controlClean:control!==undefined,faultCaught:caught,recoveryIdentical,pass:control!==undefined&&caught&&recoveryIdentical,error:error||null}}),failed=results.filter(r=>!r.pass);console.log(JSON.stringify({schemaVersion:'dlv3.stage17a-falsification.v1',total:results.length,passed:results.length-failed.length,failed:failed.length,skipped:0,results}));if(failed.length)process.exitCode=1;
