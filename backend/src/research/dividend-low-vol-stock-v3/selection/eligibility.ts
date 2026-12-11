/**
 * DLV3-201/202 — the eligibility evaluator and the closed terminal
 * classification.
 *
 * Every expected identity ends in EXACTLY ONE terminal state:
 *
 *   data_insufficient                    any required evidence is missing,
 *                                        invalid, conflict, unknown or
 *                                        not_evaluable;
 *   rule_failed                          every required evidence is evaluable
 *                                        but at least one hard threshold
 *                                        failed;
 *   eligible_selected                    allocated;
 *   eligible_not_selected_industry_cap   eligible but the industry cap bound;
 *   eligible_not_selected_capacity       eligible but the count cap bound.
 *
 * ALL applicable reasons are kept, never only the first one. The E01..E17
 * verdicts come from the PRODUCTION evaluator: this module never re-implements
 * a field rule.
 */

import {
  evaluateE05AtDecision, evaluateE17FromCompletedDependencies, evaluateField,
  type FieldEvaluation, type FieldFacts, type FieldIdentity,
} from '../data/l1-field-evaluation.js';
import { FIELD_SPECS } from '../data/l1-field-evaluation.js';
import type { RejectionReason, TerminalState } from './contracts.js';

export interface EligibilityResult {
  decisionAt: string;
  symbol: string;
  terminalState: TerminalState;
  reasons: RejectionReason[];
  /** the field verdicts that produced the classification */
  evaluations: FieldEvaluation[];
  /** the latest availableAt of every fact that fed the classification */
  availableAtMax: string | null;
  /** every fact reference that fed the classification */
  inputFactRefs: string[];
}

/** The fields that carry a per-(symbol, decisionDate) identity. */
export const DECISION_SCOPED_FIELDS: readonly string[] = FIELD_SPECS
  .filter((f) => f.scope === 'decisionDate')
  .map((f) => f.id)
  .sort();

/** The universe-scoped field (one identity per symbol). */
export const UNIVERSE_SCOPED_FIELDS: readonly string[] = FIELD_SPECS
  .filter((f) => f.scope === 'universeSymbol')
  .map((f) => f.id)
  .sort();

/** The symbol-year scoped field. */
export const YEAR_SCOPED_FIELDS: readonly string[] = FIELD_SPECS
  .filter((f) => f.scope === 'symbolYear')
  .map((f) => f.id)
  .sort();

/**
 * Restrict the corporate actions to the ones VISIBLE at the decision instant.
 *
 * The production evaluator applies the visibility filter itself for every
 * decision-date-scoped field. The year-scoped field (E05) has no decision date
 * of its own, so its PIT guarantee is supplied here: the facts it may see are
 * the ones that had been announced by the decision instant. The RULE is not
 * rewritten; only the visibility of the facts it reads changes.
 */
export function factsVisibleAt(facts: FieldFacts, decisionAt: string): FieldFacts {
  const actions = new Map<string, FieldFacts['actions'] extends Map<string, infer V> ? V : never>();
  for (const [symbol, rows] of facts.actions) {
    const visible = rows.filter((a) => a.availableAt <= decisionAt);
    actions.set(symbol, visible);
  }
  return { ...facts, actions };
}

function reasonOf(e: FieldEvaluation): RejectionReason {
  return {
    fieldId: e.identity.fieldId,
    reasonCode: e.reasonCode,
    evidenceState: e.evidenceState,
    eligibility: e.eligibility,
  };
}

/**
 * Classify ONE expected identity from its field verdicts.
 *
 * The states are evaluated in a fixed order so the reason list is stable.
 */
export function classify(
  _decisionAt: string,
  _symbol: string,
  evaluations: readonly FieldEvaluation[],
): { terminalState: TerminalState; reasons: RejectionReason[] } {
  const ordered = [...evaluations].sort((a, b) => (a.identity.fieldId < b.identity.fieldId ? -1 : a.identity.fieldId > b.identity.fieldId ? 1 : 0));
  const insufficient = ordered.filter((e) => e.evidenceState !== 'verified');
  if (insufficient.length > 0) {
    return { terminalState: 'data_insufficient', reasons: ordered.map(reasonOf) };
  }
  const failed = ordered.filter((e) => e.eligibility === 'fail');
  if (failed.length > 0) {
    return { terminalState: 'rule_failed', reasons: ordered.map(reasonOf) };
  }
  // A field whose rule does not apply (the financial-sector exemption) is not a
  // failure and not a missing fact. Every other not_evaluable fails closed.
  const notEvaluable = ordered.filter((e) => e.eligibility === 'not_evaluable' && !NOT_APPLICABLE_REASON_CODES.has(e.reasonCode));
  if (notEvaluable.length > 0) {
    return { terminalState: 'data_insufficient', reasons: ordered.map(reasonOf) };
  }
  const failedExempt = ordered.filter((e) => e.eligibility === 'fail');
  if (failedExempt.length > 0) {
    return { terminalState: 'rule_failed', reasons: ordered.map(reasonOf) };
  }
  return { terminalState: 'eligible_selected', reasons: [] };
}

/**
 * The reason codes that mean "this constraint DOES NOT APPLY", as opposed to
 * "this constraint could not be evaluated".
 *
 * The frozen protocol requires the operating-cash-flow rule only for NON-financial
 * enterprises ("非金融企业经营现金流/净利润不少于0.8"). The production evaluator
 * reports the financial-sector exemption as `not_evaluable`, which must not be
 * read as a missing fact: a bank is not excluded by a rule that does not apply
 * to it. Every other `not_evaluable` fails closed.
 */
export const NOT_APPLICABLE_REASON_CODES: ReadonlySet<string> = new Set([
  'OCF_TO_NET_INCOME_FINANCIAL_EXEMPT',
]);

/** Evaluate the field verdicts of one (decisionAt, symbol) identity. */
export function evaluateIdentity(
  decisionAt: string,
  symbol: string,
  visibleFacts: FieldFacts,
  universeEvaluations: ReadonlyMap<string, FieldEvaluation>,
): FieldEvaluation[] {
  const identities: FieldIdentity[] = [];
  for (const fieldId of DECISION_SCOPED_FIELDS) {
    identities.push({ fieldId, scope: 'decisionDate', symbol, decisionAt, year: null, key: `${fieldId}|${symbol}|${decisionAt}` });
  }
  for (const fieldId of UNIVERSE_SCOPED_FIELDS) {
    identities.push({ fieldId, scope: 'universeSymbol', symbol, decisionAt: null, year: null, key: `${fieldId}|${symbol}` });
  }
  // The universe-scoped identity is evaluated ONCE per symbol and reused: it has
  // no time dimension, so evaluating it per date would only cost time.
  const dateScoped = identities.filter((i) => i.scope === 'decisionDate' && i.fieldId !== 'E17');
  // The year-scoped field has no decision date of its own, so the selection
  // picks the most recent YEAR whose three-year window is fully visible at the
  // decision instant. The rule itself is the production one; only the year is
  // chosen, and a year whose dividends had not been announced yet is skipped
  // instead of being answered from the future.
  const year = Number(decisionAt.slice(0, 4));
  const yearScoped: FieldIdentity[] = [];
  for (const fieldId of YEAR_SCOPED_FIELDS) {
    if (fieldId !== 'E05') throw new Error(`UNSUPPORTED_SELECTION_YEAR_FIELD: ${fieldId}`);
    let chosen: FieldEvaluation | null = null;
    let fallback: FieldEvaluation | null = null;
    for (let y = year; y >= year - 3; y -= 1) {
      const ev = evaluateE05AtDecision(visibleFacts, symbol, y, decisionAt);
      fallback ??= ev;
      if (ev.evidenceState === 'verified') { chosen = ev; break; }
    }
    yearScoped.push(chosen?.identity ?? fallback!.identity);
  }
  const universeScoped = identities.filter((i) => i.scope === 'universeSymbol');
  const out: FieldEvaluation[] = [
    ...dateScoped.map((identity) => evaluateField(identity, visibleFacts)),
    ...universeScoped.map((identity) => evaluateField(identity, visibleFacts)),
    ...yearScoped.map((identity) => evaluateE05AtDecision(visibleFacts, symbol, identity.year!, decisionAt)),
  ];
  for (const identity of universeScoped) {
    const cached = universeEvaluations.get(identity.key);
    if (cached) {
      const i = out.findIndex((e) => e.identity.key === identity.key);
      if (i >= 0) out[i] = cached;
    }
  }
  const e17Identity: FieldIdentity = {
    fieldId: 'E17', scope: 'decisionDate', symbol, decisionAt, year: null,
    key: `E17|${symbol}|${decisionAt}`,
  };
  out.push(evaluateE17FromCompletedDependencies(e17Identity, out, visibleFacts));
  return out.sort((a, b) => (a.identity.fieldId < b.identity.fieldId ? -1 : a.identity.fieldId > b.identity.fieldId ? 1 : 0));
}
