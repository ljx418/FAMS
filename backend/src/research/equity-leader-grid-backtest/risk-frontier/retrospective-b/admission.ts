/**
 * Retrospective B — the input admission layer and the trusted per-arm execution gate.
 *
 * PRIVATE PORT of the accepted daily-control V2 `admission.ts`
 * (sha256 12da96304677f56f7fa8c2b7dfbd77afe6711898548dbf73e24cc923852c0d7f).
 * The origin SHA is preserved in this header and the per-file delta is listed in the
 * candidate report.
 *
 * The admission layer answers ONE question before any economic output may exist: are the
 * inputs complete enough to submit a transaction? It never calls a producer, it never
 * produces an order and it never fills a gap with an assumption (contract 1077 §1).
 *
 * Three admission paths exist and they never mix:
 *
 *   1. the SYNTHETIC path: an explicitly synthetic engineering fixture. It is never a
 *      real strategy position and never a real return;
 *   2. the RETROSPECTIVE path: a READ-ONLY projection of the sealed actual sources of
 *      the frozen window. It never produces an economic output, it never runs a producer
 *      and it keeps every remaining UNKNOWN (rights coverage, the historical
 *      availability of the action and ex-reference facts, the actual share tax and the
 *      dated execution rules) in an explicit UNKNOWN ledger;
 *   3. the trusted per-arm execution gate: a real or fixture execution of ONE arm is
 *      possible only with a per-arm receipt that the native controller signed with the
 *      fixed Ed25519 root key, and only when every bound claim matches the expected
 *      context that the CALLER cannot supply (contract 1077 §4 and M02).
 *
 * DELTA against daily-control V2 `admission.ts`:
 *   1. M01 — the dependency closure is projected over the frozen input manifest 1078 and
 *      its inherited chain (966 -> 917) with EXACTLY ONE exclusion: the historical
 *      navigation document 895 at its historical sha256. The exclusion is bound to the
 *      path AND the hash: the same path with any other hash is still verified, and every
 *      other file of the closure is still verified byte by byte (contract 1077 §1).
 *   2. The real projection is the RETROSPECTIVE_OBSERVED_ACTIONS mode. It is never
 *      relabelled SYNTHETIC and the source facts, the model overlays and the UNKNOWN
 *      ledger are three separate, individually hashed objects (contract 1077 §1).
 *   3. The strict-real gate stays BLOCKED. The retrospective admission reports the
 *      UNKNOWNs as a ledger and never as a fact approval.
 *   4. The two per-arm receipts (maxInvocations = 1 each, one nonce per arm, C4 bound
 *      to the R15 output manifest and the independent verification hash) replace the
 *      parent receipt of V2 (contract 1077 §4 and M02).
 */

import fs from 'node:fs';
import path from 'node:path';
import { createPublicKey, verify as verifySignature } from 'node:crypto';
import {
  ARC1_C4_CONFIG,
  ARC1_C4_CONFIG_SHA256,
  ARC1_R15_CONFIG,
  ARC1_R15_CONFIG_SHA256,
  ArmExecutionClaims,
  ArmExecutionReceipt,
  Arc1OriginalConfig,
  CONTROLLER_PUBLIC_KEY_PEM,
  CONTROLLER_PUBLIC_KEY_SHA256,
  ControllerClaimKind,
  ExpectedArmContext,
  FIXED_WINDOW_SESSIONS,
  ONE_RATIONAL,
  RETROSPECTIVE_B_ATTEMPT,
  RETROSPECTIVE_B_BOUND_HASHES,
  RETROSPECTIVE_B_CONTRACT_VERSION,
  RETROSPECTIVE_B_HISTORICAL_NAVIGATION_EXCLUSION,
  RETROSPECTIVE_B_MODE,
  RETROSPECTIVE_B_CATALOGUE_PACKAGE_FILES,
  RETROSPECTIVE_B_PACKAGE_FILES,
  RETROSPECTIVE_B_POLICY,
  RETROSPECTIVE_B_PROFILE_ID,
  RETROSPECTIVE_B_SOURCE_FILES,
  RETROSPECTIVE_B_STAGE_ID,
  SHARE_SOURCE_ANCHORS,
  SEALED_FACT_FILES,
  SEALED_FACT_ROOT,
  SEALED_FACT_ROOT_SHA256,
  ArmVerificationResult,
  FailureTerminal,
  PackageVerificationFinding,
  ScenarioPackageKind,
  ShareDataset,
  ShareDatasetKind,
  ShareLifecycleAction,
  ShareLifecycleFailure,
  ModelOverlay,
  UnknownLedgerEntry,
  ZERO_RATIONAL,
  canonicalJson,
  shareDatasetCanonicalObject,
  shareDatasetCanonicalText,
  shareDatasetIdentitySha256,
  approvedFactEvidence,
  canonicalSha256,
  isRealSourceKind,
  normalizeShareActions,
  rationalFromDecimal,
  resolveApplicableLimit,
  sha256Bytes,
  sha256Text,
  retrospectivePolicyCanonicalText,
  retrospectivePolicyIdentitySha256,
  shareAnchorOf,
  verifyOriginalConfig,
  v1KindOf,
} from './contracts.js';
import { actionKindOf, hasShareComponent } from './actions.js';
import { ShareArmRunResult, runShareArm } from './session.js';
import { compareArmScreens } from './decision.js';
import { auditShareCandidate } from './independent-audit.js';
import { validateDatasetFields as validateV1NumericFields } from '../daily-control-v1/admission.js';
import type { DailyDataset } from '../daily-control-v1/contracts.js';

/** The frozen input manifest of this stage (1078) and its inherited chain. */
export const RETROSPECTIVE_B_INPUT_MANIFEST_PATH =
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1078_RETROSPECTIVE_B_PINNED_INPUTS.json';

/** The original share-lifecycle input manifest (966), inherited by 1078. */
export const RETROSPECTIVE_B_ORIGINAL_INPUT_MANIFEST_PATH =
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/966_SHARE_LIFECYCLE_V2_INPUT_MANIFEST.json';

export type GapClass = 'external_blocker' | 'contract_gap' | 'implementation_defect' | 'new_scope' | 'model_assumption';

export interface AdmissionGap {
  readonly id: string;
  readonly axis: string;
  readonly gapClass: GapClass;
  readonly blocking: boolean;
  readonly detail: string;
  readonly locator: string;
  readonly observedCount: number | null;
  readonly requiredCount: number | null;
}

export interface Denominators {
  readonly totalLogicalObligations: number;
  readonly applicable: number;
  readonly exempt: number;
  readonly applicableRuleObligations: number;
  readonly applicableActionObligations: number;
  readonly exemptRuleObligations: number;
  readonly exemptActionObligations: number;
}

export interface AdmissionResult {
  readonly profileId: string;
  readonly kind: ShareDatasetKind;
  /** The scenario mode; it is part of every reported identity. */
  readonly mode: string;
  readonly fixtureId: string;
  readonly ready: boolean;
  readonly gaps: readonly AdmissionGap[];
  readonly denominators: Denominators;
  readonly configIdentity: readonly { readonly armId: string; readonly ok: boolean; readonly canonicalSha256: string; readonly expectedSha256: string; readonly rejection: string | null }[];
  /** Economic metrics are NEVER produced by the admission layer; they stay null. */
  readonly economicMetrics: null;
  readonly producerInvocations: number;
  readonly verifiedInputFiles: number;
  readonly unverifiableInputFiles: readonly string[];
  readonly notes: readonly string[];
  /**
   * The strict-real gate. It stays BLOCKED for every path of this stage: the historical
   * point-in-time, the alpha qualification and the production readiness are NOT
   * established by a retrospective scenario (contract 1077 §1 and §2.5).
   */
  readonly strictRealGate: {
    readonly allowed: false;
    readonly reasons: readonly string[];
  };
  readonly projection?: {
    readonly datasetSha256: string;
    readonly parentCount: number;
    readonly rawRows: number;
    readonly applicableSymbols: number;
    readonly evidenceLedger: readonly Record<string, unknown>[];
    /** The hash of the SOURCE facts of the scenario (the sealed provider rows). */
    readonly sourceFactsSha256: string;
    /** The hash of the MODEL OVERLAYS of the scenario (the 916 assumptions). */
    readonly modelOverlaysSha256: string;
    /** The hash of the UNKNOWN ledger of the scenario. */
    readonly unknownLedgerSha256: string;
    /** The hash of the frozen policy. */
    readonly policySha256: string;
    /** The canonical hash of the source set of the eleven allow-listed files. */
    readonly sourceSetSha256: string;
    /** The number of consumed files of the dependency closure that were verified. */
    readonly closureVerifiedFiles: number;
    /** The manifest entries that this stage pins but does not consume. */
    readonly closurePinnedNotConsumed: readonly string[];
    /** The native legacy dependencies that were not provided and are not verified. */
    readonly closureLegacyPending: readonly string[];
    /** The exact historical-navigation exclusions that were applied. */
    readonly closureExclusions: readonly string[];
  };
}

export class AdmissionRefused extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'AdmissionRefused';
  }
}

/** The hash of a file, read in one buffer. */
export function fileSha256(filePath: string): string {
  return sha256Bytes(fs.readFileSync(filePath));
}

/**
 * The identity of the eleven allow-listed source files, recomputed from the files that
 * are actually on disk in this runtime.
 */
export function actualSourceSetSha256(repoRoot = '/repo'): string {
  const hashes: Record<string, string> = {};
  for (const relative of RETROSPECTIVE_B_SOURCE_FILES) {
    const absolute = path.join(repoRoot, relative);
    hashes[relative] = fs.existsSync(absolute) ? sha256Text(fs.readFileSync(absolute, 'utf8')) : 'missing';
  }
  return canonicalSha256(Object.fromEntries(Object.entries(hashes).sort(([left], [right]) => left.localeCompare(right))));
}

export interface ClosureResult {
  readonly verified: number;
  readonly failures: readonly string[];
  /** The exact historical-navigation exclusions that were applied. */
  readonly exclusions: readonly { readonly path: string; readonly sha256: string; readonly reason: string }[];
  /**
   * The entries of the frozen manifest that this stage PINS but does not CONSUME.
   *
   * They are the provenance artifacts of other stages (the results-product user
   * interface). The retrospective engine never reads them, so they are neither mounted
   * nor verified; they are listed explicitly so that nothing is skipped silently.
   */
  readonly pinnedNotConsumed: readonly { readonly path: string; readonly sha256: string }[];
  /**
   * The native legacy dependencies that were NOT provided in this runtime.
   *
   * They are verified byte by byte when the native controller provides them under
   * `/work/frozen-dependencies/<sha256>`. When they are absent they are reported as
   * PENDING and NEVER counted as verified.
   */
  readonly legacyPending: readonly { readonly path: string; readonly sha256: string }[];
  readonly manifests: readonly { readonly path: string; readonly sha256: string }[];
}

/**
 * The shared EXECUTABLE dependencies that the retrospective scenario CONSUMES.
 *
 * They are bound by the inherited manifest 917 and they are executed by this stage, so
 * they are verified byte by byte exactly like every other consumed file. They are never
 * listed as unconsumed provenance (IR02).
 */
export const RETROSPECTIVE_B_CONSUMED_EXACT_PATHS: readonly string[] = Object.freeze([
  // The pure ARC-1 signal function that the decision layer imports and executes.
  'backend/src/services/investment-workflow/arc1C4SignalEngine.ts',
  // The bound research sandbox launcher that executes every command of this stage.
  'scripts/research-sandbox.sh',
]);

/**
 * The path prefixes of the files that this stage PINS but never CONSUMES.
 *
 * They are the user-interface provenance of the results-product stage: the retrospective
 * engine never reads them and the research sandbox does not mount them, so they are
 * listed explicitly and never silently skipped. Nothing else may be pinned: every other
 * entry of the frozen manifest is a consumed dependency and is verified byte by byte.
 */
export const RETROSPECTIVE_B_PINNED_PROVENANCE_PREFIXES: readonly string[] = Object.freeze([
  'frontend/',
]);

/**
 * The dependency closure of this stage, with the EXACT historical-navigation exclusion.
 *
 * M01 (contract 1077 §1 and §8): the closure is verified over the frozen input
 * manifest 1078, its original manifest 966 and the inherited manifest 917. Exactly ONE
 * dependency is excluded: the historical navigation document 895 at its historical
 * sha256. The exclusion is bound to the path AND the hash: when the same path appears
 * with any other sha256, it is verified like every other file and it refuses the
 * closure when it does not match. No other "similarly" exemption exists.
 */
export function verifyFrozenDependencyClosure(repoRoot = '/repo'): ClosureResult {
  const failures: string[] = [];
  const exclusions: { path: string; sha256: string; reason: string }[] = [];
  const pinnedNotConsumed: { path: string; sha256: string }[] = [];
  const legacyPending: { path: string; sha256: string }[] = [];
  const manifests: { path: string; sha256: string }[] = [];
  let verified = 0;
  const seen = new Set<string>();

  // The four native legacy dependencies of 1078 are CONSUMED by the closure: they are
  // the origin of the frozen ARC-1 configurations and they are provided by the native
  // controller under `/work/frozen-dependencies/<sha256>`.
  const legacyShas = new Set<string>();
  try {
    const frozen = JSON.parse(fs.readFileSync(path.join(repoRoot, RETROSPECTIVE_B_INPUT_MANIFEST_PATH), 'utf8')) as {
      frozenLegacyDependencies?: readonly { sha256: string }[];
    };
    for (const entry of frozen.frozenLegacyDependencies ?? []) legacyShas.add(entry.sha256);
  } catch { failures.push(`${RETROSPECTIVE_B_INPUT_MANIFEST_PATH}:unreadable`); }
  const isConsumed = (entryPath: string, sha256: string): boolean => {
    if (legacyShas.has(sha256)) return true;
    if (RETROSPECTIVE_B_CONSUMED_EXACT_PATHS.includes(entryPath)) return true;
    return !RETROSPECTIVE_B_PINNED_PROVENANCE_PREFIXES.some((prefix) => entryPath.startsWith(prefix));
  };

  const readManifest = (relative: string, digest: string): { files: { path: string; bytes: number; sha256: string }[]; inheritedDependencyManifest?: string } | null => {
    try {
      const bytes = fs.readFileSync(path.join(repoRoot, relative));
      if (sha256Bytes(bytes) !== digest) { failures.push(`${relative}:digest`); return null; }
      manifests.push({ path: relative, sha256: digest });
      return JSON.parse(bytes.toString('utf8'));
    } catch { failures.push(`${relative}:unreadable`); return null; }
  };

  const top = readManifest(RETROSPECTIVE_B_INPUT_MANIFEST_PATH, RETROSPECTIVE_B_BOUND_HASHES.inputs);
  if (!top || !Array.isArray(top.files)) return { verified, failures: [...failures, 'input_manifest_invalid'], exclusions, pinnedNotConsumed, legacyPending, manifests };
  // The frozen CONTRACT is bound by the manifest itself; a changed contract is a
  // blocking failure like any other consumed binding.
  const contractBinding = (top as unknown as { contract?: { path: string; bytes: number; sha256: string } }).contract;
  if (contractBinding && typeof contractBinding.path === 'string') {
    try {
      const bytes = fs.readFileSync(path.join(repoRoot, contractBinding.path));
      if (bytes.length !== contractBinding.bytes || sha256Bytes(bytes) !== contractBinding.sha256) {
        failures.push(`${contractBinding.path}:contract_digest_or_size`);
      } else verified += 1;
    } catch { failures.push(`${contractBinding.path}:contract_unreadable`); }
  }
  const entries = [...top.files];
  const original = top.files.find((entry) => entry.path === RETROSPECTIVE_B_ORIGINAL_INPUT_MANIFEST_PATH);
  if (!original) {
    failures.push('original_manifest_missing');
  } else {
    const inherited = readManifest(original.path, original.sha256);
    if (!inherited || !Array.isArray(inherited.files)) failures.push('original_manifest_invalid');
    else {
      entries.push(...inherited.files);
      const inheritedEntry = inherited.inheritedDependencyManifest
        ? inherited.files.find((entry) => entry.path === inherited.inheritedDependencyManifest)
        : undefined;
      if (!inheritedEntry) failures.push('inherited_manifest_missing');
      else {
        const deepest = readManifest(inheritedEntry.path, inheritedEntry.sha256);
        if (!deepest || !Array.isArray(deepest.files)) failures.push('inherited_manifest_invalid');
        else entries.push(...deepest.files);
      }
    }
  }

  for (const entry of entries) {
    if (seen.has(entry.path)) continue;
    seen.add(entry.path);
    if (path.isAbsolute(entry.path) || entry.path.split('/').includes('..')) {
      failures.push(`${entry.path}:unsafe_path`);
      continue;
    }
    // The ONE explicit exclusion: this path together with this historical sha256.
    if (entry.path === RETROSPECTIVE_B_HISTORICAL_NAVIGATION_EXCLUSION.path
      && entry.sha256 === RETROSPECTIVE_B_HISTORICAL_NAVIGATION_EXCLUSION.sha256) {
      exclusions.push({ path: entry.path, sha256: entry.sha256, reason: RETROSPECTIVE_B_HISTORICAL_NAVIGATION_EXCLUSION.reason });
      continue;
    }
    if (!isConsumed(entry.path, entry.sha256)) {
      pinnedNotConsumed.push({ path: entry.path, sha256: entry.sha256 });
      continue;
    }
    if (legacyShas.has(entry.sha256)) {
      // A NATIVE LEGACY DEPENDENCY: the native controller provides the exact frozen
      // bytes under /work/frozen-dependencies/<sha256>. When it is absent the entry is
      // PENDING and it is never counted as verified.
      const frozenCopy = path.join('/work/frozen-dependencies', entry.sha256);
      const direct = path.join(repoRoot, entry.path);
      const target = fs.existsSync(direct) ? direct : frozenCopy;
      if (!fs.existsSync(target)) {
        legacyPending.push({ path: entry.path, sha256: entry.sha256 });
        failures.push(`${entry.path}:required_legacy_dependency_not_provided`);
        continue;
      }
      try {
        const bytes = fs.readFileSync(target);
        if (bytes.length !== entry.bytes || sha256Bytes(bytes) !== entry.sha256) failures.push(`${entry.path}:digest_or_size`);
        else verified += 1;
      } catch {
        legacyPending.push({ path: entry.path, sha256: entry.sha256 });
        failures.push(`${entry.path}:required_legacy_dependency_unreadable`);
      }
      continue;
    }
    try {
      const direct = path.join(repoRoot, entry.path);
      // The sandbox intentionally does not mount the legacy staging. A controller may
      // provide the exact already-frozen source bytes by their signed content hash;
      // no path substitution, candidate assertion or new source hash is accepted.
      const frozenCopy = path.join('/work/frozen-dependencies', entry.sha256);
      const bytes = fs.readFileSync(fs.existsSync(direct) ? direct : frozenCopy);
      if (bytes.length !== entry.bytes || sha256Bytes(bytes) !== entry.sha256) failures.push(`${entry.path}:digest_or_size`);
      else verified += 1;
    } catch {
      // A CONSUMED dependency that cannot be read is a BLOCKING failure. The closure
      // never fails open: an unavailable dependency is never reported as verified.
      failures.push(`${entry.path}:consumed_dependency_unreadable`);
    }
  }
  return { verified, failures, exclusions, pinnedNotConsumed, legacyPending, manifests };
}

// ---------------------------------------------------------------------------
// The shared field and dependency validation
// ---------------------------------------------------------------------------

/** The number of sessions the signal needs before a decision session (121 closes). */
export const SIGNAL_WARMUP_SESSIONS = 121;
/** The number of sessions of the volume window the signal needs. */
export const VOLUME_WARMUP_SESSIONS = 60;

export interface ListingEvidence {
  readonly listingDate: string;
  readonly sourceSha256: string;
}

export interface ShareFieldValidationOptions {
  readonly listingEvidence?: ReadonlyMap<string, ListingEvidence>;
  readonly requireExecutionBars: boolean;
  /** When true, the share-tax obligation of every action must be proven. */
  readonly requireShareTaxProof: boolean;
}

function isIsoDate(value: string): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function gap(
  id: string,
  axis: string,
  gapClass: GapClass,
  blocking: boolean,
  detail: string,
  locator: string,
  observedCount: number | null = null,
  requiredCount: number | null = null,
): AdmissionGap {
  return { id, axis, gapClass, blocking, detail, locator, observedCount, requiredCount };
}

/**
 * The shared field validation of one dataset of this stage.
 *
 * DELTA (contract 1077 §2): in the retrospective mode a fact whose HISTORICAL
 * AVAILABILITY or COMPLETE COVERAGE is UNKNOWN is recorded in the UNKNOWN ledger
 * instead of blocking the scenario; the strict-real gate stays blocked regardless. A
 * KNOWN contradiction (a non-zero rights component, an unsupported component, a
 * conflict, a missing price) still blocks immediately.
 */
export function validateShareDatasetFields(
  dataset: ShareDataset,
  options: ShareFieldValidationOptions,
): AdmissionGap[] {
  const retrospective = dataset.kind === 'RETROSPECTIVE_OBSERVED_ACTIONS';
  const numericView: DailyDataset = { ...dataset, kind: v1KindOf(dataset.kind), corporateActions: [] };
  const gaps: AdmissionGap[] = validateV1NumericFields(numericView, {
    listingEvidence: options.listingEvidence ?? dataset.listingEvidence ?? new Map(), requireExecutionBars: options.requireExecutionBars,
  }).filter((entry) => entry.id !== 'F.RULE' && entry.id !== 'F.ACTION_SET_EMPTY');
  let ruleFailures = 0;
  let statusTimeFailures = 0;
  const approvedStatusFacts = isRealSourceKind(dataset.kind) ? approvedFactEvidence(dataset) : null;
  for (const index of dataset.decisionIndices) for (const symbol of dataset.symbols) {
    if (!Number.isSafeInteger(index) || !dataset.calendar[index + 1]) continue;
    const listing = (options.listingEvidence ?? dataset.listingEvidence)?.get(symbol);
    if (listing && listing.listingDate > dataset.calendar[index + 1]) continue;
    if (isRealSourceKind(dataset.kind) && !approvedStatusFacts?.documents.some((document) =>
      document.purpose === 'STATUS_AVAILABILITY' && document.symbols.includes(symbol)
      && document.fromDate <= dataset.calendar[index + 1] && document.throughDate >= dataset.calendar[index + 1]
      && document.availableAt !== null && document.availableAt <= dataset.calendar[index])) statusTimeFailures += 1;
    const resolution = resolveApplicableLimit(symbol, dataset.calendar[index + 1], dataset.stStatus.get(symbol)?.[index + 1] ?? 'UNKNOWN', dataset.priceLimitRules, dataset.sessionOverrides);
    const rule = resolution.ok ? dataset.priceLimitRules.find((row) => row.ruleId === resolution.ruleId) : null;
    const override = dataset.sessionOverrides.get(symbol)?.get(dataset.calendar[index + 1]);
    if (!resolution.ok || (rule && rule.availableAt > dataset.calendar[index])
      || (override && (!override.availableAt || override.availableAt > dataset.calendar[index]))) ruleFailures += 1;
  }
  if (ruleFailures > 0) gaps.push(gap('F.RULE', 'dated_execution_rules', 'external_blocker', true,
    `${ruleFailures} applicable symbol/E pairs lack a unique D-known rule/status`, 'dataset.priceLimitRules,stStatus', ruleFailures, 0));
  if (statusTimeFailures > 0) gaps.push(gap('F.STATUS_AVAILABILITY', 'dated_status_historical_availability', 'external_blocker', !retrospective,
    `${statusTimeFailures} recovered status values lack separate proof that they were available by D; in the retrospective mode the status is used only at the actual E execution stage and its point-in-time availability stays UNKNOWN`,
    'dataset.stStatus', statusTimeFailures, 0));
  const calendar = dataset.calendar;
  if (calendar.length === 0) {
    gaps.push(gap('F.CALENDAR', 'calendar', 'implementation_defect', true, 'the calendar is empty', 'dataset.calendar'));
    return gaps;
  }
  for (let index = 0; index < calendar.length; index += 1) {
    if (!isIsoDate(calendar[index])) {
      gaps.push(gap('F.CALENDAR', 'calendar', 'implementation_defect', true, `the calendar entry ${index} is not an ISO date`, `dataset.calendar[${index}]`));
    }
    if (index > 0 && calendar[index] <= calendar[index - 1]) {
      gaps.push(gap('F.CALENDAR', 'calendar', 'implementation_defect', true, 'the calendar is not strictly increasing', `dataset.calendar[${index}]`));
    }
  }
  if (dataset.symbols.length === 0) {
    gaps.push(gap('F.SYMBOLS', 'universe', 'implementation_defect', true, 'the dataset has no symbol', 'dataset.symbols'));
  }
  for (const symbol of dataset.symbols) {
    if (!dataset.groupOf.get(symbol)) {
      gaps.push(gap('F.GROUP', 'universe', 'implementation_defect', true, `the symbol ${symbol} has no group`, `dataset.groupOf[${symbol}]`));
    }
    for (const [name, series] of [
      ['qfqClose', dataset.qfqClose.get(symbol)],
      ['volume', dataset.volume.get(symbol)],
      ['rawCloseFen', dataset.rawCloseFen.get(symbol)],
      ['rawOpenFen', dataset.rawOpenFen.get(symbol)],
      ['rawVolume', dataset.rawVolume.get(symbol)],
    ] as const) {
      if (!series) {
        gaps.push(gap('F.SERIES', 'market_data', 'implementation_defect', true, `the ${name} series of ${symbol} is missing`, `dataset.${name}[${symbol}]`));
        continue;
      }
      if (series.length !== calendar.length) {
        gaps.push(gap('F.SERIES', 'market_data', 'implementation_defect', true, `the ${name} series of ${symbol} is not aligned to the calendar`, `dataset.${name}[${symbol}]`));
      }
    }
  }
  if (dataset.benchmarkClose.length !== calendar.length) {
    gaps.push(gap('F.BENCHMARK', 'market_data', 'implementation_defect', true, 'the benchmark series is not aligned to the calendar', 'dataset.benchmarkClose'));
  }
  for (const groupId of dataset.groupIds) {
    const series = dataset.groupSeries.get(groupId);
    if (!series || series.length !== calendar.length) {
      gaps.push(gap('F.GROUP_SERIES', 'market_data', 'implementation_defect', true, `the group series of ${groupId} is not aligned to the calendar`, `dataset.groupSeries[${groupId}]`));
    }
  }
  if (dataset.decisionIndices.length === 0) {
    gaps.push(gap('F.DECISION', 'window_identity', 'implementation_defect', true, 'the dataset has no decision session', 'dataset.decisionIndices'));
  }
  for (const index of dataset.decisionIndices) {
    if (index < 0 || index >= calendar.length) {
      gaps.push(gap('F.DECISION', 'window_identity', 'implementation_defect', true, 'a decision index is outside the calendar', 'dataset.decisionIndices'));
      continue;
    }
    if (index + 1 >= calendar.length) {
      gaps.push(gap('F.NEXT_E', 'window_identity', 'implementation_defect', true, 'a decision session has no next execution session', `dataset.decisionIndices[${index}]`));
    }
  }
  if (options.requireExecutionBars) {
    let geometryFailures = 0;
    for (const index of [...new Set([...dataset.decisionIndices, ...dataset.executionIndices])]) {
      for (const symbol of dataset.symbols) {
        const listing = (options.listingEvidence ?? dataset.listingEvidence)?.get(symbol);
        if (listing && listing.listingDate > calendar[index]) continue;
        const open = dataset.rawOpenFen.get(symbol)?.[index], close = dataset.rawCloseFen.get(symbol)?.[index];
        const high = dataset.rawHighFen?.get(symbol)?.[index], low = dataset.rawLowFen?.get(symbol)?.[index];
        const preclose = dataset.rawPrecloseFen?.get(symbol)?.[index];
        if ([open, close, high, low, preclose].some((value) => value == null || !Number.isSafeInteger(value) || value <= 0)
          || low! > Math.min(open!, close!) || high! < Math.max(open!, close!) || low! > high!) geometryFailures += 1;
      }
    }
    if (geometryFailures) gaps.push(gap('F.OHLC_GEOMETRY', 'raw_ohlc_geometry', isRealSourceKind(dataset.kind) ? 'external_blocker' : 'implementation_defect', true,
      `${geometryFailures} applicable D/E rows lack complete tick-aligned raw OHLC/preclose geometry`, 'dataset.rawHighFen,rawLowFen,rawPrecloseFen', geometryFailures, 0));
    for (const index of dataset.executionIndices) {
      for (const symbol of dataset.symbols) {
        const listing = (options.listingEvidence ?? dataset.listingEvidence)?.get(symbol);
        if (listing && listing.listingDate > calendar[index]) continue;
        const open = dataset.rawOpenFen.get(symbol)?.[index];
        const volume = dataset.rawVolume.get(symbol)?.[index];
        if (open === undefined || open === null || !Number.isFinite(open) || open <= 0) {
          gaps.push(gap('F.EXECUTION_BAR', 'execution_ohlcv', 'implementation_defect', true,
            `the raw open of ${symbol} is missing on the execution session`, `dataset.rawOpenFen[${symbol}]`));
        }
        if (volume === undefined || volume === null || !Number.isFinite(volume) || volume < 0) {
          gaps.push(gap('F.EXECUTION_BAR', 'execution_ohlcv', 'implementation_defect', true,
            `the raw volume of ${symbol} is missing on the execution session`, `dataset.rawVolume[${symbol}]`));
        }
      }
    }
  }
  gaps.push(...validateShareActions(dataset, options.requireShareTaxProof));
  return gaps;
}

/**
 * The obligations of the corporate-action set.
 *
 * DELTA (contract 1077 §2.1 and §2.3): in the retrospective mode the coverage, the
 * rights, the historical availability and the actual share tax are UNKNOWN and are
 * recorded instead of blocking. A KNOWN non-zero rights component, an unsupported
 * component, a contradiction or a conflict still blocks immediately.
 */
export function validateShareActions(dataset: ShareDataset, requireShareTaxProof: boolean): AdmissionGap[] {
  const gaps: AdmissionGap[] = [];
  const approved = approvedFactEvidence(dataset);
  const retrospective = dataset.kind === 'RETROSPECTIVE_OBSERVED_ACTIONS';
  const unavailable: GapClass = isRealSourceKind(dataset.kind) ? 'external_blocker' : 'implementation_defect';
  const doc = (sha: string | null | undefined, purpose: string, symbol: string, from: string, through: string) => approved?.documents.find((row) =>
    row.sha256 === sha && row.purpose === purpose && row.symbols.includes(symbol) && row.fromDate <= from && row.throughDate >= through);
  const syntheticCoverage = !isRealSourceKind(dataset.kind) && dataset.generator?.fixtureId === dataset.fixtureId
    && dataset.generator?.kind === dataset.kind && dataset.generator?.rightsCoverage === 'SYNTHETIC_PROVEN_NO_RIGHTS_COMPONENT'
    && dataset.generator?.coverageSourceSha256 === 'c0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ff'
    && [...SHARE_SOURCE_ANCHORS.map((anchor) => `share-v2-${anchor.symbol}-2009`), 'share-v2-synthetic-pending'].includes(dataset.fixtureId);
  const first = dataset.calendar[dataset.decisionIndices[0]], last = dataset.calendar[dataset.executionIndices.at(-1)!];
  if (isRealSourceKind(dataset.kind) && !approved && !retrospective) gaps.push(gap('A.FACT_APPROVAL', 'source_authority', 'external_blocker', true,
    'no fixed-root approval binds the complete qualified dataset and its actual evidence bytes', dataset.fixtureId));
  if (approved && (isRealSourceKind(dataset.kind) || approved.intervals.length > 0
    || dataset.shareActions.some((action) => action.coverageStatement === 'APPROVED_COMPLETE_ACTION_COVERAGE'))) {
    const symbols = dataset.symbols.filter((symbol) => (dataset.listingEvidence?.get(symbol)?.listingDate ?? '') <= last);
    const actualSymbols = approved.intervals.map((proof) => proof.symbol).sort();
    if (canonicalJson([...symbols].sort()) !== canonicalJson(actualSymbols)) gaps.push(gap('A.COVERAGE_SET', 'coverage_proof', 'implementation_defect', true,
      'interval proofs must cover the exact applicable parent set once, including symbols with no event', dataset.fixtureId));
    for (const symbol of symbols) {
      const proof = approved.intervals.find((row) => row.symbol === symbol);
      const keys = dataset.shareActions.filter((row) => row.symbol === symbol).map((row) => canonicalJson([row.logicalId, row.rowIndex])).sort();
      if (!proof || proof.fromDate > first || proof.throughDate < last
        || canonicalJson([...proof.completeKinds].sort()) !== canonicalJson(['BONUS', 'CASH', 'OTHER', 'RESERVE', 'RIGHTS'])
        || canonicalJson([...proof.actionKeys].sort()) !== canonicalJson(keys) || proof.sourceSha256s.length === 0
        || proof.sourceSha256s.some((sha) => !doc(sha, 'ACTION_COVERAGE', symbol, first, last))) {
        gaps.push(gap('A.COVERAGE_SCOPE', 'coverage_proof', unavailable, true, 'missing full interval/action-kind/event-key/source proof', symbol));
      }
    }
  }
  try { normalizeShareActions(dataset.shareActions); } catch (error) {
    return [gap('A.CONFLICT', 'corporate_action_identity', 'implementation_defect', true,
      error instanceof Error ? error.message : String(error), dataset.fixtureId)];
  }
  let sourceRows: { logicalId: string; rowIndex: number; symbol: string; sourceSha256: string; providerFields: Record<string, string> }[] | null = null;
  const hasFrozenSource = (action: ShareLifecycleAction): boolean => {
    if (sourceRows === null) {
      const bytes = fs.readFileSync(path.join('/repo', SEALED_FACT_ROOT, 'results/all-provider-action-fields.jsonl'));
      if (sha256Bytes(bytes) !== '98618d2f6ac8112ab8adac31f354a49d9a5f23c39e891c3b54d79378a0bab7c2') return false;
      sourceRows = bytes.toString('utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
    }
    const source = sourceRows.find((row) => row.logicalId === action.logicalId && row.rowIndex === action.rowIndex);
    if (!source || source.sourceSha256 !== action.sourceSha256 || source.symbol !== action.symbol) return false;
    const fields = source.providerFields;
    return fields.dividPlanAnnounceDate === action.announcementDate && fields.dividRegistDate === action.recordDate
      && fields.dividOperateDate === action.exDate && fields.dividPayDate === action.payDate
      && fields.dividStocksPs === action.bonusRatio && fields.dividReserveToStockPs === action.reserveRatio
      && fields.dividCashPsBeforeTax === action.cashGrossPerShareCny && fields.dividCashPsAfterTax === action.cashAfterTaxSourceOnly
      && (Number(action.bonusRatio) + Number(action.reserveRatio) === 0 || fields.dividStockMarketDate === action.shareListingDate)
      && action.sourceBonusField === 'dividStocksPs' && action.sourceReserveField === 'dividReserveToStockPs' && action.sourceCashField === 'dividCashPsBeforeTax';
  };
  const byIdentity = new Map<string, ShareLifecycleAction>();
  const byActionId = new Map<string, ShareLifecycleAction>();
  for (const action of dataset.shareActions) {
    const identity = `${action.logicalId}:${action.rowIndex}`;
    const existing = byIdentity.get(identity);
    if (existing) {
      if (canonicalJson(stripVolatile(existing)) !== canonicalJson(stripVolatile(action))) {
        gaps.push(gap('A.CONFLICT', 'corporate_action_identity', 'implementation_defect', true,
          `the provider row ${identity} carries two different economic actions`, identity));
      }
      continue;
    }
    byIdentity.set(identity, action);
    const sameActionId = byActionId.get(action.actionId);
    if (sameActionId && canonicalJson(stripVolatile(sameActionId)) !== canonicalJson(stripVolatile(action))) {
      gaps.push(gap('A.CONFLICT', 'corporate_action_identity', 'implementation_defect', true,
        `the action id ${action.actionId} carries two different economic actions`, action.actionId));
    }
    byActionId.set(action.actionId, action);
    // The retrospective mode accepts the EXPLICIT UNKNOWN (a null availableAt) and
    // records it. A CLAIMED availability that no approved source proves is a fabricated
    // point-in-time fact and blocks in EVERY mode, including a synthetic fixture.
    const availabilityClaimed = action.availableAt !== null && action.availableAt !== undefined;
    if (availabilityClaimed) {
      const provenAvailability = isIsoDate(action.availableAt) && action.availableAt <= action.recordDate
        && doc(action.availabilitySourceSha256, 'ACTION_AVAILABILITY', action.symbol, action.recordDate, action.recordDate)?.availableAt === action.availableAt;
      if (!provenAvailability) {
        gaps.push(gap('A.ACTION_AVAILABILITY', 'historical_availability', 'external_blocker', true,
          'action availability must be independently proved by record-close; an announcement date or observation time alone is insufficient', action.actionId));
      }
    } else if (isRealSourceKind(dataset.kind) && !retrospective) {
      gaps.push(gap('A.ACTION_AVAILABILITY', 'historical_availability', 'external_blocker', true,
        'action availability must be independently proved by record-close', action.actionId));
    }
    if (action.classification === 'UNKNOWN' || (action.classification === 'SOURCE_FACT' && !hasFrozenSource(action))) {
      gaps.push(gap('A.SOURCE_TRUST', 'corporate_action_source', unavailable, true, 'action source classification is unknown or not in a trusted source scope', action.actionId));
    }
    for (const value of [action.announcementDate, action.recordDate, action.exDate, action.payDate, ...(action.shareListingDate ? [action.shareListingDate] : [])]) {
      if (!isIsoDate(value)) gaps.push(gap('A.DATES', 'corporate_action_dates', unavailable, true, 'invalid action calendar date', action.actionId));
    }
    if (action.announcementDate > action.recordDate || !dataset.symbols.includes(action.symbol)) gaps.push(gap('A.DATES', 'corporate_action_dates', unavailable, true,
      'announcement is after record or symbol is outside the parent', action.actionId));

    if (!/^[a-f0-9]{64}$/.test(action.sourceSha256)) {
      gaps.push(gap('A.SOURCE', 'corporate_action_source', 'implementation_defect', true,
        `the action ${action.actionId} has no valid source hash`, action.actionId));
    }
    if (action.recordDate >= action.exDate) {
      gaps.push(gap('A.DATES', 'corporate_action_dates', 'implementation_defect', true,
        `the action ${action.actionId} has no record date before its ex date`, action.actionId));
    }
    if (action.shareListingDate !== null && action.shareListingDate < action.exDate) {
      gaps.push(gap('A.LISTING_DATE', 'corporate_action_dates', 'implementation_defect', true,
        `the action ${action.actionId} lists its new shares before its ex date`, action.actionId));
    }
    if (action.payDate < action.exDate) {
      gaps.push(gap('A.PAY_DATE', 'corporate_action_dates', 'implementation_defect', true,
        `the action ${action.actionId} pays before its ex date`, action.actionId));
    }
    const recordIndex = calendarIndex(dataset, action.recordDate);
    const exIndex = calendarIndex(dataset, action.exDate);
    const preInceptionZero = action.recordDate < dataset.calendar[dataset.decisionIndices[0]]
      && action.exDate >= dataset.calendar[dataset.decisionIndices[0]];
    if ((!preInceptionZero && recordIndex < 0) || exIndex < 0) {
      gaps.push(gap('A.CANONICAL', 'corporate_action_dates', 'implementation_defect', true,
        `the action ${action.actionId} is not on the canonical calendar`, action.actionId));
    } else if (!preInceptionZero && (Number(action.bonusRatio) !== 0 || Number(action.reserveRatio) !== 0)
      && exIndex !== recordIndex + 1) {
      gaps.push(gap('A.ADJACENCY', 'corporate_action_dates', 'implementation_defect', true,
        `the record session of ${action.actionId} is not the session immediately before its ex session`, action.actionId));
    }
    let ratiosValid = true;
    for (const [name, ratio] of [['bonus', action.bonusRatio], ['reserve', action.reserveRatio]] as const) {
      try {
        const value = rationalFromDecimal(ratio);
        if (value.numerator < 0n) {
          ratiosValid = false;
          gaps.push(gap('A.RATIO', 'corporate_action_fields', 'implementation_defect', true,
            `the ${name} ratio of ${action.actionId} is negative`, action.actionId));
        }
      } catch {
        ratiosValid = false;
        gaps.push(gap('A.RATIO', 'corporate_action_fields', 'implementation_defect', true,
          `the ${name} ratio of ${action.actionId} is not an exact decimal`, action.actionId));
      }
    }
    if (!ratiosValid) continue;
    try { if (action.kind !== actionKindOf(action)) gaps.push(gap('A.KIND', 'corporate_action_fields', 'implementation_defect', true,
      'declared action kind disagrees with its exact bonus/reserve components', action.actionId)); }
    catch { /* exact ratio failures above already block the input */ }
    try {
      const cash = rationalFromDecimal(action.cashGrossPerShareCny);
      if (cash.numerator < 0n) {
        gaps.push(gap('A.CASH', 'corporate_action_fields', 'implementation_defect', true,
          `the cash dividend of ${action.actionId} is negative`, action.actionId));
      }
    } catch {
      gaps.push(gap('A.CASH', 'corporate_action_fields', 'implementation_defect', true,
        `the cash dividend of ${action.actionId} is not an exact decimal`, action.actionId));
    }
    // The coverage evidence must be a bound source and an interval, never a free string.
    const sourceCoverage = action.coverageStatement === 'APPROVED_COMPLETE_ACTION_COVERAGE'
      && doc(action.coverageSourceSha256, 'ACTION_COVERAGE', action.symbol, first, last) !== undefined;
    // The retrospective mode accepts EXACTLY ONE coverage statement: the explicit
    // UNKNOWN one with NO bound source. A claimed coverage that no approved source
    // proves is a fabricated approval and blocks in every mode.
    const retrospectiveUnknownCoverage = retrospective
      && action.coverageStatement === 'UNKNOWN_COMPLETE_ACTION_KIND_COVERAGE'
      && action.coverageSourceSha256 === null;
    const syntheticFixtureCoverage = !isRealSourceKind(dataset.kind) && syntheticCoverage
      && action.coverageSourceSha256 === dataset.generator?.coverageSourceSha256
      && action.coverageStatement === 'SYNTHETIC_FIXTURE_COVERAGE: the anchored provider row of 966 with an explicit synthetic interval';
    if (!sourceCoverage && !retrospectiveUnknownCoverage && !syntheticFixtureCoverage) {
      gaps.push(gap('A.COVERAGE', 'coverage_proof', unavailable, true,
        `the action ${action.actionId} has no bound coverage statement, source and interval`, action.actionId));
    }
    if (!action.coverageStartDate || !isIsoDate(action.coverageStartDate) || action.coverageStartDate > first
      || !action.coverageEndDate || !isIsoDate(action.coverageEndDate) || action.coverageEndDate < last) {
      gaps.push(gap('A.COVERAGE_INTERVAL', 'coverage_proof', unavailable, true,
        `the action ${action.actionId} has no coverage interval over the frozen window`, action.actionId));
    }
    // The rights component is always explicit; a provider that does not return it stays
    // UNKNOWN and is never upgraded into "no rights".
    let zeroRights = false;
    try { zeroRights = action.rightsRatio !== null && rationalFromDecimal(action.rightsRatio).numerator === 0n; } catch { /* rejected below */ }
    const unknownRights = action.rightsCoverage.startsWith('UNKNOWN');
    const approvedRights = sourceCoverage && action.rightsCoverage === 'APPROVED_NO_RIGHTS_COMPONENT'
      && zeroRights && action.rightsPaymentDate === null;
    const recordedUnknownRights = retrospective && unknownRights && action.rightsRatio === null && action.rightsPaymentDate === null;
    const syntheticRights = !isRealSourceKind(dataset.kind) && syntheticCoverage
      && action.rightsCoverage === 'SYNTHETIC_PROVEN_NO_RIGHTS_COMPONENT' && zeroRights && action.rightsPaymentDate === null;
    if (!approvedRights && !recordedUnknownRights && !syntheticRights) {
      gaps.push(gap('A.RIGHTS', 'rights_coverage', unavailable, true,
        `the action ${action.actionId} has no explicit rights coverage statement`, action.actionId));
    }
    if (action.rightsRatio !== null) {
      try { if (rationalFromDecimal(action.rightsRatio).numerator !== 0n) gaps.push(gap('A.UNSUPPORTED_RIGHTS', 'rights_component', unavailable, true,
        'nonzero rights subscriptions are unsupported; never replace them with no event', action.actionId)); }
      catch { gaps.push(gap('A.RIGHTS', 'rights_component', unavailable, true, 'invalid exact rights ratio', action.actionId)); }
    }
    if (dataset.executionIndices.includes(exIndex)) {
      const referencePriceOk = action.exReferencePriceFen !== null
        && Number.isSafeInteger(action.exReferencePriceFen) && action.exReferencePriceFen > 0
        && typeof action.exReferenceSourceSha256 === 'string' && /^[a-f0-9]{64}$/.test(action.exReferenceSourceSha256);
      const availabilityProof = (): boolean => {
        const proof = doc(action.exReferenceAvailabilitySourceSha256, 'EX_REFERENCE_AVAILABILITY', action.symbol, action.exDate, action.exDate);
        return proof !== undefined && proof.availableAt === action.exReferenceAvailableAt;
      };
      // The retrospective mode accepts the EXPLICIT UNKNOWN availability (a null
      // availableAt): the ex reference is then used only at the actual E execution
      // stage. A CLAIMED availability that no approved source proves is fabricated and
      // blocks in every mode.
      const referenceAvailabilityOk = !isRealSourceKind(dataset.kind)
        ? (action.exReferenceAvailableAt !== null && action.exReferenceAvailableAt <= dataset.calendar[Math.max(0, exIndex - 1)])
        : (retrospective
          ? (action.exReferenceAvailableAt === null
            || (action.exReferenceAvailableAt <= dataset.calendar[Math.max(0, exIndex - 1)] && availabilityProof()))
          : (action.exReferenceAvailableAt !== null && action.exReferenceAvailableAt <= dataset.calendar[Math.max(0, exIndex - 1)] && availabilityProof()));
      if (!referencePriceOk || !referenceAvailabilityOk) {
        gaps.push(gap('A.EX_REFERENCE', 'corporate_action_ex_reference', 'external_blocker', true,
          `the ex reference of ${action.actionId} is not proven`, action.actionId));
      }
      if (action.exReferencePriceFen !== null && action.exReferencePriceFen !== dataset.rawPrecloseFen?.get(action.symbol)?.[exIndex]) {
        gaps.push(gap('A.EX_REFERENCE_VALUE', 'corporate_action_ex_reference', unavailable, true,
          'the action reference disagrees with its ex-date raw preclose evidence', action.actionId));
      }
    }
    if (requireShareTaxProof && hasShareComponent(action)) {
      const tax = action.shareTax;
      // A CLAIMED tax (SOURCE_FACT or MODEL_ASSUMPTION) always needs its own proof: a
      // fabricated source, an unregistered policy or a fabricated point in time blocks
      // in EVERY mode. Only the EXPLICIT UNKNOWN of the observed share tax is accepted,
      // and only in the retrospective mode, where the scenario is pre-share-tax.
      if (tax.classification === 'SOURCE_FACT' && (!doc(tax.source, 'SHARE_TAX', action.symbol, action.exDate, action.exDate)
        || doc(tax.source, 'SHARE_TAX', action.symbol, action.exDate, action.exDate)?.availableAt !== tax.availableAt)) {
        gaps.push(gap('A.SHARE_TAX_SOURCE', 'share_tax', unavailable, true, 'a claimed share tax requires a scoped approved source', action.actionId));
      }
      if (tax.classification === 'MODEL_ASSUMPTION' && (isRealSourceKind(dataset.kind) || tax.policy !== 'SYNTHETIC_SHARE_TAX_POLICY_V1')) {
        gaps.push(gap('A.SHARE_TAX_SOURCE', 'share_tax', unavailable, true, 'a modelled share tax requires the preregistered synthetic policy', action.actionId));
      }
      if (tax.classification === 'UNKNOWN' && !retrospective) {
        gaps.push(gap('A.SHARE_TAX', 'share_tax', 'external_blocker', true,
          `the share tax of ${action.actionId} is UNKNOWN; UNKNOWN is never treated as zero`, action.actionId));
      }
      if (tax.classification !== 'UNKNOWN') {
        if ((tax.perShareFen === null) === (tax.totalFen === null)) {
          gaps.push(gap('A.SHARE_TAX', 'share_tax', unavailable, true, `the share tax of ${action.actionId} has no amount`, action.actionId));
        }
        if (tax.classification === 'MODEL_ASSUMPTION' && !tax.policy) {
          gaps.push(gap('A.SHARE_TAX', 'share_tax', 'implementation_defect', true, `the modelled share tax of ${action.actionId} has no registered policy`, action.actionId));
        }
        if (tax.recognitionDate !== action.exDate || !tax.availableAt || !isIsoDate(tax.availableAt) || tax.availableAt > action.exDate) {
          gaps.push(gap('A.SHARE_TAX', 'share_tax', unavailable, true, `the share tax of ${action.actionId} is recognised before its ex date`, action.actionId));
        }
        if (tax.debitDate === null || !isIsoDate(tax.debitDate) || tax.recognitionDate === null || tax.debitDate < tax.recognitionDate) {
          gaps.push(gap('A.SHARE_TAX', 'share_tax', unavailable, true, `the share tax of ${action.actionId} is debited before its recognition`, action.actionId));
        }
        for (const amount of [tax.totalFen, tax.perShareFen]) if (amount !== null) {
          try { if (rationalFromDecimal(amount).numerator < 0n || (tax.totalFen !== null && rationalFromDecimal(amount).denominator !== 1n)) {
            gaps.push(gap('A.SHARE_TAX', 'share_tax', unavailable, true, 'negative tax or unproven sub-fen total settlement', action.actionId));
          } } catch { gaps.push(gap('A.SHARE_TAX', 'share_tax', unavailable, true, 'invalid exact tax amount', action.actionId)); }
        }
      }
    }
    if (action.fractionalPolicy === 'EXPLICIT_RESIDUAL_DECLARED' && !action.fractionalPolicySource) {
      gaps.push(gap('A.FRACTIONAL_POLICY', 'fractional_allocation', 'implementation_defect', true,
        `the explicit fractional policy of ${action.actionId} has no source`, action.actionId));
    }
    if (action.fractionalPolicy === 'EXPLICIT_RESIDUAL_DECLARED') {
      const allocation = action.fractionalAllocation;
      const source = allocation && doc(allocation.source, 'FRACTION_ALLOCATION', action.symbol, action.exDate, action.exDate);
      const supported = allocation && action.fractionalPolicySource === allocation.source
        && (allocation.classification === 'SOURCE_FACT' ? source?.availableAt != null && source.availableAt <= action.exDate
          : !isRealSourceKind(dataset.kind) && allocation.source === 'SYNTHETIC_EXPLICIT_ALLOCATION_V1');
      if (!supported) gaps.push(gap('A.FRACTIONAL_POLICY', 'fractional_allocation', unavailable, true,
        'explicit allocation requires exact declared quantities/disposition and a scoped source or the registered synthetic policy', action.actionId));
    }
    // The external anchors of 966 are never derived from the candidate's own output.
    const anchor = shareAnchorOf(action.logicalId);
    if (anchor !== null) {
      const mismatch = anchorMismatch(anchor, action);
      if (mismatch !== null) {
        gaps.push(gap('A.ANCHOR', 'corporate_action_anchor', 'implementation_defect', true,
          `the action ${action.actionId} disagrees with the frozen anchor of 966 (${mismatch})`, action.actionId));
      }
    }
  }
  return gaps;
}

/** The index of a date in the canonical calendar, or -1. */
function calendarIndex(dataset: ShareDataset, date: string): number {
  return dataset.calendar.indexOf(date);
}

/** The fields of an action that do not belong to its economic identity. */
function stripVolatile(action: ShareLifecycleAction): Record<string, unknown> {
  const { actionId: _alias, ...allEconomicAndEvidenceFields } = action;
  return allEconomicAndEvidenceFields;
}

/**
 * The comparison of one action with its frozen anchor of 966.
 *
 * The TOTAL ratio is not enough: a swapped bonus and reserve component with the same
 * total is a source mismatch.
 */
export function anchorMismatch(
  anchor: { readonly logicalId: string; readonly rowIndex: number; readonly cashAfterTaxSourceOnly: string; readonly symbol: string; readonly bonusRatio: string; readonly reserveRatio: string; readonly cashBeforeTax: string; readonly recordDate: string; readonly exDate: string; readonly shareListingDate: string; readonly payDate: string; readonly sourceSha256: string; readonly bonusField: string; readonly reserveField: string },
  action: ShareLifecycleAction,
): string | null {
  const checks: [string, string, string][] = [
    ['logicalId', anchor.logicalId, action.logicalId],
    ['rowIndex', String(anchor.rowIndex), String(action.rowIndex)],
    ['cashAfterTaxSourceOnly', anchor.cashAfterTaxSourceOnly, action.cashAfterTaxSourceOnly ?? ''],
    ['symbol', anchor.symbol, action.symbol],
    ['bonusRatio', anchor.bonusRatio, action.bonusRatio],
    ['reserveRatio', anchor.reserveRatio, action.reserveRatio],
    ['cashBeforeTax', anchor.cashBeforeTax, action.cashGrossPerShareCny],
    ['recordDate', anchor.recordDate, action.recordDate],
    ['exDate', anchor.exDate, action.exDate],
    ['shareListingDate', anchor.shareListingDate, action.shareListingDate ?? ''],
    ['payDate', anchor.payDate, action.payDate],
    ['sourceSha256', anchor.sourceSha256, action.sourceSha256],
    ['bonusField', anchor.bonusField, action.sourceBonusField],
    ['reserveField', anchor.reserveField, action.sourceReserveField],
  ];
  for (const [name, expected, actual] of checks) {
    if (expected !== actual) return `${name}:${actual}!=${expected}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The synthetic fixture admission
// ---------------------------------------------------------------------------

export interface SyntheticShareAdmissionInput {
  readonly dataset: ShareDataset;
  readonly configs: readonly Arc1OriginalConfig[];
  readonly listingEvidence?: ReadonlyMap<string, ListingEvidence>;
}

/** Admit a synthetic fixture: its declared completeness must actually hold. */
export function admitSyntheticShareFixture(input: SyntheticShareAdmissionInput): AdmissionResult {
  const gaps: AdmissionGap[] = [];
  const notes: string[] = [];
  const { dataset, configs } = input;
  if (dataset.kind !== 'SYNTHETIC' && dataset.kind !== 'SYNTHETIC_WITH_REAL_ACTION_FIELDS') {
    gaps.push(gap('S01', 'fixture_kind', 'implementation_defect', true,
      'a fixture must be explicitly marked SYNTHETIC or SYNTHETIC_WITH_REAL_ACTION_FIELDS', 'dataset.kind'));
  }
  if (!dataset.generator) {
    gaps.push(gap('S02', 'fixture_generator', 'implementation_defect', true,
      'a synthetic fixture must carry its complete generator specification', 'dataset.generator'));
  }
  const configIdentity = configs.map((config) => {
    const identity = verifyOriginalConfig(config);
    return {
      armId: identity.armId,
      ok: identity.ok,
      canonicalSha256: identity.canonicalSha256,
      expectedSha256: identity.expectedSha256,
      rejection: identity.rejection,
    };
  });
  for (const identity of configIdentity) {
    if (!identity.ok) {
      gaps.push(gap(`S03-${identity.armId}`, 'original_config_identity', 'implementation_defect', true,
        `the arm configuration is not the original REPLAY_LOCK object (${identity.rejection ?? 'unknown'})`,
        `configs[${identity.armId}]`));
    }
  }
  gaps.push(...validateShareDatasetFields(dataset, {
    listingEvidence: input.listingEvidence,
    requireExecutionBars: true,
    requireShareTaxProof: true,
  }));
  notes.push('the lot rules, the symmetric price-limit bands, the tick, the T+1 rule, the fixed 20% cash dividend withholding and the pre-share-tax diagnostic are explicit MODEL_ASSUMPTION values of this profile');
  notes.push('a fixture never proves a real historical fact and never is a real strategy position or a real return');
  const blocking = gaps.filter((entry) => entry.blocking);
  return {
    profileId: RETROSPECTIVE_B_PROFILE_ID,
    kind: dataset.kind,
    mode: dataset.mode,
    fixtureId: dataset.fixtureId,
    ready: blocking.length === 0,
    gaps,
    denominators: {
      totalLogicalObligations: 0, applicable: 0, exempt: 0,
      applicableRuleObligations: 0, applicableActionObligations: 0,
      exemptRuleObligations: 0, exemptActionObligations: 0,
    },
    configIdentity,
    economicMetrics: null,
    producerInvocations: 0,
    verifiedInputFiles: 0,
    unverifiableInputFiles: [],
    notes,
    strictRealGate: { allowed: false, reasons: ['SYNTHETIC_FIXTURE: a fixture never establishes a historical point-in-time fact'] },
  };
}

// ---------------------------------------------------------------------------
// The read-only retrospective projection of the sealed actual sources
// ---------------------------------------------------------------------------

export interface RealShareAdmissionInput {
  readonly repoRoot: string;
  readonly inputManifestPath: string;
  /** The sealed fact root of 966/1078. */
  readonly sealedFactRoot: string;
}

interface ProviderActionRow {
  readonly logicalId: string;
  readonly rowIndex: number;
  readonly symbol: string;
  readonly sourceSha256: string;
  readonly rightsCoverage: string;
  readonly nonzeroShareFields: readonly string[];
  readonly providerFields: Record<string, string>;
  readonly providerDateValues: Record<string, string>;
}

interface ProviderBarRow {
  readonly logicalId: string;
  readonly rowIndex: number;
  readonly symbol: string;
  readonly sourceSha256: string;
  readonly providerFields: Record<string, string>;
}

interface BoundSignalInput {
  calendar: string[]; symbols: string[]; groupOf: Record<string, string>; groupSeries: Record<string, number[]>;
  qfqClose: Record<string, (number | null)[]>; volume: Record<string, (number | null)[]>;
  rawClose: Record<string, (number | null)[]>; benchmarkClose: number[]; configs: Arc1OriginalConfig[];
  startIndex: number; endIndex: number;
}

/**
 * The READ-ONLY retrospective projection of the sealed actual sources.
 *
 * It never produces an economic output and it never runs a producer. The returned
 * dataset carries the REAL observed actions of the frozen window with their ORIGINAL
 * values; the model assumptions are a separate overlay list and every UNKNOWN is kept
 * in a separate ledger (contract 1077 §1 and §2).
 */
export function loadBoundRealShareDataset(input: RealShareAdmissionInput): {
  dataset: ShareDataset; listingEvidence: ReadonlyMap<string, ListingEvidence>;
  evidenceLedger: Record<string, unknown>[]; denominators: Denominators; rawRows: number;
  modelOverlays: ModelOverlay[]; unknownLedger: UnknownLedgerEntry[];
} {
  if (fileSha256(input.inputManifestPath) !== RETROSPECTIVE_B_BOUND_HASHES.inputs) throw new AdmissionRefused('INPUT_MANIFEST_HASH_MISMATCH', input.inputManifestPath);
  const outer = JSON.parse(fs.readFileSync(input.inputManifestPath, 'utf8')) as { files: { path: string; bytes: number; sha256: string }[]; originalInputManifest: { path: string; bytes: number; sha256: string } };
  const expectedRoot = path.join(input.repoRoot, SEALED_FACT_ROOT);
  if (fs.realpathSync(input.sealedFactRoot) !== fs.realpathSync(expectedRoot)) throw new AdmissionRefused('SEALED_FACT_ROOT_MISMATCH', input.sealedFactRoot);
  // The fact manifest of the sealed root is bound by the ORIGINAL input manifest 966.
  const originalEntry = outer.originalInputManifest;
  const original = JSON.parse(fs.readFileSync(path.join(input.repoRoot, originalEntry.path), 'utf8')) as { files: { path: string; bytes: number; sha256: string }[] };
  const manifestPath = path.join(expectedRoot, 'manifest.json');
  const manifestEntry = original.files.find((row) => row.path === `${SEALED_FACT_ROOT}/manifest.json`);
  if (!manifestEntry || fileSha256(manifestPath) !== manifestEntry.sha256) throw new AdmissionRefused('FACT_MANIFEST_UNBOUND', manifestPath);
  const factManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { files: { path: string; bytes: number; sha256: string }[] };
  const read = <T>(relative: string): T => {
    const entry = factManifest.files.find((row) => row.path === relative);
    const bytes = fs.readFileSync(path.join(expectedRoot, relative));
    if (!entry || entry.bytes !== bytes.length || sha256Bytes(bytes) !== entry.sha256) throw new AdmissionRefused('FACT_PAYLOAD_UNBOUND', relative);
    return JSON.parse(bytes.toString('utf8')) as T;
  };
  const readLines = <T>(relative: string): T[] => {
    const entry = factManifest.files.find((row) => row.path === relative), bytes = fs.readFileSync(path.join(expectedRoot, relative));
    if (!entry || entry.bytes !== bytes.length || sha256Bytes(bytes) !== entry.sha256) throw new AdmissionRefused('FACT_PAYLOAD_UNBOUND', relative);
    return bytes.toString('utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line) as T);
  };
  const signal = read<BoundSignalInput>('inputs/auxiliary/canonical-signal-input.json');
  const listing = read<Record<string, ListingEvidence>>('inputs/auxiliary/canonical-listing-evidence.json');
  if (signal.symbols.length !== 100 || canonicalJson(signal.configs) !== canonicalJson([ARC1_R15_CONFIG, ARC1_C4_CONFIG])
    || canonicalJson(signal.calendar.slice(signal.startIndex, signal.endIndex + 2)) !== canonicalJson(FIXED_WINDOW_SESSIONS)) {
    throw new AdmissionRefused('CANONICAL_IDENTITY_MISMATCH', 'parent/config/window');
  }
  const bars = readLines<ProviderBarRow>('results/window-raw-fields.jsonl');
  const rows = readLines<ProviderActionRow>('results/all-provider-action-fields.jsonl');
  const barMap = new Map(bars.map((row) => [`${row.symbol}|${row.providerFields.date}`, row]));
  if (barMap.size !== 1071 || bars.length !== 1071) throw new AdmissionRefused('RAW_KEY_SET_MISMATCH', `${barMap.size}/${bars.length}`);
  const money = (text: string): number => {
    const amount = rationalFromDecimal(text), numerator = amount.numerator * 100n;
    if (numerator % amount.denominator !== 0n || numerator <= 0n || !Number.isSafeInteger(Number(numerator / amount.denominator))) throw new AdmissionRefused('RAW_PRICE_UNIT', text);
    return Number(numerator / amount.denominator);
  };
  const rawClose = new Map<string, (number | null)[]>(), rawOpen = new Map<string, (number | null)[]>(), rawVolume = new Map<string, (number | null)[]>();
  const rawHigh = new Map<string, (number | null)[]>(), rawLow = new Map<string, (number | null)[]>(), rawPreclose = new Map<string, (number | null)[]>();
  const statuses = new Map<string, import('./contracts.js').StStatus[]>();
  for (const symbol of signal.symbols) {
    rawClose.set(symbol, signal.rawClose[symbol].map((value) => value === null ? null : money(String(value))));
    rawOpen.set(symbol, signal.calendar.map(() => null)); rawVolume.set(symbol, signal.calendar.map(() => null));
    rawHigh.set(symbol, signal.calendar.map(() => null)); rawLow.set(symbol, signal.calendar.map(() => null)); rawPreclose.set(symbol, signal.calendar.map(() => null));
    statuses.set(symbol, signal.calendar.map(() => 'UNKNOWN'));
  }
  for (const row of bars) {
    const index = signal.calendar.indexOf(row.providerFields.date);
    if (index < signal.startIndex || index > signal.endIndex + 1 || !signal.symbols.includes(row.symbol)) throw new AdmissionRefused('RAW_KEY_OUTSIDE_WINDOW', `${row.symbol}/${index}`);
    rawClose.get(row.symbol)![index] = money(row.providerFields.close);
    rawOpen.get(row.symbol)![index] = money(row.providerFields.open);
    rawVolume.get(row.symbol)![index] = Number(row.providerFields.volume);
    rawHigh.get(row.symbol)![index] = money(row.providerFields.high); rawLow.get(row.symbol)![index] = money(row.providerFields.low);
    rawPreclose.get(row.symbol)![index] = money(row.providerFields.preclose);
    statuses.get(row.symbol)![index] = row.providerFields.isST === '0' ? 'CLEAR' : row.providerFields.isST === '1' ? 'ST' : 'UNKNOWN';
  }

  // The observed actions of the frozen window. Their ORIGINAL values are preserved.
  const unknownLedger: UnknownLedgerEntry[] = [];
  const shareActions: ShareLifecycleAction[] = rows.filter((row) => FIXED_WINDOW_SESSIONS.includes(row.providerFields.dividOperateDate)).map((row) => {
    const fields = row.providerFields, bonus = fields.dividStocksPs, reserve = fields.dividReserveToStockPs;
    const reference = barMap.get(`${row.symbol}|${fields.dividOperateDate}`);
    const rightsUnknown = (row.rightsCoverage ?? '').startsWith('UNKNOWN');
    unknownLedger.push({
      ledgerId: `RIGHTS|${row.logicalId}|${row.rowIndex}`,
      axis: 'rights_coverage',
      subject: row.symbol,
      originalValue: row.rightsCoverage ?? null,
      classification: 'UNKNOWN',
      reason: 'the provider does not return a rights component; the scenario assumes that no unobserved event occurs and never claims that no rights exist',
      sourceSha256: row.sourceSha256,
    });
    unknownLedger.push({
      ledgerId: `ACTION_AVAILABILITY|${row.logicalId}|${row.rowIndex}`,
      axis: 'historical_availability',
      subject: row.symbol,
      originalValue: null,
      classification: 'UNKNOWN',
      reason: 'the historical availability (availableAt) of the action fact is not proven by a point-in-time source',
      sourceSha256: row.sourceSha256,
    });
    unknownLedger.push({
      ledgerId: `EX_REFERENCE_AVAILABILITY|${row.logicalId}|${row.rowIndex}`,
      axis: 'historical_availability',
      subject: row.symbol,
      originalValue: null,
      classification: 'UNKNOWN',
      reason: 'the historical availability of the ex-reference fact is UNKNOWN; the ex reference is used only at the actual E execution stage',
      sourceSha256: row.sourceSha256,
    });
    unknownLedger.push({
      ledgerId: `SHARE_TAX|${row.logicalId}|${row.rowIndex}`,
      axis: 'share_tax',
      subject: row.symbol,
      originalValue: null,
      classification: 'UNKNOWN',
      reason: 'the actual share tax of the observed action is UNKNOWN; the scenario is explicitly pre-share-tax and never books a liability',
      sourceSha256: row.sourceSha256,
    });
    return {
      actionId: `action|${row.logicalId}|${row.rowIndex}`, logicalId: row.logicalId, rowIndex: row.rowIndex, symbol: row.symbol,
      kind: Number(bonus) > 0 ? Number(reserve) > 0 ? 'SHARE_BONUS_AND_TRANSFER' : 'SHARE_BONUS' : Number(reserve) > 0 ? 'SHARE_TRANSFER' : 'CASH_ONLY',
      announcementDate: fields.dividPlanAnnounceDate, recordDate: fields.dividRegistDate, exDate: fields.dividOperateDate,
      shareListingDate: Number(bonus) + Number(reserve) > 0 ? fields.dividStockMarketDate || null : null, payDate: fields.dividPayDate,
      cashGrossPerShareCny: fields.dividCashPsBeforeTax, cashAfterTaxSourceOnly: fields.dividCashPsAfterTax,
      bonusRatio: bonus, reserveRatio: reserve, sourceSha256: row.sourceSha256,
      sourceBonusField: 'dividStocksPs', sourceReserveField: 'dividReserveToStockPs', sourceCashField: 'dividCashPsBeforeTax',
      sourceRawText: canonicalJson(fields), classification: 'SOURCE_FACT',
      coverageStatement: 'UNKNOWN_COMPLETE_ACTION_KIND_COVERAGE',
      coverageStartDate: FIXED_WINDOW_SESSIONS[0], coverageEndDate: FIXED_WINDOW_SESSIONS.at(-1)!, coverageSourceSha256: null,
      rightsCoverage: rightsUnknown ? row.rightsCoverage : row.rightsCoverage,
      rightsRatio: rightsUnknown ? null : '0', rightsPaymentDate: null,
      exReferencePriceFen: reference ? money(reference.providerFields.preclose) : null,
      exReferenceSourceSha256: reference?.sourceSha256 ?? null, exReferenceAvailableAt: null,
      shareTax: { classification: 'UNKNOWN', perShareFen: null, totalFen: null, source: null, policy: null, recognitionDate: null, debitDate: null, availableAt: null },
      fractionalPolicy: 'BLOCK_UNLESS_INTEGER', fractionalPolicySource: null,
    } as ShareLifecycleAction;
  });

  const rules: ShareDataset['priceLimitRules'] = [
    { ruleId: '916-MODEL-ORDINARY-10PCT-WINDOW', board: 'main', stVariant: 'ORDINARY', bandBps: 1000,
      effectiveFrom: FIXED_WINDOW_SESSIONS[0], effectiveTo: FIXED_WINDOW_SESSIONS.at(-1)!, availableAt: FIXED_WINDOW_SESSIONS[0] },
    { ruleId: '916-MODEL-ST-5PCT-WINDOW', board: 'main', stVariant: 'RISK_WARNING', bandBps: 500,
      effectiveFrom: FIXED_WINDOW_SESSIONS[0], effectiveTo: FIXED_WINDOW_SESSIONS.at(-1)!, availableAt: FIXED_WINDOW_SESSIONS[0] },
  ];

  // The MODEL OVERLAYS: the assumptions of 916 that are NOT source facts. They are a
  // separate, individually hashed object (contract 1077 §1).
  const modelOverlays: ModelOverlay[] = [
    { overlayId: 'OVERLAY-PRICE-LIMIT-ORDINARY', axis: 'price_limit', assumption: 'MODEL_ASSUMPTION_SYMMETRIC_PRICE_LIMIT_BANDS', value: 1000, source: '916_DAILY_CONTROL_FROZEN_CONTRACT.md', classification: 'MODEL_ASSUMPTION' },
    { overlayId: 'OVERLAY-PRICE-LIMIT-ST', axis: 'price_limit', assumption: 'MODEL_ASSUMPTION_SYMMETRIC_PRICE_LIMIT_BANDS', value: 500, source: '916_DAILY_CONTROL_FROZEN_CONTRACT.md', classification: 'MODEL_ASSUMPTION' },
    { overlayId: 'OVERLAY-LOT-RULES', axis: 'lot_rules', assumption: 'MODEL_ASSUMPTION_ORDINARY_A_SHARE_LOT_RULES', value: { buyMinimum: 100, buyIncrement: 100, sellMinimum: 100, sellIncrement: 100, oddLotFullLiquidationAllowed: true }, source: '916_DAILY_CONTROL_FROZEN_CONTRACT.md', classification: 'MODEL_ASSUMPTION' },
    { overlayId: 'OVERLAY-TICK', axis: 'tick', assumption: 'MODEL_ASSUMPTION_TICK_0_01_CNY', value: 1, source: '916_DAILY_CONTROL_FROZEN_CONTRACT.md', classification: 'MODEL_ASSUMPTION' },
    { overlayId: 'OVERLAY-SETTLEMENT', axis: 'settlement', assumption: 'MODEL_ASSUMPTION_T_PLUS_1_SETTLEMENT', value: 'T+1_PURCHASE_LOTS_ONLY', source: '916_DAILY_CONTROL_FROZEN_CONTRACT.md', classification: 'MODEL_ASSUMPTION' },
    { overlayId: 'OVERLAY-FEE', axis: 'fee', assumption: 'MODEL_ASSUMPTION_FIVE_BP_ALL_IN_NO_EXTRA_TAX_STACK', value: 5, source: '916_DAILY_CONTROL_FROZEN_CONTRACT.md', classification: 'MODEL_ASSUMPTION' },
    { overlayId: 'OVERLAY-DIVIDEND-TAX', axis: 'cash_dividend_tax', assumption: 'MODEL_ASSUMPTION_FIXED_20_PERCENT_DIVIDEND_WITHHOLDING', value: 2000, source: '916_DAILY_CONTROL_FROZEN_CONTRACT.md', classification: 'MODEL_ASSUMPTION' },
    { overlayId: 'OVERLAY-SHARE-TAX-EXCLUSION', axis: 'share_tax', assumption: 'PRE_SHARE_TAX_DIAGNOSTIC', value: 'NOT_DEDUCTED', source: '1077_RETROSPECTIVE_B_IMPLEMENTATION_AND_RESEARCH_CONTRACT.md', classification: 'MODEL_ASSUMPTION' },
    { overlayId: 'OVERLAY-ACTION-SET', axis: 'action_set', assumption: 'PROVIDER_OBSERVED_ACTIONS_ONLY', value: 'UNOBSERVED_EVENTS_DO_NOT_OCCUR_IN_THIS_SCENARIO', source: '1077_RETROSPECTIVE_B_IMPLEMENTATION_AND_RESEARCH_CONTRACT.md', classification: 'MODEL_ASSUMPTION' },
    { overlayId: 'OVERLAY-ACCOUNT-BAND', axis: 'account_band', assumption: 'MODEL_ASSUMPTION_ACCOUNT_TRADE_BAND_6_PERCENT', value: 600, source: '916_DAILY_CONTROL_FROZEN_CONTRACT.md', classification: 'MODEL_ASSUMPTION' },
  ];

  const dataset: ShareDataset = {
    kind: 'RETROSPECTIVE_OBSERVED_ACTIONS',
    mode: RETROSPECTIVE_B_MODE,
    fixtureId: 'LEADER-RETROSPECTIVE-B-FIXED-100-20D',
    calendar: signal.calendar, symbols: signal.symbols, groupOf: new Map(Object.entries(signal.groupOf)), groupIds: Object.keys(signal.groupSeries),
    groupSeries: new Map(Object.entries(signal.groupSeries)), qfqClose: new Map(Object.entries(signal.qfqClose)), volume: new Map(Object.entries(signal.volume)),
    rawCloseFen: rawClose, rawOpenFen: rawOpen, rawVolume, benchmarkClose: signal.benchmarkClose, shareActions,
    decisionIndices: Array.from({ length: 20 }, (_, offset) => signal.startIndex + offset),
    executionIndices: Array.from({ length: 20 }, (_, offset) => signal.startIndex + offset + 1), generator: null,
    stStatus: statuses, priceLimitRules: rules, sessionOverrides: new Map(), listingEvidence: new Map(Object.entries(listing)),
    modelOverlays,
    unknownLedger,
  };
  Object.assign(dataset, { rawHighFen: rawHigh, rawLowFen: rawLow, rawPrecloseFen: rawPreclose });

  const inheritedEntry = original.files.find((row) => row.path === 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/917_DAILY_CONTROL_INPUT_MANIFEST.json');
  if (!inheritedEntry || fileSha256(path.join(input.repoRoot, inheritedEntry.path)) !== inheritedEntry.sha256) throw new AdmissionRefused('INHERITED_MANIFEST_UNBOUND', '917');
  const inherited = JSON.parse(fs.readFileSync(path.join(input.repoRoot, inheritedEntry.path), 'utf8')) as { predecessorSeal: string; files: { path: string; bytes: number; sha256: string }[] };
  const keyPath = `${inherited.predecessorSeal}/minimum-required-key-set.jsonl`;
  const keyEntry = inherited.files.find((row) => row.path === keyPath), keyBytes = fs.readFileSync(path.join(input.repoRoot, keyPath));
  if (!keyEntry || keyBytes.length !== keyEntry.bytes || sha256Bytes(keyBytes) !== keyEntry.sha256) throw new AdmissionRefused('KEY_SET_UNBOUND', keyPath);
  const keys = keyBytes.toString('utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line) as Record<string, unknown>);
  const applicable = keys.filter((row) => row.applicability === 'IN_SCOPE');
  const evidenceLedger = keys.map((row) => {
    const bar = barMap.get(`${row.symbol}|${row.date}`);
    const actionAxis = row.axis === 'company_action_interval', inScope = row.applicability === 'IN_SCOPE';
    const status = !inScope ? 'SOURCE_IPO_EXEMPT' : actionAxis ? 'PARTIAL_FIELDS_STILL_UNKNOWN_COVERAGE_RIGHTS_AND_AVAILABILITY'
      : row.axis === 'price_limit_status' ? bar ? 'RECOVERED_SOURCE_FIELD_HISTORICAL_AVAILABILITY_UNKNOWN' : 'UNKNOWN_MISSING_SOURCE_FIELD' : 'EXPLICIT_916_MODEL_ASSUMPTION';
    return { axis: row.axis, symbol: row.symbol, date: row.date ?? null, from: row.from ?? null, through: row.through ?? null,
      previousStatus: row.currentStatus, applicability: row.applicability, sourceIPODate: row.sourceIPODate, currentStatus: status,
      classification: !inScope ? 'DERIVED' : actionAxis ? 'UNKNOWN' : row.axis === 'price_limit_status' ? 'SOURCE_FACT' : 'MODEL_ASSUMPTION',
      sourceSha256: !inScope ? listing[String(row.symbol)]?.sourceSha256 ?? null : row.axis === 'price_limit_status' ? bar?.sourceSha256 ?? null
        : actionAxis ? null : inheritedEntry.sha256,
      value: row.axis === 'price_limit_status' ? bar?.providerFields.isST ?? null : null };
  });
  return { dataset, listingEvidence: new Map(Object.entries(listing)), evidenceLedger, rawRows: bars.length,
    modelOverlays, unknownLedger,
    denominators: { totalLogicalObligations: keys.length, applicable: applicable.length, exempt: keys.length - applicable.length,
      applicableRuleObligations: applicable.filter((row) => row.axis !== 'company_action_interval').length,
      applicableActionObligations: applicable.filter((row) => row.axis === 'company_action_interval').length,
      exemptRuleObligations: keys.filter((row) => row.applicability !== 'IN_SCOPE' && row.axis !== 'company_action_interval').length,
      exemptActionObligations: keys.filter((row) => row.applicability !== 'IN_SCOPE' && row.axis === 'company_action_interval').length } };
}

/**
 * The READ-ONLY admission of the retrospective scenario.
 *
 * It never produces an economic metric and it never runs a producer. The UNKNOWNs are
 * reported as a ledger and the strict-real gate stays BLOCKED (contract 1077 §1).
 */
export function admitRetrospectiveRealProjection(input: RealShareAdmissionInput): AdmissionResult {
  const gaps: AdmissionGap[] = [];
  const notes: string[] = [];
  const unverifiable: string[] = [];

  const manifestDigest = fileSha256(input.inputManifestPath);
  if (manifestDigest !== RETROSPECTIVE_B_BOUND_HASHES.inputs) {
    throw new AdmissionRefused('INPUT_MANIFEST_HASH_MISMATCH', `${manifestDigest} != ${RETROSPECTIVE_B_BOUND_HASHES.inputs}`);
  }
  const manifest = JSON.parse(fs.readFileSync(input.inputManifestPath, 'utf8')) as {
    files: readonly { path: string; bytes: number; sha256: string }[];
    originalInputManifest: { path: string; bytes: number; sha256: string };
    parentCount: number;
    applicableSymbols: number;
    actions: number;
    shareActions: number;
    rawRowCount: number;
    controllerAuthority: { publicKeySha256: string; publicKeyPem: string };
  };
  if (manifest.controllerAuthority.publicKeySha256 !== CONTROLLER_PUBLIC_KEY_SHA256) {
    throw new AdmissionRefused('CONTROLLER_AUTHORITY_MISMATCH', manifest.controllerAuthority.publicKeySha256);
  }

  // The sealed fact files are bound by the frozen manifest 1078 and, for the files that
  // 1078 does not repeat, by the ORIGINAL manifest 966. Both manifests are verified by
  // their own hashes through the dependency closure.
  const originalManifestEntry = manifest.originalInputManifest;
  const originalManifest = JSON.parse(fs.readFileSync(path.join(input.repoRoot, originalManifestEntry.path), 'utf8')) as { files: readonly { path: string; bytes: number; sha256: string }[] };
  const boundByPath = new Map<string, { path: string; bytes: number; sha256: string }>();
  for (const entry of originalManifest.files) boundByPath.set(entry.path, entry);
  for (const entry of manifest.files) boundByPath.set(entry.path, entry);
  let verified = 0;
  const sealedRoot = path.join(input.repoRoot, SEALED_FACT_ROOT);
  for (const relative of SEALED_FACT_FILES) {
    const bound = boundByPath.get(path.join(SEALED_FACT_ROOT, relative));
    const absolute = path.join(sealedRoot, relative);
    if (bound === undefined) {
      unverifiable.push(relative);
      gaps.push(gap(`IN-${relative}`, 'bound_input_verification', 'external_blocker', true,
        'the sealed fact file is not bound by the frozen input manifest', relative));
      continue;
    }
    if (!fs.existsSync(absolute)) {
      unverifiable.push(relative);
      gaps.push(gap(`IN-${relative}`, 'bound_input_verification', 'external_blocker', true,
        'the sealed fact file is not mounted in this runtime', relative));
      continue;
    }
    const bytes = fs.statSync(absolute).size;
    const digest = fileSha256(absolute);
    if (bytes !== bound.bytes || digest !== bound.sha256) {
      gaps.push(gap(`IN-${relative}`, 'bound_input_verification', 'external_blocker', true,
        `the sealed fact file does not match the bound hash (${bytes} bytes, ${digest})`, relative));
      continue;
    }
    verified += 1;
  }
  if (gaps.some((entry) => entry.id.startsWith('IN-'))) {
    return {
      profileId: RETROSPECTIVE_B_PROFILE_ID,
      kind: 'RETROSPECTIVE_OBSERVED_ACTIONS',
      mode: RETROSPECTIVE_B_MODE,
      fixtureId: 'UNBOUND_SEALED_ROOT_REFUSED',
      ready: false,
      gaps,
      denominators: { totalLogicalObligations: 0, applicable: 0, exempt: 0, applicableRuleObligations: 0, applicableActionObligations: 0, exemptRuleObligations: 0, exemptActionObligations: 0 },
      configIdentity: [],
      economicMetrics: null,
      producerInvocations: 0,
      verifiedInputFiles: verified,
      unverifiableInputFiles: unverifiable,
      notes: ['the untrusted sealed root was not consumed; no denominator value was read'],
      strictRealGate: { allowed: false, reasons: ['BOUND_INPUT_VERIFICATION_FAILED'] },
    };
  }
  const closure = verifyFrozenDependencyClosure(input.repoRoot);
  if (closure.failures.length > 0) throw new AdmissionRefused('DEPENDENCY_CLOSURE_MISMATCH', closure.failures.join(','));
  verified = closure.verified;
  if (closure.legacyPending.length > 0) {
    notes.push(`${closure.legacyPending.length} native legacy dependencies were NOT provided in this runtime and are therefore NOT verified here: ${closure.legacyPending.map((entry) => entry.sha256).join(',')}`);
  }
  const projection = loadBoundRealShareDataset(input);
  gaps.push(...validateShareDatasetFields(projection.dataset, { listingEvidence: projection.listingEvidence,
    requireExecutionBars: true, requireShareTaxProof: true }));

  // ---- the raw provider rows: the source evidence layer ----
  const barText = fs.readFileSync(path.join(sealedRoot, 'results/window-raw-fields.jsonl'), 'utf8');
  const bars = barText.split('\n').filter((line) => line.trim().length > 0).map((line) => JSON.parse(line) as ProviderBarRow);
  const actionText = fs.readFileSync(path.join(sealedRoot, 'results/all-provider-action-fields.jsonl'), 'utf8');
  const actionRows = actionText.split('\n').filter((line) => line.trim().length > 0).map((line) => JSON.parse(line) as ProviderActionRow);

  const windowDates = new Set(FIXED_WINDOW_SESSIONS);
  const barSymbols = new Set(bars.map((row) => row.symbol));
  const sessionsBySymbol = new Map<string, Set<string>>();
  for (const bar of bars) {
    const date = bar.providerFields.date;
    const set = sessionsBySymbol.get(bar.symbol) ?? new Set<string>();
    set.add(date);
    sessionsBySymbol.set(bar.symbol, set);
  }
  const expectedRows = 51 * FIXED_WINDOW_SESSIONS.length;
  if (bars.length !== expectedRows) {
    gaps.push(gap('F.VALUE', 'raw_row_coverage', 'external_blocker', true,
      `the raw window rows are ${bars.length}, the frozen denominator is ${expectedRows}`,
      'results/window-raw-fields.jsonl', bars.length, expectedRows));
  }
  for (const [symbol, dates] of sessionsBySymbol) {
    if (dates.size !== FIXED_WINDOW_SESSIONS.length) {
      gaps.push(gap('F.VALUE', 'raw_row_coverage', 'external_blocker', true,
        `the symbol ${symbol} has ${dates.size} raw sessions, the frozen denominator is ${FIXED_WINDOW_SESSIONS.length}`,
        'results/window-raw-fields.jsonl', dates.size, FIXED_WINDOW_SESSIONS.length));
    }
  }
  const suspendedBars = bars.filter((bar) => bar.providerFields.tradestatus === '0' || Number(bar.providerFields.volume) === 0).length;
  const invalidBars = bars.filter((bar) => {
    const fields = bar.providerFields;
    const suspended = fields.tradestatus === '0' || Number(fields.volume) === 0;
    const prices = ['open', 'high', 'low', 'close', 'preclose'].map((key) => Number(fields[key]));
    if (prices.some((value) => !Number.isFinite(value) || value <= 0)) return true;
    if (!suspended && (!Number.isFinite(Number(fields.volume)) || Number(fields.volume) <= 0)) return true;
    return Number(fields.low) > Math.min(Number(fields.open), Number(fields.close))
      || Number(fields.high) < Math.max(Number(fields.open), Number(fields.close));
  }).length;
  if (invalidBars > 0) {
    gaps.push(gap('F.VALUE', 'raw_row_geometry', 'external_blocker', true,
      `${invalidBars} raw rows lack a complete valid OHLCV geometry`, 'results/window-raw-fields.jsonl', invalidBars, 0));
  }

  // ---- the effective window actions, derived from ALL the provider rows ----
  const effective = actionRows.filter((row) => {
    const ex = row.providerDateValues.dividOperateDate ?? row.providerFields.dividOperateDate ?? '';
    return windowDates.has(ex);
  });
  if (effective.length !== manifest.actions || effective.length !== 14) {
    gaps.push(gap('F.ACTION_COUNT', 'corporate_action_completeness', 'external_blocker', true,
      `the window action set has ${effective.length} rows, the frozen denominator is ${manifest.actions}`,
      'results/all-provider-action-fields.jsonl', effective.length, manifest.actions));
  }
  const shareRows = effective.filter((row) => (row.nonzeroShareFields ?? []).length > 0);
  if (shareRows.length !== manifest.shareActions || shareRows.length !== 4) {
    gaps.push(gap('F.SHARE_EVENT_COUNT', 'corporate_action_completeness', 'external_blocker', true,
      `the window share-event set has ${shareRows.length} rows, the frozen denominator is ${manifest.shareActions}`,
      'results/all-provider-action-fields.jsonl', shareRows.length, manifest.shareActions));
  }

  // ---- the four anchors of 966, verified against the raw provider rows ----
  for (const anchor of SHARE_SOURCE_ANCHORS) {
    const row = actionRows.find((candidate) => candidate.logicalId === anchor.logicalId && candidate.rowIndex === anchor.rowIndex);
    if (row === undefined) {
      gaps.push(gap(`A.ANCHOR-${anchor.logicalId}`, 'corporate_action_anchor', 'external_blocker', true,
        'the anchored provider row is absent from the sealed raw rows', anchor.logicalId));
      continue;
    }
    const fields = row.providerFields;
    const mismatches: string[] = [];
    if (fields.dividStocksPs !== anchor.bonusRatio) mismatches.push('dividStocksPs');
    if (fields.dividReserveToStockPs !== anchor.reserveRatio) mismatches.push('dividReserveToStockPs');
    if (fields.dividCashPsBeforeTax !== anchor.cashBeforeTax) mismatches.push('dividCashPsBeforeTax');
    if (fields.dividCashPsAfterTax !== anchor.cashAfterTaxSourceOnly) mismatches.push('dividCashPsAfterTax');
    if (fields.dividRegistDate !== anchor.recordDate) mismatches.push('dividRegistDate');
    if (fields.dividOperateDate !== anchor.exDate) mismatches.push('dividOperateDate');
    if (fields.dividStockMarketDate !== anchor.shareListingDate) mismatches.push('dividStockMarketDate');
    if (fields.dividPayDate !== anchor.payDate) mismatches.push('dividPayDate');
    if (row.sourceSha256 !== anchor.sourceSha256) mismatches.push('sourceSha256');
    if (mismatches.length > 0) {
      gaps.push(gap(`A.ANCHOR-${anchor.logicalId}`, 'corporate_action_anchor', 'implementation_defect', true,
        `the sealed provider row disagrees with the frozen anchor of 966 (${mismatches.join(',')})`, anchor.logicalId));
    }
  }

  const configIdentity = [ARC1_R15_CONFIG, ARC1_C4_CONFIG].map((config) => {
    const identity = verifyOriginalConfig(config);
    return {
      armId: identity.armId,
      ok: identity.ok,
      canonicalSha256: identity.canonicalSha256,
      expectedSha256: identity.expectedSha256,
      rejection: identity.rejection,
    };
  });
  for (const identity of configIdentity) {
    if (!identity.ok) {
      gaps.push(gap(`C-${identity.armId}`, 'original_config_identity', 'implementation_defect', true,
        `the original configuration is not the REPLAY_LOCK object (${identity.rejection ?? 'unknown'})`, identity.armId));
    }
  }

  notes.push(`${bars.length} raw window rows over ${barSymbols.size} symbols and ${FIXED_WINDOW_SESSIONS.length} sessions were re-projected from the sealed raw provider fields`);
  notes.push(`${suspendedBars} of the raw rows are suspended sessions (tradestatus 0, volume 0); they are source facts and are never reported as missing market data`);
  notes.push(`${actionRows.length} provider action rows were read; ${effective.length} of them fall into the frozen window and ${shareRows.length} carry a share component`);
  notes.push('the four anchored share events keep their ORIGINAL bonus, reserve, cash and source hash; the rights coverage, the historical availability and the actual share tax stay UNKNOWN in the ledger');
  notes.push('the model assumptions of 916 are listed SEPARATELY as overlays and are never mixed into the source facts');
  notes.push('the dependency closure applied EXACTLY ONE historical-navigation exclusion (path + historical sha256); every other file was verified byte by byte');
  notes.push('this projection is admission-only: it produces no economic metric and it never runs a producer');

  const blocking = gaps.filter((entry) => entry.blocking);
  return {
    profileId: RETROSPECTIVE_B_PROFILE_ID,
    kind: 'RETROSPECTIVE_OBSERVED_ACTIONS',
    mode: RETROSPECTIVE_B_MODE,
    fixtureId: projection.dataset.fixtureId,
    ready: blocking.length === 0,
    gaps,
    denominators: projection.denominators,
    configIdentity,
    economicMetrics: null,
    producerInvocations: 0,
    verifiedInputFiles: verified,
    unverifiableInputFiles: unverifiable,
    notes,
    strictRealGate: {
      allowed: false,
      reasons: [
        'RIGHTS_COVERAGE_UNKNOWN: the provider does not return a rights component and the scenario never claims that no rights exist',
        'HISTORICAL_AVAILABILITY_UNKNOWN: the point-in-time availability of the action, status and ex-reference facts is not proven',
        'SHARE_TAX_UNKNOWN: the actual share tax of the observed share events is UNKNOWN and the scenario is explicitly pre-share-tax',
        'RETROSPECTIVE_NOT_POINT_IN_TIME: a source-limited retrospective scenario never establishes a historical point-in-time fact',
      ],
    },
    projection: {
      datasetSha256: shareDatasetIdentitySha256(projection.dataset),
      parentCount: projection.dataset.symbols.length,
      rawRows: projection.rawRows,
      applicableSymbols: barSymbols.size,
      evidenceLedger: projection.evidenceLedger,
      sourceFactsSha256: canonicalSha256(projection.dataset.shareActions.map((action) => ({
        logicalId: action.logicalId, rowIndex: action.rowIndex, symbol: action.symbol, sourceSha256: action.sourceSha256,
        bonusRatio: action.bonusRatio, reserveRatio: action.reserveRatio, cashGrossPerShareCny: action.cashGrossPerShareCny,
        recordDate: action.recordDate, exDate: action.exDate, payDate: action.payDate, shareListingDate: action.shareListingDate,
      }))),
      modelOverlaysSha256: canonicalSha256(projection.modelOverlays),
      unknownLedgerSha256: canonicalSha256(projection.unknownLedger),
      policySha256: retrospectivePolicyIdentitySha256(),
      sourceSetSha256: actualSourceSetSha256(input.repoRoot),
      closureVerifiedFiles: closure.verified,
      closurePinnedNotConsumed: closure.pinnedNotConsumed.map((entry) => entry.path),
      closureLegacyPending: closure.legacyPending.map((entry) => entry.sha256),
      closureExclusions: closure.exclusions.map((entry) => `${entry.path}|${entry.sha256}`),
    },
  };
}

// ---------------------------------------------------------------------------
// The trusted per-arm execution gate (contract 1077 §4 and M02)
// ---------------------------------------------------------------------------

/** Decode the same canonical schema used for signatures; reject hidden/extra fields. */
export function deserializeShareDataset(value: unknown): ShareDataset {
  const row = value as Record<string, unknown>;
  const entries = <T>(key: string): Map<string, T> => new Map(Object.entries(row[key] as Record<string, T>));
  const dataset: ShareDataset = {
    kind: row.kind as ShareDataset['kind'], mode: row.mode as string, fixtureId: row.fixtureId as string,
    calendar: row.calendar as string[], symbols: row.symbols as string[],
    groupOf: entries<string>('groupOf'), groupIds: row.groupIds as string[], qfqClose: entries<(number | null)[]>('qfqClose'),
    volume: entries<(number | null)[]>('volume'), rawCloseFen: entries<(number | null)[]>('rawCloseFen'), rawOpenFen: entries<(number | null)[]>('rawOpenFen'),
    rawVolume: entries<(number | null)[]>('rawVolume'), benchmarkClose: row.benchmarkClose as number[], groupSeries: entries<number[]>('groupSeries'),
    rawHighFen: row.rawHighFen === null ? undefined : entries<(number | null)[]>('rawHighFen'),
    rawLowFen: row.rawLowFen === null ? undefined : entries<(number | null)[]>('rawLowFen'),
    rawPrecloseFen: row.rawPrecloseFen === null ? undefined : entries<(number | null)[]>('rawPrecloseFen'),
    shareActions: row.shareActions as ShareLifecycleAction[], decisionIndices: row.decisionIndices as number[], executionIndices: row.executionIndices as number[],
    generator: row.generator as Record<string, unknown> | null,
    stStatus: entries<ShareDataset['stStatus'] extends ReadonlyMap<string, infer V> ? V : never>('stStatus'),
    priceLimitRules: row.priceLimitRules as ShareDataset['priceLimitRules'],
    sessionOverrides: new Map(Object.entries(row.sessionOverrides as Record<string, Record<string, import('./contracts.js').SessionOverride>>)
      .map(([symbol, overrides]) => [symbol, new Map(Object.entries(overrides))])),
    listingEvidence: row.listingEvidence === null ? undefined : entries<ListingEvidence>('listingEvidence'),
    modelOverlays: row.modelOverlays === null ? undefined : row.modelOverlays as ModelOverlay[],
    unknownLedger: row.unknownLedger === null ? undefined : row.unknownLedger as UnknownLedgerEntry[],
    factEvidence: row.factEvidence as ShareDataset['factEvidence'], factApproval: row.factApproval as ShareDataset['factApproval'],
  };
  if (canonicalJson(shareDatasetCanonicalObject(dataset)) !== canonicalJson(value)) throw new AdmissionRefused('DATASET_CANONICAL_SCHEMA_MISMATCH', 'hidden, omitted or malformed fields');
  return dataset;
}

/** The actual namespace work-directory identity, not a caller-chosen run label. */
export function runtimeJobIdentity(): string {
  const stat = fs.statSync('/work', { bigint: true });
  return `native-work:${stat.dev.toString()}:${stat.ino.toString()}`;
}

export interface ReceiptValidation {
  readonly ok: boolean;
  readonly reasons: readonly string[];
}

/**
 * Validate ONE per-arm receipt against the expected context.
 *
 * The signature is verified against the FIXED Ed25519 root public key; a
 * candidate-supplied key, a self-reported `true`, a re-signed manifest or a receipt path
 * chosen by the CLI never authorises anything. The receipt of the OTHER arm, a receipt
 * of an older stage and a receipt with a different maxInvocations are refused.
 */
export function validateArmReceipt(receipt: unknown, expected: ExpectedArmContext): ReceiptValidation {
  const reasons: string[] = [];
  if (receipt === null || typeof receipt !== 'object') return { ok: false, reasons: ['RECEIPT_NOT_AN_OBJECT'] };
  const value = receipt as Partial<ArmExecutionReceipt>;
  if (value.schemaVersion !== 'leader.retrospective-b.arm-receipt.v1') reasons.push('SCHEMA_VERSION');
  if (value.algorithm !== 'ed25519') reasons.push('ALGORITHM');
  if (value.publicKeySha256 !== CONTROLLER_PUBLIC_KEY_SHA256) reasons.push('PUBLIC_KEY');
  if (value.claims === null || typeof value.claims !== 'object') {
    reasons.push('CLAIMS_MISSING');
    return { ok: false, reasons };
  }
  const claims = value.claims as ArmExecutionClaims;
  const claimsText = canonicalJson(claims);
  const signatureOk = verifySignature(
    null,
    Buffer.from(claimsText, 'utf8'),
    createPublicKey(CONTROLLER_PUBLIC_KEY_PEM),
    Buffer.from(value.signatureBase64 ?? '', 'base64'),
  );
  if (!signatureOk) reasons.push('SIGNATURE_INVALID');
  if (claims.schemaVersion !== 'leader.retrospective-b.arm-claims.v1') reasons.push('CLAIMS_SCHEMA');
  if (claims.stageId !== RETROSPECTIVE_B_STAGE_ID) reasons.push('STAGE_ID');
  if (claims.attempt !== RETROSPECTIVE_B_ATTEMPT) reasons.push('ATTEMPT');
  if (claims.issuedBy !== 'Codex') reasons.push('ISSUED_BY');
  if (claims.mode !== RETROSPECTIVE_B_MODE) reasons.push('MODE');
  if (claims.contractSha256 !== RETROSPECTIVE_B_BOUND_HASHES.contract) reasons.push('CONTRACT');
  if (claims.inputManifestSha256 !== RETROSPECTIVE_B_BOUND_HASHES.inputs) reasons.push('INPUT_MANIFEST');
  if (claims.armId !== expected.armId) reasons.push('ARM_ID');
  if (claims.kind !== expected.kind) reasons.push('KIND');
  if (claims.fixtureId !== expected.fixtureId) reasons.push('FIXTURE_ID');
  if (claims.jobIdentity !== expected.jobIdentity) reasons.push('JOB_IDENTITY');
  if (claims.jobIdentity !== runtimeJobIdentity()) reasons.push('ACTUAL_JOB_IDENTITY');
  if (claims.initialCashFen !== expected.initialCashFen) reasons.push('INITIAL_CASH');
  if (claims.feeBpsOneWay !== expected.feeBpsOneWay) reasons.push('FEE');
  if (claims.firstDecision !== expected.firstDecision || claims.lastDecision !== expected.lastDecision) reasons.push('WINDOW');
  if (claims.maxInvocations !== expected.maxInvocations) reasons.push('BUDGET');
  if (claims.maxInvocations !== 1) reasons.push('MAX_INVOCATIONS_MUST_BE_ONE');
  if (claims.nonce !== expected.nonce) reasons.push('NONCE');
  if (claims.expiresAt <= expected.now) reasons.push('EXPIRED');
  if (!Number.isFinite(Date.parse(claims.expiresAt)) || !Number.isFinite(Date.parse(expected.now))) reasons.push('INVALID_CLOCK');
  if (typeof claims.nonce !== 'string' || claims.nonce.length < 16 || !Number.isSafeInteger(claims.maxInvocations) || claims.maxInvocations < 1) reasons.push('INVALID_NONCE_OR_BUDGET');
  return { ok: reasons.length === 0, reasons };
}

/**
 * The one-time consumption of ONE per-arm receipt.
 *
 * The consumption marker is created with the exclusive create flag, so exactly one
 * process can consume a receipt; a failed run does NOT refund it. The marker records
 * the stage, the arm, the job, the nonce, the receipt identity and the input, source
 * and policy identities (contract 1077 §4).
 */
export function consumeArmReceipt(
  receiptPath: string,
  expected: ExpectedArmContext,
  identity: { readonly receiptSha256: string; readonly datasetSha256: string; readonly sourceSetSha256: string; readonly policySha256: string },
): { consumed: boolean; reason: string | null; markerPath: string | null; markerSha256: string | null } {
  if (!fs.existsSync(receiptPath)) return { consumed: false, reason: 'RECEIPT_MISSING', markerPath: null, markerSha256: null };
  if (!fs.lstatSync(receiptPath).isFile() || fs.lstatSync(receiptPath).isSymbolicLink()) {
    return { consumed: false, reason: 'RECEIPT_NOT_REGULAR_FILE', markerPath: null, markerSha256: null };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  } catch {
    return { consumed: false, reason: 'RECEIPT_NOT_JSON', markerPath: null, markerSha256: null };
  }
  const validation = validateArmReceipt(parsed, expected);
  if (!validation.ok) return { consumed: false, reason: `RECEIPT_INVALID:${validation.reasons.join(',')}`, markerPath: null, markerSha256: null };
  const nonce = (parsed as ArmExecutionReceipt).claims.nonce;
  const consumptionRoot = '/work/controller-consumption/retrospective-b';
  if (fs.existsSync(consumptionRoot) && (!fs.lstatSync(consumptionRoot).isDirectory()
    || fs.lstatSync(consumptionRoot).isSymbolicLink())) {
    return { consumed: false, reason: 'CONSUMPTION_ROOT_INVALID', markerPath: null, markerSha256: null };
  }
  fs.mkdirSync(path.join(consumptionRoot, expected.armId), { recursive: true });
  const marker = path.join(consumptionRoot, expected.armId, `${sha256Text(nonce)}.consumed`);
  try {
    fs.writeFileSync(marker, `${JSON.stringify({
      stageId: RETROSPECTIVE_B_STAGE_ID,
      attempt: RETROSPECTIVE_B_ATTEMPT,
      armId: expected.armId,
      jobIdentity: expected.jobIdentity,
      nonce,
      consumedAt: expected.now,
      receiptPath,
      receiptSha256: identity.receiptSha256,
      datasetSha256: identity.datasetSha256,
      sourceSetSha256: identity.sourceSetSha256,
      policySha256: identity.policySha256,
      receiptSha256Bound: identity.receiptSha256,
    })}\n`, { flag: 'wx' });
  } catch {
    return { consumed: false, reason: 'RECEIPT_ALREADY_CONSUMED', markerPath: marker, markerSha256: null };
  }
  return { consumed: true, reason: null, markerPath: marker, markerSha256: sha256Text(fs.readFileSync(marker, 'utf8')) };
}

export interface AuthorizedArmInput {
  readonly receiptPath: string;
  readonly expected: ExpectedArmContext;
  readonly dataset: ShareDataset | null;
  readonly config: Arc1OriginalConfig | null;
  readonly decisionIndices: readonly number[];
  readonly admission: AdmissionResult | null;
  /**
   * Pure component-fault injection only; the real CLI accepts no runner override.
   *
   * There is NO caller-supplied path to the R15 artifact: the C4 arm always verifies
   * the R15 package at the FIXED protocol path (R1 IR03).
   */
  readonly runner?: typeof runShareArm;
}

export interface AuthorizedArmResult {
  readonly status: 'COMPLETED' | 'REFUSED' | 'FAILED';
  readonly refusalReason: string | null;
  readonly arm: ShareArmRunResult | null;
  readonly failure: { readonly armId: string; readonly code: string; readonly detail: string } | null;
  readonly consumed: boolean;
  /**
   * The number of PRODUCER ENTRIES.
   *
   * It is incremented BEFORE the runner is called, so a throw, a signal or a timeout
   * can never be reported as zero invocations (contract 1077 §4, R1 IR04).
   */
  readonly producerInvocations: number;
  /** The durable failure terminal of a consumed execution failure; null otherwise. */
  readonly failureTerminal: FailureTerminal | null;
  /** The create-only consumption marker path, when the receipt was consumed. */
  readonly consumptionMarkerPath: string | null;
}

/**
 * The authorised producer of ONE arm.
 *
 * The order is frozen: the signed per-arm receipt is validated against the expected
 * context FIRST, then the data admission must pass, then the receipt is consumed once,
 * and only then does the arm run. A failure never refunds the receipt (contract 1077 §4).
 *
 * The C4 arm additionally requires the ACTUAL R15 output manifest and the ACTUAL
 * independent verification result: their physical hashes are compared with the signed
 * claims. A caller-supplied boolean never satisfies the binding.
 */
export function executeAuthorizedArm(input: AuthorizedArmInput): AuthorizedArmResult {
  const refuse = (reason: string, consumed = false): AuthorizedArmResult => ({
    status: 'REFUSED',
    refusalReason: reason,
    arm: null,
    failure: null,
    consumed,
    producerInvocations: 0,
    failureTerminal: null,
    consumptionMarkerPath: null,
  });
  if (input.expected.maxInvocations <= 0) {
    return refuse('EXECUTION_NOT_AUTHORIZED:the economic budget of this invocation is zero');
  }
  if (input.dataset === null || input.admission === null) return refuse('ADMITTED_INPUT_REQUIRED');
  if (input.config === null) return refuse('ARM_CONFIG_REQUIRED');
  if (input.dataset.kind !== input.expected.kind) {
    return refuse(`EXECUTION_KIND_MISMATCH:${input.dataset.kind}!=${input.expected.kind}`);
  }
  if (input.dataset.mode !== RETROSPECTIVE_B_MODE) {
    return refuse(`EXECUTION_MODE_MISMATCH:${input.dataset.mode}`);
  }
  if (input.expected.feeBpsOneWay !== 5) return refuse('EXECUTION_FEE_MISMATCH');
  if (input.expected.initialCashFen !== 10_000_000) return refuse('EXECUTION_INITIAL_CASH_MISMATCH');
  if (!verifyOriginalConfig(input.config).ok) return refuse('EXECUTION_CONFIG_IDENTITY_MISMATCH');
  if (input.config.id !== input.expected.armId) return refuse('EXECUTION_ARM_MISMATCH');
  if (canonicalJson(input.decisionIndices) !== canonicalJson(input.dataset.decisionIndices)) return refuse('EXECUTION_WINDOW_MISMATCH');
  if (!fs.existsSync(input.receiptPath)) return refuse('EXECUTION_RECEIPT_INVALID:RECEIPT_MISSING');
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(input.receiptPath, 'utf8'));
  } catch {
    return refuse('EXECUTION_RECEIPT_INVALID:RECEIPT_NOT_JSON');
  }
  const validation = validateArmReceipt(parsed, input.expected);
  if (!validation.ok) return refuse(`EXECUTION_RECEIPT_INVALID:${validation.reasons.join(',')}`);
  const claims = (parsed as ArmExecutionReceipt).claims;
  const dataset = input.dataset;
  const actualDatasetSha256 = shareDatasetIdentitySha256(dataset);
  if (claims.datasetSha256 !== actualDatasetSha256) {
    return refuse(`EXECUTION_DATASET_MISMATCH:${claims.datasetSha256}!=${actualDatasetSha256}`);
  }
  const actualPolicySha256 = retrospectivePolicyIdentitySha256();
  if (claims.policySha256 !== actualPolicySha256) {
    return refuse(`EXECUTION_POLICY_MISMATCH:${claims.policySha256}!=${actualPolicySha256}`);
  }
  const actualSourceSet = actualSourceSetSha256();
  if (claims.sourceSetSha256 !== actualSourceSet) {
    return refuse(`EXECUTION_SOURCE_SET_MISMATCH:${claims.sourceSetSha256}!=${actualSourceSet}`);
  }
  const closure = verifyFrozenDependencyClosure();
  if (closure.failures.length > 0) return refuse(`EXECUTION_DEPENDENCY_CLOSURE_MISMATCH:${closure.failures.join(',')}`);
  if (claims.kind !== dataset.kind) {
    return refuse(`EXECUTION_KIND_MISMATCH:${claims.kind}!=${dataset.kind}`);
  }
  if (claims.fixtureId !== dataset.fixtureId) {
    return refuse(`EXECUTION_FIXTURE_MISMATCH:${claims.fixtureId}!=${dataset.fixtureId}`);
  }
  const decisionDates = dataset.decisionIndices.map((index) => dataset.calendar[index]);
  if (decisionDates.length === 0) return refuse('EXECUTION_WINDOW_MISMATCH');
  if (claims.firstDecision !== decisionDates[0] || claims.lastDecision !== decisionDates[decisionDates.length - 1]) {
    return refuse(`EXECUTION_WINDOW_MISMATCH:${claims.firstDecision}..${claims.lastDecision}`);
  }
  // IR03: the C4 arm is bound to the COMPLETE, physically verified and independently
  // verified R15 artifact at the FIXED protocol path. Two detached caller-named digests
  // are not a binding: the manifest, the payload, the verification result, the status,
  // the arm, the job and the identities are all checked here.
  if (input.expected.armId === ARC1_C4_CONFIG.id) {
    if (!claims.r15OutputManifestSha256 || !claims.r15VerificationSha256) {
      return refuse('EXECUTION_R15_BINDING_MISSING:the C4 receipt must bind the R15 output manifest and the independent verification hash');
    }
    const r15Root = armPackageRoot(ARC1_R15_CONFIG.id);
    const manifestPath = path.join(r15Root, 'manifest.json');
    const verificationPath = armVerificationPath(ARC1_R15_CONFIG.id);
    if (!fs.existsSync(manifestPath)) return refuse('EXECUTION_R15_ARTIFACT_ABSENT:the sealed R15 package is not at the fixed protocol path');
    if (!fs.existsSync(verificationPath)) return refuse('EXECUTION_R15_VERIFICATION_ABSENT:the independent R15 verification result is absent');
    const manifestDigest = sha256Text(fs.readFileSync(manifestPath, 'utf8'));
    if (manifestDigest !== claims.r15OutputManifestSha256) {
      return refuse(`EXECUTION_R15_MANIFEST_MISMATCH:${manifestDigest}!=${claims.r15OutputManifestSha256}`);
    }
    const verificationDigest = sha256Text(fs.readFileSync(verificationPath, 'utf8'));
    if (verificationDigest !== claims.r15VerificationSha256) {
      return refuse(`EXECUTION_R15_VERIFICATION_MISMATCH:${verificationDigest}!=${claims.r15VerificationSha256}`);
    }
    let verification: ArmVerificationResult;
    try {
      verification = JSON.parse(fs.readFileSync(verificationPath, 'utf8')) as ArmVerificationResult;
    } catch {
      return refuse('EXECUTION_R15_VERIFICATION_UNREADABLE');
    }
    if (verification.schemaVersion !== 'leader.retrospective-b.arm-verification.v1'
      || verification.ok !== true || verification.status !== 'COMPLETED'
      || verification.packageKind !== 'ONE_ARM'
      || verification.armId !== ARC1_R15_CONFIG.id
      || verification.jobIdentity !== input.expected.jobIdentity
      || verification.datasetSha256 !== actualDatasetSha256
      || verification.sourceSetSha256 !== actualSourceSet
      || verification.policySha256 !== actualPolicySha256
      || verification.manifestSha256 !== claims.r15OutputManifestSha256) {
      return refuse('EXECUTION_R15_VERIFICATION_NOT_BOUND:the verification result does not bind this job, arm, dataset, source set and policy');
    }
    // The physical artifact is verified AGAIN here, independently of the stored result.
    const reverified = verifySealedArmPackage({
      packageRoot: r15Root,
      expectedManifestSha256: claims.r15OutputManifestSha256,
      expectedPackageKind: 'ONE_ARM',
      expectedArmIds: [ARC1_R15_CONFIG.id],
      expectedJobIdentity: input.expected.jobIdentity,
      expectedDatasetSha256: actualDatasetSha256,
      expectedSourceSetSha256: actualSourceSet,
      expectedPolicySha256: actualPolicySha256,
    });
    if (!reverified.ok) {
      return refuse(`EXECUTION_R15_INDEPENDENT_VERIFICATION_FAILED:${reverified.findings.map((finding) => finding.id).join(',')}`);
    }
  }
  if (!input.admission.ready) return refuse('ADMISSION_BLOCKED:the data admission is not ready');
  const fieldGaps = validateShareDatasetFields(input.dataset, { requireExecutionBars: true, requireShareTaxProof: true });
  if (fieldGaps.some((entry) => entry.blocking)) {
    return refuse(`ADMISSION_BLOCKED:${fieldGaps.filter((entry) => entry.blocking).map((entry) => entry.id).join(',')}`);
  }
  const receiptSha256 = sha256Text(fs.readFileSync(input.receiptPath, 'utf8'));
  const consumption = consumeArmReceipt(input.receiptPath, input.expected, {
    receiptSha256, datasetSha256: actualDatasetSha256, sourceSetSha256: actualSourceSet, policySha256: actualPolicySha256,
  });
  if (!consumption.consumed) return refuse(`EXECUTION_RECEIPT_INVALID:${consumption.reason ?? 'UNKNOWN'}`);
  // IR04: the producer entry is COUNTED BEFORE the runner is called. A throw, a signal or
  // a timeout after this point is an execution failure with one producer invocation; it
  // never refunds the receipt and it never reports zero.
  let producerInvocations = 1;
  const markerPath = consumption.markerPath;
  let result: ShareArmRunResult;
  try {
    result = (input.runner ?? runShareArm)(input.dataset, input.config, input.decisionIndices);
  } catch (error) {
    return {
      status: 'FAILED',
      refusalReason: null,
      arm: null,
      failure: { armId: input.config.id, code: 'EXECUTION_RUNTIME_FAILURE', detail: String(error) },
      consumed: true,
      producerInvocations,
      consumptionMarkerPath: markerPath,
      failureTerminal: buildFailureTerminal({
        armId: input.config.id,
        status: 'FAILED',
        jobIdentity: input.expected.jobIdentity,
        receiptPath: input.receiptPath,
        receiptSha256,
        markerPath,
        markerSha256: consumption.markerSha256,
        producerInvocations,
        exitCode: null,
        signal: null,
        timeout: false,
        notStartedArms: [],
        persistedPaths: [],
      }),
    };
  }
  if (result.status === 'FAILED') {
    return {
      status: 'FAILED',
      refusalReason: null,
      arm: result,
      failure: result.failure === null ? null : { armId: result.armId, code: result.failure.code, detail: result.failure.detail },
      consumed: true,
      producerInvocations,
      consumptionMarkerPath: markerPath,
      failureTerminal: buildFailureTerminal({
        armId: result.armId,
        status: 'FAILED',
        jobIdentity: input.expected.jobIdentity,
        receiptPath: input.receiptPath,
        receiptSha256,
        markerPath,
        markerSha256: consumption.markerSha256,
        producerInvocations,
        exitCode: null,
        signal: null,
        timeout: false,
        notStartedArms: [],
        persistedPaths: [],
      }),
    };
  }
  return {
    status: 'COMPLETED',
    refusalReason: null,
    arm: result,
    failure: null,
    consumed: true,
    producerInvocations,
    consumptionMarkerPath: markerPath,
    failureTerminal: null,
  };
}

/** Build the durable failure terminal of a consumed execution failure. */
export function buildFailureTerminal(input: {
  readonly armId: string;
  readonly status: 'FAILED' | 'KILLED' | 'TIMED_OUT';
  readonly jobIdentity: string;
  readonly receiptPath: string | null;
  readonly receiptSha256: string | null;
  readonly markerPath: string | null;
  readonly markerSha256: string | null;
  readonly producerInvocations: number;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly timeout: boolean;
  readonly notStartedArms: readonly string[];
  readonly persistedPaths: readonly string[];
}): FailureTerminal {
  return {
    schemaVersion: 'leader.retrospective-b.failure-terminal.v1',
    stageId: RETROSPECTIVE_B_STAGE_ID,
    attempt: RETROSPECTIVE_B_ATTEMPT,
    armId: input.armId,
    status: input.status,
    jobIdentity: input.jobIdentity,
    receiptPath: input.receiptPath,
    receiptSha256: input.receiptSha256,
    consumptionMarkerPath: input.markerPath,
    consumptionMarkerSha256: input.markerSha256,
    producerInvocations: input.producerInvocations,
    exitCode: input.exitCode,
    signal: input.signal,
    timeout: input.timeout,
    lastCompleteSession: null,
    economicSuccess: null,
    notStartedArms: [...input.notStartedArms],
    persistedPaths: [...input.persistedPaths],
    retryForbidden: true,
    priorEconomicExecutions: 8,
    actualEconomicExecutions: input.producerInvocations,
  };
}

export {
  ONE_RATIONAL,
  ZERO_RATIONAL,
  sha256Text,
  retrospectivePolicyCanonicalText,
  retrospectivePolicyIdentitySha256,
  shareDatasetCanonicalObject,
  shareDatasetCanonicalText,
  shareDatasetIdentitySha256,
  RETROSPECTIVE_B_CONTRACT_VERSION,
  RETROSPECTIVE_B_POLICY,
  ControllerClaimKind,
};

// ---------------------------------------------------------------------------
// The independent sealed-package verification (R1 IR03 / IR06)
// ---------------------------------------------------------------------------

/**
 * The FIXED protocol path of the sealed package of one arm inside the owned job.
 *
 * The path is part of the frozen protocol and it is NEVER chosen by the caller: the C4
 * arm always verifies the R15 artifact at exactly this location, so a caller cannot
 * point the gate at two detached files of its own choosing.
 */
export function armPackageRoot(armId: string): string {
  return `/work/arms/${armId}`;
}

/** The FIXED protocol path of the dual-arm comparison package. */
export function comparisonPackageRoot(): string {
  return '/work/arms/comparison';
}

/**
 * The FIXED protocol path of the independent verification result of one arm.
 *
 * The verification result is a SIBLING of the sealed package and never a member of it:
 * the package keeps its exact file set, and the result that binds the next arm is a
 * separate, independently hashed artifact.
 */
export function armVerificationPath(armId: string): string {
  return `/work/arms/${armId}-verification.json`;
}

export interface SealedPackageVerificationInput {
  readonly packageRoot: string;
  /**
   * The INDEPENDENT pin of the manifest.
   *
   * It is supplied by the caller from OUTSIDE the package under verification. The
   * verifier never learns the pin from the package itself (R1 IR06).
   */
  readonly expectedManifestSha256: string;
  readonly expectedPackageKind: ScenarioPackageKind;
  /** The expected arms; when it is omitted the package declares them and is checked. */
  readonly expectedArmIds?: readonly string[];
  /** The expected job; when it is omitted the package declares it. */
  readonly expectedJobIdentity?: string;
  /** The expected dataset identity; when it is omitted the package declares it. */
  readonly expectedDatasetSha256?: string;
  /** The expected source-set identity; when it is omitted the package declares it. */
  readonly expectedSourceSetSha256?: string;
  /** The expected policy identity; when it is omitted the package declares it. */
  readonly expectedPolicySha256?: string;
  readonly expectedMode?: string;
}

interface PackageVerificationState {
  readonly findings: PackageVerificationFinding[];
  checks: number;
}

function packageFinding(state: PackageVerificationState, id: string, detail: string, locator: string): void {
  if (state.findings.length < 80) state.findings.push({ id, detail, locator });
}

function readPackageFile(root: string, relative: string): string | null {
  try { return fs.readFileSync(path.join(root, relative), 'utf8'); } catch { return null; }
}

function listPackageFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const absolute = path.join(directory, entry.name);
      const relative = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isSymbolicLink()) { found.push(relative); continue; }
      if (entry.isDirectory()) { walk(absolute, relative); continue; }
      found.push(relative);
    }
  };
  walk(root, '');
  return found.sort();
}

/**
 * Verify one sealed package against an INDEPENDENT manifest pin.
 *
 * The verification is structural (the exact file set, the pinned manifest, the per-file
 * hashes, the recomputed root hash) AND semantic (the stage, the attempt, the mode, the
 * package kind, the identities of the dataset, the source set and the policy, the
 * independent accounting audit and the screen/comparison semantics).
 *
 * Every identity is RECOMPUTED from the payload: the dataset from `inputs.json`, the
 * policy from `policy.json`, the source set from `source/sources.json`. A re-signed
 * payload, a re-signed manifest or a re-signed screen never passes.
 */
export function verifySealedArmPackage(input: SealedPackageVerificationInput): ArmVerificationResult {
  const state: PackageVerificationState = { findings: [], checks: 0 };
  const identity = {
    packageRoot: input.packageRoot,
    packageKind: input.expectedPackageKind,
    armId: '',
    mode: input.expectedMode ?? RETROSPECTIVE_B_MODE,
    stageId: RETROSPECTIVE_B_STAGE_ID,
    attempt: RETROSPECTIVE_B_ATTEMPT,
    jobIdentity: '',
    datasetSha256: '',
    sourceSetSha256: '',
    policySha256: '',
    contractSha256: RETROSPECTIVE_B_BOUND_HASHES.contract,
    inputManifestSha256: RETROSPECTIVE_B_BOUND_HASHES.inputs,
    receiptSha256: null as string | null,
    manifestSha256: '',
    rootSha256: '',
  };
  const finish = (ok: boolean, status: 'COMPLETED' | 'FAILED' | 'ABSENT', extra: Partial<ArmVerificationResult> = {}): ArmVerificationResult => ({
    schemaVersion: 'leader.retrospective-b.arm-verification.v1',
    ...identity, ...extra, ok, status, checks: state.checks, findings: [...state.findings],
  });

  if (!fs.existsSync(input.packageRoot)) {
    packageFinding(state, 'V.ROOT', 'the sealed package root does not exist', input.packageRoot);
    return finish(false, 'ABSENT');
  }
  if (fs.lstatSync(input.packageRoot).isSymbolicLink() || !fs.lstatSync(input.packageRoot).isDirectory()) {
    packageFinding(state, 'V.PATH', 'the sealed package root must be a real directory', input.packageRoot);
    return finish(false, 'ABSENT');
  }

  // ---- the exact file set ----
  state.checks += 1;
  const actual = listPackageFiles(input.packageRoot);
  const expectedFiles = [...(input.expectedPackageKind === 'SYNTHETIC_CATALOGUE'
    ? RETROSPECTIVE_B_CATALOGUE_PACKAGE_FILES
    : RETROSPECTIVE_B_PACKAGE_FILES)].sort();
  const extra = actual.filter((file) => !expectedFiles.includes(file));
  const missing = expectedFiles.filter((file) => !actual.includes(file));
  if (extra.length > 0) packageFinding(state, 'V.FILE_SET', `the package carries ${extra.length} unexpected file(s): ${extra.join(',')}`, input.packageRoot);
  if (missing.length > 0) packageFinding(state, 'V.FILE_SET', `the package is missing ${missing.length} file(s): ${missing.join(',')}`, input.packageRoot);

  // ---- the INDEPENDENT pin of the manifest ----
  const manifestText = readPackageFile(input.packageRoot, 'manifest.json');
  if (manifestText === null) {
    packageFinding(state, 'V.MANIFEST', 'the manifest is absent', 'manifest.json');
    return finish(false, 'ABSENT');
  }
  const manifestSha256 = sha256Text(manifestText);
  state.checks += 1;
  if (manifestSha256 !== input.expectedManifestSha256) {
    packageFinding(state, 'V.MANIFEST_PIN', `the manifest sha256 ${manifestSha256} is not the independently pinned ${input.expectedManifestSha256}`, 'manifest.json');
    return finish(false, 'FAILED', { manifestSha256 });
  }
  identity.manifestSha256 = manifestSha256;
  let manifest: {
    schemaVersion?: string; stageId?: string; attempt?: string; profileId?: string; mode?: string;
    packageKind?: string; armIds?: string[]; jobIdentity?: string; datasetSha256?: string; sourceSetSha256?: string;
    policySha256?: string; receiptSha256?: string | null; files?: { path: string; bytes: number; sha256: string }[]; rootSha256?: string;
  };
  try { manifest = JSON.parse(manifestText) as typeof manifest; }
  catch { packageFinding(state, 'V.MANIFEST', 'the manifest is not valid JSON', 'manifest.json'); return finish(false, 'FAILED'); }
  if (!Array.isArray(manifest.files)) {
    packageFinding(state, 'V.MANIFEST', 'the manifest files must be an array', 'manifest.json');
    return finish(false, 'FAILED');
  }
  identity.rootSha256 = manifest.rootSha256 ?? '';
  state.checks += 1;
  if (manifest.stageId !== RETROSPECTIVE_B_STAGE_ID) packageFinding(state, 'V.MANIFEST', `the stage id of the manifest is ${manifest.stageId}`, 'manifest.json');
  if (manifest.attempt !== RETROSPECTIVE_B_ATTEMPT) packageFinding(state, 'V.MANIFEST', `the attempt of the manifest is ${manifest.attempt}`, 'manifest.json');
  if (manifest.mode !== RETROSPECTIVE_B_MODE) packageFinding(state, 'V.MANIFEST', `the mode of the manifest is ${manifest.mode}`, 'manifest.json');
  if (manifest.packageKind !== undefined && manifest.packageKind !== input.expectedPackageKind) {
    packageFinding(state, 'V.MANIFEST', `the package kind of the manifest is ${manifest.packageKind}`, 'manifest.json');
  }
  const declared = manifest.files.map((file) => file.path).sort();
  state.checks += 1;
  if (canonicalJson(declared) !== canonicalJson(expectedFiles.filter((file) => file !== 'manifest.json' && file !== 'SHA256SUMS'))) {
    packageFinding(state, 'V.MANIFEST', `the manifest declares ${declared.join(',')}`, 'manifest.json');
  }
  for (const file of manifest.files) {
    if (typeof file.path !== 'string' || !expectedFiles.includes(file.path) || file.path === 'manifest.json' || file.path === 'SHA256SUMS') {
      packageFinding(state, 'V.PATH', 'an untrusted manifest path is refused before reading it', String(file.path));
      continue;
    }
    const absolute = path.join(input.packageRoot, file.path);
    if (!fs.existsSync(absolute)) {
      packageFinding(state, 'V.MANIFEST', `the manifest declares the missing file ${file.path}`, file.path);
      continue;
    }
    state.checks += 1;
    const bytes = fs.statSync(absolute).size;
    const digest = sha256Text(fs.readFileSync(absolute, 'utf8'));
    if (bytes !== file.bytes || digest !== file.sha256) {
      packageFinding(state, 'V.MANIFEST', `the file ${file.path} does not match the manifest`, file.path);
    }
  }
  state.checks += 1;
  const recomputedRoot = canonicalSha256(manifest.files
    .slice()
    .sort((left, right) => left.path.localeCompare(right.path))
    .map((file) => ({ path: file.path, sha256: file.sha256 })));
  if (recomputedRoot !== manifest.rootSha256) {
    packageFinding(state, 'V.MANIFEST', 'the root hash of the manifest was re-signed over a changed payload', 'manifest.json');
  }
  const sumsText = readPackageFile(input.packageRoot, 'SHA256SUMS');
  if (sumsText === null) packageFinding(state, 'V.SUMS', 'the checksum file is absent', 'SHA256SUMS');
  else {
    const sumPaths: string[] = [];
    for (const line of sumsText.split('\n').filter((entry) => entry.trim().length > 0)) {
      const parts = line.split(/\s+/);
      const digest = parts[0];
      const relative = parts[1];
      if (!/^[a-f0-9]{64}$/.test(digest ?? '') || !relative || parts.length !== 2) {
        packageFinding(state, 'V.SUMS', `the malformed checksum line ${line}`, 'SHA256SUMS');
        continue;
      }
      if (!expectedFiles.includes(relative) || relative === 'SHA256SUMS') {
        packageFinding(state, 'V.PATH', 'an untrusted checksum path is refused before reading it', relative);
        continue;
      }
      sumPaths.push(relative);
      const absolute = path.join(input.packageRoot, relative);
      if (!fs.existsSync(absolute)) {
        packageFinding(state, 'V.SUMS', `the checksum line refers to the missing file ${relative}`, 'SHA256SUMS');
        continue;
      }
      state.checks += 1;
      if (sha256Text(fs.readFileSync(absolute, 'utf8')) !== digest) {
        packageFinding(state, 'V.SUMS', `the file ${relative} does not match its checksum`, relative);
      }
    }
    state.checks += 1;
    if (canonicalJson(sumPaths.sort()) !== canonicalJson(expectedFiles.filter((file) => file !== 'SHA256SUMS'))) {
      packageFinding(state, 'V.SUMS', 'the checksum paths must cover each expected file exactly once', 'SHA256SUMS');
    }
  }
  if (state.findings.length > 0) return finish(false, 'FAILED');

  // ---- the identities of the config ----
  const configText = readPackageFile(input.packageRoot, 'config.json');
  if (configText === null) {
    packageFinding(state, 'V.CONFIG', 'the config is absent', 'config.json');
    return finish(false, 'FAILED');
  }
  let config: {
    stageId?: string; attempt?: string; mode?: string; packageKind?: string; armIds?: string[]; jobIdentity?: string;
    datasetSha256?: string; sourceSetSha256?: string; policySha256?: string; contractSha256?: string; inputManifestSha256?: string;
    datasetKind?: string; receiptSha256?: string | null; expectations?: unknown[];
  };
  try { config = JSON.parse(configText) as typeof config; }
  catch { packageFinding(state, 'V.CONFIG', 'the config is not valid JSON', 'config.json'); return finish(false, 'FAILED'); }
  identity.jobIdentity = config.jobIdentity ?? '';
  identity.datasetSha256 = config.datasetSha256 ?? '';
  identity.sourceSetSha256 = config.sourceSetSha256 ?? '';
  identity.policySha256 = config.policySha256 ?? '';
  identity.receiptSha256 = config.receiptSha256 ?? null;
  const armIds = input.expectedArmIds ?? config.armIds ?? [];
  identity.armId = armIds.join('+');
  state.checks += 1;
  if (config.stageId !== RETROSPECTIVE_B_STAGE_ID) packageFinding(state, 'V.CONFIG', `the stage id of the config is ${config.stageId}`, 'config.json');
  if (config.attempt !== RETROSPECTIVE_B_ATTEMPT) packageFinding(state, 'V.CONFIG', `the attempt of the config is ${config.attempt}`, 'config.json');
  if (config.mode !== RETROSPECTIVE_B_MODE) packageFinding(state, 'V.CONFIG', `the mode of the config is ${config.mode}`, 'config.json');
  if (config.packageKind !== undefined && config.packageKind !== input.expectedPackageKind) {
    packageFinding(state, 'V.CONFIG', `the package kind of the config is ${config.packageKind}`, 'config.json');
  }
  if (input.expectedJobIdentity !== undefined && config.jobIdentity !== input.expectedJobIdentity) {
    packageFinding(state, 'V.CONFIG', `the job identity of the config is ${config.jobIdentity}`, 'config.json');
  }
  if (input.expectedDatasetSha256 !== undefined && config.datasetSha256 !== input.expectedDatasetSha256) {
    packageFinding(state, 'V.CONFIG', `the dataset identity of the config is ${config.datasetSha256}`, 'config.json');
  }
  if (input.expectedSourceSetSha256 !== undefined && config.sourceSetSha256 !== input.expectedSourceSetSha256) {
    packageFinding(state, 'V.CONFIG', `the source set identity of the config is ${config.sourceSetSha256}`, 'config.json');
  }
  if (input.expectedPolicySha256 !== undefined && config.policySha256 !== input.expectedPolicySha256) {
    packageFinding(state, 'V.CONFIG', `the policy identity of the config is ${config.policySha256}`, 'config.json');
  }
  if (config.contractSha256 !== undefined && config.contractSha256 !== RETROSPECTIVE_B_BOUND_HASHES.contract) {
    packageFinding(state, 'V.CONFIG', `the contract identity of the config is ${config.contractSha256}`, 'config.json');
  }
  if (config.inputManifestSha256 !== undefined && config.inputManifestSha256 !== RETROSPECTIVE_B_BOUND_HASHES.inputs) {
    packageFinding(state, 'V.CONFIG', `the input manifest identity of the config is ${config.inputManifestSha256}`, 'config.json');
  }
  state.checks += 1;
  if (canonicalJson([...(config.armIds ?? [])].sort()) !== canonicalJson([...armIds].sort())) {
    packageFinding(state, 'V.CONFIG', `the arm set of the config is ${(config.armIds ?? []).join(',')}`, 'config.json');
  }
  // ---- the policy is RECOMPUTED from the payload ----
  const policyText = readPackageFile(input.packageRoot, 'policy.json');
  if (policyText === null) {
    packageFinding(state, 'V.POLICY', 'the policy is absent', 'policy.json');
  } else {
    // The policy of the package must BE the frozen policy of this stage, byte for byte
    // after the single trailing newline that a text file may carry.
    state.checks += 1;
    const canonicalPolicy = retrospectivePolicyCanonicalText();
    if (policyText.replace(/\n$/, '') !== canonicalPolicy) {
      packageFinding(state, 'V.POLICY', 'the policy of the package is not the frozen policy of this stage', 'policy.json');
    }
    state.checks += 1;
    if (identity.policySha256 !== sha256Text(canonicalPolicy)) {
      packageFinding(state, 'V.POLICY', `the declared policy identity is ${identity.policySha256}`, 'policy.json');
    }
  }
  // ---- the source set is RECOMPUTED from the payload ----
  const sourceText = readPackageFile(input.packageRoot, 'source/sources.json');
  if (sourceText === null) {
    packageFinding(state, 'V.SOURCE', 'the source snapshot is absent', 'source/sources.json');
  } else {
    try {
      const source = JSON.parse(sourceText) as { files?: { path: string; sha256: string }[]; sources?: Record<string, string> };
      const recomputed = canonicalSha256(Object.fromEntries((source.files ?? [])
        .map((file) => [file.path, file.sha256]).sort(([left], [right]) => String(left).localeCompare(String(right)))));
      state.checks += 1;
      if (recomputed !== identity.sourceSetSha256) {
        packageFinding(state, 'V.SOURCE', `the source set identity is ${recomputed}, the config declares ${identity.sourceSetSha256}`, 'source/sources.json');
      }
      state.checks += 1;
      for (const file of source.files ?? []) {
        const content = (source.sources ?? {})[file.path];
        if (typeof content !== 'string' || sha256Text(content) !== file.sha256) {
          packageFinding(state, 'V.SOURCE', `the snapshot of ${file.path} does not match its hash`, file.path);
        }
      }
    } catch {
      packageFinding(state, 'V.SOURCE', 'the source snapshot is not valid JSON', 'source/sources.json');
    }
  }

  // ---- the dataset and the independent accounting audit ----
  const inputsText = readPackageFile(input.packageRoot, 'inputs.json');
  if (inputsText === null) {
    packageFinding(state, 'V.INPUTS', 'the inputs are absent', 'inputs.json');
    return finish(false, 'FAILED');
  }
  let dataset: ShareDataset;
  try { dataset = deserializeShareDataset(JSON.parse(inputsText)); }
  catch (error) {
    packageFinding(state, 'V.INPUTS', `the inputs are not a canonical dataset (${error instanceof Error ? error.message : String(error)})`, 'inputs.json');
    return finish(false, 'FAILED');
  }
  state.checks += 1;
  const datasetSha256 = shareDatasetIdentitySha256(dataset);
  if (datasetSha256 !== identity.datasetSha256) {
    packageFinding(state, 'V.INPUTS', `the recomputed dataset identity is ${datasetSha256}, the config declares ${identity.datasetSha256}`, 'inputs.json');
  }
  if (dataset.mode !== RETROSPECTIVE_B_MODE) {
    packageFinding(state, 'V.INPUTS', `the mode of the dataset is ${dataset.mode}`, 'inputs.json');
  }
  const readLines = <T>(relative: string): T[] => {
    const text = readPackageFile(input.packageRoot, relative);
    if (text === null) return [];
    return text.split('\n').filter((line) => line.trim().length > 0).map((line) => JSON.parse(line) as T);
  };
  const sessions = readLines<import('./independent-audit.js').PersistedShareSession>('sessions.jsonl');
  const decisions = readLines<import('./independent-audit.js').PersistedShareDecision>('decisions.jsonl');
  const finalStates = (() => {
    const text = readPackageFile(input.packageRoot, 'final-state.json');
    if (text === null) return [];
    try { return (JSON.parse(text) as { arms: import('./independent-audit.js').PersistedShareArm['finalState'][] }).arms; }
    catch { return []; }
  })();
  const report = (() => {
    const text = readPackageFile(input.packageRoot, 'report.json');
    if (text === null) return null;
    try {
      return JSON.parse(text) as {
        arms: (import('./independent-audit.js').PersistedShareArm['report'] & { fixtureId?: string; status?: string; failure?: unknown })[];
        status?: string; failure?: unknown; producerInvocations?: number; realEconomicProducerInvocations?: number; economicMetrics?: unknown;
      };
    } catch { return null; }
  })();
  if (!report || !Array.isArray(report.arms)) {
    packageFinding(state, 'V.REPORT', 'the report is absent or malformed', 'report.json');
    return finish(false, 'FAILED');
  }
  state.checks += 1;
  if (report.status !== 'COMPLETED') packageFinding(state, 'V.REPORT', `the status of the report is ${report.status}`, 'report.json');
  state.checks += 1;
  if (report.economicMetrics !== null && report.economicMetrics !== undefined) {
    packageFinding(state, 'V.REPORT', 'the report of a sealed package never carries economic metrics', 'report.json');
  }
  const expectedArmKeys = [...armIds].sort();
  state.checks += 1;
  if (canonicalJson(report.arms.map((row) => row.armId).sort()) !== canonicalJson(expectedArmKeys)) {
    packageFinding(state, 'V.REPORT', `the arm set of the report is ${report.arms.map((row) => row.armId).join(',')}`, 'report.json');
  }
  const arms: import('./independent-audit.js').PersistedShareArm[] = [];
  for (const armId of armIds) {
    const record = report.arms.find((row) => row.armId === armId);
    if (!record) { packageFinding(state, 'V.REPORT', `the report has no arm ${armId}`, 'report.json'); continue; }
    const { fixtureId: _fixtureId, status, failure, ...economics } = record;
    if (status !== 'COMPLETED') packageFinding(state, 'V.REPORT', `the status of the arm ${armId} is ${status}`, 'report.json');
    if (failure !== null && failure !== undefined) packageFinding(state, 'V.REPORT', `the arm ${armId} carries a failure`, 'report.json');
    const finalState = finalStates.find((row) => row.armId === armId);
    if (!finalState) { packageFinding(state, 'V.FINAL_STATE', `the final state of the arm ${armId} is absent`, 'final-state.json'); continue; }
    arms.push({
      armId,
      fixtureId: record.fixtureId ?? '',
      sessions: sessions.filter((row) => row.armId === armId),
      decisions: decisions.filter((row) => row.armId === armId),
      finalState,
      report: economics,
    });
  }
  const expectations = (config.expectations ?? []) as import('./independent-audit.js').FixtureExpectation[];
  const audit = auditShareCandidate({
    dataset, arms, expectedArmIds: armIds, expectations,
  }, [ARC1_R15_CONFIG, ARC1_C4_CONFIG]);
  state.checks += audit.checks;
  if (!audit.ok) {
    for (const finding of audit.findings.slice(0, 20)) {
      packageFinding(state, `V.${finding.id}`, finding.detail, finding.locator);
    }
  }
  // ---- the SEMANTIC screen and comparison ----
  const screenText = readPackageFile(input.packageRoot, 'screen.json');
  if (screenText === null) {
    packageFinding(state, 'V.SCREEN', 'the screen file is absent', 'screen.json');
  } else {
    let screen: { kind?: string; armId?: string; screen?: unknown; comparison?: unknown; r15?: unknown; c4?: unknown };
    try { screen = JSON.parse(screenText) as typeof screen; }
    catch { screen = {}; packageFinding(state, 'V.SCREEN', 'the screen file is not valid JSON', 'screen.json'); }
    state.checks += 1;
    if (screen.kind !== undefined && screen.kind !== input.expectedPackageKind) {
      packageFinding(state, 'V.SCREEN', `the screen kind is ${screen.kind}`, 'screen.json');
    }
    if (input.expectedPackageKind === 'ONE_ARM') {
      const armId = armIds[0];
      const persisted = arms.find((row) => row.armId === armId)?.report.screen;
      state.checks += 1;
      if (canonicalJson(screen.screen) !== canonicalJson(persisted)) {
        packageFinding(state, 'V.SCREEN', 'the screen file does not agree with the persisted arm screen', 'screen.json');
      }
      state.checks += 1;
      if (screen.armId !== undefined && screen.armId !== armId) {
        packageFinding(state, 'V.SCREEN', `the screen arm is ${screen.armId}`, 'screen.json');
      }
    } else if (input.expectedPackageKind === 'DUAL_ARM') {
      const r15 = arms.find((row) => row.armId === ARC1_R15_CONFIG.id)?.report.screen ?? null;
      const c4 = arms.find((row) => row.armId === ARC1_C4_CONFIG.id)?.report.screen ?? null;
      const comparison = compareArmScreens(r15, c4);
      state.checks += 1;
      if (canonicalJson(screen.comparison) !== canonicalJson(comparison)) {
        packageFinding(state, 'V.SCREEN', 'the comparison does not agree with the independent reconstruction', 'screen.json');
      }
      state.checks += 1;
      if (canonicalJson(screen.r15) !== canonicalJson(r15) || canonicalJson(screen.c4) !== canonicalJson(c4)) {
        packageFinding(state, 'V.SCREEN', 'the arm screens of the comparison do not agree with the independent reconstruction', 'screen.json');
      }
    }
  }
  const ok = state.findings.length === 0;
  return finish(ok, ok ? 'COMPLETED' : 'FAILED');
}
