import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';import {assertOperation} from './guards.mjs';
const source=fs.readFileSync('/repo/backend/scripts/research/qqq-research/weights_publish/deploy.mjs','utf8'),body=source.slice(source.indexOf('async function rollback('),source.indexOf('\nif(process.argv[1]'));
const pin='a'.repeat(64),holder=pid=>({pid,startTicks:1,uid:1000,pgid:pid,sid:pid}),p={holders:{frontend:holder(1),backend:holder(2),controller:holder(3)},patches:[]},uuid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const base={stage:'QQQ-CAPITAL-WEIGHTS-PUBLISH-670',state:'PREFLIGHT_PASSED',planSHA256:pin,...p.holders,controlJournal:[{target:'frontend',action:'stop',purpose:'670-install-stop',phase:'SUCCEEDED',requestId:'qqq-v2-'+uuid(1),commandId:uuid(2),observedFrontends:[]}]};
const variations={foreignStage:s=>s.stage='OLD',stalePlan:s=>s.planSHA256='old',wrongHolder:s=>s.backend.startTicks=2,foreignTarget:s=>s.controlJournal[0].target='backend',foreignPurpose:s=>s.controlJournal[0].purpose='other',badRequest:s=>s.controlJournal[0].requestId='foreign',badCommand:s=>s.controlJournal[0].commandId='foreign',extraJournal:s=>s.controlJournal.push({...s.controlJournal[0]}),terminal:s=>s.state='ROLLED_BACK'};
const results=[];
for(const mode of ['rollback','reconcile'])for(const [name,change]of [['positive',null],...Object.entries(variations)]){
 const state=structuredClone(base);if(change)change(state);let calls=0;const spy=async()=>{calls++;throw Error('CONTROLLER_SPY_BOUNDARY')};
 const context={process:{argv:['node','fixture',mode]},authority:()=>p,bytes:file=>Buffer.from(file.endsWith('state.json')?JSON.stringify(state):'plan'),docs:'/fixture/docs/',op:'/fixture/op',sha:()=>pin,assertOperation,protectedSame:()=>{},actual:()=>null,status:spy,reconcileCommands:spy,console,JSON,Buffer};
 vm.createContext(context);vm.runInContext(body+'\n globalThis.testMain=main;',context);
 await context.testMain().catch(()=>{});assert.equal(calls,name==='positive'?1:0,mode+':'+name);results.push({mode,case:name,controllerSpyCalls:calls,state:'PASSED'});
}
fs.writeFileSync('/work/operation-controls.json',JSON.stringify({state:'PASSED',actualMainAndRollbackBodies:true,results,productionMutation:false},null,2)+'\n');console.log(JSON.stringify({state:'PASSED',actualEntrypoints:true,cases:results.length,productionMutation:false}));
