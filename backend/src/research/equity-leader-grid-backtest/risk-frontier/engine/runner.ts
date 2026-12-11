/**
 * ELG-E1 — the fixture runner and the root artifact builder.
 *
 * The runner executes one fixture bundle session by session and produces the immutable
 * root artifact of contract §9.3.
 *
 * The artifact carries exactly:
 *
 *   schemaVersion, strategyId, stageId, fixtureId, fixtureSha256, engineSourceTreeSha256,
 *   engineContractSha256, permissions, limitations, counts, events, finalState, metrics,
 *   episodes, survival, pareto, verification
 *
 * Every field is closed and every nullable field is explicit. The canonical array orders
 * are the ones of contract §9.3.
 */

import {
  canonicalDigest,
  compareAttempts,
  compareChains,
  compareEvents,
  compareFills,
  compareLots,
  compareNumbers,
  compareReceivables,
  compareReservations,
  compareStrings,
  deterministicId,
} from './canonical.js';
import { ElgE1FixtureValidation, validateFixtureBundle } from './fixtures.js';
import {
  ElgE1Episode,
  ElgE1Metrics,
  ElgE1ParetoRow,
  ElgE1SurvivalInput,
  computeMetrics,
  extractEpisodes,
  kaplanMeier,
  paretoFrontier,
  recoveredOnlyEcdf,
  survivalInputsOf,
} from './metrics.js';
import { initialEngineState, reduceSession } from './reducer.js';
import {
  ELG_E1_PERMISSIONS,
  ELG_E1_SCHEMA_VERSION,
  ELG_E1_STAGE_ID,
  ELG_E1_STRATEGY_ID,
  ElgE1EngineState,
  ElgE1EpisodeEvent,
  ElgE1FixtureBundle,
} from './types.js';

/** The result of running one bundle. */
export interface ElgE1RunResult {
  readonly bundle: ElgE1FixtureBundle;
  readonly validation: ElgE1FixtureValidation;
  readonly finalState: ElgE1EngineState;
  readonly navSeries: number[];
  readonly metrics: ElgE1Metrics;
  readonly episodes: ElgE1Episode[];
  readonly survival: ElgE1SurvivalInput[];
  readonly pareto: ElgE1ParetoRow[];
  readonly cellEvidenceStatus: 'COMPLETE' | 'BLOCKED_REQUIRED_FACT';
}

/** Run one fixture bundle. */
export function runBundle(bundle: ElgE1FixtureBundle): ElgE1RunResult {
  const validation = validateFixtureBundle(bundle);
  let state = initialEngineState(bundle);
  const navSeries: number[] = [];
  for (let index = 0; index < bundle.sessions.length; index += 1) {
    state = reduceSession(state, bundle, index, validation);
    navSeries.push(state.account.navFen);
  }
  const episodes = extractEpisodes(navSeries);
  let sequence = state.sequence;
  const episodeEvents: ElgE1EpisodeEvent[] = episodes.map((episode) => {
    const evidenceEndIndex = episode.recoverySessionIndex ?? bundle.sessions.length - 1;
    const eventSessionIndex = bundle.sessions.length - 1;
    const session = bundle.sessions[eventSessionIndex]!;
    const sourceFactIds = [
      ...new Set(
        state.events
          .filter(
            (event) =>
              event.kind === 'NAV' &&
              event.sessionIndex >= episode.peakSessionIndex &&
              event.sessionIndex <= evidenceEndIndex,
          )
          .flatMap((event) => event.sourceFactIds),
      ),
    ].sort();
    sequence += 1;
    return {
      schemaVersion: ELG_E1_SCHEMA_VERSION,
      strategyId: ELG_E1_STRATEGY_ID,
      stageId: ELG_E1_STAGE_ID,
      fixtureId: bundle.fixtureId,
      armId: bundle.armId,
      cellId: bundle.cellId,
      eventId: deterministicId(['event', bundle.fixtureId, bundle.cellId, 'episode', episode.episodeId]),
      sessionIndex: eventSessionIndex,
      sessionDate: session.sessionDate,
      sequence,
      kind: 'EPISODE',
      sourceFactIds,
      episodeId: episode.episodeId,
      peakSessionIndex: episode.peakSessionIndex,
      troughSessionIndex: episode.troughSessionIndex,
      recoverySessionIndex: episode.recoverySessionIndex,
      peakValue: episode.peakValue,
      troughValue: episode.troughValue,
      recoveryValue: episode.recoveryValue,
      canonicalSessions: episode.canonicalSessions,
      censored: episode.censored,
    };
  });
  if (episodeEvents.length > 0) {
    state = {
      ...state,
      events: [...state.events, ...episodeEvents],
      sequence,
    };
  }
  const survival = survivalInputsOf(episodes);
  const pareto = paretoFrontier([
    {
      cellId: bundle.cellId,
      annualizedReturn: computeMetrics(navSeries).annualizedReturn,
      maxDrawdown: computeMetrics(navSeries).maxDrawdown,
      maxUnderwaterSessions: computeMetrics(navSeries).maxUnderwaterSessions,
      status: state.blockedFactCount > 0 ? 'BLOCKED_REQUIRED_FACT' : 'COMPLETE',
    },
  ]);
  return {
    bundle,
    validation,
    finalState: state,
    navSeries,
    metrics: computeMetrics(navSeries),
    episodes,
    survival,
    pareto,
    cellEvidenceStatus: state.blockedFactCount > 0 ? 'BLOCKED_REQUIRED_FACT' : 'COMPLETE',
  };
}

/** The counts of one run. */
export interface ElgE1Counts {
  readonly sessions: number;
  readonly canonicalSessions: number;
  readonly events: number;
  readonly attempts: number;
  readonly orders: number;
  readonly fills: number;
  readonly partialFills: number;
  readonly cancels: number;
  readonly expiries: number;
  readonly blockedAttempts: number;
  readonly reservations: number;
  readonly companyActions: number;
  readonly navRecords: number;
  readonly episodes: number;
  readonly lots: number;
  readonly chains: number;
}

/** The counts of one run. */
export function countsOf(result: ElgE1RunResult): ElgE1Counts {
  const state = result.finalState;
  return {
    sessions: result.bundle.sessions.length,
    canonicalSessions: result.bundle.sessions.filter((session) => session.isCanonicalSession).length,
    events: state.events.length,
    attempts: state.account.attempts.length,
    orders: state.account.orders.length,
    fills: state.account.fills.length,
    partialFills: state.account.attempts.filter((attempt) => attempt.outcome === 'PARTIAL').length,
    cancels: state.account.orders.filter((order) => order.state === 'CANCELLED').length,
    expiries: state.account.orders.filter((order) => order.state === 'EXPIRED').length,
    blockedAttempts: state.account.attempts.filter((attempt) => attempt.outcome === 'BLOCKED').length,
    reservations: state.account.reservations.length,
    companyActions: state.account.appliedActionIds.length,
    navRecords: state.events.filter((event) => event.kind === 'NAV').length,
    episodes: result.episodes.length,
    lots: state.account.lots.length,
    chains: state.account.chains.length,
  };
}

/** The immutable state snapshot of the artifact. */
export interface ElgE1StateSnapshot {
  readonly lots: readonly unknown[];
  readonly reservations: readonly unknown[];
  readonly orders: readonly unknown[];
  readonly chains: readonly unknown[];
  readonly receivables: readonly unknown[];
  readonly actionIds: readonly string[];
  readonly nav: number;
}

/**
 * The state snapshot of a run, in the canonical order.
 *
 * R1 (review 41 F6): the snapshot carries EXACTLY the arrays of contract §9.3 and EXACTLY
 * the fields of contract §9.3. The internal engine fields that the contract does not
 * publish (the signal cost and the realized P&L of a lot, the internal chain lineage) are
 * NOT published: they are recomputed independently by the verifier.
 */
export function stateSnapshotOf(result: ElgE1RunResult): ElgE1StateSnapshot {
  const account = result.finalState.account;
  return {
    lots: [...account.lots]
      .sort(compareLots)
      .map((lot) => ({
        lotId: lot.lotId,
        symbol: lot.symbol,
        sleeve: lot.sleeve,
        chainId: lot.chainId,
        qty: lot.qty,
        settledQty: lot.settledQty,
        acquiredSessionIndex: lot.acquiredSessionIndex,
        settlesAtSessionIndex: lot.settlesAtSessionIndex,
        rawCostBasisFen: lot.rawCostBasisFen,
        allocatedBuyCostFen: lot.allocatedBuyCostFen,
      })),
    reservations: [...account.reservations].sort(compareReservations),
    orders: [...account.orders].sort((left, right) => compareStrings(left.orderId, right.orderId)),
    chains: [...account.chains]
      .sort(compareChains)
      .map((chain) => ({
        chainId: chain.chainId,
        symbol: chain.symbol,
        gridLevel: chain.gridLevel,
        generation: chain.generation,
        state: chain.state,
        parentOrderId: chain.parentOrderId,
        childOrderId: chain.childOrderId,
        rebuyOrderId: chain.rebuyOrderId,
        boundLotIds: [...chain.boundLotIds],
        anchorRawFen: chain.anchorRawFen,
        realizedPnlFen: chain.realizedPnlFen,
      })),
    receivables: [...account.receivables].sort(compareReceivables),
    actionIds: [...account.appliedActionIds].sort(compareStrings),
    nav: account.navFen,
  };
}

/** The root artifact of one run. */
export interface ElgE1Artifact {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly stageId: string;
  readonly fixtureId: string;
  readonly fixtureSha256: string;
  readonly engineSourceTreeSha256: string;
  readonly engineContractSha256: string;
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly limitations: readonly string[];
  readonly counts: ElgE1Counts;
  readonly events: readonly unknown[];
  readonly finalState: ElgE1StateSnapshot;
  readonly metrics: ElgE1Metrics;
  readonly episodes: readonly ElgE1Episode[];
  readonly survival: {
    readonly inputs: readonly ElgE1SurvivalInput[];
    readonly kaplanMeier: ReturnType<typeof kaplanMeier>;
    readonly recoveredOnlyEcdf: ReturnType<typeof recoveredOnlyEcdf>;
  };
  readonly pareto: readonly ElgE1ParetoRow[];
  readonly verification: Record<string, unknown>;
}

/** The limitations that every E1 artifact carries. */
export const ELG_E1_LIMITATIONS = Object.freeze([
  'the outputs of this artifact are FORMULA and MECHANICS evidence on SYNTHETIC fixtures; they are not historical performance, not alpha evidence and not a production-readiness claim',
  'the fixture prices, volumes and selections are synthetic and Stage-owned; no D1 value and no market value was read',
  'the engine order records are research ledger records; they cannot be translated into a broker order or a FAMS order command',
  'the RF1 projection may add the RF1 run, source and denominator metadata but may not reinterpret an E1 event economic, delete a blocked attempt or change a sort order',
]);

/** Build the root artifact of one run. */
export function buildArtifact(
  result: ElgE1RunResult,
  input: {
    readonly engineSourceTreeSha256: string;
    readonly engineContractSha256: string;
    readonly verification: Record<string, unknown>;
  },
): ElgE1Artifact {
  const bundle = result.bundle;
  return {
    schemaVersion: ELG_E1_SCHEMA_VERSION,
    strategyId: ELG_E1_STRATEGY_ID,
    stageId: ELG_E1_STAGE_ID,
    fixtureId: bundle.fixtureId,
    fixtureSha256: canonicalDigest(bundle),
    engineSourceTreeSha256: input.engineSourceTreeSha256,
    engineContractSha256: input.engineContractSha256,
    permissions: ELG_E1_PERMISSIONS,
    limitations: ELG_E1_LIMITATIONS,
    counts: countsOf(result),
    events: [...result.finalState.events].sort(compareEvents),
    finalState: stateSnapshotOf(result),
    metrics: result.metrics,
    episodes: result.episodes,
    survival: {
      inputs: result.survival,
      kaplanMeier: kaplanMeier(result.survival),
      recoveredOnlyEcdf: recoveredOnlyEcdf(result.survival),
    },
    pareto: result.pareto,
    verification: input.verification,
  };
}

/** The canonical comparison of two runs: the economic bytes must be identical. */
export function compareRuns(left: ElgE1RunResult, right: ElgE1RunResult): {
  readonly identical: boolean;
  readonly differences: readonly string[];
} {
  const differences: string[] = [];
  const leftEvents = [...left.finalState.events].sort(compareEvents);
  const rightEvents = [...right.finalState.events].sort(compareEvents);
  if (leftEvents.length !== rightEvents.length) {
    differences.push(`the event count differs: ${leftEvents.length} against ${rightEvents.length}`);
  }
  const count = Math.min(leftEvents.length, rightEvents.length);
  for (let index = 0; index < count; index += 1) {
    const leftEvent = leftEvents[index]!;
    const rightEvent = rightEvents[index]!;
    if (canonicalDigest(leftEvent) !== canonicalDigest(rightEvent)) {
      differences.push(`the event ${leftEvent.eventId} differs`);
    }
  }
  if (canonicalDigest(left.navSeries) !== canonicalDigest(right.navSeries)) {
    differences.push('the NAV series differs');
  }
  if (canonicalDigest(left.finalState.account.lots) !== canonicalDigest(right.finalState.account.lots)) {
    differences.push('the lot ledger differs');
  }
  if (canonicalDigest(left.finalState.account.orders) !== canonicalDigest(right.finalState.account.orders)) {
    differences.push('the order ledger differs');
  }
  if (canonicalDigest(left.finalState.account.fills) !== canonicalDigest(right.finalState.account.fills)) {
    differences.push('the fill ledger differs');
  }
  return { identical: differences.length === 0, differences };
}

/** The canonical comparison of two attempts. */
export function compareAttemptLists(
  left: readonly { attemptId: string }[],
  right: readonly { attemptId: string }[],
): boolean {
  const a = [...left].sort((x, y) => compareStrings(x.attemptId, y.attemptId));
  const b = [...right].sort((x, y) => compareStrings(x.attemptId, y.attemptId));
  return canonicalDigest(a) === canonicalDigest(b);
}

/** The canonical comparison of two fills. */
export function compareFillLists(
  left: readonly { fillId: string }[],
  right: readonly { fillId: string }[],
): boolean {
  const a = [...left].sort((x, y) => compareStrings(x.fillId, y.fillId));
  const b = [...right].sort((x, y) => compareStrings(x.fillId, y.fillId));
  return canonicalDigest(a) === canonicalDigest(b);
}

export { compareAttempts, compareFills, compareNumbers };
