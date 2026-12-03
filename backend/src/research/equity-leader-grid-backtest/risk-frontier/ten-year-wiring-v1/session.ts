/** Versioned, synthetic-only session orchestration. No historical producer is exported. */
import * as fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  ARC1_C4_CONFIG, ARC1_R15_CONFIG, canonicalSha256, cloneShareArmState, createShareArmState,
  rational, rationalAdd, rationalCompare, rationalDiv, rationalFromDecimal, rationalMul,
  rationalSub, rationalToDecimalString, shareDatasetCanonicalObject, sha256Bytes,
} from '../daily-control-v2/contracts.js';
import type { Rational, ShareDataset, ShareLifecycleAction } from '../daily-control-v2/contracts.js';
import { computeShareDecision } from '../daily-control-v2/decision.js';
import {
  applyListingUnlocks, cashDividendClosePhaseShare, cashDividendOpenPhaseShare, confirmExIssuanceShare,
  hasShareComponent, listingUnlocksForSession, payShareTaxesShare, recogniseShareTaxShare, recordEntitlementShare,
} from '../daily-control-v2/actions.js';
import { advanceSignalPeaksShare, buyCashCostFen, createReservationShare, settleT1Share } from '../daily-control-v2/state.js';
import { applyRightsCommand, createRightsAdapter } from '../rights-lifecycle-v1/state.js';
import { executeWiredOrders } from './execution.js';
import { auditWired } from './independent-audit.js';
import {
  combinedFreeCash, combinedPosition, exactInteger, markWired, positionSymbols, requireWired,
  signalProjection, transferAllotment, unlockRightsPositions, validateWiringPolicy,
} from './positions.js';
import { WIRING_VERSION, encodeWiredValue as encodeState } from './contracts.js';
export { encodeWiredValue as encodeState } from './contracts.js';
import type { Phase, ReplayBinding, SessionInput, Status, TimedRightsCommand, WiredState, WiringPolicy } from './contracts.js';

export function decodeEngineeringValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeEngineeringValue);
  if (value && typeof value === 'object') {
    const v = value as Record<string, unknown>;
    if (Object.keys(v).length === 1 && typeof v.$bigint === 'string') { requireWired(/^-?(0|[1-9][0-9]*)$/.test(v.$bigint), 'INVALID_BIGINT'); return BigInt(v.$bigint); }
    if (Object.keys(v).length === 1 && Array.isArray(v.$map)) { const rows = v.$map as [unknown, unknown][]; const map = new Map(rows.map(([k, v]) => [decodeEngineeringValue(k), decodeEngineeringValue(v)])); requireWired(map.size === rows.length, 'DUPLICATE_MAP_KEY'); return map; }
    return Object.fromEntries(Object.entries(v).map(([k, v]) => [k, decodeEngineeringValue(v)]));
  }
  return value;
}
export function snapshotWired(state: WiredState): unknown { return encodeState(state); }
export function wiredStateHash(state: WiredState): string { return canonicalSha256(snapshotWired(state)); }
function economicHash(state: WiredState): string { return canonicalSha256(encodeState({ ...state, sessionReceipts: new Map() })); }
export function restoreWired(snapshot: unknown, expectedHash: string, binding: ReplayBinding): WiredState {
  requireWired(canonicalSha256(snapshot) === expectedHash, 'RESTORE_STATE_HASH');
  const state = decodeEngineeringValue(snapshot) as WiredState;
  requireWired(state?.version === WIRING_VERSION && canonicalSha256(state.binding) === canonicalSha256(binding), 'RESTORE_BINDING');
  requireWired(state.kernel?.base.holdings instanceof Map && state.sessionReceipts instanceof Map && state.rightsLots instanceof Map && state.combinedSignalMetadata instanceof Map && state.pendingIntents instanceof Map, 'RESTORE_MAPS');
  combinedFreeCash(state); positionSymbols(state).forEach(s => combinedPosition(state, s)); return state;
}
function validateBinding(binding: ReplayBinding): void {
  requireWired(binding.version === WIRING_VERSION && binding.initialCashFen === 10000000 && binding.initialPositions === 'EMPTY'
    && binding.executionCapability === 'SYNTHETIC_ENGINEERING_ONLY', 'BINDING_OR_CAPITAL_REQUIRED');
  requireWired(['C4', 'R15'].includes(binding.strategy) && binding.universeMode === 'FIXED_100_NON_PIT_NON_OOS', 'STRATEGY_OR_UNIVERSE_BINDING_REQUIRED');
  requireWired([binding.requestedStart, binding.requestedEnd].every(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d)
    && binding.requestedStart <= binding.requestedEnd, 'BOUND_WINDOW_REQUIRED');
  for (const hash of [binding.sourceSha256, binding.inputSha256, binding.policySha256, binding.calendarSha256, binding.universeSha256]) requireWired(/^[a-f0-9]{64}$/.test(hash), 'BINDING_HASH_REQUIRED');
}
export function createWiredState(binding: ReplayBinding): WiredState {
  validateBinding(binding);
  return { version: WIRING_VERSION, binding: structuredClone(binding), kernel: createRightsAdapter(createShareArmState(binding.strategy)), rightsLots: new Map(), transferredAllotments: new Map(), overlayEntitlements: new Map(), sessionReceipts: new Map(), journal: [], pendingIntents: new Map(), lastSessionDate: null, decisions: [], combinedSignalMetadata: new Map() };
}
/** Planning is deliberately non-executing and does not create an investor state. */
export function prepareReplay(dataset: ShareDataset, binding: ReplayBinding) {
  validateBinding(binding);
  requireWired(dataset.calendar.length > 0 && dataset.calendar.every((d, i) => /^\d{4}-\d{2}-\d{2}$/.test(d) && (i === 0 || d > dataset.calendar[i - 1])), 'CONFIRMED_ORDERED_CALENDAR_REQUIRED');
  const start = dataset.calendar.indexOf(binding.requestedStart); const end = dataset.calendar.indexOf(binding.requestedEnd);
  requireWired(start >= 120 && end >= start && dataset.calendar[end] === binding.requestedEnd, 'WINDOW_OR_120_PREWARM_INCOMPLETE');
  requireWired(dataset.symbols.length === 100 && new Set(dataset.symbols).size === 100, 'FIXED_100_REQUIRED');
  requireWired(canonicalSha256(dataset.calendar) === binding.calendarSha256 && canonicalSha256([...dataset.symbols].sort()) === binding.universeSha256, 'WINDOW_IDENTITY_CHANGED');
  const datasetSha256 = canonicalSha256(shareDatasetCanonicalObject(dataset));
  requireWired(datasetSha256 === binding.inputSha256, 'DATASET_IDENTITY_CHANGED');
  return { requestedStart: binding.requestedStart, requestedEnd: binding.requestedEnd, actualStart: dataset.calendar[start], actualEnd: dataset.calendar[end], startIndex: start, endIndex: end, warmupSessions: start, validationScope: 'WINDOW_IDENTITY_ONLY_NOT_DATA_ADMISSION' as const, executionAuthorized: false as const, historicalProducerBudget: 0, datasetSha256 };
}
export function sessionInputHash(input: Omit<SessionInput, 'inputSha256'>): string { return canonicalSha256(encodeState(input)); }
function evidenceOK(e: { classification: string; sha256: string; locator: string; quote: string } | null | undefined) {
  return !!e && ['SOURCE_FACT', 'SYNTHETIC', 'MODEL_ASSUMPTION'].includes(e.classification) && /^[a-f0-9]{64}$/.test(e.sha256) && !!e.locator && !!e.quote;
}
function eligibleProjection(state: WiredState, policy: WiringPolicy): ReturnType<typeof cloneShareArmState> {
  const view = cloneShareArmState(state.kernel.base);
  for (const symbol of positionSymbols(state)) {
    const p = combinedPosition(state, symbol); const old = view.holdings.get(symbol);
    const include = policy.pendingRightsRecordEligibility === 'INCLUDE_WITH_EXPLICIT_EVIDENCE';
    if (include && p.pendingListingQty.numerator > 0n) requireWired(evidenceOK(policy.pendingRightsRecordEvidence), 'POLICY_REQUIRED:PENDING_RECORD_ELIGIBILITY');
    const quantity = include ? p.economicQty : rationalAdd(p.tradableQty, p.buyT1Qty);
    view.holdings.set(symbol, { symbol, tradableQty: quantity, buyT1Qty: rational(0), pendingListingQty: rational(0), basisFen: p.basisFen, signalCost: old?.signalCost ?? 0, signalPeak: old?.signalPeak ?? 0, firstEntryDate: old?.firstEntryDate ?? '', lastBuyDate: old?.lastBuyDate ?? null, tier20Filled: old?.tier20Filled ?? false, tier35Filled: old?.tier35Filled ?? false, lots: old?.lots ?? [] });
  }
  return view;
}
function orderedRights(commands: readonly TimedRightsCommand[], phase: Phase): TimedRightsCommand[] {
  const rows = commands.filter(c => c.phase === phase);
  const cash = rows.filter(c => ['PAY', 'REFUND', 'RESERVE'].includes(c.command.kind));
  if (new Set(cash.map(c => c.command.event.actionId)).size > 1 && cash.some(c => !c.effectiveAt)) {
    requireWired(cash.every(c => c.timingEvidence.classification === 'SYNTHETIC' && Number.isSafeInteger(c.syntheticOrder))
      && new Set(cash.map(c => c.syntheticOrder)).size === cash.length, 'BLOCKED_TIMING:CROSS_ACTION_CASH_ORDER');
  }
  const dependency: Record<string, number> = { RECORD: 0, RESERVE: 1, PAY: 2, ALLOT: 3, LIST: 4, SELL: 5, CANCEL: 6, REFUND: 7, DECLINE: 8, EXPIRE: 9 };
  const predecessors = new Map(rows.map(row => [row, new Set<TimedRightsCommand>()]));
  for (const a of rows) for (const b of rows) if (a !== b) {
    if (a.command.event.actionId === b.command.event.actionId && dependency[a.command.kind] < dependency[b.command.kind]) predecessors.get(b)!.add(a);
    if (a.effectiveAt && b.effectiveAt && a.effectiveAt < b.effectiveAt) predecessors.get(b)!.add(a);
    if (a.timingEvidence.classification === 'SYNTHETIC' && b.timingEvidence.classification === 'SYNTHETIC'
      && a.syntheticOrder !== null && b.syntheticOrder !== null && a.syntheticOrder < b.syntheticOrder) predecessors.get(b)!.add(a);
  }
  const ordered: TimedRightsCommand[] = []; const done = new Set<TimedRightsCommand>();
  while (ordered.length < rows.length) {
    const ready = rows.filter(row => !done.has(row) && [...predecessors.get(row)!].every(p => done.has(p)))
      .sort((a, b) => a.command.event.symbol.localeCompare(b.command.event.symbol) || a.command.event.actionId.localeCompare(b.command.event.actionId) || a.command.commandId.localeCompare(b.command.commandId));
    requireWired(ready.length > 0, 'BLOCKED_TIMING:CAUSAL_OR_EFFECTIVE_TIME_CYCLE');
    ordered.push(ready[0]); done.add(ready[0]);
  }
  return ordered;
}
function rightsPhase(state: WiredState, input: SessionInput, phase: Phase): void {
  for (const timed of orderedRights(input.rightsCommands, phase)) {
    const c = timed.command; const cashBefore = state.kernel.base.cashFen;
    requireWired(c.kind !== 'SELL', 'RIGHTS_SALES_REQUIRE_COMBINED_PARENT_EXECUTION');
    if (c.kind === 'RECORD') {
      const view = structuredClone(state.kernel); view.base = eligibleProjection(state, input.policy!);
      // Only this event participates in the legacy quantity lookup. Other original
      // kernel allotments are historical, not another active economic holding.
      view.entries = new Map([...view.entries].filter(([id]) => id === c.event.actionId));
      const result = applyRightsCommand(view, c); requireWired(result.status === 'APPLIED' || result.status === 'ALREADY_RECORDED', result.reason ?? result.status);
      state.kernel.entries.set(c.event.actionId, view.entries.get(c.event.actionId)!); state.kernel.receipts = view.receipts; state.kernel.journal = view.journal;
      // The projection narrows quantity lookup only. Its journal must still name
      // ALL live rights reservations, not just this newly recorded event.
      state.kernel.journal[state.kernel.journal.length - 1].rightsReservedAfterFen = [...state.kernel.entries.values()].reduce((sum, entry) => sum + entry.reservedFen, 0);
    } else {
      const result = applyRightsCommand(state.kernel, c); requireWired(result.status === 'APPLIED' || result.status === 'ALREADY_RECORDED', result.reason ?? result.status);
      if (c.kind === 'ALLOT') transferAllotment(state, c.event.actionId, input.date);
      if (c.kind === 'LIST') unlockRightsPositions(state, input.date);
    }
    state.journal.push({ sequence: state.journal.length + 1, sessionDate: input.date, phase, commandId: c.commandId, kind: 'RIGHTS_COMMAND', source: timed, cashBeforeFen: cashBefore, cashAfterFen: state.kernel.base.cashFen, quantityChanges: {}, feeFen: c.kind === 'PAY' ? c.policy!.subscriptionFeeFen : 0, releasedBasisFen: '0' });
  }
}
function recordOverlay(state: WiredState, action: ShareLifecycleAction, policy: WiringPolicy): void {
  const lots = [...state.rightsLots.values()].filter(l => l.symbol === action.symbol && l.quantity.numerator > 0n);
  const roots = new Map<string, { rootActionId: string; quantity: Rational; lotIds: string[] }>(); let quantity = rational(0); let basis = rational(0);
  for (const lot of lots) {
    const q = policy.pendingRightsRecordEligibility === 'EXCLUDE_UNLISTED' ? lot.tradableQty : lot.quantity;
    if (q.numerator === 0n) continue;
    if (q.numerator !== lot.quantity.numerator || q.denominator !== lot.quantity.denominator) requireWired(evidenceOK(policy.pendingRightsRecordEvidence), 'PENDING_RECORD_ALLOCATION_REQUIRED');
    const root = roots.get(lot.rootActionId) ?? { rootActionId: lot.rootActionId, quantity: rational(0), lotIds: [] };
    root.quantity = rationalAdd(root.quantity, q); root.lotIds.push(lot.lotId); roots.set(root.rootActionId, root);
    quantity = rationalAdd(quantity, q); basis = rationalAdd(basis, rationalMul(lot.basisFen, rationalDiv(q, lot.quantity)));
  }
  state.overlayEntitlements.set(action.actionId, { action: structuredClone(action), quantity, basisFen: basis, lotIds: lots.map(l => l.lotId), roots: [...roots.values()], issued: false });
}
function issueOverlay(state: WiredState, action: ShareLifecycleAction): Rational {
  const record = state.overlayEntitlements.get(action.actionId); requireWired(record, 'OVERLAY_RECORD_REQUIRED');
  if (record.issued) return rational(0); requireWired(canonicalSha256(record.action) === canonicalSha256(action), 'OVERLAY_ACTION_DRIFT');
  let totalNew = rational(0);
  for (const root of record.roots) {
    const current = [...state.rightsLots.values()].filter(l => l.rootActionId === root.rootActionId && l.symbol === action.symbol && l.quantity.numerator > 0n);
    let oldQty = rational(0); let oldBasis = rational(0);
    for (const lot of current) { oldQty = rationalAdd(oldQty, lot.quantity); oldBasis = rationalAdd(oldBasis, lot.basisFen); }
    const additions = ([['RIGHTS_DESCENDANT_BONUS', action.bonusRatio], ['RIGHTS_DESCENDANT_RESERVE', action.reserveRatio]] as const)
      .map(([origin, ratio]) => ({ origin, quantity: rationalMul(root.quantity, rationalFromDecimal(ratio)) }));
    let issued = rational(0); for (const row of additions) { exactInteger(row.quantity, 'overlay_issuance'); issued = rationalAdd(issued, row.quantity); }
    if (issued.numerator === 0n) continue;
    requireWired(action.shareListingDate, 'OVERLAY_LISTING_DATE_REQUIRED'); const denominator = rationalAdd(oldQty, issued);
    for (const lot of current) lot.basisFen = rationalMul(lot.basisFen, rationalDiv(oldQty, denominator));
    for (const row of additions) if (row.quantity.numerator > 0n) {
      const lotId = canonicalSha256([action.actionId, root.rootActionId, row.origin]); requireWired(!state.rightsLots.has(lotId), 'OVERLAY_ISSUANCE_DUPLICATE');
      state.rightsLots.set(lotId, { lotId, symbol: action.symbol, rootActionId: root.rootActionId, origin: row.origin, parentLotIds: root.lotIds, quantity: row.quantity, tradableQty: rational(0), pendingListingQty: row.quantity, basisFen: rationalMul(oldBasis, rationalDiv(row.quantity, denominator)), issuedDate: action.exDate, listingDate: action.shareListingDate, sourceSha256: action.sourceSha256 });
    }
    totalNew = rationalAdd(totalNew, issued);
  }
  record.issued = true; return totalNew;
}

export interface EngineeringSessionResult { status: Status; reason: string | null; stateSha256: string; receipt: unknown; }
const active = new Set<string>();
/** Async lease makes simultaneous callers observable; all economic mutations remain synchronous on a draft. */
export async function stepEngineeringSession(state: WiredState, input: SessionInput): Promise<EngineeringSessionResult> {
  const before = wiredStateHash(state); const lease = canonicalSha256([state.binding, input.date]);
  if (active.has(lease)) return { status: 'IDENTITY_CONFLICT', reason: 'SESSION_ALREADY_RUNNING', stateSha256: before, receipt: null };
  active.add(lease);
  try { await Promise.resolve(); return step(state, input); }
  finally { active.delete(lease); }
}
function step(state: WiredState, input: SessionInput): EngineeringSessionResult {
  const before = wiredStateHash(state);
  try {
    const { inputSha256: _ignored, ...payload } = input; requireWired(input.inputSha256 === sessionInputHash(payload), 'SESSION_INPUT_HASH');
    const existing = state.sessionReceipts.get(input.date);
    if (existing) { requireWired(existing.inputSha256 === input.inputSha256, 'SESSION_INPUT_DRIFT'); return { status: 'ALREADY_RECORDED', reason: null, stateSha256: before, receipt: structuredClone(existing) }; }
    requireWired(input.evidenceClass === 'SYNTHETIC_ENGINEERING_ONLY' && input.dataset.kind !== 'REAL_PROJECTION', 'HISTORICAL_EXECUTION_NOT_AUTHORIZED');
    requireWired(input.parentFills.length === 0, 'PARENT_FILLS_MUST_BE_DERIVED_FROM_PRIOR_DECISIONS');
    validateWiringPolicy(input.policy);
    requireWired(canonicalSha256(input.policy) === state.binding.policySha256, 'POLICY_BINDING_DRIFT');
    const dataset = input.dataset; const index = dataset.calendar.indexOf(input.date);
    requireWired(canonicalSha256(shareDatasetCanonicalObject(dataset)) === state.binding.inputSha256
      && canonicalSha256(dataset.calendar) === state.binding.calendarSha256
      && canonicalSha256([...dataset.symbols].sort()) === state.binding.universeSha256, 'DATASET_BINDING_DRIFT');
    requireWired(index > 0 && dataset.calendar[index - 1] === input.previousSessionDate && (dataset.calendar[index + 1] ?? null) === input.nextSessionDate, 'CONFIRMED_SESSION_CHAIN');
    requireWired(input.date >= state.binding.requestedStart && input.date <= state.binding.requestedEnd, 'SESSION_OUTSIDE_BOUND_WINDOW');
    requireWired(state.lastSessionDate === null || state.lastSessionDate === input.previousSessionDate, 'SESSION_CHAIN_GAP');
    requireWired(Number.isSafeInteger(input.windowIndex) && input.windowIndex >= 0 && canonicalSha256(dataset.shareActions) === canonicalSha256(input.shareActions), 'ACTION_SET_OR_WINDOW_MISMATCH');
    requireWired(new Set(input.rightsCommands.map(c => c.command.commandId)).size === input.rightsCommands.length, 'DUPLICATE_SESSION_COMMAND_ID');
    for (const timed of input.rightsCommands) {
      requireWired([10, 50, 70].includes(timed.phase) && timed.command.date === input.date && evidenceOK(timed.timingEvidence), 'BLOCKED_TIMING:COMMAND_PHASE_REQUIRED');
      requireWired((timed.command.kind === 'RECORD') === (timed.phase === 70), 'BLOCKED_TIMING:RECORD_CLOSE_ONLY');
      if (timed.timingEvidence.classification !== 'SYNTHETIC') requireWired(timed.effectiveAt !== null && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/.test(timed.effectiveAt) && Number.isFinite(Date.parse(timed.effectiveAt)) && timed.effectiveAt.startsWith(input.date)
        && (timed.phase === 70 || (timed.phase === 10 ? timed.effectiveAt.slice(11, 16) < '09:30' : timed.effectiveAt.slice(11, 16) >= '15:00')), 'BLOCKED_TIMING:REAL_PHASE_UNPROVEN');
    }
    const draft = structuredClone(state); const journalStart = draft.journal.length;
    const checkpoint = (phase: Phase, kind: string, source: unknown, cash: number) => draft.journal.push({ sequence: draft.journal.length + 1, sessionDate: input.date, phase, commandId: `${input.date}:${phase}:${kind}`, kind, source, cashBeforeFen: cash, cashAfterFen: draft.kernel.base.cashFen, quantityChanges: {}, feeFen: 0, releasedBasisFen: '0' });
    let cash = draft.kernel.base.cashFen; settleT1Share(draft.kernel.base, input.date); const opened = cashDividendOpenPhaseShare(draft.kernel.base, input.date); checkpoint(0, 'OPEN_MIGRATIONS', opened, cash);
    rightsPhase(draft, input, 10);
    cash = draft.kernel.base.cashFen;
    for (const action of input.shareActions) if (action.exDate === input.date && hasShareComponent(action)) {
      const existed = draft.kernel.base.shareTaxes.has(action.actionId);
      const ordinary = confirmExIssuanceShare(draft.kernel.base, action, dataset, input.date); const overlayQty = issueOverlay(draft, action);
      if (overlayQty.numerator > 0n) { requireWired(!existed, 'PREEXISTING_COMBINED_TAX_CONFLICT'); draft.kernel.base.shareTaxes.delete(action.actionId); recogniseShareTaxShare(draft.kernel.base, action, input.date, rationalAdd(ordinary.newQty, overlayQty), dataset); }
    }
    applyListingUnlocks(draft.kernel.base, listingUnlocksForSession(draft.kernel.base, dataset, input.date)); unlockRightsPositions(draft, input.date); checkpoint(20, 'SHARE_EX_AND_LIST', input.shareActions.filter(a => a.exDate === input.date), cash);
    cash = draft.kernel.base.cashFen; const taxes = payShareTaxesShare(draft.kernel.base, dataset, input.date, combinedFreeCash(draft)); checkpoint(30, 'SHARE_TAX', taxes, cash);
    executeWiredOrders(draft, dataset, input.date, input.policy);
    rightsPhase(draft, input, 50);
    cash = draft.kernel.base.cashFen;
    for (const symbol of positionSymbols(draft)) if (combinedPosition(draft, symbol).economicQty.numerator > 0n) requireWired(input.prices.get(symbol)?.closeFen === dataset.rawCloseFen.get(symbol)?.[index], 'CLOSE_PRICE_DATASET_DRIFT');
    const mark = markWired(draft, input.prices); advanceSignalPeaksShare(draft.kernel.base, dataset.qfqClose, index);
    for (const [symbol, metadata] of draft.combinedSignalMetadata) { if (combinedPosition(draft, symbol).economicQty.numerator === 0n) { draft.combinedSignalMetadata.delete(symbol); continue; } const close = dataset.qfqClose.get(symbol)?.[index]; if (close !== null && close !== undefined && close > metadata.signalPeak) metadata.signalPeak = close; }
    draft.kernel.base.reportingPeakFen = Math.max(draft.kernel.base.reportingPeakFen, mark.equityFen); checkpoint(60, 'CLOSE_MARK', mark, cash);
    cash = draft.kernel.base.cashFen;
    for (const action of input.shareActions) if (action.recordDate === input.date) { recordEntitlementShare(draft.kernel.base, action); recordOverlay(draft, action, input.policy); }
    const projection = eligibleProjection(draft, input.policy); cashDividendClosePhaseShare(projection, dataset, input.date); draft.kernel.base.dividends = projection.dividends;
    rightsPhase(draft, input, 70); checkpoint(70, 'RECORD_CLOSE', input.shareActions.filter(a => a.recordDate === input.date), cash);
    cash = draft.kernel.base.cashFen;
    if (dataset.decisionIndices.includes(index) && input.nextSessionDate !== null) {
      const projected = signalProjection(draft, input.policy); const decision = computeShareDecision({ dataset, config: draft.binding.strategy === 'C4' ? ARC1_C4_CONFIG : ARC1_R15_CONFIG, state: projected, decisionSessionIndex: index, executionSessionIndex: index + 1, windowIndex: input.windowIndex, equityFen: mark.equityFen });
      for (const counter of ['recoveryCounter', 'localPeakFen', 'cooldownUntilIndex'] as const) draft.kernel.base[counter] = projected[counter];
      draft.decisions.push(decision);
      for (const intent of decision.intents) {
        requireWired(!draft.pendingIntents.has(intent.orderId), 'DECISION_ORDER_ID_CONFLICT'); draft.pendingIntents.set(intent.orderId, intent);
        if (intent.side === 'buy') { const close = dataset.rawCloseFen.get(intent.symbol)?.[index]; requireWired(close && Number.isSafeInteger(close) && close > 0, 'RESERVATION_PRICE_REQUIRED'); const amount = buyCashCostFen(close, intent.requestedQty); createReservationShare(draft.kernel.base, intent.orderId, intent.symbol, intent.requestedQty, Math.min(amount, combinedFreeCash(draft)), input.windowIndex); }
      }
      checkpoint(80, 'CLOSE_DECISION', decision, cash);
    } else checkpoint(80, 'NO_DECISION_SCHEDULED', null, cash);
    combinedFreeCash(draft); draft.kernel.base.sessionIndex = input.windowIndex; draft.lastSessionDate = input.date;
    const receipt = { inputSha256: input.inputSha256, outputStateSha256: economicHash(draft), journalStart, journalEnd: draft.journal.length }; draft.sessionReceipts.set(input.date, receipt);
    const actualBase = state.kernel.base; Object.assign(actualBase, draft.kernel.base); draft.kernel.base = actualBase; Object.assign(state, draft);
    return { status: 'APPLIED', reason: null, stateSha256: wiredStateHash(state), receipt: structuredClone(receipt) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error); const status: Status = reason.includes('POLICY_REQUIRED') ? 'POLICY_REQUIRED' : reason.includes('BLOCKED_TIMING') ? 'BLOCKED_TIMING' : reason.includes('DRIFT') || reason.includes('CONFLICT') ? 'IDENTITY_CONFLICT' : 'BLOCKED_REQUIRED_FACT';
    return { status, reason, stateSha256: before, receipt: null };
  }
}

export interface EngineeringCheckpointResult extends EngineeringSessionResult {
  headSha256: string | null;
  checkpointSha256: string | null;
  lockReleased: boolean;
  published: boolean;
  durabilityVerified: boolean;
}
function nativeStore(root: string): string {
  requireWired(process.env.FAMS_RESEARCH_SANDBOX === 'offline-v1', 'OFFLINE_SANDBOX_REQUIRED');
  const absolute = path.resolve(root); requireWired(absolute === root && absolute.startsWith('/work/'), 'PRIVATE_WORK_STORE_REQUIRED');
  let current = '/';
  for (const part of absolute.split('/').filter(Boolean)) { current = path.join(current, part); const s = fs.lstatSync(current, { throwIfNoEntry: false }); requireWired(!s || (s.isDirectory() && !s.isSymbolicLink()), 'STORE_SYMLINK_OR_NON_DIRECTORY'); }
  fs.mkdirSync(absolute, { recursive: true, mode: 0o700 }); requireWired(fs.realpathSync(absolute).startsWith('/work/'), 'STORE_ESCAPE'); return absolute;
}
function readRegular(file: string): Buffer {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { const s = fs.fstatSync(fd); requireWired(s.isFile() && s.size <= 8388608, 'CHECKPOINT_FILE_TYPE_OR_SIZE'); return fs.readFileSync(fd); } finally { fs.closeSync(fd); }
}
function writeExclusive(file: string, bytes: Buffer): void {
  requireWired(bytes.length <= 8388608, 'CHECKPOINT_BYTE_LIMIT'); const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
/** Root supplies expected HEAD/state hashes out of band; a file's self hash is not authority. */
export async function persistEngineeringSession(root: string, state: WiredState, input: SessionInput,
  expectedStateSha256: string, expectedHeadSha256: string | null): Promise<EngineeringCheckpointResult> {
  root = nativeStore(root); const initialHash = wiredStateHash(state);
  requireWired(initialHash === expectedStateSha256 && /^[a-f0-9]{64}$/.test(expectedStateSha256), 'CHECKPOINT_BASELINE_HASH');
  const bindingHash = canonicalSha256(state.binding); const lock = path.join(root, `${bindingHash}.writer.lock`); const head = path.join(root, `${bindingHash}.head.json`);
  const result: EngineeringCheckpointResult = { status: 'BLOCKED_REQUIRED_FACT', reason: null, stateSha256: initialHash, receipt: null, headSha256: null, checkpointSha256: null, lockReleased: true, published: false, durabilityVerified: false };
  let fd: number;
  try { fd = fs.openSync(lock, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { ...result, status: 'IDENTITY_CONFLICT', reason: 'SESSION_ALREADY_RUNNING', lockReleased: false }; throw error; }
  const identity = fs.fstatSync(fd, { bigint: true }); const nonce = randomBytes(16).toString('hex'); let temporary: string | null = null;
  try {
    fs.writeFileSync(fd, JSON.stringify({ nonce, bindingHash, pid: process.pid })); fs.fsyncSync(fd);
    const present = fs.lstatSync(head, { throwIfNoEntry: false });
    if (present) {
      const bytes = readRegular(head); requireWired(expectedHeadSha256 !== null && sha256Bytes(bytes) === expectedHeadSha256, 'CHECKPOINT_HEAD_MOVED');
      const h = JSON.parse(bytes.toString()) as { version: string; bindingHash: string; snapshotFile: string; checkpointSha256: string; stateSha256: string };
      requireWired(h.version === WIRING_VERSION && h.bindingHash === bindingHash && /^[a-f0-9]{64}\.json$/.test(h.snapshotFile), 'CHECKPOINT_HEAD_BINDING');
      const file = readRegular(path.join(root, h.snapshotFile)); requireWired(sha256Bytes(file) === h.checkpointSha256 && h.stateSha256 === initialHash, 'CHECKPOINT_CONTENT_OR_BASELINE');
      restoreWired(JSON.parse(file.toString()), initialHash, state.binding); result.headSha256 = expectedHeadSha256; result.checkpointSha256 = h.checkpointSha256; result.durabilityVerified = true;
    } else requireWired(expectedHeadSha256 === null, 'CHECKPOINT_EXPECTED_HEAD_MISSING');
    const candidate = structuredClone(state); const stepped = await stepEngineeringSession(candidate, input);
    Object.assign(result, stepped);
    if (stepped.status !== 'APPLIED') return result;
    const audit = auditWired(state, [input], candidate, { initialStateSha256: expectedStateSha256, sessionInputsSha256: canonicalSha256(encodeState([input])), replayBindingSha256: bindingHash });
    requireWired(audit.ok, `CHECKPOINT_INDEPENDENT_AUDIT:${audit.findings.join(';')}`);
    const bytes = Buffer.from(JSON.stringify(snapshotWired(candidate)) + '\n'); const checkpointHash = sha256Bytes(bytes); const fileName = `${checkpointHash}.json`; const destination = path.join(root, fileName);
    if (fs.lstatSync(destination, { throwIfNoEntry: false })) requireWired(readRegular(destination).equals(bytes), 'CHECKPOINT_CONTENT_ADDRESS_CONFLICT');
    else writeExclusive(destination, bytes);
    const h = Buffer.from(JSON.stringify({ version: WIRING_VERSION, bindingHash, snapshotFile: fileName, checkpointSha256: checkpointHash, stateSha256: stepped.stateSha256 }) + '\n');
    temporary = path.join(root, `${bindingHash}.${nonce}.pending`); writeExclusive(temporary, h); fs.renameSync(temporary, head); temporary = null; result.published = true; result.durabilityVerified = false;
    const actualBase = state.kernel.base; Object.assign(actualBase, candidate.kernel.base); candidate.kernel.base = actualBase; Object.assign(state, candidate);
    result.headSha256 = sha256Bytes(h); result.checkpointSha256 = checkpointHash; result.stateSha256 = wiredStateHash(state);
    const directory = fs.openSync(root, 'r'); try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); } result.durabilityVerified = true; return result;
  } catch (error) {
    result.status = 'IDENTITY_CONFLICT'; const reason = error instanceof Error ? error.message : String(error);
    result.reason = result.published ? `CHECKPOINT_PUBLISHED_DURABILITY_UNCONFIRMED:${reason}` : reason;
    if (!result.published) { result.stateSha256 = initialHash; result.receipt = null; } return result;
  } finally {
    if (temporary) { try { fs.unlinkSync(temporary); } catch {} }
    const current = fs.lstatSync(lock, { bigint: true, throwIfNoEntry: false });
    if (current && current.dev === identity.dev && current.ino === identity.ino) { fs.unlinkSync(lock); result.lockReleased = true; } else result.lockReleased = false;
    fs.closeSync(fd);
  }
}
