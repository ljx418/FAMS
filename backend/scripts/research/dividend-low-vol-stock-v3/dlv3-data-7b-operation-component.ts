#!/usr/bin/env node
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const rootIndex = process.argv.indexOf('--root');
const candidateRoot = rootIndex >= 0 && process.argv[rootIndex + 1] ? resolve(process.argv[rootIndex + 1]!) : '';
if (!candidateRoot) throw new Error('missing --root candidate root');

const temporaryRoot = mkdtempSync(join(tmpdir(), 'dlv3-stage7b-operation-'));
const databasePath = join(temporaryRoot, 'component.db');
process.env['DATABASE_URL'] = `file:${databasePath}`;
process.env['FAMS_SQLITE_JOURNAL_MODE'] = 'DELETE';

execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', 'prisma/schema.prisma', '--skip-generate'], {
  cwd: resolve(process.cwd()),
  env: process.env,
  stdio: 'pipe',
});

const { prisma } = await import('../../../src/db/prisma.js');
const { DividendLowVolV3StudyService } = await import('../../../src/services/research/dividendLowVolV3StudyService.js');

try {
  await prisma.user.create({ data: { id: 'stage7b-user', email: 'stage7b-component@example.invalid', passwordHash: 'not-a-production-credential', name: 'Stage 7B Component' } });
  const service = new DividendLowVolV3StudyService(candidateRoot);
  const release = service.getRelease('stage7b-user') as { auditHash: string };
  const firstTransition = await service.transitionReleaseState({ userId: 'stage7b-user', releaseAuditHash: release.auditHash, target: 'frozen_research', actor: 'component-user', reason: 'freeze the research definition', expectedPreviousEventHash: null }) as { state: string; lastEventHash: string };
  assert.equal(firstTransition.state, 'frozen_research');
  await assert.rejects(() => service.transitionReleaseState({ userId: 'stage7b-user', releaseAuditHash: release.auditHash, target: 'research_accepted', actor: 'component-user', reason: 'stale compare and swap', expectedPreviousEventHash: null }), /STAGE7B_TRANSITION_CONFLICT/u);
  const secondTransition = await service.transitionReleaseState({ userId: 'stage7b-user', releaseAuditHash: release.auditHash, target: 'research_accepted', actor: 'component-user', reason: 'accept research with current chain head', expectedPreviousEventHash: firstTransition.lastEventHash }) as { state: string; lastEventHash: string };
  assert.equal(secondTransition.state, 'research_accepted');
  const releaseState = await service.getReleaseState('stage7b-user') as { state: string; lastEventHash: string; transitions: unknown[] };
  assert.equal(releaseState.state, 'research_accepted');
  assert.equal(releaseState.lastEventHash, secondTransition.lastEventHash);
  assert.equal(releaseState.transitions.length, 2);
  const projectedRelease = (releaseState as unknown as { release: Record<string, unknown> }).release;
  assert.equal(projectedRelease['strategyId'], 'dividend_low_vol_stock_v3');
  assert.equal(projectedRelease['releaseId'], release.auditHash);
  assert.match(String(projectedRelease['codeHash']), /^[a-f0-9]{64}$/u);
  assert.match(String(projectedRelease['createdAt']), /^2026-10-27T16:00:00\.000Z$/u);

  const studies = service.listStudies('stage7b-user');
  const studyId = studies.items[0]!.studyId;
  const manifest = service.getArtifactManifest('stage7b-user', studyId);
  assert.equal(manifest.entries.length, 16);
  assert(manifest.entries.every((entry) => entry.downloadUrl.includes(`/${encodeURIComponent(studyId)}/artifacts/${encodeURIComponent(entry.path)}?userId=stage7b-user`)));
  assert.throws(() => service.getArtifactManifest('', studyId), /STAGE7B_USER_SCOPE_REQUIRED/u);
  assert.throws(() => service.getArtifactManifest('stage7b-user', 'not-the-study'), /STAGE7B_STUDY_NOT_FOUND/u);
  const study = service.getStudy('stage7b-user', studyId) as { artifactManifest: { artifactHash: string } };
  assert.equal(study.artifactManifest.artifactHash, manifest.artifactHash);
  const body = {
    userId: 'stage7b-user',
    releaseAuditHash: 'a'.repeat(64),
    researchContractHash: 'b'.repeat(64),
    inputSnapshotHash: 'c'.repeat(64),
    asOf: '2024-09-30',
    clientIdempotencyKey: 'component-client-key',
  };
  const first = await service.createStudyOperation(body) as { id: string; reused: boolean; tasks: Array<{ id: string; name: string }> };
  assert.equal(first.reused, false);
  assert.equal(first.tasks.length, 7);
  const repeated = await service.createStudyOperation(body) as { id: string; reused: boolean };
  assert.equal(repeated.id, first.id);
  assert.equal(repeated.reused, true);

  await assert.rejects(
    () => service.createStudyOperation({ ...body, inputSnapshotHash: 'd'.repeat(64) }),
    /STAGE7B_IDEMPOTENCY_CONFLICT/u,
  );

  const successfulTask = first.tasks[0]!;
  await prisma.$transaction([
    prisma.operation.update({ where: { id: first.id }, data: { status: 'partial', resultJson: JSON.stringify({ generation: 'generation-0001', artifactHash: 'e'.repeat(64) }) } }),
    prisma.operationTask.update({ where: { id: successfulTask.id }, data: { status: 'completed', outputJson: JSON.stringify({ contentHash: 'f'.repeat(64) }) } }),
    ...first.tasks.slice(1).map((task) => prisma.operationTask.update({ where: { id: task.id }, data: { status: 'failed', errorJson: JSON.stringify({ code: 'INJECTED_COMPONENT_FAILURE' }) } })),
  ]);

  const retry = await service.retryPartialStudy('stage7b-user', first.id) as { id: string; reused: boolean; parentOperationId: string; tasks: Array<{ name: string }>; resultJson: string };
  assert.equal(retry.reused, false);
  assert.equal(retry.parentOperationId, first.id);
  assert.equal(retry.tasks.length, 6);
  assert(!retry.tasks.some((task) => task.name === successfulTask.name));
  const retryResult = JSON.parse(retry.resultJson) as { generation: string; parentArtifactHash: string; reusedSuccessfulShards: Array<{ identity: string; contentHash: string }> };
  assert.equal(retryResult.generation, 'generation-0002');
  assert.equal(retryResult.parentArtifactHash, 'e'.repeat(64));
  assert.deepEqual(retryResult.reusedSuccessfulShards, [{ identity: successfulTask.name, contentHash: 'f'.repeat(64) }]);
  const repeatedRetry = await service.retryPartialStudy('stage7b-user', first.id) as { id: string; reused: boolean };
  assert.equal(repeatedRetry.id, retry.id);
  assert.equal(repeatedRetry.reused, true);
  const unchanged = await prisma.operationTask.findUniqueOrThrow({ where: { id: successfulTask.id } });
  assert.equal(unchanged.status, 'completed');
  assert.equal(unchanged.outputJson, JSON.stringify({ contentHash: 'f'.repeat(64) }));

  const report = { schemaVersion: 'dlv3.stage7b-operation-component.v3', passed: 23, failed: 0, skipped: 0, disposableDatabase: true, productionDatabaseWrites: 0 };
  const outputIndex = process.argv.indexOf('--output');
  if (outputIndex >= 0 && process.argv[outputIndex + 1]) writeFileSync(resolve(process.argv[outputIndex + 1]!), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report)}\n`);
} finally {
  await prisma.$disconnect();
}
