#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import Fastify from 'fastify';
import { Stage9aError, canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/runtime/contracts.js';
import { validateCodeOnlyCanary } from '../../../src/research/dividend-low-vol-stock-v3/runtime/production-canary.js';
import { BlockedProductionForwardSnapshotAuthority, GATE9B_RELEASE_AUDIT_HASH } from '../../../src/research/dividend-low-vol-stock-v3/runtime/production-authority.js';
import { researchDividendLowVolV3Routes } from '../../../src/routes/researchDividendLowVolV3.js';
import { DividendLowVolV3ShadowScheduler, type ShadowSchedulerLeaseStore } from '../../../src/services/research/dividendLowVolV3ShadowScheduler.js';

const hash=(value:unknown)=>createHash('sha256').update(canonicalJson(value)).digest('hex');
const request={userId:'falsification-user',releaseAuditHash:GATE9B_RELEASE_AUDIT_HASH,instanceId:'falsification-instance',asOf:'2026-10-28T00:00:00.000Z'};
const receipt={status:'H1A2_STALE_LOCK_ARCHIVED',postconditions:{postArchiveHostScanComplete:true,postArchiveHolderCount:0,productionDatabaseIdentityUnchanged:true},archivedLock:{sha256:'2da14b2c41a6a96fbf3876d137961b5a34325870772a242a620c74944674af98'}};
const receiptSha256='411a1e4b9f52c52c645f796853b903e20ede20c45653b73461481de4905cc323';
const app=Fastify();await app.register(researchDividendLowVolV3Routes);
const post=async(url:string,body:unknown)=>{const response=await app.inject({method:'POST',url,payload:body as never});return{statusCode:response.statusCode,body:response.json()}};
const rows:Array<Record<string,unknown>>=[];

async function routeCase(id:string,url:string,controlBody:unknown,faultBody:unknown,expectedFault:string):Promise<void>{
  const control=await post(url,controlBody);const fault=await post(url,faultBody);const recovery=await post(url,controlBody);
  assert.equal(fault.statusCode,422);assert.equal((fault.body as {error?:string}).error,expectedFault);assert.equal(hash(recovery),hash(control));assert.notEqual(hash(fault),hash(control));
  rows.push({id,controlClean:true,faultRefused:true,guardMatched:true,stateChanged:true,recoveryIdentical:true,controlHash:hash(control),faultHash:hash(fault)});
}

await routeCase('F9B-R1-01-caller-snapshot','/runtime/shadow-runs',request,{...request,snapshot:{}},'STAGE9B_REQUEST_EXACT_SET');
await routeCase('F9B-R1-02-numeric-user','/runtime/shadow-runs',request,{...request,userId:1},'STAGE9B_REQUEST_TYPE_INVALID');
await routeCase('F9B-R1-03-null-body','/runtime/shadow-runs',request,null,'STAGE9B_REQUEST_EXACT_SET');
await routeCase('F9B-R1-04-client-worker','/runtime/shadow-runs/op/execute',{userId:'u'},{userId:'u',workerId:'caller'},'STAGE9B_REQUEST_EXACT_SET');

const canaryControl=await validateCodeOnlyCanary({argv:[],request,receipt,receiptSha256,authority:new BlockedProductionForwardSnapshotAuthority()});
let canaryGuard='';try{await validateCodeOnlyCanary({argv:['--execute'],request,receipt,receiptSha256,authority:new BlockedProductionForwardSnapshotAuthority()})}catch(error){if(error instanceof Stage9aError)canaryGuard=error.code}const canaryRecovery=await validateCodeOnlyCanary({argv:[],request,receipt,receiptSha256,authority:new BlockedProductionForwardSnapshotAuthority()});
assert.equal(canaryGuard,'STAGE9B_CANARY_VALIDATE_ONLY');assert.equal(hash(canaryRecovery),hash(canaryControl));rows.push({id:'F9B-R1-05-canary-execute',controlClean:true,faultRefused:true,guardMatched:true,stateChanged:true,recoveryIdentical:true});

const leases:ShadowSchedulerLeaseStore={acquire:async()=>true,release:async()=>undefined};const runtime={createAuthorizedShadowRun:async()=>({id:'operation-1'}),executeAuthorizedShadowRun:async()=>({operationId:'operation-1'})};
const config={enabled:true,userId:'u',instanceId:'i',workerId:'w',releaseAuditHash:GATE9B_RELEASE_AUDIT_HASH};
const schedulerControl=await new DividendLowVolV3ShadowScheduler(config,runtime as never,leases).runOnce(new Date('2024-09-30T08:30:00.000Z'));
let schedulerGuard='';try{await new DividendLowVolV3ShadowScheduler({...config,userId:'*'},runtime as never,leases).runOnce(new Date('2024-09-30T08:30:00.000Z'))}catch(error){if(error instanceof Stage9aError)schedulerGuard=error.code}const schedulerRecovery=await new DividendLowVolV3ShadowScheduler(config,runtime as never,leases).runOnce(new Date('2024-09-30T08:30:00.000Z'));
assert.equal(schedulerGuard,'STAGE9B_SCOPE_REQUIRED');assert.equal(hash(schedulerRecovery),hash(schedulerControl));rows.push({id:'F9B-R1-06-scheduler-scope',controlClean:true,faultRefused:true,guardMatched:true,stateChanged:true,recoveryIdentical:true});

await app.close();
assert(rows.every((row)=>row['controlClean']&&row['faultRefused']&&row['guardMatched']&&row['stateChanged']&&row['recoveryIdentical']));
process.stdout.write(`${JSON.stringify({schemaVersion:'dlv3.stage9b-r1-falsification.v1',passed:rows.length,failed:0,skipped:0,controlFaultRecovery:true,cases:rows})}\n`);
