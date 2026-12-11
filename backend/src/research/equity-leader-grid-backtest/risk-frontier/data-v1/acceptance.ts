/**
 * PHASE31-DATA-ADAPTER — the integrated acceptance matrix.
 *
 * Every row of the matrix of contract 121 §9 carries one positive control and one real
 * falsifying control. The falsifying controls are implemented in `controls.ts`: they call
 * the real implementation of the stage and they observe the real refusal, so no control of
 * this module weakens an assertion and no control throws a hand written error of its own.
 *
 * The module owns no economic semantics. It reads the facts of the run, it drives the real
 * entry points of the stage and it records what happened.
 */

import { Phase31ControlFacts, Phase31ControlResult, phase31RunControls } from './controls.js';

/** One case of the acceptance matrix. */
export interface Phase31AcceptanceCase {
  readonly id: string;
  readonly name: string;
  readonly kind: 'positive' | 'falsifying';
  readonly ok: boolean;
  readonly detail: string;
  /** the rule of the refusal that the implementation produced */
  readonly observedRule: string | null;
  /** the rule that the implementation had to produce */
  readonly expectedRule: string | null;
  /** whether the unmutated twin of the control was accepted */
  readonly twinAccepted: boolean | null;
}

/** One row of the mapping of the twenty-four legacy acceptance items. */
export interface Phase31LegacyItem {
  readonly item: number;
  readonly requirement: string;
  readonly acceptanceRows: readonly string[];
  readonly evidence: string;
}

/**
 * The explicit mapping of the twenty-four legacy acceptance items of contract 77 §11.
 *
 * The sixteen rows of the acceptance matrix of contract 121 §9 cover the twenty-four items.
 * The mapping is published with the candidate and it names the real control of every item.
 */
export const PHASE31_LEGACY_24_MAPPING: readonly Phase31LegacyItem[] = Object.freeze([
  {
    item: 1,
    requirement: 'the pinned inputs, the owner, the attempt, the provider and the budget pass and any drift stops before the network',
    acceptanceRows: ['A01'],
    evidence: 'the control A01-P verifies the checkpoint and the amended receipt, the control A01-F refuses a drifted receipt',
  },
  {
    item: 2,
    requirement: 'the calendar yields exactly 240 monthly sessions and an empty, missing or non-monotonic calendar blocks',
    acceptanceRows: ['A02'],
    evidence: 'the control A02-P derives the 240 report months, the control A02-F refuses a missing month',
  },
  {
    item: 3,
    requirement: 'the universe yields exactly 100 symbols over 13 groups and a mismatch is an input drift',
    acceptanceRows: ['A02'],
    evidence: 'the controls A02-F2 and A02-F3 refuse a projection with an extra field and a drifted group authority',
  },
  {
    item: 4,
    requirement: 'seal P contains exactly 2601 logical units before the value calls and any shrink, add or reorder blocks',
    acceptanceRows: ['A03'],
    evidence: 'the control A03-P rebuilds the 2601 units on both sides, the control A03-F refuses a dropped unit',
  },
  {
    item: 5,
    requirement: 'every attempt carries a durable pre-call reservation and a call without a reservation fails',
    acceptanceRows: ['A04'],
    evidence: 'the control A04-P reads the real ledger and checks that every completion has its reservation, the control A04-F refuses a rewritten ledger',
  },
  {
    item: 6,
    requirement: 'every retry consumes budget and the exhaustion blocks without an unreserved socket',
    acceptanceRows: ['A04'],
    evidence: 'the control A04-F2 runs the real transport with an exhausted budget and observes that no exchange was sent',
  },
  {
    item: 7,
    requirement: 'an identical successful resume is idempotent and a differing second success is a conflict',
    acceptanceRows: ['A06'],
    evidence: 'the controls A06-P, A06-F and A06-F2 run the real transport in the resume mode',
  },
  {
    item: 8,
    requirement: 'a provider, method, argument, field, frequency, adjust flag or package drift fails before the use',
    acceptanceRows: ['A07'],
    evidence: 'the control A07-F refuses a foreign adjust flag with the real parser, the control A07-F2 refuses a foreign source kind',
  },
  {
    item: 9,
    requirement: 'the raw and the qfq identities remain disjoint and a relabelling or a mixed row fails',
    acceptanceRows: ['A07'],
    evidence: 'the control A07-P observes the disjoint adjust types of the real run',
  },
  {
    item: 10,
    requirement: 'the current fixed membership projected into a historical point in time unit fails',
    acceptanceRows: ['A08'],
    evidence: 'A08-F2 injects a current membership payload into a historical unit; the actual diagnostic schema rejects promotion and accepts the original UNKNOWN twin',
  },
  {
    item: 11,
    requirement: 'the current group label projected before a proven availability fails',
    acceptanceRows: ['A08'],
    evidence: 'A08-F3 rejects an observed current group projected into historical classification; A02-F3 separately tests authority membership drift',
  },
  {
    item: 12,
    requirement: 'the listing success, the verified empty and the provider failure remain distinct',
    acceptanceRows: ['A08', 'A10'],
    evidence: 'A08-F4 parses actual success/verified-empty/failed/incomplete/missing master fixtures through all three paths, retaining distinct reason and source and accepting the DERIVED baseline',
  },
  {
    item: 13,
    requirement: 'the dated warning and suspension facts can be observed and the inferred limit status and rules remain unknown',
    acceptanceRows: ['A08'],
    evidence: 'the control A08-P observes the dated units of the real run',
  },
  {
    item: 14,
    requirement: 'a complete action payload normalizes and a missing announcement, ex date, payment or ratio remains unknown',
    acceptanceRows: ['A09'],
    evidence: 'the controls A09-P and A09-F call the real action resolver',
  },
  {
    item: 15,
    requirement: 'a false empty action differs from a missing or failed one and cannot erase a planned symbol-year',
    acceptanceRows: ['A09'],
    evidence: 'A09-F5 uses actual transport and three collection paths: missing/failed/incomplete/verified-empty each retain one UNKNOWN symbol-year, a distinct reason and actual raw/P-seal provenance; complete twin is OBSERVED',
  },
  {
    item: 16,
    requirement: 'the diagnostic benchmark normalizes only as the diagnostic axis and a relabelling fails',
    acceptanceRows: ['A07'],
    evidence: 'A07-P retains the diagnostic axis; A07-F6 relabels a real observed P0 unit as B0 and the actual stage schema rejects it',
  },
  {
    item: 17,
    requirement: 'the official benchmarks stay counted unknown units and a copied substitute fails',
    acceptanceRows: ['A10'],
    evidence: 'A10-P counts the real unknown denominator; A07-F6 rejects copying the diagnostic benchmark into the official axis',
  },
  {
    item: 18,
    requirement: 'all sixteen axes exist and validate and a custom fact schema fails',
    acceptanceRows: ['A10'],
    evidence: 'the control A10-F refuses an unknown unit without a reason with the real ER0 validator',
  },
  {
    item: 19,
    requirement: 'the producer and the verifier independently parse the same envelopes into byte identical units',
    acceptanceRows: ['A11', 'A13'],
    evidence: 'the controls A11-P and A13-P compare the two real roots shard by shard',
  },
  {
    item: 20,
    requirement: 'a verifier that imports the producer parser fails the source closure',
    acceptanceRows: ['A11'],
    evidence: 'A11-F2 injects a producer parser into the actual verifier closure gate, with the unmodified real graph as its accepted twin',
  },
  {
    item: 21,
    requirement: 'a coordinated manifest or count tamper fails the exact set reconstruction',
    acceptanceRows: ['A03'],
    evidence: 'the control A03-P compares the rebuilt denominator with the observed units, the control A03-F refuses a dropped unit',
  },
  {
    item: 22,
    requirement: 'an interrupted publication, an fsync failure, a symlink or path escape, an attempt reuse and an overwrite fail safely',
    acceptanceRows: ['A14'],
    evidence: 'A14-F/F2 refuse reuse/tamper; A14-F4 injects actual publication fsync EIO and retains PARTIAL; A14-F5/F6 refuse hardlink/symlink payloads with valid publication/readback twins; A15-F refuses path escape',
  },
  {
    item: 23,
    requirement: 'the publication is append-only and verifies externally from fresh reads',
    acceptanceRows: ['A14'],
    evidence: 'the control A14-P publishes and reads a real candidate back',
  },
  {
    item: 24,
    requirement: 'the performance, the economic runner, the research frontier, the API, the user interface, the production, the order and the capital artefacts and calls remain zero',
    acceptanceRows: ['A16'],
    evidence: 'the control A16-P reads the real permission report and the prohibited counters, the control A16-F refuses a foreign receipt',
  },
]);

/**
 * Run the integrated acceptance matrix.
 *
 * The function runs the real controls and it returns their observations. A control that
 * does not pass is a failure of the run and it is never reported as a pass.
 */
export async function phase31AcceptanceMatrix(
  facts: Phase31ControlFacts,
): Promise<readonly Phase31AcceptanceCase[]> {
  const controls: readonly Phase31ControlResult[] = await phase31RunControls(facts);
  return controls.map((control) => ({
    id: control.id,
    name: control.name,
    kind: control.kind,
    ok: control.ok,
    detail: control.detail,
    observedRule: control.observedRule,
    expectedRule: control.expectedRule,
    twinAccepted: control.twinAccepted,
  }));
}
