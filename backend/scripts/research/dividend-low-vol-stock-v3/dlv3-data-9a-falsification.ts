#!/usr/bin/env node
import assert from 'node:assert/strict';
import {assertLease,assertShadowRequestSurface,planShadowRecovery,transitionShadowRun} from '../../../src/research/dividend-low-vol-stock-v3/runtime/shadow-engine.js';
import {freezeForwardFactSnapshot} from '../../../src/research/dividend-low-vol-stock-v3/runtime/snapshot.js'; import {clock,snapshot} from './dlv3-data-9a-fixtures.js';
const cases:[string,()=>void,RegExp][]=[
['future_fact',()=>freezeForwardFactSnapshot(snapshot({pitFinancial:[{...snapshot().pitFinancial[0]!,availableAt:'2024-10-01T00:00:00Z'}]}),clock),/STAGE9A_FUTURE_FACT/u],
['half_day',()=>freezeForwardFactSnapshot(snapshot({marketCloseComplete:false}),clock),/STAGE9A_HALF_DAY/u],
['provider_missing',()=>freezeForwardFactSnapshot(snapshot({provider:{...snapshot().provider,hash:'bad'}}),clock),/STAGE9A_AUTHORITY_INCOMPLETE/u],
['unreconciled',()=>freezeForwardFactSnapshot(snapshot({positions:[{...snapshot().positions[0]!,reconciled:false}]}),clock),/STAGE9A_RECONCILIATION/u],
['lease_loss',()=>assertLease('winner','loser',new Date('2024-09-30T17:01:00Z'),clock.now()),/STAGE9A_LEASE_LOST/u],
['timeout',()=>assertLease('winner','winner',new Date('2024-09-30T16:59:00Z'),clock.now()),/STAGE9A_LEASE_LOST/u],
['illegal_recovery',()=>transitionShadowRun('failed','queued'),/STAGE9A_ILLEGAL_TRANSITION/u],
['duplicate_transition',()=>transitionShadowRun('evaluating','evaluating'),/STAGE9A_ILLEGAL_TRANSITION/u],
['order_surface',()=>assertShadowRequestSurface({orders:[]}),/STAGE9A_FORBIDDEN_CAPABILITY/u],
['broker_surface',()=>assertShadowRequestSurface({broker:'x'}),/STAGE9A_FORBIDDEN_CAPABILITY/u],
['live_surface',()=>assertShadowRequestSurface({live:true}),/STAGE9A_FORBIDDEN_CAPABILITY/u],
['unsealed_recovery_evidence',()=>planShadowRecovery({runId:'failed',state:'failed',generation:1,sealedEvidenceRefs:['not-sealed']}),/STAGE9A_RECOVERY_REFUSED/u],
]; let passed=0; for(const [id,fault,guard] of cases){const control=freezeForwardFactSnapshot(snapshot(),clock).snapshotHash; assert.throws(fault,guard); const recovery=freezeForwardFactSnapshot(snapshot(),clock).snapshotHash; assert.equal(recovery,control); passed++; console.log(`PASS ${id}`)} console.log(JSON.stringify({schemaVersion:'dlv3.stage9a-falsification.v1',passed,failed:0,skipped:0,controlFaultRecovery:true}));
