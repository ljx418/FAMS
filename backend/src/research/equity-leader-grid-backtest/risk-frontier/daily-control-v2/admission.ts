/**
 * Share lifecycle V2 — the input admission layer and the trusted execution gate.
 *
 * The admission layer answers ONE question before any economic output may exist: are the
 * inputs complete enough to submit a transaction? It never calls a producer, it never
 * produces an order and it never fills a gap with an assumption (contract 965 §4).
 *
 * Three admission paths exist and they never mix:
 *
 *   1. the SYNTHETIC path: a fixture with the real action fields of 966, whose synthetic
 *      parts (initial position, prices, rules, share tax policy) are explicitly
 *      synthetic and never a real strategy position or a real return;
 *   2. the REAL_PROJECTION path: a READ-ONLY projection of the sealed actual sources of
 *      960. It never produces an economic output, it never runs a producer and it keeps
 *      every remaining UNKNOWN (rights coverage, the historical availability of the
 *      action and ex-reference facts, the share tax and the dated execution rules) as a
 *      BLOCKING gap;
 *   3. the trusted execution gate: a real or fixture execution is possible only with a
 *      receipt that the native controller signed with the fixed Ed25519 root key of 966
 *      and only when every bound claim matches the expected context that the CALLER
 *      cannot supply (contract 965 M7).
 *
 * REUSE AND DELTA against daily-control V1 `admission.ts`
 * (sha256 f8b448066fbe86f9a6788fc89261e2863844471179ae40d814c0444cbd7ca09f):
 *   - the admission gap shape, the denominators and the "economic metrics are never
 *     produced by the admission layer" rule are UNCHANGED;
 *   - V1 hard-refused every REAL_PROJECTION and hard-coded a zero economic budget.
 *     V2 does NOT: the reachability of the real runner depends on a signed receipt and
 *     on a passing admission, and the current budget of this stage is zero because no
 *     receipt exists (contract 965 M7).
 *   - V1 read the corporate actions of the bound projection as cash-only. V2 builds a
 *     NEW projection from the sealed raw provider fields of 960 and from the external
 *     anchors of 966; it never calls the old fixed D04/D05/E01 fact report.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createPublicKey, verify as verifySignature } from 'node:crypto';
import {
  ARC1_C4_CONFIG,
  ARC1_C4_CONFIG_SHA256,
  ARC1_R15_CONFIG,
  ARC1_R15_CONFIG_SHA256,
  Arc1OriginalConfig,
  CONTROLLER_PUBLIC_KEY_PEM,
  CONTROLLER_PUBLIC_KEY_SHA256,
  ControllerClaimKind,
  FIXED_WINDOW_SESSIONS,
  ONE_RATIONAL,
  SHARE_LIFECYCLE_ATTEMPT,
  SHARE_LIFECYCLE_BOUND_HASHES,
  SHARE_LIFECYCLE_CONTRACT_VERSION,
  SHARE_LIFECYCLE_POLICY,
  SHARE_LIFECYCLE_PROFILE_ID,
  SHARE_LIFECYCLE_SOURCE_FILES,
  SHARE_LIFECYCLE_STAGE_ID,
  SHARE_SOURCE_ANCHORS,
  SEALED_FACT_FILES,
  SEALED_FACT_ROOT,
  SEALED_FACT_ROOT_SHA256,
  ShareDataset,
  ShareLifecycleAction,
  ShareLifecycleFailure,
  ZERO_RATIONAL,
  canonicalJson,
  shareDatasetCanonicalObject,
  shareDatasetCanonicalText,
  shareDatasetIdentitySha256,
  approvedFactEvidence,
  canonicalSha256,
  normalizeShareActions,
  rationalFromDecimal,
  resolveApplicableLimit,
  sha256Bytes,
  sha256Text,
  sharePolicyCanonicalText,
  sharePolicyIdentitySha256,
  shareAnchorOf,
  verifyOriginalConfig,
} from './contracts.js';
import { actionKindOf, hasShareComponent } from './actions.js';
import { ShareArmsRunResult, runShareArms } from './session.js';
import { validateDatasetFields as validateV1NumericFields } from '../daily-control-v1/admission.js';
import type { DailyDataset } from '../daily-control-v1/contracts.js';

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
  readonly kind: 'SYNTHETIC' | 'SYNTHETIC_WITH_REAL_ACTION_FIELDS' | 'REAL_PROJECTION';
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
  readonly projection?: {
    readonly datasetSha256: string;
    readonly parentCount: number;
    readonly rawRows: number;
    readonly applicableSymbols: number;
    readonly evidenceLedger: readonly Record<string, unknown>[];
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
 * The canonical text of ONE dataset: canonical JSON WITHOUT a trailing newline.
 *
 * This is the identity of the dataset that actually enters a runner. It is computed from
 * the dataset object itself, never from a caller-supplied value, so a receipt can never
 * be replayed on a different input.
 */
/**
 * The identity of the eleven allow-listed source files, recomputed from the files that
 * are actually on disk in this runtime.
 */
export function actualSourceSetSha256(repoRoot = '/repo'): string {
  const hashes: Record<string, string> = {};
  for (const relative of SHARE_LIFECYCLE_SOURCE_FILES) {
    const absolute = path.join(repoRoot, relative);
    hashes[relative] = fs.existsSync(absolute) ? sha256Text(fs.readFileSync(absolute, 'utf8')) : 'missing';
  }
  return canonicalSha256(Object.fromEntries(Object.entries(hashes).sort(([left], [right]) => left.localeCompare(right))));
}

/** Verify the frozen dependency closure, not only this version's eleven editable files. */
export function verifyFrozenDependencyClosure(repoRoot = '/repo'): { verified: number; failures: string[] } {
  const relative = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/966_SHARE_LIFECYCLE_V2_INPUT_MANIFEST.json';
  const failures: string[] = [];
  let verified = 0;
  const seen = new Set<string>();
  const read = (file: string, digest: string): { files: { path: string; bytes: number; sha256: string }[]; inheritedDependencyManifest?: string } | null => {
    try {
      const bytes = fs.readFileSync(path.join(repoRoot, file));
      if (sha256Bytes(bytes) !== digest) { failures.push(`${file}:digest`); return null; }
      return JSON.parse(bytes.toString('utf8'));
    } catch { failures.push(`${file}:unreadable`); return null; }
  };
  const top = read(relative, SHARE_LIFECYCLE_BOUND_HASHES.inputs);
  if (!top || !Array.isArray(top.files)) return { verified, failures: [...failures, 'input_manifest_invalid'] };
  const entries = [...top.files];
  if (top.inheritedDependencyManifest) {
    const bound = top.files.find((entry) => entry.path === top.inheritedDependencyManifest);
    const inherited = bound ? read(bound.path, bound.sha256) : null;
    if (!inherited || !Array.isArray(inherited.files)) failures.push('inherited_manifest_invalid');
    else entries.push(...inherited.files);
  } else failures.push('inherited_manifest_missing');
  for (const entry of entries) {
    if (seen.has(entry.path)) continue;
    seen.add(entry.path);
    if (path.isAbsolute(entry.path) || entry.path.split('/').includes('..')) { failures.push(`${entry.path}:unsafe_path`); continue; }
    try {
      const direct = path.join(repoRoot, entry.path);
      // The sandbox intentionally does not mount legacy staging. A controller may
      // provide the exact already-frozen source bytes by their signed content hash;
      // no path substitution, candidate assertion or new source hash is accepted.
      const frozenCopy = path.join('/work/frozen-dependencies', entry.sha256);
      const bytes = fs.readFileSync(fs.existsSync(direct) ? direct : frozenCopy);
      if (bytes.length !== entry.bytes || sha256Bytes(bytes) !== entry.sha256) failures.push(`${entry.path}:digest_or_size`);
      else verified += 1;
    } catch { failures.push(`${entry.path}:unreadable`); }
  }
  return { verified, failures };
}

// ---------------------------------------------------------------------------
// The shared field and dependency validation of V2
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

function consecutiveFiniteCloses(series: readonly (number | null)[], sessionIndex: number): number {
  let count = 0;
  for (let index = sessionIndex; index >= 0; index -= 1) {
    const value = series[index];
    if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) break;
    count += 1;
  }
  return count;
}

function consecutiveFiniteVolumes(series: readonly (number | null)[], sessionIndex: number): number {
  let count = 0;
  for (let index = sessionIndex; index >= 0; index -= 1) {
    const value = series[index];
    if (value === null || value === undefined || !Number.isFinite(value) || value < 0) break;
    count += 1;
  }
  return count;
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
 * The shared field and dependency validation of one V2 dataset.
 *
 * It keeps every V1 obligation that did not expire (the warm-up, the benchmark and group
 * chains, the finite and positive values, the D and E indices, the dated rules known at
 * D, the OHLC geometry, the next-E rule) and it adds the V2 obligations: the share
 * action fields, the adjacency of the record and the ex session, the coverage evidence,
 * the rights coverage, the ex reference and the share tax.
 */
export function validateShareDatasetFields(
  dataset: ShareDataset,
  options: ShareFieldValidationOptions,
): AdmissionGap[] {
  // Reuse only the inherited numerical/rule obligations. The original, unmodified
  // share actions are validated separately below; they are never retyped as cash.
  const numericView: DailyDataset = { ...dataset,
    kind: dataset.kind === 'REAL_PROJECTION' ? 'REAL_PROJECTION' : 'SYNTHETIC', corporateActions: [] };
  const gaps: AdmissionGap[] = validateV1NumericFields(numericView, {
    listingEvidence: options.listingEvidence ?? dataset.listingEvidence ?? new Map(), requireExecutionBars: options.requireExecutionBars,
  }).filter((entry) => entry.id !== 'F.RULE' && entry.id !== 'F.ACTION_SET_EMPTY');
  // Unlisted source-backed parents remain in the denominator but have no order-rule
  // obligation before their listing; do not fill their ST status with a fake value.
  let ruleFailures = 0;
  let statusTimeFailures = 0;
  const approvedStatusFacts = dataset.kind === 'REAL_PROJECTION' ? approvedFactEvidence(dataset) : null;
  for (const index of dataset.decisionIndices) for (const symbol of dataset.symbols) {
    if (!Number.isSafeInteger(index) || !dataset.calendar[index + 1]) continue;
    const listing = (options.listingEvidence ?? dataset.listingEvidence)?.get(symbol);
    if (listing && listing.listingDate > dataset.calendar[index + 1]) continue;
    if (dataset.kind === 'REAL_PROJECTION' && !approvedStatusFacts?.documents.some((document) =>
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
  if (statusTimeFailures > 0) gaps.push(gap('F.STATUS_AVAILABILITY', 'dated_status_historical_availability', 'external_blocker', true,
    `${statusTimeFailures} recovered status values lack separate proof that they were available by D`, 'dataset.stStatus', statusTimeFailures, 0));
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
    const executionIndex = index + 1;
    if (executionIndex >= calendar.length) {
      gaps.push(gap('F.NEXT_E', 'window_identity', 'implementation_defect', true, 'a decision session has no next execution session', `dataset.decisionIndices[${index}]`));
      continue;
    }
    for (const symbol of dataset.symbols) {
      const closes = dataset.qfqClose.get(symbol);
      const volumes = dataset.volume.get(symbol);
      if (!closes || !volumes) continue;
      // The inherited validator above owns warm-up and its source-IPO exemptions.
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
    if (geometryFailures) gaps.push(gap('F.OHLC_GEOMETRY', 'raw_ohlc_geometry', dataset.kind === 'REAL_PROJECTION' ? 'external_blocker' : 'implementation_defect', true,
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

/** The V2-specific obligations of the corporate-action set. */
export function validateShareActions(dataset: ShareDataset, requireShareTaxProof: boolean): AdmissionGap[] {
  const gaps: AdmissionGap[] = [];
  const approved = approvedFactEvidence(dataset);
  const unavailable: GapClass = dataset.kind === 'REAL_PROJECTION' ? 'external_blocker' : 'implementation_defect';
  const doc = (sha: string | null | undefined, purpose: string, symbol: string, from: string, through: string) => approved?.documents.find((row) =>
    row.sha256 === sha && row.purpose === purpose && row.symbols.includes(symbol) && row.fromDate <= from && row.throughDate >= through);
  const syntheticCoverage = dataset.kind !== 'REAL_PROJECTION' && dataset.generator?.fixtureId === dataset.fixtureId
    && dataset.generator?.kind === dataset.kind && dataset.generator?.rightsCoverage === 'SYNTHETIC_PROVEN_NO_RIGHTS_COMPONENT'
    && dataset.generator?.coverageSourceSha256 === 'c0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ff'
    && [...SHARE_SOURCE_ANCHORS.map((anchor) => `share-v2-${anchor.symbol}-2009`), 'share-v2-synthetic-pending'].includes(dataset.fixtureId);
  const first = dataset.calendar[dataset.decisionIndices[0]], last = dataset.calendar[dataset.executionIndices.at(-1)!];
  if (dataset.kind === 'REAL_PROJECTION' && !approved) gaps.push(gap('A.FACT_APPROVAL', 'source_authority', 'external_blocker', true,
    'no fixed-root approval binds the complete qualified dataset and its actual evidence bytes', dataset.fixtureId));
  if (approved && (dataset.kind === 'REAL_PROJECTION' || approved.intervals.length > 0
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
  const calendar = dataset.calendar;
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
    if (dataset.kind === 'REAL_PROJECTION' && (!action.availableAt || !isIsoDate(action.availableAt)
      || action.availableAt > action.recordDate || doc(action.availabilitySourceSha256, 'ACTION_AVAILABILITY', action.symbol, action.recordDate, action.recordDate)?.availableAt !== action.availableAt)) {
      gaps.push(gap('A.ACTION_AVAILABILITY', 'historical_availability', 'external_blocker', true,
        'action availability must be independently proved by record-close; an announcement date or observation time alone is insufficient', action.actionId));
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
    const recordIndex = calendar.indexOf(action.recordDate);
    const exIndex = calendar.indexOf(action.exDate);
    const preInceptionZero = action.recordDate < calendar[dataset.decisionIndices[0]]
      && action.exDate >= calendar[dataset.decisionIndices[0]];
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
    if (!action.coverageStatement || !action.coverageSourceSha256 || !/^[a-f0-9]{64}$/.test(action.coverageSourceSha256)
      || !action.coverageStartDate || !isIsoDate(action.coverageStartDate) || action.coverageStartDate > first
      || !action.coverageEndDate || !isIsoDate(action.coverageEndDate) || action.coverageEndDate < last
      || (!sourceCoverage && (dataset.kind === 'REAL_PROJECTION' || !syntheticCoverage || action.coverageSourceSha256 !== dataset.generator?.coverageSourceSha256
          || action.coverageStatement !== 'SYNTHETIC_FIXTURE_COVERAGE: the anchored provider row of 966 with an explicit synthetic interval'))) {
      gaps.push(gap('A.COVERAGE', 'coverage_proof', unavailable, true,
        `the action ${action.actionId} has no bound coverage statement, source and interval`, action.actionId));
    }
    // The rights component is always explicit; a provider that does not return it stays
    // UNKNOWN and is never upgraded into "no rights".
    let zeroRights = false;
    try { zeroRights = action.rightsRatio !== null && rationalFromDecimal(action.rightsRatio).numerator === 0n; } catch { /* rejected below */ }
    if (action.rightsCoverage !== (sourceCoverage ? 'APPROVED_NO_RIGHTS_COMPONENT' : 'SYNTHETIC_PROVEN_NO_RIGHTS_COMPONENT')
      || (!sourceCoverage && (dataset.kind === 'REAL_PROJECTION' || !syntheticCoverage)) || !zeroRights || action.rightsPaymentDate !== null) {
      gaps.push(gap('A.RIGHTS', 'rights_coverage', unavailable, true,
        `the action ${action.actionId} has no explicit rights coverage statement`, action.actionId));
    }
    if (action.rightsCoverage.startsWith('UNKNOWN')) {
      gaps.push(gap('A.RIGHTS', 'rights_coverage', 'external_blocker', true,
        `the rights coverage of ${action.actionId} is UNKNOWN and is never upgraded`, action.actionId));
    }
    if (action.rightsRatio !== null) {
      try { if (rationalFromDecimal(action.rightsRatio).numerator !== 0n) gaps.push(gap('A.UNSUPPORTED_RIGHTS', 'rights_component', unavailable, true,
        'nonzero rights subscriptions are unsupported; never replace them with no event', action.actionId)); }
      catch { gaps.push(gap('A.RIGHTS', 'rights_component', unavailable, true, 'invalid exact rights ratio', action.actionId)); }
    }
    if (dataset.executionIndices.includes(exIndex)) {
      if (action.exReferencePriceFen === null || !Number.isSafeInteger(action.exReferencePriceFen) || action.exReferencePriceFen <= 0
        || !action.exReferenceSourceSha256 || !/^[a-f0-9]{64}$/.test(action.exReferenceSourceSha256)
        || !action.exReferenceAvailableAt || action.exReferenceAvailableAt > calendar[exIndex - 1]
        || (dataset.kind === 'REAL_PROJECTION' && (!doc(action.exReferenceAvailabilitySourceSha256, 'EX_REFERENCE_AVAILABILITY', action.symbol, action.exDate, action.exDate)
          || doc(action.exReferenceAvailabilitySourceSha256, 'EX_REFERENCE_AVAILABILITY', action.symbol, action.exDate, action.exDate)?.availableAt !== action.exReferenceAvailableAt))) {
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
      if ((tax.classification === 'SOURCE_FACT' && (!doc(tax.source, 'SHARE_TAX', action.symbol, action.exDate, action.exDate)
        || doc(tax.source, 'SHARE_TAX', action.symbol, action.exDate, action.exDate)?.availableAt !== tax.availableAt))
        || (tax.classification === 'MODEL_ASSUMPTION' && (dataset.kind === 'REAL_PROJECTION' || tax.policy !== 'SYNTHETIC_SHARE_TAX_POLICY_V1'))) {
        gaps.push(gap('A.SHARE_TAX_SOURCE', 'share_tax', unavailable, true, 'tax requires scoped approved source or the preregistered synthetic policy', action.actionId));
      }
      if (tax.classification === 'UNKNOWN') {
        gaps.push(gap('A.SHARE_TAX', 'share_tax', 'external_blocker', true,
          `the share tax of ${action.actionId} is UNKNOWN; UNKNOWN is never treated as zero`, action.actionId));
      }
      if ((tax.perShareFen === null) === (tax.totalFen === null)) {
        gaps.push(gap('A.SHARE_TAX', 'share_tax', unavailable, true,
          `the share tax of ${action.actionId} has no amount`, action.actionId));
      }
      if (tax.classification === 'MODEL_ASSUMPTION' && !tax.policy) {
        gaps.push(gap('A.SHARE_TAX', 'share_tax', 'implementation_defect', true,
          `the modelled share tax of ${action.actionId} has no registered policy`, action.actionId));
      }
      if (tax.recognitionDate !== action.exDate || !tax.availableAt || !isIsoDate(tax.availableAt) || tax.availableAt > action.exDate) {
        gaps.push(gap('A.SHARE_TAX', 'share_tax', unavailable, true,
          `the share tax of ${action.actionId} is recognised before its ex date`, action.actionId));
      }
      if (tax.debitDate === null || !isIsoDate(tax.debitDate) || tax.recognitionDate === null || tax.debitDate < tax.recognitionDate) {
        gaps.push(gap('A.SHARE_TAX', 'share_tax', unavailable, true,
          `the share tax of ${action.actionId} is debited before its recognition`, action.actionId));
      }
      for (const amount of [tax.totalFen, tax.perShareFen]) if (amount !== null) {
        try { if (rationalFromDecimal(amount).numerator < 0n || (tax.totalFen !== null && rationalFromDecimal(amount).denominator !== 1n)) {
          gaps.push(gap('A.SHARE_TAX', 'share_tax', unavailable, true, 'negative tax or unproven sub-fen total settlement', action.actionId));
        } } catch { gaps.push(gap('A.SHARE_TAX', 'share_tax', unavailable, true, 'invalid exact tax amount', action.actionId)); }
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
          : dataset.kind !== 'REAL_PROJECTION' && allocation.source === 'SYNTHETIC_EXPLICIT_ALLOCATION_V1');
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

/** The fields of an action that do not belong to its economic identity. */
function stripVolatile(action: ShareLifecycleAction): Record<string, unknown> {
  const { actionId: _alias, ...allEconomicAndEvidenceFields } = action;
  return allEconomicAndEvidenceFields;
}

/**
 * The comparison of one action with its frozen anchor of 966.
 *
 * The TOTAL ratio is not enough: a swapped bonus and reserve component with the same
 * total is a source mismatch (contract 965 M4).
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
  notes.push('the lot rules, the symmetric price-limit bands, the tick, the T+1 rule, the fixed 20% cash dividend withholding and the synthetic share-tax policy are explicit MODEL_ASSUMPTION values of this profile');
  notes.push('a fixture never proves a real historical fact and never is a real strategy position or a real return');
  const blocking = gaps.filter((entry) => entry.blocking);
  return {
    profileId: SHARE_LIFECYCLE_PROFILE_ID,
    kind: dataset.kind,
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
  };
}

// ---------------------------------------------------------------------------
// The real projection of the sealed actual sources
// ---------------------------------------------------------------------------

export interface RealShareAdmissionInput {
  readonly repoRoot: string;
  readonly inputManifestPath: string;
  /** The sealed fact root of 966. */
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

/** The actual 913/960 projection. No producer, network or substitute qfq/raw source. */
export function loadBoundRealShareDataset(input: RealShareAdmissionInput): {
  dataset: ShareDataset; listingEvidence: ReadonlyMap<string, ListingEvidence>;
  evidenceLedger: Record<string, unknown>[]; denominators: Denominators; rawRows: number;
} {
  if (fileSha256(input.inputManifestPath) !== SHARE_LIFECYCLE_BOUND_HASHES.inputs) throw new AdmissionRefused('INPUT_MANIFEST_HASH_MISMATCH', input.inputManifestPath);
  const outer = JSON.parse(fs.readFileSync(input.inputManifestPath, 'utf8')) as { files: { path: string; bytes: number; sha256: string }[]; inheritedDependencyManifest: string };
  const expectedRoot = path.join(input.repoRoot, SEALED_FACT_ROOT);
  if (fs.realpathSync(input.sealedFactRoot) !== fs.realpathSync(expectedRoot)) throw new AdmissionRefused('SEALED_FACT_ROOT_MISMATCH', input.sealedFactRoot);
  const manifestPath = path.join(expectedRoot, 'manifest.json');
  const manifestEntry = outer.files.find((row) => row.path === `${SEALED_FACT_ROOT}/manifest.json`);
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
  const shareActions: ShareLifecycleAction[] = rows.filter((row) => FIXED_WINDOW_SESSIONS.includes(row.providerFields.dividOperateDate)).map((row) => {
    const fields = row.providerFields, bonus = fields.dividStocksPs, reserve = fields.dividReserveToStockPs;
    const reference = barMap.get(`${row.symbol}|${fields.dividOperateDate}`);
    return { actionId: `action|${row.logicalId}|${row.rowIndex}`, logicalId: row.logicalId, rowIndex: row.rowIndex, symbol: row.symbol,
      kind: Number(bonus) > 0 ? Number(reserve) > 0 ? 'SHARE_BONUS_AND_TRANSFER' : 'SHARE_BONUS' : Number(reserve) > 0 ? 'SHARE_TRANSFER' : 'CASH_ONLY',
      announcementDate: fields.dividPlanAnnounceDate, recordDate: fields.dividRegistDate, exDate: fields.dividOperateDate,
      shareListingDate: Number(bonus) + Number(reserve) > 0 ? fields.dividStockMarketDate || null : null, payDate: fields.dividPayDate,
      cashGrossPerShareCny: fields.dividCashPsBeforeTax, cashAfterTaxSourceOnly: fields.dividCashPsAfterTax,
      bonusRatio: bonus, reserveRatio: reserve, sourceSha256: row.sourceSha256,
      sourceBonusField: 'dividStocksPs', sourceReserveField: 'dividReserveToStockPs', sourceCashField: 'dividCashPsBeforeTax',
      sourceRawText: canonicalJson(fields), classification: 'SOURCE_FACT', coverageStatement: 'UNKNOWN_COMPLETE_ACTION_KIND_COVERAGE',
      coverageStartDate: FIXED_WINDOW_SESSIONS[0], coverageEndDate: FIXED_WINDOW_SESSIONS.at(-1)!, coverageSourceSha256: null,
      rightsCoverage: row.rightsCoverage, rightsRatio: null, rightsPaymentDate: null,
      exReferencePriceFen: reference ? money(reference.providerFields.preclose) : null,
      exReferenceSourceSha256: reference?.sourceSha256 ?? null, exReferenceAvailableAt: null,
      shareTax: { classification: 'UNKNOWN', perShareFen: null, totalFen: null, source: null, policy: null, recognitionDate: null, debitDate: null, availableAt: null },
      fractionalPolicy: 'BLOCK_UNLESS_INTEGER', fractionalPolicySource: null };
  });
  const rules: ShareDataset['priceLimitRules'] = [
    { ruleId: '916-MODEL-ORDINARY-10PCT-WINDOW', board: 'main', stVariant: 'ORDINARY', bandBps: 1000,
      effectiveFrom: FIXED_WINDOW_SESSIONS[0], effectiveTo: FIXED_WINDOW_SESSIONS.at(-1)!, availableAt: FIXED_WINDOW_SESSIONS[0] },
    { ruleId: '916-MODEL-ST-5PCT-WINDOW', board: 'main', stVariant: 'RISK_WARNING', bandBps: 500,
      effectiveFrom: FIXED_WINDOW_SESSIONS[0], effectiveTo: FIXED_WINDOW_SESSIONS.at(-1)!, availableAt: FIXED_WINDOW_SESSIONS[0] },
  ];
  const dataset: ShareDataset = { kind: 'REAL_PROJECTION', fixtureId: 'LEADER-SHARE-LIFECYCLE-V2-FIXED-100-20D',
    calendar: signal.calendar, symbols: signal.symbols, groupOf: new Map(Object.entries(signal.groupOf)), groupIds: Object.keys(signal.groupSeries),
    groupSeries: new Map(Object.entries(signal.groupSeries)), qfqClose: new Map(Object.entries(signal.qfqClose)), volume: new Map(Object.entries(signal.volume)),
    rawCloseFen: rawClose, rawOpenFen: rawOpen, rawVolume, benchmarkClose: signal.benchmarkClose, shareActions,
    decisionIndices: Array.from({ length: 20 }, (_, offset) => signal.startIndex + offset),
    executionIndices: Array.from({ length: 20 }, (_, offset) => signal.startIndex + offset + 1), generator: null,
    stStatus: statuses, priceLimitRules: rules, sessionOverrides: new Map(), listingEvidence: new Map(Object.entries(listing)) };
  Object.assign(dataset, { rawHighFen: rawHigh, rawLowFen: rawLow, rawPrecloseFen: rawPreclose });
  const inheritedEntry = outer.files.find((row) => row.path === outer.inheritedDependencyManifest);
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
        : actionAxis ? null : outer.files.find((entry) => entry.path.endsWith('/916_DAILY_CONTROL_FROZEN_CONTRACT.md'))?.sha256 ?? null,
      value: row.axis === 'price_limit_status' ? bar?.providerFields.isST ?? null : null };
  });
  return { dataset, listingEvidence: new Map(Object.entries(listing)), evidenceLedger, rawRows: bars.length,
    denominators: { totalLogicalObligations: keys.length, applicable: applicable.length, exempt: keys.length - applicable.length,
      applicableRuleObligations: applicable.filter((row) => row.axis !== 'company_action_interval').length,
      applicableActionObligations: applicable.filter((row) => row.axis === 'company_action_interval').length,
      exemptRuleObligations: keys.filter((row) => row.applicability !== 'IN_SCOPE' && row.axis !== 'company_action_interval').length,
      exemptActionObligations: keys.filter((row) => row.applicability !== 'IN_SCOPE' && row.axis === 'company_action_interval').length } };
}

/** The projection of the sealed actual sources. It never produces an economic output. */
export function admitRealShareProjection(input: RealShareAdmissionInput): AdmissionResult {
  const gaps: AdmissionGap[] = [];
  const notes: string[] = [];
  const unverifiable: string[] = [];

  const manifestDigest = fileSha256(input.inputManifestPath);
  if (manifestDigest !== SHARE_LIFECYCLE_BOUND_HASHES.inputs) {
    throw new AdmissionRefused('INPUT_MANIFEST_HASH_MISMATCH', `${manifestDigest} != ${SHARE_LIFECYCLE_BOUND_HASHES.inputs}`);
  }
  const manifest = JSON.parse(fs.readFileSync(input.inputManifestPath, 'utf8')) as {
    files: readonly { path: string; bytes: number; sha256: string }[];
    sealedFactRoot: string;
    factRootSha256: string;
    sourceRows: number;
    effectiveActions: number;
    shareEvents: number;
    parentCount: number;
    applicable: number;
    sourceExempt: number;
    sourceAnchors: readonly {
      logicalId: string; rowIndex: number; symbol: string; bonusField: string; reserveField: string;
      bonusRatio: string; reserveRatio: string; cashBeforeTax: string; cashAfterTaxSourceOnly: string;
      recordDate: string; exDate: string; shareListingDate: string; payDate: string; sourceSha256: string;
    }[];
  };
  if (manifest.sealedFactRoot !== SEALED_FACT_ROOT || manifest.factRootSha256 !== SEALED_FACT_ROOT_SHA256) {
    throw new AdmissionRefused('SEALED_FACT_ROOT_MISMATCH', `${manifest.sealedFactRoot}`);
  }

  // ---- the bound files of the sealed fact root ----
  const boundByPath = new Map(manifest.files.map((entry) => [entry.path, entry]));
  let verified = 0;
  const sealedRoot = path.join(input.repoRoot, SEALED_FACT_ROOT);
  for (const relative of SEALED_FACT_FILES) {
    // The bound paths of input manifest 966 are relative to the repository root.
    const bound = boundByPath.get(path.join(SEALED_FACT_ROOT, relative));
    const absolute = path.join(sealedRoot, relative);
    if (bound === undefined) {
      unverifiable.push(relative);
      gaps.push(gap(`IN-${relative}`, 'bound_input_verification', 'external_blocker', true,
        'the sealed fact file is not bound by input manifest 966', relative));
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
      profileId: SHARE_LIFECYCLE_PROFILE_ID,
      kind: 'REAL_PROJECTION',
      fixtureId: 'UNBOUND_SEALED_ROOT_REFUSED',
      ready: false,
      gaps,
      denominators: {
        totalLogicalObligations: 0, applicable: 0, exempt: 0,
        applicableRuleObligations: 0, applicableActionObligations: 0,
        exemptRuleObligations: 0, exemptActionObligations: 0,
      },
      configIdentity: [],
      economicMetrics: null,
      producerInvocations: 0,
      verifiedInputFiles: verified,
      unverifiableInputFiles: unverifiable,
      notes: ['the untrusted sealed root was not consumed; no denominator value was read'],
    };
  }
  const closure = verifyFrozenDependencyClosure(input.repoRoot);
  if (closure.failures.length > 0) throw new AdmissionRefused('DEPENDENCY_CLOSURE_MISMATCH', closure.failures.join(','));
  verified = closure.verified;
  const projection = loadBoundRealShareDataset(input);
  gaps.push(...validateShareDatasetFields(projection.dataset, { listingEvidence: projection.listingEvidence,
    requireExecutionBars: true, requireShareTaxProof: true }));

  // ---- the raw provider rows: the new evidence layer ----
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
  if (bars.length !== expectedRows || manifest.sourceRows !== expectedRows) {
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
  // A suspended session (tradestatus 0, volume 0, a flat price) is a SOURCE FACT and
  // never a missing market value: it must not be reported as a data gap.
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
  const effectiveIds = new Set(effective.map((row) => `${row.logicalId}:${row.rowIndex}`));
  if (effective.length !== manifest.effectiveActions || effective.length !== 14) {
    gaps.push(gap('F.ACTION_COUNT', 'corporate_action_completeness', 'external_blocker', true,
      `the window action set has ${effective.length} rows, the frozen denominator is ${manifest.effectiveActions}`,
      'results/all-provider-action-fields.jsonl', effective.length, manifest.effectiveActions));
  }
  const shareRows = effective.filter((row) => (row.nonzeroShareFields ?? []).length > 0);
  if (shareRows.length !== manifest.shareEvents || shareRows.length !== 4) {
    gaps.push(gap('F.SHARE_EVENT_COUNT', 'corporate_action_completeness', 'external_blocker', true,
      `the window share-event set has ${shareRows.length} rows, the frozen denominator is ${manifest.shareEvents}`,
      'results/all-provider-action-fields.jsonl', shareRows.length, manifest.shareEvents));
  }

  // ---- the four anchors of 966, verified against the raw provider rows ----
  const anchorById = new Map(manifest.sourceAnchors.map((anchor) => [anchor.logicalId, anchor]));
  for (const anchor of SHARE_SOURCE_ANCHORS) {
    const row = actionRows.find((candidate) => candidate.logicalId === anchor.logicalId && candidate.rowIndex === anchor.rowIndex);
    if (row === undefined) {
      gaps.push(gap(`A.ANCHOR-${anchor.logicalId}`, 'corporate_action_anchor', 'external_blocker', true,
        'the anchored provider row is absent from the sealed raw rows', anchor.logicalId));
      continue;
    }
    const expected = anchorById.get(anchor.logicalId);
    if (expected === undefined || canonicalJson(expected) !== canonicalJson(anchor)) {
      gaps.push(gap(`A.ANCHOR-${anchor.logicalId}`, 'corporate_action_anchor', 'implementation_defect', true,
        'the anchor of input manifest 966 and the frozen anchor list disagree', anchor.logicalId));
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

  // ---- the gaps that V2 keeps blocking ----
  const rightsUnknown = effective.filter((row) => (row.rightsCoverage ?? '').startsWith('UNKNOWN')).length;
  if (rightsUnknown > 0) {
    gaps.push(gap('F.RIGHTS', 'rights_coverage', 'external_blocker', true,
      `${rightsUnknown} of the ${effective.length} window actions have UNKNOWN rights coverage; a provider that does not return the rights component does not prove that no rights exist`,
      'results/all-provider-action-fields.jsonl', rightsUnknown, effective.length));
  }
  const missingExReference = effective.filter((row) => {
    const symbol = row.symbol;
    const ex = row.providerDateValues.dividOperateDate ?? '';
    const bar = bars.find((candidate) => candidate.symbol === symbol && candidate.providerFields.date === ex);
    return bar === undefined || !Number.isFinite(Number(bar.providerFields.preclose)) || Number(bar.providerFields.preclose) <= 0;
  }).length;
  if (missingExReference > 0) {
    gaps.push(gap('F.EX_REFERENCE', 'corporate_action_ex_reference', 'external_blocker', true,
      `${missingExReference} window actions have no proven ex reference price; the historical availability of the ex-reference fact is UNKNOWN`,
      'results/window-raw-fields.jsonl', missingExReference, 0));
  }
  const unknownCoverage = projection.evidenceLedger.filter((row) => row.axis === 'company_action_interval' && row.applicability === 'IN_SCOPE'
    && String(row.currentStatus).startsWith('PARTIAL_')).length;
  if (unknownCoverage > 0) gaps.push(gap('F.ACTION_COVERAGE', 'complete_action_kind_interval_coverage', 'external_blocker', true,
    `${unknownCoverage} applicable symbol intervals still lack complete action-kind/rights/no-event evidence; recovered rows are not an absence proof`,
    'minimum-required-key-set.jsonl#/company_action_interval', unknownCoverage, projection.denominators.applicableActionObligations));
  gaps.push(gap('F.AVAILABILITY', 'historical_availability', 'external_blocker', true,
    'the historical availability (availableAt) of the action facts and of the ex-reference facts is UNKNOWN; the observed provider times are not a point-in-time availability proof',
    'results/all-provider-action-fields.jsonl', effective.length, effective.length));
  gaps.push(gap('F.SHARE_TAX', 'share_tax', 'external_blocker', true,
    `the ${shareRows.length} share events carry no proven share-tax obligation; UNKNOWN is never treated as zero and no generic tax engine is invented`,
    'results/all-provider-action-fields.jsonl', shareRows.length, shareRows.length));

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
  notes.push('the four anchored share events are now SUPPORTED by this version: the bonus and the reserve component are separated and bound to the source row');
  notes.push('canonical/listing, restored ST/preclose and explicit 916 model rules are wired; rights/full action-kind coverage, necessary historical availability and share tax remain UNKNOWN');
  notes.push('this projection is admission-only: it produces no economic metric and it never runs a producer');

  const blocking = gaps.filter((entry) => entry.blocking);
  return {
    profileId: SHARE_LIFECYCLE_PROFILE_ID,
    kind: 'REAL_PROJECTION',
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
    projection: { datasetSha256: shareDatasetIdentitySha256(projection.dataset), parentCount: projection.dataset.symbols.length,
      rawRows: projection.rawRows, applicableSymbols: barSymbols.size, evidenceLedger: projection.evidenceLedger },
  };
}

// ---------------------------------------------------------------------------
// The trusted execution gate (contract 965 M7)
// ---------------------------------------------------------------------------

/** Decode the same canonical schema used for signatures; reject hidden/extra fields. */
export function deserializeShareDataset(value: unknown): ShareDataset {
  const row = value as Record<string, unknown>;
  const entries = <T>(key: string): Map<string, T> => new Map(Object.entries(row[key] as Record<string, T>));
  const dataset: ShareDataset = {
    kind: row.kind as ShareDataset['kind'], fixtureId: row.fixtureId as string, calendar: row.calendar as string[], symbols: row.symbols as string[],
    groupOf: entries<string>('groupOf'), groupIds: row.groupIds as string[], qfqClose: entries<(number | null)[]>('qfqClose'),
    volume: entries<(number | null)[]>('volume'), rawCloseFen: entries<(number | null)[]>('rawCloseFen'), rawOpenFen: entries<(number | null)[]>('rawOpenFen'),
    rawVolume: entries<(number | null)[]>('rawVolume'), benchmarkClose: row.benchmarkClose as number[], groupSeries: entries<number[]>('groupSeries'),
    rawHighFen: row.rawHighFen === null ? undefined : entries<(number | null)[]>('rawHighFen'),
    rawLowFen: row.rawLowFen === null ? undefined : entries<(number | null)[]>('rawLowFen'),
    rawPrecloseFen: row.rawPrecloseFen === null ? undefined : entries<(number | null)[]>('rawPrecloseFen'),
    shareActions: row.shareActions as ShareLifecycleAction[], decisionIndices: row.decisionIndices as number[], executionIndices: row.executionIndices as number[],
    generator: row.generator as Record<string, unknown> | null, stStatus: entries<ShareDataset['stStatus'] extends ReadonlyMap<string, infer V> ? V : never>('stStatus'),
    priceLimitRules: row.priceLimitRules as ShareDataset['priceLimitRules'],
    sessionOverrides: new Map(Object.entries(row.sessionOverrides as Record<string, Record<string, import('./contracts.js').SessionOverride>>)
      .map(([symbol, overrides]) => [symbol, new Map(Object.entries(overrides))])),
    listingEvidence: row.listingEvidence === null ? undefined : entries<ListingEvidence>('listingEvidence'),
    factEvidence: row.factEvidence as ShareDataset['factEvidence'], factApproval: row.factApproval as ShareDataset['factApproval'],
  };
  if (canonicalJson(shareDatasetCanonicalObject(dataset)) !== canonicalJson(value)) throw new AdmissionRefused('DATASET_CANONICAL_SCHEMA_MISMATCH', 'hidden, omitted or malformed fields');
  return dataset;
}

/** Future data-stage input: fixed base prices/universe/model, separately approved
 * physical fact evidence, then the SAME shared field/source gate. No execution here. */
export function admitQualifiedRealShareDataset(dataset: ShareDataset, input: RealShareAdmissionInput): AdmissionResult {
  const baseline = admitRealShareProjection(input);
  const base = loadBoundRealShareDataset(input);
  const gaps: AdmissionGap[] = baseline.gaps.filter((entry) => ['raw_row_coverage', 'raw_row_geometry', 'corporate_action_anchor',
    'original_config_identity', 'bound_input_verification'].includes(entry.axis));
  const immutable = (data: ShareDataset) => {
    const { shareActions: _actions, factEvidence: _evidence, factApproval: _approval, ...other } = shareDatasetCanonicalObject(data);
    return other;
  };
  if (dataset.kind !== 'REAL_PROJECTION' || canonicalJson(immutable(dataset)) !== canonicalJson(immutable(base.dataset))) {
    gaps.push(gap('Q.IMMUTABLE_BASE', 'qualified_input_binding', 'implementation_defect', true,
      'qualification may not change the fixed parent, prices, calendar, rules, configs or other frozen execution inputs', dataset.fixtureId));
  }
  const primary = (action: ShareLifecycleAction) => {
    const { coverageStatement: _statement, coverageStartDate: _start, coverageEndDate: _end, coverageSourceSha256: _coverage,
      availableAt: _actionAvailable, availabilitySourceSha256: _actionAvailableSource,
      rightsCoverage: _rights, rightsRatio: _rightsRatio, rightsPaymentDate: _payment,
      exReferenceAvailableAt: _available, exReferenceAvailabilitySourceSha256: _referenceSource,
      shareTax: _tax, fractionalPolicy: _policy, fractionalPolicySource: _policySource, fractionalAllocation: _allocation, ...original } = action;
    return original;
  };
  if (canonicalJson(dataset.shareActions.map(primary)) !== canonicalJson(base.dataset.shareActions.map(primary))) {
    gaps.push(gap('Q.SOURCE_ROWS', 'qualified_input_binding', 'implementation_defect', true,
      'qualification cannot edit or omit original provider rows, dates, cash/share components or ex reference prices', dataset.fixtureId));
  }
  if (!approvedFactEvidence(dataset)) gaps.push(gap('Q.UNAPPROVED_FACTS', 'qualified_input_binding', 'external_blocker', true,
    'a fixed-root approved physical fact package is required; its signature grants no execution budget', dataset.fixtureId));
  gaps.push(...validateShareDatasetFields(dataset, { listingEvidence: base.listingEvidence, requireExecutionBars: true, requireShareTaxProof: true }));
  return { ...baseline, fixtureId: dataset.fixtureId, ready: !gaps.some((entry) => entry.blocking), gaps,
    projection: { ...baseline.projection!, datasetSha256: shareDatasetIdentitySha256(dataset), evidenceLedger: base.evidenceLedger.map((row) =>
      row.axis === 'company_action_interval' && row.applicability === 'IN_SCOPE'
        ? { ...row, currentStatus: gaps.some((entry) => entry.blocking) ? 'QUALIFICATION_NOT_ADMITTED' : 'APPROVED_FULL_INTERVAL_SOURCE_PROOF',
          classification: gaps.some((entry) => entry.blocking) ? 'UNKNOWN' : 'SOURCE_FACT' } : row) },
    notes: [...baseline.notes.filter((note) => !note.includes('stay UNKNOWN') && !note.includes('remain UNKNOWN')),
      'qualified facts are independently signed data authority only; historicalPIT/alpha/production remain false and producerInvocations=0'] };
}

/** The claims the native controller signs. */
export interface ControllerClaims {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly kind: ControllerClaimKind;
  readonly fixtureId: string;
  readonly contractSha256: string;
  readonly inputManifestSha256: string;
  /** The hash of the exact source set of this stage. */
  readonly sourceSetSha256: string;
  /** The hash of the frozen economic policy. */
  readonly policySha256: string;
  /** The hash of the exact dataset the receipt authorises. */
  readonly datasetSha256: string;
  /** The native work directory identity: `native-work:<dev>:<ino>`. */
  readonly jobIdentity: string;
  readonly arms: readonly { readonly armId: string; readonly initialCashFen: number }[];
  readonly feeBpsOneWay: number;
  readonly firstDecision: string;
  readonly lastDecision: string;
  readonly maxInvocations: number;
  readonly nonce: string;
  readonly expiresAt: string;
  readonly issuedBy: string;
}

/** The signed receipt of the native controller. */
export interface ControllerReceipt {
  readonly schemaVersion: string;
  readonly algorithm: 'ed25519';
  readonly publicKeySha256: string;
  readonly claims: ControllerClaims;
  readonly signatureBase64: string;
}

/**
 * The context the caller expects.
 *
 * It is NEVER taken from the receipt. It does NOT carry the dataset, the policy or the
 * source-set identity: those three are recomputed by the gate from the ACTUAL input and
 * from the ACTUAL files, so a caller can never bind a receipt to an input of its own
 * choosing (contract 965 M7).
 */
export interface ExpectedControllerContext {
  readonly kind: ControllerClaimKind;
  readonly fixtureId: string;
  readonly jobIdentity: string;
  readonly arms: readonly { readonly armId: string; readonly initialCashFen: number }[];
  readonly feeBpsOneWay: number;
  readonly firstDecision: string;
  readonly lastDecision: string;
  readonly maxInvocations: number;
  readonly nonce: string;
  readonly now: string;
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
 * Validate a controller receipt against the expected context.
 *
 * The signature is verified against the FIXED Ed25519 root public key of 966; a
 * candidate-supplied key, a self-reported `true`, a re-signed manifest or a receipt path
 * chosen by the CLI never authorises anything (contract 965 M7).
 */
export function validateControllerReceipt(receipt: unknown, expected: ExpectedControllerContext): ReceiptValidation {
  const reasons: string[] = [];
  if (receipt === null || typeof receipt !== 'object') return { ok: false, reasons: ['RECEIPT_NOT_AN_OBJECT'] };
  const value = receipt as Partial<ControllerReceipt>;
  if (value.schemaVersion !== 'leader.share-lifecycle.controller-receipt.v1') reasons.push('SCHEMA_VERSION');
  if (value.algorithm !== 'ed25519') reasons.push('ALGORITHM');
  if (value.publicKeySha256 !== CONTROLLER_PUBLIC_KEY_SHA256) reasons.push('PUBLIC_KEY');
  if (value.claims === null || typeof value.claims !== 'object') {
    reasons.push('CLAIMS_MISSING');
    return { ok: false, reasons };
  }
  const claims = value.claims as ControllerClaims;
  const claimsText = canonicalJson(claims);
  const signatureOk = verifySignature(
    null,
    Buffer.from(claimsText, 'utf8'),
    createPublicKey(CONTROLLER_PUBLIC_KEY_PEM),
    Buffer.from(value.signatureBase64 ?? '', 'base64'),
  );
  if (!signatureOk) reasons.push('SIGNATURE_INVALID');
  if (claims.schemaVersion !== 'leader.share-lifecycle.controller-claims.v1') reasons.push('CLAIMS_SCHEMA');
  if (claims.stageId !== SHARE_LIFECYCLE_STAGE_ID) reasons.push('STAGE_ID');
  if (claims.attempt !== SHARE_LIFECYCLE_ATTEMPT) reasons.push('ATTEMPT');
  if (claims.issuedBy !== 'Codex') reasons.push('ISSUED_BY');
  if (claims.contractSha256 !== SHARE_LIFECYCLE_BOUND_HASHES.contract) reasons.push('CONTRACT');
  if (claims.inputManifestSha256 !== SHARE_LIFECYCLE_BOUND_HASHES.inputs) reasons.push('INPUT_MANIFEST');
  if (claims.kind !== expected.kind) reasons.push('KIND');
  if (claims.fixtureId !== expected.fixtureId) reasons.push('FIXTURE_ID');
  if (claims.jobIdentity !== expected.jobIdentity) reasons.push('JOB_IDENTITY');
  if (claims.jobIdentity !== runtimeJobIdentity()) reasons.push('ACTUAL_JOB_IDENTITY');
  if (canonicalJson(claims.arms) !== canonicalJson(expected.arms)) reasons.push('ARMS');
  if (claims.feeBpsOneWay !== expected.feeBpsOneWay) reasons.push('FEE');
  if (claims.firstDecision !== expected.firstDecision || claims.lastDecision !== expected.lastDecision) reasons.push('WINDOW');
  if (claims.maxInvocations !== expected.maxInvocations) reasons.push('BUDGET');
  if (claims.nonce !== expected.nonce) reasons.push('NONCE');
  if (claims.expiresAt <= expected.now) reasons.push('EXPIRED');
  if (!Number.isFinite(Date.parse(claims.expiresAt)) || !Number.isFinite(Date.parse(expected.now))) reasons.push('INVALID_CLOCK');
  if (typeof claims.nonce !== 'string' || claims.nonce.length < 16 || !Number.isSafeInteger(claims.maxInvocations) || claims.maxInvocations < 1) reasons.push('INVALID_NONCE_OR_BUDGET');
  return { ok: reasons.length === 0, reasons };
}

/**
 * The one-time consumption of a controller receipt.
 *
 * The consumption marker is created with the exclusive create flag, so exactly one
 * process can consume a receipt; a failed run does NOT refund it.
 */
export function consumeControllerReceipt(
  receiptPath: string,
  expected: ExpectedControllerContext,
): { consumed: boolean; reason: string | null } {
  if (!fs.existsSync(receiptPath)) return { consumed: false, reason: 'RECEIPT_MISSING' };
  if (!fs.lstatSync(receiptPath).isFile() || fs.lstatSync(receiptPath).isSymbolicLink()) {
    return { consumed: false, reason: 'RECEIPT_NOT_REGULAR_FILE' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  } catch {
    return { consumed: false, reason: 'RECEIPT_NOT_JSON' };
  }
  const validation = validateControllerReceipt(parsed, expected);
  if (!validation.ok) return { consumed: false, reason: `RECEIPT_INVALID:${validation.reasons.join(',')}` };
  // Receipt aliases cannot create a second budget. The signed nonce is consumed under
  // the actual job root, never beside an untrusted caller-selected filename.
  const nonce = (parsed as ControllerReceipt).claims.nonce;
  const consumptionRoot = '/work/controller-consumption';
  if (fs.existsSync(consumptionRoot) && (!fs.lstatSync(consumptionRoot).isDirectory()
    || fs.lstatSync(consumptionRoot).isSymbolicLink())) {
    return { consumed: false, reason: 'CONSUMPTION_ROOT_INVALID' };
  }
  fs.mkdirSync(consumptionRoot, { recursive: true });
  const marker = path.join(consumptionRoot, `${sha256Text(nonce)}.consumed`);
  try {
    fs.writeFileSync(marker, `${JSON.stringify({ receiptPath, consumedAt: expected.now })}\n`, { flag: 'wx' });
  } catch {
    return { consumed: false, reason: 'RECEIPT_ALREADY_CONSUMED' };
  }
  return { consumed: true, reason: null };
}

export interface AuthorizedExecutionInput {
  readonly receiptPath: string;
  readonly expected: ExpectedControllerContext;
  readonly dataset: ShareDataset | null;
  readonly configs: readonly Arc1OriginalConfig[];
  readonly decisionIndices: readonly number[];
  readonly admission: AdmissionResult | null;
  /** Pure component-fault injection only; the real CLI accepts no runner override. */
  readonly runner?: typeof runShareArms;
}

export interface AuthorizedExecutionResult {
  readonly status: 'COMPLETED' | 'REFUSED' | 'FAILED';
  readonly refusalReason: string | null;
  readonly arms: readonly import('./session.js').ShareArmRunResult[];
  readonly notStartedArms: readonly string[];
  readonly failure: { readonly armId: string; readonly code: string; readonly detail: string } | null;
  readonly consumed: boolean;
}

/**
 * The authorised producer.
 *
 * The order is frozen: the signed receipt is validated against the expected context
 * FIRST, then the data admission must pass, then the receipt is consumed once, and only
 * then do the arms run. A failure never refunds the receipt and never starts a
 * following arm (contract 965 M7).
 *
 * There is NO hard-coded refusal of the REAL_PROJECTION kind: the real runner is
 * reachable exactly when a signed receipt with the matching kind exists and the same
 * admission passes. Today the real admission is blocked by the data gaps and no receipt
 * exists, so the real producer stays at zero.
 */
export function executeAuthorizedShareArms(input: AuthorizedExecutionInput): AuthorizedExecutionResult {
  const refuse = (reason: string, consumed = false): AuthorizedExecutionResult => ({
    status: 'REFUSED',
    refusalReason: reason,
    arms: [],
    notStartedArms: input.configs.map((config) => config.id),
    failure: null,
    consumed,
  });
  if (input.expected.maxInvocations <= 0) {
    return refuse('EXECUTION_NOT_AUTHORIZED:the economic budget of this invocation is zero');
  }
  if (input.dataset === null || input.admission === null) return refuse('ADMITTED_INPUT_REQUIRED');
  if (input.dataset.kind !== input.expected.kind) {
    return refuse(`EXECUTION_KIND_MISMATCH:${input.dataset.kind}!=${input.expected.kind}`);
  }
  if (input.configs.length === 0 || input.configs.length > input.expected.maxInvocations) {
    return refuse('EXECUTION_BUDGET_MISMATCH');
  }
  if (input.expected.feeBpsOneWay !== 5) return refuse('EXECUTION_FEE_MISMATCH');
  if (input.expected.arms.some((arm) => arm.initialCashFen !== 10_000_000)) return refuse('EXECUTION_INITIAL_CASH_MISMATCH');
  if (canonicalJson(input.configs.map((config) => config.id)) !== canonicalJson(input.expected.arms.map((arm) => arm.armId))) {
    return refuse('EXECUTION_ARM_MISMATCH');
  }
  if (input.configs.some((config) => !verifyOriginalConfig(config).ok)) return refuse('EXECUTION_ARM_MISMATCH');
  if (canonicalJson(input.decisionIndices) !== canonicalJson(input.dataset.decisionIndices)) return refuse('EXECUTION_WINDOW_MISMATCH');
  if (!fs.existsSync(input.receiptPath)) return refuse('EXECUTION_RECEIPT_INVALID:RECEIPT_MISSING');
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(input.receiptPath, 'utf8'));
  } catch {
    return refuse('EXECUTION_RECEIPT_INVALID:RECEIPT_NOT_JSON');
  }
  const validation = validateControllerReceipt(parsed, input.expected);
  if (!validation.ok) return refuse(`EXECUTION_RECEIPT_INVALID:${validation.reasons.join(',')}`);
  // The identities of the ACTUAL input are re-verified before anything is consumed:
  // the dataset that enters this runner, the frozen policy, the source set on disk, the
  // window and the job. A receipt that was issued for another input never reaches the
  // runner (contract 965 M7).
  const claims = (parsed as ControllerReceipt).claims;
  const dataset = input.dataset;
  const actualDatasetSha256 = shareDatasetIdentitySha256(dataset);
  if (claims.datasetSha256 !== actualDatasetSha256) {
    return refuse(`EXECUTION_DATASET_MISMATCH:${claims.datasetSha256}!=${actualDatasetSha256}`);
  }
  const actualPolicySha256 = sharePolicyIdentitySha256();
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
  if (!input.admission.ready) return refuse('ADMISSION_BLOCKED:the data admission is not ready');
  if (dataset.kind === 'REAL_PROJECTION') {
    const qualified = admitQualifiedRealShareDataset(dataset, { repoRoot: '/repo',
      inputManifestPath: '/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/966_SHARE_LIFECYCLE_V2_INPUT_MANIFEST.json',
      sealedFactRoot: path.join('/repo', SEALED_FACT_ROOT) });
    if (!qualified.ready) return refuse(`ADMISSION_BLOCKED:${qualified.gaps.filter((entry) => entry.blocking).map((entry) => entry.id).join(',')}`);
  }
  const fieldGaps = validateShareDatasetFields(input.dataset, { requireExecutionBars: true, requireShareTaxProof: true });
  if (fieldGaps.some((entry) => entry.blocking)) {
    return refuse(`ADMISSION_BLOCKED:${fieldGaps.filter((entry) => entry.blocking).map((entry) => entry.id).join(',')}`);
  }
  const consumption = consumeControllerReceipt(input.receiptPath, input.expected);
  if (!consumption.consumed) return refuse(`EXECUTION_RECEIPT_INVALID:${consumption.reason ?? 'UNKNOWN'}`);
  let result: ShareArmsRunResult;
  try {
    result = (input.runner ?? runShareArms)(input.dataset, input.configs, input.decisionIndices);
  } catch (error) {
    return {
      status: 'FAILED',
      refusalReason: null,
      arms: [],
      notStartedArms: input.configs.map((config) => config.id),
      failure: { armId: input.configs[0]?.id ?? '', code: 'EXECUTION_RUNTIME_FAILURE', detail: String(error) },
      consumed: true,
    };
  }
  return {
    status: result.status === 'COMPLETED' ? 'COMPLETED' : 'FAILED',
    refusalReason: null,
    arms: result.arms,
    notStartedArms: result.notStartedArms,
    failure: result.failure,
    consumed: true,
  };
}

export { ONE_RATIONAL, ZERO_RATIONAL, sha256Text, sharePolicyCanonicalText, sharePolicyIdentitySha256, shareDatasetCanonicalObject, shareDatasetCanonicalText, shareDatasetIdentitySha256 };
