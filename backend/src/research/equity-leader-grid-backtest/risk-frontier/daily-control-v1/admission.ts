/**
 * Daily control V1 — the input admission layer and the trusted execution gate.
 *
 * The admission layer answers ONE question before any economic output may exist: are the
 * inputs complete enough to submit a transaction? It never calls a producer, it never
 * produces an order, and it never fills a gap with an assumption (contract 916 §4).
 *
 * Two profiles share the SAME field and dependency validation (finding F05): the profile
 * qualification may differ, but a required numeric value, a required timestamp or a
 * required source evidence can never be bypassed by a profile.
 *
 * The trusted execution gate (finding F09) is implemented here as well: a receipt is
 * validated against a context that the CALLER cannot supply, the admission must pass
 * BEFORE the receipt is consumed, and the consumption is one-time. In this stage the
 * frozen economic budget is zero, so the gate refuses — the refusal comes from the budget
 * check of the implemented gate, not from a hard coded branch.
 *
 * R1 deltas against the C0 file (closed findings of 924):
 *   F04 — the real package root must be bound to the 917-signed predecessor root (or to a
 *          hash-equivalent copy); a missing reference copy now blocks instead of being
 *          recorded as "unverifiable".
 *   F05 — the shared field validation checks the complete 121 close / 60 volume warm-up,
 *          the benchmark and group chains, the finite/positive/safe-integer values, the
 *          D and E indices, the dated rules known at D, the action type, the record / ex /
 *          pay mapping, the source references and the coverage statements.
 *   F09 — the receipt validator and the one-time consumption now bind the stage, the
 *          source, the inputs, the window, the two arms, the cash, the fee, the budget and
 *          the one consumption; an arbitrary or empty file can never be consumed.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  ARC1_C4_CONFIG_SHA256,
  ARC1_R15_CONFIG_SHA256,
  Arc1OriginalConfig,
  CorporateAction,
  DailyDataset,
  DAILY_CONTROL_BOUND_HASHES,
  DAILY_CONTROL_STAGE_ID,
  DAILY_CONTROL_ATTEMPT,
  DAILY_CONTROL_SOURCE_FILES,
  DAILY_CONTROL_PROFILE_ID,
  DailyControlFailure,
  StStatus,
  canonicalSha256,
  resolveApplicableLimit,
  sha256Bytes,
  verifyOriginalConfig,
} from './contracts.js';
import { ArmRunResult, ArmsRunResult, runArms } from './session.js';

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
  /** The applicable obligations of the four dated rule axes. */
  readonly applicableRuleObligations: number;
  /** The applicable obligations of the corporate-action axis. */
  readonly applicableActionObligations: number;
  readonly exemptRuleObligations: number;
  readonly exemptActionObligations: number;
}

export interface AdmissionResult {
  readonly profileId: string;
  readonly kind: 'SYNTHETIC' | 'REAL_PROJECTION';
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

/** Verify one bound input file against the manifest entry. */
function verifyBoundFile(root: string, entry: { path: string; bytes: number; sha256: string }): { verified: boolean; detail: string } {
  const absolute = path.join(root, entry.path);
  if (!fs.existsSync(absolute)) return { verified: false, detail: `missing:${absolute}` };
  const bytes = fs.statSync(absolute).size;
  if (bytes !== entry.bytes) return { verified: false, detail: `bytes:${bytes}!=${entry.bytes}` };
  const digest = fileSha256(absolute);
  if (digest !== entry.sha256) return { verified: false, detail: `sha256:${digest}!=${entry.sha256}` };
  return { verified: true, detail: 'verified' };
}

// ---------------------------------------------------------------------------
// The shared field and dependency validation (finding F05)
// ---------------------------------------------------------------------------

/** The number of sessions the signal needs before a decision session. */
export const SIGNAL_WARMUP_SESSIONS = 121;
/** The number of sessions of the volume window the signal needs. */
export const VOLUME_WARMUP_SESSIONS = 60;

/** The listing evidence of one symbol. */
export interface ListingEvidence {
  readonly listingDate: string;
  readonly sourceSha256: string;
}

export interface FieldValidationOptions {
  /** The listing evidence per symbol; a symbol without it cannot use an IPO exemption. */
  readonly listingEvidence: ReadonlyMap<string, ListingEvidence>;
  /** The required sessions of the raw OHLCV of the execution sessions. */
  readonly requireExecutionBars: boolean;
}

/** The consecutive finite qfq closes that end at the given session. */
function consecutiveFiniteCloses(series: readonly (number | null)[], sessionIndex: number): number {
  let count = 0;
  for (let index = sessionIndex; index >= 0; index -= 1) {
    const value = series[index];
    if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) break;
    count += 1;
  }
  return count;
}

/** The consecutive finite volumes that end at the given session. */
function consecutiveFiniteVolumes(series: readonly (number | null)[], sessionIndex: number): number {
  let count = 0;
  for (let index = sessionIndex; index >= 0; index -= 1) {
    const value = series[index];
    if (value === null || value === undefined || !Number.isFinite(value) || value < 0) break;
    count += 1;
  }
  return count;
}

/**
 * The shared field and dependency validation of one dataset.
 *
 * It is used by BOTH profiles. Every gap it reports is blocking: a dataset that does not
 * pass it can never reach an economic submission.
 */
export function validateDatasetFields(dataset: DailyDataset, options: FieldValidationOptions): AdmissionGap[] {
  const gaps: AdmissionGap[] = [];
  const calendar = dataset.calendar;
  const validDate = (value: unknown): value is string => {
    if (typeof value !== 'string') return false;
    const iso = value.replace(/^SYN-/, '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
    const date = new Date(`${iso}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso;
  };
  if (calendar.length === 0) {
    gaps.push({
      id: 'F.CALENDAR', axis: 'calendar', gapClass: 'implementation_defect', blocking: true,
      detail: 'the dataset has no canonical calendar', locator: 'dataset.calendar', observedCount: 0, requiredCount: 1,
    });
    return gaps;
  }
  if (calendar.some((date) => !validDate(date)) || new Set(dataset.symbols).size !== dataset.symbols.length
    || dataset.symbols.length === 0 || new Set(dataset.groupIds).size !== dataset.groupIds.length) {
    gaps.push({ id: 'F.IDENTITY_SET', axis: 'calendar_and_parent_identity', gapClass: 'implementation_defect', blocking: true,
      detail: 'dates must be valid and the parent/group identities must be nonempty and unique', locator: 'dataset.calendar,symbols,groupIds', observedCount: null, requiredCount: null });
  }
  for (let index = 1; index < calendar.length; index += 1) {
    if (!(calendar[index] > calendar[index - 1])) {
      gaps.push({
        id: 'F.CALENDAR_ORDER', axis: 'calendar', gapClass: 'implementation_defect', blocking: true,
        detail: `the calendar is not strictly increasing at index ${index}`, locator: 'dataset.calendar',
        observedCount: index, requiredCount: null,
      });
      break;
    }
  }

  // ---- the decision and execution indices ----
  if (dataset.decisionIndices.length === 0) {
    gaps.push({
      id: 'F.DECISION_INDEX', axis: 'decision_indices', gapClass: 'implementation_defect', blocking: true,
      detail: 'the dataset declares no decision session', locator: 'dataset.decisionIndices', observedCount: 0, requiredCount: 1,
    });
  }
  for (const index of dataset.decisionIndices) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= calendar.length) {
      gaps.push({
        id: 'F.DECISION_INDEX_RANGE', axis: 'decision_indices', gapClass: 'implementation_defect', blocking: true,
        detail: `the decision index ${index} is outside the calendar`, locator: 'dataset.decisionIndices',
        observedCount: index, requiredCount: null,
      });
      continue;
    }
    if (index + 1 >= calendar.length) {
      gaps.push({
        id: 'F.EXECUTION_INDEX_RANGE', axis: 'execution_indices', gapClass: 'implementation_defect', blocking: true,
        detail: `the decision session ${index} has no execution session`, locator: 'dataset.decisionIndices',
        observedCount: index, requiredCount: null,
      });
    }
  }
  if (dataset.executionIndices.length !== dataset.decisionIndices.length) {
    gaps.push({
      id: 'F.EXECUTION_INDEX_COUNT', axis: 'execution_indices', gapClass: 'implementation_defect', blocking: true,
      detail: 'the execution sessions do not correspond one to one with the decision sessions',
      locator: 'dataset.executionIndices', observedCount: dataset.executionIndices.length, requiredCount: dataset.decisionIndices.length,
    });
  }
  if (dataset.decisionIndices.some((index, position) => dataset.executionIndices[position] !== index + 1
    || (position > 0 && index !== dataset.decisionIndices[position - 1] + 1))) {
    gaps.push({ id: 'F.EXECUTION_ALIGNMENT', axis: 'decision_execution_alignment', gapClass: 'implementation_defect', blocking: true,
      detail: 'the frozen slice must have consecutive unique decisions and exactly their next canonical execution sessions', locator: 'dataset.decisionIndices,executionIndices', observedCount: null, requiredCount: null });
  }

  // ---- the warm-up, the values and the IPO exemption ----
  let warmupFailures = 0;
  let valueFailures = 0;
  let ipoExemptions = 0;
  for (const symbol of dataset.symbols) {
    const qfq = dataset.qfqClose.get(symbol) ?? [];
    const volume = dataset.volume.get(symbol) ?? [];
    const evidence = options.listingEvidence.get(symbol);
    for (const decisionIndex of dataset.decisionIndices) {
      const closes = consecutiveFiniteCloses(qfq, decisionIndex);
      const volumes = consecutiveFiniteVolumes(volume, decisionIndex);
      if (closes >= SIGNAL_WARMUP_SESSIONS && volumes >= VOLUME_WARMUP_SESSIONS) continue;
      // The IPO exemption applies only with a proven listing date that is inside the
      // warm-up window; a hole in the middle of a listed series is never an exemption.
      const listingIndex = evidence !== undefined && validDate(evidence.listingDate)
        && /^[a-f0-9]{64}$/.test(evidence.sourceSha256)
        ? calendar.findIndex((date) => date >= evidence.listingDate) : -1;
      const listedLate = listingIndex >= 0 && listingIndex > decisionIndex - SIGNAL_WARMUP_SESSIONS
        && Array.from({ length: Math.max(0, decisionIndex - listingIndex + 1) }, (_, offset) => listingIndex + offset)
          .every((index) => qfq[index] !== null && qfq[index] !== undefined && Number.isFinite(qfq[index]) && Number(qfq[index]) > 0
            && volume[index] !== null && volume[index] !== undefined && Number.isFinite(volume[index]) && Number(volume[index]) >= 0);
      if (listedLate) {
        ipoExemptions += 1;
        continue;
      }
      warmupFailures += 1;
    }
    for (const decisionIndex of dataset.decisionIndices) {
      const close = dataset.rawCloseFen.get(symbol)?.[decisionIndex];
      const listedAtD = evidence === undefined || evidence.listingDate <= calendar[decisionIndex];
      if (listedAtD && (close == null || !Number.isSafeInteger(close) || close <= 0)) valueFailures += 1;
    }
    for (const sessionIndex of dataset.executionIndices) {
      if (evidence && evidence.listingDate > calendar[sessionIndex]) continue;
      const close = dataset.rawCloseFen.get(symbol)?.[sessionIndex] ?? null;
      const open = dataset.rawOpenFen.get(symbol)?.[sessionIndex] ?? null;
      const rawVolume = dataset.rawVolume.get(symbol)?.[sessionIndex] ?? null;
      for (const [label, value] of [['rawClose', close], ['rawOpen', open], ['rawVolume', rawVolume]] as const) {
        if (value === null || value === undefined) {
          if (options.requireExecutionBars) valueFailures += 1;
          continue;
        }
        if (!Number.isFinite(value) || (label === 'rawVolume' ? value < 0 : value <= 0)
          || !Number.isSafeInteger(value)) {
          valueFailures += 1;
        }
      }
      const qfqValue = qfq[sessionIndex] ?? null;
      if (qfqValue === null || qfqValue === undefined || !Number.isFinite(qfqValue) || qfqValue <= 0) {
        const listedLate = evidence !== undefined
          && calendar.indexOf(evidence.listingDate) > sessionIndex;
        if (!listedLate) valueFailures += 1;
      }
    }
  }
  if (warmupFailures > 0) {
    gaps.push({
      id: 'F.WARMUP', axis: 'signal_warmup', gapClass: 'implementation_defect', blocking: true,
      detail: `${warmupFailures} symbol/decision pairs do not carry the complete ${SIGNAL_WARMUP_SESSIONS} close and ${VOLUME_WARMUP_SESSIONS} volume windows, and no proven IPO listing date exempts them`,
      locator: 'dataset.qfqClose,dataset.volume', observedCount: warmupFailures, requiredCount: 0,
    });
  }
  if (valueFailures > 0) {
    gaps.push({
      id: 'F.VALUE', axis: 'price_and_volume_values', gapClass: 'implementation_defect', blocking: true,
      detail: `${valueFailures} raw or qfq values are missing, not finite, not positive or not safe integers`,
      locator: 'dataset.rawCloseFen,dataset.rawOpenFen,dataset.rawVolume,dataset.qfqClose',
      observedCount: valueFailures, requiredCount: 0,
    });
  }
  if (ipoExemptions > 0) {
    gaps.push({
      id: 'F.IPO_EXEMPTION', axis: 'ipo_warmup_exemption', gapClass: 'model_assumption', blocking: false,
      detail: `${ipoExemptions} symbol/decision pairs are exempted by a proven IPO listing date; the exemption is explicit and the parent denominator is NOT reduced`,
      locator: 'listingEvidence', observedCount: ipoExemptions, requiredCount: null,
    });
  }

  // ---- the benchmark and the group chains ----
  let chainFailures = 0;
  for (let index = Math.max(0, Math.min(...dataset.decisionIndices) - 120); index <= Math.max(...dataset.executionIndices); index += 1) {
    const benchmark = dataset.benchmarkClose[index];
    if (benchmark === undefined || !Number.isFinite(benchmark) || benchmark <= 0) chainFailures += 1;
  }
  for (const groupId of dataset.groupIds) {
    const series = dataset.groupSeries.get(groupId) ?? [];
    if (series.length !== calendar.length) {
      chainFailures += 1;
      continue;
    }
    for (const decisionIndex of dataset.decisionIndices) {
      for (let index = Math.max(0, decisionIndex - 120); index <= decisionIndex; index += 1) {
        const value = series[index];
        if (value === undefined || !Number.isFinite(value) || value <= 0) chainFailures += 1;
      }
    }
  }
  for (const symbol of dataset.symbols) {
    if (!dataset.groupOf.has(symbol) || !dataset.groupIds.includes(dataset.groupOf.get(symbol) as string)) chainFailures += 1;
  }
  if (chainFailures > 0) {
    gaps.push({
      id: 'F.CHAIN', axis: 'benchmark_and_group_chain', gapClass: 'implementation_defect', blocking: true,
      detail: `${chainFailures} benchmark or group chain values are missing or not finite, or a symbol has no industry`,
      locator: 'dataset.benchmarkClose,dataset.groupSeries,dataset.groupOf', observedCount: chainFailures, requiredCount: 0,
    });
  }

  // ---- the dated rules and the risk-warning status ----
  let ruleFailures = 0;
  for (const decisionIndex of dataset.decisionIndices) {
    const decisionDate = calendar[decisionIndex];
    const executionDate = calendar[decisionIndex + 1];
    if (executionDate === undefined) continue;
    for (const symbol of dataset.symbols) {
      const status = dataset.stStatus.get(symbol)?.[decisionIndex + 1] ?? 'UNKNOWN';
      const resolution = resolveApplicableLimit(symbol, executionDate, status, dataset.priceLimitRules, dataset.sessionOverrides);
      if (!resolution.ok) {
        ruleFailures += 1;
        continue;
      }
      const rule = dataset.priceLimitRules.find((entry) => entry.ruleId === resolution.ruleId);
      if (rule && rule.availableAt > decisionDate) ruleFailures += 1;
      const override = dataset.sessionOverrides.get(symbol)?.get(executionDate);
      if (override && (!override.availableAt || override.availableAt > decisionDate || !override.sourceSha256 || !/^[a-f0-9]{64}$/.test(override.sourceSha256))) ruleFailures += 1;
    }
  }
  if (ruleFailures > 0) {
    gaps.push({
      id: 'F.RULE', axis: 'dated_execution_rules', gapClass: 'external_blocker', blocking: true,
      detail: `${ruleFailures} symbol/execution sessions have no unique dated price-limit rule that is known at the decision session`,
      locator: 'dataset.priceLimitRules,dataset.stStatus', observedCount: ruleFailures, requiredCount: 0,
    });
  }

  // ---- the corporate actions ----
  const actionIds = new Set<string>();
  let actionFailures = 0;
  let unsupportedActions = 0;
  for (const action of dataset.corporateActions) {
    const problems: string[] = [];
    if (actionIds.has(action.actionId)) problems.push('duplicate_action_id');
    actionIds.add(action.actionId);
    if ((action as { type: string }).type !== 'CASH_DIVIDEND') {
      unsupportedActions += 1;
      problems.push('unsupported_share_or_rights_action');
    }
    if (!/^[0-9a-f]{64}$/.test(action.sourceSha256)) problems.push('missing_source_hash');
    if (!/^(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(action.grossPerShareCny)) problems.push('invalid_rational_amount');
    if (action.zeroShareComponent !== true) problems.push('missing_zero_share_statement');
    if (action.zeroRightsComponent !== true || action.shareRatio !== 0 || action.rightsRatio !== 0 || action.shareListingDate !== null || action.rightsPaymentDate !== null) problems.push('unproven_zero_share_or_rights_components');
    if (dataset.executionIndices.some((index) => calendar[index] === action.exDate)) {
      const previousDate = calendar[calendar.indexOf(action.exDate) - 1];
      if (!Number.isSafeInteger(action.exReferencePriceFen) || Number(action.exReferencePriceFen) <= 0
        || !action.exReferenceSourceSha256 || !/^[a-f0-9]{64}$/.test(action.exReferenceSourceSha256)
        || !action.exReferenceAvailableAt || action.exReferenceAvailableAt > previousDate) problems.push('missing_or_late_ex_reference');
    }
    if (dataset.corporateActions.filter((other) => other.symbol === action.symbol && other.exDate === action.exDate).length > 1) problems.push('ambiguous_multiple_ex_references');
    if (typeof action.coverageStatement !== 'string' || action.coverageStatement.length === 0) problems.push('missing_coverage_statement');
    if (!action.coverageStartDate || !validDate(action.coverageStartDate) || action.coverageStartDate > calendar[dataset.decisionIndices[0]]
      || !action.coverageEndDate || !validDate(action.coverageEndDate) || action.coverageEndDate < calendar[dataset.executionIndices[dataset.executionIndices.length - 1]]
      || !/^[a-f0-9]{64}$/.test(action.coverageSourceSha256 ?? '')) problems.push('missing_action_set_coverage_interval_or_source');
    if (!(action.announcementDate <= action.recordDate)) problems.push('announcement_after_record');
    if (!(action.recordDate < action.exDate)) problems.push('record_not_before_ex');
    if (!(action.exDate <= action.payDate)) problems.push('ex_after_pay');
    // Announcements may occur on a weekend. Record and ex must map to canonical sessions;
    // a record before this empty-cash inception has a provable zero entitlement.
    for (const [label, value] of [['announcementDate', action.announcementDate], ['recordDate', action.recordDate], ['exDate', action.exDate], ['payDate', action.payDate]] as const) {
      if (!validDate(value)) problems.push(`invalid_${label}`);
    }
    for (const [label, value] of [['recordDate', action.recordDate], ['exDate', action.exDate]] as const) {
      if (label === 'recordDate' && value < calendar[dataset.decisionIndices[0]]) continue;
      if (!calendar.includes(value)) problems.push(`unmapped_${label}`);
    }
    if (!dataset.symbols.includes(action.symbol)) problems.push('action_symbol_outside_parent');
    if (!calendar.some((session) => session >= action.payDate)) {
      problems.push('pay_date_outside_calendar');
    }
    if (problems.length > 0) {
      actionFailures += 1;
      gaps.push({
        id: `F.ACTION_${action.actionId}`,
        axis: 'corporate_action_completeness',
        gapClass: problems.includes('unsupported_share_or_rights_action') ? 'external_blocker' : 'implementation_defect',
        blocking: true,
        detail: `the corporate action ${action.actionId} is incomplete: ${problems.join(',')}`,
        locator: 'dataset.corporateActions',
        observedCount: problems.length, requiredCount: 0,
      });
    }
  }
  if (unsupportedActions > 0) {
    gaps.push({
      id: 'F.UNSUPPORTED_ACTION', axis: 'unsupported_share_or_rights_action', gapClass: 'external_blocker', blocking: true,
      detail: `${unsupportedActions} corporate actions carry a share or rights component, which this version does not support; they are never treated as "no event"`,
      locator: 'dataset.corporateActions', observedCount: unsupportedActions, requiredCount: 0,
    });
  }
  if (actionFailures === 0 && dataset.corporateActions.length === 0) {
    gaps.push({
      id: 'F.ACTION_SET_EMPTY', axis: 'corporate_action_coverage', gapClass: 'model_assumption', blocking: false,
      detail: 'the dataset declares an explicitly empty corporate-action set',
      locator: 'dataset.corporateActions', observedCount: 0, requiredCount: null,
    });
  }
  return gaps;
}

// ---------------------------------------------------------------------------
// The synthetic fixture path
// ---------------------------------------------------------------------------

export interface SyntheticAdmissionInput {
  readonly dataset: DailyDataset;
  readonly configs: readonly Arc1OriginalConfig[];
  readonly listingEvidence?: ReadonlyMap<string, ListingEvidence>;
}

/** Admit a synthetic fixture: its declared completeness must actually hold. */
export function admitSyntheticFixture(input: SyntheticAdmissionInput): AdmissionResult {
  const gaps: AdmissionGap[] = [];
  const notes: string[] = [];
  const { dataset, configs } = input;

  if (dataset.kind !== 'SYNTHETIC') {
    gaps.push({
      id: 'S01', axis: 'fixture_kind', gapClass: 'implementation_defect', blocking: true,
      detail: 'a fixture must be explicitly marked SYNTHETIC', locator: 'dataset.kind', observedCount: null, requiredCount: null,
    });
  }
  if (!dataset.generator) {
    gaps.push({
      id: 'S02', axis: 'fixture_generator', gapClass: 'implementation_defect', blocking: true,
      detail: 'a synthetic fixture must carry its complete generator specification', locator: 'dataset.generator', observedCount: null, requiredCount: null,
    });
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
      gaps.push({
        id: `S03-${identity.armId}`, axis: 'original_config_identity', gapClass: 'implementation_defect', blocking: true,
        detail: `the arm configuration is not the original REPLAY_LOCK object (${identity.rejection ?? 'unknown'})`,
        locator: `configs[${identity.armId}]`, observedCount: null, requiredCount: null,
      });
    }
  }
  const listingEvidence = input.listingEvidence ?? new Map<string, ListingEvidence>();
  gaps.push(...validateDatasetFields(dataset, { listingEvidence, requireExecutionBars: true }));

  notes.push('the lot rules, the symmetric price-limit bands, the tick, the T+1 rule and the fixed 20% dividend withholding are explicit MODEL_ASSUMPTION values of this profile');
  notes.push('a synthetic fixture never proves a real historical fact');

  const blocking = gaps.filter((gap) => gap.blocking);
  return {
    profileId: DAILY_CONTROL_PROFILE_ID,
    kind: 'SYNTHETIC',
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
// The real twenty-day path
// ---------------------------------------------------------------------------

export interface RealAdmissionInput {
  /** The repository root of the bound inputs. */
  readonly repoRoot: string;
  /** The path of input manifest 917. */
  readonly inputManifestPath: string;
  /** The sealed package root of the predecessor acceptance. */
  readonly packageRoot: string;
  /** An optional directory holding a byte-verified copy of the staging originals. */
  readonly referenceDir: string | null;
}

interface ManifestFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

interface InputManifest {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly files: readonly ManifestFile[];
  readonly predecessorSeal: string;
  readonly realDecisions: { readonly start: string; readonly end: string; readonly count: number };
  readonly initialCashFenPerArm: number;
  readonly feeBpsOneWayAllIn: number;
  readonly realEconomicAuthority: boolean;
  readonly newEconomicInvocations: number;
  readonly priorEconomicInvocations: number;
}

/** The logical obligations of the real package, read from the bound key set. */
export interface KeySetSummary {
  readonly total: number;
  readonly inScope: number;
  readonly exempt: number;
  readonly inScopeRule: number;
  readonly inScopeAction: number;
  readonly exemptRule: number;
  readonly exemptAction: number;
  readonly byAxis: Readonly<Record<string, number>>;
  readonly byStatus: Readonly<Record<string, number>>;
  readonly unknownApplicable: number;
}

export function summarizeKeySet(filePath: string): KeySetSummary {
  const text = fs.readFileSync(filePath, 'utf8');
  const byAxis: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  let total = 0;
  let inScope = 0;
  let exempt = 0;
  let inScopeRule = 0;
  let inScopeAction = 0;
  let exemptRule = 0;
  let exemptAction = 0;
  let unknownApplicable = 0;
  for (const line of text.split('\n')) {
    if (line.trim().length === 0) continue;
    const row = JSON.parse(line) as { axis: string; applicability: string; currentStatus: string };
    total += 1;
    byAxis[row.axis] = (byAxis[row.axis] ?? 0) + 1;
    byStatus[row.currentStatus] = (byStatus[row.currentStatus] ?? 0) + 1;
    const isAction = row.axis === 'company_action_interval';
    if (row.applicability === 'IN_SCOPE') {
      inScope += 1;
      if (isAction) inScopeAction += 1; else inScopeRule += 1;
      if (row.currentStatus === 'UNKNOWN_IN_225' || row.currentStatus === '225_COMPANY_ACTIONS_ALL_UNKNOWN') unknownApplicable += 1;
    } else {
      exempt += 1;
      if (isAction) exemptAction += 1; else exemptRule += 1;
    }
  }
  return {
    total, inScope, exempt, inScopeRule, inScopeAction, exemptRule, exemptAction,
    byAxis, byStatus, unknownApplicable,
  };
}

/** Admit the sealed twenty-day package. It never produces an economic output. */
export function admitRealPackage(input: RealAdmissionInput): AdmissionResult {
  const gaps: AdmissionGap[] = [];
  const notes: string[] = [];
  const unverifiable: string[] = [];

  const manifestDigest = fileSha256(input.inputManifestPath);
  if (manifestDigest !== DAILY_CONTROL_BOUND_HASHES.inputs) {
    throw new AdmissionRefused('INPUT_MANIFEST_HASH_MISMATCH', `${manifestDigest} != ${DAILY_CONTROL_BOUND_HASHES.inputs}`);
  }
  const manifest = JSON.parse(fs.readFileSync(input.inputManifestPath, 'utf8')) as InputManifest;
  if (manifest.stageId !== 'LEADER-DAILY-CONTROL-20261114') {
    throw new AdmissionRefused('INPUT_MANIFEST_STAGE_MISMATCH', manifest.stageId);
  }

  let verified = 0;
  for (const entry of manifest.files) {
    if (entry.path.startsWith('.equity-agent-staging/')) {
      // The staging originals are not inside the research sandbox mount. They are verified
      // from the byte-verified copy the controller placed in the exclusive job. A missing
      // copy is a BLOCKING gap: the run fails closed (finding F04).
      if (input.referenceDir === null) {
        unverifiable.push(entry.path);
        gaps.push({
          id: `IN-REFERENCE-${entry.path}`, axis: 'bound_input_verification', gapClass: 'external_blocker', blocking: true,
          detail: 'the byte-verified copy of a bound staging original is missing; the admission fails closed instead of claiming an out-of-band verification',
          locator: entry.path, observedCount: null, requiredCount: null,
        });
        continue;
      }
      const copy = path.join(input.referenceDir, path.basename(entry.path));
      if (!fs.existsSync(copy)) {
        unverifiable.push(entry.path);
        gaps.push({
          id: `IN-REFERENCE-${entry.path}`, axis: 'bound_input_verification', gapClass: 'external_blocker', blocking: true,
          detail: 'the byte-verified copy of a bound staging original is missing; the admission fails closed',
          locator: entry.path, observedCount: null, requiredCount: null,
        });
        continue;
      }
      const bytes = fs.statSync(copy).size;
      const digest = fileSha256(copy);
      if (bytes !== entry.bytes || digest !== entry.sha256) {
        gaps.push({
          id: `IN-${entry.path}`, axis: 'bound_input_verification', gapClass: 'external_blocker', blocking: true,
          detail: `the copy of a bound staging original does not match the manifest (${bytes} bytes, ${digest})`,
          locator: entry.path, observedCount: null, requiredCount: null,
        });
        continue;
      }
      verified += 1;
      continue;
    }
    const result = verifyBoundFile(input.repoRoot, entry);
    if (result.verified) {
      verified += 1;
    } else {
      unverifiable.push(entry.path);
      gaps.push({
        id: `IN-${entry.path}`, axis: 'bound_input_verification', gapClass: 'external_blocker', blocking: true,
        detail: `a bound input is not verifiable in this runtime (${result.detail})`,
        locator: entry.path, observedCount: null, requiredCount: null,
      });
    }
  }

  // ---- the package root must be the 917-signed predecessor root (finding F04) ----
  const expectedPackageRoot = path.join(input.repoRoot, manifest.predecessorSeal);
  const packageRootIsSigned = path.resolve(input.packageRoot) === path.resolve(expectedPackageRoot);
  if (!packageRootIsSigned) {
    // A copy is only accepted when EVERY file of the copy hashes to the 917-bound hash of
    // the same relative path: "verify A and consume B" is refused.
    let mismatches = 0;
    let checked = 0;
    const walk = (directory: string): void => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          walk(absolute);
          continue;
        }
        const relative = path.relative(input.repoRoot, absolute);
        const bound = manifest.files.find((file) => file.path === relative);
        if (!bound) {
          mismatches += 1;
          continue;
        }
        checked += 1;
        if (fileSha256(absolute) !== bound.sha256) mismatches += 1;
      }
    };
    if (fs.existsSync(input.packageRoot)) walk(input.packageRoot);
    if (mismatches > 0 || checked === 0) {
      gaps.push({
        id: 'REAL.PACKAGE_ROOT', axis: 'predecessor_package_binding', gapClass: 'external_blocker', blocking: true,
        detail: `the consumed package root is not the 917-signed predecessor root and ${mismatches} of its ${checked} files do not hash to the bound values`,
        locator: input.packageRoot, observedCount: mismatches, requiredCount: checked,
      });
    } else {
      notes.push(`the consumed package root is a hash-equivalent copy: ${checked} files match the 917-bound hashes`);
    }
  }

  if (gaps.some((gap) => gap.id === 'REAL.PACKAGE_ROOT')) {
    return { profileId: DAILY_CONTROL_PROFILE_ID, kind: 'REAL_PROJECTION', fixtureId: 'UNBOUND_ROOT_REFUSED',
      ready: false, gaps, denominators: { totalLogicalObligations: 0, applicable: 0, exempt: 0, applicableRuleObligations: 0,
        applicableActionObligations: 0, exemptRuleObligations: 0, exemptActionObligations: 0 }, configIdentity: [],
      economicMetrics: null, producerInvocations: 0, verifiedInputFiles: verified, unverifiableInputFiles: unverifiable,
      notes: ['Untrusted root was not consumed; denominator values were not read.'] };
  }

  // ---- the original configuration identity, read from the bound projection ----
  const signalInputPath = path.join(input.packageRoot, 'canonical-signal-input.json');
  const signalInput = JSON.parse(fs.readFileSync(signalInputPath, 'utf8')) as {
    profile: string;
    calendar: string[];
    symbols: string[];
    startIndex: number;
    endIndex: number;
    observability: Record<string, { observedSymbols: string[]; excluded: unknown[]; parentDenominator: number }>;
    configs: Arc1OriginalConfig[];
    economicReady: boolean;
    historicalPIT: boolean;
    heldSymbolsPolicy: string;
    listingDerivedNotPIT: boolean;
    rawClose: Record<string, (number | null)[]>;
    rawOpen?: Record<string, (number | null)[]>;
    rawHigh?: Record<string, (number | null)[]>;
    rawLow?: Record<string, (number | null)[]>;
    volume?: Record<string, (number | null)[]>;
    qfqClose: Record<string, (number | null)[]>;
    benchmarkClose: number[]; groupOf: Record<string, string>; groupSeries: Record<string, number[]>;
    stStatus?: Record<string, StStatus[]>; priceLimitRules?: DailyDataset['priceLimitRules'];
  };
  const configIdentity = signalInput.configs.map((config) => {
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
      gaps.push({
        id: `C-${identity.armId}`, axis: 'original_config_identity', gapClass: 'implementation_defect', blocking: true,
        detail: `the bound configuration is not the original REPLAY_LOCK object (${identity.rejection ?? 'unknown'})`,
        locator: 'canonical-signal-input.json#/configs', observedCount: null, requiredCount: null,
      });
    }
  }
  const r15 = signalInput.configs.find((config) => config.id === 'r15-band6');
  const c4 = signalInput.configs.find((config) => config.id === 'c4-overheat-only-stock-ablation');
  if (!r15 || canonicalSha256(r15) !== ARC1_R15_CONFIG_SHA256) {
    gaps.push({
      id: 'C-R15', axis: 'original_config_identity', gapClass: 'implementation_defect', blocking: true,
      detail: `the R15 configuration of the bound projection does not hash to the REPLAY_LOCK value ${ARC1_R15_CONFIG_SHA256}`,
      locator: 'canonical-signal-input.json#/configs', observedCount: null, requiredCount: null,
    });
  }
  if (!c4 || canonicalSha256(c4) !== ARC1_C4_CONFIG_SHA256) {
    gaps.push({
      id: 'C-C4', axis: 'original_config_identity', gapClass: 'implementation_defect', blocking: true,
      detail: `the C4 configuration of the bound projection does not hash to the REPLAY_LOCK value ${ARC1_C4_CONFIG_SHA256}`,
      locator: 'canonical-signal-input.json#/configs', observedCount: null, requiredCount: null,
    });
  }

  // ---- window identity ----
  const calendar = signalInput.calendar;
  const decisionDates = calendar.slice(signalInput.startIndex, signalInput.endIndex + 1);
  const executionDates = calendar.slice(signalInput.startIndex + 1, signalInput.endIndex + 2);
  const windowMatches = decisionDates.length === manifest.realDecisions.count
    && decisionDates[0] === manifest.realDecisions.start
    && decisionDates[decisionDates.length - 1] === manifest.realDecisions.end
    && executionDates.length === manifest.realDecisions.count
    && executionDates[executionDates.length - 1] > manifest.realDecisions.end;
  if (!windowMatches) {
    gaps.push({
      id: 'W01', axis: 'window_identity', gapClass: 'implementation_defect', blocking: true,
      detail: 'the bound projection does not carry the frozen twenty decision sessions and their twenty execution sessions',
      locator: 'canonical-signal-input.json#/startIndex,#/endIndex',
      observedCount: decisionDates.length, requiredCount: manifest.realDecisions.count,
    });
  }

  // ---- the parent denominator and the IPO / warm-up exemptions ----
  const parentDenominators = new Set<number>();
  let excludedRows = 0;
  for (const key of Object.keys(signalInput.observability)) {
    parentDenominators.add(signalInput.observability[key].parentDenominator);
    excludedRows += signalInput.observability[key].excluded.length;
  }
  const parentDenominator = parentDenominators.size === 1 ? [...parentDenominators][0] : -1;
  if (parentDenominator !== signalInput.symbols.length) {
    gaps.push({
      id: 'P01', axis: 'parent_denominator', gapClass: 'implementation_defect', blocking: true,
      detail: 'the parent denominator of the bound package is not the fixed parent set',
      locator: 'canonical-signal-input.json#/observability', observedCount: parentDenominator, requiredCount: signalInput.symbols.length,
    });
  }

  // ---- the logical obligations of the twenty-day window ----
  const keySetPath = path.join(input.packageRoot, 'minimum-required-key-set.jsonl');
  const keySet = summarizeKeySet(keySetPath);
  if (keySet.total !== 8100 || keySet.inScope !== 4131 || keySet.exempt !== 3969
    || keySet.inScopeRule !== 4080 || keySet.inScopeAction !== 51) {
    gaps.push({
      id: 'K00', axis: 'logical_obligations', gapClass: 'implementation_defect', blocking: true,
      detail: `the bound key set does not carry the frozen denominators (total ${keySet.total}, applicable ${keySet.inScope} = ${keySet.inScopeRule} rule + ${keySet.inScopeAction} action, exempt ${keySet.exempt})`,
      locator: 'minimum-required-key-set.jsonl', observedCount: keySet.total, requiredCount: 8100,
    });
  }
  if (keySet.unknownApplicable > 0) {
    const unknownRows = Object.entries(keySet.byStatus)
      .filter(([status]) => status === 'UNKNOWN_IN_225' || status === '225_COMPANY_ACTIONS_ALL_UNKNOWN')
      .map(([status, count]) => `${count} ${status}`)
      .join(', ');
    gaps.push({
      id: 'D04', axis: 'dated_execution_rules', gapClass: 'external_blocker', blocking: true,
      detail: `${keySet.inScopeRule} applicable dated-rule obligations and ${keySet.inScopeAction} applicable corporate-action obligations have no source-backed value (${unknownRows}); the UNKNOWN rows are not upgraded`,
      locator: 'minimum-required-key-set.jsonl',
      observedCount: keySet.unknownApplicable, requiredCount: keySet.inScope,
    });
  }

  // ---- the corporate actions of the window ----
  const actionsPath = path.join(input.packageRoot, 'selected-interval-actions.json');
  const actions = JSON.parse(fs.readFileSync(actionsPath, 'utf8')) as {
    scope: string; allActions: number; allKinds: Record<string, number>;
    inWindowOrUnresolvedYearRows: number; selected: unknown[];
  };
  let unknownActionRows = 0;
  let completeActionRows = 0;
  for (const row of actions.selected as { grade?: string; valueKind?: string; payload?: unknown }[]) {
    if (row.grade === 'U' || row.valueKind === 'UNKNOWN' || row.payload === null || row.payload === undefined) unknownActionRows += 1;
    else completeActionRows += 1;
  }
  if (unknownActionRows > 0) {
    gaps.push({
      id: 'D05', axis: 'corporate_actions_available_time', gapClass: 'external_blocker', blocking: true,
      detail: `${unknownActionRows} of the ${actions.selected.length} in-window corporate-action rows have no mandatory field value; the whole axis carries ${actions.allActions} UNKNOWN rows and no none-evidence proof`,
      locator: 'selected-interval-actions.json#/selected',
      observedCount: unknownActionRows, requiredCount: actions.selected.length,
    });
  }
  if (completeActionRows > 0) {
    notes.push(`${completeActionRows} in-window corporate-action rows carry a value`);
  }

  // ---- the execution OHLCV of the twenty-day window ----
  const hasRawOpen = typeof signalInput.rawOpen === 'object' && signalInput.rawOpen !== null;
  const hasRawHigh = typeof signalInput.rawHigh === 'object' && signalInput.rawHigh !== null;
  const hasRawLow = typeof signalInput.rawLow === 'object' && signalInput.rawLow !== null;
  if (!hasRawOpen || !hasRawHigh || !hasRawLow) {
    gaps.push({
      id: 'E01', axis: 'execution_ohlcv', gapClass: 'external_blocker', blocking: true,
      detail: 'the bound numeric projection stores the raw close only; the next raw open (and high/low) that this next-open execution policy needs is not present, and the qfq close is never substituted for it',
      locator: 'canonical-signal-input.json#/rawOpen,#/rawHigh,#/rawLow',
      observedCount: hasRawOpen ? 1 : 0, requiredCount: 3,
    });
  }
  const rawCloseSymbols = Object.keys(signalInput.rawClose ?? {});
  let missingRawClose = 0;
  const excludedSymbolsOf = (sessionIndex: number): Set<string> => {
    const key = String(sessionIndex);
    const rows = signalInput.observability[key] ?? signalInput.observability[String(sessionIndex - 1)];
    return new Set(rows ? rows.excluded.map((row) => (typeof row === 'string' ? row : (row as { symbol: string }).symbol)) : []);
  };
  for (let sessionIndex = signalInput.startIndex; sessionIndex <= signalInput.endIndex + 1; sessionIndex += 1) {
    const excluded = excludedSymbolsOf(sessionIndex);
    for (const symbol of signalInput.symbols) {
      if (excluded.has(symbol)) continue;
      const series = signalInput.rawClose?.[symbol];
      if (!series) { missingRawClose += 1; continue; }
      const value = series[sessionIndex];
      if (value === null || value === undefined) missingRawClose += 1;
    }
  }
  if (missingRawClose > 0) {
    gaps.push({
      id: 'E02', axis: 'raw_close_coverage', gapClass: 'external_blocker', blocking: true,
      detail: 'the bound projection has no raw close for every observable parent symbol on every window session',
      locator: 'canonical-signal-input.json#/rawClose',
      observedCount: missingRawClose, requiredCount: 0,
    });
  }
  notes.push(`${rawCloseSymbols.length} of ${signalInput.symbols.length} parent symbols carry a raw close series`);

  // The actual bound projection crosses the SAME field gate as fixtures. Missing
  // dated rules/ST/actions stay missing; UNKNOWN is never upgraded into a fixture.
  const listingPath = path.join(input.packageRoot, 'canonical-listing-evidence.json');
  const listing = JSON.parse(fs.readFileSync(listingPath, 'utf8')) as Record<string, ListingEvidence>;
  const mapPrices = (record: Record<string, (number | null)[]> | undefined): Map<string, (number | null)[]> =>
    new Map(Object.entries(record ?? {}).map(([symbol, values]) => [symbol, values.map((value) => value === null ? null : Math.round(value * 100))]));
  const projected: DailyDataset = {
    kind: 'REAL_PROJECTION', fixtureId: manifest.predecessorSeal, calendar, symbols: signalInput.symbols,
    groupOf: new Map(Object.entries(signalInput.groupOf)), groupIds: Object.keys(signalInput.groupSeries),
    groupSeries: new Map(Object.entries(signalInput.groupSeries)), qfqClose: new Map(Object.entries(signalInput.qfqClose)),
    volume: new Map(Object.entries(signalInput.volume ?? {})), rawCloseFen: mapPrices(signalInput.rawClose),
    rawOpenFen: mapPrices(signalInput.rawOpen), rawVolume: new Map(Object.entries(signalInput.volume ?? {})),
    benchmarkClose: signalInput.benchmarkClose,
    corporateActions: (actions.selected as { payload?: CorporateAction }[]).flatMap((row) => row.payload ? [row.payload] : []),
    decisionIndices: Array.from({ length: manifest.realDecisions.count }, (_, offset) => signalInput.startIndex + offset),
    executionIndices: Array.from({ length: manifest.realDecisions.count }, (_, offset) => signalInput.startIndex + offset + 1),
    generator: null, stStatus: new Map(Object.entries(signalInput.stStatus ?? {})),
    priceLimitRules: signalInput.priceLimitRules ?? [], sessionOverrides: new Map(),
  };
  for (const gap of validateDatasetFields(projected, { listingEvidence: new Map(Object.entries(listing)), requireExecutionBars: true })) {
    gaps.push({ ...gap, gapClass: gap.blocking ? 'external_blocker' : gap.gapClass, locator: `bound_projection:${gap.locator}` });
  }
  let invalidOhlc = 0;
  for (const index of projected.executionIndices) for (const symbol of projected.symbols) {
    if (listing[symbol]?.listingDate > calendar[index]) continue;
    const o = signalInput.rawOpen?.[symbol]?.[index], h = signalInput.rawHigh?.[symbol]?.[index];
    const l = signalInput.rawLow?.[symbol]?.[index], c = signalInput.rawClose?.[symbol]?.[index];
    if ([o, h, l, c].some((value) => value == null || !Number.isFinite(value) || Number(value) <= 0)
      || Number(l) > Math.min(Number(o), Number(c)) || Number(h) < Math.max(Number(o), Number(c)) || Number(l) > Number(h)) invalidOhlc += 1;
  }
  if (invalidOhlc > 0) gaps.push({ id: 'E03', axis: 'execution_ohlcv', gapClass: 'external_blocker', blocking: true,
    detail: `${invalidOhlc} actual symbol/session OHLC rows lack complete valid geometry`, locator: 'canonical-signal-input.json#/rawOpen,rawHigh,rawLow,rawClose', observedCount: invalidOhlc, requiredCount: 0 });

  // ---- the non-blocking known limits of the predecessor package ----
  notes.push(`the predecessor profile is ${signalInput.profile}: economicReady=${signalInput.economicReady}, historicalPIT=${signalInput.historicalPIT}, listingDerivedNotPIT=${signalInput.listingDerivedNotPIT}`);
  notes.push(`the predecessor signal rows are ${signalInput.heldSymbolsPolicy}; the daily held feedback is supplied by this stage's own session state`);
  notes.push(`${excludedRows} parent/date exclusions are retained; an exclusion is a source-backed IPO or warm-up fact and never a silent drop`);
  if (unverifiable.length > 0) {
    notes.push(`${unverifiable.length} bound file(s) are not mounted inside this offline runtime`);
  }

  const blocking = gaps.filter((gap) => gap.blocking);
  return {
    profileId: DAILY_CONTROL_PROFILE_ID,
    kind: 'REAL_PROJECTION',
    fixtureId: `LEADER-SIGNAL-MINIMAL-20261114/${manifest.predecessorSeal.split('/').pop() ?? 'sealed'}`,
    ready: blocking.length === 0,
    gaps,
    denominators: {
      totalLogicalObligations: keySet.total,
      applicable: keySet.inScope,
      exempt: keySet.exempt,
      applicableRuleObligations: keySet.inScopeRule,
      applicableActionObligations: keySet.inScopeAction,
      exemptRuleObligations: keySet.exemptRule,
      exemptActionObligations: keySet.exemptAction,
    },
    configIdentity,
    economicMetrics: null,
    producerInvocations: 0,
    verifiedInputFiles: verified,
    unverifiableInputFiles: unverifiable,
    notes,
  };
}

// ---------------------------------------------------------------------------
// The trusted execution gate (finding F09)
// ---------------------------------------------------------------------------

/** The trusted context that a real execution receipt must carry. */
export interface TrustedExecutionContext {
  readonly stageId: string;
  readonly attempt: string;
  readonly profileId: string;
  readonly boundHashes: Readonly<Record<string, string>>;
  readonly sourceSha256: Readonly<Record<string, string>>;
  readonly inputManifestSha256: string;
  readonly predecessorSeal: string;
  readonly firstDecision: string;
  readonly lastDecision: string;
  readonly arms: readonly { readonly armId: string; readonly initialCashFen: number }[];
  readonly feeBpsOneWay: number;
  readonly maxEconomicInvocations: number;
  /** Controller-bound actual data, listing evidence, task and unique receipt location. */
  readonly datasetSha256: string | null;
  readonly jobId: string;
  readonly receiptPath: string | null;
  readonly issuedBy: string;
}

/** Actual namespace work-directory identity, not a caller-chosen run label. */
export function runtimeJobIdentity(): string {
  const stat = fs.statSync('/work', { bigint: true });
  return `native-work:${stat.dev.toString()}:${stat.ino.toString()}`;
}

function runningContextProblems(context: TrustedExecutionContext): string[] {
  const problems: string[] = [];
  if (context.stageId !== DAILY_CONTROL_STAGE_ID || context.attempt !== DAILY_CONTROL_ATTEMPT
    || context.issuedBy !== 'Codex' || canonicalSha256(context.boundHashes) !== canonicalSha256(DAILY_CONTROL_BOUND_HASHES)
    || context.inputManifestSha256 !== DAILY_CONTROL_BOUND_HASHES.inputs) problems.push('FROZEN_CONTEXT_MISMATCH');
  const manifest = '/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/917_DAILY_CONTROL_INPUT_MANIFEST.json';
  if (!fs.existsSync(manifest) || fileSha256(manifest) !== context.inputManifestSha256) problems.push('ACTUAL_INPUT_MANIFEST_MISMATCH');
  if (canonicalSha256(Object.keys(context.sourceSha256).sort()) !== canonicalSha256([...DAILY_CONTROL_SOURCE_FILES].sort())) problems.push('SOURCE_SET_MISMATCH');
  for (const name of DAILY_CONTROL_SOURCE_FILES) {
    const actual = path.join('/repo', name);
    if (!fs.existsSync(actual) || fileSha256(actual) !== context.sourceSha256[name]) problems.push(`SOURCE_MISMATCH:${name}`);
  }
  if (context.jobId !== runtimeJobIdentity()) problems.push('RUNTIME_JOB_MISMATCH');
  return problems;
}

/** The receipt that a trusted controller issues for one conditional execution. */
export interface ExecutionReceipt {
  readonly schemaVersion: string;
  readonly context: TrustedExecutionContext;
  readonly issuedAt: string;
  readonly consumptionId: string;
}

export interface ReceiptValidation {
  readonly ok: boolean;
  readonly reasons: readonly string[];
}

/**
 * Validate an execution receipt against the trusted context.
 *
 * The expected context is NEVER taken from the receipt and never from the caller: the
 * receipt must carry exactly the context the controller signed. An empty file, a partial
 * receipt or a receipt with a caller-supplied hash therefore fails here, BEFORE any
 * consumption happens.
 */
export function validateExecutionReceipt(receipt: unknown, expected: TrustedExecutionContext): ReceiptValidation {
  const reasons: string[] = [];
  if (receipt === null || typeof receipt !== 'object') {
    return { ok: false, reasons: ['RECEIPT_NOT_AN_OBJECT'] };
  }
  reasons.push(...runningContextProblems(expected));
  const value = receipt as Partial<ExecutionReceipt>;
  if (value.schemaVersion !== 'leader.daily-control.execution-receipt.v1') reasons.push('SCHEMA_VERSION');
  if (typeof value.issuedAt !== 'string' || value.issuedAt.length === 0) reasons.push('ISSUED_AT');
  if (typeof value.consumptionId !== 'string' || value.consumptionId.length === 0) reasons.push('CONSUMPTION_ID');
  if (value.context === null || typeof value.context !== 'object') {
    reasons.push('CONTEXT_MISSING');
    return { ok: false, reasons };
  }
  const context = value.context as TrustedExecutionContext;
  const expectedDigest = canonicalSha256(expected);
  const actualDigest = canonicalSha256(context);
  if (expectedDigest !== actualDigest) reasons.push(`CONTEXT_DIGEST:${actualDigest}!=${expectedDigest}`);
  if (context.stageId !== expected.stageId) reasons.push('STAGE_ID');
  if (context.attempt !== expected.attempt) reasons.push('ATTEMPT');
  if (context.profileId !== expected.profileId) reasons.push('PROFILE_ID');
  if (context.inputManifestSha256 !== expected.inputManifestSha256) reasons.push('INPUT_MANIFEST');
  if (context.predecessorSeal !== expected.predecessorSeal) reasons.push('PREDECESSOR_SEAL');
  if (context.firstDecision !== expected.firstDecision || context.lastDecision !== expected.lastDecision) reasons.push('WINDOW');
  if (context.feeBpsOneWay !== expected.feeBpsOneWay) reasons.push('FEE');
  if (context.maxEconomicInvocations !== expected.maxEconomicInvocations) reasons.push('BUDGET');
  if (context.issuedBy !== expected.issuedBy) reasons.push('ISSUED_BY');
  if (canonicalSha256(context.arms) !== canonicalSha256(expected.arms)) reasons.push('ARMS');
  if (canonicalSha256(context.boundHashes) !== canonicalSha256(expected.boundHashes)) reasons.push('BOUND_HASHES');
  if (canonicalSha256(context.sourceSha256) !== canonicalSha256(expected.sourceSha256)) reasons.push('SOURCE_HASHES');
  return { ok: reasons.length === 0, reasons };
}

/**
 * The one-time consumption of an execution receipt.
 *
 * The consumption marker is created with the exclusive create flag, so exactly one process
 * can ever consume a receipt. A failed or refused run does NOT refund the receipt.
 */
export function consumeExecutionReceipt(
  receiptPath: string,
  expectedContext?: TrustedExecutionContext,
): { consumed: boolean; reason: string | null } {
  if (expectedContext === undefined) return { consumed: false, reason: 'TRUSTED_CONTEXT_REQUIRED' };
  if (expectedContext.receiptPath === null || path.resolve(receiptPath) !== path.resolve(expectedContext.receiptPath)) {
    return { consumed: false, reason: 'RECEIPT_PATH_NOT_AUTHORIZED' };
  }
  if (!fs.existsSync(receiptPath)) return { consumed: false, reason: 'RECEIPT_MISSING' };
  if (!fs.lstatSync(receiptPath).isFile() || fs.lstatSync(receiptPath).isSymbolicLink()) return { consumed: false, reason: 'RECEIPT_NOT_REGULAR_FILE' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  } catch {
    return { consumed: false, reason: 'RECEIPT_NOT_JSON' };
  }
  if (parsed === null || typeof parsed !== 'object') return { consumed: false, reason: 'RECEIPT_NOT_AN_OBJECT' };
  if (expectedContext !== undefined) {
    const validation = validateExecutionReceipt(parsed, expectedContext);
    if (!validation.ok) return { consumed: false, reason: `RECEIPT_INVALID:${validation.reasons.join(',')}` };
  }
  const marker = `${receiptPath}.consumed`;
  try {
    fs.writeFileSync(marker, `${JSON.stringify({ receiptPath, consumedAt: new Date().toISOString() })}\n`, { flag: 'wx' });
  } catch {
    return { consumed: false, reason: 'RECEIPT_ALREADY_CONSUMED' };
  }
  return { consumed: true, reason: null };
}


// ---------------------------------------------------------------------------
// The conditional producer (finding F09)
// ---------------------------------------------------------------------------

export interface ConditionalExecutionInput {
  /** The path of the receipt file the trusted controller issued. */
  readonly receiptPath: string;
  /** The trusted context; it is NEVER taken from the receipt. */
  readonly expectedContext: TrustedExecutionContext;
  readonly dataset: DailyDataset | null;
  readonly configs: readonly Arc1OriginalConfig[];
  readonly decisionIndices: readonly number[];
  readonly admission: AdmissionResult | null;
  readonly listingEvidence?: ReadonlyMap<string, ListingEvidence>;
  /** Pure component-fault injection only; real CLI does not accept a runner override. */
  readonly runner?: typeof runArms;
}

export interface ConditionalExecutionResult {
  readonly status: 'COMPLETED' | 'REFUSED' | 'FAILED';
  readonly refusalReason: string | null;
  readonly arms: readonly ArmRunResult[];
  readonly notStartedArms: readonly string[];
  readonly failure: { readonly armId: string; readonly code: string; readonly detail: string } | null;
  readonly consumed: boolean;
}

/**
 * The conditional producer.
 *
 * The order is frozen: the economic authority is checked FIRST, then the receipt is
 * validated against the trusted context, then the data admission must pass, and only then
 * is the receipt consumed. The consumption is one-time and is NOT refunded when a later
 * arm fails; a failed arm stops every following arm (findings F09 and F12).
 */
export function executeConditionalArms(input: ConditionalExecutionInput): ConditionalExecutionResult {
  const refuse = (reason: string, consumed = false): ConditionalExecutionResult => ({
    status: 'REFUSED', refusalReason: reason, arms: [], notStartedArms: input.configs.map((config) => config.id), failure: null, consumed,
  });
  // 1. the economic authority of this stage
  if (input.expectedContext.maxEconomicInvocations <= 0) {
    return refuse('EXECUTION_NOT_AUTHORIZED:the frozen economic budget of this stage is zero');
  }
  const context = input.expectedContext;
  const contextProblems = runningContextProblems(context);
  if (contextProblems.length > 0) return refuse(`EXECUTION_CONTEXT_INVALID:${contextProblems.join(',')}`);
  if (input.dataset === null || input.admission === null) return refuse('ADMITTED_INPUT_REQUIRED');
  if (input.dataset.kind === 'REAL_PROJECTION') return refuse('REAL_EXECUTION_AUTHORITY_NOT_ACTIVATED');
  if (context.predecessorSeal !== 'SYNTHETIC_FIXTURE_ONLY') return refuse('PREDECESSOR_CONTEXT_MISMATCH');
  const dataset = input.dataset;
  const listingEvidence = input.listingEvidence ?? new Map<string, ListingEvidence>();
  if (context.maxEconomicInvocations < input.configs.length || input.configs.length === 0
    || context.profileId !== DAILY_CONTROL_PROFILE_ID || context.feeBpsOneWay !== 5
    || context.jobId.length === 0 || context.receiptPath === null
    || path.resolve(context.receiptPath) !== path.resolve(input.receiptPath)) return refuse('EXECUTION_CONTEXT_NOT_APPLICABLE');
  if (canonicalSha256(context.arms.map((arm) => arm.armId)) !== canonicalSha256(input.configs.map((config) => config.id))
    || context.arms.some((arm) => arm.initialCashFen !== 10000000)
    || input.configs.some((config) => !verifyOriginalConfig(config).ok)) return refuse('EXECUTION_ARM_MISMATCH');
  if (canonicalSha256(input.decisionIndices) !== canonicalSha256(dataset.decisionIndices)
    || context.firstDecision !== dataset.calendar[input.decisionIndices[0]]
    || context.lastDecision !== dataset.calendar[input.decisionIndices[input.decisionIndices.length - 1]]) return refuse('EXECUTION_WINDOW_MISMATCH');
  if (context.datasetSha256 === null || context.datasetSha256 !== canonicalSha256({ dataset, listingEvidence })) {
    return refuse('EXECUTION_DATASET_MISMATCH');
  }
  // 2. the receipt, validated against the trusted context
  if (!fs.existsSync(input.receiptPath)) {
    return refuse('EXECUTION_RECEIPT_INVALID:RECEIPT_MISSING');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(input.receiptPath, 'utf8'));
  } catch {
    return refuse('EXECUTION_RECEIPT_INVALID:RECEIPT_NOT_JSON');
  }
  const validation = validateExecutionReceipt(parsed, input.expectedContext);
  if (!validation.ok) {
    return refuse(`EXECUTION_RECEIPT_INVALID:${validation.reasons.join(',')}`);
  }
  // 3. the data admission
  if (!input.admission.ready) {
    return refuse('ADMISSION_BLOCKED:the data admission is not ready');
  }
  // Never trust a caller's ready boolean instead of validating these exact consumed facts.
  const fieldGaps = validateDatasetFields(dataset, { listingEvidence, requireExecutionBars: true });
  if (fieldGaps.some((gap) => gap.blocking)) return refuse(`ADMISSION_BLOCKED:${fieldGaps.filter((gap) => gap.blocking).map((gap) => gap.id).join(',')}`);
  // 4. the one-time consumption
  const consumption = consumeExecutionReceipt(input.receiptPath, input.expectedContext);
  if (!consumption.consumed) {
    return refuse(`EXECUTION_RECEIPT_INVALID:${consumption.reason ?? 'UNKNOWN'}`);
  }
  // 5. the arms: the first failure stops the following arms and is never refunded
  let result: ArmsRunResult;
  try { result = (input.runner ?? runArms)(dataset, input.configs, input.decisionIndices); }
  catch (error) {
    return { status: 'FAILED', refusalReason: null, arms: [], notStartedArms: input.configs.map((config) => config.id), consumed: true,
      failure: { armId: input.configs[0]?.id ?? '', code: 'EXECUTION_RUNTIME_FAILURE', detail: String(error) } };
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
