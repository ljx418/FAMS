import { randomUUID } from 'node:crypto';

import { prisma } from '../../db/prisma.js';
import { canonicalJson, Stage9aError, type ActiveShadowPlan, type Clock, type ForwardFactSnapshot, type ForwardFactSnapshotInput } from '../../research/dividend-low-vol-stock-v3/runtime/contracts.js';
import { assertLease, assertShadowRequestSurface, buildActiveShadowPlan, shadowIdempotencyKey, transitionShadowRun } from '../../research/dividend-low-vol-stock-v3/runtime/shadow-engine.js';
import { freezeForwardFactSnapshot } from '../../research/dividend-low-vol-stock-v3/runtime/snapshot.js';
import {
  configuredProductionForwardSnapshotAuthority,
  parseForwardSnapshotAuthorityRequest,
  type ForwardSnapshotAuthority,
} from '../../research/dividend-low-vol-stock-v3/runtime/production-authority.js';

const TYPE = 'dlv3_forward_shadow';
const parse = <T>(value: string): T => JSON.parse(value) as T;
const required = (value: string, field: string) => { if (!value?.trim()) throw new Stage9aError('STAGE9A_SCOPE_REQUIRED', `${field} is required`); return value.trim(); };
const systemClock: Clock = { now: () => new Date() };

export class DividendLowVolV3RuntimeService {
  constructor(
    private readonly acceptedReleaseAuditHash: string,
    private readonly clock: Clock = systemClock,
    private readonly authority: ForwardSnapshotAuthority = configuredProductionForwardSnapshotAuthority(),
    private readonly db: any = prisma,
    private readonly schedulerWorkerId = process.env['DLV3_GATE9B_SCHEDULER_WORKER_ID'] ?? '',
  ) {}

  async createAuthorizedShadowRun(input: Record<string, unknown>, createdBy: 'user' | 'scheduler' = 'user'): Promise<Record<string, unknown>> {
    const request = parseForwardSnapshotAuthorityRequest(input);
    const snapshot = await this.authority.build(request);
    if (snapshot.releaseAuditHash !== request.releaseAuditHash || snapshot.instanceId !== request.instanceId || snapshot.asOf !== request.asOf) {
      throw new Stage9aError('STAGE9B_AUTHORITY_IDENTITY_MISMATCH', 'snapshot authority returned facts for a different release, instance, or instant');
    }
    return this.persistShadowRun({ ...request, snapshot }, createdBy);
  }

  async createShadowRun(input: { userId: string; releaseAuditHash: string; instanceId: string; snapshot: ForwardFactSnapshotInput; [key: string]: unknown }): Promise<Record<string, unknown>> {
    return this.persistShadowRun(input, 'user');
  }

  private async persistShadowRun(input: { userId: string; releaseAuditHash: string; instanceId: string; snapshot: ForwardFactSnapshotInput; [key: string]: unknown }, createdBy: 'user' | 'scheduler'): Promise<Record<string, unknown>> {
    assertShadowRequestSurface(input);
    const userId = required(input.userId, 'userId'); const instanceId = required(input.instanceId, 'instanceId');
    if (input.releaseAuditHash !== this.acceptedReleaseAuditHash || input.snapshot.releaseAuditHash !== this.acceptedReleaseAuditHash) throw new Stage9aError('STAGE9A_UPSTREAM_MISMATCH', 'release is not the Gate 8 accepted release');
    if (input.snapshot.instanceId !== instanceId) throw new Stage9aError('STAGE9A_UPSTREAM_MISMATCH', 'instance identity does not match snapshot');
    const snapshot = freezeForwardFactSnapshot(input.snapshot, this.clock);
    const idempotencyKey = shadowIdempotencyKey({ userId, releaseAuditHash: input.releaseAuditHash, instanceId, asOf: snapshot.asOf, inputHash: snapshot.snapshotHash });
    return this.db.$transaction(async (tx: any) => {
      const existing = await tx.operation.findUnique({ where: { type_idempotencyKey: { type: TYPE, idempotencyKey } } });
      if (existing) { if (existing.userId !== userId) throw new Stage9aError('STAGE9A_SCOPE_REQUIRED', 'idempotent run belongs to another user'); return { ...existing, reused:true }; }
      const created = await tx.operation.create({ data: { id:`dlv3-shadow-${idempotencyKey.slice(0,32)}`, userId, type:TYPE, status:'queued', createdBy, idempotencyKey, progressPct:0, progressCurrent:0, progressTotal:3, progressMessage:'forward facts frozen; no order capability', inputJson:canonicalJson({ userId, releaseAuditHash:input.releaseAuditHash, instanceId, snapshot }), resultJson:'{}', artifactRefsJson:'[]' } });
      return { ...created, reused:false };
    });
  }

  async executeShadowRun(userIdInput: string, operationId: string, workerId: string): Promise<Record<string, unknown>> {
    const userId=required(userIdInput,'userId'); const worker=required(workerId,'workerId'); const token=randomUUID(); const now=this.clock.now(); const expiry=new Date(now.getTime()+60_000);
    const claimed=await this.db.operation.updateMany({ where:{ id:operationId,userId,type:TYPE,status:'queued' }, data:{ status:transitionShadowRun('queued','freezing_input'),startedAt:now,leaseOwner:worker,leaseToken:token,leaseExpiresAt:expiry,heartbeatAt:now,progressCurrent:1,progressPct:33 } });
    if (claimed.count!==1) { const existing=await this.db.operation.findFirst({where:{id:operationId,userId,type:TYPE}}); if (!existing) throw new Stage9aError('STAGE9A_RUN_NOT_FOUND','shadow run not found'); return {...existing,reused:true}; }
    await this.db.operation.updateMany({where:{id:operationId,userId,leaseToken:token,status:'freezing_input'},data:{status:transitionShadowRun('freezing_input','evaluating'),progressCurrent:2,progressPct:66}});
    const operation=await this.db.operation.findFirstOrThrow({where:{id:operationId,userId,type:TYPE}}); assertLease(token,operation.leaseToken??'',operation.leaseExpiresAt??new Date(0),this.clock.now());
    const stored=parse<{snapshot:ForwardFactSnapshot}>(operation.inputJson); const previous=await this.getActivePlan(userId, stored.snapshot.instanceId, false);
    const plan=buildActiveShadowPlan({runId:operation.id,snapshot:stored.snapshot,previousPlan:previous});
    const committed=await this.db.operation.updateMany({where:{id:operationId,userId,leaseToken:token,status:'evaluating',leaseExpiresAt:{gt:this.clock.now()}},data:{status:transitionShadowRun('evaluating','completed_shadow'),completedAt:this.clock.now(),progressPct:100,progressCurrent:3,resultJson:canonicalJson({plan}),artifactRefsJson:canonicalJson(plan.evidenceRefs.map((row: { hash: string })=>`sha256:${row.hash}`)),leaseOwner:null,leaseToken:null,leaseExpiresAt:null}});
    if (committed.count!==1) throw new Stage9aError('STAGE9A_LEASE_LOST','lost worker cannot commit plan');
    return {operationId:operation.id,status:'completed_shadow',plan};
  }

  async executeAuthorizedShadowRun(userIdInput: string, operationId: string): Promise<Record<string, unknown>> {
    if (!this.schedulerWorkerId.trim() || this.schedulerWorkerId.includes('*')) throw new Stage9aError('STAGE9B_WORKER_IDENTITY_REQUIRED', 'server-side scheduler worker identity is not configured');
    return this.executeShadowRun(userIdInput, operationId, this.schedulerWorkerId);
  }

  async getActivePlan(userIdInput:string,instanceIdInput:string,requiredPlan=true):Promise<ActiveShadowPlan|null>{
    const userId=required(userIdInput,'userId'); const instanceId=required(instanceIdInput,'instanceId');
    const rows=await this.db.operation.findMany({where:{userId,type:TYPE,status:'completed_shadow'},orderBy:[{completedAt:'desc'},{id:'desc'}]});
    for(const row of rows){const input=parse<{instanceId:string}>(row.inputJson); if(input.instanceId!==instanceId)continue; const result=parse<{plan?:ActiveShadowPlan}>(row.resultJson); if(result.plan)return result.plan;}
    if(requiredPlan)throw new Stage9aError('STAGE9A_RUN_NOT_FOUND','active shadow plan not found'); return null;
  }

  async recoverExpiredRun(userIdInput:string,operationId:string):Promise<Record<string,unknown>>{const userId=required(userIdInput,'userId'); const changed=await this.db.operation.updateMany({where:{id:operationId,userId,type:TYPE,status:{in:['freezing_input','evaluating']},leaseExpiresAt:{lte:this.clock.now()}},data:{status:'queued',leaseOwner:null,leaseToken:null,leaseExpiresAt:null,recoveryJson:canonicalJson({recoveredAt:this.clock.now().toISOString(),reason:'expired_worker_lease'})}}); if(changed.count!==1)throw new Stage9aError('STAGE9A_RECOVERY_REFUSED','run is not recoverable'); return {operationId,status:'queued',recovered:true};}
}

let singleton:DividendLowVolV3RuntimeService|undefined;
export const configuredDividendLowVolV3RuntimeService=()=>singleton??=new DividendLowVolV3RuntimeService(process.env['DLV3_STAGE9A_RELEASE_AUDIT_HASH']??'c4feebed2d5512942fce748f1bca7da5204846cb70a0b902879b9330cf42e689');
