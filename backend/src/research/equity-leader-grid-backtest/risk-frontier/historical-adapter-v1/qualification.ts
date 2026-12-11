/**
 * ELG-PHASE41 — the qualification of the real inputs.
 *
 * The real inputs are NOT qualified in the C0 attempt. The formal facts of the 3.3 goal are
 * blocked by an external decision, the industry version document is not a PIT
 * classification and the official roster is a PARTIAL roster that is not the complete
 * parent set.
 *
 * The qualification module does NOT hand-write that conclusion. It READS the accepted
 * upstream observations that the input manifest pins, verifies their physical digests
 * against the manifest and RE-DERIVES the missing items from their content. A caller that
 * claims the real path is ready therefore has to contradict the pinned bytes.
 *
 * The result always reports `engineInvocationCount = 0` and `economicRows = 0` for the
 * real path: the formal economic engine is never invoked in this attempt.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inspectPhase41PromotedFields, Phase41RealFieldEvidence } from './real-fields.js';

import {
  ELG_PHASE41_BLOCKER_DECISION_REPO_PATH,
  ELG_PHASE41_INDUSTRY_DECISION_REPO_PATH,
  ELG_PHASE41_INPUT_MANIFEST_REPO_PATH,
  ELG_PHASE41_REAL_INPUT_DIR_ABS,
  ELG_PHASE41_REPO_ROOT,
  ELG_PHASE41_ROSTER_ACCEPTANCE_REPO_PATH,
} from './constants.js';

/** The refusal of the qualification layer. */
export class Phase41QualificationError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_QUALIFICATION_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41QualificationError';
  }
}

/** The outcome of the real qualification. */
export interface Phase41RealQualification {
  readonly status: 'BLOCKED_EXTERNAL';
  readonly reasonCodes: readonly string[];
  /** the missing items, derived from the pinned upstream observations */
  readonly missingItems: readonly string[];
  /** the physical observations the conclusion is derived from */
  readonly observations: readonly {
    readonly path: string;
    readonly sha256: string;
    readonly expectedSha256: string;
    readonly digestMatches: boolean;
    readonly observed: readonly string[];
  }[];
  /** the number of times the formal economic engine ran for the real path */
  readonly engineInvocationCount: 0;
  /** the number of real economic rows the real path produced */
  readonly economicRows: 0;
  /** the promoted read-only real inputs and their digests */
  readonly promotedInputs: readonly { readonly path: string; readonly sha256: string; readonly byteLength: number }[];
  readonly realEconomicRunAuthorized: false;
  readonly promotedFieldEvidence: Phase41RealFieldEvidence;
}

/** The entries of the pinned input manifest. */
interface Phase41ManifestEntry {
  readonly path: string;
  readonly byteLength: number;
  readonly sha256: string;
  readonly role: string;
}

/** Read the pinned input manifest. */
function readInputManifest(): { readonly entries: readonly Phase41ManifestEntry[] } {
  const bytes = readFileSync(resolve(ELG_PHASE41_REPO_ROOT, ELG_PHASE41_INPUT_MANIFEST_REPO_PATH));
  const parsed = JSON.parse(bytes.toString('utf8')) as { entries?: unknown };
  if (!Array.isArray(parsed.entries)) {
    throw new Phase41QualificationError('manifest_shape', 'the pinned input manifest has no entry list');
  }
  const entries = parsed.entries.map((entry, index) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Phase41QualificationError('manifest_shape', `the entry ${index} is not an object`);
    }
    const record = entry as Record<string, unknown>;
    return {
      path: String(record.path),
      byteLength: Number(record.byteLength),
      sha256: String(record.sha256),
      role: String(record.role ?? ''),
    };
  });
  return { entries };
}

/** The SHA-256 of a byte buffer. */
function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Derive the missing items of one upstream observation.
 *
 * The derivation READS the content of the observation. It never returns a hard-coded
 * conclusion: an observation that no longer carries the expected refusal, or that no longer
 * carries the expected field, produces a refusal of the qualification layer itself, so the
 * conclusion can never silently become stale.
 */
function deriveMissingItems(path: string, content: string): readonly string[] {
  const parsed = JSON.parse(content) as Record<string, unknown>;
  const text = (key: string): string => {
    const value = parsed[key];
    if (typeof value !== 'string' || value.length === 0) {
      throw new Phase41QualificationError(
        'observation_drift',
        `the observation ${path} no longer carries the field ${key}`,
      );
    }
    return value;
  };
  const flag = (key: string): boolean => {
    const value = parsed[key];
    if (typeof value !== 'boolean') {
      throw new Phase41QualificationError(
        'observation_drift',
        `the observation ${path} no longer carries the boolean ${key}`,
      );
    }
    return value;
  };
  const missing: string[] = [];

  if (path.endsWith('662_PHASE_3_3_FULL_GOAL_EXTERNAL_BLOCKER_DECISION.json')) {
    const verdict = text('verdict');
    if (verdict !== 'BLOCKED_EXTERNAL') {
      throw new Phase41QualificationError(
        'observation_drift',
        `the external blocker decision no longer carries a blocked verdict (${verdict})`,
      );
    }
    missing.push(`external_blocker:verdict=${verdict}`);
    missing.push(`external_blocker:blockingCondition=${text('blockingCondition')}`);
    missing.push(`external_blocker:completionAudit=${text('completionAudit')}`);
    const evidence = parsed.consecutiveGoalTurnEvidence;
    if (!Array.isArray(evidence) || evidence.length === 0) {
      throw new Phase41QualificationError(
        'observation_drift',
        'the external blocker decision no longer carries its evidence list',
      );
    }
    for (const entry of evidence) missing.push(`external_blocker:evidence=${String(entry)}`);
    for (const key of [
      'historicalUniverseAccepted',
      'PITAccepted',
      'formalDataAccepted',
      'goalComplete',
    ]) {
      if (flag(key) !== false) {
        throw new Phase41QualificationError(
          'observation_drift',
          `the external blocker decision no longer carries ${key}=false`,
        );
      }
      missing.push(`external_blocker:${key}=false`);
    }
    return missing;
  }

  if (path.endsWith('647_PHASE_3_3_INDUSTRY_VERSION_DOCUMENT_ACCEPTANCE.json')) {
    const verdict = text('verdict');
    const dependencyStatus = text('dependencyStatus');
    if (!/BLOCKED_EXTERNAL/u.test(dependencyStatus)) {
      throw new Phase41QualificationError(
        'observation_drift',
        `the industry version document acceptance no longer carries a blocked dependency status (${dependencyStatus})`,
      );
    }
    missing.push(`industry_version:verdict=${verdict}`);
    missing.push(`industry_version:dependencyStatus=${dependencyStatus}`);
    missing.push(`industry_version:semantics=${text('semantics')}`);
    for (const key of [
      'historicalUniverseAccepted',
      'PITAccepted',
      'formalDataAccepted',
      'goalComplete',
    ]) {
      if (flag(key) !== false) {
        throw new Phase41QualificationError(
          'observation_drift',
          `the industry version document acceptance no longer carries ${key}=false`,
        );
      }
      missing.push(`industry_version:${key}=false`);
    }
    const gaps = parsed.remainingIndustryGaps;
    if (gaps === null || typeof gaps !== 'object' || Array.isArray(gaps)) {
      throw new Phase41QualificationError(
        'observation_drift',
        'the industry version document acceptance no longer carries its remaining gaps',
      );
    }
    for (const [key, value] of Object.entries(gaps as Record<string, unknown>)) {
      missing.push(`industry_version:remainingGap=${key}:${String(value)}`);
    }
    return missing;
  }

  if (path.endsWith('634_PHASE_3_3_PARTIAL_OFFICIAL_ROSTER_WINDOW_ACCEPTANCE.json')) {
    const verdict = text('verdict');
    const scope = text('scope');
    if (!/PARTIAL/u.test(scope)) {
      throw new Phase41QualificationError(
        'observation_drift',
        `the official roster acceptance no longer declares a partial scope (${scope})`,
      );
    }
    missing.push(`parent_set:verdict=${verdict}`);
    missing.push(`parent_set:scope=${scope}`);
    for (const key of [
      'historicalUniverseAccepted',
      'PITAccepted',
      'formalDataAccepted',
      'goalComplete',
    ]) {
      if (flag(key) !== false) {
        throw new Phase41QualificationError(
          'observation_drift',
          `the official roster acceptance no longer carries ${key}=false`,
        );
      }
      missing.push(`parent_set:${key}=false`);
    }
    const summary = parsed.summary;
    if (summary === null || typeof summary !== 'object' || Array.isArray(summary)) {
      throw new Phase41QualificationError(
        'observation_drift',
        'the official roster acceptance no longer carries its denominator summary',
      );
    }
    const record = summary as Record<string, unknown>;
    for (const key of [
      'missingBasicSourceIndicesCount',
      'mixedTerminationRows',
      'reverseMissingAnyOfficialIndicesCount',
      'reverseMixedTerminationOnlyIndicesCount',
      'reverseRawType1MissingAnyOfficialIndicesCount',
      'reverseRawType1MissingCurrentAIndicesCount',
      'sameCodeEpisodeGroupsCount',
      'sourceUnobservedIndicesCount',
      'sourceWithConditionalMissingIndicesCount',
    ]) {
      const value = record[key];
      if (typeof value !== 'number') {
        throw new Phase41QualificationError(
          'observation_drift',
          `the official roster acceptance no longer carries the denominator ${key}`,
        );
      }
      missing.push(`parent_set:denominator=${key}:${value}`);
    }
    const interpretation = parsed.interpretation;
    if (!Array.isArray(interpretation) || interpretation.length === 0) {
      throw new Phase41QualificationError(
        'observation_drift',
        'the official roster acceptance no longer carries its interpretation list',
      );
    }
    for (const entry of interpretation) {
      missing.push(`parent_set:interpretation=${String(entry)}`);
    }
    return missing;
  }

  throw new Phase41QualificationError('observation_unknown', `the observation ${path} is not a known one`);
}

/**
 * Qualify the real inputs.
 *
 * The function always returns the BLOCKED status in the C0 attempt: the activation receipt
 * of the C0 attempt does not authorize a real economic run, and the pinned observations do
 * not qualify the formal facts.
 */
export function qualifyPhase41RealInputs(): Phase41RealQualification {
  const manifest = readInputManifest();
  const observedPaths = [
    ELG_PHASE41_BLOCKER_DECISION_REPO_PATH,
    ELG_PHASE41_INDUSTRY_DECISION_REPO_PATH,
    ELG_PHASE41_ROSTER_ACCEPTANCE_REPO_PATH,
  ];
  const observations: {
    path: string;
    sha256: string;
    expectedSha256: string;
    digestMatches: boolean;
    observed: readonly string[];
  }[] = [];
  const missingItems: string[] = [];
  for (const repoPath of observedPaths) {
    const entry = manifest.entries.find((candidate) => candidate.path === repoPath);
    if (entry === undefined) {
      throw new Phase41QualificationError(
        'observation_unpinned',
        `the observation ${repoPath} is not pinned by the input manifest`,
      );
    }
    const bytes = readFileSync(resolve(ELG_PHASE41_REPO_ROOT, repoPath));
    const digest = sha256Of(bytes);
    if (digest !== entry.sha256) {
      throw new Phase41QualificationError(
        'observation_digest',
        `the observation ${repoPath} hashes to ${digest} instead of ${entry.sha256}`,
      );
    }
    const derived = deriveMissingItems(repoPath, bytes.toString('utf8'));
    missingItems.push(...derived);
    observations.push({
      path: repoPath,
      sha256: digest,
      expectedSha256: entry.sha256,
      digestMatches: true,
      observed: derived,
    });
  }

  // The promoted read-only real inputs are verified physically as well.
  const promotedInputs: { path: string; sha256: string; byteLength: number }[] = [];
  const promotedBytes = new Map<string, Buffer>();
  for (const entry of manifest.entries) {
    if (!entry.path.startsWith('backend/data/research/equity-leader-grid-backtest/inputs/PHASE41-HISTORY-20261112/')) {
      continue;
    }
    const absolute = resolve(ELG_PHASE41_REPO_ROOT, entry.path);
    const bytes = readFileSync(absolute);
    const digest = sha256Of(bytes);
    if (digest !== entry.sha256) {
      throw new Phase41QualificationError(
        'promoted_digest',
        `the promoted input ${entry.path} hashes to ${digest} instead of ${entry.sha256}`,
      );
    }
    if (bytes.length !== entry.byteLength) {
      throw new Phase41QualificationError(
        'promoted_length',
        `the promoted input ${entry.path} carries ${bytes.length} bytes instead of ${entry.byteLength}`,
      );
    }
    promotedInputs.push({ path: entry.path, sha256: digest, byteLength: bytes.length });
    promotedBytes.set(entry.path.slice(entry.path.lastIndexOf('/') + 1), bytes);
  }
  const promotedFieldEvidence = inspectPhase41PromotedFields(promotedBytes);
  missingItems.push(...promotedFieldEvidence.missing);

  return {
    status: 'BLOCKED_EXTERNAL',
    promotedFieldEvidence,
    reasonCodes: ['REAL_FORMAL_FACTS_NOT_ACCEPTED', 'C0_RECEIPT_HAS_NO_REAL_RUN_AUTHORITY'],
    missingItems: [...missingItems].sort(),
    observations,
    engineInvocationCount: 0,
    economicRows: 0,
    promotedInputs,
    realEconomicRunAuthorized: false,
  };
}

/**
 * The pinned physical digests of the promoted read-only real inputs.
 *
 * The digests are the anti-relabel control: a synthetic fixture may not carry a shard whose
 * physical bytes are one of the promoted REAL inputs, so a caller cannot rename a real
 * observation as a synthetic fact and obtain a qualified historical economic call.
 */
export function phase41RealInputHashes(): readonly string[] {
  const manifest = readInputManifest();
  const hashes: string[] = [];
  for (const entry of manifest.entries) {
    if (!entry.path.startsWith('backend/data/research/equity-leader-grid-backtest/inputs/PHASE41-HISTORY-20261112/')) {
      continue;
    }
    hashes.push(entry.sha256);
  }
  return hashes.sort();
}

/**
 * The absolute path of the promoted read-only real inputs.
 *
 * The function exists so that the wiring check reads the PROMOTED bytes and never the
 * native host path of an accepted job.
 */
export function phase41RealInputDir(): string {
  return ELG_PHASE41_REAL_INPUT_DIR_ABS;
}
