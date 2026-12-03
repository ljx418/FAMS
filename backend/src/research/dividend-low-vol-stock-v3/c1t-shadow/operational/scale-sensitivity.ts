/**
 * DLV3 C1-T operational shadow — the ONE mechanical scale sensitivity.
 *
 * The accepted 300,000 CNY Gate 6/U2 historical baseline is IMMUTABLE. This module does not
 * rewrite it, rename it or replace it. It reads its ACCEPTED ORDERS, FILLS and TURNOVER and
 * re-derives ONE other capital (100,000 CNY) from them:
 *
 *   - the same accepted SIGNALS: the same accepted names, on the same accepted days;
 *   - the same accepted FILLS: the same accepted quantity changes, on the same dates, at the
 *     same accepted prices;
 *   - the same accepted FEE RULES: the accepted Gate 5 cost model, unchanged;
 *   - the same accepted THRESHOLDS: no threshold is touched.
 *
 * WHAT CHANGED IN C0 AND IS FIXED HERE. The C0 overlay rebuilt a DAILY TARGET from the
 * holding and the close and charged the minimum commission on EVERY holding row of EVERY
 * day, so a day with no trade still cost 1000 fen. This module:
 *
 *   - works from the accepted FILLS (the quantity changes), never from the daily holdings;
 *   - charges ONLY an actual simulated fill; a day without a fill costs nothing and
 *     0 trades means 0 commission;
 *   - applies the whole-lot rule to the scaled quantity and DISCLOSES the residue.
 *
 * There is no second capital tier, no re-search, no threshold change, no skipped accepted
 * order and the result is NEVER promotion evidence.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { C1TShadowError } from './contracts.js';
import { C1T_HISTORICAL_BASELINE_CNY, C1T_SCALE_SENSITIVITY_CNY } from './contracts.js';
import { canonicalJson, economicHash } from './identity.js';
import { tradeCost } from '../../ledger/costs.js';

/** The A-share lot: a buy is a whole number of 100 shares. */
export const LOT_SHARES = 100;

const ACCEPTED_JOURNAL_SHA256 = 'a1d329e388c95a2450d1dc70b695a3e578a6df8f4e6220230bbb778cd6ab32d1';
const ACCEPTED_GATE6_SEAL_SHA256 = 'f4d94f5a2775f9dfa86cf75e8a31c974aa460b982125e26a9f63072a7ea56483';
const ACCEPTED_FILL_SET_SHA256 = 'e30e7435543949f656237e96af8ffc97873d6d04f72b2437d3c4ef0e23fe9a7f';
const BACKEND_ROOT = resolve(import.meta.dirname, '../../../../..');
const ACCEPTED_JOURNAL_PATH = resolve(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-RUN-G6-CODEX-20261026T080500Z/evidence/journal-R0-300000-0.json');
const ACCEPTED_GATE6_SEAL_PATH = resolve(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-RUN-G6-CODEX-20261026T080500Z/SHA256SUMS');
const fileSha256 = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

/** One ACCEPTED fill of the historical baseline. */
export interface AcceptedFill {
  /** identity of the accepted journal event; proves this is not inferred from holdings */
  readonly sourceEventId: string;
  readonly orderId: string;
  readonly date: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  /** the accepted quantity, in shares */
  readonly quantity: number;
  /** the accepted execution price, in fen per share */
  readonly priceFen: number;
  /** the accepted gross of the fill, in fen */
  readonly notionalFen: number;
}

export interface ScaleSensitivityInput {
  /** the accepted baseline capital, in fen. It must be 30,000,000. */
  readonly baselineCapitalFen: number;
  /** the accepted fills of the historical baseline */
  readonly acceptedFills: readonly AcceptedFill[];
  /** the hashes of the accepted inputs the fills come from */
  readonly inputHashes: { readonly acceptedJournalSha256: string; readonly gate6SealSha256: string };
}

/** Load the only accepted fill exact-set from its hash-pinned Gate-6 journal. */
export function acceptedGate6ScaleInput(): ScaleSensitivityInput {
  const journalSha256 = fileSha256(ACCEPTED_JOURNAL_PATH);
  const gate6SealSha256 = fileSha256(ACCEPTED_GATE6_SEAL_PATH);
  if (journalSha256 !== ACCEPTED_JOURNAL_SHA256 || gate6SealSha256 !== ACCEPTED_GATE6_SEAL_SHA256) {
    throw new C1TShadowError('C1T_SHADOW_SCALE_SENSITIVITY_REFUSED', 'the accepted Gate-6 inputs drifted');
  }
  const journal = JSON.parse(readFileSync(ACCEPTED_JOURNAL_PATH, 'utf8')) as {
    arm: string; capitalCny: number; slippageBps: number;
    events: Array<{ eventId: string; date: string; type: string; symbol?: string; payload: Record<string, unknown> }>;
  };
  if (journal.arm !== 'R0' || journal.capitalCny !== C1T_HISTORICAL_BASELINE_CNY || journal.slippageBps !== 0) {
    throw new C1TShadowError('C1T_SHADOW_SCALE_SENSITIVITY_REFUSED', 'the accepted journal is not R0/300000/0');
  }
  const acceptedFills = journal.events.filter((event) => event.type === 'fill_executed').map<AcceptedFill>((event) => ({
    sourceEventId: event.eventId,
    orderId: String(event.payload['orderId']),
    date: event.date,
    symbol: String(event.symbol),
    side: event.payload['side'] === 'sell' ? 'sell' : 'buy',
    quantity: Number(event.payload['quantity']),
    priceFen: Number(event.payload['executionPriceFen'] ?? event.payload['referencePriceFen']),
    notionalFen: Number(event.payload['grossFen']),
  }));
  if (economicHash(acceptedFills) !== ACCEPTED_FILL_SET_SHA256) {
    throw new C1TShadowError('C1T_SHADOW_SCALE_SENSITIVITY_REFUSED', 'the accepted fill exact-set drifted');
  }
  return {
    baselineCapitalFen: C1T_HISTORICAL_BASELINE_CNY * 100,
    acceptedFills,
    inputHashes: { acceptedJournalSha256: journalSha256, gate6SealSha256 },
  };
}

/** One arm of the disclosure. */
export interface ScaleArm {
  readonly capitalFen: number;
  /** the accepted orders that were CONSIDERED */
  readonly consideredOrders: number;
  /** the orders that produced a fill at this capital */
  readonly filledOrders: number;
  /** the orders whose whole-lot quantity rounds to ZERO at this capital */
  readonly roundedToZeroOrders: number;
  /** the gross of the fills, in fen */
  readonly grossFen: number;
  /** the commission of the fills, in fen */
  readonly commissionFen: number;
  /** the seller stamp duty of the fills, in fen */
  readonly stampDutyFen: number;
  /** the whole-lot residue: the shares the 100-share rule could not buy */
  readonly lotResidualShares: number;
  /** the deployed share of the accepted notional */
  readonly cashUtilisation: number;
}

export interface ScaleSensitivityDisclosure {
  readonly baselineCapitalCny: number;
  readonly sensitivityCapitalCny: number;
  readonly baseline: ScaleArm;
  readonly sensitivity: ScaleArm;
  readonly acceptedFillCount: number;
  readonly acceptedNotionalFen: number;
  readonly acceptedFillsSha256: string;
  readonly wholeLotDifferenceShares: number;
  readonly commissionDifferenceFen: number;
  readonly stampDutyDifferenceFen: number;
  readonly cashUtilisationDifference: number;
  readonly inputHashes: { readonly acceptedJournalSha256: string; readonly gate6SealSha256: string };
  readonly notes: readonly string[];
}

/** The whole-lot quantity of a scaled target. */
function lotQuantity(target: number): number {
  return Math.floor(Math.abs(target) / LOT_SHARES) * LOT_SHARES;
}

/** One arm: the accepted fills, mechanically scaled to one capital. */
function arm(input: ScaleSensitivityInput, capitalFen: number): ScaleArm {
  const ratio = capitalFen / input.baselineCapitalFen;
  let cashFen = capitalFen;
  let minimumCashFen = capitalFen;
  const positions = new Map<string, number>();
  let consideredOrders = 0;
  let filledOrders = 0;
  let roundedToZeroOrders = 0;
  let grossFen = 0;
  let commissionFen = 0;
  let stampDutyFen = 0;
  let lotResidualShares = 0;

  const ordered = [...input.acceptedFills].sort((left, right) => (
    left.date !== right.date ? left.date.localeCompare(right.date)
      : left.side !== right.side ? (left.side === 'sell' ? -1 : 1)
        : left.symbol.localeCompare(right.symbol)
  ));
  for (const fill of ordered) {
    consideredOrders += 1;
    // The scaled target of the SAME accepted fill, on the SAME accepted price.
    const scaledTarget = fill.quantity * ratio;
    let quantity = fill.side === 'buy' ? lotQuantity(scaledTarget) : Math.round(Math.abs(scaledTarget));
    if (fill.side === 'sell') quantity = Math.min(quantity, positions.get(fill.symbol) ?? 0);
    if (fill.side === 'buy') {
      // Replay the accepted fills chronologically. A scaled buy may use only cash
      // released by earlier accepted sells and the arm's own starting capital.
      while (quantity > 0) {
        const cost = tradeCost('buy', quantity, fill.priceFen / 100, 0);
        if (cost.grossFen + cost.commissionFen + cost.stampDutyFen <= cashFen) break;
        quantity -= LOT_SHARES;
      }
    }
    if (quantity <= 0) {
      // The whole-lot rule leaves nothing at this capital: there is NO trade and NO cost.
      roundedToZeroOrders += 1;
      lotResidualShares += Math.abs(Math.round(scaledTarget));
      continue;
    }
    lotResidualShares += Math.abs(Math.round(scaledTarget)) - quantity;
    filledOrders += 1;
    const cost = tradeCost(fill.side, quantity, fill.priceFen / 100, 0);
    if (fill.side === 'buy') {
      cashFen -= cost.grossFen + cost.commissionFen + cost.stampDutyFen;
      positions.set(fill.symbol, (positions.get(fill.symbol) ?? 0) + quantity);
    } else {
      cashFen += cost.grossFen - cost.commissionFen - cost.stampDutyFen;
      positions.set(fill.symbol, Math.max(0, (positions.get(fill.symbol) ?? 0) - quantity));
    }
    if (cashFen < 0) {
      throw new C1TShadowError('C1T_SHADOW_SCALE_SENSITIVITY_REFUSED', 'the chronological scale replay produced negative cash', {
        date: fill.date, symbol: fill.symbol, cashFen,
      });
    }
    minimumCashFen = Math.min(minimumCashFen, cashFen);
    grossFen += cost.grossFen;
    commissionFen += cost.commissionFen;
    stampDutyFen += cost.stampDutyFen;
  }

  return {
    capitalFen,
    consideredOrders,
    filledOrders,
    roundedToZeroOrders,
    grossFen,
    commissionFen,
    stampDutyFen,
    lotResidualShares,
    cashUtilisation: capitalFen === 0 ? 0 : (capitalFen - minimumCashFen) / capitalFen,
  };
}

/**
 * Run the ONE permitted mechanical scale sensitivity.
 *
 * Any capital other than the accepted baseline or the ONE permitted sensitivity is
 * refused: a second capital tier would be a new research arm, not a mechanical replay.
 */
export function runScaleSensitivity(input: ScaleSensitivityInput): ScaleSensitivityDisclosure {
  const acceptedBaselineFen = C1T_HISTORICAL_BASELINE_CNY * 100;
  const acceptedSensitivityFen = C1T_SCALE_SENSITIVITY_CNY * 100;
  if (input.baselineCapitalFen !== acceptedBaselineFen) {
    throw new C1TShadowError('C1T_SHADOW_SCALE_SENSITIVITY_REFUSED', `the baseline capital ${input.baselineCapitalFen} fen is not the accepted ${acceptedBaselineFen} fen`, {
      baselineCapitalFen: input.baselineCapitalFen, accepted: acceptedBaselineFen,
    });
  }
  if (input.acceptedFills.length === 0) {
    throw new C1TShadowError('C1T_SHADOW_SCALE_SENSITIVITY_REFUSED', 'the accepted baseline carries no accepted fill to scale', { fills: 0 });
  }
  if (input.inputHashes.acceptedJournalSha256 !== ACCEPTED_JOURNAL_SHA256
    || input.inputHashes.gate6SealSha256 !== ACCEPTED_GATE6_SEAL_SHA256
    || economicHash(input.acceptedFills) !== ACCEPTED_FILL_SET_SHA256) {
    throw new C1TShadowError('C1T_SHADOW_SCALE_SENSITIVITY_REFUSED', 'the input is not the exact accepted Gate-6 fill set', {
      inputHashes: input.inputHashes,
    });
  }
  for (const fill of input.acceptedFills) {
    if (!Number.isInteger(fill.quantity) || fill.quantity <= 0 || !Number.isInteger(fill.priceFen) || fill.priceFen <= 0
      || fill.notionalFen !== fill.quantity * fill.priceFen) {
      throw new C1TShadowError('C1T_SHADOW_SCALE_SENSITIVITY_REFUSED', 'an accepted fill is not internally consistent', { fill });
    }
  }
  const baseline = arm(input, acceptedBaselineFen);
  const sensitivity = arm(input, acceptedSensitivityFen);
  const acceptedNotionalFen = input.acceptedFills.reduce((sum, fill) => sum + fill.notionalFen, 0);
  const notes = [
    `the accepted ${C1T_HISTORICAL_BASELINE_CNY} CNY baseline is immutable: it is read, never rewritten, and it is not replaced`,
    `this is ONE mechanical ${C1T_SCALE_SENSITIVITY_CNY} CNY replay of the SAME accepted orders, fills, dates, fee rules and thresholds`,
    'the overlay starts from the ACCEPTED FILLS (the quantity changes); it never rebuilds a daily target from the holdings and the close',
    'fills are replayed chronologically with sells before buys; buys are cash-bounded and cash utilisation is peak net cash deployed divided by that arm\'s capital',
    'only an actual simulated fill is charged: a day without a trade costs nothing, and 0 trades means 0 commission',
    'the dividend tax is NOT recomputed here: it needs the accepted lot lineage, which the overlay does not rebuild',
    'the result is descriptive and is never promotion evidence',
  ];
  return {
    baselineCapitalCny: C1T_HISTORICAL_BASELINE_CNY,
    sensitivityCapitalCny: C1T_SCALE_SENSITIVITY_CNY,
    baseline,
    sensitivity,
    acceptedFillCount: input.acceptedFills.length,
    acceptedNotionalFen,
    acceptedFillsSha256: economicHash(input.acceptedFills),
    wholeLotDifferenceShares: sensitivity.lotResidualShares - baseline.lotResidualShares,
    commissionDifferenceFen: sensitivity.commissionFen - baseline.commissionFen,
    stampDutyDifferenceFen: sensitivity.stampDutyFen - baseline.stampDutyFen,
    cashUtilisationDifference: sensitivity.cashUtilisation - baseline.cashUtilisation,
    inputHashes: input.inputHashes,
    notes,
  };
}

/** The canonical bytes of a disclosure, for the candidate evidence. */
export function disclosureBytes(disclosure: ScaleSensitivityDisclosure): string {
  return canonicalJson(disclosure);
}
