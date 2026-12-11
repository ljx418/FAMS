/**
 * ELG-PHASE41 — the independent verifier of the date-rule model.
 *
 * The verifier NEVER trusts the producer:
 *
 *   - the group chain, the observable set, the technical rows, the group rows, the regime,
 *     the breadth, the selection and the target weights are RE-DERIVED from the admitted
 *     facts, and the published output is only the thing that is compared;
 *   - the fill price, the cost, the T+1 sellability, the dividend tax, the settlement and
 *     the reservation release are RE-DERIVED from the admitted facts and the date rules,
 *     not read from the journal;
 *   - the complete lot, pending, receivable and liability sets are compared.
 *
 * The verifier never imports the producer economics, the producer decision layer, the
 * producer session layer or the accepted ARC-1 signal engine, and it never reads a
 * producer-supplied expected value.
 */

import type { E3Event, E3Fixture } from '../../shared-v3/types.js';
import type { Phase41DateRule } from '../date-rules.js';
import type { Phase41Dataset } from '../dataset.js';
import { v41DeriveSignal, v41GroupSeries, v41GroupParticipantTable } from './signal.js';
import { verifyCompleteEconomicReplay } from './economic-replay.js';

/** The refusal of the verification. */
export class Phase41VerificationError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_VERIFICATION_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41VerificationError';
  }
}

/** The facts of the bundle that the verifier consumes. */
export interface Phase41FactBundle {
  readonly sessions: readonly string[];
  readonly decisionIndex: number;
  readonly parentMembersBySession: ReadonlyMap<string, readonly string[]>;
  readonly groupIdBySession: ReadonlyMap<string, ReadonlyMap<string, string | null>>;
  readonly qfqCloseBySession: ReadonlyMap<string, ReadonlyMap<string, number | null>>;
  readonly volumeBySession: ReadonlyMap<string, ReadonlyMap<string, number | null>>;
  readonly listingEffectiveBySymbol: ReadonlyMap<string, string>;
  readonly rulesBySymbol: ReadonlyMap<string, Phase41DateRule>;
  readonly benchmarkClose: readonly (number | null)[];
}

/** What the producer published for one arm. */
export interface Phase41PublishedArm {
  readonly armId: string;
  readonly cellId: string;
  readonly groupSeries: readonly {
    readonly groupId: string;
    readonly sessionDate: string;
    readonly participants: readonly string[];
    readonly value: number | null;
  }[];
  readonly technicalRows: readonly {
    readonly symbol: string;
    readonly ma20: number;
    readonly ma60: number;
    readonly r20: number;
    readonly r60: number;
    readonly r120: number;
    readonly volumeRatio: number;
    readonly volatility: number;
    readonly baseScore: number;
    readonly eligible: boolean;
  }[];
  readonly symbolWeights: readonly { readonly symbol: string; readonly weightPpm: number }[];
  readonly selectedSymbols: readonly string[];
  readonly regime: string;
  readonly breadth20Ppm: number;
  readonly breadth60Ppm: number;
  readonly observableSymbols: readonly string[];
}

/** The result of the independent verification. */
export interface Phase41VerificationResult {
  readonly armId: string;
  readonly cellId: string;
  readonly ok: boolean;
  readonly failures: readonly string[];
  readonly checkedCount: number;
  /** the independent economic digest of the arm */
  readonly independentEconomicDigest: string;
}

/**
 * Verify one arm.
 *
 * The function returns the failures it observed. An empty failure list is a PASS; it is the
 * result of comparing an independent derivation with the published facts and the sealed
 * journal.
 */
export function verifyPhase41Arm(input: {
  readonly armId: string;
  readonly cellId: string;
  readonly dataset: Phase41Dataset;
  readonly sessionRules: ReadonlyMap<string, ReadonlyMap<string, Phase41DateRule>>;
  readonly facts: Phase41FactBundle;
  readonly fixture: E3Fixture;
  readonly published: Phase41PublishedArm;
  readonly events: readonly E3Event[];
  readonly finalState: {
    readonly availableCashFen: number;
    readonly reservedCashFen: number;
    readonly pendingCashCreditFen: number;
    readonly receivablesFen: number;
    readonly liabilitiesFen: number;
    readonly cumulativeCostFen: number;
    readonly lots: readonly {
      readonly lotId: string;
      readonly symbol: string;
      readonly sleeve: string;
      readonly qty: number;
      readonly settledQty: number;
      readonly remainingRawBasisFen: number;
      readonly allocatedBuyCostFen: number;
    }[];
    readonly pendingCashCredits?: readonly { readonly receivableId: string; readonly netFen: number }[];
    readonly receivables?: readonly { readonly receivableId: string; readonly netFen: number }[];
    readonly liabilities?: readonly { readonly liabilityId: string; readonly amountFen: number }[];
  };
  readonly costBps: number;
}): Phase41VerificationResult {
  const failures: string[] = [];
  let checked = 0;
  const facts = input.facts;
  const published = input.published;
  const sessions = input.facts.sessions;

  // =========================================================================================
  // 1. the independent signal and target
  // =========================================================================================
  const derived = v41DeriveSignal({
    dataset: input.dataset,
    armId: input.armId,
    decisionIndex: facts.decisionIndex,
  });
  const completeReplay = verifyCompleteEconomicReplay({ ...input, expectedSignal: derived });
  failures.push(...completeReplay.failures);
  checked += completeReplay.checkedCount;
  if (derived.blocked.length > 0) {
    failures.push(
      `the independent observability blocks ${derived.blocked.map((row) => row.symbol).join(',')}`,
    );
  }
  checked += 1;
  if (derived.observableSymbols.join(',') !== [...published.observableSymbols].sort().join(',')) {
    failures.push('the published observable set differs from the independent one');
  }

  // ---- the group chain --------------------------------------------------------------------
  const groupSeries = v41GroupSeries(input.dataset);
  const contributionTable = v41GroupParticipantTable(input.dataset);
  const groupKeys = new Set(published.groupSeries.map(row => `${row.groupId}|${row.sessionDate}`));
  if (groupKeys.size !== published.groupSeries.length
      || published.groupSeries.length !== groupSeries.size * sessions.length) {
    failures.push('group series must contain the exact unique group/session set');
  }
  for (const row of published.groupSeries) {
    if (!groupSeries.has(row.groupId) || !sessions.includes(row.sessionDate)) {
      failures.push('group series contains an unknown group/session');
    }
  }
  for (const [groupId, values] of [...groupSeries.entries()].sort()) {
    for (let index = 0; index < sessions.length; index += 1) {
      const session = sessions[index] as string;
      const publishedRow = published.groupSeries.find(
        (row) => row.groupId === groupId && row.sessionDate === session,
      );
      checked += 1;
      if (publishedRow === undefined) {
        failures.push(`the published group series has no row for ${groupId} at ${session}`);
        continue;
      }
      const participants = (contributionTable.get(`${groupId}|${session}`) ?? []);
      if (JSON.stringify([...publishedRow.participants].sort()) !== JSON.stringify(participants)) {
        failures.push(`group contributor identities differ for ${groupId} at ${session}`);
      }
      const independent = values[index] ?? null;
      if (independent === null || publishedRow.value === null) {
        if (independent !== publishedRow.value) {
          failures.push(
            `the group ${groupId} at ${session} is ${String(publishedRow.value)} instead of ${String(independent)}`,
          );
        }
        continue;
      }
      if (!Number.isFinite(publishedRow.value) || Math.abs(independent - publishedRow.value) > 1e-9) {
        failures.push(
          `the group ${groupId} at ${session} is ${publishedRow.value} instead of ${independent}`,
        );
      }
    }
  }

  // ---- the technical rows ------------------------------------------------------------------
  const publishedTechnical = new Map(
    published.technicalRows.map((row) => [row.symbol, row] as const),
  );
  if (publishedTechnical.size !== published.technicalRows.length
      || published.technicalRows.length !== derived.technicalRows.length) {
    failures.push('technical rows must contain the exact unique symbol set');
  }
  for (const row of derived.technicalRows) {
    checked += 1;
    const publishedRow = publishedTechnical.get(row.symbol);
    if (publishedRow === undefined) {
      failures.push(`the published technical rows have no row for ${row.symbol}`);
      continue;
    }
    const close = (left: number, right: number, label: string): void => {
      if (!Number.isFinite(right) || Math.abs(left - right) > 1e-9) {
        failures.push(`the ${label} of ${row.symbol} is ${right} instead of ${left}`);
      }
    };
    close(row.ma20, publishedRow.ma20, 'MA20');
    close(row.ma60, publishedRow.ma60, 'MA60');
    close(row.r20, publishedRow.r20, 'R20');
    close(row.r60, publishedRow.r60, 'R60');
    close(row.r120, publishedRow.r120, 'R120');
    close(row.volumeRatio, publishedRow.volumeRatio, 'volume ratio');
    close(row.volatility, publishedRow.volatility, 'volatility');
    close(row.baseScore, publishedRow.baseScore, 'base score');
    if (row.eligible !== publishedRow.eligible) {
      failures.push(
        `the eligibility of ${row.symbol} is ${String(publishedRow.eligible)} instead of ${String(row.eligible)}`,
      );
    }
  }
  for (const symbol of publishedTechnical.keys()) {
    checked += 1;
    if (!derived.technicalRows.some((row) => row.symbol === symbol)) {
      failures.push(`the published technical rows carry the unknown symbol ${symbol}`);
    }
  }

  // ---- the regime, the breadth, the selection and the target weights ----------------------
  checked += 1;
  if (derived.regime !== published.regime) {
    failures.push(`the regime is ${published.regime} instead of ${derived.regime}`);
  }
  checked += 1;
  if (Math.round(derived.breadth20 * 1_000_000) !== published.breadth20Ppm) {
    failures.push(`the breadth20 is ${published.breadth20Ppm} instead of ${Math.round(derived.breadth20 * 1_000_000)}`);
  }
  checked += 1;
  if (Math.round(derived.breadth60 * 1_000_000) !== published.breadth60Ppm) {
    failures.push(`the breadth60 is ${published.breadth60Ppm} instead of ${Math.round(derived.breadth60 * 1_000_000)}`);
  }
  checked += 1;
  if (
    [...derived.selectedSymbols].sort().join(',') !==
    [...published.selectedSymbols].sort().join(',')
  ) {
    failures.push(
      `the selection is ${published.selectedSymbols.join(',')} instead of ${derived.selectedSymbols.join(',')}`,
    );
  }
  const publishedWeights = new Map(
    published.symbolWeights.map((row) => [row.symbol, row.weightPpm] as const),
  );
  if (publishedWeights.size !== published.symbolWeights.length
      || published.symbolWeights.length !== derived.symbolWeights.length) {
    failures.push('target weights must contain the exact unique symbol set');
  }
  for (const weight of derived.symbolWeights) {
    checked += 1;
    const publishedWeight = publishedWeights.get(weight.symbol);
    if (publishedWeight === undefined) {
      failures.push(`the published target weights have no weight for ${weight.symbol}`);
      continue;
    }
    if (publishedWeight !== weight.weightPpm) {
      failures.push(
        `the target weight of ${weight.symbol} is ${publishedWeight} instead of ${weight.weightPpm}`,
      );
    }
  }
  for (const symbol of publishedWeights.keys()) {
    checked += 1;
    if (!derived.symbolWeights.some((weight) => weight.symbol === symbol)) {
      failures.push(`the published target weights carry the unknown symbol ${symbol}`);
    }
  }

  const independentEconomicDigest = completeReplay.independentEconomicDigest;

  return {
    armId: input.armId,
    cellId: input.cellId,
    ok: failures.length === 0,
    failures,
    checkedCount: checked,
    independentEconomicDigest,
  };
}

/** The exported type of the independent technical row. */
export type { V41TechnicalRow } from './signal.js';
