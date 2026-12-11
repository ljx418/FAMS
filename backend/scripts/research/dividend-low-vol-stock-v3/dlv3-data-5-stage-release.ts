#!/usr/bin/env node
/**
 * DLV3-DATA-119 — stage a release OUTSIDE the final candidate path.
 *
 * The release is assembled into `<runs>/.staging-<runId>/`, preflight runs
 * against that directory, and publication is a single atomic rename. Nothing
 * a later check could fail on ever touches the published candidate, and no
 * log or result file is written into it after publication.
 *
 * This script produces `release-metadata.json`, the checkpoint proposal and
 * the workstream proposal — all DERIVED from one object, so they cannot drift
 * apart.
 */

import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dump as dumpYaml, load as loadYaml } from 'js-yaml';
import { dirname, join } from 'node:path';
import {
  LAYER_B_INGESTED, PAYLOAD_EXCLUDED, computePayloadManifest,
} from '../../../src/research/dividend-low-vol-stock-v3/data/release-validators.js';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const RUNS_ROOT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs');
const AUDIT_ROOT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3');

const { assertReleaseCoherent, releaseContentHash } =
  await import('../../../src/research/dividend-low-vol-stock-v3/data/release-metadata.js');
type ReleaseMetadata = import('../../../src/research/dividend-low-vol-stock-v3/data/release-metadata.js').ReleaseMetadata;

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const STAGED = arg('staged', join(RUNS_ROOT, `.staging-${RUN_ID}`));
const PHASE = arg('phase', 'P1_completion_release');
/**
 * Layer A mode: derive the release metadata and the governance proposals
 * WITHOUT sealing, so the preflight can validate governance state (PC-16)
 * before Layer B ingests the Gate evidence and seals. Layer B then runs the
 * same command without this flag and performs the seal.
 */
const PROPOSALS_ONLY = argv.includes('--proposals-only');
const LEDGER = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/attempts.jsonl');

function sha256File(p: string): string { return createHash('sha256').update(readFileSync(p)).digest('hex'); }
function appendLine(p: string, text: string): void { writeFileSync(p, `${readFileSync(p, 'utf8')}${text}\n`, 'utf8'); }
function rewriteSorted(p: string): void {
  const lines = readFileSync(p, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l !== '');
  const seen = new Set<string>();
  const uniq = lines.filter((l) => (seen.has(l) ? false : (seen.add(l), true)));
  writeFileSync(p, `${uniq.sort().join('\n')}\n`, 'utf8');
}
function readJson(p: string): never { return JSON.parse(readFileSync(p, 'utf8')) as never; }

/**
 * G1-R5-03 Layer B: ingest the Layer-A artefacts (preflight, readiness,
 * state-consistency, migration / determinism / immutability summaries and the
 * F19-F26 report) INTO the staged tree before sealing, so the published
 * candidate carries the Gate evidence that authorises it rather than leaving
 * it in mutable external directories.
 *
 * SELF-REFERENCE: the payload hash is fixed FIRST over the payload artefacts
 * only. Layer-A artefacts then record that hash, and the FINAL seal covers
 * everything. Nothing in the payload ever references the seal, so there is no
 * cycle.
 */
function ingestLayerA(): void {
  const src = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3');
  // Ingest EXACTLY `LAYER_B_INGESTED`: one declaration shared with the
  // payload exclusion list, so a Gate artefact can never land in the payload
  // after its hash was fixed.
  const CANDIDATE_SOURCES: Record<string, string> = {
    'preflight-result.json': join(src, 'preflight', RUN_ID!, 'preflight-result.json'),
    'READINESS_REVIEW.md': join(src, 'preflight', RUN_ID!, 'READINESS_REVIEW.md'),
    'falsification-F19-F26.json': join(src, 'data-semantics-falsification.json'),
    'artifact-path-proof.json': join(src, 'preflight', RUN_ID!, 'artifact-path-proof.json'),
    'artifact-negative-tests.json': join(src, 'preflight', RUN_ID!, 'artifact-negative-tests.json'),
    'payload-binding-proof.json': join(src, 'preflight', RUN_ID!, 'payload-binding-proof.json'),
    'f25-contract-proof.json': join(src, 'preflight', RUN_ID!, 'f25-contract-proof.json'),
    'governance-negative-tests.json': join(src, 'governance-negative', RUN_ID!, 'governance-negative-tests.json'),
    'state-consistency-result.json': join(src, 'preflight', RUN_ID!, 'state-consistency-result.json'),
    'migration-summary.json': join(src, 'preflight', RUN_ID!, 'migration-summary.json'),
    'determinism-summary.json': join(src, 'preflight', RUN_ID!, 'determinism-summary.json'),
    'old-candidate-immutability.json': join(src, 'preflight', RUN_ID!, 'old-candidate-immutability.json'),
    'active-entrypoint-audit.json': join(src, 'active-entrypoint-audit.json'),
    'raw-evidence-manifest.json': join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence/primary-filings/raw-evidence-manifest.json'),
    'falsification-F01-F18.json': join(STAGED, 'falsification-report.json'),
  };
  const candidates: Array<[string, string]> = LAYER_B_INGESTED
    .filter((f) => CANDIDATE_SOURCES[f] !== undefined)
    .map((f) => [CANDIDATE_SOURCES[f]!, f]);
  for (const [from, to] of candidates) {
    if (!existsSync(from)) { process.stdout.write(`  ingest skipped (absent): ${to}\n`); continue; }
    cpSync(from, join(STAGED, to));
    process.stdout.write(`  ingested ${to}\n`);
  }
}

function main(): number {
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }
  for (const f of ['run.json', 'coverage-L0.json', 'semantic-lock.json', 'unit-crosscheck.json', 'CANDIDATE_PACKET.md', 'SHA256SUMS', 'SOURCES_SHA256SUMS']) {
    if (!existsSync(join(STAGED, f))) {
      process.stderr.write(`  staged release incomplete: ${f} missing from ${STAGED}\n`);
      return 2;
    }
  }
  const run = readJson(join(STAGED, 'run.json')) as Record<string, never> & {
    runId: string; status: string; protocolHash: string; codeHash: string; sourceManifestHash: string;
    normalizedManifestHash: string; datasetHash: string; sampleHash: string;
    coverageSummary: ReleaseMetadata['coverage']; domainCountProof: Array<{ domain: string; manifestRowCount: number; loadedRowCount: number; hashedRowCount: number }>;
    blockingDataItems: string[]; falsification: { total: number; passed: number; failed: number };
    fieldSemanticsEvidence: { registryVersion: string; contentHash: string; providerEvidenceBundleHash: string };
  };
  const cov = readJson(join(STAGED, 'coverage-L0.json')) as ReleaseMetadata['coverage'] & { metrics: ReleaseMetadata['coverage']['metrics'] };
  const lock = readJson(join(STAGED, 'semantic-lock.json')) as {
    runId: string; semanticContentHash: string; unpinnedReferences: number;
    dag: { layer1RawEvidenceManifest: { contentHash: string; entryCount?: number } };
    primaryFilingEvidence: { admissibleRecords: number };
  };
  const fals4 = readJson(join(AUDIT_ROOT, 'data-semantics-falsification.json')) as { total: number; passed: number; failed: number; skipped: number };
  const packet = readFileSync(join(STAGED, 'CANDIDATE_PACKET.md'), 'utf8');
  const ledgerText = readFileSync(LEDGER, 'utf8');

  const release: ReleaseMetadata = {
    schemaVersion: 'dividend-low-vol-stock-v3.release.v1',
    runId: RUN_ID,
    phase: PHASE,
    status: run.status as ReleaseMetadata['status'],
    gateAccepted: false,
    gateAcceptedBy: null,
    p2EntryAllowed: false,
    protocolHash: run.protocolHash,
    hashes: {
      codeHash: run.codeHash,
      sourceManifestHash: run.sourceManifestHash,
      normalizedManifestHash: run.normalizedManifestHash,
      datasetHash: run.datasetHash,
      sampleHash: run.sampleHash,
      semanticContentHash: lock.semanticContentHash,
      rawEvidenceManifestHash: lock.dag.layer1RawEvidenceManifest.contentHash,
      unitCrossCheckSha256: sha256File(join(STAGED, 'unit-crosscheck.json')),
      semanticLockSha256: sha256File(join(STAGED, 'semantic-lock.json')),
      falsificationReportSha256: sha256File(join(STAGED, 'falsification-report.json')),
      evidenceAlignmentSha256: existsSync(join(STAGED, 'evidence-alignment.json')) ? sha256File(join(STAGED, 'evidence-alignment.json')) : '',
      entrypointAuditSha256: existsSync(join(AUDIT_ROOT, 'active-entrypoint-audit.json')) ? sha256File(join(AUDIT_ROOT, 'active-entrypoint-audit.json')) : '',
    },
    coverage: {
      expectedDecisionEventCount: cov.expectedDecisionEventCount,
      overall: cov.overall,
      metrics: cov.metrics.map((m) => ({
        metric: m.metric, numerator: m.numerator, denominator: m.denominator,
        coveragePct: m.coveragePct, thresholdPct: m.thresholdPct, verdict: m.verdict,
      })),
      corporateActionClosure: {
        requiredKeys: cov.corporateActionClosure.requiredKeys,
        closedKeys: cov.corporateActionClosure.closedKeys,
        stageBlockedIfNotClosed: cov.corporateActionClosure.stageBlockedIfNotClosed,
      },
    },
    counts: {
      reportedFacts: Object.fromEntries(run.domainCountProof.map((p) => [p.domain, p.manifestRowCount])),
      loadedFacts: Object.fromEntries(run.domainCountProof.map((p) => [p.domain, p.loadedRowCount])),
      hashedFacts: Object.fromEntries(run.domainCountProof.map((p) => [p.domain, p.hashedRowCount])),
      primaryFilingAdmissibleRecords: lock.primaryFilingEvidence.admissibleRecords,
      evidenceEntries: lock.dag.layer1RawEvidenceManifest.entryCount ?? 0,
      unpinnedEvidenceRefs: lock.unpinnedReferences,
    },
    falsification: {
      total: fals4.total + run.falsification.total,
      passed: fals4.passed + run.falsification.passed,
      failed: fals4.failed + run.falsification.failed,
      skipped: fals4.skipped,
    },
    governance: {
      candidateDir: `backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/${RUN_ID}/`,
      candidatePacket: `backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/${RUN_ID}/CANDIDATE_PACKET.md`,
      corpusDir: `backend/data/research/dividend-low-vol-stock-v3/normalized/runs/${RUN_ID}/`,
      nextTask: 'DLV3-DATA-201',
      nextTaskBlockedBy: 'G1_CODEX_ACCEPTANCE — WAITING_CODEX_STAGE_REVIEW; must not start',
      codexVerdict: 'PENDING_CODEX_STAGE_REVIEW',
      codexReviewClaim: 'Claude-authored; awaiting Codex stage review. No acceptance is claimed.',
      workstreamStatus: 'p1_completion_candidate_published_awaiting_codex_stage_review',
      phaseBoundaryCurrentPhase: 'P1_completion_candidate_published',
    },
    blockingDataItems: run.blockingDataItems,
    attemptLedger: {
      lines: ledgerText.split('\n').filter((l) => l.trim() !== '').length,
      sizeBytes: Buffer.byteLength(ledgerText),
      sha256: createHash('sha256').update(ledgerText).digest('hex'),
      first21Sha256: createHash('sha256').update(ledgerText.split('\n').slice(0, 21).join('\n') + '\n').digest('hex'),
    },
  };

  const problems = assertReleaseCoherent(release, {
    coverage: cov as never,
    lock: { runId: lock.runId, semanticContentHash: lock.semanticContentHash, unpinnedReferences: lock.unpinnedReferences },
    runIdInPacket: packet.includes(RUN_ID) ? RUN_ID : `packet does not mention ${RUN_ID}`,
  });
  if (problems.length > 0) {
    for (const p of problems) process.stderr.write(`  INCOHERENT  ${p}\n`);
    process.stdout.write(`FAIL: ${problems.length} release-coherence problem(s)\n`);
    return 1;
  }


  // ---- Layer A payload manifest: ONE canonical algorithm, shared with the
  // final read-only verifier. Fixed BEFORE any Layer-A artefact is ingested,
  // so preflight and readiness can reference it without a cycle. ----------
  const payloadFiles = readdirSync(STAGED).filter((f) => !PAYLOAD_EXCLUDED.includes(f))
    .filter((f) => statSync(join(STAGED, f)).isFile()).sort();
  const payloadHash2 = createHash('sha256');
  const payloadManifest = computePayloadManifest({
    runId: RUN_ID,
    files: payloadFiles.map((f) => ({ path: f, sizeBytes: statSync(join(STAGED, f)).size, sha256: sha256File(join(STAGED, f)) })),
    excluded: PAYLOAD_EXCLUDED,
    hash: (s: string) => { payloadHash2.update(s); return payloadHash2.digest('hex'); },
  });
  const payloadHash = payloadManifest.payloadHash;
  writeFileSync(join(STAGED, 'payload-manifest.json'), `${JSON.stringify(payloadManifest, null, 2)}\n`, 'utf8');
  const payloadManifestSha256 = sha256File(join(STAGED, 'payload-manifest.json'));

  const contentHash = releaseContentHash(release);
  writeFileSync(join(STAGED, 'release-metadata.json'), `${JSON.stringify({ ...release, payloadHash, payloadManifestSha256, releaseContentHash: contentHash }, null, 2)}\n`, 'utf8');

  // ---- governance proposals, DERIVED from the same object ----
  // G1-R5-04: the checkpoint proposal is ONE YAML document, serialised by a
  // real serialiser so it always parses. The previous hand-built string
  // indented coverage fields under a scalar `codexVerdict` with no parent
  // key, which is invalid YAML and was never actually parsed.
  const checkpointDoc: Record<string, unknown> = {
    schemaVersion: 'dividend-low-vol-stock-v3.checkpoint.v2',
    generatedBy: 'dlv3-data-5-stage-release.ts from release-metadata.json',
    runId: release.runId,
    phase: release.phase,
    status: release.governance.workstreamStatus,
    conversationMemoryAnchor: release.governance.codexVerdict,
    nextTask: release.governance.nextTask,
    nextTaskBlockedBy: release.governance.nextTaskBlockedBy,
    gateAccepted: false,
    gateAcceptedBy: null,
    p2EntryAllowed: false,
    codexVerdict: release.governance.codexVerdict,
    releaseContentHash: contentHash,
    payloadHash,
    payloadManifestSha256,
    protocolHash: release.protocolHash,
    hashes: { ...release.hashes },
    coverage: {
      overall: release.coverage.overall,
      expectedDecisionEvents: release.coverage.expectedDecisionEventCount,
      corporateActionClosure: {
        closed: release.coverage.corporateActionClosure.closedKeys,
        required: release.coverage.corporateActionClosure.requiredKeys,
        stageBlocked: release.coverage.corporateActionClosure.stageBlockedIfNotClosed,
      },
      metrics: Object.fromEntries(
        release.coverage.metrics.map((m) => [m.metric, {
          numerator: m.numerator, denominator: m.denominator,
          coveragePct: m.coveragePct, thresholdPct: m.thresholdPct, verdict: m.verdict,
        }]),
      ),
    },
    falsification: {
      total: release.falsification.total, passed: release.falsification.passed,
      failed: release.falsification.failed, skipped: release.falsification.skipped,
      suites: ['F01-F18', 'F19-F26'],
    },
    evidence: {
      primaryFilingAdmissibleRecords: release.counts.primaryFilingAdmissibleRecords,
      rawEvidenceEntries: release.counts.evidenceEntries,
      unpinnedEvidenceRefs: release.counts.unpinnedEvidenceRefs,
    },
    counts: { reported: release.counts.reportedFacts, loaded: release.counts.loadedFacts, hashed: release.counts.hashedFacts },
    blockingDataItems: release.blockingDataItems,
    attemptLedger: release.attemptLedger,
  };
  const yamlText = dumpYaml(checkpointDoc);
  // Prove the serialised form parses before it is written anywhere.
  loadYaml(yamlText);
  const cpProposal = [
    '<!-- PROPOSED BY dlv3-data-5-stage-release.ts FROM release-metadata.json -->',
    '<!-- CURRENT_STATE:BEGIN -->',
    '```yaml',
    yamlText.trimEnd(),
    '```',
    '<!-- CURRENT_STATE:END -->',
    '',
  ].join('\n');
  writeFileSync(join(STAGED, 'checkpoint-proposal.md'), cpProposal, 'utf8');

  // A STRUCTURED packet: the state verifier compares these fields and never
  // searches the Markdown prose for a substring.
  const packetFacts = {
    schemaVersion: 'dividend-low-vol-stock-v3.candidate-packet.v1',
    derivedFromReleaseContentHash: contentHash,
    payloadHash,
    payloadManifestSha256,
    runId: release.runId,
    phase: release.phase,
    status: release.status,
    gateAccepted: false,
    gateAcceptedBy: null,
    p2EntryAllowed: false,
    codexVerdict: release.governance.codexVerdict,
    authorship: 'CLAUDE_AUTHORED_AWAITING_CODEX_REVIEW',
    nextTask: release.governance.nextTask,
    hashes: { ...release.hashes },
    coverage: checkpointDoc.coverage,
    falsification: checkpointDoc.falsification,
    evidence: checkpointDoc.evidence,
    counts: checkpointDoc.counts,
    blockingDataItems: release.blockingDataItems,
  };
  writeFileSync(join(STAGED, 'candidate-packet.json'), `${JSON.stringify(packetFacts, null, 2)}\n`, 'utf8');

  const wsProposal = {
    schemaVersion: 'dividend-low-vol-stock-v3.workstream-proposal.v2',
    derivedFromReleaseContentHash: contentHash,
    payloadHash,
    payloadManifestSha256,
    runId: release.runId,
    status: release.governance.workstreamStatus,
    g1: {
      status: release.coverage.overall === 'pass' ? 'DATA_QUALIFIED_AWAITING_CODEX_ACCEPTANCE' : 'NOT_QUALIFIED',
      codexVerdict: release.governance.codexVerdict,
      gateAccepted: false,
      gateAcceptedBy: null,
      p2EntryAllowed: false,
    },
    nextTask: release.governance.nextTask,
    nextTaskBlockedBy: release.governance.nextTaskBlockedBy,
    phaseBoundary: { currentPhase: release.governance.phaseBoundaryCurrentPhase, p2EntryAllowed: false },
    checkpointDocument: checkpointDoc,
    candidatePacketFacts: packetFacts,
    candidate: {
      runId: release.runId,
      runDir: release.governance.candidateDir,
      corpusDir: release.governance.corpusDir,
      packet: release.governance.candidatePacket,
      structuredPacket: 'candidate-packet.json',
      status: release.status,
      gateAccepted: false,
      gateAcceptedBy: null,
      p2EntryAllowed: false,
      protocolHash: release.protocolHash,
      ...release.hashes,
      blockingDataItems: release.blockingDataItems.length,
      falsification: `${release.falsification.passed}/${release.falsification.total}`,
      codexVerdict: release.governance.codexVerdict,
      codexReviewClaim: release.governance.codexReviewClaim,
    },
    coverage: {
      expectedDecisionEvents: release.coverage.expectedDecisionEventCount,
      overall: release.coverage.overall,
      metrics: release.coverage.metrics.map((m) => `${m.numerator}/${m.denominator}=${m.coveragePct}% (thr ${m.thresholdPct}%) ${m.verdict}`),
      corporate_action_closure: `${release.coverage.corporateActionClosure.closedKeys}/${release.coverage.corporateActionClosure.requiredKeys} stageBlocked=${release.coverage.corporateActionClosure.stageBlockedIfNotClosed}`,
    },
    counts: release.counts,
    attemptLedger: release.attemptLedger,
  };
  writeFileSync(join(STAGED, 'workstream-proposal.json'), `${JSON.stringify(wsProposal, null, 2)}\n`, 'utf8');

  if (PROPOSALS_ONLY) {
    process.stdout.write('DLV3-DATA-119 staged release (proposals only, no seal)\n');
    process.stdout.write(`  staged=${STAGED}\n  runId=${release.runId} status=${release.status}\n`);
    process.stdout.write(`  releaseContentHash=${contentHash}\n  payloadHash=${payloadHash}\n`);
    process.stdout.write('PASS: release metadata and governance proposals derived (Layer A)\n');
    return 0;
  }

  // ---- Layer B: bring the Gate evidence inside, then seal ----
  ingestLayerA();

  // ---- seal the staged tree ----
  // freeze ran BEFORE the release metadata and the governance proposals
  // existed, so its SHA256SUMS did not cover them. Sealing happens here, on
  // the COMPLETE staged tree, so the published candidate's checksum manifest
  // describes every file a reviewer will find.
  const EXCLUDED_FROM_SUMS = new Set(['SHA256SUMS', 'SOURCES_SHA256SUMS', 'RUN-META.json', 'coverage-RUN-META.json']);
  const stagedFiles = readdirSync(STAGED).filter((f) => !EXCLUDED_FROM_SUMS.has(f)).sort();
  for (const f of stagedFiles) {
    const abs = join(STAGED, f);
    if (!statSync(abs).isFile()) continue;
    const line = `${sha256File(abs)}  ${f}`;
    const inRun = readFileSync(join(STAGED, 'SHA256SUMS'), 'utf8').split('\n').some((l) => l.endsWith(`  ${f}`));
    if (!inRun) appendLine(join(STAGED, 'SHA256SUMS'), line);
  }
  rewriteSorted(join(STAGED, 'SHA256SUMS'));
  // The staged release is also evidence about itself.
  const srcPath = join(STAGED, 'SOURCES_SHA256SUMS');
  const existing = new Set(readFileSync(srcPath, 'utf8').split('\n').map((l) => l.split('  ')[1]).filter(Boolean));
  const extra: string[] = [];
  for (const f of ['release-metadata.json', 'payload-manifest.json', 'evidence-alignment.json', 'unit-crosscheck.json', 'candidate-packet.json', 'checkpoint-proposal.md', 'workstream-proposal.json', 'preflight-result.json', 'READINESS_REVIEW.md', 'falsification-F01-F18.json', 'falsification-F19-F26.json', 'active-entrypoint-audit.json']) {
    const p = `backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/${RUN_ID}/${f}`;
    if (!existing.has(p) && existsSync(join(STAGED, f))) {
      extra.push(`${sha256File(join(STAGED, f))}  ${p}`);
      existing.add(p);
    }
  }
  if (extra.length > 0) appendLine(srcPath, extra.join('\n'));
  rewriteSorted(srcPath);

  process.stdout.write('DLV3-DATA-119 staged release\n');
  process.stdout.write(`  staged=${STAGED}\n  runId=${release.runId} status=${release.status}\n`);
  process.stdout.write(`  releaseContentHash=${contentHash}\n`);
  process.stdout.write(`  coverage overall=${release.coverage.overall} denominator=${release.coverage.expectedDecisionEventCount}\n`);
  process.stdout.write(`  unpinned evidence refs=${release.counts.unpinnedEvidenceRefs}\n`);
  process.stdout.write('PASS: staged release is internally coherent\n');
  return 0;
}

process.exit(main());
