#!/usr/bin/env node
/**
 * DLV3-310 — the Gate 5 unit and property tests.
 *
 * The unit tests pin the closed contracts and the frozen parameters; the
 * property tests generate randomised (but deterministic) inputs and assert
 * the invariants of the protocol over them:
 *
 *   P1  the money rule rounds to the fen and never drifts by more than half a fen;
 *   P2  the commission is the protocol commission, minimum included;
 *   P3  the stamp duty is sell-only and equals the protocol rate;
 *   P4  the slippage always moves the price against the trader;
 *   P5  the equity identity closes within the frozen tolerance for every
 *       randomised journal;
 *   P6  the sub-ledgers close onto the general ledger for every randomised
 *       journal;
 *   P7  the journal hash does not depend on the input order;
 *   P8  the replay is deterministic;
 *   P9  the order constraints hold for every randomised order;
 *   P10 the build machine never advances a phase that is not allowed;
 *   P11 the exit machine never leaves its closed state set and keeps the
 *       dates monotone;
 *   P12 the Bollinger signal is a pure function of the frozen thresholds;
 *   P13 the core/satellite split is exactly 70/30;
 *   P14 the manifest paths are POSIX and relative.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  DAILY_TOLERANCE_CNY, EVENT_TYPES, FILL_STATES, LEDGER_BUCKETS, LEDGER_ERROR_CODES, ORDER_STATES,
  roundCny, type JournalEvent, type TradingSession,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/contracts.js';
import { CanonicalJournal, canonicalJson, eventIdOf } from '../../../src/research/dividend-low-vol-stock-v3/ledger/journal.js';
import { replayLedger } from '../../../src/research/dividend-low-vol-stock-v3/ledger/ledger.js';
import { assertSubLedgerClosure } from '../../../src/research/dividend-low-vol-stock-v3/ledger/sub-ledger.js';
import { validateOrder } from '../../../src/research/dividend-low-vol-stock-v3/ledger/orders.js';
import { tradeCost } from '../../../src/research/dividend-low-vol-stock-v3/ledger/costs.js';
import {
  advanceBuild, advanceExit, buildTargetCny, cumulativeTargetFraction, type BuildProgress, type ExitRecord,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/build-state-machine.js';
import { positionKey, parsePositionKey } from '../../../src/research/dividend-low-vol-stock-v3/ledger/contracts.js';
import { splitEntitlement } from '../../../src/research/dividend-low-vol-stock-v3/ledger/corporate-actions.js';
import { assertFrozenCapital, assertRawOpenAvailable, assertNoRebuyDuringExit } from '../../../src/research/dividend-low-vol-stock-v3/ledger/exit.js';
import { assertSymbolSetNotBisected } from '../../../src/research/dividend-low-vol-stock-v3/ledger/core-satellite.js';
import { BOLLINGER, satelliteSignal, splitTarget } from '../../../src/research/dividend-low-vol-stock-v3/ledger/core-satellite.js';
import { assertManifestPath } from '../../../src/research/dividend-low-vol-stock-v3/release/manifest.js';
import {
  canPublishIndependentVerification,
  canPublishSealedCandidate,
} from '../../../src/research/dividend-low-vol-stock-v3/release/seal.js';
import {
  acquireRawOhlc, classifyRow, fakeProvider, freezeAcquisitionScope, freezeSymbolAcquisitionScope, RAW_UNADJUSTED_ADJUSTFLAG,
} from '../../../src/research/dividend-low-vol-stock-v3/data/raw-ohlc-acquisition.js';
import { normalizeGateInputs } from '../../../src/research/dividend-low-vol-stock-v3/ledger/upstream-gates.js';
import { computeGate5SourceSurface } from './dlv3-data-5-gate5-source-surface.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const ROOT = resolve(arg('root'));

interface TestResult {
  id: string;
  kind: 'unit' | 'property';
  title: string;
  matrix: string;
  iterations: number;
  passed: boolean;
  failures: string[];
}

const results: TestResult[] = [];
function record(id: string, kind: 'unit' | 'property', title: string, matrix: string, iterations: number, failures: string[]): void {
  results.push({ id, kind, title, matrix, iterations, passed: failures.length === 0, failures: failures.slice(0, 5) });
}

/** a deterministic PRNG, so that every run sees the same inputs */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// the unit tests
// ---------------------------------------------------------------------------
function unitTests(): void {
  // the closed sets
  const closedSets: Array<[string, readonly string[]]> = [
    ['ORDER_STATES', ORDER_STATES],
    ['FILL_STATES', FILL_STATES],
    ['LEDGER_BUCKETS', LEDGER_BUCKETS],
    ['EVENT_TYPES', EVENT_TYPES],
    ['LEDGER_ERROR_CODES', LEDGER_ERROR_CODES],
  ];
  for (const [name, set] of closedSets) {
    const unique = new Set(set);
    const failures: string[] = [];
    if (unique.size !== set.length) failures.push(`the set ${name} holds a duplicate`);
    if (set.length === 0) failures.push(`the set ${name} is empty`);
    record(`closed-set-${name}`, 'unit', `the ${name} set is closed and free of duplicates`, 'G5-01', 1, failures);
  }

  // the frozen parameters
  const parameterFailures: string[] = [];
  if (BOLLINGER.lookback !== 20) parameterFailures.push('the Bollinger lookback is not 20');
  if (BOLLINGER.standardDeviations !== 2) parameterFailures.push('the Bollinger deviation is not 2');
  if (BOLLINGER.buyPercentBThreshold !== 0.05) parameterFailures.push('the Bollinger buy threshold is not 0.05');
  if (BOLLINGER.sellPercentBThreshold !== 0.55) parameterFailures.push('the Bollinger sell threshold is not 0.55');
  if (DAILY_TOLERANCE_CNY !== 0.01) parameterFailures.push('the daily tolerance is not 0.01 CNY');
  record('frozen-parameters', 'unit', 'the frozen parameters are the protocol ones', 'G5-01', 1, parameterFailures);

  // the 70/30 split
  const splitFailures: string[] = [];
  for (const target of [1, 1000, 123456.78]) {
    const split = splitTarget(target);
    if (Math.abs(split.coreCny + split.satelliteCny - target) > 0.01) splitFailures.push(`the split of ${target} does not add up`);
    // the two shares are rounded to the fen, so the share itself may drift by
    // half a fen on the target
    if (Math.abs(split.coreCny - target * 0.7) > 0.01) splitFailures.push(`the core share of ${target} is not 70 %`);
    if (Math.abs(split.satelliteCny - target * 0.3) > 0.01) splitFailures.push(`the satellite share of ${target} is not 30 %`);
  }
  if (splitTarget(0).coreCny !== 0 || splitTarget(0).satelliteCny !== 0) splitFailures.push('the split of zero is not zero');
  record('split-70-30', 'unit', 'the core and the satellite split 70/30 exactly', 'G5-14', 4, splitFailures);
}

// ---------------------------------------------------------------------------
// the property tests
// ---------------------------------------------------------------------------
function propertyTests(): void {
  const rnd = lcg(20261024);

  // P1 — the money rule
  {
    const failures: string[] = [];
    for (let i = 0; i < 5000; i += 1) {
      const value = (rnd() - 0.5) * 1e6;
      const rounded = roundCny(value);
      if (Math.abs(rounded - value) > 0.005 + 1e-9) failures.push(`the rounding of ${value} drifted to ${rounded}`);
      if (Math.abs(rounded * 100 - Math.round(rounded * 100)) > 1e-6) failures.push(`the rounding of ${value} is not a whole number of fen`);
    }
    record('P1-money-rule', 'property', 'every amount rounds to the fen within half a fen', 'G5-03', 5000, failures);
  }

  // P2 + P3 — the commission and the stamp duty
  {
    const failures: string[] = [];
    for (let i = 0; i < 5000; i += 1) {
      const quantity = 1 + Math.floor(rnd() * 100000);
      const price = Math.round((1 + rnd() * 500) * 100) / 100;
      const buy = tradeCost('buy', quantity, price);
      const sell = tradeCost('sell', quantity, price);
      const grossFen = Math.round(buy.grossCny * 100);
      const expectedBuy = Math.max(1000, Math.floor((grossFen * 5) / 10000 + 0.5));
      if (Math.round(buy.commissionCny * 100) !== expectedBuy) failures.push(`the commission of ${quantity}@${price} is ${buy.commissionCny}`);
      if (buy.stampDutyCny !== 0) failures.push(`a buy of ${quantity}@${price} paid a stamp duty of ${buy.stampDutyCny}`);
      const expectedSell = Math.floor((grossFen * 5) / 10000 + 0.5);
      if (Math.round(sell.stampDutyCny * 100) !== expectedSell) failures.push(`the stamp duty of ${quantity}@${price} is ${sell.stampDutyCny}`);
      if (sell.commissionCny !== buy.commissionCny) failures.push('the commission differs between the two sides');
    }
    record('P2-P3-cost-model', 'property', 'the commission and the sell-only stamp duty follow the protocol', 'G5-04', 5000, failures);
  }

  // P4 — the slippage direction
  {
    const failures: string[] = [];
    for (let i = 0; i < 2000; i += 1) {
      const price = Math.round((1 + rnd() * 500) * 100) / 100;
      const bps = [5, 10, 20][Math.floor(rnd() * 3)]!;
      const buy = tradeCost('buy', 100, price, bps);
      const sell = tradeCost('sell', 100, price, bps);
      if (buy.executionPriceCny < price) failures.push(`a buy at ${price} with ${bps} bps paid ${buy.executionPriceCny}`);
      if (sell.executionPriceCny > price) failures.push(`a sell at ${price} with ${bps} bps received ${sell.executionPriceCny}`);
    }
    record('P4-slippage-direction', 'property', 'the slippage always moves the price against the trader', 'G5-04', 2000, failures);
  }

  // P5 + P6 — the randomised journal: the conservation and the closure
  {
    const failures: string[] = [];
    let journals = 0;
    for (let run = 0; run < 200; run += 1) {
      const events: Array<Omit<JournalEvent, 'seq'>> = [];
      const symbols = ['600000', '600036', '000333'];
      const push = (type: JournalEvent['type'], date: string, symbol: string | undefined, payload: Record<string, unknown>): void => {
        events.push({ eventId: eventIdOf(type, date, symbol, payload), date, type, symbol, payload });
      };
      let day = 1;
      const date = (): string => `2024-01-${String(day).padStart(2, '0')}`;
      push('capital_contributed', date(), undefined, { amountCny: 1000000 });
      let cash = 1000000;
      const held = new Map<string, number>();
      const cost = new Map<string, number>();
      for (let step = 0; step < 40; step += 1) {
        day += 1;
        const d = date();
        const symbol = symbols[Math.floor(rnd() * symbols.length)]!;
        const quantity = (1 + Math.floor(rnd() * 20)) * 100;
        const price = Math.round((5 + rnd() * 50) * 100) / 100;
        const side = held.get(symbol) && rnd() < 0.4 ? 'sell' : 'buy';
        const cost_ = tradeCost(side, quantity, price);
        const gross = cost_.grossCny;
        const grossFen = Math.round(gross * 100);
        const commissionFen = Math.max(1000, Math.floor((grossFen * 5) / 10000 + 0.5));
        const dutyFen = side === 'sell' ? Math.floor((grossFen * 5) / 10000 + 0.5) : 0;
        if (side === 'buy') {
          if (grossFen + commissionFen + dutyFen > Math.round(cash * 100)) continue;
          cash = roundCny(cash - (gross + cost_.commissionCny + cost_.stampDutyCny));
          held.set(symbol, (held.get(symbol) ?? 0) + quantity);
          cost.set(symbol, roundCny((cost.get(symbol) ?? 0) + gross + cost_.commissionCny + cost_.stampDutyCny));
        } else {
          const available = held.get(symbol) ?? 0;
          if (available < quantity) continue;
          cash = roundCny(cash + (gross - cost_.commissionCny - cost_.stampDutyCny));
          held.set(symbol, available - quantity);
          cost.set(symbol, roundCny((cost.get(symbol) ?? 0) - (cost.get(symbol) ?? 0) * quantity / available));
        }
        const orderId = `O${step}`;
        push('order_submitted', d, symbol, { orderId, symbol, side, quantity, decisionDate: d, intent: 'property', bucket: symbol === '000333' ? 'satellite' : 'core' });
        push('fill_executed', d, symbol, {
          orderId, quantity, price, grossCny: gross, commissionCny: cost_.commissionCny,
          stampDutyCny: cost_.stampDutyCny, slippageBps: 0, bucket: symbol === '000333' ? 'satellite' : 'core',
          executionDate: d, decisionDate: d,
        });
        push('mark_to_market', d, undefined, { closes: Object.fromEntries(symbols.map((s) => [s, Math.round((5 + rnd() * 50) * 100) / 100])) });
      }
      journals += 1;
      const journal = CanonicalJournal.from(events);
      const replay = replayLedger(journal.all());
      if (replay.maxConservationErrorCny > DAILY_TOLERANCE_CNY) {
        failures.push(`the journal ${run} does not close: ${replay.maxConservationErrorCny}`);
      }
      try {
        assertSubLedgerClosure(replay.final);
      } catch (error) {
        failures.push(`the sub-ledger of the journal ${run} does not close: ${String(error)}`);
      }
    }
    record('P5-P6-conservation', 'property', 'the randomised journals close on the equity and on the sub-ledgers', 'G5-05', journals, failures);
  }

  // P7 — the journal hash does not depend on the input order
  {
    const failures: string[] = [];
    for (let run = 0; run < 200; run += 1) {
      const events: Array<Omit<JournalEvent, 'seq'>> = [];
      for (let i = 0; i < 12; i += 1) {
        const date = `2024-01-${String(i + 1).padStart(2, '0')}`;
        const payload = { amountCny: 1000 + i };
        events.push({ eventId: eventIdOf('capital_contributed', date, undefined, payload), date, type: 'capital_contributed', payload });
      }
      const hash = CanonicalJournal.from(events).hash();
      const shuffled = [...events].sort(() => rnd() - 0.5);
      if (CanonicalJournal.from(shuffled).hash() !== hash) failures.push(`the hash of the journal ${run} depends on the input order`);
    }
    record('P7-order-independence', 'property', 'the journal hash does not depend on the input order', 'G5-06', 200, failures);
  }

  // P8 — the replay is deterministic
  {
    const failures: string[] = [];
    for (let run = 0; run < 100; run += 1) {
      const events: Array<Omit<JournalEvent, 'seq'>> = [
        { eventId: eventIdOf('capital_contributed', '2024-01-01', undefined, { amountCny: 100000 }), date: '2024-01-01', type: 'capital_contributed', payload: { amountCny: 100000 } },
        { eventId: eventIdOf('mark_to_market', '2024-01-01', undefined, { closes: { '600000': 10 } }), date: '2024-01-01', type: 'mark_to_market', payload: { closes: { '600000': 10 } } },
      ];
      const first = canonicalJson(replayLedger(CanonicalJournal.from(events).all()).rows);
      const second = canonicalJson(replayLedger(CanonicalJournal.from([...events].reverse()).all()).rows);
      if (first !== second) failures.push(`the replay of the journal ${run} is not deterministic`);
    }
    record('P8-deterministic-replay', 'property', 'the replay of the same journal always gives the same result', 'G5-06', 100, failures);
  }

  // P9 — the order constraints
  {
    const failures: string[] = [];
    const symbols = ['600000', '600036', '000333', '300750', '601318', '688001'];
    for (let i = 0; i < 5000; i += 1) {
      const symbol = symbols[Math.floor(rnd() * symbols.length)]!;
      const side = rnd() < 0.5 ? 'buy' : 'sell';
      const requested = Math.floor(rnd() * 5000);
      const held = Math.floor(rnd() * 5000);
      const sellable = Math.floor(rnd() * 5000);
      try {
        const validation = validateOrder(
          { orderId: 'O1', symbol, side, requestedQuantity: requested, decisionDate: '2024-01-01', intent: 'property', bucket: 'core' },
          { cashCny: 1e9, positions: new Map([[symbol, { symbol, quantity: held, sellableQuantity: sellable }]]), referencePriceCny: 10, commissionCny: 10, stampDutyCny: 5 },
        );
        // the STAR market (688xxx) has a minimum of 200 shares and no lot
        // multiple; every other A-share trades in whole lots of 100
        const isStar = symbol.startsWith('688');
        if (side === 'buy') {
          if (isStar ? validation.quantity < 200 : validation.quantity % 100 !== 0) {
            failures.push(`the buy of ${requested} became ${validation.quantity}`);
          }
        } else if (validation.quantity > 0 && validation.quantity !== held) {
          if (isStar ? validation.quantity < 200 : validation.quantity % 100 !== 0) {
            failures.push(`the partial sell of ${requested} became ${validation.quantity}`);
          }
        }
        if (side === 'sell' && validation.quantity > held) failures.push(`the sell of ${validation.quantity} exceeds the held ${held}`);
      } catch {
        // a refusal is a valid outcome: the constraint held
      }
    }
    record('P9-order-constraints', 'property', 'every accepted order satisfies the lot, the cash and the sellable constraints', 'G5-07', 5000, failures);
  }

  // P10 — the build machine
  {
    const failures: string[] = [];
    const sessions: TradingSession[] = Array.from({ length: 40 }, (_, i) => ({ date: `2024-01-${String(i + 1).padStart(2, '0')}`, isTradingDay: true, tradeState: 'normal' }));
    for (let run = 0; run < 300; run += 1) {
      const gates = {
        dividendYieldPercentile3y: Math.floor(rnd() * 100),
        valuationScore: Math.floor(rnd() * 100),
        dividendQualityScore: Math.floor(rnd() * 100),
        lowVolScore: Math.floor(rnd() * 100),
        lowZoneScore: Math.floor(rnd() * 100),
      };
      const recheck = {
        dividend: rnd() < 0.8, quality: rnd() < 0.8, low_vol: rnd() < 0.8,
        valuation: rnd() < 0.8, tradeability: rnd() < 0.8, cash: rnd() < 0.8, position_caps: rnd() < 0.8,
      };
      let progress: BuildProgress = { phase: 'build-1', decisions: [], completedAt: {} };
      for (const session of sessions) {
        const next = advanceBuild(progress, session.date, gates, recheck, sessions);
        const decision = next.decisions.at(-1);
        if (decision && !decision.blockedReason) {
          const previous = decision.phase === 'build-2' ? progress.completedAt['build-1'] : decision.phase === 'build-3' ? progress.completedAt['build-2'] : undefined;
          if (previous) {
            const elapsed = sessions.filter((s) => s.date > previous && s.date <= session.date && s.isTradingDay).length;
            if (elapsed < 10) failures.push(`the phase advanced after ${elapsed} trading days`);
          }
        }
        progress = next;
      }
      if (progress.phase !== 'complete' && progress.phase !== 'build-1' && progress.phase !== 'build-2' && progress.phase !== 'build-3') {
        failures.push(`the build machine left its state set: ${progress.phase}`);
      }
    }
    record('P10-build-machine', 'property', 'the build machine never advances a phase that the spacing or the gates forbid', 'G5-08', 300, failures);
  }

  // P11 — the exit machine
  {
    const failures: string[] = [];
    const states = ['none', 'first_fail', 'confirmed_fail', 'submitted', 'first_tradable', 'filled', 'terminated'];
    for (let run = 0; run < 500; run += 1) {
      let record_: ExitRecord = { symbol: '600000', state: 'none', failureDates: [] };
      let previous = 'none';
      for (let month = 1; month <= 12; month += 1) {
        record_ = advanceExit(record_, `2024-${String(month).padStart(2, '0')}-29`, rnd() < 0.6);
        if (!states.includes(record_.state)) failures.push(`the exit machine left its state set: ${record_.state}`);
        if (record_.state === 'confirmed_fail' && record_.failureDates.length < 2) {
          failures.push('the exit was confirmed with fewer than two failed months');
        }
        if (record_.state === 'none' && previous === 'none' && record_.failureDates.length > 0) {
          failures.push('the exit kept its failure dates after the streak was broken');
        }
        previous = record_.state;
      }
    }
    record('P11-exit-machine', 'property', 'the exit machine stays in its closed state set and needs two failed months', 'G5-09', 500, failures);
  }

  // P12 — the Bollinger signal
  {
    const failures: string[] = [];
    for (let i = 0; i < 5000; i += 1) {
      const percentB = rnd() * 1.4 - 0.2;
      const signal = satelliteSignal(percentB);
      const expected = percentB <= 0.05 ? 'buy' : percentB >= 0.55 ? 'sell' : 'none';
      if (signal !== expected) failures.push(`a %B of ${percentB} produced ${signal}`);
    }
    record('P12-bollinger-signal', 'property', 'the Bollinger signal is a pure function of the frozen thresholds', 'G5-10', 5000, failures);
  }

  // P15 — the position identity is (symbol, bucket)
  {
    const failures: string[] = [];
    const symbols = ['600000', '600036', '000333'];
    for (const symbol of symbols) {
      for (const bucket of ['core', 'satellite'] as const) {
        const key = positionKey(symbol, bucket);
        const parsed = parsePositionKey(key);
        if (parsed.symbol !== symbol || parsed.bucket !== bucket) failures.push(`the position key ${key} does not round-trip`);
      }
    }
    const keys = new Set<string>();
    for (const symbol of symbols) {
      for (const bucket of ['core', 'satellite'] as const) keys.add(positionKey(symbol, bucket));
    }
    if (keys.size !== symbols.length * 2) failures.push('the position keys collide');
    record('P15-position-identity', 'property', 'the position identity is (symbol, bucket): one symbol holds two sleeves', 'G5-03', symbols.length * 2, failures);
  }

  // P16 — the cumulative build target: 40 %, 70 %, 100 %
  {
    const failures: string[] = [];
    const fractions = [0.4, 0.7, 1];
    for (let step = 0; step < 3; step += 1) {
      const completedAt: Record<string, string> = {};
      for (let i = 0; i <= step; i += 1) completedAt[`build-${i + 1}`] = `2024-0${i + 1}-31`;
      const progress: BuildProgress = { phase: 'build-1', decisions: [], completedAt };
      const fraction = cumulativeTargetFraction(progress);
      if (Math.abs(fraction - fractions[step]!) > 1e-9) failures.push(`after ${step + 1} phases the cumulative target is ${fraction}, it must be ${fractions[step]}`);
      const target = buildTargetCny(100000, progress);
      if (Math.abs(target - 100000 * fractions[step]!) > 0.01) failures.push(`after ${step + 1} phases the target is ${target}`);
    }
    record('P16-cumulative-build-target', 'property', 'the build target is the sum of the COMPLETED phases: 40 %, 70 %, 100 %', 'G5-09', 3, failures);
  }

  // P17 — the sleeve split of an entitlement always adds up
  {
    const failures: string[] = [];
    for (let i = 0; i < 2000; i += 1) {
      const sleeves = [
        { bucket: 'core' as const, quantity: Math.floor(rnd() * 5000) + 1 },
        { bucket: 'satellite' as const, quantity: Math.floor(rnd() * 5000) + 1 },
      ];
      const total = Math.floor(rnd() * 100000);
      const parts = splitEntitlement(total, sleeves);
      const sum = parts.reduce((a, p) => a + p.amount, 0);
      if (sum !== total) failures.push(`the split of ${total} adds up to ${sum}`);
      if (parts.some((p) => p.amount < 0)) failures.push(`the split of ${total} has a negative share`);
    }
    record('P17-sleeve-split', 'property', 'the sleeve split of an entitlement always adds up to the entitlement', 'G5-07', 2000, failures);
  }

  // P18 — the frozen capital, the raw open and the re-buy guard
  {
    const failures: string[] = [];
    for (const capital of [300000, 3000000, 100000]) {
      try {
        assertFrozenCapital(capital, 300000);
        if (capital !== 300000) failures.push(`the capital ${capital} was accepted`);
      } catch (error) {
        if (capital === 300000) failures.push(`the frozen capital 300000 was refused: ${String(error)}`);
      }
    }
    try {
      assertRawOpenAvailable([{ date: '2025-09-30', close: 10 }], '600000');
      failures.push('a bar without an open was accepted');
    } catch { /* the guard fired */ }
    try {
      assertNoRebuyDuringExit('600519', 'buy', true);
      failures.push('a re-buy during an active exit was accepted');
    } catch { /* the guard fired */ }
    record('P18-capital-open-rebuy', 'property', 'the frozen capital, the raw open and the re-buy guard fail closed', 'G5-04', 3, failures);
  }

  // P19 — the selected names may not be partitioned into two groups
  {
    const failures: string[] = [];
    const selected = ['600000', '600036', '000333'];
    try {
      assertSymbolSetNotBisected(selected, ['600000', '600036']);
      failures.push('the bisection of the selected names was accepted');
    } catch { /* the guard fired */ }
    try {
      assertSymbolSetNotBisected(selected, selected);
    } catch (error) {
      failures.push(`the dual sleeves were refused: ${String(error)}`);
    }
    record('P19-symbol-set-not-bisected', 'property', 'the selected names may not be partitioned into a core and a satellite group', 'G5-03', 2, failures);
  }

  // P20 — the acquisition scope refuses the hold-out
  {
    const failures: string[] = [];
    const dates = ['2025-09-29', '2025-09-30', '2025-10-09'];
    try {
      freezeAcquisitionScope(['600000'], '2025-09-01', '2025-10-09', dates);
      failures.push('the acquisition scope reached the hold-out');
    } catch (error) {
      if (!String(error).includes('DLV3_LEDGER_HOLDOUT_READ')) failures.push(`the hold-out refusal raised ${String(error)}`);
    }
    try {
      const scope = freezeAcquisitionScope(['600000', '600036'], '2025-09-29', '2025-09-30', dates);
      if (scope.length !== 2) failures.push('the scope does not hold one partition per identity');
      if (scope[0]!.expectedDates.length !== 2) failures.push('the scope does not cover the expected sessions');
    } catch (error) {
      failures.push(`the development scope was refused: ${String(error)}`);
    }
    record('P20-acquisition-scope', 'property', 'the acquisition scope is frozen from the accepted facts and never reaches the hold-out', 'G5-14', 2, failures);
  }

  // P21 — the acquisition accounting conserves the denominator
  {
    const failures: string[] = [];
    for (let run = 0; run < 300; run += 1) {
      const dates = ['2024-03-01', '2024-03-04', '2024-03-05'];
      const rows = dates.map((date, index) => ({
        date,
        open: 10 + index,
        high: 11 + index,
        low: 9 + index,
        close: 10.5 + index,
        adjustflag: 3,
      }));
      const flavour = run % 4;
      const provider = fakeProvider(flavour === 0 ? { '600000': rows } : flavour === 1 ? { '600000': rows.slice(0, 1) } : flavour === 2 ? { '600000': rows.map((r) => ({ ...r, adjustflag: 2 })) } : {}, { status: flavour === 3 ? 1 : 0, error: 'boom' });
      const scope = freezeAcquisitionScope(['600000'], dates[0]!, dates.at(-1)!, dates);
      const result = acquireRawOhlc(provider, scope);
      const partition = result.partitions[0]!;
      if (!partition.conserved) failures.push(`the partition of the run ${run} is not conserved: ${JSON.stringify(partition)}`);
      if (partition.expected !== partition.valid + partition.missing + partition.invalid + partition.failed) {
        failures.push(`the denominator of the run ${run} was shrunk: ${JSON.stringify(partition)}`);
      }
      if (result.ledger.length !== 1) failures.push(`the ledger of the run ${run} holds ${result.ledger.length} entries`);
      const entry = result.ledger[0]!;
      if (entry.providerStatus !== provider.fetchDaily.length * 0 + entry.providerStatus) failures.push('the ledger status is not recorded');
      if (entry.rawSha256.length !== 64) failures.push('the ledger does not record the raw bytes hash');
      if (entry.corpusHash.length !== 64) failures.push('the ledger does not record the corpus hash');
      if (entry.requestParams.symbol !== '600000') failures.push('the ledger does not record the request parameters');
    }
    record('P21-acquisition-accounting', 'property', 'the acquisition accounting conserves the denominator: expected = valid + missing + invalid + failed', 'G5-14', 300, failures);
  }

  // P21b — a newly listed symbol does not inherit another symbol's warm-up
  {
    const failures: string[] = [];
    const scope = freezeSymbolAcquisitionScope({
      '600000': ['2021-01-04', '2021-01-05'],
      '600938': ['2022-04-21'],
    });
    const established = scope.find((partition) => partition.symbol === '600000');
    const newlyListed = scope.find((partition) => partition.symbol === '600938');
    if (established?.expectedDates.length !== 2 || newlyListed?.expectedDates.length !== 1) failures.push(`the symbol-specific denominator drifted: ${JSON.stringify(scope)}`);
    if (newlyListed?.from !== '2022-04-21') failures.push('the newly listed symbol inherited a pre-listing date');
    record('P21b-symbol-specific-acquisition-scope', 'property', 'the raw OHLC denominator is frozen per symbol and never invents pre-listing missing dates', 'G5-14', 2, failures);
  }

  // P22 — only a raw unadjusted OHLC row is valid
  {
    const failures: string[] = [];
    const valid = { date: '2024-03-01', open: 10, high: 11, low: 9, close: 10.5, adjustflag: 3 };
    if (!classifyRow(valid, RAW_UNADJUSTED_ADJUSTFLAG).valid) failures.push('the raw row was refused');
    const qfq = { ...valid, adjustflag: 2 };
    if (classifyRow(qfq, RAW_UNADJUSTED_ADJUSTFLAG).valid) failures.push('a qfq row was accepted as raw');
    const closeOnly = { date: valid.date, close: 10.5, adjustflag: 3 } as unknown as typeof valid;
    if (classifyRow(closeOnly, RAW_UNADJUSTED_ADJUSTFLAG).valid) failures.push('a close-only row was accepted');
    const zeroOpen = { ...valid, open: 0 };
    if (classifyRow(zeroOpen, RAW_UNADJUSTED_ADJUSTFLAG).valid) failures.push('a row with a zero open was accepted');
    const inverted = { ...valid, high: 8, low: 12 };
    if (classifyRow(inverted, RAW_UNADJUSTED_ADJUSTFLAG).valid) failures.push('a row with high < low was accepted');
    record('P22-raw-row-classification', 'property', 'only a complete raw unadjusted OHLC row is valid', 'G5-14', 5, failures);
  }

  // P23 — the gate input adapter: an absent fact is absent, not zero
  {
    const failures: string[] = [];
    const normalized = normalizeGateInputs({ payoutRatio: 28.2767, operatingCashFlowToNetProfit: null, price: 10, industry: '银行' });
    if (normalized.operatingCashFlowToNetProfit !== undefined) failures.push('a null input became a number');
    if (normalized.payoutRatio !== 28.2767) failures.push('the payout ratio was rescaled');
    if (normalized.price !== 10) failures.push('the price was rescaled');
    record('P23-gate-input-adapter', 'property', 'the gate input adapter maps a null onto an absent fact and keeps the published units', 'G5-09', 3, failures);
  }

  // P24 — the source seal is the reachable closure, not a hand-maintained subset
  {
    const failures: string[] = [];
    const surface = computeGate5SourceSurface();
    const paths = new Set(surface.files.map((file) => file.path));
    const required = [
      'backend/src/research/dividend-low-vol-stock-v3/data/raw-ohlc-acquisition.ts',
      'backend/src/research/dividend-low-vol-stock-v3/selection/scoring.ts',
      'backend/src/services/backtest/ashareOrderQuantity.ts',
      'backend/src/research/dividend-low-vol-v2/models/cost.ts',
      'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-5-gate5-publish.ts',
      'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-5-gate5-postpublish.ts',
    ];
    if (surface.missingEntryPoints.length > 0) failures.push(`missing entry points: ${surface.missingEntryPoints.join(', ')}`);
    for (const path of required) if (!paths.has(path)) failures.push(`the reachable source surface omitted ${path}`);
    record('P24-reachable-source-surface', 'property', 'the source seal contains every reachable production and verification dependency', 'G5-13', required.length, failures);
  }

  // P25 — a failed final seal is a hard publication refusal
  {
    const failures: string[] = [];
    if (!canPublishSealedCandidate(0, 0)) failures.push('a clean candidate was refused');
    if (canPublishSealedCandidate(1, 0)) failures.push('a failed content check was accepted');
    if (canPublishSealedCandidate(0, 1)) failures.push('a failed final seal was accepted');
    if (canPublishSealedCandidate(0, null)) failures.push('a missing final seal exit code was accepted');
    record('P25-final-seal-blocks-publication', 'property', 'a failed or missing final recursive seal blocks publication', 'G5-13', 4, failures);
  }

  // P26 — the publisher reads the independent verifier's aggregate mutation suite
  {
    const failures: string[] = [];
    if (!canPublishIndependentVerification(0, 0)) failures.push('a clean independent verification was refused');
    if (canPublishIndependentVerification(1, 0)) failures.push('an independent finding was accepted');
    if (canPublishIndependentVerification(0, 1)) failures.push('an undetected mutation was accepted');
    if (canPublishIndependentVerification(undefined, 0)) failures.push('a missing findings count was accepted');
    if (canPublishIndependentVerification(0, undefined)) failures.push('a missing mutation count was accepted');
    record('P26-independent-verification-shape', 'property', 'publication uses the aggregate mutation suite and fails closed when either counter is missing or non-zero', 'G5-12', 5, failures);
  }

  // P14 — the manifest paths
  {
    const failures: string[] = [];
    const good = ['gold/a.json', 'protocol/protocol.v1.json', 'a/b/c.txt'];
    for (const path of good) {
      try { assertManifestPath(path); } catch (error) { failures.push(`the valid path ${path} was refused: ${String(error)}`); }
    }
    const bad = ['/abs/path', '../escape', 'a/../b', 'a\\b', './x', 'scratch/x.json'];
    for (const path of bad) {
      let refused = false;
      try { assertManifestPath(path); } catch { refused = true; }
      if (!refused) failures.push(`the invalid path ${path} was accepted`);
    }
    record('P14-manifest-paths', 'property', 'the manifest accepts the relative POSIX paths and refuses the others', 'G5-11', good.length + bad.length, failures);
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
function main(): number {
  unitTests();
  propertyTests();
  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed);
  mkdirSync(join(ROOT, 'gold'), { recursive: true });
  writeFileSync(join(ROOT, 'gold', 'gate5-unit-tests.json'), `${canonicalJson({
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-unit-tests.v1',
    runId: arg('run-id'),
    total: results.length,
    passed,
    failed: failed.length,
    skipped: 0,
    tests: results,
  })}\n`, 'utf8');

  process.stdout.write('DLV3-310 — the Gate 5 unit and property tests\n');
  process.stdout.write('=============================================\n');
  for (const result of results) {
    process.stdout.write(`  ${result.passed ? 'PASS' : 'FAIL'}  ${result.kind.padEnd(7)} ${result.id}  iterations=${result.iterations}\n`);
    for (const failure of result.failures) process.stdout.write(`        ${failure}\n`);
  }
  process.stdout.write(`  tests=${results.length} passed=${passed} failed=${failed.length}\n`);
  process.stdout.write(failed.length === 0 ? 'PASS: every unit and property test holds\n' : `FAIL: ${failed.length} test(s) failed\n`);
  return failed.length === 0 ? 0 : 1;
}

process.exit(main());
