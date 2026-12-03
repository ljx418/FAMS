/**
 * ELG-PHASE41 — the pipeline of the date-rule historical adapter.
 *
 * The pipeline is:
 *
 *   admitted dataset -> the dynamic industry chain -> the observability -> the ARC-1 signal
 *   and target -> the PER-SESSION date rules -> the model-version runner -> the independent
 *   replay.
 *
 * The R1 corrections that this module carries:
 *
 *   - HA01/HA02/HA03: the facts enter only through the admitted dataset. The trusted
 *     binding, the exposure level, the physical shards, the independent parent set and the
 *     per-axis admission are all enforced BEFORE the producer runs.
 *   - HA05: the industry chain uses the T-1 members, the T-1 published classification and
 *     the exact exchange/code/episode identity.
 *   - HA07: the date rules are resolved PER SESSION and PER SECURITY. A rule that is not
 *     effective at a session refuses the boundary; there is no default of SSE/MAIN and no
 *     default of 100 shares.
 *   - HA09: the economic trajectory starts at the explicit empty-cash decision boundary.
 *     The warm-up sessions are signal-only and never produce a NAV, and the target after
 *     the decision session is FROZEN, so the absence of a new decision is never turned into
 *     a liquidation.
 */

import {
  E3CompanyActionFact,
  E3Fixture,
  E3Session,
  E3SessionFact,
  E3SymbolFact,
} from '../shared-v3/types.js';
import { e3CanonicalDigest } from '../shared-v3/canonical.js';
import {
  ELG_PHASE41_DEPTH_PROFILE_ID,
  ELG_PHASE41_DURATION_POLICY_ID,
  ELG_PHASE41_INITIAL_CASH_FEN,
  ELG_PHASE41_MODE_SYNTHETIC,
} from './constants.js';
import {
  Phase41Board,
  Phase41DateRule,
  Phase41Exchange,
  resolvePhase41DateRule,
} from './date-rules.js';
import { derivePhase41ParentSet } from './parent-set.js';
import { buildPhase41GroupChain } from './group-series.js';
import {
  classifyPhase41Observability,
  buildPhase41Arc1Snapshot,
  computePhase41SignalAndTarget,
  Phase41SymbolSeries,
} from './signal.js';
import { phase41EarliestRequiredInput } from './dag.js';
import { phase41RunFixture, Phase41RunResult } from './producer/runner.js';
import {
  Phase41FactBundle,
  Phase41PublishedArm,
  Phase41VerificationResult,
  verifyPhase41Arm,
} from './verifier/verify.js';
import {
  Phase41AdmittedFact,
  Phase41Dataset,
  assertPhase41AdmittedDataset,
} from './dataset.js';

/** The refusal of the adapter pipeline. */
export class Phase41AdapterError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_ADAPTER_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41AdapterError';
  }
}

/** The outcome of one arm of the pipeline. */
export interface Phase41ArmOutcome {
  readonly armId: string;
  readonly cellId: string;
  readonly costSliceId: string;
  readonly published: Phase41PublishedArm;
  /** the sealed E3 fixture the producer consumed */
  readonly fixture: E3Fixture;
  readonly run: Phase41RunResult;
  readonly verification: Phase41VerificationResult;
}

/** The outcome of the whole pipeline. */
export interface Phase41PipelineOutcome {
  readonly mode: string;
  readonly modelId: string;
  readonly sessionCount: number;
  readonly decisionIndex: number;
  readonly earliestRequiredInputSession: string;
  readonly canonicalFactIdentity: string;
  readonly admittedFactCount: number;
  readonly observableSymbols: readonly string[];
  readonly arms: readonly Phase41ArmOutcome[];
  /** the number of times the REAL economic engine ran; it is zero because the real path is refused */
  readonly realEngineInvocationCount: 0;
  /** the number of REAL economic rows the pipeline produced; it is zero */
  readonly realEconomicRows: 0;
}

/** The cost slice in basis points. */
export function costBpsOf(costSliceId: string): number {
  if (costSliceId === '5bp') return 5;
  if (costSliceId === '20bp') return 20;
  if (costSliceId === '50bp') return 50;
  throw new Phase41AdapterError('cost_slice', `the cost slice ${costSliceId} is unknown`);
}

/**
 * The ATR of the previous session, in the QFQ price scale.
 *
 * The producer computes its OWN ATR: the verifier implements its own and the two never
 * share the function. The true range of a session is the maximum of the intraday range and
 * the two gaps to the previous close; the ATR of 20 sessions is their arithmetic mean, so
 * it needs the close of the session before its window.
 */
export function phase41ProducerAtr20(input: {
  readonly high: readonly (number | null)[];
  readonly low: readonly (number | null)[];
  readonly close: readonly (number | null)[];
  readonly index: number;
  readonly period?: number;
}): number | null {
  const period = input.period ?? 20;
  const trueRanges: number[] = [];
  for (let index = input.index - period + 1; index <= input.index; index += 1) {
    const high = input.high[index] ?? null;
    const low = input.low[index] ?? null;
    const previousClose = input.close[index - 1] ?? null;
    if (high === null || low === null || previousClose === null) return null;
    if (!Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(previousClose)) {
      return null;
    }
    const intraday = high - low;
    const gapUp = Math.abs(high - previousClose);
    const gapDown = Math.abs(low - previousClose);
    trueRanges.push(Math.max(intraday, gapUp, gapDown));
  }
  if (trueRanges.length !== period) return null;
  let sum = 0;
  for (const value of trueRanges) sum += value;
  return sum / period;
}

/** The rule maps of every session of the economic boundary. */
export type Phase41SessionRules = ReadonlyMap<string, ReadonlyMap<string, Phase41DateRule>>;

/**
 * Resolve the date rule of every member of every session of the economic boundary.
 *
 * The resolution is PER SESSION: a rule that is not effective at a session refuses the
 * whole boundary. There is no default of SSE/MAIN and no default of a lot size.
 */
export function resolvePhase41SessionRules(
  dataset: Phase41Dataset,
  sessions: readonly string[],
): Phase41SessionRules {
  const result = new Map<string, ReadonlyMap<string, Phase41DateRule>>();
  for (const session of sessions) {
    const facts = dataset.factsBySession.get(session) ?? [];
    const rules = new Map<string, Phase41DateRule>();
    for (const fact of facts) {
      const exchange = fact.exchange === 'SZSE' ? 'SZSE' : fact.exchange === 'SSE' ? 'SSE' : null;
      if (exchange === null) {
        throw new Phase41AdapterError(
          'RULE_EXCHANGE_UNKNOWN',
          `the member ${fact.memberKey} carries the unknown exchange ${fact.exchange}`,
        );
      }
      const board =
        fact.board === 'MAIN' || fact.board === 'STAR' || fact.board === 'CHINEXT'
          ? (fact.board as Phase41Board)
          : null;
      if (board === null) {
        throw new Phase41AdapterError(
          'RULE_BOARD_UNKNOWN',
          `the member ${fact.memberKey} carries the unknown board ${fact.board}`,
        );
      }
      const resolution = resolvePhase41DateRule(dataset.rules, {
        exchange: exchange as Phase41Exchange,
        board,
        sessionDate: session,
      });
      if (!resolution.ok) {
        throw new Phase41AdapterError(
          'RULE_NOT_EFFECTIVE',
          `the member ${fact.memberKey} has no effective date rule at ${session}: ${resolution.detail}`,
        );
      }
      rules.set(fact.memberKey, resolution.rule);
    }
    result.set(session, rules);
  }
  return result;
}

/**
 * Run one arm of the pipeline.
 *
 * The function derives the group chain, the observable set, the ARC-1 signal and target,
 * the E3 sessions, runs the forked producer and verifies the result independently.
 */
export function runPhase41Arm(
  dataset: Phase41Dataset,
  armId: string,
  costSliceId: string,
): Phase41ArmOutcome {
  assertPhase41AdmittedDataset(dataset);
  const sessions = dataset.manifest.calendar.sessions;
  const decisionIndex = sessions.indexOf(dataset.manifest.calendar.decisionDate);
  if (decisionIndex < 0) {
    throw new Phase41AdapterError('decision_session', 'the decision date is not a session');
  }
  const cellId = `${armId}|${costSliceId}|${dataset.manifest.calendar.decisionDate}`;

  // ---- the parent set from the INDEPENDENT registry ------------------------------------
  const parentSet = derivePhase41ParentSet(dataset.episodes, sessions);
  if (parentSet.undecidableEpisodes.length > 0) {
    throw new Phase41AdapterError(
      'PARENT_SET_UNDECIDABLE',
      `the episodes ${parentSet.undecidableEpisodes.slice(0, 8).join(',')} carry an unknown listing interval`,
    );
  }

  // ---- the fact views, keyed by the exact member identity ---------------------------------
  const groupIdBySession = new Map<string, Map<string, string | null>>();
  const closeBySession = new Map<string, Map<string, number | null>>();
  const volumeBySession = new Map<string, Map<string, number | null>>();
  const seriesBySymbol = new Map<string, Phase41SymbolSeries>();
  const sessionIndexByDate = new Map<string, number>();
  sessions.forEach((session, index) => sessionIndexByDate.set(session, index));
  const qfqByMember = new Map<string, (number | null)[]>();
  const rawByMember = new Map<string, (number | null)[]>();
  const volumeByMember = new Map<string, (number | null)[]>();
  const highByMember = new Map<string, (number | null)[]>();
  const lowByMember = new Map<string, (number | null)[]>();
  for (const member of new Set([...parentSet.bySession.values()].flatMap((list) => [...list]))) {
    qfqByMember.set(member, new Array<number | null>(sessions.length).fill(null));
    rawByMember.set(member, new Array<number | null>(sessions.length).fill(null));
    volumeByMember.set(member, new Array<number | null>(sessions.length).fill(null));
    highByMember.set(member, new Array<number | null>(sessions.length).fill(null));
    lowByMember.set(member, new Array<number | null>(sessions.length).fill(null));
  }
  for (const [session, facts] of dataset.factsBySession) {
    const index = sessionIndexByDate.get(session) as number;
    const assignments = new Map<string, string | null>();
    const closes = new Map<string, number | null>();
    const volumes = new Map<string, number | null>();
    for (const fact of facts) {
      assignments.set(fact.memberKey, fact.groupId);
      closes.set(fact.memberKey, fact.qfqCloseFen);
      volumes.set(fact.memberKey, fact.volume);
      (qfqByMember.get(fact.memberKey) as (number | null)[])[index] = fact.qfqCloseFen;
      (rawByMember.get(fact.memberKey) as (number | null)[])[index] = fact.rawCloseFen;
      (volumeByMember.get(fact.memberKey) as (number | null)[])[index] = fact.volume;
      (highByMember.get(fact.memberKey) as (number | null)[])[index] = fact.rawHighFen;
      (lowByMember.get(fact.memberKey) as (number | null)[])[index] = fact.rawLowFen;
    }
    groupIdBySession.set(session, assignments);
    closeBySession.set(session, closes);
    volumeBySession.set(session, volumes);
  }
  for (const member of qfqByMember.keys()) {
    seriesBySymbol.set(member, {
      qfqClose: qfqByMember.get(member) as (number | null)[],
      rawClose: rawByMember.get(member) as (number | null)[],
      volume: volumeByMember.get(member) as (number | null)[],
      atr20: new Array<number | null>((qfqByMember.get(member) as (number | null)[]).length).fill(null),
    });
  }
  const listingEffectiveBySymbol = new Map<string, string>();
  for (const episode of dataset.episodes) {
    listingEffectiveBySymbol.set(
      `${episode.exchange}|${episode.code}|${episode.episodeId}`,
      episode.listingEffectiveDate,
    );
  }

  // ---- the dynamic industry chain ----------------------------------------------------------
  const groupChain = buildPhase41GroupChain({
    sessions,
    parentMembersBySession: parentSet.bySession,
    groupIdBySession,
    closeBySession,
    listingEffectiveBySymbol,
  });
  if (groupChain.blocked.length > 0) {
    const first = groupChain.blocked[0]!;
    throw new Phase41AdapterError(
      'GROUP_CHAIN_BLOCKED',
      `the group ${first.groupId} at ${first.sessionDate} is blocked: ${first.detail}`,
    );
  }

  // ---- the observability ---------------------------------------------------------------------
  const decisionMembers = parentSet.bySession.get(dataset.manifest.calendar.decisionDate) ?? [];
  const observability = classifyPhase41Observability({
    sessions,
    decisionIndex,
    parentMembers: decisionMembers,
    seriesBySymbol,
    listingEffectiveBySymbol,
    sessionIndexByDate,
  });
  if (observability.blocked.length > 0) {
    const first = observability.blocked[0]!;
    throw new Phase41AdapterError(
      'OBSERVABILITY_BLOCKED',
      `the member ${first.symbol} has an incomplete signal window: ${first.detail}`,
    );
  }

  // ---- the ARC-1 signal and target ------------------------------------------------------------
  const effectiveGroups =
    groupIdBySession.get(dataset.manifest.calendar.decisionDate) ?? new Map<string, string | null>();
  const groupOf = new Map<string, string>();
  for (const member of decisionMembers) {
    const groupId = effectiveGroups.get(member) ?? null;
    if (groupId !== null) groupOf.set(member, groupId);
  }
  const groupIds = [...new Set([...groupOf.values()])].sort();
  const groupSeries = new Map<string, (number | null)[]>();
  const groupMembers = new Map<string, string[]>();
  for (const groupId of groupIds) {
    const chain = groupChain.seriesByGroup.get(groupId);
    groupSeries.set(groupId, chain === undefined ? [] : [...chain.values]);
    groupMembers.set(
      groupId,
      [...groupOf.entries()].filter(([, value]) => value === groupId).map(([key]) => key).sort(),
    );
  }
  const snapshot = buildPhase41Arc1Snapshot({
    sessions,
    decisionIndex,
    benchmarkClose: dataset.p0Close,
    observableSymbols: observability.observableSymbols,
    seriesBySymbol,
    groupOf,
    groupIds,
    groupSeries,
    groupMembers,
  });
  const signalOutcome = computePhase41SignalAndTarget({
    armId,
    snapshot,
    decisionIndex,
    equity: ELG_PHASE41_INITIAL_CASH_FEN,
  });

  // ---- the PER-SESSION date rules -------------------------------------------------------------
  const economicSessions = sessions.slice(decisionIndex);
  const sessionRules = resolvePhase41SessionRules(dataset, economicSessions);

  // ---- the E3 sessions ------------------------------------------------------------------------
  const fixture = buildPhase41Fixture({
    dataset,
    armId,
    cellId,
    costSliceId,
    decisionIndex,
    selectedSymbols: signalOutcome.selectedSymbols,
    symbolWeights: signalOutcome.symbolWeights,
    regime: signalOutcome.signal.regime,
    breadth20Ppm: Math.round(signalOutcome.signal.breadth20 * 1_000_000),
    breadth60Ppm: Math.round(signalOutcome.signal.breadth60 * 1_000_000),
  });

  // ---- the producer and the independent verifier -------------------------------------------------
  const run = phase41RunFixture(fixture, sessionRules);
  const facts: Phase41FactBundle = {
    sessions,
    decisionIndex,
    parentMembersBySession: parentSet.bySession,
    groupIdBySession,
    qfqCloseBySession: closeBySession,
    volumeBySession,
    listingEffectiveBySymbol,
    rulesBySymbol: sessionRules.get(dataset.manifest.calendar.decisionDate) ?? new Map(),
    benchmarkClose: dataset.p0Close,
  };
  const published: Phase41PublishedArm = {
    armId,
    cellId,
    groupSeries: groupIds.flatMap((groupId) => {
      const chain = groupChain.seriesByGroup.get(groupId);
      if (chain === undefined) return [];
      return chain.sessions.map((point) => ({
        groupId,
        sessionDate: point.sessionDate,
        participants: point.participants,
        value: point.value,
      }));
    }),
    technicalRows: signalOutcome.signal.stockRanks.map((row) => ({
      symbol: row.symbol,
      ma20: row.ma20,
      ma60: row.ma60,
      r20: row.r20,
      r60: row.r60,
      r120: row.r120,
      volumeRatio: row.volumeRatio,
      volatility: row.volatility,
      baseScore: row.baseScore,
      eligible: row.eligible,
    })),
    symbolWeights: signalOutcome.symbolWeights,
    selectedSymbols: signalOutcome.selectedSymbols,
    regime: signalOutcome.signal.regime,
    breadth20Ppm: Math.round(signalOutcome.signal.breadth20 * 1_000_000),
    breadth60Ppm: Math.round(signalOutcome.signal.breadth60 * 1_000_000),
    observableSymbols: observability.observableSymbols,
  };
  const verification = verifyPhase41Arm({
    armId,
    cellId,
    facts,
    fixture,
    published,
    events: run.journal.events,
    finalState: run.finalState,
    costBps: costBpsOf(costSliceId),
    sessionRules,
    dataset,
  });
  return { armId, cellId, costSliceId, published, fixture, run, verification };
}

/** The E3 fixture of one arm. */
function buildPhase41Fixture(input: {
  readonly dataset: Phase41Dataset;
  readonly armId: string;
  readonly cellId: string;
  readonly costSliceId: string;
  readonly decisionIndex: number;
  readonly selectedSymbols: readonly string[];
  readonly symbolWeights: readonly { readonly symbol: string; readonly weightPpm: number }[];
  readonly regime: string;
  readonly breadth20Ppm: number;
  readonly breadth60Ppm: number;
}): E3Fixture {
  const { dataset } = input;
  const sessions = dataset.manifest.calendar.sessions;
  const economicSessions = sessions.slice(input.decisionIndex);
  const e3Sessions: E3Session[] = economicSessions.map((sessionDate, offset) => {
    // The E3 kernel indexes the sessions by their position in the RUN. The run starts at the
    // explicit decision boundary, so the warm-up sessions are signal-only and never enter
    // the economic trajectory.
    const index = offset;
    const rows = dataset.factsBySession.get(sessionDate) ?? [];
    // HA09: the target is FROZEN after the decision session. The absence of a new decision
    // is never turned into a liquidation.
    const sessionFact: E3SessionFact = {
      factId: `fact|${input.cellId}|session|${index}`,
      factSha256: e3CanonicalDigest({
        cellId: input.cellId,
        sessionIndex: index,
        sessionDate,
        regime: input.regime,
      }),
      sessionIndex: index,
      sessionDate,
      sessionCloseAt: `${sessionDate}T07:00:00Z`,
      isCanonicalSession: true,
      regime: input.regime,
      breadth20Ppm: input.breadth20Ppm,
      breadth60Ppm: input.breadth60Ppm,
      selectedSymbols: [...input.selectedSymbols],
      symbolWeights: input.symbolWeights.map((weight) => ({
        symbol: weight.symbol,
        weightPpm: weight.weightPpm,
      })),
    };
    const symbolFacts: E3SymbolFact[] = rows.map((fact) => {
      const series = seriesOfMember(dataset, sessions, fact.memberKey);
      const atr20 = phase41ProducerAtr20({
        high: series.high,
        low: series.low,
        close: series.close,
        index: input.decisionIndex + offset,
      });
      return {
        factId: `fact|${input.cellId}|${fact.memberKey}|${sessionDate}`,
        factSha256: e3CanonicalDigest({
          cellId: input.cellId,
          sourceFact: fact,
        }),
        symbol: fact.memberKey,
        observedAt: fact.availableAt as string,
        effectiveAt: fact.availableAt as string,
        isSt: fact.isSt,
        isSuspended: fact.isSuspended,
        grade: fact.quality as 'A' | 'B',
        // Legacy E3 does not consume this schema field. Preserve its accepted
        // neutral value; this is not a new trend/rebuy qualification signal.
        trendValid: true,
        rawOpenFen: fact.rawOpenFen,
        rawHighFen: fact.rawHighFen,
        rawLowFen: fact.rawLowFen,
        rawCloseFen: fact.rawCloseFen,
        rawVolume: fact.volume,
        rawProvenanceId: fact.sourceRefs.join('|'),
        qfqOpenFen: fact.qfqOpenFen,
        qfqHighFen: fact.qfqHighFen,
        qfqLowFen: fact.qfqLowFen,
        qfqCloseFen: fact.qfqCloseFen,
        qfqAtr20Fen: (() => {
          if (atr20 === null || !Number.isFinite(atr20)) throw new Phase41AdapterError('ATR_INPUT_MISSING', fact.memberKey);
          return Math.round(atr20);
        })(),
        qfqProvenanceId: fact.sourceRefs.join('|'),
        upperLimitFen: fact.upperLimitFen,
        lowerLimitFen: fact.lowerLimitFen,
        maxFillQty: fact.volume,
      };
    });
    const companyActionFacts: E3CompanyActionFact[] = (dataset.actions as E3CompanyActionFact[]).filter(
      (action) => action.exDate === sessionDate
        && Date.parse(action.announcedAt) <= Date.parse(`${sessionDate}T07:00:00Z`),
    );
    return {
      sessionIndex: index,
      sessionDate,
      sessionCloseAt: `${sessionDate}T07:00:00Z`,
      isCanonicalSession: true,
      sessionFact,
      symbolFacts,
      companyActionFacts,
      expectedVectorId: e3CanonicalDigest({ cellId: input.cellId, sessionDate }),
    };
  });
  return {
    schemaVersion: 'fams.elg-e3.fixture.v1',
    fixtureId: `phase41|${input.cellId}`,
    sourceFixturePath: `synthetic|${input.cellId}`,
    sourceFixtureSha256: e3CanonicalDigest({ cellId: input.cellId, manifest: dataset.manifest.shards }),
    armId: input.armId,
    cellId: input.cellId,
    costSliceId: input.costSliceId,
    depthProfileId: ELG_PHASE41_DEPTH_PROFILE_ID,
    durationPolicyId: ELG_PHASE41_DURATION_POLICY_ID,
    initialization: {
      initialCashFen: ELG_PHASE41_INITIAL_CASH_FEN,
      orders: [],
      reservations: [],
      attemptResolutions: [],
      fills: [],
      lots: [],
      chains: [],
      receivables: [],
      liabilities: [],
      appliedActions: [],
      positionPolicies: [],
      riskStates: [],
    },
    sessions: e3Sessions,
  };
}

/** The high, low and close series of one member. */
const indexedMemberSeries = new WeakMap<Phase41Dataset, Map<string, { high: (number | null)[]; low: (number | null)[]; close: (number | null)[] }>>();
function seriesOfMember(dataset: Phase41Dataset, sessions: readonly string[], member: string): {
  high: readonly (number | null)[]; low: readonly (number | null)[]; close: readonly (number | null)[];
} {
  let index = indexedMemberSeries.get(dataset);
  if (!index) {
    index = new Map();
    const dates = new Map(sessions.map((date, offset) => [date, offset]));
    for (const [date, facts] of dataset.factsBySession) {
      const offset = dates.get(date);
      if (offset === undefined) throw new Phase41AdapterError('SERIES_DATE_UNKNOWN', date);
      for (const fact of facts) {
        let values = index.get(fact.memberKey);
        if (!values) {
          values = { high: new Array(sessions.length).fill(null), low: new Array(sessions.length).fill(null), close: new Array(sessions.length).fill(null) };
          index.set(fact.memberKey, values);
        }
        values.high[offset] = fact.qfqHighFen;
        values.low[offset] = fact.qfqLowFen;
        values.close[offset] = fact.qfqCloseFen;
      }
    }
    indexedMemberSeries.set(dataset, index);
  }
  const result = index.get(member);
  if (!result) throw new Phase41AdapterError('SERIES_MEMBER_UNKNOWN', member);
  return result;
}

/**
 * Run the whole pipeline over the frozen arms.
 */
export function runPhase41Pipeline(
  dataset: Phase41Dataset,
  arms: readonly { readonly armId: string; readonly costSliceId: string }[],
): Phase41PipelineOutcome {
  assertPhase41AdmittedDataset(dataset);
  const sessions = dataset.manifest.calendar.sessions;
  const decisionIndex = sessions.indexOf(dataset.manifest.calendar.decisionDate);
  const endpoints = phase41EarliestRequiredInput(sessions, decisionIndex);
  if (!endpoints.ok) {
    throw new Phase41AdapterError('FORMULA_WINDOW_SHORT', endpoints.detail);
  }
  const armOutcomes = arms.map((arm) => runPhase41Arm(dataset, arm.armId, arm.costSliceId));
  return {
    mode: ELG_PHASE41_MODE_SYNTHETIC,
    modelId: dataset.manifest.modelId,
    sessionCount: sessions.length,
    decisionIndex,
    earliestRequiredInputSession: endpoints.earliestSession,
    canonicalFactIdentity: dataset.canonicalFactIdentity,
    admittedFactCount: dataset.admittedFactCount,
    observableSymbols: armOutcomes[0]?.published.observableSymbols ?? [],
    arms: armOutcomes,
    realEngineInvocationCount: 0,
    realEconomicRows: 0,
  };
}

/** The admitted fact of one member and session, for the acceptance matrix. */
export function phase41AdmittedFactOf(
  dataset: Phase41Dataset,
  sessionDate: string,
  memberKey: string,
): Phase41AdmittedFact | undefined {
  return (dataset.factsBySession.get(sessionDate) ?? []).find(
    (fact) => fact.memberKey === memberKey,
  );
}
