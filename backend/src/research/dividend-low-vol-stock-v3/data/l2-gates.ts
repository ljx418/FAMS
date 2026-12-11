/**
 * DLV3-DATA-306 (G3-R1-02) — the Gate 3 (L2) numeric gates.
 *
 * Each gate is computed SEPARATELY and none may mask another.
 *
 * G3-R1-02: the previous candidate set `G3-BENCHMARK` to the individual-stock
 * trade-state counts, which made it a byte-for-byte copy of `G3-TRADE-STATUS`.
 * The frozen protocol requires TWO formal TOTAL-RETURN arms (B0 沪深300全收益 /
 * H00300 and B1 中证红利低波全收益 / H20269). Each arm is now reported on its
 * own benchmark/date identity set, and the protocol's combined conclusion is a
 * separate row. A price-only index may never stand in for either arm.
 *
 * The two DOWNSTREAM gates ("selected-candidate core facts" and "actual-holdings
 * corporate actions") have NO denominator at this stage: no candidate has been
 * selected and no portfolio has been held, so they are reported as
 * `not_evaluable` with an explicit reason. They must never be faked into a pass
 * with an invented denominator.
 */

export type GateVerdict = 'pass' | 'fail' | 'not_evaluable';

export interface Gate {
  id: string;
  description: string;
  numerator: number;
  denominator: number;
  coveragePct: number;
  thresholdPct: number;
  verdict: GateVerdict;
  reason: string;
  denominatorSource: string;
  /** true for gates that belong to a downstream stage and cannot be evaluated here. */
  downstream?: boolean;
}

export function buildGate(
  id: string, description: string, num: number, den: number, thresholdPct: number, source: string,
): Gate {
  if (den === 0) {
    return { id, description, numerator: num, denominator: 0, coveragePct: 0, thresholdPct, verdict: 'not_evaluable', reason: 'frozen denominator is zero; the gate cannot be evaluated', denominatorSource: source };
  }
  const pct = Number(((num / den) * 100).toFixed(6));
  return { id, description, numerator: num, denominator: den, coveragePct: pct, thresholdPct, verdict: pct >= thresholdPct ? 'pass' : 'fail', reason: `${num}/${den} = ${pct}% against >=${thresholdPct}%`, denominatorSource: source };
}

/** A gate that belongs to a later stage: it is reported, never faked. */
export function downstreamGate(id: string, description: string, thresholdPct: number, reason: string): Gate {
  return {
    id, description, numerator: 0, denominator: 0, coveragePct: 0, thresholdPct,
    verdict: 'not_evaluable', reason, denominatorSource: 'not established at this stage',
    downstream: true,
  };
}

/**
 * One formal benchmark arm.
 *
 * `admissible` is decided by the SOURCE's own authoritative index name, never by
 * the caller: a price index that is merely labelled "benchmark" is inadmissible.
 */
export interface BenchmarkArmInput {
  armId: 'B0' | 'B1';
  indexCode: string;
  /** Protocol-v3 expected identity for this arm. */
  expectedIndexCode: string;
  identityMatchesProtocol: boolean;
  authoritativeNameCn: string | null;
  authoritativeNameEn: string | null;
  /** The source proved total-return (dividends reinvested) semantics. */
  admissible: boolean;
  /** Common days between the arm's own series and the formal frozen calendar. */
  commonDays: number;
  /** Formal-window trading days: the arm's own denominator. */
  calendarDays: number;
  /** Missing dates are recorded so a gap is never silently absorbed. */
  missingDates: string[];
  unavailableReason?: string;
}

/** One benchmark arm gate: its own identity set, never the stock trade-state set. */
export function buildBenchmarkArmGate(arm: BenchmarkArmInput, thresholdPct: number): Gate {
  const source = `${arm.indexCode} benchmark/date identities within the formal frozen calendar`;
  const g = buildGate(`G3-BENCHMARK-${arm.armId}`,
    `${arm.armId} formal total-return benchmark common trading days (${arm.indexCode})`,
    arm.commonDays, arm.calendarDays, thresholdPct, source);
  if (!arm.identityMatchesProtocol || arm.indexCode !== arm.expectedIndexCode) {
    return {
      ...g,
      verdict: 'fail',
      reason: `benchmark identity mismatch: ${arm.armId} published ${arm.indexCode}, protocol requires ${arm.expectedIndexCode}`,
      denominatorSource: `${source}; an identity mismatch cannot claim the protocol denominator`,
    };
  }
  if (arm.admissible) return g;
  // An inadmissible arm is a FAILURE of this stage, not a missing denominator:
  // substituting a price index would silently change what the gate measures.
  return {
    ...g,
    verdict: 'fail',
    reason: `no admissible public ${arm.indexCode} total-return source: ${arm.unavailableReason ?? `the source's authoritative name is "${arm.authoritativeNameCn ?? ''} / ${arm.authoritativeNameEn ?? ''}", which does not prove total-return semantics; BLOCK-DATA-007 stays open`}`,
    denominatorSource: `${source}; the arm is inadmissible so no denominator is claimed`,
  };
}

export interface L2GateInput {
  membershipNumerator: number; membershipDenominator: number;
  priceNumerator: number; priceDenominator: number;
  tradeStatusNumerator: number; tradeStatusDenominator: number;
  pitNumerator: number; pitDenominator: number;
  uniquenessNumerator: number; uniquenessDenominator: number;
  benchmarkArms: BenchmarkArmInput[];
  benchmarkThresholdPct: number;
}

export function buildL2Gates(i: L2GateInput): Gate[] {
  const armGates = i.benchmarkArms.map((a) => buildBenchmarkArmGate(a, i.benchmarkThresholdPct));
  const armsAllPass = armGates.length > 0 && armGates.every((g) => g.verdict === 'pass');
  // The protocol conclusion is its own row: both formal arms must hold.
  const combined: Gate = {
    id: 'G3-BENCHMARK',
    description: 'protocol conclusion over BOTH formal total-return arms',
    numerator: armGates.reduce((a, g) => a + g.numerator, 0),
    denominator: armGates.reduce((a, g) => a + g.denominator, 0),
    coveragePct: 0,
    thresholdPct: i.benchmarkThresholdPct,
    verdict: armsAllPass ? 'pass' : 'fail',
    reason: armsAllPass
      ? `both formal total-return arms hold: ${armGates.map((g) => `${g.id}=${g.verdict}`).join(', ')}`
      : `at least one formal total-return arm does not hold: ${armGates.map((g) => `${g.id}=${g.verdict}`).join(', ')}`,
    denominatorSource: 'sum of the B0/B1 benchmark/date identity sets inside the formal frozen calendar',
  };
  if (combined.denominator > 0) {
    combined.coveragePct = Number(((combined.numerator / combined.denominator) * 100).toFixed(6));
  }
  return [
    buildGate('G3-MEMBERSHIP', 'historical membership effective-interval closure over the complete formal window',
      i.membershipNumerator, i.membershipDenominator, 100, 'membership interval fact identities'),
    buildGate('G3-PRICE', 'formal-window price coverage over ACTIVE MEMBERS',
      i.priceNumerator, i.priceDenominator, 99, 'decisionPriceIdentities (active member x decisionDate, complete formal window)'),
    buildGate('G3-TRADE-STATUS', 'formal-window trade-state coverage over ACTIVE MEMBERS',
      i.tradeStatusNumerator, i.tradeStatusDenominator, 99, 'tradeStateIdentities (active member x expectedTradingDate, complete formal window)'),
    buildGate('G3-PIT', 'PIT financial and dividend core-fact coverage from the E01..E17 FieldEvaluation closed set',
      i.pitNumerator, i.pitDenominator, 95, 'corePitIdentities (= sum of per-field identity counts)'),
    ...armGates,
    combined,
    buildGate('G3-UNIQUENESS', 'accepted fact uniqueness / conflict closure',
      i.uniquenessNumerator, i.uniquenessDenominator, 100, 'accepted fact identities; duplicates and conflicts counted'),
    downstreamGate('G3-SELECTED-CANDIDATE-CORE', 'core facts of the SELECTED candidate (downstream Gate 3 stage)', 100,
      'no candidate has been selected in this data stage; the denominator is not established and must not be invented'),
    downstreamGate('G3-HOLDINGS-ACTIONS', 'corporate actions of the ACTUAL holdings (downstream Gate 3 stage)', 100,
      'no portfolio has been held in this data stage; the denominator is not established and must not be invented'),
  ];
}

// ---------------------------------------------------------------------------
// G3-R1-05 — the blocker state machine.
//
// A historical item stays in the register forever; whether it is ACTIVE decides
// the release profile. `severity=blocking` AND not closed => the profile is
// blocked and `overall` may not be pass. Downgrade is allowed only by producing
// closure evidence, never by relabelling.
// ---------------------------------------------------------------------------

export type BlockerStatus = 'closed' | 'partially_closed' | 'open' | 'conditional_downstream';

export interface BlockerInput {
  id: string;
  severity: 'blocking' | 'advisory';
  status: BlockerStatus;
  scope: string;
  closureEvidence: string;
}

export interface BlockerState {
  totalHistoricalItems: number;
  activeBlockingCount: number;
  advisoryOpenCount: number;
  conditionalDownstreamCount: number;
  releaseProfileMustBe: 'blocked' | 'free';
  items: BlockerInput[];
}

/**
 * Evidence used to derive the eight historical data-blocker states.
 *
 * This function is shared by the producer and the independent verifier.  A
 * sub-90% field is not silently called complete: when the frozen aggregate
 * Gate-3 requirement is nevertheless satisfied, the gap remains explicitly
 * `conditional_downstream` for the later 100%-coverage selected-candidate or
 * actual-holdings gate.
 */
export interface L2BlockerEvidence {
  priceCoveragePct: number;
  pitGatePass: boolean;
  uniquenessGatePass: boolean;
  e04Exact: boolean;
  e08CoveragePct: number;
  e10Exact: boolean;
  e13CoveragePct: number;
  cashflowMissingPartitions: number;
  corporateActionInvalidPartitions: number;
  benchmarkArmsAdmissible: boolean;
  adjustmentReconciliationComplete: boolean;
  adjustmentReconciliationPerformed: boolean;
}

export function deriveL2BlockerStatuses(evidence: L2BlockerEvidence): Record<string, BlockerStatus> {
  return {
    'BLOCK-DATA-001': evidence.priceCoveragePct >= 99 ? 'closed' : 'open',
    'BLOCK-DATA-002': evidence.adjustmentReconciliationComplete
      ? 'closed'
      : evidence.adjustmentReconciliationPerformed && evidence.pitGatePass ? 'conditional_downstream' : 'open',
    'BLOCK-DATA-003': evidence.e08CoveragePct >= 90
      ? 'closed'
      : evidence.pitGatePass ? 'conditional_downstream' : 'open',
    'BLOCK-DATA-004': evidence.e04Exact ? 'closed' : 'open',
    'BLOCK-DATA-005': evidence.e13CoveragePct >= 90 && evidence.cashflowMissingPartitions === 0 ? 'closed' : 'open',
    'BLOCK-DATA-006': evidence.corporateActionInvalidPartitions === 0
      ? 'closed'
      : evidence.pitGatePass && evidence.uniquenessGatePass ? 'conditional_downstream' : 'open',
    'BLOCK-DATA-007': evidence.benchmarkArmsAdmissible ? 'closed' : 'open',
    'BLOCK-DATA-008': evidence.e10Exact
      ? 'closed'
      : evidence.pitGatePass ? 'conditional_downstream' : 'partially_closed',
  };
}

export function isActive(item: BlockerInput): boolean {
  // `conditional_downstream` is a real fail-closed condition, but its
  // denominator does not exist until selection/holding. It is retained in the
  // register without inventing an unpublished Gate-3 requirement.
  return item.status !== 'closed' && item.status !== 'conditional_downstream';
}

export function summarizeBlockers(items: BlockerInput[]): BlockerState {
  const active = items.filter((i) => i.severity === 'blocking' && isActive(i));
  return {
    totalHistoricalItems: items.length,
    activeBlockingCount: active.length,
    advisoryOpenCount: items.filter((i) => i.severity === 'advisory' && isActive(i)).length,
    conditionalDownstreamCount: items.filter((i) => i.status === 'conditional_downstream').length,
    // A conditional downstream item does NOT block this data stage, but a real
    // open blocking item does.
    releaseProfileMustBe: active.length > 0 ? 'blocked' : 'free',
    items,
  };
}
