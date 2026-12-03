import { createHash } from 'node:crypto';

import { canonicalJson, Stage7bError } from './contracts.js';

export const DLV3_STUDY_OPERATION_TYPE = 'dlv3_backtest_study' as const;

export interface StudyOperationIdentityInput {
  userId: string;
  releaseAuditHash: string;
  researchContractHash: string;
  inputSnapshotHash: string;
  asOf: string;
}

export interface StudyShardState {
  identity: string;
  status: string;
  contentHash: string | null;
}

export interface StudyRetryPlan {
  parentOperationId: string;
  parentArtifactHash: string;
  generation: string;
  retryShardIdentities: readonly string[];
  reusedSuccessfulShards: readonly { identity: string; contentHash: string }[];
  retryIdempotencyKey: string;
}

const sha256 = (value: unknown): string => createHash('sha256').update(canonicalJson(value)).digest('hex');

const required = (value: string, field: string): string => {
  const normalized = value.trim();
  if (!normalized) throw new Stage7bError('STAGE7B_BLOCKED_CONTRACT', `${field} is required`);
  return normalized;
};

export function studyOperationIdentity(input: StudyOperationIdentityInput): string {
  return sha256({
    userId: required(input.userId, 'userId'),
    type: DLV3_STUDY_OPERATION_TYPE,
    releaseAuditHash: required(input.releaseAuditHash, 'releaseAuditHash'),
    researchContractHash: required(input.researchContractHash, 'researchContractHash'),
    inputSnapshotHash: required(input.inputSnapshotHash, 'inputSnapshotHash'),
    asOf: required(input.asOf, 'asOf'),
  });
}

export function canonicalStudyRequestHash(input: StudyOperationIdentityInput & { clientIdempotencyKey?: string }): string {
  return sha256({
    userId: required(input.userId, 'userId'),
    releaseAuditHash: required(input.releaseAuditHash, 'releaseAuditHash'),
    researchContractHash: required(input.researchContractHash, 'researchContractHash'),
    inputSnapshotHash: required(input.inputSnapshotHash, 'inputSnapshotHash'),
    asOf: required(input.asOf, 'asOf'),
  });
}

export function assertClientIdempotencyCompatible(
  existing: { clientIdempotencyKey: string | null; canonicalBodyHash: string },
  requested: { clientIdempotencyKey?: string; canonicalBodyHash: string },
): void {
  const clientKey = requested.clientIdempotencyKey?.trim();
  if (clientKey && existing.clientIdempotencyKey === clientKey && existing.canonicalBodyHash !== requested.canonicalBodyHash) {
    throw new Stage7bError('STAGE7B_IDEMPOTENCY_CONFLICT', 'the client idempotency key was already used with a different canonical request body');
  }
}

export function nextArtifactGeneration(current: string): string {
  const match = /^generation-(\d{4})$/u.exec(current);
  if (!match) throw new Stage7bError('STAGE7B_BLOCKED_CONTRACT', 'artifact generation is not canonical');
  return `generation-${String(Number(match[1]) + 1).padStart(4, '0')}`;
}

export function planPartialStudyRetry(input: {
  userId: string;
  parentOperationId: string;
  parentStatus: string;
  parentArtifactHash: string;
  parentGeneration: string;
  shards: readonly StudyShardState[];
}): StudyRetryPlan {
  if (input.parentStatus !== 'partial') throw new Stage7bError('STAGE7B_BLOCKED_CONTRACT', 'only a partial study may be retried');
  required(input.parentArtifactHash, 'parentArtifactHash');
  if (!input.shards.length) throw new Stage7bError('STAGE7B_BLOCKED_CONTRACT', 'a partial study must retain its frozen shard denominator');
  if (new Set(input.shards.map((shard) => shard.identity)).size !== input.shards.length) {
    throw new Stage7bError('STAGE7B_DENOMINATOR_MISMATCH', 'retry shard identities are not unique');
  }

  const successful = input.shards
    .filter((shard) => shard.status === 'completed' || shard.status === 'succeeded')
    .map((shard) => {
      if (!shard.contentHash) throw new Stage7bError('STAGE7B_MANIFEST_MISMATCH', `successful shard ${shard.identity} has no immutable content hash`);
      return { identity: shard.identity, contentHash: shard.contentHash };
    })
    .sort((a, b) => a.identity.localeCompare(b.identity));
  const retry = input.shards
    .filter((shard) => shard.status !== 'completed' && shard.status !== 'succeeded')
    .map((shard) => shard.identity)
    .sort();
  if (!retry.length) throw new Stage7bError('STAGE7B_BLOCKED_CONTRACT', 'partial retry has no failed, timed-out, or cancelled shards');
  const generation = nextArtifactGeneration(input.parentGeneration);
  const body = {
    userId: required(input.userId, 'userId'),
    type: DLV3_STUDY_OPERATION_TYPE,
    parentOperationId: required(input.parentOperationId, 'parentOperationId'),
    parentArtifactHash: input.parentArtifactHash,
    generation,
    retryShardIdentities: retry,
    reusedSuccessfulShards: successful,
  };
  return Object.freeze({ ...body, retryIdempotencyKey: sha256(body) });
}
