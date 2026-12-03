import { assertC1TPlanBounds } from '../plan.js';
import type { C1TPlan } from '../contracts.js';
import type { JournalEvent, TradeState } from '../../ledger/contracts.js';
import { eventIdOf } from '../../ledger/journal.js';
import { replayP4Ledger } from '../../ledger/p4-ledger.js';
import { replayFrozenC1TDecision } from './frozen-selector.js';
import { runHistoricalExecution } from './execution.js';

const DECISION = '2025-12-31';
const EFFECTIVE = '2026-01-05';
const INITIAL_CASH_FEN = 10_000_000;

export interface OpeningEvidence {
  date: string;
  basis: 'raw_unadjusted';
  openFen: number | null;
  closeFen: number;
  state: TradeState;
  actionCoverage: 'valid' | 'valid_empty';
}

/** First day only: the protocol starts with no holdings, pending orders or
 * receivables. Opening purchases do not inherit entitlement at that open.
 * Every input must have completed its external admission before this call.
 */
export function executeFirstOpeningSlice(plan: C1TPlan, effectiveDate: string, quotes: ReadonlyMap<string, OpeningEvidence>) {
  if (plan.decisionAt !== DECISION || effectiveDate !== EFFECTIVE) throw new Error('C1T_OPENING_SLICE_CLOCK');
  assertC1TPlanBounds(plan);
  const symbols = plan.targets.map(row => row.symbol);
  if (new Set(symbols).size !== symbols.length || quotes.size !== symbols.length ||
      symbols.some(symbol => !quotes.has(symbol))) throw new Error('C1T_OPENING_SLICE_QUOTE_EXACT_SET');
  const opensFen: Record<string, number> = {};
  const closesFen: Record<string, number> = {};
  const stateBySymbol = new Map<string, TradeState>();
  for (const symbol of symbols) {
    const quote = quotes.get(symbol)!;
    if (quote.date !== effectiveDate || quote.basis !== 'raw_unadjusted' ||
        (quote.actionCoverage !== 'valid' && quote.actionCoverage !== 'valid_empty') ||
        !Number.isSafeInteger(quote.closeFen) || quote.closeFen <= 0) {
      throw new Error(`C1T_OPENING_SLICE_QUOTE_INVALID:${symbol}`);
    }
    if (quote.openFen === null || !Number.isSafeInteger(quote.openFen) || quote.openFen <= 0) {
      throw new Error(`C1T_OPENING_SLICE_OPEN_UNAVAILABLE:${symbol}`);
    }
    opensFen[symbol] = quote.openFen;
    closesFen[symbol] = quote.closeFen;
    stateBySymbol.set(symbol, quote.state);
  }
  const execution = runHistoricalExecution({
    revisionId: plan.planHash, tradingDate: effectiveDate, decisionDate: plan.decisionAt,
    session: { date: effectiveDate, isTradingDay: true }, stateBySymbol, opensFen, closesFen,
    cashFen: INITIAL_CASH_FEN, positions: new Map(), pending: [], firstSequence: 1,
    targets: new Map(plan.targets.map(row => [row.symbol, row.weight])),
  });
  const capital = { amountFen: INITIAL_CASH_FEN };
  const mark = { closesFen };
  const events: JournalEvent[] = [
    { eventId: eventIdOf('capital_contributed', DECISION, undefined, capital), seq: 1,
      date: DECISION, type: 'capital_contributed', payload: capital },
    ...execution.events,
    { eventId: eventIdOf('mark_to_market', EFFECTIVE, undefined, mark), seq: execution.events.length + 2,
      date: EFFECTIVE, type: 'mark_to_market', payload: mark },
  ];
  const ledger = replayP4Ledger(events);
  const close = ledger.rows.at(-1);
  if (!close || close.date !== EFFECTIVE || close.cashFen !== execution.cashFen ||
      close.dividendReceivableFen !== 0 || ledger.maxConservationErrorFen !== 0) {
    throw new Error('C1T_OPENING_SLICE_LEDGER_MISMATCH');
  }
  return { execution, events, close };
}

export function replayFirstQualificationSlice(input: Omit<Parameters<typeof replayFrozenC1TDecision>[0], 'positions'>,
  effectiveDate: string, quotes: ReadonlyMap<string, OpeningEvidence>) {
  if (input.decisionAt !== DECISION || effectiveDate !== EFFECTIVE) throw new Error('C1T_OPENING_SLICE_CLOCK');
  const selection = replayFrozenC1TDecision({ ...input, positions: [] });
  return { selection, opening: executeFirstOpeningSlice(selection.plan, effectiveDate, quotes) };
}
