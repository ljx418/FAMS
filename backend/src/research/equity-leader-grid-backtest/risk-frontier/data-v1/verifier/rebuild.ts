/**
 * PHASE31-DATA-ADAPTER — the VERIFIER's independent reconstruction.
 *
 * The verifier rebuilds the complete denominator from its own constants and from the sealed
 * envelopes: it enumerates the PLANNED units first and it fills them afterwards. The producer
 * does the opposite: it derives the units from the facts. The two implementations therefore
 * fail independently.
 *
 * The reconstruction streams: the planned units are never materialized as one list and the
 * raw evidence of one symbol is released before the next symbol is loaded.
 *
 * The identity of an event and the content of an event are two different things: the
 * identity is stable and the content is the original provider row. Two rows of one event
 * with a different content are a conflict, even when both of them stay unknown.
 */

import {
  Phase31ContractError,
  Phase31DataUnit,
  phase31BuildDataUnit,
  phase31CanonicalJson,
} from '../contracts.js';
import {
  Phase31VerifierAction,
  Phase31VerifierBar,
  phase31VerifierActionId,
} from './parse.js';
import { Phase31VerifierSymbol } from './loader.js';

/** The axes of the frozen denominator, in the ER0 declaration order. */
export const PHASE31_VERIFIER_AXES: readonly string[] = Object.freeze([
  'pit_membership',
  'industry_classification',
  'qfq_daily_bars',
  'raw_daily_bars',
  'trading_calendar',
  'listing_status',
  'st_risk_warning',
  'suspension_resume',
  'price_limit_status',
  'dated_order_lot_rule',
  'dated_price_limit_rule',
  'dated_regulatory_fee_schedule',
  'company_actions',
  'benchmark_b0',
  'benchmark_b1',
  'benchmark_p0_diagnostic',
]);

/** The eleven axes that carry one unit per symbol and per session. */
export const PHASE31_VERIFIER_STOCK_AXES: readonly string[] = Object.freeze([
  'pit_membership',
  'industry_classification',
  'qfq_daily_bars',
  'raw_daily_bars',
  'listing_status',
  'st_risk_warning',
  'suspension_resume',
  'price_limit_status',
  'dated_order_lot_rule',
  'dated_price_limit_rule',
  'dated_regulatory_fee_schedule',
]);

/** One planned unit of the denominator. */
export interface Phase31PlannedUnit {
  readonly axis: string;
  readonly symbol: string | null;
  readonly sessionDate: string | null;
  readonly actionKey: string | null;
}

/** The unknown reasons of the verifier. */
export const PHASE31_VERIFIER_REASONS = Object.freeze({
  pitMembership: 'historical_pit_leader_membership_authority_missing',
  industryClassification: 'historical_industry_classification_authority_missing',
  benchmarkB0: 'official_b0_ohlc_authority_missing',
  benchmarkB1: 'target_specific_official_b1_identity_missing',
  datedRule: 'dated_rule_authority_missing',
  barAbsent: 'bar_row_absent_for_session',
  listingAbsent: 'listing_date_authority_missing',
  actionEmpty: 'company_action_verified_empty_or_unresolved',
  actionUnresolved: 'company_action_required_fields_missing',
  actionDateOrder: 'company_action_date_order_invalid',
  actionMultiLeg: 'company_action_multi_leg_timing_not_representable',
  actionZero: 'company_action_zero_event',
  actionProviderFailed: 'company_action_provider_response_failed',
  actionMissing: 'company_action_provider_response_missing',
  actionIncomplete: 'company_action_provider_response_incomplete',
});

/** The Shanghai midnight of one date. */
export function phase31VerifierMidnight(date: string): string {
  return `${date}T00:00:00+08:00`;
}

/** The evidence of one fact. */
export interface Phase31VerifierReference {
  readonly path: string;
  readonly sha256: string;
}

/** The facts that the filling of one unit needs. */
export interface Phase31VerifierFillInput {
  readonly sessions: readonly string[];
  readonly benchmark: readonly Phase31VerifierBar[];
  readonly inputObservationTime: string;
  readonly benchmarkObservationTime: string;
  readonly benchmarkStatus: string;
  /** the completion time of the calendar response */
  readonly calendarObservationTime: string;
  /** the relative path and the physical digest of the evidence of one fact */
  readonly sourceOf: (symbol: string | null, key: string) => Phase31VerifierReference;
}

function verifierMissingReason(status: string, category: string, defaultReason: string): string {
  switch (status) {
    case 'FAILED': return category + '_provider_response_failed';
    case 'INCOMPLETE': return category + '_provider_response_incomplete';
    case 'MISSING': return category + '_provider_response_missing';
    default: return defaultReason;
  }
}

/** The inputs of the verifier's reconstruction. */
export interface Phase31VerifierInput extends Phase31VerifierFillInput {
  readonly symbols: readonly string[];
  /** load one symbol; the loader releases the previous symbol */
  readonly loadSymbol: (symbol: string) => Phase31VerifierSymbol;
}

/** The outcome of the verifier's reconstruction. */
export interface Phase31VerifierCounts {
  units: number;
  observed: number;
  derived: number;
  unknown: number;
  actions: number;
  duplicateActions: number;
  sessionCount: number;
  symbolCount: number;
  plannedStockUnits: number;
  plannedMarketUnits: number;
  /** the number of unknown units, by their reason */
  readonly unknownByReason: Map<string, number>;
}

/** One planned unit with the context that fills it. */
export interface Phase31VerifierYield {
  readonly planned: Phase31PlannedUnit;
  readonly symbol: Phase31VerifierSymbol | null;
  readonly resolved: Phase31VerifierResolvedAction | null;
}

/**
 * The canonical ordering tuple of one unit, as the verifier computes it.
 *
 * The tuple carries the five members of the identity of the unit, so the reader of a
 * sealed shard can recompute the identity of a row from the tuple of the shard index.
 */
export function phase31VerifierKey(input: {
  readonly axis: string;
  readonly symbol: string | null;
  readonly sessionDate: string | null;
  readonly adjustType: string;
  readonly actionKey: string | null;
}): string {
  return phase31CanonicalJson([
    input.axis,
    input.symbol,
    input.sessionDate,
    input.adjustType,
    input.actionKey,
  ]);
}

/** One resolved action of the verifier. */
export interface Phase31VerifierResolvedAction {
  readonly actionKey: string;
  readonly sessionDate: string | null;
  readonly effectiveTime: string;
  readonly valueKind: 'OBSERVED' | 'UNKNOWN';
  readonly payload: Record<string, unknown> | null;
  readonly unknownReason: string | null;
  /** the evidence key of the action */
  readonly evidenceKey: string;
}

/**
 * Do two provider rows carry the same content?
 */
export function phase31VerifierSameRow(
  left: readonly string[],
  right: readonly string[],
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/**
 * Resolve one action of the verifier.
 */
export function phase31VerifierResolveAction(
  symbol: string,
  action: Phase31VerifierAction,
  yearEnd: string,
  supplementary?: { readonly date: string; readonly evidenceKey: string },
): Phase31VerifierResolvedAction {
  const identityKnown = action.record !== null && action.ex !== null;
  const actionId = phase31VerifierActionId(symbol, action.reportYear, action.record, action.ex);
  const key = identityKnown
    ? `${symbol}|${String(action.reportYear)}|${actionId}`
    : `${symbol}|${String(action.reportYear)}|UNRESOLVED_ROW:${String(action.rowIndex)}`;
  const dividendKey = `dividend-${symbol}-${String(action.reportYear)}`;
  const unknown = (
    reason: string,
    sessionDate: string | null,
    effectiveTime: string,
    evidenceKey: string,
  ): Phase31VerifierResolvedAction => ({
    actionKey: key,
    sessionDate,
    effectiveTime,
    valueKind: 'UNKNOWN',
    payload: null,
    unknownReason: reason,
    evidenceKey,
  });
  const absent: string[] = [];
  if (action.announce === null) absent.push('announcementDate');
  if (action.record === null) absent.push('recordDate');
  if (action.ex === null) absent.push('exDate');
  if (action.cash === null) absent.push('cashPerShareBeforeTax');
  if (action.ratio === null) absent.push('shareRatio');
  if (absent.length > 0) {
    return unknown(
      `${PHASE31_VERIFIER_REASONS.actionUnresolved}:${absent.slice().sort().join(',')}`,
      action.ex,
      action.ex === null ? phase31VerifierMidnight(yearEnd) : phase31VerifierMidnight(action.ex),
      dividendKey,
    );
  }
  const cash = action.cash as number;
  const ratio = action.ratio as number;
  const cashPositive = cash > 0;
  const ratioPositive = ratio > 0;
  if (!cashPositive && !ratioPositive) {
    return unknown(
      PHASE31_VERIFIER_REASONS.actionZero,
      action.ex,
      phase31VerifierMidnight(action.ex as string),
      dividendKey,
    );
  }
  const listingDate = action.listing ?? supplementary?.date ?? null;
  const listingKey =
    action.listing !== null ? dividendKey : (supplementary?.evidenceKey ?? dividendKey);
  if (cashPositive && action.pay === null) {
    return unknown(
      `${PHASE31_VERIFIER_REASONS.actionUnresolved}:payDate`,
      action.ex,
      phase31VerifierMidnight(action.ex as string),
      dividendKey,
    );
  }
  if (ratioPositive && listingDate === null) {
    return unknown(
      `${PHASE31_VERIFIER_REASONS.actionUnresolved}:stockMarketDate`,
      action.ex,
      phase31VerifierMidnight(action.ex as string),
      dividendKey,
    );
  }
  const announce = action.announce as string;
  const record = action.record as string;
  const ex = action.ex as string;
  if (announce > record || record >= ex) {
    return unknown(
      PHASE31_VERIFIER_REASONS.actionDateOrder,
      ex,
      phase31VerifierMidnight(ex),
      dividendKey,
    );
  }
  if (action.pay !== null && action.pay < ex) {
    return unknown(
      PHASE31_VERIFIER_REASONS.actionDateOrder,
      ex,
      phase31VerifierMidnight(ex),
      dividendKey,
    );
  }
  if (listingDate !== null && listingDate < ex) {
    return unknown(
      PHASE31_VERIFIER_REASONS.actionDateOrder,
      ex,
      phase31VerifierMidnight(ex),
      listingKey,
    );
  }
  if (cashPositive && ratioPositive && action.pay !== null && action.pay !== listingDate) {
    return unknown(
      PHASE31_VERIFIER_REASONS.actionMultiLeg,
      ex,
      phase31VerifierMidnight(ex),
      listingKey,
    );
  }
  const actionType = cashPositive
    ? ratioPositive
      ? 'MIXED'
      : 'CASH_DIVIDEND'
    : 'STOCK_DIVIDEND';
  return {
    actionKey: key,
    sessionDate: ex,
    effectiveTime: phase31VerifierMidnight(ex),
    valueKind: 'OBSERVED',
    payload: {
      actionId,
      actionType,
      announcementDate: announce,
      recordDate: record,
      exDate: ex,
      payDate: action.pay,
      cashPerShare: cash,
      shareRatio: ratio,
    },
    unknownReason: null,
    evidenceKey: listingKey,
  };
}

/**
 * Resolve the actions of one symbol-year.
 *
 * The verifier resolves them with its own code. A duplicate identical row is counted and
 * dropped; a second row with the same identity and a different content is a conflict.
 */
export function phase31VerifierResolveActions(
  symbol: string,
  group: {
    readonly year: number;
    readonly status: string;
    readonly actions: readonly Phase31VerifierAction[];
  },
  counts: Phase31VerifierCounts,
  count = true,
  supplementary?: { readonly date: string; readonly evidenceKey: string },
): readonly Phase31VerifierResolvedAction[] {
  const yearEnd = `${String(group.year)}-12-31`;
  if (group.status !== 'SUCCESS' && group.status !== 'VERIFIED_EMPTY') {
    if (count) counts.actions += 1;
    return [
      {
        actionKey: `${symbol}|${String(group.year)}|VERIFIED_EMPTY_OR_UNRESOLVED`,
        sessionDate: null,
        effectiveTime: phase31VerifierMidnight(yearEnd),
        valueKind: 'UNKNOWN',
        payload: null,
        unknownReason: group.status === 'MISSING' ? PHASE31_VERIFIER_REASONS.actionMissing
          : group.status === 'INCOMPLETE' ? PHASE31_VERIFIER_REASONS.actionIncomplete
          : PHASE31_VERIFIER_REASONS.actionProviderFailed,
        evidenceKey: `dividend-${symbol}-${String(group.year)}`,
      },
    ];
  }
  const resolved: Phase31VerifierResolvedAction[] = [];
  const identities = new Map<string, { readonly action: Phase31VerifierResolvedAction; readonly raw: readonly string[] }>();
  for (const action of group.actions) {
    const candidate = phase31VerifierResolveAction(symbol, action, yearEnd, supplementary);
    const known = identities.get(candidate.actionKey);
    if (known !== undefined) {
      // The CONTENT of the event is the original provider row.
      if (!phase31VerifierSameRow(known.raw, action.raw)) {
        throw new Phase31ContractError(
          'action-conflict',
          `the symbol ${symbol} carries two rows with the identity ${candidate.actionKey} and a different content`,
        );
      }
      if (count) counts.duplicateActions += 1;
      continue;
    }
    identities.set(candidate.actionKey, { action: candidate, raw: action.raw });
    resolved.push(candidate);
  }
  if (resolved.length === 0) {
    if (count) counts.actions += 1;
    return [
      {
        actionKey: `${symbol}|${String(group.year)}|VERIFIED_EMPTY_OR_UNRESOLVED`,
        sessionDate: null,
        effectiveTime: phase31VerifierMidnight(yearEnd),
        valueKind: 'UNKNOWN',
        payload: null,
        unknownReason: PHASE31_VERIFIER_REASONS.actionEmpty,
        evidenceKey: `dividend-${symbol}-${String(group.year)}`,
      },
    ];
  }
  if (count) counts.actions += resolved.length;
  resolved.sort((left, right) => {
    const leftDate = left.sessionDate ?? '';
    const rightDate = right.sessionDate ?? '';
    if (leftDate !== rightDate) return leftDate < rightDate ? -1 : 1;
    return left.actionKey < right.actionKey ? -1 : left.actionKey > right.actionKey ? 1 : 0;
  });
  return resolved;
}

/**
 * The evidence key of one unit.
 *
 * The key scheme is the one of the producer: the calendar, the diagnostic benchmark, the
 * universe projection, the dated rule authorities, the listing, the bars and the dividend
 * envelopes.
 */
export function evidenceKeyOf(
  axis: string,
  symbol: string | null,
  planned?: { readonly actionKey: string | null },
): string {
  if (axis === 'trading_calendar') return 'calendar';
  if (axis === 'benchmark_p0_diagnostic') return 'benchmark-p0';
  if (axis === 'pit_membership' || axis === 'industry_classification') return 'universe';
  if (
    axis === 'price_limit_status' ||
    axis === 'dated_order_lot_rule' ||
    axis === 'dated_price_limit_rule' ||
    axis === 'dated_regulatory_fee_schedule'
  ) {
    return 'rules';
  }
  if (axis === 'listing_status') return `${symbol}-listing`;
  if (axis === 'qfq_daily_bars' || axis === 'raw_daily_bars') {
    return `${symbol}-${axis === 'qfq_daily_bars' ? 'qfq' : 'raw'}`;
  }
  if (axis === 'st_risk_warning' || axis === 'suspension_resume') return `${symbol}-raw`;
  if (axis === 'company_actions') {
    const parts = (planned?.actionKey ?? '').split('|');
    const year = parts.length >= 2 ? parts[1] : '';
    return `dividend-${symbol}-${year}`;
  }
  return axis;
}

/**
 * Enumerate the planned units of the denominator.
 *
 * The enumeration is the verifier's own reconstruction of `1104 × N + A`: eleven stock axes
 * per symbol and session, the calendar, three benchmark axes and the company actions. The
 * units are yielded in the canonical order of §7 and they are never materialized as a list.
 */
export function* phase31VerifierPlannedUnits(
  input: Phase31VerifierInput,
  counts: Phase31VerifierCounts,
): Generator<Phase31VerifierYield> {
  const sessions = [...input.sessions].sort();
  const symbols = [...input.symbols].sort();
  counts.sessionCount = sessions.length;
  counts.symbolCount = symbols.length;

  for (const axis of PHASE31_VERIFIER_AXES) {
    if (axis === 'trading_calendar') {
      for (const session of sessions) {
        counts.plannedMarketUnits += 1;
        yield {
          planned: { axis, symbol: null, sessionDate: session, actionKey: null },
          symbol: null,
          resolved: null,
        };
      }
      continue;
    }
    if (axis === 'benchmark_b0' || axis === 'benchmark_b1' || axis === 'benchmark_p0_diagnostic') {
      for (const session of sessions) {
        counts.plannedMarketUnits += 1;
        yield {
          planned: { axis, symbol: null, sessionDate: session, actionKey: null },
          symbol: null,
          resolved: null,
        };
      }
      continue;
    }
    if (axis === 'company_actions') {
      for (const symbol of symbols) {
        const loaded = input.loadSymbol(symbol);
        const collected: Phase31VerifierResolvedAction[] = [];
        for (const group of loaded.actions) {
          const supplementary = loaded.supplementaryTiming.get(group.year);
          for (const action of phase31VerifierResolveActions(
            symbol,
            group,
            counts,
            true,
            supplementary === undefined
              ? undefined
              : { date: supplementary.date, evidenceKey: supplementary.path },
          )) {
            collected.push(action);
          }
        }
        collected.sort((left, right) => {
          const leftDate = left.sessionDate ?? '';
          const rightDate = right.sessionDate ?? '';
          if (leftDate !== rightDate) return leftDate < rightDate ? -1 : 1;
          return left.actionKey < right.actionKey ? -1 : left.actionKey > right.actionKey ? 1 : 0;
        });
        for (const action of collected) {
          yield {
            planned: {
              axis,
              symbol,
              sessionDate: action.sessionDate,
              actionKey: action.actionKey,
            },
            symbol: loaded,
            resolved: action,
          };
        }
      }
      continue;
    }
    for (const symbol of symbols) {
      const loaded = input.loadSymbol(symbol);
      for (const session of sessions) {
        counts.plannedStockUnits += 1;
        yield {
          planned: { axis, symbol, sessionDate: session, actionKey: null },
          symbol: loaded,
          resolved: null,
        };
      }
    }
  }
}

/**
 * Fill one planned unit of the verifier.
 */
export function phase31VerifierFill(
  planned: Phase31PlannedUnit,
  input: Phase31VerifierFillInput,
  loaded: Phase31VerifierSymbol | null,
  resolved: Phase31VerifierResolvedAction | null,
): Phase31DataUnit {
  const symbol = planned.symbol;
  const session = planned.sessionDate;
  const observation =
    symbol === null || loaded === null
      ? input.inputObservationTime
      : loaded.observationTime;
  const sourceKey = evidenceKeyOf(planned.axis, symbol, planned);
  const source = input.sourceOf(symbol, sourceKey);
  const unknown = (reason: string, time = observation): Phase31DataUnit =>
    phase31BuildDataUnit({
      axis: planned.axis,
      symbol,
      sessionDate: session,
      adjustType: planned.axis === 'qfq_daily_bars' ? 'qfq'
        : planned.axis === 'raw_daily_bars' ? 'raw' : 'none',
      observationTime: time,
      effectiveTime:
        session === null ? phase31VerifierMidnight('1970-01-01') : phase31VerifierMidnight(session),
      valueKind: 'UNKNOWN',
      grade: 'U',
      evidenceProfile: 'DEVELOPMENT_REPLAY',
      exposureStatus: 'EXPOSED',
      sourcePath: source.path,
      sourceSha256: source.sha256,
      unknownReason: reason,
      payload: null,
      actionKey: planned.actionKey,
    });
  switch (planned.axis) {
    case 'trading_calendar': {
      return phase31BuildDataUnit({
        axis: planned.axis,
        symbol: null,
        sessionDate: session,
        adjustType: 'none',
        observationTime: input.calendarObservationTime,
        effectiveTime: phase31VerifierMidnight(session as string),
        valueKind: 'OBSERVED',
        grade: 'C',
        evidenceProfile: 'DEVELOPMENT_REPLAY',
        exposureStatus: 'EXPOSED',
        sourcePath: input.sourceOf(null, 'calendar').path,
        sourceSha256: input.sourceOf(null, 'calendar').sha256,
        unknownReason: null,
        payload: {
          date: session,
          isOpen: true,
          sessionIndex: input.sessions.indexOf(session as string) + 1,
        },
      });
    }
    case 'benchmark_b0':
    case 'benchmark_b1': {
      return unknown(
        planned.axis === 'benchmark_b0'
          ? PHASE31_VERIFIER_REASONS.benchmarkB0
          : PHASE31_VERIFIER_REASONS.benchmarkB1,
      );
    }
    case 'benchmark_p0_diagnostic': {
      const row = input.benchmark.find((candidate) => candidate.date === session);
      if (row === undefined) {
        return unknown(verifierMissingReason(input.benchmarkStatus, 'bar', PHASE31_VERIFIER_REASONS.barAbsent), input.benchmarkObservationTime);
      }
      return phase31BuildDataUnit({
        axis: planned.axis,
        symbol: null,
        sessionDate: session,
        adjustType: 'none',
        observationTime: input.benchmarkObservationTime,
        effectiveTime: phase31VerifierMidnight(session as string),
        valueKind: 'OBSERVED',
        grade: 'C',
        evidenceProfile: 'DEVELOPMENT_REPLAY',
        exposureStatus: 'EXPOSED',
        sourcePath: input.sourceOf(null, 'benchmark-p0').path,
        sourceSha256: input.sourceOf(null, 'benchmark-p0').sha256,
        unknownReason: null,
        payload: {
          date: session,
          open: row.open,
          high: row.high,
          low: row.low,
          close: row.close,
        },
      });
    }
    case 'company_actions': {
      if (resolved === null) {
        throw new Phase31ContractError(
          'action-missing',
          `the verifier lost the action ${String(planned.actionKey)}`,
        );
      }
      const actionTime =
        loaded === null
          ? observation
          : (loaded.actions.find((group) => group.year === Number(planned.actionKey?.split('|')[1] ?? '-1'))
              ?.observationTime ?? observation);
      return phase31BuildDataUnit({
        axis: planned.axis,
        symbol,
        sessionDate: resolved.sessionDate,
        adjustType: 'none',
        observationTime: actionTime,
        effectiveTime: resolved.effectiveTime,
        valueKind: resolved.valueKind,
        grade: resolved.valueKind === 'OBSERVED' ? 'C' : 'U',
        evidenceProfile: 'DEVELOPMENT_REPLAY',
        exposureStatus: 'EXPOSED',
        sourcePath: input.sourceOf(symbol, resolved.evidenceKey).path,
        sourceSha256: input.sourceOf(symbol, resolved.evidenceKey).sha256,
        unknownReason: resolved.unknownReason,
        payload: resolved.payload,
        actionKey: resolved.actionKey,
      });
    }
    case 'pit_membership':
      // The axes without a response carry the observation time of the input seal.
      return unknown(PHASE31_VERIFIER_REASONS.pitMembership, input.inputObservationTime);
    case 'industry_classification':
      return unknown(
        PHASE31_VERIFIER_REASONS.industryClassification,
        input.inputObservationTime,
      );
    case 'price_limit_status':
    case 'dated_order_lot_rule':
    case 'dated_price_limit_rule':
    case 'dated_regulatory_fee_schedule':
      return unknown(PHASE31_VERIFIER_REASONS.datedRule, input.inputObservationTime);
    case 'qfq_daily_bars':
    case 'raw_daily_bars': {
      const adjustType = planned.axis === 'qfq_daily_bars' ? 'qfq' : 'raw';
      const rows = loaded === null ? [] : (loaded.bars.get(adjustType) ?? []);
      const row = rows.find((candidate) => candidate.date === session);
      const barTime =
        loaded === null
          ? observation
          : adjustType === 'qfq'
            ? loaded.qfqObservationTime
            : loaded.rawObservationTime;
      if (row === undefined) {
        return unknown(verifierMissingReason((adjustType === 'qfq' ? loaded?.qfqStatus : loaded?.rawStatus) ?? 'MISSING', 'bar', PHASE31_VERIFIER_REASONS.barAbsent), barTime);
      }
      return phase31BuildDataUnit({
        axis: planned.axis,
        symbol,
        sessionDate: session,
        adjustType,
        observationTime: barTime,
        effectiveTime: phase31VerifierMidnight(session as string),
        valueKind: 'OBSERVED',
        grade: 'C',
        evidenceProfile: 'DEVELOPMENT_REPLAY',
        exposureStatus: 'EXPOSED',
        sourcePath: input.sourceOf(symbol, `${symbol}-${adjustType}`).path,
        sourceSha256: input.sourceOf(symbol, `${symbol}-${adjustType}`).sha256,
        unknownReason: null,
        payload: {
          date: session,
          open: row.open,
          high: row.high,
          low: row.low,
          close: row.close,
          volume: row.volume,
        },
      });
    }
    case 'listing_status': {
      const listing = loaded === null ? undefined : loaded.listing;
      if (listing === undefined || listing.ipo === null) {
        return unknown(verifierMissingReason(loaded?.listingStatus ?? 'MISSING', 'listing', PHASE31_VERIFIER_REASONS.listingAbsent), loaded?.observationTime ?? input.inputObservationTime);
      }
      const delisted = listing.out !== null && (session as string) > listing.out;
      const listed = (session as string) >= listing.ipo && !delisted;
      return phase31BuildDataUnit({
        axis: planned.axis,
        symbol,
        sessionDate: session,
        adjustType: 'none',
        observationTime: observation,
        effectiveTime: phase31VerifierMidnight(session as string),
        valueKind: 'DERIVED',
        grade: 'C',
        evidenceProfile: 'DEVELOPMENT_REPLAY',
        exposureStatus: 'EXPOSED',
        sourcePath: input.sourceOf(symbol, `${symbol}-listing`).path,
        sourceSha256: input.sourceOf(symbol, `${symbol}-listing`).sha256,
        unknownReason: null,
        payload: {
          status: listed ? 'LISTED' : delisted ? 'DELISTED' : 'NOT_YET_LISTED',
          listingDate: listing.ipo,
          delistingDate: listing.out,
        },
      });
    }
    case 'st_risk_warning':
    case 'suspension_resume': {
      const rows = loaded === null ? [] : (loaded.bars.get('raw') ?? []);
      const row = rows.find((candidate) => candidate.date === session);
      const barTime = loaded === null ? observation : loaded.rawObservationTime;
      if (row === undefined) {
        return unknown(verifierMissingReason(loaded?.rawStatus ?? 'MISSING', 'bar', PHASE31_VERIFIER_REASONS.barAbsent), barTime);
      }
      return phase31BuildDataUnit({
        axis: planned.axis,
        symbol,
        sessionDate: session,
        adjustType: 'none',
        observationTime: barTime,
        effectiveTime: phase31VerifierMidnight(session as string),
        valueKind: 'OBSERVED',
        grade: 'C',
        evidenceProfile: 'DEVELOPMENT_REPLAY',
        exposureStatus: 'EXPOSED',
        sourcePath: input.sourceOf(symbol, `${symbol}-raw`).path,
        sourceSha256: input.sourceOf(symbol, `${symbol}-raw`).sha256,
        unknownReason: null,
        payload:
          planned.axis === 'st_risk_warning'
            ? { isSt: row.isST === '1', label: row.isST === '1' ? 'ST' : 'NORMAL' }
            : {
                status: row.tradestatus === '1' ? 'TRADABLE' : 'SUSPENDED',
                allowedActions: row.tradestatus === '1' ? ['buy', 'sell'] : [],
              },
      });
    }
    default:
      return unknown(PHASE31_VERIFIER_REASONS.datedRule);
  }
}
