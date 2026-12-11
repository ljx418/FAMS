import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';

import { prisma } from '../../db/prisma.js';
import { buildArtifactManifest, resolveArtifactDownload, type StudyArtifactManifest } from '../../research/dividend-low-vol-stock-v3/studies/artifact.js';
import { canonicalJson, Stage7bError } from '../../research/dividend-low-vol-stock-v3/studies/contracts.js';
import {
  assertClientIdempotencyCompatible,
  canonicalStudyRequestHash,
  DLV3_STUDY_OPERATION_TYPE,
  planPartialStudyRetry,
  studyOperationIdentity,
  type StudyOperationIdentityInput,
} from '../../research/dividend-low-vol-stock-v3/studies/operation-contract.js';
import { transitionRelease, type ReleaseState, type StrategyRelease } from '../../research/dividend-low-vol-stock-v3/release/strategy-release.js';
import { acceptedStage7bRoot } from './dividendLowVolV3EvidencePaths.js';

export interface DividendLowVolV3StudySummary {
  userId: string;
  studyId: string;
  generation: string;
  status: string;
  artifactHash: string;
  releaseAuditHash: string;
}

export interface DividendLowVolV3ArtifactLink {
  path: string;
  sha256: string;
  bytes: number;
  downloadUrl: string;
}
export type DividendLowVolV3ArtifactManifest = Omit<StudyArtifactManifest, 'entries'> & {
  entries: DividendLowVolV3ArtifactLink[];
};

export interface CreateDividendLowVolV3StudyInput extends StudyOperationIdentityInput {
  clientIdempotencyKey?: string;
}

interface StoredStudyInput extends CreateDividendLowVolV3StudyInput {
  canonicalBodyHash: string;
  generation: string;
  shardIdentities: string[];
}

const parse = <T>(value: string, fallback: T): T => {
  try { return JSON.parse(value) as T; } catch { return fallback; }
};

const requiredUser = (userId: string): string => {
  const value = userId.trim();
  if (!value) throw new Stage7bError('STAGE7B_USER_SCOPE_REQUIRED', 'userId is required');
  return value;
};

const json = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const generationCreatedAt = (runId: string): string => {
  const match = runId.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/u);
  if (!match) throw new Stage7bError('STAGE7B_BLOCKED_CONTRACT', 'the accepted generation has no immutable UTC timestamp identity');
  const [, year, month, day, hour, minute, second] = match;
  return `${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`;
};

const artifactDownloadUrl = (userId: string, studyId: string, path: string): string =>
  `/api/v1/research/dividend-low-vol-v3/studies/${encodeURIComponent(studyId)}/artifacts/${encodeURIComponent(path)}?userId=${encodeURIComponent(userId)}`;
/** Stage 7 application model. Artifacts are read-only; study scheduling reuses Operation/Task. */
export class DividendLowVolV3StudyService {
  constructor(private readonly candidateRoot: string) {}

  private generationRoot(): { root: string; runId: string; generation: string; status: string } {
    const status = json<{ runId: string; artifactGeneration: string; status: string }>(join(this.candidateRoot, 'STATUS.json'));
    const root = join(this.candidateRoot, 'studies', status.runId, status.artifactGeneration);
    if (!existsSync(root)) throw new Stage7bError('STAGE7B_ARTIFACT_PATH_FORBIDDEN', 'the sealed study generation is absent');
    return { root, runId: status.runId, generation: status.artifactGeneration, status: status.status };
  }

  getRelease(userId: string): Record<string, unknown> {
    requiredUser(userId);
    const generation = this.generationRoot();
    return json<Record<string, unknown>>(join(generation.root, 'strategy-release.json'));
  }

  private releaseProjection(userId: string): Record<string, unknown> {
    const generation = this.generationRoot();
    const release = this.getRelease(userId);
    const candidate = json<{ sourceTreeDigest?: string }>(join(this.candidateRoot, 'CANDIDATE.json'));
    const codeHash = String(candidate.sourceTreeDigest ?? '');
    if (!/^[a-f0-9]{64}$/u.test(codeHash)) throw new Stage7bError('STAGE7B_BLOCKED_CONTRACT', 'the accepted candidate has no sealed sourceTreeDigest');
    const manifest = this.getArtifactManifest(userId, generation.runId);
    return {
      ...release,
      strategyId: String(release['strategyType']),
      releaseId: String(release['auditHash']),
      codeHash,
      dataContractHash: String(release['inputTreeDigest']),
      createdAt: generationCreatedAt(generation.runId),
      evidenceRefs: manifest.entries.map((entry) => ({ path: entry.path, sha256: entry.sha256, downloadUrl: entry.downloadUrl })),
    };
  }

  async getReleaseState(userIdInput: string): Promise<Record<string, unknown>> {
    const userId = requiredUser(userIdInput);
    const release = this.getRelease(userId) as unknown as StrategyRelease;
    const events = await prisma.operation.findMany({
      where: { userId, type: 'dlv3_release_transition', status: 'completed' },
      orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
    });
    let state: ReleaseState = 'draft';
    let previousEventHash: string | null = null;
    const applied: Array<Record<string, unknown>> = [];
    for (const operation of events) {
      const input = parse<{ releaseAuditHash?: string; from?: ReleaseState; to?: ReleaseState; actor?: string; reason?: string; expectedPreviousEventHash?: string | null }>(operation.inputJson, {});
      if (input.releaseAuditHash !== release.auditHash) continue;
      const result = parse<{ eventHash?: string }>(operation.resultJson, {});
      const event = transitionRelease({
        release,
        current: state,
        target: input.to as ReleaseState,
        actor: input.actor ?? '',
        reason: input.reason ?? '',
        expectedPreviousEventHash: input.expectedPreviousEventHash ?? null,
        observedPreviousEventHash: previousEventHash,
      });
      if (input.from !== state || result.eventHash !== event.eventHash) throw new Stage7bError('STAGE7B_TRANSITION_CONFLICT', 'a persisted release transition does not reproduce its immutable event chain');
      state = event.to;
      previousEventHash = event.eventHash;
      applied.push({ operationId: operation.id, ...event });
    }
    return { userId, release: this.releaseProjection(userId), state, status: state, lastEventHash: previousEventHash, transitions: applied };
  }

  async transitionReleaseState(input: { userId: string; releaseAuditHash: string; target: ReleaseState; actor: string; reason: string; expectedPreviousEventHash: string | null }): Promise<Record<string, unknown>> {
    const userId = requiredUser(input.userId);
    return prisma.$transaction(async (tx) => {
      const release = this.getRelease(userId) as unknown as StrategyRelease;
      if (release.auditHash !== input.releaseAuditHash) throw new Stage7bError('STAGE7B_TRANSITION_CONFLICT', 'release audit hash does not match the immutable current release');
      const operations = await tx.operation.findMany({
        where: { userId, type: 'dlv3_release_transition', status: 'completed' },
        orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
      });
      let state: ReleaseState = 'draft';
      let previousEventHash: string | null = null;
      for (const operation of operations) {
        const stored = parse<{ releaseAuditHash?: string; from?: ReleaseState; to?: ReleaseState; actor?: string; reason?: string; expectedPreviousEventHash?: string | null }>(operation.inputJson, {});
        if (stored.releaseAuditHash !== release.auditHash) continue;
        const result = parse<{ eventHash?: string }>(operation.resultJson, {});
        const reproduced = transitionRelease({ release, current: state, target: stored.to as ReleaseState, actor: stored.actor ?? '', reason: stored.reason ?? '', expectedPreviousEventHash: stored.expectedPreviousEventHash ?? null, observedPreviousEventHash: previousEventHash });
        if (stored.from !== state || result.eventHash !== reproduced.eventHash) throw new Stage7bError('STAGE7B_TRANSITION_CONFLICT', 'the persisted release event chain is invalid');
        state = reproduced.to;
        previousEventHash = reproduced.eventHash;
      }
      const event = transitionRelease({ release, current: state, target: input.target, actor: input.actor, reason: input.reason, expectedPreviousEventHash: input.expectedPreviousEventHash, observedPreviousEventHash: previousEventHash });
      const operation = await tx.operation.create({
        data: {
          userId,
          type: 'dlv3_release_transition',
          status: 'completed',
          startedAt: new Date(),
          completedAt: new Date(),
          progressPct: 100,
          progressCurrent: 1,
          progressTotal: 1,
          progressMessage: `DLV3 release ${event.from} -> ${event.to}`,
          createdBy: 'user',
          idempotencyKey: event.eventHash,
          inputJson: canonicalJson({ releaseAuditHash: event.releaseAuditHash, from: event.from, to: event.to, actor: event.actor, reason: event.reason, expectedPreviousEventHash: event.expectedPreviousEventHash }),
          resultJson: canonicalJson({ eventHash: event.eventHash }),
          artifactRefsJson: '[]',
        },
      });
      return { operationId: operation.id, userId, releaseAuditHash: release.auditHash, state: event.to, lastEventHash: event.eventHash };
    }, { isolationLevel: 'Serializable' });
  }

  listStudies(userId: string, input: { cursor?: string; limit?: number } = {}): { items: DividendLowVolV3StudySummary[]; nextCursor: string | null } {
    const scopedUser = requiredUser(userId);
    const limit = Math.min(100, Math.max(1, Math.floor(input.limit ?? 20)));
    const generation = this.generationRoot();
    const manifest = json<StudyArtifactManifest>(join(generation.root, 'evidence-manifest.json'));
    const release = this.getRelease(scopedUser);
    const item: DividendLowVolV3StudySummary = {
      userId: scopedUser,
      studyId: generation.runId,
      generation: generation.generation,
      status: generation.status,
      artifactHash: manifest.artifactHash,
      releaseAuditHash: String(release['auditHash']),
    };
    const items = input.cursor && input.cursor >= item.studyId ? [] : [item].slice(0, limit);
    return { items, nextCursor: null };
  }

  getStudy(userId: string, studyId: string): Record<string, unknown> {
    const scopedUser = requiredUser(userId);
    const generation = this.generationRoot();
    if (studyId !== generation.runId) throw new Stage7bError('STAGE7B_STUDY_NOT_FOUND', 'the study does not exist in the user-scoped read model');
    const study = json<Record<string, unknown>>(join(generation.root, 'study.json'));
    const performance = json<unknown>(join(generation.root, 'performance.json'));
    const coverage = json<unknown>(join(generation.root, 'data-coverage.json'));
    const artifactManifest = this.getArtifactManifest(scopedUser, studyId);
    return { userId: scopedUser, ...study, performance, coverage, artifactManifest };
  }

  getArtifactManifest(userId: string, studyId: string): DividendLowVolV3ArtifactManifest {
    const scopedUser = requiredUser(userId);
    const generation = this.generationRoot();
    if (studyId !== generation.runId) throw new Stage7bError('STAGE7B_STUDY_NOT_FOUND', 'the study does not exist in the user-scoped read model');
    const manifest = json<StudyArtifactManifest>(join(generation.root, 'evidence-manifest.json'));
    return {
      ...manifest,
      entries: manifest.entries.map((entry) => ({
        ...entry,
        downloadUrl: artifactDownloadUrl(scopedUser, studyId, entry.path),
      })),
    };
  }

  resolveArtifact(userId: string, studyId: string, requestedPath: string): string {
    requiredUser(userId);
    const generation = this.generationRoot();
    if (studyId !== generation.runId) throw new Stage7bError('STAGE7B_STUDY_NOT_FOUND', 'the study does not exist in the user-scoped read model');
    const manifest = json<StudyArtifactManifest>(join(generation.root, 'evidence-manifest.json'));
    return resolveArtifactDownload(generation.root, manifest, requestedPath);
  }

  operationIdentity(userId: string, input: { releaseAuditHash: string; researchContractHash: string; inputSnapshotHash: string; asOf: string }): string {
    return studyOperationIdentity({ userId: requiredUser(userId), ...input });
  }

  /**
   * Creates the reusable Operation/OperationTask envelope only. A worker must claim the queued
   * operation before computing shards. Tests use a disposable database; packaging never calls it.
   */
  async createStudyOperation(input: CreateDividendLowVolV3StudyInput): Promise<Record<string, unknown>> {
    const userId = requiredUser(input.userId);
    const clientIdempotencyKey = input.clientIdempotencyKey?.trim() || undefined;
    const canonicalBodyHash = canonicalStudyRequestHash({ ...input, userId });
    const idempotencyKey = studyOperationIdentity({ ...input, userId });
    const generation = this.generationRoot();
    const denominator = json<{ families: Array<{ family: string; expectedCount: number; identitiesSha256: string }> }>(join(generation.root, 'denominator.json'));
    const shardIdentities = denominator.families.map((row) => `${row.family}|${row.expectedCount}|${row.identitiesSha256}`).sort();
    if (!shardIdentities.length) throw new Stage7bError('STAGE7B_DENOMINATOR_MISMATCH', 'the frozen study denominator has no shards');

    return prisma.$transaction(async (tx) => {
      const sameIdentity = await tx.operation.findUnique({
        where: { type_idempotencyKey: { type: DLV3_STUDY_OPERATION_TYPE, idempotencyKey } },
        include: { tasks: { orderBy: [{ name: 'asc' }, { id: 'asc' }] } },
      });
      if (sameIdentity) {
        if (sameIdentity.userId !== userId) throw new Stage7bError('STAGE7B_IDEMPOTENCY_CONFLICT', 'server identity resolved outside the user scope');
        return { ...sameIdentity, reused: true };
      }

      if (clientIdempotencyKey) {
        const candidates = await tx.operation.findMany({ where: { userId, type: DLV3_STUDY_OPERATION_TYPE } });
        for (const candidate of candidates) {
          const stored = parse<Partial<StoredStudyInput>>(candidate.inputJson, {});
          assertClientIdempotencyCompatible(
            { clientIdempotencyKey: stored.clientIdempotencyKey ?? null, canonicalBodyHash: stored.canonicalBodyHash ?? '' },
            { clientIdempotencyKey, canonicalBodyHash },
          );
        }
      }

      const storedInput: StoredStudyInput = { ...input, userId, clientIdempotencyKey, canonicalBodyHash, generation: 'generation-0001', shardIdentities };
      const created = await tx.operation.create({
        data: {
          userId,
          type: DLV3_STUDY_OPERATION_TYPE,
          status: 'queued',
          createdBy: 'user',
          idempotencyKey,
          progressCurrent: 0,
          progressTotal: shardIdentities.length,
          progressMessage: 'DLV3 study input frozen; awaiting shard worker',
          inputJson: canonicalJson(storedInput),
          resultJson: canonicalJson({ generation: 'generation-0001', parentArtifactHash: null, reusedSuccessfulShards: [] }),
          artifactRefsJson: '[]',
          tasks: {
            create: shardIdentities.map((identity, chunkIndex) => ({
              name: identity,
              taskType: 'dlv3_backtest_study_shard',
              chunkIndex,
              status: 'queued',
              attempt: 1,
              maxAttempts: 1,
              idempotencyKey: identity,
              inputJson: canonicalJson({ identity, generation: 'generation-0001' }),
            })),
          },
        },
        include: { tasks: { orderBy: [{ name: 'asc' }, { id: 'asc' }] } },
      });
      return { ...created, reused: false };
    });
  }

  async retryPartialStudy(userIdInput: string, operationId: string): Promise<Record<string, unknown>> {
    const userId = requiredUser(userIdInput);
    return prisma.$transaction(async (tx) => {
      const parent = await tx.operation.findFirst({
        where: { id: operationId, userId, type: DLV3_STUDY_OPERATION_TYPE },
        include: { tasks: { orderBy: [{ name: 'asc' }, { id: 'asc' }] } },
      });
      if (!parent) throw new Stage7bError('STAGE7B_STUDY_NOT_FOUND', 'the study Operation does not exist in the user scope');
      const parentResult = parse<{ artifactHash?: string; generation?: string }>(parent.resultJson, {});
      const plan = planPartialStudyRetry({
        userId,
        parentOperationId: parent.id,
        parentStatus: parent.status,
        parentArtifactHash: parentResult.artifactHash ?? '',
        parentGeneration: parentResult.generation ?? '',
        shards: parent.tasks.map((task) => {
          const output = parse<{ contentHash?: string }>(task.outputJson, {});
          return { identity: task.name, status: task.status, contentHash: output.contentHash ?? null };
        }),
      });
      const existing = await tx.operation.findUnique({
        where: { type_idempotencyKey: { type: DLV3_STUDY_OPERATION_TYPE, idempotencyKey: plan.retryIdempotencyKey } },
        include: { tasks: { orderBy: [{ name: 'asc' }, { id: 'asc' }] } },
      });
      if (existing) return { ...existing, reused: true };
      const parentInput = parse<Record<string, unknown>>(parent.inputJson, {});
      const created = await tx.operation.create({
        data: {
          userId,
          parentOperationId: parent.id,
          type: DLV3_STUDY_OPERATION_TYPE,
          status: 'queued',
          createdBy: 'user',
          idempotencyKey: plan.retryIdempotencyKey,
          progressCurrent: 0,
          progressTotal: plan.retryShardIdentities.length,
          progressMessage: 'DLV3 partial retry; successful shards referenced by content hash',
          inputJson: canonicalJson({ ...parentInput, generation: plan.generation, retryShardIdentities: plan.retryShardIdentities }),
          resultJson: canonicalJson({ generation: plan.generation, parentArtifactHash: plan.parentArtifactHash, reusedSuccessfulShards: plan.reusedSuccessfulShards }),
          artifactRefsJson: canonicalJson(plan.reusedSuccessfulShards.map((shard) => `sha256:${shard.contentHash}`)),
          tasks: {
            create: plan.retryShardIdentities.map((identity, chunkIndex) => ({
              name: identity,
              taskType: 'dlv3_backtest_study_shard',
              chunkIndex,
              status: 'queued',
              attempt: 1,
              maxAttempts: 1,
              idempotencyKey: identity,
              inputJson: canonicalJson({ identity, generation: plan.generation, parentArtifactHash: plan.parentArtifactHash }),
            })),
          },
        },
        include: { tasks: { orderBy: [{ name: 'asc' }, { id: 'asc' }] } },
      });
      return { ...created, reused: false };
    });
  }

  artifactNames(userId: string, studyId: string): string[] {
    requiredUser(userId);
    const generation = this.generationRoot();
    if (studyId !== generation.runId) throw new Stage7bError('STAGE7B_STUDY_NOT_FOUND', 'the study does not exist in the user-scoped read model');
    return readdirSync(generation.root, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name !== basename('evidence-manifest.json')).map((entry) => entry.name).sort();
  }
}

export function configuredDividendLowVolV3StudyService(): DividendLowVolV3StudyService {
  return new DividendLowVolV3StudyService(acceptedStage7bRoot());
}

export function manifestFromFiles(studyId: string, generation: string, root: string): StudyArtifactManifest {
  const entries = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name !== 'evidence-manifest.json').map((entry) => {
    const bytes = readFileSync(join(root, entry.name));
    return { path: entry.name, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
  });
  return buildArtifactManifest({ studyId, generation, parentArtifactHash: null, entries });
}
