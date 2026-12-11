/**
 * ELG-PHASE41 — the independent signal and target derivation of the verifier.
 *
 * The verifier re-derives the COMPLETE signal by itself: the observable set, the
 * technical rows, the group rows, the ranking, the tie-break, the regime, the breadth,
 * the selection and the target weights. It never reads the expected set from the
 * published output, and it never calls the producer's signal path.
 *
 * The only things the two closures share are the pure types, the literal constants of the
 * accepted ARC-1 configuration and the canonical serialization.
 */

import type {
  Phase41Dataset,
  Phase41AdmittedFact,
} from '../dataset.js';
import {
  v41MovingAverage,
  v41Return,
  v41SampleStd,
} from './formulas.js';

/** The literal ARC-1 parameters of the accepted configurations. */
export interface V41Arc1Parameters {
  readonly topGroups: number;
  readonly stocksPerGroup: number;
  readonly exposure: Readonly<Record<string, number>>;
  readonly stockOverheatPenalty: number;
  readonly maxPosition: number;
  readonly maxGroup: number;
}

/** The accepted R15 configuration. */
export const V41_R15_PARAMETERS: V41Arc1Parameters = Object.freeze({
  topGroups: 2,
  stocksPerGroup: 2,
  exposure: { strong: 0.9, riskOn: 0.85, recovery: 0, riskOff: 0 },
  stockOverheatPenalty: 0,
  maxPosition: 0.23,
  maxGroup: 0.46,
});

/** The accepted C4 configuration. */
export const V41_C4_PARAMETERS: V41Arc1Parameters = Object.freeze({
  topGroups: 2,
  stocksPerGroup: 2,
  exposure: { strong: 0.9, riskOn: 0.85, recovery: 0, riskOff: 0 },
  stockOverheatPenalty: 0.15,
  maxPosition: 0.23,
  maxGroup: 0.46,
});

/** The parameters of one arm. */
export function v41Arc1Parameters(armId: string): V41Arc1Parameters {
  if (armId === 'ELG-R15-CONTROL') return V41_R15_PARAMETERS;
  if (
    armId === 'ELG-C4-CONTROL' ||
    armId === 'ELG-C4-D3-ATR15' ||
    armId === 'ELG-C4-D4-ATR20'
  ) {
    return V41_C4_PARAMETERS;
  }
  throw new Error(`the arm ${armId} has no ARC-1 parameters`);
}

/** The independent technical row of one member. */
export interface V41TechnicalRow {
  readonly symbol: string;
  readonly priorClose: number;
  readonly ma20: number;
  readonly ma60: number;
  readonly ma20Lag5: number;
  readonly r20: number;
  readonly r60: number;
  readonly r120: number;
  readonly volumeRatio: number;
  readonly volatility: number;
  readonly baseScore: number;
  readonly score: number;
  readonly eligible: boolean;
}

/** The independent group row. */
export interface V41GroupRow {
  readonly groupId: string;
  readonly r20: number;
  readonly r60: number;
  readonly r120: number;
  readonly ma20: number;
  readonly ma60: number;
  readonly ma20Lag5: number;
  readonly score: number;
  readonly eligible: boolean;
}

/** The independent regime of the decision. */
export type V41Regime = 'strong' | 'riskOn' | 'recovery' | 'riskOff';

/** The independent derivation of the signal and the target. */
export interface V41SignalDerivation {
  readonly observableSymbols: readonly string[];
  readonly warmupInsufficient: readonly string[];
  readonly blocked: readonly { readonly symbol: string; readonly detail: string }[];
  readonly technicalRows: readonly V41TechnicalRow[];
  readonly groupRows: readonly V41GroupRow[];
  readonly regime: V41Regime;
  readonly breadth20: number;
  readonly breadth60: number;
  readonly selectedSymbols: readonly string[];
  readonly symbolWeights: readonly { readonly symbol: string; readonly weightPpm: number }[];
  readonly marketBudget: number;
}

/** The series of one member over the whole calendar. */
interface MemberSeries {
  readonly closes: readonly (number | null)[];
  readonly volumes: readonly (number | null)[];
}

/**
 * Derive the COMPLETE signal and target of one arm, independently.
 *
 * The function returns the observable set, the technical rows, the group rows, the regime,
 * the breadth, the selection and the target weights. The caller compares them with the
 * published output; it never reads the expected set from it.
 */
export function v41DeriveSignal(input: {
  readonly dataset: Phase41Dataset;
  readonly armId: string;
  readonly decisionIndex: number;
}): V41SignalDerivation {
  const { dataset, decisionIndex } = input;
  const parameters = v41Arc1Parameters(input.armId);
  const sessions = dataset.manifest.calendar.sessions;
  const parentSet = v41ParentSet(dataset);
  const members = parentSet.bySession.get(sessions[decisionIndex] as string) ?? [];

  // ---- the series of every member ---------------------------------------------------------
  const seriesByMember = new Map<string, MemberSeries>();
  const closes = new Map<string, (number | null)[]>();
  const volumes = new Map<string, (number | null)[]>();
  for (const member of members) {
    closes.set(member, new Array<number | null>(sessions.length).fill(null));
    volumes.set(member, new Array<number | null>(sessions.length).fill(null));
  }
  for (const [session, facts] of dataset.factsBySession) {
    const index = sessions.indexOf(session);
    if (index < 0) continue;
    for (const fact of facts) {
      const memberCloses = closes.get(fact.memberKey);
      const memberVolumes = volumes.get(fact.memberKey);
      if (memberCloses === undefined || memberVolumes === undefined) continue;
      memberCloses[index] = fact.qfqCloseFen;
      memberVolumes[index] = fact.volume;
    }
  }
  for (const member of members) {
    seriesByMember.set(member, {
      closes: closes.get(member) as (number | null)[],
      volumes: volumes.get(member) as (number | null)[],
    });
  }

  // ---- the observable set ------------------------------------------------------------------
  const observableSymbols: string[] = [];
  const warmupInsufficient: string[] = [];
  const blocked: { symbol: string; detail: string }[] = [];
  const executionIndex = decisionIndex + 1;
  for (const member of members) {
    const series = seriesByMember.get(member) as MemberSeries;
    const memberCloses = series.closes;
    const memberVolumes = series.volumes;
    const priorClose = memberCloses[decisionIndex] ?? null;
    const ma20 = v41MovingAverage(memberCloses, executionIndex, 20);
    const ma60 = v41MovingAverage(memberCloses, executionIndex, 60);
    const ma20Lag5 = v41MovingAverage(memberCloses, executionIndex - 5, 20);
    const r20 = v41Return(memberCloses, decisionIndex, 20);
    const r60 = v41Return(memberCloses, decisionIndex, 60);
    const r120 = v41Return(memberCloses, decisionIndex, 120);
    const vol20 = v41MovingAverage(memberVolumes, executionIndex, 20);
    const vol60 = v41MovingAverage(memberVolumes, executionIndex, 60);
    const close40: number[] = [];
    for (let index = executionIndex - 40; index < executionIndex; index += 1) {
      const value = memberCloses[index] ?? null;
      if (value === null || !Number.isFinite(value)) {
        close40.length = 0;
        break;
      }
      close40.push(value);
    }
    const failures: string[] = [];
    if (priorClose === null) failures.push('no close at the decision session');
    if (ma20 === null) failures.push('the MA20 window is incomplete');
    if (ma60 === null) failures.push('the MA60 window is incomplete');
    if (ma20Lag5 === null) failures.push('the lagged MA20 window is incomplete');
    if (r20 === null) failures.push('the R20 window is incomplete');
    if (r60 === null) failures.push('the R60 window is incomplete');
    if (r120 === null) failures.push('the R120 window is incomplete');
    if (vol20 === null) failures.push('the 20-session volume window is incomplete');
    if (vol60 === null) failures.push('the 60-session volume window is incomplete');
    if (close40.length !== 40) failures.push('the 40-session close window is incomplete');
    if (failures.length > 0) {
      const episode = dataset.episodes.find(row => `${row.exchange}|${row.code}|${row.episodeId}` === member);
      const earliest = sessions[decisionIndex - 120];
      const knownIpo = episode !== undefined && earliest !== undefined && episode.listingEffectiveDate > earliest;
      const missingAfterListing = episode === undefined || sessions.some((date, index) =>
        index >= decisionIndex - 120 && index <= decisionIndex && date >= episode.listingEffectiveDate
        && ((memberCloses[index] ?? null) === null || (memberVolumes[index] ?? null) === null));
      if (knownIpo && !missingAfterListing) warmupInsufficient.push(member);
      else blocked.push({ symbol: member, detail: failures.join('; ') });
      continue;
    }
    observableSymbols.push(member);
  }

  // ---- the benchmark ------------------------------------------------------------------------
  const benchmark = dataset.p0Close;
  const benchmarkPriorClose = benchmark[decisionIndex] ?? null;
  const benchmarkMa20 = v41MovingAverage(benchmark, executionIndex, 20);
  const benchmarkMa60 = v41MovingAverage(benchmark, executionIndex, 60);
  const benchmarkMa120 = v41MovingAverage(benchmark, executionIndex, 120);
  const benchmarkMa20Lag5 = v41MovingAverage(benchmark, executionIndex - 5, 20);
  const benchmarkMa60Lag5 = v41MovingAverage(benchmark, executionIndex - 5, 60);
  const benchmarkR20 = v41Return(benchmark, decisionIndex, 20);
  const benchmarkR60 = v41Return(benchmark, decisionIndex, 60);
  const benchmarkR120 = v41Return(benchmark, decisionIndex, 120);
  if (
    benchmarkPriorClose === null ||
    benchmarkMa20 === null ||
    benchmarkMa60 === null ||
    benchmarkMa120 === null ||
    benchmarkMa20Lag5 === null ||
    benchmarkMa60Lag5 === null ||
    benchmarkR20 === null ||
    benchmarkR60 === null ||
    benchmarkR120 === null
  ) {
    throw new Error('the benchmark window is not computable at the decision session');
  }

  // ---- the technical rows -------------------------------------------------------------------
  const technicalRows: V41TechnicalRow[] = [];
  for (const member of observableSymbols) {
    const series = seriesByMember.get(member) as MemberSeries;
    const memberCloses = series.closes;
    const memberVolumes = series.volumes;
    const priorClose = memberCloses[decisionIndex] as number;
    const ma20 = v41MovingAverage(memberCloses, executionIndex, 20) as number;
    const ma60 = v41MovingAverage(memberCloses, executionIndex, 60) as number;
    const ma20Lag5 = v41MovingAverage(memberCloses, executionIndex - 5, 20) as number;
    const r20 = v41Return(memberCloses, decisionIndex, 20) as number;
    const r60 = v41Return(memberCloses, decisionIndex, 60) as number;
    const r120 = v41Return(memberCloses, decisionIndex, 120) as number;
    const vol20 = v41MovingAverage(memberVolumes, executionIndex, 20) as number;
    const vol60 = v41MovingAverage(memberVolumes, executionIndex, 60) as number;
    const close40: number[] = [];
    for (let index = executionIndex - 40; index < executionIndex; index += 1) {
      close40.push(memberCloses[index] as number);
    }
    const dailyReturns: number[] = [];
    for (let index = 1; index < close40.length; index += 1) {
      dailyReturns.push((close40[index] as number) / (close40[index - 1] as number) - 1);
    }
    const volatility = v41SampleStd(dailyReturns);
    const volumeRatio = vol60 === 0 ? 1 : vol20 / vol60;
    const baseScore =
      (r20 - benchmarkR20) * 0.2 +
      (r60 - benchmarkR60) * 0.5 +
      (r120 - benchmarkR120) * 0.3 +
      Math.min(0.01, Math.max(-0.006, (volumeRatio - 1) * 0.006)) -
      volatility * 0.1;
    const overheatAdjustment = -(parameters.stockOverheatPenalty * Math.max(0, priorClose / ma20 - 1));
    technicalRows.push({
      symbol: member,
      priorClose,
      ma20,
      ma60,
      ma20Lag5,
      r20,
      r60,
      r120,
      volumeRatio,
      volatility,
      baseScore,
      score: baseScore + overheatAdjustment,
      eligible: priorClose > ma60 && ma20 >= ma20Lag5 && r60 > 0.05 && r120 > -0.05,
    });
  }

  // ---- the group rows --------------------------------------------------------------------------
  const groupOf = new Map<string, string>();
  for (const fact of dataset.factsBySession.get(sessions[decisionIndex] as string) ?? []) {
    if (fact.groupId !== null) groupOf.set(fact.memberKey, fact.groupId);
  }
  const groupSeries = v41GroupSeries(dataset);
  const groupRows: V41GroupRow[] = [];
  for (const groupId of [...new Set([...groupOf.values()])].sort()) {
    const values = groupSeries.get(groupId);
    if (values === undefined) {
      throw new Error(`the group ${groupId} has no series`);
    }
    const r20 = v41Return(values, decisionIndex, 20);
    const r60 = v41Return(values, decisionIndex, 60);
    const r120 = v41Return(values, decisionIndex, 120);
    const ma20 = v41MovingAverage(values, executionIndex, 20);
    const ma60 = v41MovingAverage(values, executionIndex, 60);
    const ma20Lag5 = v41MovingAverage(values, executionIndex - 5, 20);
    if (r20 === null || r60 === null || r120 === null || ma20 === null || ma60 === null || ma20Lag5 === null) {
      throw new Error(`the group ${groupId} has an incomplete window at the decision session`);
    }
    groupRows.push({
      groupId,
      r20,
      r60,
      r120,
      ma20,
      ma60,
      ma20Lag5,
      score:
        (r20 - benchmarkR20) * 0.2 +
        (r60 - benchmarkR60) * 0.5 +
        (r120 - benchmarkR120) * 0.3,
      eligible: (values[decisionIndex] as number) > ma60 && ma20 >= ma20Lag5 && r60 > 0.03 && r120 > -0.03,
    });
  }

  // ---- the regime and the breadth ----------------------------------------------------------------
  const observed = technicalRows.length;
  const breadth20 = observed === 0 ? 0 : technicalRows.filter((row) => row.priorClose > row.ma20).length / observed;
  const breadth60 = observed === 0 ? 0 : technicalRows.filter((row) => row.priorClose > row.ma60).length / observed;
  let regime: V41Regime = 'riskOff';
  if (breadth60 >= 0.62 && breadth20 >= 0.58 && benchmarkPriorClose > benchmarkMa20 && benchmarkMa20 >= benchmarkMa20Lag5) {
    regime = 'strong';
  } else if (
    breadth60 >= 0.52 ||
    (benchmarkPriorClose > benchmarkMa120 && benchmarkMa60 >= benchmarkMa60Lag5 && breadth60 >= 0.45)
  ) {
    regime = 'riskOn';
  } else if (
    (breadth60 >= 0.42 && breadth20 >= 0.48) ||
    (benchmarkPriorClose > benchmarkMa60 && benchmarkMa20 >= benchmarkMa20Lag5)
  ) {
    regime = 'recovery';
  }

  // ---- the selection ------------------------------------------------------------------------------
  const rankedGroups = [...groupRows].sort(
    (left, right) => right.score - left.score || left.groupId.localeCompare(right.groupId),
  );
  const selectedGroupIds = rankedGroups.filter((row) => row.eligible).slice(0, parameters.topGroups).map((row) => row.groupId);
  const rankedStocks = [...technicalRows].sort(
    (left, right) => right.score - left.score || left.symbol.localeCompare(right.symbol),
  );
  const selectedSymbols: string[] = [];
  for (const groupId of selectedGroupIds) {
    const ordered = rankedStocks.filter((row) => groupOf.get(row.symbol) === groupId);
    for (const row of ordered.filter(row => row.eligible).slice(0, parameters.stocksPerGroup)) {
      selectedSymbols.push(row.symbol);
    }
  }

  // ---- the target weights ----------------------------------------------------------------------------
  const marketBudget = parameters.exposure[regime] ?? 0;
  const countsByGroup = new Map<string, number>();
  for (const symbol of selectedSymbols) {
    const groupId = groupOf.get(symbol) as string;
    countsByGroup.set(groupId, (countsByGroup.get(groupId) ?? 0) + 1);
  }
  const fundedGroupCount = countsByGroup.size;
  const symbolWeights: { symbol: string; weightPpm: number }[] = [];
  for (const symbol of [...selectedSymbols].sort()) {
    const groupId = groupOf.get(symbol) as string;
    const count = countsByGroup.get(groupId) ?? 1;
    const baseWeight =
      fundedGroupCount === 0
        ? 0
        : Math.min(
          parameters.maxPosition,
          parameters.maxGroup,
          marketBudget / (fundedGroupCount * count),
        );
    const weightPpm = marketBudget > 0 ? Math.floor((baseWeight / marketBudget) * 1_000_000) : 0;
    if (weightPpm > 0) symbolWeights.push({ symbol, weightPpm });
  }

  return {
    observableSymbols: [...observableSymbols].sort(),
    warmupInsufficient: [...warmupInsufficient].sort(),
    blocked,
    technicalRows,
    groupRows,
    regime,
    breadth20,
    breadth60,
    selectedSymbols,
    symbolWeights,
    marketBudget,
  };
}

/**
 * The independent dynamic industry chain.
 *
 * The chain uses the T-1 parent members, the T-1 published classification and the
 * observed same-basis closes at T-1 and at T.
 */
/** Independent interval derivation; never import the producer's parent-set judgment. */
function v41ParentSet(dataset: Phase41Dataset): { bySession: Map<string, string[]> } {
  const bySession = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const date of dataset.manifest.calendar.sessions) bySession.set(date, []);
  for (const episode of dataset.episodes) {
    const key = `${episode.exchange}|${episode.code}|${episode.episodeId}`;
    if (seen.has(key) || episode.delistingStatus === 'UNKNOWN'
        || (episode.delistingStatus === 'CONFIRMED_DATE' && episode.delistingEffectiveDate === null)) {
      throw new Error(`V41_PARENT_REFUSED ${key}`);
    }
    seen.add(key);
    for (const [date, members] of bySession) {
      if (date >= episode.listingEffectiveDate
          && (episode.delistingEffectiveDate === null || date < episode.delistingEffectiveDate)) members.push(key);
    }
  }
  for (const members of bySession.values()) members.sort();
  return { bySession };
}

/** Exact contribution identities, independently derived once for the entire calendar. */
export function v41GroupParticipantTable(dataset: Phase41Dataset): Map<string, string[]> {
  const sessions = dataset.manifest.calendar.sessions;
  const parents = v41ParentSet(dataset).bySession;
  const table = new Map<string, string[]>();
  for (let index = 1; index < sessions.length; index += 1) {
    const previousDate = sessions[index - 1]!;
    const date = sessions[index]!;
    const parent = new Set(parents.get(previousDate) ?? []);
    const current = new Set((dataset.factsBySession.get(date) ?? []).map(row => row.memberKey));
    for (const row of dataset.factsBySession.get(previousDate) ?? []) {
      if (!parent.has(row.memberKey) || row.groupId === null) continue;
      if (!current.has(row.memberKey)) throw new Error(`independent contributor missing ${row.memberKey} at ${date}`);
      const key = `${row.groupId}|${date}`;
      const members = table.get(key) ?? [];
      members.push(row.memberKey);
      table.set(key, members);
    }
  }
  for (const members of table.values()) members.sort();
  return table;
}

export function v41GroupSeries(
  dataset: Phase41Dataset,
): Map<string, (number | null)[]> {
  const sessions = dataset.manifest.calendar.sessions;
  const parentSet = v41ParentSet(dataset);
  const assignmentsBySession = new Map<string, Map<string, string | null>>();
  const closesBySession = new Map<string, Map<string, number | null>>();
  for (const [session, facts] of dataset.factsBySession) {
    const assignments = new Map<string, string | null>();
    const closes = new Map<string, number | null>();
    for (const fact of facts) {
      assignments.set(fact.memberKey, fact.groupId);
      closes.set(fact.memberKey, fact.qfqCloseFen);
    }
    assignmentsBySession.set(session, assignments);
    closesBySession.set(session, closes);
  }
  const groupIds = new Set<string>();
  for (const assignments of assignmentsBySession.values()) {
    for (const groupId of assignments.values()) {
      if (groupId !== null) groupIds.add(groupId);
    }
  }
  const result = new Map<string, (number | null)[]>();
  for (const groupId of [...groupIds].sort()) {
    const values: (number | null)[] = new Array(sessions.length).fill(null);
    let carried: number | null = 100;
    for (let index = 0; index < sessions.length; index += 1) {
      if (index === 0) {
        values[0] = 100;
        continue;
      }
      const previousSession = sessions[index - 1] as string;
      const session = sessions[index] as string;
      const members = parentSet.bySession.get(previousSession) ?? [];
      const assignments = assignmentsBySession.get(previousSession) ?? new Map<string, string | null>();
      const previousCloses = closesBySession.get(previousSession) ?? new Map<string, number | null>();
      const currentCloses = closesBySession.get(session) ?? new Map<string, number | null>();
      const returns: number[] = [];
      for (const member of members) {
        if ((assignments.get(member) ?? null) !== groupId) continue;
        const previousClose = previousCloses.get(member) ?? null;
        const currentClose = currentCloses.get(member) ?? null;
        if (previousClose === null || currentClose === null
            || !Number.isFinite(previousClose) || !Number.isFinite(currentClose) || previousClose <= 0) {
          throw new Error(`V41_GROUP_INPUT_MISSING ${member} ${session}`);
        }
        returns.push(currentClose / previousClose - 1);
      }
      if (returns.length === 0 || carried === null) {
        carried = null;
        continue;
      }
      let sum = 0;
      for (const value of returns) sum += value;
      carried = carried * (1 + sum / returns.length);
      values[index] = carried;
    }
    result.set(groupId, values);
  }
  return result;
}

/** The admitted facts of one session, for the acceptance matrix. */
export function v41FactsOfSession(
  dataset: Phase41Dataset,
  sessionDate: string,
): readonly Phase41AdmittedFact[] {
  return dataset.factsBySession.get(sessionDate) ?? [];
}
