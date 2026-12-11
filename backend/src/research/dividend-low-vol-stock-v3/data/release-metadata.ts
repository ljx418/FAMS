/**
 * DLV3-DATA-119 — the SINGLE structured release metadata object.
 *
 * Everything a published candidate says about itself is derived from this one
 * object: the run.json fields, the candidate packet, the checkpoint proposal
 * and the workstream proposal. Nothing is hand-filled in two places, which is
 * what previously let a placeholder code hash, a stale coverage figure and an
 * old run id coexist in the same repository.
 *
 * The build is pure with respect to the inputs it is given: it reads the
 * staged artifacts from disk and derives. `assertReleaseCoherent` then checks
 * the DERIVED object against the artifacts, so a mismatch is a build failure
 * rather than a documentation error discovered later by a reviewer.
 */

import { createHash } from 'node:crypto';

import { canonicalJson } from './field-semantics.js';

export interface ReleaseMetadata {
  schemaVersion: 'dividend-low-vol-stock-v3.release.v1';
  runId: string;
  phase: string;
  status: 'P1_REWORK_CANDIDATE' | 'P1_BLOCKED_BY_DATA';
  gateAccepted: false;
  gateAcceptedBy: null;
  p2EntryAllowed: false;
  protocolHash: string;
  hashes: {
    codeHash: string;
    sourceManifestHash: string;
    normalizedManifestHash: string;
    datasetHash: string;
    sampleHash: string;
    semanticContentHash: string;
    rawEvidenceManifestHash: string;
    unitCrossCheckSha256: string;
    semanticLockSha256: string;
    falsificationReportSha256: string;
    evidenceAlignmentSha256: string;
    entrypointAuditSha256: string;
  };
  coverage: {
    expectedDecisionEventCount: number;
    overall: string;
    metrics: Array<{ metric: string; numerator: number; denominator: number; coveragePct: number; thresholdPct: number; verdict: string }>;
    corporateActionClosure: { requiredKeys: number; closedKeys: number; stageBlockedIfNotClosed: boolean };
  };
  counts: {
    reportedFacts: Record<string, number>;
    loadedFacts: Record<string, number>;
    hashedFacts: Record<string, number>;
    primaryFilingAdmissibleRecords: number;
    evidenceEntries: number;
    unpinnedEvidenceRefs: number;
  };
  falsification: { total: number; passed: number; failed: number; skipped: number };
  governance: {
    candidateDir: string;
    candidatePacket: string;
    corpusDir: string;
    nextTask: 'DLV3-DATA-201';
    nextTaskBlockedBy: string;
    codexVerdict: 'PENDING_CODEX_STAGE_REVIEW';
    codexReviewClaim: 'Claude-authored; awaiting Codex stage review. No acceptance is claimed.';
    workstreamStatus: string;
    phaseBoundaryCurrentPhase: string;
  };
  blockingDataItems: string[];
  attemptLedger: { lines: number; sizeBytes: number; sha256: string; first21Sha256: string };
}

export class ReleaseError extends Error {
  constructor(message: string) { super(message); this.name = 'ReleaseError'; }
}

const SHA256_RE = /^[0-9a-f]{64}$/;

/**
 * Fail-closed coherence check over a DERIVED release object. Every failure
 * mode the Codex review found in the hand-maintained documents is checked
 * here: a placeholder hash, an old run id, a coverage figure that disagrees
 * with the coverage report, a claimed acceptance, or an unpinned evidence
 * reference.
 */
export function assertReleaseCoherent(
  release: ReleaseMetadata,
  sources: {
    coverage: { expectedDecisionEventCount: number; overall: string; metrics: Array<{ metric: string; numerator: number; denominator: number; coveragePct: number; thresholdPct: number; verdict: string }> };
    lock: { runId: string; semanticContentHash: string; unpinnedReferences: number };
    runIdInPacket?: string;
  },
): string[] {
  const problems: string[] = [];
  if (release.gateAccepted !== false) problems.push('gateAccepted must be false');
  if (release.gateAcceptedBy !== null) problems.push('gateAcceptedBy must be null');
  if (release.p2EntryAllowed !== false) problems.push('p2EntryAllowed must be false');
  if (release.governance.nextTask !== 'DLV3-DATA-201') problems.push('nextTask must remain DLV3-DATA-201 while Gate 1 is unaccepted');
  if (release.governance.codexVerdict !== 'PENDING_CODEX_STAGE_REVIEW') problems.push('Codex verdict must be PENDING_CODEX_STAGE_REVIEW');
  if (/accepted|approved|已验收|已接受/i.test(release.governance.codexReviewClaim) && !/no acceptance is claimed/i.test(release.governance.codexReviewClaim)) {
    problems.push('codexReviewClaim must not read as an acceptance');
  }
  for (const [k, v] of Object.entries(release.hashes)) {
    if (!SHA256_RE.test(String(v))) problems.push(`${k} is not a full 64-hex digest: ${String(v)}`);
  }
  if (sources.lock.unpinnedReferences !== 0) {
    problems.push(`semantic lock has ${sources.lock.unpinnedReferences} unpinned evidence reference(s)`);
  }
  if (release.hashes.semanticContentHash !== sources.lock.semanticContentHash) {
    problems.push('semanticContentHash does not match the semantic lock');
  }
  if (release.coverage.expectedDecisionEventCount !== sources.coverage.expectedDecisionEventCount) {
    problems.push('coverage denominator disagrees with coverage-L0.json');
  }
  if (release.coverage.overall !== sources.coverage.overall) {
    problems.push('coverage overall disagrees with coverage-L0.json');
  }
  for (const m of sources.coverage.metrics) {
    const r = release.coverage.metrics.find((x) => x.metric === m.metric);
    if (!r) { problems.push(`coverage metric ${m.metric} missing from release metadata`); continue; }
    if (r.numerator !== m.numerator || r.denominator !== m.denominator || r.coveragePct !== m.coveragePct || r.verdict !== m.verdict) {
      problems.push(`coverage metric ${m.metric} disagrees with coverage-L0.json`);
    }
  }
  if (release.status === 'P1_REWORK_CANDIDATE' && release.coverage.overall !== 'pass') {
    problems.push(`a candidate may only be published when coverage overall is pass (got ${release.coverage.overall})`);
  }
  if (sources.runIdInPacket !== undefined && sources.runIdInPacket !== release.runId) {
    problems.push(`candidate packet names runId ${sources.runIdInPacket}, expected ${release.runId}`);
  }
  return problems;
}

/** Deterministic content hash of the release metadata (no wall-clock input). */
export function releaseContentHash(release: ReleaseMetadata): string {
  return createHash('sha256').update(canonicalJson(release)).digest('hex');
}
