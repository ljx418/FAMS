#!/usr/bin/env node
import assert from 'node:assert/strict';
import Fastify from 'fastify';

import { Stage9aError } from '../../../src/research/dividend-low-vol-stock-v3/runtime/contracts.js';
import { assertH1a2Receipt, assertValidateOnlyCanaryArgs, validateCodeOnlyCanary } from '../../../src/research/dividend-low-vol-stock-v3/runtime/production-canary.js';
import { BlockedProductionForwardSnapshotAuthority, GATE9B_RELEASE_AUDIT_HASH, SealedFixtureForwardSnapshotAuthority, assertGate9bDataBoundary, parseForwardSnapshotAuthorityRequest, sealForwardSnapshotFixture } from '../../../src/research/dividend-low-vol-stock-v3/runtime/production-authority.js';
import { DividendLowVolV3ShadowScheduler, type ShadowSchedulerLeaseStore } from '../../../src/services/research/dividendLowVolV3ShadowScheduler.js';
import { snapshot } from './dlv3-data-9a-fixtures.js';
import { researchDividendLowVolV3Routes } from '../../../src/routes/researchDividendLowVolV3.js';

let passed=0;
const check=async(name:string,fn:()=>unknown|Promise<unknown>)=>{await fn();passed++;process.stdout.write(`PASS ${name}\n`)};
const rejects=async(name:string,fn:()=>unknown|Promise<unknown>,code:string)=>check(name,async()=>{await assert.rejects(async()=>fn(),(error:unknown)=>error instanceof Stage9aError&&error.code===code)});
const request={userId:'gate9b-user',releaseAuditHash:GATE9B_RELEASE_AUDIT_HASH,instanceId:'gate9b-instance',asOf:'2024-09-30T16:00:00.000Z'};
const receipt={status:'H1A2_STALE_LOCK_ARCHIVED',postconditions:{postArchiveHostScanComplete:true,postArchiveHolderCount:0,productionDatabaseIdentityUnchanged:true},archivedLock:{sha256:'2da14b2c41a6a96fbf3876d137961b5a34325870772a242a620c74944674af98'}};

await check('G9B-01-exact-request',()=>assert.deepEqual(parseForwardSnapshotAuthorityRequest(request),request));
await rejects('G9B-02-caller-snapshot',()=>parseForwardSnapshotAuthorityRequest({...request,snapshot:{}}),'STAGE9B_CALLER_SNAPSHOT_FORBIDDEN');
await rejects('G9B-03-wildcard-scope',()=>parseForwardSnapshotAuthorityRequest({...request,userId:'*'}),'STAGE9B_SCOPE_REQUIRED');
await rejects('G9B-04-release-pin',()=>parseForwardSnapshotAuthorityRequest({...request,releaseAuditHash:'a'.repeat(64)}),'STAGE9B_UPSTREAM_MISMATCH');
await rejects('G9B-04b-request-type',()=>parseForwardSnapshotAuthorityRequest({...request,userId:1} as never),'STAGE9B_REQUEST_TYPE_INVALID');
await rejects('G9B-05-holdout',()=>assertGate9bDataBoundary('2025-10-01T16:00:00.000Z','2024-09-30'),'STAGE9B_HOLDOUT_FORBIDDEN');
await rejects('G9B-06-current-data-blocked',()=>assertGate9bDataBoundary('2026-10-27T16:00:00.000Z','2024-09-30'),'STAGE9B_BLOCKED_DATA');
const fixture=sealForwardSnapshotFixture({dataThrough:'2024-09-30',request,snapshot:snapshot({releaseAuditHash:request.releaseAuditHash,instanceId:request.instanceId,asOf:request.asOf})});
await check('G9B-07-sealed-authority',async()=>assert.equal((await new SealedFixtureForwardSnapshotAuthority(fixture).build(request)).instanceId,request.instanceId));
await rejects('G9B-08-fixture-drift',()=>new SealedFixtureForwardSnapshotAuthority({...fixture,sourceHash:'b'.repeat(64)}),'STAGE9B_FIXTURE_HASH_DRIFT');
const mismatched=sealForwardSnapshotFixture({dataThrough:'2024-09-30',request,snapshot:snapshot({releaseAuditHash:request.releaseAuditHash,instanceId:'wrong-instance',asOf:request.asOf})});
await rejects('G9B-08b-fixture-identity',()=>new SealedFixtureForwardSnapshotAuthority(mismatched),'STAGE9B_FIXTURE_SCOPE_MISMATCH');
await check('G9B-09-receipt',()=>assert.doesNotThrow(()=>assertH1a2Receipt(receipt)));
await rejects('G9B-10-receipt-required',()=>assertH1a2Receipt({...receipt,status:'INCIDENT'}),'STAGE9B_H1A2_RECEIPT_INVALID');
await rejects('G9B-11-validate-only',()=>assertValidateOnlyCanaryArgs(['--execute']),'STAGE9B_CANARY_VALIDATE_ONLY');
await check('G9B-12-canary-blocked',async()=>assert.equal((await validateCodeOnlyCanary({argv:[],request:{...request,asOf:'2026-10-27T16:00:00.000Z'},receipt,receiptSha256:'411a1e4b9f52c52c645f796853b903e20ede20c45653b73461481de4905cc323',authority:new BlockedProductionForwardSnapshotAuthority()}))['status'],'BLOCKED_DATA'));

const leases:ShadowSchedulerLeaseStore={acquire:async()=>true,release:async()=>undefined};
const runtime={createAuthorizedShadowRun:async()=>({id:'op-1'}),executeAuthorizedShadowRun:async()=>({operationId:'op-1'})};
await check('G9B-13-scheduler-default-off',()=>assert.equal(new DividendLowVolV3ShadowScheduler().getStatus()['enabled'],false));
await rejects('G9B-14-disabled-refuses-run',()=>new DividendLowVolV3ShadowScheduler().runOnce(),'STAGE9B_SCHEDULER_DISABLED');
const enabled=new DividendLowVolV3ShadowScheduler({enabled:true,userId:'u',instanceId:'i',workerId:'w',releaseAuditHash:GATE9B_RELEASE_AUDIT_HASH},runtime as never,leases,{now:()=>new Date('2024-09-30T08:30:00.000Z')});
await check('G9B-15-scheduler-exact-scope',async()=>assert.equal((await enabled.runOnce())['status'],'COMPLETED_SHADOW'));
await rejects('G9B-16-scheduler-wildcard',()=>new DividendLowVolV3ShadowScheduler({enabled:true,userId:'*',instanceId:'i',workerId:'w',releaseAuditHash:GATE9B_RELEASE_AUDIT_HASH},runtime as never,leases).runOnce(),'STAGE9B_SCOPE_REQUIRED');

const app=Fastify();await app.register(researchDividendLowVolV3Routes);
for(const [name,body,code] of [
  ['G9B-17-route-null',null,'STAGE9B_REQUEST_EXACT_SET'],
  ['G9B-18-route-array',[], 'STAGE9B_REQUEST_EXACT_SET'],
  ['G9B-19-route-number-user',{...request,userId:1},'STAGE9B_REQUEST_TYPE_INVALID'],
  ['G9B-20-route-number-instance',{...request,instanceId:1},'STAGE9B_REQUEST_TYPE_INVALID'],
  ['G9B-21-route-extra',{...request,order:{}},'STAGE9B_REQUEST_EXACT_SET'],
] as const){await check(name,async()=>{const response=await app.inject({method:'POST',url:'/runtime/shadow-runs',payload:body as never});assert.equal(response.statusCode,422);assert.equal(response.json().error,code)})}
for(const [name,body] of [['G9B-22-execute-null',null],['G9B-23-execute-array',[]],['G9B-24-execute-worker',{userId:'u',workerId:'caller'}]] as const){await check(name,async()=>{const response=await app.inject({method:'POST',url:'/runtime/shadow-runs/op/execute',payload:body as never});assert.equal(response.statusCode,422);assert.equal(response.json().error,'STAGE9B_REQUEST_EXACT_SET')})}
await app.close();

process.stdout.write(`${JSON.stringify({schemaVersion:'dlv3.stage9b-unit.v1',passed,failed:0,skipped:0})}\n`);
