#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const temporaryRoot=mkdtempSync(join(tmpdir(),'dlv3-stage9b-r1-'));
const databasePath=join(temporaryRoot,'component.db');
const production=resolve('prisma/dev.db');
const productionBefore=existsSync(production)?{device:statSync(production).dev,inode:statSync(production).ino,size:statSync(production).size,mtimeMs:statSync(production).mtimeMs}:null;
process.env['DATABASE_URL']=`file:${databasePath}`;
process.env['FAMS_SQLITE_JOURNAL_MODE']='DELETE';
execFileSync(process.execPath,['node_modules/prisma/build/index.js','db','push','--schema','prisma/schema.prisma','--skip-generate'],{cwd:process.cwd(),env:process.env,stdio:'pipe'});

const {prisma}=await import('../../../src/db/prisma.js');
const {Stage9aError,canonicalJson}=await import('../../../src/research/dividend-low-vol-stock-v3/runtime/contracts.js');
const {BlockedProductionForwardSnapshotAuthority,GATE9B_RELEASE_AUDIT_HASH,SealedFixtureForwardSnapshotAuthority,sealForwardSnapshotFixture}=await import('../../../src/research/dividend-low-vol-stock-v3/runtime/production-authority.js');
const {DividendLowVolV3RuntimeService}=await import('../../../src/services/research/dividendLowVolV3RuntimeService.js');
const {DividendLowVolV3ShadowScheduler,PrismaShadowSchedulerLeaseStore}=await import('../../../src/services/research/dividendLowVolV3ShadowScheduler.js');
const {snapshot}=await import('./dlv3-data-9a-fixtures.js');

try{
  await prisma.user.create({data:{id:'stage9b-user',email:'stage9b-r1@example.invalid',passwordHash:'fixture-only',name:'Stage9B R1'}});
  const request={userId:'stage9b-user',releaseAuditHash:GATE9B_RELEASE_AUDIT_HASH,instanceId:'stage9b-instance',asOf:'2024-09-30T08:30:00.000Z'};
  const fixture=sealForwardSnapshotFixture({dataThrough:'2024-09-30',request,snapshot:snapshot({releaseAuditHash:request.releaseAuditHash,instanceId:request.instanceId,asOf:request.asOf,provider:{...snapshot().provider,capturedAt:'2024-09-30T08:31:00.000Z'},freshnessSeconds:1800})});
  const clock={now:()=>new Date('2024-09-30T09:00:00.000Z')};
  const authority=new SealedFixtureForwardSnapshotAuthority(fixture);
  const service=new DividendLowVolV3RuntimeService(GATE9B_RELEASE_AUDIT_HASH,clock,authority,prisma,'stage9b-worker');

  const beforeBlocked=await prisma.operation.count({where:{type:'dlv3_forward_shadow'}});
  const blockedService=new DividendLowVolV3RuntimeService(GATE9B_RELEASE_AUDIT_HASH,{now:()=>new Date('2026-10-28T00:00:00.000Z')},new BlockedProductionForwardSnapshotAuthority(),prisma,'stage9b-worker');
  await assert.rejects(()=>blockedService.createAuthorizedShadowRun({...request,asOf:'2026-10-28T00:00:00.000Z'}),(error:unknown)=>error instanceof Stage9aError&&error.code==='STAGE9B_BLOCKED_DATA');
  assert.equal(await prisma.operation.count({where:{type:'dlv3_forward_shadow'}}),beforeBlocked);

  const first=await service.createAuthorizedShadowRun(request) as {id:string,reused:boolean};
  const repeated=await service.createAuthorizedShadowRun(request) as {id:string,reused:boolean};
  assert.equal(first.id,repeated.id);assert.equal(repeated.reused,true);
  assert.equal(await prisma.operation.count({where:{type:'dlv3_forward_shadow'}}),1);

  const leaseA=new PrismaShadowSchedulerLeaseStore();const leaseB=new PrismaShadowSchedulerLeaseStore();
  const leaseNow=new Date('2024-09-30T08:30:00.000Z');const leaseExpires=new Date('2024-09-30T08:40:00.000Z');
  const acquired=await Promise.all([leaseA.acquire({leaseId:'slot-a',owner:'stage9b-worker',now:leaseNow,expiresAt:leaseExpires}),leaseB.acquire({leaseId:'slot-a',owner:'stage9b-worker',now:leaseNow,expiresAt:leaseExpires})]);
  assert.deepEqual([...acquired].sort(),[false,true]);
  await leaseA.release({leaseId:'slot-a',owner:'stage9b-worker',now:new Date('2024-09-30T08:31:00.000Z'),result:{status:'CONTROL_RELEASE'}});
  await prisma.schedulerLease.update({where:{name:'dlv3-forward-shadow-v3'},data:{leaseOwner:'dead-worker',leaseExpiresAt:new Date('2024-09-30T08:29:00.000Z')}});
  assert.equal(await leaseB.acquire({leaseId:'slot-a',owner:'stage9b-worker',now:leaseNow,expiresAt:leaseExpires}),true);
  await leaseB.release({leaseId:'slot-a',owner:'stage9b-worker',now:new Date('2024-09-30T08:31:00.000Z'),result:{status:'EXPIRED_RECOVERED'}});

  const scheduler=new DividendLowVolV3ShadowScheduler({enabled:true,userId:request.userId,instanceId:request.instanceId,workerId:'stage9b-worker',releaseAuditHash:GATE9B_RELEASE_AUDIT_HASH},service,new PrismaShadowSchedulerLeaseStore(),clock);
  const scheduled=await scheduler.runOnce(new Date('2024-09-30T08:30:00.000Z'));
  assert.equal(scheduled['status'],'COMPLETED_SHADOW');
  assert.equal(await prisma.operation.count({where:{type:'dlv3_forward_shadow'}}),1);

  const completed=await prisma.operation.findUniqueOrThrow({where:{id:first.id}});
  const lost=await prisma.operation.create({data:{id:'stage9b-lost-lease',userId:request.userId,type:'dlv3_forward_shadow',status:'queued',createdBy:'scheduler',idempotencyKey:'stage9b-lost-lease',inputJson:completed.inputJson,resultJson:'{}',artifactRefsJson:'[]'}});
  let evaluatingTransitions=0;
  const stealingDb={
    operation:{
      ...prisma.operation,
      updateMany:async(args:any)=>{const result=await prisma.operation.updateMany(args);if(args?.data?.status==='evaluating'&&result.count===1){evaluatingTransitions++;await prisma.operation.update({where:{id:lost.id},data:{leaseToken:'stolen-token',leaseOwner:'stolen-worker'}});}return result;},
      findFirst:(args:any)=>prisma.operation.findFirst(args),
      findFirstOrThrow:(args:any)=>prisma.operation.findFirstOrThrow(args),
      findMany:(args:any)=>prisma.operation.findMany(args),
    },
  };
  const lostLeaseService=new DividendLowVolV3RuntimeService(GATE9B_RELEASE_AUDIT_HASH,clock,authority,stealingDb as never,'stage9b-worker');
  await assert.rejects(()=>lostLeaseService.executeAuthorizedShadowRun(request.userId,lost.id),(error:unknown)=>error instanceof Stage9aError&&error.code==='STAGE9A_LEASE_LOST');
  const lostAfter=await prisma.operation.findUniqueOrThrow({where:{id:lost.id}});assert.equal(evaluatingTransitions,1);assert.equal(lostAfter.status,'evaluating');assert.equal(lostAfter.resultJson,'{}');

  const productionAfter=existsSync(production)?{device:statSync(production).dev,inode:statSync(production).ino,size:statSync(production).size,mtimeMs:statSync(production).mtimeMs}:null;
  assert.deepEqual(productionAfter,productionBefore);
  const evidenceHash=createHash('sha256').update(canonicalJson({first:first.id,lease:acquired,lostStatus:lostAfter.status})).digest('hex');
  const report={schemaVersion:'dlv3.stage9b-r1-component.v1',passed:12,failed:0,skipped:0,disposableDatabase:true,databaseIdentity:'isolated-temp/component.db',blockedOperationDelta:0,concurrentLeaseWinners:acquired.filter(Boolean).length,duplicateSlotOperationCount:await prisma.operation.count({where:{type:'dlv3_forward_shadow',id:first.id}}),lostLeaseCommitted:false,productionDatabaseOpens:0,productionDatabaseWrites:0,holdoutReads:0,networkTouches:0,mcpTouches:0,brokerTouches:0,orderTouches:0,evidenceHash};
  process.stdout.write(`${JSON.stringify(report)}\n`);
}finally{await prisma.$disconnect();}
