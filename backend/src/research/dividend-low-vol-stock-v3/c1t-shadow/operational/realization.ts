/**
 * DLV3 C1-T operational shadow — the realization ledger (the ex-post side).
 *
 * A realization is APPENDED after the session closed. It never overwrites a prediction and
 * it never rewrites a published row: a changed fact produces a NEW REVISION, and a day that
 * carries two different completed results is marked as DRIFT and does not qualify.
 *
 * THE IDENTITY IS COMPLETE. It covers the session TRADE STATE, every CONSUMED FACT, the
 * PREDICTION identity and the PRIOR STATE (the hash of the canonical journal). A normal
 * session and a suspended session therefore have DIFFERENT identities.
 *
 * THE REVISIONS ARE ISOLATED. Every revision owns its own namespace: its journal events,
 * its modeled orders and its daily NAV. A drift revision never mixes into the canonical
 * journal, and the canonical journal stays a single uncontaminated series.
 *
 * Each realization commits ONLY ITS OWN SESSION: one versioned NAV row and one versioned
 * session state. The history is not rewritten.
 *
 * The economics are NOT re-implemented here. The modeled order, the fill, the fee, the tax
 * and the corporate action come from the ACCEPTED Gate 5/6 primitives, and the fen-exact
 * daily conservation comes from `replayP4Ledger`, which FAILS CLOSED when the cash path and
 * the profit path disagree by a single fen.
 *
 * No external order is created. The orders below are MODELED: they live in this store and
 * nowhere else.
 */

import { C1TShadowError, type C1TProvenance, type VerifiedStart } from './contracts.js';
import { canonicalJson, economicHash, sha256 } from './identity.js';
import { eventIdOf } from '../../ledger/journal.js';
import type { JournalEvent } from '../../ledger/contracts.js';
import { replayP4Ledger, type P4LedgerReplay } from '../../ledger/p4-ledger.js';
import type { TradingSession } from '../../ledger/contracts.js';
import type { SellablePosition } from '../../ledger/orders.js';
import { runModeledExecution, type ModeledOrderOutcome } from './execution.js';
import { C1T_SHADOW_LEASE_SCOPE, readPrediction, type FactEnvelopeRecord, type PredictionReceipt, type ShadowClock } from './prediction.js';
import { qualifySession, type NavSeriesPoint } from './qualification.js';
import { assertVerifiedStart } from './startup.js';
import type { OperationalShadowStore } from './store.js';

/** The raw facts one session needs. */
export interface SessionFacts {
  readonly tradingDate: string;
  /** the session itself, with its TRADE STATE */
  readonly session: TradingSession;
  /** the raw open of every traded symbol, in fen per share */
  readonly opensFen: Record<string, number>;
  /** the raw close of every held symbol, in fen per share */
  readonly closesFen: Record<string, number>;
  /** the benchmark total return of the session, in basis points */
  readonly benchmarkB0Bps: number;
  readonly benchmarkB1Bps: number;
  /** the corporate actions that are EFFECTIVE on this date */
  readonly corporateActions: readonly {
    eventKey: string;
    symbol: string;
    kind: 'cash_dividend' | 'stock_dividend';
    exDate: string;
    payDate: string;
    /** the cash dividend, in FEN per share */
    cashPerShareFen?: number;
    /** the bonus shares, per share */
    bonusPerShare?: number;
  }[];
}

/**
 * The opening state of the operational shadow.
 *
 * In v1 it is ALWAYS empty: no position, no lot, no receivable, no unsettled cash. The
 * state of every later session is the REPLAY of the canonical journal, never a supplied
 * snapshot.
 */
export interface OpeningState {
  readonly cashFen: number;
  readonly positions: readonly { symbol: string; bucket: 'core' | 'satellite'; quantity: number }[];
  readonly lots: readonly { lotId: string; symbol: string; bucket: 'core' | 'satellite'; acquiredOn: string; quantity: number }[];
  readonly receivables: readonly { actionKey: string; symbol: string; grossFen: number; payDate: string }[];
  readonly unsettledCashFen: number;
}

export interface RecordRealizationInput {
  readonly prediction: PredictionReceipt;
  readonly facts: SessionFacts;
  /** Raw-source envelope whose normalized payload is exactly `facts`. */
  readonly factEnvelope: FactEnvelopeRecord;
  readonly opening: OpeningState;
  readonly strategyVersion: string;
  /** Explicit evidence provenance. A fixture/bootstrap may never silently become forward. */
  readonly provenance: C1TProvenance;
  /** the verified start */
  readonly start: VerifiedStart;
  /** the lease token the writer holds */
  readonly leaseToken: string;
  readonly clock: ShadowClock;
}

export interface DailyNavRow {
  readonly tradingDate: string;
  readonly navFen: number;
  readonly cashFen: number;
  readonly receivableFen: number;
  readonly marketValueFen: number;
  readonly provenance: string;
  readonly conservationErrorFen: number;
}

export interface RecordRealizationResult {
  readonly status: 'recorded' | 'already_recorded' | 'drift';
  readonly realizationId: string;
  readonly revisionId: string;
  readonly revision: number;
  /** the NAV row of THIS session */
  readonly dailyNav: DailyNavRow;
  readonly journalHash: string;
  readonly eventCount: number;
  readonly conservationErrorFen: number;
  /** the modeled orders of the session, for the evidence */
  readonly modeledOrders: readonly ModeledOrderOutcome[];
  /** the corporate actions that were ANNOUNCED BUT NOT YET EFFECTIVE and were NOT booked */
  readonly deferredActions: readonly string[];
  /** the hash of the prior canonical journal: part of the identity */
  readonly priorStateHash: string;
  /** the input hash: the identity of the session */
  readonly inputHash: string;
}

/** The close of a session, in UTC. */
function closeBoundaryUtc(tradingDate: string): string {
  return `${tradingDate}T09:00:00.000Z`;
}

/** Is the opening state the frozen empty state? */
function assertEmptyOpening(opening: OpeningState): void {
  if (opening.positions.length !== 0 || opening.lots.length !== 0
    || opening.receivables.length !== 0 || opening.unsettledCashFen !== 0) {
    throw new C1TShadowError('C1T_SHADOW_OPENING_STATE_NOT_EMPTY', 'the opening state carries a position, a lot, a receivable or unsettled cash', {
      opening,
    });
  }
}

export interface CorporateActionLot {
  readonly lotId: string;
  readonly symbol: string;
  readonly bucket: 'core' | 'satellite';
  readonly quantity: number;
}

export interface CorporateActionEntitlement {
  readonly type: 'dividend_receivable_accrued' | 'stock_dividend_applied';
  readonly payload: Record<string, unknown>;
}

/**
 * Derive the lot-exact entitlement set of one effective corporate action.
 *
 * Cash entitlements are one row per acquisition lot. A multi-lot stock dividend is
 * refused because the frozen Gate-6 reducer cannot preserve the source-lot lineage of
 * bonus shares; assigning all bonus shares to one lot would be economically incorrect.
 */
export function corporateActionEntitlements(
  action: SessionFacts['corporateActions'][number],
  lots: readonly CorporateActionLot[],
): readonly CorporateActionEntitlement[] {
  const ordered = [...lots]
    .filter((lot) => lot.symbol === action.symbol && lot.quantity > 0)
    .sort((left, right) => left.lotId.localeCompare(right.lotId));
  const quantity = ordered.reduce((sum, lot) => sum + lot.quantity, 0);
  if (quantity <= 0) return [];
  if (action.kind === 'cash_dividend') {
    const grossFenTotal = Math.round((action.cashPerShareFen ?? 0) * quantity);
    if (grossFenTotal <= 0) {
      throw new C1TShadowError('C1T_SHADOW_FACTS_INCOMPLETE', `the cash dividend ${action.eventKey} has no gross`, {
        eventKey: action.eventKey, quantity,
      });
    }
    return ordered.map((lot) => ({
      type: 'dividend_receivable_accrued' as const,
      payload: {
        bucket: lot.bucket,
        grossFen: Math.round((action.cashPerShareFen ?? 0) * lot.quantity),
        grossFenTotal,
        actionKey: action.eventKey,
        receivableKey: `${action.eventKey}|${lot.lotId}`,
        payDate: action.payDate,
        recordDate: action.exDate,
        lotId: lot.lotId,
        entitlementId: `${lot.lotId}|${action.exDate}`,
      },
    }));
  }
  if (ordered.length !== 1) {
    throw new C1TShadowError('C1T_SHADOW_FACTS_INCOMPLETE', `the stock dividend ${action.eventKey} cannot be allocated to ${ordered.length} lots without changing frozen lineage`, {
      eventKey: action.eventKey, lots: ordered.map((candidate) => candidate.lotId),
    });
  }
  const lot = ordered[0]!;
  const bonusQuantity = Math.floor((action.bonusPerShare ?? 0) * lot.quantity);
  if (bonusQuantity <= 0) {
    throw new C1TShadowError('C1T_SHADOW_FACTS_INCOMPLETE', `the stock dividend ${action.eventKey} rounds to zero shares`, {
      eventKey: action.eventKey, quantity,
    });
  }
  return [{
    type: 'stock_dividend_applied',
    payload: {
      bucket: lot.bucket, bonusQuantity, lotId: lot.lotId,
      actionKey: action.eventKey,
      entitlementId: `${lot.lotId}|${action.exDate}`,
      recordDate: action.exDate, payDate: action.payDate,
    },
  }];
}

/**
 * Record one session's realization.
 *
 * When a required fact is missing, NOTHING economic is written: the call fails, and the same
 * session may be retried.
 */
export function recordRealization(
  store: OperationalShadowStore,
  input: RecordRealizationInput,
): RecordRealizationResult {
  assertVerifiedStart(input.start);
  const recordedAt = input.clock.now().toISOString();
  if (recordedAt < closeBoundaryUtc(input.facts.tradingDate)) {
    throw new C1TShadowError('C1T_SHADOW_REALIZATION_BEFORE_CLOSE', `the session ${input.facts.tradingDate} has not closed`, {
      recordedAt, tradingDate: input.facts.tradingDate,
    });
  }
  assertEmptyOpening(input.opening);
  if (input.opening.cashFen !== input.start.receipt.initialEquityFen) {
    throw new C1TShadowError('C1T_SHADOW_INITIAL_EQUITY_INVALID', 'the supplied opening cash is not the frozen initial equity', {
      observed: input.opening.cashFen, expected: input.start.receipt.initialEquityFen,
    });
  }
  // Begin the write fence BEFORE reading any predecessor, pending order,
  // receivable, existing realization or revision number. Every identity and all
  // derived economics below therefore share one SQLite snapshot and no competing
  // writer can change the signed predecessor between derivation and commit.
  const transaction = store.transaction();
  try {
    transaction.requireLease(C1T_SHADOW_LEASE_SCOPE, input.leaseToken, recordedAt);
    const lease = transaction.get(
      'SELECT expires_at FROM leases WHERE scope = ? AND token = ?',
      C1T_SHADOW_LEASE_SCOPE, input.leaseToken,
    );
    if (!lease) {
      throw new C1TShadowError('C1T_SHADOW_LEASE_LOST', 'the protected write cannot persist lease evidence', {
        scope: C1T_SHADOW_LEASE_SCOPE,
      });
    }
  const factBytes = canonicalJson(input.facts);
  const expectedFactHash = sha256(factBytes);
  const envelope = input.factEnvelope;
  if (envelope.domain !== 'session_facts'
    || envelope.identity !== `${input.strategyVersion}|${input.facts.tradingDate}`
    || envelope.factDate !== input.facts.tradingDate
    || envelope.contentHash !== expectedFactHash
    || canonicalJson(envelope.envelope) !== factBytes
    || !/^[0-9a-f]{64}$/u.test(envelope.rawBytesSha256)
    || envelope.availableAt > envelope.retrievedAt
    || envelope.retrievedAt > recordedAt
    || envelope.effectiveAt > recordedAt) {
    throw new C1TShadowError('C1T_SHADOW_FACTS_INCOMPLETE', 'the realization facts are not bound to a valid persisted raw-fact envelope', {
      envelopeId: envelope.envelopeId, tradingDate: input.facts.tradingDate,
    });
  }
  const persistedEnvelope = transaction.get('SELECT * FROM fact_envelopes WHERE envelope_id = ?', envelope.envelopeId);
  const envelopeRow = {
    domain: envelope.domain, identity: envelope.identity, fact_date: envelope.factDate,
    content_hash: envelope.contentHash, provider: envelope.provider,
    request_json: canonicalJson(envelope.request), retrieved_at: envelope.retrievedAt,
    available_at: envelope.availableAt, effective_at: envelope.effectiveAt,
    raw_bytes_sha256: envelope.rawBytesSha256, envelope_json: factBytes,
  };
  if (persistedEnvelope) {
    for (const [field, expected] of Object.entries(envelopeRow)) {
      if (String(persistedEnvelope[field]) !== String(expected)) {
        throw new C1TShadowError('C1T_SHADOW_ENVELOPE_CONFLICT', 'the persisted realization fact envelope differs byte-for-byte', {
          envelopeId: envelope.envelopeId, field,
        });
      }
    }
  } else {
    transaction.run(
      `INSERT INTO fact_envelopes(envelope_id, domain, identity, fact_date, content_hash, provider, request_json, retrieved_at, available_at, effective_at, raw_bytes_sha256, envelope_json)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      envelope.envelopeId, envelope.domain, envelope.identity, envelope.factDate, envelope.contentHash,
      envelope.provider, envelopeRow.request_json, envelope.retrievedAt, envelope.availableAt,
      envelope.effectiveAt, envelope.rawBytesSha256, factBytes,
    );
  }
  const prediction = readPrediction(store, input.prediction.predictionId);
  if (!prediction) {
    throw new C1TShadowError('C1T_SHADOW_PREDICTION_INPUT_MISSING', 'the realization references a prediction that is not persisted', {
      predictionId: input.prediction.predictionId,
    });
  }
  if (canonicalJson(prediction) !== canonicalJson(input.prediction)) {
    throw new C1TShadowError('C1T_SHADOW_PREDICTION_INPUT_MISSING', 'the supplied prediction differs from its persisted receipt', {
      predictionId: input.prediction.predictionId,
    });
  }
  if (prediction.strategyVersion !== input.strategyVersion || prediction.effectiveDate !== input.facts.tradingDate) {
    throw new C1TShadowError('C1T_SHADOW_PREDICTION_INPUT_MISSING', 'the persisted prediction does not authorize this strategy session', {
      predictionStrategyVersion: prediction.strategyVersion,
      requestedStrategyVersion: input.strategyVersion,
      effectiveDate: prediction.effectiveDate,
      tradingDate: input.facts.tradingDate,
    });
  }

  // The PRIOR STATE is the canonical journal: the replay of the accepted revisions.
  const priorJournal = store.canonicalJournal(undefined, input.facts.tradingDate);
  const priorPendingOrders = store.pendingModeledOrders(input.facts.tradingDate);
  const priorReceivables = store.openReceivables(input.facts.tradingDate);
  const priorStateHash = economicHash({ journal: priorJournal, pendingOrders: priorPendingOrders, receivables: priorReceivables });
  const prior = priorJournal.length > 0 ? replayP4Ledger(priorJournal) : null;
  const priorFinal = prior?.final ?? null;

  const heldQuantity = new Map<string, number>();
  const sellableQuantity = new Map<string, number>();
  if (priorFinal) {
    for (const position of priorFinal.positions.values()) {
      heldQuantity.set(position.symbol, (heldQuantity.get(position.symbol) ?? 0) + position.quantity);
    }
    for (const lot of priorFinal.lots.values()) {
      if (lot.quantity > 0 && lot.acquiredOn < input.facts.tradingDate) {
        sellableQuantity.set(lot.symbol, (sellableQuantity.get(lot.symbol) ?? 0) + lot.quantity);
      }
    }
  }
  const cashFen = priorFinal ? priorFinal.cashFen : input.opening.cashFen;

  // The intents of the prediction: the plan is the ACCEPTED builder's output.
  const intents = (prediction.plan as {
    intents?: Array<{ symbol: string; action: string; currentWeight: number; targetWeight: number }>;
  }).intents ?? [];
  const targets = new Map<string, number>();
  for (const target of (prediction.plan as {
    targets?: Array<{ symbol: string; weight: number }>;
  }).targets ?? []) {
    targets.set(target.symbol, target.weight);
  }

  // THE FACT COMPLETENESS GATE. A missing bar, benchmark or corporate action stops the
  // session BEFORE any economic row is written.
  const deferredActions: string[] = [];
  for (const intent of intents) {
    if (intent.action === 'hold') continue;
    if (!Number.isFinite(input.facts.opensFen[intent.symbol] ?? NaN)) {
      throw new C1TShadowError('C1T_SHADOW_FACTS_INCOMPLETE', `the session ${input.facts.tradingDate} has no raw open for ${intent.symbol}`, {
        tradingDate: input.facts.tradingDate, symbol: intent.symbol,
      });
    }
  }
  for (const symbol of heldQuantity.keys()) {
    if (!Number.isFinite(input.facts.closesFen[symbol] ?? NaN)) {
      throw new C1TShadowError('C1T_SHADOW_FACTS_INCOMPLETE', `the session ${input.facts.tradingDate} has no raw close for ${symbol}`, {
        tradingDate: input.facts.tradingDate, symbol,
      });
    }
  }
  if (!Number.isFinite(input.facts.benchmarkB0Bps) || !Number.isFinite(input.facts.benchmarkB1Bps)) {
    throw new C1TShadowError('C1T_SHADOW_FACTS_INCOMPLETE', `the session ${input.facts.tradingDate} has no benchmark`, {
      tradingDate: input.facts.tradingDate,
    });
  }
  for (const action of input.facts.corporateActions) {
    if (action.exDate > input.facts.tradingDate) {
      // ANNOUNCED BUT NOT YET EFFECTIVE: it may not be booked early. The session continues
      // and the action is DEFERRED: it is reported, not booked.
      deferredActions.push(action.eventKey);
    }
    if (action.exDate < input.facts.tradingDate) {
      throw new C1TShadowError('C1T_SHADOW_FACTS_INCOMPLETE', `the corporate action ${action.eventKey} was already realized on ${action.exDate}`, {
        eventKey: action.eventKey, exDate: action.exDate, tradingDate: input.facts.tradingDate,
      });
    }
  }

  // THE IDENTITY. It covers the trade state, every consumed fact, the prediction identity
  // and the prior state. A normal session and a suspended session differ.
  // The IDEMPOTENCY key covers the INPUTS of the session. The prior state is NOT part of
  // it: the prior state changes when the session is written, so including it would make
  // the second write of the same session look like a different session.
  const idempotencyHash = economicHash({
    strategyVersion: input.strategyVersion,
    predictionId: prediction.predictionId,
    predictionInputHash: prediction.inputHash,
    tradingDate: input.facts.tradingDate,
    tradeState: input.facts.session.tradeState,
    isTradingDay: input.facts.session.isTradingDay,
    facts: {
      opensFen: input.facts.opensFen, closesFen: input.facts.closesFen,
      benchmarkB0Bps: input.facts.benchmarkB0Bps, benchmarkB1Bps: input.facts.benchmarkB1Bps,
      corporateActions: input.facts.corporateActions,
    },
    intents,
  });
  // The IDENTITY of the session also covers the prior state: the same facts over a
  // different prior state are a different economic result.
  const inputHash = economicHash({ idempotencyHash, priorStateHash });
  const realizationId = `realization-${sha256(canonicalJson({ predictionId: prediction.predictionId, tradingDate: input.facts.tradingDate, inputHash })).slice(0, 24)}`;

  const existingRows = store.all(
    'SELECT realization_id, input_hash, idempotency_hash, revision, realization_json FROM realizations WHERE prediction_id = ? AND trading_date = ? ORDER BY revision',
    prediction.predictionId, input.facts.tradingDate,
  ) as Array<Record<string, unknown>>;
  const existing = existingRows.find((row) => String(row.idempotency_hash) === idempotencyHash);
  if (existing) {
    const stored = JSON.parse(String(existing.realization_json)) as {
      journalHash?: string; dailyNav?: DailyNavRow[]; modeledOrders?: ModeledOrderOutcome[]; deferredActions?: string[];
      priorStateHash?: string; revisionId?: string; eventCount?: number; conservationErrorFen?: number;
    };
    const result: RecordRealizationResult = {
      status: 'already_recorded',
      realizationId: String(existing.realization_id),
      revisionId: stored.revisionId ?? '',
      revision: Number(existing.revision),
      dailyNav: stored.dailyNav?.[0] ?? {
        tradingDate: input.facts.tradingDate, navFen: 0, cashFen: 0, receivableFen: 0, marketValueFen: 0,
        provenance: input.provenance, conservationErrorFen: 0,
      },
      journalHash: stored.journalHash ?? '',
      eventCount: stored.eventCount ?? 0,
      conservationErrorFen: stored.conservationErrorFen ?? 0,
      modeledOrders: stored.modeledOrders ?? [],
      deferredActions: stored.deferredActions ?? [],
      priorStateHash: stored.priorStateHash ?? priorStateHash,
      inputHash: String(existing.input_hash),
    };
    transaction.rollback();
    return result;
  }
  const conflict = store.get('SELECT realization_id, input_hash FROM realizations WHERE realization_id = ?', realizationId);
  if (conflict && String(conflict.input_hash) !== inputHash) {
    throw new C1TShadowError('C1T_SHADOW_REVISION_CONFLICT', `the realization ${realizationId} already exists with different bytes`, {
      realizationId, expected: inputHash, observed: String(conflict.input_hash),
    });
  }

  const revision = existingRows.reduce((max, row) => Math.max(max, Number(row.revision)), 0) + 1;
  const drift = existingRows.length > 0;
  const revisionId = `${realizationId}-r${revision}`;

  // The events of THIS session.
  const events: JournalEvent[] = [];
  let sequence = store.maxSequence(input.facts.tradingDate);
  const push = (type: JournalEvent['type'], date: string, symbol: string | undefined, payload: Record<string, unknown>): void => {
    sequence += 1;
    events.push({ eventId: eventIdOf(type, date, symbol, payload), seq: sequence, date, type, symbol, payload });
  };

  // The capital is contributed ONCE, on the decision date of the first prediction.
  if (!priorFinal) {
    push('capital_contributed', prediction.decisionDate, undefined, { amountFen: input.opening.cashFen });
  }

  // The receivables that are settled today.
  for (const receivable of priorReceivables) {
    if (receivable.payDate !== input.facts.tradingDate) continue;
    push('dividend_receivable_settled', receivable.payDate, receivable.symbol, {
      bucket: receivable.bucket, grossFen: receivable.grossFen, actionKey: receivable.actionKey,
    });
  }

  // The corporate actions that are EFFECTIVE today.
  for (const action of [...input.facts.corporateActions].sort((left, right) => left.eventKey.localeCompare(right.eventKey))) {
    if (action.exDate !== input.facts.tradingDate) continue;
    const lots = priorFinal
      ? [...priorFinal.lots.values()]
        .filter((candidate) => candidate.symbol === action.symbol && candidate.quantity > 0)
        .sort((left, right) => (left.acquiredOn !== right.acquiredOn
          ? left.acquiredOn.localeCompare(right.acquiredOn)
          : left.lotId.localeCompare(right.lotId)))
      : [];
    for (const entitlement of corporateActionEntitlements(action, lots)) {
      push(entitlement.type, action.exDate, action.symbol, entitlement.payload);
    }
  }

  // The MODELED EXECUTION: the accepted order, fill and cost primitives.
  const positions = new Map<string, SellablePosition>();
  for (const [symbol, quantity] of heldQuantity) {
    positions.set(symbol, { symbol, quantity, sellableQuantity: Math.min(quantity, sellableQuantity.get(symbol) ?? 0) });
  }
  // The NEW orders are decided at the close of the PREVIOUS session and executed at the
  // open of this one: the same-bar execution is refused by the accepted fill model.
  const decisionDate = priorJournal.length > 0
    ? priorJournal.map((event) => event.date).sort().at(-1)!
    : prediction.decisionDate;
  const execution = runModeledExecution({
    revisionId,
    tradingDate: input.facts.tradingDate,
    decisionDate,
    session: input.facts.session,
    opensFen: input.facts.opensFen,
    closesFen: input.facts.closesFen,
    cashFen,
    positions,
    targets,
    pending: priorPendingOrders,
    firstSequence: sequence,
  });
  sequence += execution.events.length;
  events.push(...execution.events);

  // The mark of the session: the raw close of every held and traded symbol.
  const markedSymbols = [...new Set([...heldQuantity.keys(), ...intents.map((intent) => intent.symbol)])].sort();
  for (const symbol of markedSymbols) {
    const close = input.facts.closesFen[symbol];
    if (!Number.isFinite(close)) {
      throw new C1TShadowError('C1T_SHADOW_FACTS_INCOMPLETE', `the session ${input.facts.tradingDate} has no raw close for ${symbol}`, {
        tradingDate: input.facts.tradingDate, symbol,
      });
    }
    push('mark_to_market', input.facts.tradingDate, symbol, { closesFen: { [symbol]: close } });
  }

  const replay: P4LedgerReplay = replayP4Ledger([...priorJournal, ...events]);
  const row = replay.rows.at(-1);
  if (!row || row.date !== input.facts.tradingDate) {
    throw new C1TShadowError('C1T_SHADOW_FACTS_INCOMPLETE', `the session ${input.facts.tradingDate} produced no closing row`, {
      tradingDate: input.facts.tradingDate,
    });
  }
  const dailyNav: DailyNavRow = {
    tradingDate: row.date,
    navFen: row.totalEquityFen,
    cashFen: row.cashFen,
    receivableFen: row.dividendReceivableFen,
    marketValueFen: row.marketValueFen,
    provenance: input.provenance,
    conservationErrorFen: row.conservationErrorFen,
  };
  const priorNavSeries = (store.all(
    `SELECT p.effective_date AS d,
            (SELECT n.nav_fen FROM daily_nav n
             JOIN realizations r ON r.revision_id = n.revision_id
             WHERE r.drift = 0 AND r.prediction_id = p.prediction_id
             ORDER BY r.revision DESC LIMIT 1) AS nav
     FROM predictions p
     WHERE p.strategy_version = ? AND p.effective_date < ?
     ORDER BY p.effective_date`,
    input.strategyVersion, input.facts.tradingDate,
  ) as Array<{ d: string; nav: number | null }>).map<NavSeriesPoint>((item) => ({
    tradingDate: item.d, navFen: item.nav === null ? 0 : Number(item.nav), present: item.nav !== null,
  }));
  const qualification = qualifySession({
    session: {
      strategyVersion: input.strategyVersion,
      tradingDate: input.facts.tradingDate,
      revision,
      provenance: input.provenance,
      closed: true,
      factsComplete: true,
      receiptBeforeDeadline: prediction.predictionRecordedAt < prediction.earliestOutcomeAvailableAt,
      ledgerConserved: replay.maxConservationErrorFen === 0,
      identityStable: true,
      leaseHeld: String(lease.expires_at) > recordedAt,
      reconciled: replay.maxConservationErrorFen === 0,
      drift,
      observedBreakers: [],
    },
    navSeries: [...priorNavSeries, { tradingDate: dailyNav.tradingDate, navFen: dailyNav.navFen, present: true }],
  });

  const sessionState = {
    tradingDate: input.facts.tradingDate,
    tradeState: input.facts.session.tradeState,
    cashFen: row.cashFen,
    receivableFen: row.dividendReceivableFen,
    marketValueFen: row.marketValueFen,
    navFen: row.totalEquityFen,
    positions: [...replay.final.positions.values()]
      .map((position) => ({ symbol: position.symbol, quantity: position.quantity }))
      .sort((left, right) => left.symbol.localeCompare(right.symbol)),
    priorStateHash,
    inputHash,
    revisionId,
  };

    const realizationJson = canonicalJson({
      realizationId, revision, revisionId, inputHash, idempotencyHash, priorStateHash, drift, journalHash: replay.journalHash,
      dailyNav: [dailyNav], modeledOrders: execution.orders, deferredActions,
      eventCount: replay.eventCount, conservationErrorFen: replay.maxConservationErrorFen,
      factEnvelopeId: envelope.envelopeId, prediction,
      provenance: input.provenance, qualification,
      leaseEvidence: {
        scope: C1T_SHADOW_LEASE_SCOPE,
        tokenHash: sha256(input.leaseToken),
        verifiedAt: recordedAt,
        expiresAt: String(lease.expires_at),
      },
    });
    transaction.run(
      `INSERT INTO realizations(realization_id, prediction_id, trading_date, revision, revision_id, input_hash, idempotency_hash, prior_state_hash, realized_at, drift, realization_json)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      realizationId, prediction.predictionId, input.facts.tradingDate, revision, revisionId, inputHash,
      idempotencyHash, priorStateHash, recordedAt, drift ? 1 : 0,
      realizationJson,
    );
    for (const event of events) {
      try {
        transaction.run(
          'INSERT INTO journal_events(revision_id, event_id, seq, event_date, event_type, symbol, payload_json) VALUES(?,?,?,?,?,?,?)',
          revisionId, event.eventId, event.seq, event.date, event.type, event.symbol ?? null, canonicalJson(event.payload),
        );
      } catch (error) {
        throw new C1TShadowError('C1T_SHADOW_REVISION_CONFLICT', `the journal event ${event.eventId} already exists with different bytes`, {
          eventId: event.eventId, revisionId, reason: String((error as Error).message).slice(0, 160),
        });
      }
    }
    for (const order of execution.orders) {
      transaction.run(
        `INSERT INTO modeled_orders(revision_id, order_id, symbol, side, quantity, state, reason, decision_date, execution_date, waited_trading_days, order_json)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        revisionId, order.orderId, order.symbol, order.side, order.quantity, order.state, order.reason,
        order.decisionDate, order.executionDate, order.waitedTradingDays, canonicalJson(order),
      );
      order.attempts.forEach((attempt, index) => {
        transaction.run(
          `INSERT INTO modeled_order_attempts(revision_id, order_id, attempt_no, state, reason, execution_date, attempt_json)
           VALUES(?,?,?,?,?,?,?)`,
          revisionId, order.orderId, index + 1, attempt.state, attempt.reason, attempt.executionDate, canonicalJson(attempt),
        );
      });
    }
    transaction.run(
      `INSERT INTO daily_nav(daily_nav_id, realization_id, revision_id, revision, trading_date, input_hash, nav_fen, cash_fen, receivable_fen, market_value_fen, provenance, daily_nav_json)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      `nav-${sha256(canonicalJson({ revisionId, row })).slice(0, 24)}`, realizationId, revisionId, revision,
      dailyNav.tradingDate, economicHash(dailyNav), dailyNav.navFen, dailyNav.cashFen, dailyNav.receivableFen,
      dailyNav.marketValueFen, dailyNav.provenance, canonicalJson(dailyNav),
    );
    transaction.run(
      'INSERT INTO session_states(revision_id, trading_date, state_json) VALUES(?,?,?)',
      revisionId, input.facts.tradingDate, canonicalJson(sessionState),
    );
    transaction.run(
      `INSERT INTO session_qualifications(
         qualification_id, strategy_version, trading_date, revision, revision_id,
         input_hash, state, forward, qualification_json
       ) VALUES(?,?,?,?,?,?,?,?,?)`,
      qualification.qualificationId, qualification.strategyVersion, qualification.tradingDate,
      qualification.revision, revisionId, qualification.inputHash, qualification.state,
      qualification.forward ? 1 : 0, qualification.qualificationJson,
    );
    for (const event of events.filter((candidate) => candidate.type === 'dividend_receivable_accrued')) {
      const receivableKey = String(event.payload['receivableKey']);
      try {
        transaction.run(
          `INSERT INTO receivables(revision_id, action_key, symbol, bucket, gross_fen, ex_date, pay_date, lot_id, state)
           VALUES(?,?,?,?,?,?,?,?,?)`,
          revisionId, receivableKey, String(event.symbol), String(event.payload['bucket']),
          Number(event.payload['grossFen']), event.date, String(event.payload['payDate']),
          String(event.payload['lotId']), 'open',
        );
      } catch (error) {
        throw new C1TShadowError('C1T_SHADOW_REVISION_CONFLICT', `the receivable ${receivableKey} already exists with different bytes`, {
          actionKey: receivableKey, reason: String((error as Error).message).slice(0, 160),
        });
      }
    }
    transaction.commit();

  return {
    status: drift ? 'drift' : 'recorded',
    realizationId,
    revisionId,
    revision,
    dailyNav,
    journalHash: replay.journalHash,
    eventCount: replay.eventCount,
    conservationErrorFen: replay.maxConservationErrorFen,
    modeledOrders: execution.orders,
    deferredActions,
    priorStateHash,
    inputHash,
  };
  } catch (error) {
    transaction.rollback();
    throw error;
  }
}
