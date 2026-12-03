/**
 * PHASE31-DATA-ADAPTER — the PRODUCER's normalizer.
 *
 * The normalizer builds the complete normalized denominator of contract 121 §6 and it emits
 * it in the canonical order of §7. It streams: the complete row set is never materialized
 * and the raw evidence of one symbol is never held while another symbol is loaded.
 *
 * Every row carries the completion time of ITS OWN response: the calendar answers at its
 * own moment, the listing answers at its own moment, the raw history and the qfq history
 * answer at their own moments, every report year of the dividends answers at its own
 * moment and only the rows without a response carry the observation time of the input
 * seal.
 *
 * The normalizer owns the producer's view of the denominator. The independent verifier
 * rebuilds the same denominator from its own implementation and its own constants.
 */

import {
  PHASE31_ER0_SCHEMA_VERSION,
  Phase31DataUnit,
  Phase31ContractError,
  phase31BuildDataUnit,
  phase31CanonicalJson,
} from '../contracts.js';
import {
  Phase31ActionCandidate,
  Phase31BarRow,
  phase31ActionIdentity,
} from './parse.js';

/** The Shanghai midnight of one calendar date. */
export function phase31ShanghaiMidnight(date: string): string {
  return `${date}T00:00:00+08:00`;
}

/** The fixed unknown reasons of the frozen axes. */
export const PHASE31_UNKNOWN_REASONS = Object.freeze({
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

function producerAbsentReason(kind: 'bar' | 'listing', status: string, ordinary: string): string {
  if (status === 'MISSING') return `${kind}_provider_response_missing`;
  if (status === 'FAILED') return `${kind}_provider_response_failed`;
  if (status === 'INCOMPLETE') return `${kind}_provider_response_incomplete`;
  return ordinary;
}

/** The canonical order of the sixteen ER0 axes. */
export const PHASE31_AXIS_ORDER: readonly string[] = Object.freeze([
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

/** The stock axes that are computed for every symbol and every session. */
export const PHASE31_STOCK_AXES: readonly string[] = Object.freeze([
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

/** One unit and its canonical ordering tuple. */
export interface Phase31ProducedUnit {
  readonly unit: Phase31DataUnit;
  /** the canonical tuple of the unit: axis, symbol, session date, adjust type, action key */
  readonly key: string;
}

/**
 * The canonical ordering tuple of one unit.
 *
 * The tuple is the canonical JSON of the five members of the identity of the unit, so the
 * reader of a sealed shard can recompute the identity of the row from the tuple of the
 * shard index and it can compare the two sides of the dual root.
 */
export function phase31UnitKey(input: {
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

/** The bundle of one symbol, as the normalizer sees it. */
export interface Phase31NormalizeSymbol {
  readonly symbol: string;
  readonly ipoDate: string | null;
  readonly outDate: string | null;
  /** the completion time of the listing response */
  readonly observationTime: string;
  /** the completion time of the raw history response */
  readonly rawObservationTime: string;
  /** the completion time of the qfq history response */
  readonly qfqObservationTime: string;
  readonly listingStatus: string;
  readonly rawStatus: string;
  readonly qfqStatus: string;
  readonly raw: readonly Phase31BarRow[];
  readonly qfq: readonly Phase31BarRow[];
  readonly actions: readonly {
    readonly year: number;
    /** the completion time of the dividend response of the report year */
    readonly observationTime: string;
    /** the status of the dividend response */
    readonly status: string;
    readonly candidates: readonly Phase31ActionCandidate[];
  }[];
  /** the supplementary listing timing of the symbol, by report year */
  readonly supplementaryTiming: ReadonlyMap<
    number,
    { readonly date: string; readonly path: string; readonly sha256: string }
  >;
}

/** The evidence of one fact. */
export interface Phase31SourceReference {
  readonly path: string;
  readonly sha256: string;
}

/** The inputs of the producer's normalizer. */
export interface Phase31NormalizeInput {
  readonly sessions: readonly string[];
  readonly symbols: readonly string[];
  /** load the bundle of one symbol; the previous bundle is released by the loader */
  readonly loadSymbol: (symbol: string) => Phase31NormalizeSymbol;
  /** the diagnostic benchmark of the run */
  readonly benchmark: readonly Phase31BarRow[];
  readonly benchmarkObservationTime: string;
  readonly benchmarkStatus: string;
  /** the completion time of the calendar response */
  readonly calendarObservationTime: string;
  /** the observation time of the sealed input */
  readonly inputObservationTime: string;
  /** the counters of the normalization */
  readonly counters: Phase31NormalizeCounts;
  /** the relative path and the physical digest of the evidence of one fact */
  readonly sourceOf: (symbol: string | null, key: string) => Phase31SourceReference;
}

/** The counters of one normalization. */
export interface Phase31NormalizeCounts {
  units: number;
  observed: number;
  derived: number;
  unknown: number;
  actions: number;
  duplicateActions: number;
  sessionCount: number;
  symbolCount: number;
  /** the number of unknown units, by their reason */
  readonly unknownByReason: Map<string, number>;
}

/** One normalized action, as the producer resolves it. */
export interface Phase31ResolvedAction {
  readonly actionKey: string;
  readonly sessionDate: string | null;
  readonly effectiveTime: string;
  readonly valueKind: 'OBSERVED' | 'UNKNOWN';
  readonly payload: Record<string, unknown> | null;
  readonly unknownReason: string | null;
  /** the evidence key of the action: the dividend response or the supplementary table */
  readonly evidenceKey: string;
}

/**
 * Are two provider rows the same content?
 *
 * The comparison uses the ORIGINAL strings of the rows: two rows of one event with a
 * different content are a conflict, even when both of them resolve to an unknown event.
 */
export function phase31SameRawRow(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  for (const [index, value] of left.entries()) {
    if (value !== right[index]) return false;
  }
  return true;
}

/**
 * Resolve one company action.
 *
 * The event key and the content of the event are two different things: the key identifies
 * the event and the content is compared with the original provider row. A row that misses
 * an identity date keeps its own placeholder and it is never merged with another row.
 *
 * The resolution never simplifies an action that the ER0 structure cannot represent: a
 * missing required field, a broken date order, a zero event and a multi-leg timing all stay
 * UNKNOWN and they keep their original row.
 */
export function phase31ResolveAction(input: {
  readonly symbol: string;
  readonly candidate: Phase31ActionCandidate;
  readonly symbolYearEnd: string;
  /** the supplementary listing timing of the report year, when the provider carries one */
  readonly supplementary?: { readonly date: string; readonly evidenceKey: string };
}): Phase31ResolvedAction {
  const symbol = input.symbol;
  const candidate = input.candidate;
  const year = candidate.reportYear;
  const identityKnown = candidate.recordDate !== null && candidate.exDate !== null;
  const actionId = phase31ActionIdentity({
    symbol,
    reportYear: candidate.reportYear,
    recordDate: candidate.recordDate,
    exDate: candidate.exDate,
  });
  // The key of an event is stable: an event with a known identity keeps its identity even
  // when another field of the event is missing and the event stays unknown.
  const actionKey = identityKnown
    ? `${symbol}|${String(year)}|${actionId}`
    : `${symbol}|${String(year)}|UNRESOLVED_ROW:${String(candidate.providerRowIndex)}`;
  const unresolved = (
    reason: string,
    sessionDate: string | null,
    effectiveTime: string,
    evidenceKey: string,
  ): Phase31ResolvedAction => ({
    actionKey,
    sessionDate,
    effectiveTime,
    valueKind: 'UNKNOWN',
    payload: null,
    unknownReason: reason,
    evidenceKey,
  });
  const missing: string[] = [];
  if (candidate.announcementDate === null) missing.push('announcementDate');
  if (candidate.recordDate === null) missing.push('recordDate');
  if (candidate.exDate === null) missing.push('exDate');
  if (candidate.cashPerShare === null) missing.push('cashPerShareBeforeTax');
  if (candidate.shareRatio === null) missing.push('shareRatio');
  if (missing.length > 0) {
    return unresolved(
      `${PHASE31_UNKNOWN_REASONS.actionUnresolved}:${missing.slice().sort().join(',')}`,
      candidate.exDate,
      candidate.exDate === null
        ? phase31ShanghaiMidnight(input.symbolYearEnd)
        : phase31ShanghaiMidnight(candidate.exDate),
      `dividend-${symbol}-${String(year)}`,
    );
  }
  const cash = candidate.cashPerShare as number;
  const share = candidate.shareRatio as number;
  const hasCash = cash > 0;
  const hasShare = share > 0;
  if (!hasCash && !hasShare) {
    return unresolved(
      PHASE31_UNKNOWN_REASONS.actionZero,
      candidate.exDate,
      phase31ShanghaiMidnight(candidate.exDate as string),
      `dividend-${symbol}-${String(year)}`,
    );
  }
  // The supplementary listing timing is a traceable evidence table: it is used only when
  // the provider row does not carry the listing timing itself.
  const listingFromProvider = candidate.stockMarketDate;
  const listingFromSupplementary = input.supplementary?.date ?? null;
  const listingDate = listingFromProvider ?? listingFromSupplementary;
  const listingEvidence =
    listingFromProvider !== null
      ? `dividend-${symbol}-${String(year)}`
      : (input.supplementary?.evidenceKey ?? `dividend-${symbol}-${String(year)}`);
  if (hasCash && candidate.payDate === null) {
    return unresolved(
      `${PHASE31_UNKNOWN_REASONS.actionUnresolved}:payDate`,
      candidate.exDate,
      phase31ShanghaiMidnight(candidate.exDate as string),
      `dividend-${symbol}-${String(year)}`,
    );
  }
  if (hasShare && listingDate === null) {
    return unresolved(
      `${PHASE31_UNKNOWN_REASONS.actionUnresolved}:stockMarketDate`,
      candidate.exDate,
      phase31ShanghaiMidnight(candidate.exDate as string),
      `dividend-${symbol}-${String(year)}`,
    );
  }
  const announcement = candidate.announcementDate as string;
  const record = candidate.recordDate as string;
  const ex = candidate.exDate as string;
  if (!(announcement <= record && record < ex)) {
    return unresolved(
      PHASE31_UNKNOWN_REASONS.actionDateOrder,
      ex,
      phase31ShanghaiMidnight(ex),
      `dividend-${symbol}-${String(year)}`,
    );
  }
  if (candidate.payDate !== null && candidate.payDate < ex) {
    return unresolved(
      PHASE31_UNKNOWN_REASONS.actionDateOrder,
      ex,
      phase31ShanghaiMidnight(ex),
      `dividend-${symbol}-${String(year)}`,
    );
  }
  if (listingDate !== null && listingDate < ex) {
    return unresolved(
      PHASE31_UNKNOWN_REASONS.actionDateOrder,
      ex,
      phase31ShanghaiMidnight(ex),
      listingEvidence,
    );
  }
  if (hasCash && hasShare && candidate.payDate !== null && candidate.payDate !== listingDate) {
    return unresolved(
      PHASE31_UNKNOWN_REASONS.actionMultiLeg,
      ex,
      phase31ShanghaiMidnight(ex),
      listingEvidence,
    );
  }
  const actionType = hasCash && hasShare ? 'MIXED' : hasShare ? 'STOCK_DIVIDEND' : 'CASH_DIVIDEND';
  return {
    actionKey,
    sessionDate: ex,
    effectiveTime: phase31ShanghaiMidnight(ex),
    valueKind: 'OBSERVED',
    payload: {
      actionId,
      actionType,
      announcementDate: announcement,
      recordDate: record,
      exDate: ex,
      payDate: candidate.payDate,
      cashPerShare: cash,
      shareRatio: share,
    },
    unknownReason: null,
    evidenceKey: listingEvidence,
  };
}

/**
 * Build one unit of the frozen axes.
 */
function phase31UnknownUnit(input: {
  readonly axis: string;
  readonly symbol: string | null;
  readonly sessionDate: string;
  readonly adjustType: string;
  readonly observationTime: string;
  readonly sourcePath: string;
  readonly sourceSha256: string;
  readonly reason: string;
}): Phase31DataUnit {
  return phase31BuildDataUnit({
    axis: input.axis,
    symbol: input.symbol,
    sessionDate: input.sessionDate,
    adjustType: input.adjustType,
    observationTime: input.observationTime,
    effectiveTime: phase31ShanghaiMidnight(input.sessionDate),
    valueKind: 'UNKNOWN',
    grade: 'U',
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    exposureStatus: 'EXPOSED',
    sourcePath: input.sourcePath,
    sourceSha256: input.sourceSha256,
    unknownReason: input.reason,
    payload: null,
  });
}

/**
 * Emit the complete normalized denominator of the producer.
 *
 * The generator yields the units in the canonical order and it never materializes the
 * complete row set.
 */
export function* phase31ProducerUnits(
  input: Phase31NormalizeInput,
): Generator<Phase31ProducedUnit> {
  const sessions = [...input.sessions].sort();
  const symbols = [...input.symbols].sort();
  const counters = input.counters;
  counters.sessionCount = sessions.length;
  counters.symbolCount = symbols.length;

  const countUnknown = (reason: string): void => {
    const known = counters.unknownByReason.get(reason) ?? 0;
    counters.unknownByReason.set(reason, known + 1);
  };

  for (const axis of PHASE31_AXIS_ORDER) {
    if (axis === 'trading_calendar') {
      let index = 0;
      for (const session of sessions) {
        index += 1;
        counters.observed += 1;
        counters.units += 1;
        const reference = input.sourceOf(null, 'calendar');
        yield {
          unit: phase31BuildDataUnit({
            axis,
            symbol: null,
            sessionDate: session,
            adjustType: 'none',
            observationTime: input.calendarObservationTime,
            effectiveTime: phase31ShanghaiMidnight(session),
            valueKind: 'OBSERVED',
            grade: 'C',
            evidenceProfile: 'DEVELOPMENT_REPLAY',
            exposureStatus: 'EXPOSED',
            sourcePath: reference.path,
            sourceSha256: reference.sha256,
            unknownReason: null,
            payload: { date: session, isOpen: true, sessionIndex: index },
          }),
          key: phase31UnitKey({
            axis,
            symbol: null,
            sessionDate: session,
            adjustType: 'none',
            actionKey: null,
          }),
        };
      }
      continue;
    }
    if (axis === 'benchmark_b0' || axis === 'benchmark_b1') {
      for (const session of sessions) {
        counters.unknown += 1;
        counters.units += 1;
        countUnknown(
          axis === 'benchmark_b0'
            ? PHASE31_UNKNOWN_REASONS.benchmarkB0
            : PHASE31_UNKNOWN_REASONS.benchmarkB1,
        );
        const reference = input.sourceOf(null, axis);
        yield {
          unit: phase31UnknownUnit({
            axis,
            symbol: null,
            sessionDate: session,
            adjustType: 'none',
            observationTime: input.inputObservationTime,
            sourcePath: reference.path,
            sourceSha256: reference.sha256,
            reason:
              axis === 'benchmark_b0'
                ? PHASE31_UNKNOWN_REASONS.benchmarkB0
                : PHASE31_UNKNOWN_REASONS.benchmarkB1,
          }),
          key: phase31UnitKey({
            axis,
            symbol: null,
            sessionDate: session,
            adjustType: 'none',
            actionKey: null,
          }),
        };
      }
      continue;
    }
    if (axis === 'benchmark_p0_diagnostic') {
      const byDate = new Map<string, Phase31BarRow>();
      for (const row of input.benchmark) {
        byDate.set(row.date, row);
      }
      for (const session of sessions) {
        const row = byDate.get(session);
        const reference = input.sourceOf(null, 'benchmark-p0');
        if (row === undefined) {
          counters.unknown += 1;
          counters.units += 1;
          countUnknown(producerAbsentReason('bar', input.benchmarkStatus, PHASE31_UNKNOWN_REASONS.barAbsent));
          yield {
            unit: phase31UnknownUnit({
              axis,
              symbol: null,
              sessionDate: session,
              adjustType: 'none',
              observationTime: input.benchmarkObservationTime,
              sourcePath: reference.path,
              sourceSha256: reference.sha256,
              reason: producerAbsentReason('bar', input.benchmarkStatus, PHASE31_UNKNOWN_REASONS.barAbsent),
            }),
            key: phase31UnitKey({
              axis,
              symbol: null,
              sessionDate: session,
              adjustType: 'none',
              actionKey: null,
            }),
          };
          continue;
        }
        counters.observed += 1;
        counters.units += 1;
        yield {
          unit: phase31BuildDataUnit({
            axis,
            symbol: null,
            sessionDate: session,
            adjustType: 'none',
            observationTime: input.benchmarkObservationTime,
            effectiveTime: phase31ShanghaiMidnight(session),
            valueKind: 'OBSERVED',
            grade: 'C',
            evidenceProfile: 'DEVELOPMENT_REPLAY',
            exposureStatus: 'EXPOSED',
            sourcePath: reference.path,
            sourceSha256: reference.sha256,
            unknownReason: null,
            payload: {
              date: session,
              open: row.open,
              high: row.high,
              low: row.low,
              close: row.close,
            },
          }),
          key: phase31UnitKey({
            axis,
            symbol: null,
            sessionDate: session,
            adjustType: 'none',
            actionKey: null,
          }),
        };
      }
      continue;
    }
    for (const symbol of symbols) {
      const bundle = input.loadSymbol(symbol);
      if (axis === 'company_actions') {
        // The canonical order of §7 is the symbol, the session date and the action key, so
        // the actions of the whole symbol are sorted together and the report years never
        // become an ordering key of their own.
        const collected: {
          readonly action: Phase31ResolvedAction;
          readonly year: number;
          readonly observationTime: string;
          readonly status: string;
          readonly reference: Phase31SourceReference;
        }[] = [];
        for (const group of bundle.actions) {
          const reference = input.sourceOf(symbol, `dividend-${symbol}-${String(group.year)}`);
          if (group.status !== 'SUCCESS' && group.status !== 'VERIFIED_EMPTY') {
            // A response that failed is NOT an empty response: the slot of the report year
            // stays in the denominator and it carries its own reason.
            collected.push({
              action: {
                actionKey: `${symbol}|${String(group.year)}|VERIFIED_EMPTY_OR_UNRESOLVED`,
                sessionDate: null,
                effectiveTime: phase31ShanghaiMidnight(`${String(group.year)}-12-31`),
                valueKind: 'UNKNOWN',
                payload: null,
                unknownReason: group.status === 'MISSING' ? PHASE31_UNKNOWN_REASONS.actionMissing
                  : group.status === 'INCOMPLETE' ? PHASE31_UNKNOWN_REASONS.actionIncomplete
                  : PHASE31_UNKNOWN_REASONS.actionProviderFailed,
                evidenceKey: `dividend-${symbol}-${String(group.year)}`,
              },
              year: group.year,
              observationTime: group.observationTime,
              status: group.status,
              reference,
            });
            continue;
          }
          const symbolYearEnd = `${String(group.year)}-12-31`;
          const resolved: Phase31ResolvedAction[] = [];
          const byKey = new Map<
            string,
            { readonly action: Phase31ResolvedAction; readonly raw: readonly string[] }
          >();
          for (const candidate of group.candidates) {
            const supplementary = bundle.supplementaryTiming.get(group.year);
            const action = phase31ResolveAction({
              symbol,
              candidate,
              symbolYearEnd,
              supplementary:
                supplementary === undefined
                  ? undefined
                  : { date: supplementary.date, evidenceKey: supplementary.path },
            });
            const known = byKey.get(action.actionKey);
            if (known !== undefined) {
              // The content of the event is the ORIGINAL provider row: two rows of one
              // event with a different content are a conflict.
              if (!phase31SameRawRow(known.raw, candidate.raw)) {
                throw new Phase31ContractError(
                  'action-conflict',
                  `the symbol ${symbol} carries two rows with the identity ${action.actionKey} and a different content`,
                );
              }
              counters.duplicateActions += 1;
              continue;
            }
            byKey.set(action.actionKey, { action, raw: candidate.raw });
            resolved.push(action);
          }
          if (resolved.length === 0) {
            collected.push({
              action: {
                actionKey: `${symbol}|${String(group.year)}|VERIFIED_EMPTY_OR_UNRESOLVED`,
                sessionDate: null,
                effectiveTime: phase31ShanghaiMidnight(symbolYearEnd),
                valueKind: 'UNKNOWN',
                payload: null,
                unknownReason: PHASE31_UNKNOWN_REASONS.actionEmpty,
                evidenceKey: `dividend-${symbol}-${String(group.year)}`,
              },
              year: group.year,
              observationTime: group.observationTime,
              status: group.status,
              reference,
            });
            continue;
          }
          for (const action of resolved) {
            collected.push({
              action,
              year: group.year,
              observationTime: group.observationTime,
              status: group.status,
              reference: input.sourceOf(symbol, action.evidenceKey),
            });
          }
        }
        collected.sort((left, right) => {
          const leftDate = left.action.sessionDate ?? '';
          const rightDate = right.action.sessionDate ?? '';
          if (leftDate !== rightDate) return leftDate < rightDate ? -1 : 1;
          return left.action.actionKey < right.action.actionKey
            ? -1
            : left.action.actionKey > right.action.actionKey
              ? 1
              : 0;
        });
        for (const entry of collected) {
          const action = entry.action;
          counters.actions += 1;
          if (action.valueKind === 'OBSERVED') {
            counters.observed += 1;
          } else {
            counters.unknown += 1;
            countUnknown(action.unknownReason ?? PHASE31_UNKNOWN_REASONS.actionUnresolved);
          }
          counters.units += 1;
          yield {
            unit: phase31BuildDataUnit({
              axis,
              symbol,
              sessionDate: action.sessionDate,
              adjustType: 'none',
              observationTime: entry.observationTime,
              effectiveTime: action.effectiveTime,
              valueKind: action.valueKind,
              grade: action.valueKind === 'OBSERVED' ? 'C' : 'U',
              evidenceProfile: 'DEVELOPMENT_REPLAY',
              exposureStatus: 'EXPOSED',
              sourcePath: entry.reference.path,
              sourceSha256: entry.reference.sha256,
              unknownReason: action.unknownReason,
              payload: action.payload,
              actionKey: action.actionKey,
            }),
            key: phase31UnitKey({
              axis,
              symbol,
              sessionDate: action.sessionDate,
              adjustType: 'none',
              actionKey: action.actionKey,
            }),
          };
        }
        continue;
      }
      for (const session of sessions) {
        switch (axis) {
          case 'pit_membership': {
            counters.unknown += 1;
            counters.units += 1;
            countUnknown(PHASE31_UNKNOWN_REASONS.pitMembership);
            const reference = input.sourceOf(symbol, 'universe');
            yield {
              unit: phase31UnknownUnit({
                axis,
                symbol,
                sessionDate: session,
                adjustType: 'none',
                observationTime: input.inputObservationTime,
                sourcePath: reference.path,
                sourceSha256: reference.sha256,
                reason: PHASE31_UNKNOWN_REASONS.pitMembership,
              }),
              key: phase31UnitKey({
                axis,
                symbol,
                sessionDate: session,
                adjustType: 'none',
                actionKey: null,
              }),
            };
            break;
          }
          case 'industry_classification': {
            counters.unknown += 1;
            counters.units += 1;
            countUnknown(PHASE31_UNKNOWN_REASONS.industryClassification);
            const reference = input.sourceOf(symbol, 'universe');
            yield {
              unit: phase31UnknownUnit({
                axis,
                symbol,
                sessionDate: session,
                adjustType: 'none',
                observationTime: input.inputObservationTime,
                sourcePath: reference.path,
                sourceSha256: reference.sha256,
                reason: PHASE31_UNKNOWN_REASONS.industryClassification,
              }),
              key: phase31UnitKey({
                axis,
                symbol,
                sessionDate: session,
                adjustType: 'none',
                actionKey: null,
              }),
            };
            break;
          }
          case 'qfq_daily_bars':
          case 'raw_daily_bars': {
            const adjustType = axis === 'qfq_daily_bars' ? 'qfq' : 'raw';
            const rows = adjustType === 'qfq' ? bundle.qfq : bundle.raw;
            const observationTime =
              adjustType === 'qfq' ? bundle.qfqObservationTime : bundle.rawObservationTime;
            const row = rows.find((candidate) => candidate.date === session);
            const reference = input.sourceOf(symbol, `${symbol}-${adjustType}`);
            if (row === undefined) {
              counters.unknown += 1;
              counters.units += 1;
              countUnknown(producerAbsentReason('bar', adjustType === 'qfq' ? bundle.qfqStatus : bundle.rawStatus, PHASE31_UNKNOWN_REASONS.barAbsent));
              yield {
                unit: phase31UnknownUnit({
                  axis,
                  symbol,
                  sessionDate: session,
                  // A missing bar keeps the identity of its axis: a qfq bar stays a qfq bar.
                  adjustType,
                  observationTime,
                  sourcePath: reference.path,
                  sourceSha256: reference.sha256,
                  reason: producerAbsentReason('bar', adjustType === 'qfq' ? bundle.qfqStatus : bundle.rawStatus, PHASE31_UNKNOWN_REASONS.barAbsent),
                }),
                key: phase31UnitKey({
                  axis,
                  symbol,
                  sessionDate: session,
                  adjustType,
                  actionKey: null,
                }),
              };
              break;
            }
            counters.observed += 1;
            counters.units += 1;
            yield {
              unit: phase31BuildDataUnit({
                axis,
                symbol,
                sessionDate: session,
                adjustType,
                observationTime,
                effectiveTime: phase31ShanghaiMidnight(session),
                valueKind: 'OBSERVED',
                grade: 'C',
                evidenceProfile: 'DEVELOPMENT_REPLAY',
                exposureStatus: 'EXPOSED',
                sourcePath: reference.path,
                sourceSha256: reference.sha256,
                unknownReason: null,
                payload: {
                  date: session,
                  open: row.open,
                  high: row.high,
                  low: row.low,
                  close: row.close,
                  volume: row.volume,
                },
              }),
              key: phase31UnitKey({
                axis,
                symbol,
                sessionDate: session,
                adjustType,
                actionKey: null,
              }),
            };
            break;
          }
          case 'listing_status': {
            const reference = input.sourceOf(symbol, `${symbol}-listing`);
            if (bundle.ipoDate === null) {
              counters.unknown += 1;
              counters.units += 1;
              countUnknown(producerAbsentReason('listing', bundle.listingStatus, PHASE31_UNKNOWN_REASONS.listingAbsent));
              yield {
                unit: phase31UnknownUnit({
                  axis,
                  symbol,
                  sessionDate: session,
                  adjustType: 'none',
                  observationTime: bundle.observationTime,
                  sourcePath: reference.path,
                  sourceSha256: reference.sha256,
                  reason: producerAbsentReason('listing', bundle.listingStatus, PHASE31_UNKNOWN_REASONS.listingAbsent),
                }),
                key: phase31UnitKey({
                  axis,
                  symbol,
                  sessionDate: session,
                  adjustType: 'none',
                  actionKey: null,
                }),
              };
              break;
            }
            const delisted = bundle.outDate !== null && session > bundle.outDate;
            const listed = session >= bundle.ipoDate && !delisted;
            counters.derived += 1;
            counters.units += 1;
            yield {
              unit: phase31BuildDataUnit({
                axis,
                symbol,
                sessionDate: session,
                adjustType: 'none',
                observationTime: bundle.observationTime,
                effectiveTime: phase31ShanghaiMidnight(session),
                valueKind: 'DERIVED',
                grade: 'C',
                evidenceProfile: 'DEVELOPMENT_REPLAY',
                exposureStatus: 'EXPOSED',
                sourcePath: reference.path,
                sourceSha256: reference.sha256,
                unknownReason: null,
                payload: {
                  status: listed ? 'LISTED' : delisted ? 'DELISTED' : 'NOT_YET_LISTED',
                  listingDate: bundle.ipoDate,
                  delistingDate: bundle.outDate,
                },
              }),
              key: phase31UnitKey({
                axis,
                symbol,
                sessionDate: session,
                adjustType: 'none',
                actionKey: null,
              }),
            };
            break;
          }
          case 'st_risk_warning':
          case 'suspension_resume': {
            const row = bundle.raw.find((candidate) => candidate.date === session);
            const reference = input.sourceOf(symbol, `${symbol}-raw`);
            if (row === undefined) {
              counters.unknown += 1;
              counters.units += 1;
              countUnknown(producerAbsentReason('bar', bundle.rawStatus, PHASE31_UNKNOWN_REASONS.barAbsent));
              yield {
                unit: phase31UnknownUnit({
                  axis,
                  symbol,
                  sessionDate: session,
                  adjustType: 'none',
                  observationTime: bundle.rawObservationTime,
                  sourcePath: reference.path,
                  sourceSha256: reference.sha256,
                  reason: producerAbsentReason('bar', bundle.rawStatus, PHASE31_UNKNOWN_REASONS.barAbsent),
                }),
                key: phase31UnitKey({
                  axis,
                  symbol,
                  sessionDate: session,
                  adjustType: 'none',
                  actionKey: null,
                }),
              };
              break;
            }
            counters.observed += 1;
            counters.units += 1;
            yield {
              unit: phase31BuildDataUnit({
                axis,
                symbol,
                sessionDate: session,
                adjustType: 'none',
                observationTime: bundle.rawObservationTime,
                effectiveTime: phase31ShanghaiMidnight(session),
                valueKind: 'OBSERVED',
                grade: 'C',
                evidenceProfile: 'DEVELOPMENT_REPLAY',
                exposureStatus: 'EXPOSED',
                sourcePath: reference.path,
                sourceSha256: reference.sha256,
                unknownReason: null,
                payload:
                  axis === 'st_risk_warning'
                    ? { isSt: row.isST === '1', label: row.isST === '1' ? 'ST' : 'NORMAL' }
                    : {
                        status: row.tradestatus === '1' ? 'TRADABLE' : 'SUSPENDED',
                        allowedActions: row.tradestatus === '1' ? ['buy', 'sell'] : [],
                      },
              }),
              key: phase31UnitKey({
                axis,
                symbol,
                sessionDate: session,
                adjustType: 'none',
                actionKey: null,
              }),
            };
            break;
          }
          default: {
            counters.unknown += 1;
            counters.units += 1;
            countUnknown(PHASE31_UNKNOWN_REASONS.datedRule);
            const reference = input.sourceOf(symbol, 'rules');
            yield {
              unit: phase31UnknownUnit({
                axis,
                symbol,
                sessionDate: session,
                adjustType: 'none',
                observationTime: input.inputObservationTime,
                sourcePath: reference.path,
                sourceSha256: reference.sha256,
                reason: PHASE31_UNKNOWN_REASONS.datedRule,
              }),
              key: phase31UnitKey({
                axis,
                symbol,
                sessionDate: session,
                adjustType: 'none',
                actionKey: null,
              }),
            };
            break;
          }
        }
      }
    }
  }
}

/** The schema version that every unit of this stage carries. */
export const PHASE31_UNIT_SCHEMA_VERSION = PHASE31_ER0_SCHEMA_VERSION;
