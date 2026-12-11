/**
 * G3-R1-01 — the research READ policy, as a single fail-closed guard.
 *
 * The rejected candidate treated "the hold-out may not be read for research"
 * as "the hold-out must not be qualified at all", which shrank the formal data
 * denominator. The two are different contracts and both are enforced here:
 *
 *   DATA QUALIFICATION — may read ANY date in the formal window, hold-out
 *     included, but may only return existence / PIT-visibility / unit /
 *     lineage / conflict / hash facts. It must never return eligibility,
 *     ranking, value or performance.
 *
 *   RESEARCH READ (selection, tuning, performance, holdings) — may read only
 *     `..2025-09-30`. Any hold-out read raises `TemporalScopeError` with the
 *     UNIQUE code `IN_FINAL_HOLDOUT`, so a consumer can prove which guard fired.
 */

import { forbiddenHoldoutDates, isHoldout, type ScopeSpec } from './l1-scope.js';

export type AccessPurpose =
  | 'data_qualification'
  | 'selection'
  | 'tuning'
  | 'performance'
  | 'holdings'
  | 'reporting';

const RESEARCH_PURPOSES: ReadonlySet<AccessPurpose> = new Set<AccessPurpose>([
  'selection', 'tuning', 'performance', 'holdings',
]);

export function isResearchPurpose(purpose: AccessPurpose): boolean {
  return RESEARCH_PURPOSES.has(purpose);
}

export class TemporalScopeError extends Error {
  readonly code: 'IN_FINAL_HOLDOUT';
  readonly date: string;
  readonly purpose: AccessPurpose;
  readonly forbiddenFrom: string;
  constructor(date: string, purpose: AccessPurpose, forbiddenFrom: string) {
    super(`IN_FINAL_HOLDOUT: ${purpose} may not read ${date}; the final hold-out is forbidden from ${forbiddenFrom}`);
    this.name = 'TemporalScopeError';
    this.code = 'IN_FINAL_HOLDOUT';
    this.date = date;
    this.purpose = purpose;
    this.forbiddenFrom = forbiddenFrom;
  }
}

/**
 * The single temporal guard. Data qualification passes for every formal-window
 * date; every research purpose fails closed on the hold-out.
 */
export function assertReadable(date: string, purpose: AccessPurpose, scope: ScopeSpec): void {
  if (purpose === 'data_qualification') return;
  if (isHoldout(scope, date)) throw new TemporalScopeError(date, purpose, scope.holdoutFrom);
}

export interface QualifiedFact {
  /** True when a fact exists at all. */
  exists: boolean;
  /** True when the fact was visible at or before the decision instant. */
  pitVisible: boolean | null;
  /** The declared unit of the fact, or null when unknown. */
  unit: string | null;
  /** Resolved lineage references, or null when unprovable. */
  lineageRefs: string[] | null;
  /** True when a real conflict was isolated rather than silently resolved. */
  conflictIsolated: boolean;
  /** True when a verified-empty partition was confirmed empty (never fabricated). */
  verifiedEmpty: boolean;
  /** The canonical hash of the published fact bytes. */
  factSha256: string | null;
}

/** Only these keys may leave a data-qualification entry point. */
const QUALIFIED_KEYS: ReadonlySet<keyof QualifiedFact> = new Set([
  'exists', 'pitVisible', 'unit', 'lineageRefs', 'conflictIsolated', 'verifiedEmpty', 'factSha256',
]);

export class QualificationLeakError extends Error {
  readonly code: 'RESEARCH_FIELD_LEAKED_FROM_QUALIFICATION';
  constructor(key: string) {
    super(`RESEARCH_FIELD_LEAKED_FROM_QUALIFICATION: the data-qualification entry point returned "${key}"`);
    this.name = 'QualificationLeakError';
    this.code = 'RESEARCH_FIELD_LEAKED_FROM_QUALIFICATION';
  }
}

/**
 * Strip a fact down to what data qualification is allowed to assert, and refuse
 * outright if the caller tried to smuggle a strategy-facing field through.
 */
export function qualify(fact: QualifiedFact & Record<string, unknown>): QualifiedFact {
  for (const key of Object.keys(fact)) {
    if (!QUALIFIED_KEYS.has(key as keyof QualifiedFact)) throw new QualificationLeakError(key);
  }
  const out: QualifiedFact = {
    exists: fact.exists,
    pitVisible: fact.pitVisible,
    unit: fact.unit,
    lineageRefs: fact.lineageRefs,
    conflictIsolated: fact.conflictIsolated,
    verifiedEmpty: fact.verifiedEmpty,
    factSha256: fact.factSha256,
  };
  return out;
}

/** The machine-readable read policy a candidate publishes. */
export interface ReadPolicy {
  dataQualificationWindow: { from: string; to: string };
  researchReadableWindow: { from: string; to: string };
  forbiddenHoldout: { from: string; to: string };
  researchPurposes: AccessPurpose[];
  guardCode: 'IN_FINAL_HOLDOUT';
  note: string;
}

export function buildReadPolicy(scope: ScopeSpec, allDecisionDates: string[]): ReadPolicy {
  return {
    dataQualificationWindow: { from: scope.decisionWindow.from, to: scope.decisionWindow.to },
    researchReadableWindow: { from: scope.decisionWindow.from, to: forbiddenHoldoutDates(allDecisionDates, scope)[0] ? (String(forbiddenHoldoutDates(allDecisionDates, scope)[0]!).slice(0, 7) + '-01') : scope.decisionWindow.to },
    forbiddenHoldout: { from: scope.holdoutFrom, to: scope.decisionWindow.to },
    researchPurposes: [...RESEARCH_PURPOSES],
    guardCode: 'IN_FINAL_HOLDOUT',
    note: 'data qualification may verify hold-out facts; selection, tuning, performance and holdings reads of the hold-out fail closed with IN_FINAL_HOLDOUT',
  };
}
