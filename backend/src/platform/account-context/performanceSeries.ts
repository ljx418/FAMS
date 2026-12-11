/**
 * Complete actual account performance series — pure adaptation layer.
 *
 * Contract: SB_CORE_SWING_AND_SERIES_CONTRACT.md v1.3 section 7 (fams.sb-transition.v1.3),
 * SHA-256 ffa2a30e25788ccb2b14b19adb8a723f4482a04b4a192e0dc17efa2f9714ea5e.
 *
 * This module is an adapter, not a metric engine. It never computes a time weighted
 * return, a drawdown or a contribution of its own: it validates a confirmed source
 * package, maps it onto the read-only facts contract of the existing financial kernel
 * (`buildActualPerformance`) and reports what the kernel reports. The kernel is never
 * modified, never wrapped and never mocked.
 *
 * It is a pure function surface: no file, database, network or service I/O, no Prisma,
 * no default account, no currency conversion and no fallback template. Confirmation,
 * persistence, the immutable entity and the compare-and-set on the series version are
 * the caller's (L0) responsibility; this module only accepts an already confirmed state
 * or validates a package that is about to be confirmed.
 */

import {
  ACTUAL_PERFORMANCE_EXECUTION_BOUNDARY,
  ActualPerformanceError,
  type ActualAccountPerformance,
  type ActualAttribution,
  type ActualBasketFlow,
  type ActualBasketValuation,
  type ActualEvent,
  type ActualExternalFlow,
  type ActualFactsBundle,
  type ActualFactsProof,
  type ActualHolding,
  type ActualSourceCompleteness,
  type ActualValuation,
} from '../../services/strategy/actualPerformanceContracts.js';
import {
  buildActualPerformance,
  type ActualPerformanceScope,
} from '../../services/strategy/actualPerformanceReadModel.js';
import {
  performanceSeriesSchema,
  type BasketBinding,
  type PerformanceSeriesPacket,
  type PerformanceSeriesState,
  type RoleHistoryEntry,
} from './coreSwingContracts.js';
import { hash, units } from './contracts.js';
import type { AccountContext } from './repository.js';

export const PLATFORM_PERFORMANCE_SCHEMA_VERSION = 'fams.platform-performance.v1';

/** The account level verdict. It never overwrites the per-item status of the kernel. */
export type PlatformPerformanceStatus = 'available' | 'insufficient';

/**
 * The frozen shell of the platform performance read (contract section 7).
 *
 * `status` says nothing about the detail: it is `available` only when the account total
 * profit, the time weighted return and the maximum drawdown are all available. A degraded
 * contribution keeps the kernel's own per-item status inside `performance.contributions`.
 */
export type PlatformPerformanceResult = {
  schemaVersion: typeof PLATFORM_PERFORMANCE_SCHEMA_VERSION;
  principalId: string;
  accountId: string;
  seriesId: string | null;
  seriesVersion: number;
  roleVersion: number;
  inputKind: string;
  status: PlatformPerformanceStatus;
  blockers: string[];
  sourceIdentities: Array<{ ref: string; sha256: string }>;
  basketBindings: BasketBinding[];
  performance: ActualAccountPerformance | null;
  executionBoundary: typeof ACTUAL_PERFORMANCE_EXECUTION_BOUNDARY;
};

export type PlatformPerformanceFactsOptions = {
  context: AccountContext;
  state: PerformanceSeriesState;
  roleHistory: readonly RoleHistoryEntry[];
  now: Date;
};

export type PlatformPerformanceFacts = {
  facts: ActualFactsBundle;
  /** The bindings that could be verified against the immutable role history. */
  bindings: BasketBinding[];
  blockers: string[];
};

/* ------------------------------------------------------------------ helpers */

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const OFFSET_PATTERN = /(Z|[+-]\d{2}:\d{2})$/;

/** A stable, key-order independent rendering of one record. */
function stableContent(value: unknown): string {
  return JSON.stringify(value, (_key, item) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      return Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)));
    }
    return item;
  });
}

function sortById<T extends { id: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * A fixed point value that is converted to a number exactly once, at the adaptation
 * boundary. The magnitude is proven inside the safe integer range *in its smallest unit*
 * before the conversion happens, so an out-of-range value is refused instead of being
 * silently rounded.
 */
function scaledToNumber(value: string, scale: number, label: string): number {
  let scaled: bigint;
  try {
    scaled = units(value, scale);
  } catch {
    throw new ActualPerformanceError('INVALID_QUERY_PARAMETER', 400, `${label} is not a valid fixed point value`, { reason: 'PERFORMANCE_SERIES_INVALID' });
  }
  const magnitude = scaled < 0n ? -scaled : scaled;
  if (magnitude > MAX_SAFE_BIGINT) {
    throw new ActualPerformanceError('FACT_CONFLICT', 409, `${label} exceeds the safe integer range in its smallest unit`, { reason: 'VALUE_OUT_OF_RANGE' });
  }
  return Number(scaled) / 10 ** scale;
}

/** A signed fixed point value: the sign is separated before the magnitude is checked. */
function signedToNumber(value: string, scale: number, label: string): number {
  const negative = value.startsWith('-');
  const magnitude = negative ? value.slice(1) : value;
  const amount = scaledToNumber(magnitude, scale, label);
  return negative ? -amount : amount;
}

function moneyToNumber(value: string, label: string): number {
  return scaledToNumber(value, 2, label);
}

function signedMoneyToNumber(value: string, label: string): number {
  return signedToNumber(value, 2, label);
}

function quantityToNumber(value: string, label: string): number {
  return scaledToNumber(value, 8, label);
}

/** An instant that must carry an explicit offset. A local time is never guessed. */
function instantMs(value: string, label: string): number {
  if (typeof value !== 'string' || !OFFSET_PATTERN.test(value)) {
    throw new ActualPerformanceError('FACT_CONFLICT', 409, `${label} must be an ISO instant with an explicit UTC offset`, { reason: 'INVALID_INSTANT' });
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new ActualPerformanceError('FACT_CONFLICT', 409, `${label} is not a parseable ISO instant`, { reason: 'INVALID_INSTANT' });
  }
  return parsed;
}

function describeIssues(error: { issues: Array<{ path: (string | number)[]; message: string }> }): string {
  return error.issues.map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ');
}

/**
 * Two records with the same stable id and the same content are one record; two records
 * with the same id and a different content are a conflict. Changing the source of a
 * record changes its content, so an economic duplicate can never be hidden behind a
 * different source identity.
 */
function dedupeFacts<T extends { id: string }>(rows: readonly T[], label: string): T[] {
  const byId = new Map<string, T>();
  for (const row of rows) {
    const existing = byId.get(row.id);
    if (!existing) {
      byId.set(row.id, row);
      continue;
    }
    if (stableContent(existing) !== stableContent(row)) {
      throw new ActualPerformanceError('FACT_CONFLICT', 409, `${label} carries two different records with the id ${row.id}`, {
        reason: 'DUPLICATE_FACT_CONFLICT',
        id: row.id,
      });
    }
  }
  return [...byId.values()];
}

type BasketFlowRow = PerformanceSeriesPacket['basketFlows'][number];

/**
 * The basket flows need one exception: the two legs of one transfer may not share their
 * id. Such a pair is not an economic duplicate but an unpaired transfer, and the
 * financial kernel — not this module — decides what an unpaired transfer means. The
 * second leg is therefore dropped and the conflict is reported, so that the kernel sees
 * an unpaired transfer and downgrades the contribution domain instead of the whole
 * account result.
 */
function dedupeBasketFlows(rows: readonly BasketFlowRow[]): { rows: BasketFlowRow[]; conflicts: string[] } {
  const byId = new Map<string, BasketFlowRow>();
  const conflicts: string[] = [];
  for (const row of rows) {
    const existing = byId.get(row.id);
    if (!existing) {
      byId.set(row.id, row);
      continue;
    }
    if (stableContent(existing) === stableContent(row)) continue;
    if (existing.kind === 'transfer' && row.kind === 'transfer'
      && existing.transferId !== null && existing.transferId === row.transferId) {
      conflicts.push(existing.transferId);
      continue;
    }
    throw new ActualPerformanceError('FACT_CONFLICT', 409, `the basket flow carries two different records with the id ${row.id}`, {
      reason: 'DUPLICATE_FACT_CONFLICT',
      id: row.id,
    });
  }
  return { rows: [...byId.values()], conflicts };
}

/* ------------------------------------------------------------- normalisation */

/**
 * The normalised packet: the duplicates of one economic fact are counted once and the
 * rows of every collection are ordered by their stable id, so that the content identity
 * of two packets does not depend on the order in which the rows arrived.
 */
function normalisePacket(packet: PerformanceSeriesPacket): { packet: PerformanceSeriesPacket; transferConflicts: string[] } {
  const { rows: basketFlows, conflicts } = dedupeBasketFlows(packet.basketFlows);
  return {
    packet: {
      ...packet,
      valuations: sortById(dedupeFacts(packet.valuations, 'the account valuation')),
      externalFlows: sortById(dedupeFacts(packet.externalFlows, 'the external flow')),
      basketValuations: sortById(dedupeFacts(packet.basketValuations, 'the basket valuation')),
      basketFlows: sortById(basketFlows),
      holdings: sortById(dedupeFacts(packet.holdings, 'the holding')),
      attributions: sortById(dedupeFacts(packet.attributions, 'the attribution')),
      events: sortById(dedupeFacts(packet.events, 'the event')),
      basketBindings: dedupeBindings(packet.basketBindings),
    },
    transferConflicts: conflicts,
  };
}

/**
 * The content identity of a series package.
 *
 * The identity covers the original source and every fact of the package. It does not
 * cover `expectedSeriesVersion`: that field is the compare-and-set token of the
 * confirmation, not a fact, so a resend of the same facts is recognised as the same
 * content. A correction that keeps the old series id but changes the facts still has a
 * different identity and is therefore not able to pass an idempotency check.
 */
export function performanceSeriesContentHash(packet: PerformanceSeriesPacket): string {
  const { packet: normalised } = normalisePacket(packet);
  const { expectedSeriesVersion: _expected, ...content } = normalised;
  return hash(content);
}

/* ---------------------------------------------------------------- validation */

/**
 * Validates a performance series package against the confirmed account context.
 *
 * The returned packet is the normalised and de-duplicated package; the input object and
 * the account context are never modified.
 */
export function validatePerformanceSeries(input: unknown, context: AccountContext, now: Date): PerformanceSeriesPacket {
  const parsed = performanceSeriesSchema.safeParse(input);
  if (!parsed.success) {
    throw new ActualPerformanceError(
      'INVALID_QUERY_PARAMETER',
      400,
      `the performance series package does not satisfy fams.account-performance-series.v1: ${describeIssues(parsed.error)}`,
      { reason: 'PERFORMANCE_SERIES_INVALID' },
    );
  }
  const packet = parsed.data;
  const snapshot = context.snapshot;
  if (!snapshot) {
    throw new ActualPerformanceError('SOURCE_UNAVAILABLE', 404, 'the account has no confirmed snapshot to bind the series to', {
      reason: 'ACCOUNT_SNAPSHOT_MISSING',
    });
  }
  if (packet.accountId !== snapshot.accountId) {
    throw new ActualPerformanceError(
      'SOURCE_UNAVAILABLE',
      404,
      `the package describes the account ${packet.accountId}; the confirmed snapshot describes ${snapshot.accountId}`,
      { reason: 'ACCOUNT_MISMATCH' },
    );
  }
  if (packet.currency !== snapshot.currency) {
    throw new ActualPerformanceError(
      'CURRENCY_MISMATCH',
      409,
      `the package is denominated in ${packet.currency}; the account is denominated in ${snapshot.currency}. Currencies are never converted.`,
      { reason: 'CURRENCY_MISMATCH' },
    );
  }
  if (packet.sourceSnapshotId !== snapshot.snapshotId) {
    throw new ActualPerformanceError(
      'FACT_CONFLICT',
      409,
      `the package is based on the snapshot ${packet.sourceSnapshotId}; the confirmed snapshot is ${snapshot.snapshotId}`,
      { reason: 'SNAPSHOT_MISMATCH' },
    );
  }
  const currentSeriesVersion = context.seriesVersion ?? 0;
  if (packet.expectedSeriesVersion !== currentSeriesVersion) {
    throw new ActualPerformanceError(
      'FACT_CONFLICT',
      409,
      `the package expects the series version ${packet.expectedSeriesVersion}; the account is at ${currentSeriesVersion}`,
      { reason: 'SERIES_VERSION_CONFLICT' },
    );
  }

  // The clock: the series may not claim a future instant and no fact may be later than
  // the as-of instant of the series.
  const nowMs = now.getTime();
  const asOfMs = instantMs(packet.asOf, 'the series as-of instant');
  if (asOfMs > nowMs) {
    throw new ActualPerformanceError('FACT_CONFLICT', 409, 'the series as-of instant is later than the current clock', {
      reason: 'FUTURE_FACT',
    });
  }
  const timedRows: Array<{ id: string; timestamp: string }> = [
    ...packet.valuations,
    ...packet.externalFlows,
    ...packet.basketValuations,
    ...packet.basketFlows,
    ...packet.holdings,
    ...packet.events,
  ];
  for (const row of timedRows) {
    if (instantMs(row.timestamp, `the fact ${row.id}`) > asOfMs) {
      throw new ActualPerformanceError('FACT_CONFLICT', 409, `the fact ${row.id} is later than the as-of instant of the series`, {
        reason: 'FUTURE_FACT',
        id: row.id,
      });
    }
  }
  for (const row of packet.attributions) {
    const from = instantMs(row.effectiveFrom, `the attribution ${row.id}`);
    const to = row.effectiveTo === null ? null : instantMs(row.effectiveTo, `the attribution ${row.id}`);
    if (from > asOfMs) {
      throw new ActualPerformanceError('FACT_CONFLICT', 409, `the attribution ${row.id} starts after the as-of instant of the series`, {
        reason: 'FUTURE_FACT',
        id: row.id,
      });
    }
    if (to !== null && to < from) {
      throw new ActualPerformanceError('INVALID_QUERY_PARAMETER', 400, `the attribution ${row.id} ends before it starts`, {
        reason: 'PERFORMANCE_SERIES_INVALID',
      });
    }
  }
  for (const row of packet.basketBindings) {
    const from = instantMs(row.effectiveFrom, `the basket binding of ${row.basketId}`);
    const to = row.effectiveTo === null ? null : instantMs(row.effectiveTo, `the basket binding of ${row.basketId}`);
    if (from > asOfMs) {
      throw new ActualPerformanceError('FACT_CONFLICT', 409, `the basket binding ${row.basketId} starts after the as-of instant of the series`, {
        reason: 'FUTURE_FACT',
      });
    }
    if (to !== null && to < from) {
      throw new ActualPerformanceError('INVALID_QUERY_PARAMETER', 400, `the basket binding ${row.basketId} ends before it starts`, {
        reason: 'PERFORMANCE_SERIES_INVALID',
      });
    }
    if ((row.roleId === null) !== (row.roleVersion === null)) {
      throw new ActualPerformanceError('INVALID_QUERY_PARAMETER', 400, `the basket binding ${row.basketId} carries a role id without a role version, or the other way round`, {
        reason: 'PERFORMANCE_SERIES_INVALID',
      });
    }
  }

  // The magnitudes: a value that does not fit the safe integer range is refused, not
  // rounded and not dropped.
  for (const row of packet.valuations) moneyToNumber(row.value, `the valuation ${row.id}`);
  for (const row of packet.basketValuations) moneyToNumber(row.value, `the basket valuation ${row.id}`);
  for (const row of packet.externalFlows) signedMoneyToNumber(row.amount, `the external flow ${row.id}`);
  for (const row of packet.basketFlows) {
    signedMoneyToNumber(row.amount, `the basket flow ${row.id}`);
    if (row.quantity !== null) quantityToNumber(row.quantity, `the quantity of the basket flow ${row.id}`);
  }
  for (const row of packet.holdings) quantityToNumber(row.quantity, `the quantity of the holding ${row.id}`);

  // An internal move between two performance baskets is not an account external flow.
  // The same identity may not carry both meanings.
  const basketFlowIds = new Set(packet.basketFlows.map((row) => row.id));
  for (const row of packet.externalFlows) {
    if (basketFlowIds.has(row.id)) {
      throw new ActualPerformanceError(
        'FACT_CONFLICT',
        409,
        `the identity ${row.id} is used both as an account external flow and as a basket flow; an internal move is not an account external flow`,
        { reason: 'DUPLICATE_FACT_CONFLICT', id: row.id },
      );
    }
  }

  // The endpoint mapping has to name a real post valuation of this package, otherwise
  // the declared boundary would silently point at another interval.
  for (const side of ['start', 'end'] as const) {
    const endpoint = packet.endpointMapping[side];
    if (!endpoint) continue;
    const fact = packet.valuations.find((row) => row.id === endpoint.factId);
    if (!fact) {
      throw new ActualPerformanceError(
        'FACT_CONFLICT',
        409,
        `the ${side} endpoint names the fact ${endpoint.factId}, which is not an account valuation of this package`,
        { reason: 'ENDPOINT_NOT_MAPPED' },
      );
    }
    if (fact.kind !== 'post') {
      throw new ActualPerformanceError(
        'FACT_CONFLICT',
        409,
        `the ${side} endpoint names the fact ${endpoint.factId}, which is not a post valuation`,
        { reason: 'ENDPOINT_NOT_MAPPED' },
      );
    }
    if (instantMs(fact.timestamp, `the valuation ${fact.id}`) !== instantMs(endpoint.instant, `the ${side} endpoint`)) {
      throw new ActualPerformanceError(
        'FACT_CONFLICT',
        409,
        `the ${side} endpoint names the fact ${endpoint.factId} but carries another instant`,
        { reason: 'ENDPOINT_NOT_MAPPED' },
      );
    }
  }

  // The duplicates of one economic fact are counted once; two records with the same id
  // and a different content are refused.
  const { packet: normalised } = normalisePacket(packet);
  return normalised;
}

/* ------------------------------------------------------------- role bindings */

/**
 * A basket binding has no identity of its own: its identity is the segment it declares
 * for one basket. Two bindings of the same basket and the same segment are one binding;
 * two bindings of the same basket with a different content are a conflict.
 */
function bindingKey(binding: BasketBinding): string {
  return [
    binding.basketId,
    binding.effectiveFrom,
    binding.effectiveTo ?? '',
    binding.roleId ?? '',
    binding.roleVersion === null || binding.roleVersion === undefined ? '' : String(binding.roleVersion),
    binding.holdingId ?? '',
    binding.strategyKey ?? '',
  ].join('|');
}

function dedupeBindings(rows: readonly BasketBinding[]): BasketBinding[] {
  const byKey = new Map<string, BasketBinding>();
  for (const row of rows) {
    const key = bindingKey(row);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, row);
      continue;
    }
    if (stableContent(existing) !== stableContent(row)) {
      throw new ActualPerformanceError('FACT_CONFLICT', 409, `the basket ${row.basketId} carries two different bindings for the same segment`, {
        reason: 'DUPLICATE_FACT_CONFLICT',
        basketId: row.basketId,
      });
    }
  }
  return [...byKey.values()].sort((a, b) => (bindingKey(a) < bindingKey(b) ? -1 : bindingKey(a) > bindingKey(b) ? 1 : 0));
}

/**
 * The reason why a binding cannot be verified, or null when it can.
 *
 * A role bearing binding is only a fact when the immutable role history carries the same
 * role id at the same role version for the same holding and the same strategy, and the
 * binding does not start before that role set became effective. A binding of an account
 * without roles (the permanent portfolio of the platform) carries no role and needs no
 * history.
 */
function bindingProblem(
  binding: BasketBinding,
  roleHistory: readonly RoleHistoryEntry[],
  packet: PerformanceSeriesPacket,
): string | null {
  if (binding.roleId === null) return null;
  const entry = roleHistory.find((row) => row.version === binding.roleVersion);
  if (!entry) return 'ROLE_HISTORY_VERSION_UNKNOWN';
  if (entry.input.accountId !== packet.accountId) return 'ROLE_HISTORY_ACCOUNT_MISMATCH';
  const role = entry.input.rows.find((row) => row.roleId === binding.roleId);
  if (!role) return 'ROLE_HISTORY_ROLE_UNKNOWN';
  if (role.holdingId !== binding.holdingId) return 'ROLE_HISTORY_HOLDING_MISMATCH';
  if (role.budgetStrategyKey !== binding.strategyKey) return 'ROLE_HISTORY_STRATEGY_MISMATCH';
  if (instantMs(binding.effectiveFrom, 'the basket binding') < instantMs(entry.effectiveAt, 'the role history entry')) {
    return 'ROLE_HISTORY_INTERVAL_MISMATCH';
  }
  const next=roleHistory.filter(row=>row.input.accountId===packet.accountId&&row.version>entry.version)
    .sort((a,b)=>a.version-b.version)[0];
  if(next){
    const boundary=instantMs(next.effectiveAt,'the next role history entry');
    const from=instantMs(binding.effectiveFrom,'the basket binding');
    const to=binding.effectiveTo===null?Number.POSITIVE_INFINITY:instantMs(binding.effectiveTo,'the basket binding');
    if(from>=boundary||to>boundary)return 'ROLE_HISTORY_INTERVAL_MISMATCH';
  }
  return null;
}

/** True when the binding segment covers the whole attribution interval. */
function bindingCovers(binding: BasketBinding, attribution: PerformanceSeriesPacket['attributions'][number]): boolean {
  const from = instantMs(binding.effectiveFrom, 'the basket binding');
  const to = binding.effectiveTo === null ? null : instantMs(binding.effectiveTo, 'the basket binding');
  const attributionFrom = instantMs(attribution.effectiveFrom, 'the attribution');
  const attributionTo = attribution.effectiveTo === null ? null : instantMs(attribution.effectiveTo, 'the attribution');
  if (from > attributionFrom) return false;
  if (attributionTo !== null && to !== null && attributionTo > to) return false;
  if (attributionTo === null && to !== null) return false;
  return true;
}

/** True when two binding segments of one basket overlap in time. */
function bindingsOverlap(left: BasketBinding, right: BasketBinding): boolean {
  const leftFrom = instantMs(left.effectiveFrom, 'the basket binding');
  const leftTo = left.effectiveTo === null ? Number.POSITIVE_INFINITY : instantMs(left.effectiveTo, 'the basket binding');
  const rightFrom = instantMs(right.effectiveFrom, 'the basket binding');
  const rightTo = right.effectiveTo === null ? Number.POSITIVE_INFINITY : instantMs(right.effectiveTo, 'the basket binding');
  return leftFrom < rightTo && rightFrom < leftTo;
}

/* ------------------------------------------------------------- facts builder */

/**
 * Maps a confirmed series package onto the facts contract of the financial kernel.
 *
 * The proof is derived from the confirmed state, from the per-item source identities and
 * from the declared coverage — never from a boolean that the package could carry. An
 * unsettled external flow makes the settlement proof insufficient; the flow is never
 * dropped to make the account result look complete.
 */
export function buildPlatformPerformanceFacts(options: PlatformPerformanceFactsOptions): PlatformPerformanceFacts {
  const { context, state, roleHistory } = options;
  const packet = state.packet;
  const blockers: string[] = [];
  const contentHash = performanceSeriesContentHash(packet);

  const normalised = dedupeBindings(packet.basketBindings);
  const accountHasRoles = (context.roleVersion ?? 0) > 0 && roleHistory.some((row) => row.version === context.roleVersion);
  const roleSourceKnown = packet.sourceRoleVersion === null
    ? !accountHasRoles
    : roleHistory.some((row) => row.version === packet.sourceRoleVersion);
  if (!roleSourceKnown) blockers.push('ROLE_SOURCE_VERSION_UNKNOWN');

  const verified: BasketBinding[] = [];
  const bindingsByBasket = new Map<string, BasketBinding[]>();
  const conflictedBaskets = new Set<string>();
  for (const binding of normalised) {
    const problem = bindingProblem(binding, roleHistory, packet);
    if (problem) {
      if (!blockers.includes(problem)) blockers.push(problem);
      continue;
    }
    if (binding.roleId !== null && !roleSourceKnown) {
      if (!blockers.includes('ROLE_SOURCE_VERSION_UNKNOWN')) blockers.push('ROLE_SOURCE_VERSION_UNKNOWN');
      continue;
    }
    verified.push(binding);
    const list = bindingsByBasket.get(binding.basketId) ?? [];
    list.push(binding);
    bindingsByBasket.set(binding.basketId, list);
  }
  for (const [basketId, list] of bindingsByBasket) {
    for (let left = 0; left < list.length; left += 1) {
      for (let right = left + 1; right < list.length; right += 1) {
        if (bindingsOverlap(list[left], list[right])) {
          // Core and swing may not share one performance basket over the same time. The
          // attributions of this basket are handed to the kernel unchanged so that the
          // kernel itself reports the double attribution over the whole contribution
          // domain; the conflict is never hidden behind one single basket.
          conflictedBaskets.add(basketId);
        }
      }
    }
  }
  if (conflictedBaskets.size > 0) {
    blockers.push('DOUBLE_ATTRIBUTION');
    blockers.push('BASKET_BINDING_CONFLICT');
  }

  // The role of a basket valuation is only checked against the binding; it never enters
  // the financial kernel.
  const mismatchedValuations = new Set<string>();
  for (const row of packet.basketValuations) {
    if (row.roleId === null && row.roleVersion === null) continue;
    const covering = (bindingsByBasket.get(row.basketId) ?? []).some((binding) => {
      if (binding.roleId !== row.roleId) return false;
      if (binding.roleVersion !== row.roleVersion) return false;
      const from = instantMs(binding.effectiveFrom, 'the basket binding');
      const to = binding.effectiveTo === null ? Number.POSITIVE_INFINITY : instantMs(binding.effectiveTo, 'the basket binding');
      const at = instantMs(row.timestamp, `the basket valuation ${row.id}`);
      return from <= at && at < to;
    });
    if (!covering) mismatchedValuations.add(row.basketId);
  }
  if (mismatchedValuations.size > 0) blockers.push('BASKET_VALUATION_BINDING_MISMATCH');

  // The attribution of a basket has to be anchored in a verified binding of that basket.
  const attributions: ActualAttribution[] = [];
  for (const row of packet.attributions) {
    if (conflictedBaskets.has(row.basketId)) {
      // The kernel decides what a conflicted basket means: the attributions of an
      // overlapping basket are handed over unchanged so that the kernel itself reports
      // the double attribution over the whole contribution domain.
      attributions.push({
        id: row.id,
        basketId: row.basketId,
        strategyKey: row.strategyKey,
        effectiveFrom: row.effectiveFrom,
        effectiveTo: row.effectiveTo,
        share: row.share,
      });
      continue;
    }
    if (mismatchedValuations.has(row.basketId)) {
      // The role of the basket valuation does not match any binding of this basket: the
      // attribution cannot be anchored and the contribution is degraded.
      continue;
    }
    const covering = (bindingsByBasket.get(row.basketId) ?? []).filter((binding) => bindingCovers(binding, row));
    if (covering.length === 0) {
      blockers.push('ATTRIBUTION_UNVERIFIED');
      continue;
    }
    if (covering.some((binding) => binding.strategyKey !== row.strategyKey)) {
      blockers.push('ATTRIBUTION_STRATEGY_CONFLICT');
      continue;
    }
    attributions.push({
      id: row.id,
      basketId: row.basketId,
      strategyKey: row.strategyKey,
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo,
      share: row.share,
    });
  }

  const valuations: ActualValuation[] = packet.valuations.map((row) => ({
    id: row.id,
    kind: row.kind,
    timestamp: row.timestamp,
    sequence: row.sequence,
    value: moneyToNumber(row.value, `the valuation ${row.id}`),
    currency: row.currency,
  }));
  const externalFlows: ActualExternalFlow[] = packet.externalFlows.map((row) => ({
    id: row.id,
    timestamp: row.timestamp,
    sequence: row.sequence,
    amount: signedMoneyToNumber(row.amount, `the external flow ${row.id}`),
    currency: row.currency,
    kind: row.kind,
  }));
  const basketValuations: ActualBasketValuation[] = packet.basketValuations.map((row) => ({
    id: row.id,
    basketId: row.basketId,
    strategyKey: row.strategyKey,
    kind: row.kind,
    timestamp: row.timestamp,
    sequence: row.sequence,
    value: moneyToNumber(row.value, `the basket valuation ${row.id}`),
    currency: row.currency,
  }));
  const basketFlows: ActualBasketFlow[] = packet.basketFlows.map((row) => ({
    id: row.id,
    basketId: row.basketId,
    kind: row.kind,
    timestamp: row.timestamp,
    sequence: row.sequence,
    amount: signedMoneyToNumber(row.amount, `the basket flow ${row.id}`),
    currency: row.currency,
    transferId: row.transferId,
    direction: row.direction,
    counterpartyBasketId: row.counterpartyBasketId,
    quantity: row.quantity === null ? undefined : quantityToNumber(row.quantity, `the quantity of the basket flow ${row.id}`),
    symbol: row.symbol === null ? undefined : row.symbol,
  }));
  const holdings: ActualHolding[] = packet.holdings.map((row) => ({
    id: row.id,
    basketId: row.basketId,
    strategyKey: row.strategyKey,
    symbol: row.symbol,
    quantity: quantityToNumber(row.quantity, `the quantity of the holding ${row.id}`),
    timestamp: row.timestamp,
    sequence: row.sequence,
    currency: row.currency,
  }));
  const events: ActualEvent[] = packet.events.map((row) => ({
    id: row.id,
    kind: row.kind,
    timestamp: row.timestamp,
    sequence: row.sequence,
    basketId: row.basketId,
    strategyKey: row.strategyKey,
    accounting: row.accounting,
    description: row.description,
    // The empty object is produced by the adaptation layer. It is not a field of the
    // source package, it carries no credential and it does not take part in the content
    // identity of the package.
    details: {},
  }));

  const missing: string[] = [];
  if (packet.coverage.valuations === 'partial') missing.push('valuations');
  if (packet.coverage.externalFlows === 'partial') missing.push('external_flows');
  if (packet.coverage.attribution === 'partial') missing.push('attribution');
  const completeness: ActualSourceCompleteness = {
    status: missing.length === 0 ? 'complete' : 'partial',
    missing,
  };
  const settled = packet.externalFlows.every((row) => row.settled === true);
  if (!settled) blockers.push('EXTERNAL_FLOW_UNSETTLED');
  const proof: ActualFactsProof = {
    entryIdentity: `platform-performance-series:${packet.seriesId}:${contentHash}`,
    perItemSourceIdentity: true,
    confirmed: Boolean(state.confirmedAt),
    settled,
    completeCoverage: packet.coverage.valuations === 'complete' && packet.coverage.externalFlows === 'complete',
  };
  completeness.proof = proof;

  const endpointMapping = {
    start: packet.endpointMapping.start ? { ...packet.endpointMapping.start } : null,
    end: packet.endpointMapping.end ? { ...packet.endpointMapping.end } : null,
  };

  const facts: ActualFactsBundle = {
    source: {
      type: 'actual',
      accountId: packet.accountId,
      currency: packet.currency,
      asOf: packet.asOf,
      sourceVersion: String(state.version),
      immutableSourceIdentity: `platform-performance-series:${packet.seriesId}:${contentHash}`,
      completeness,
    },
    endpointMapping,
    valuations,
    externalFlows,
    basketValuations,
    basketFlows,
    holdings,
    attributions,
    events,
  };

  return { facts, bindings: verified, blockers: [...new Set(blockers)] };
}
/* -------------------------------------------------------------- the read shell */

/**
 * Reads the complete performance of one account through the existing financial kernel.
 *
 * The scope was already authorised by the caller: it checked `platform:read` and the
 * account ids. This function still proves that the requested account, the confirmed
 * snapshot and the confirmed package describe the same account and the same currency.
 * It never creates a grant, never falls back to a default account and never converts a
 * currency.
 */
export function buildPlatformPerformance(options: {
  principalId: string;
  inputKind: string;
  context: AccountContext;
  state: PerformanceSeriesState | null;
  roleHistory: readonly RoleHistoryEntry[];
  scope: ActualPerformanceScope;
  now: Date;
}): PlatformPerformanceResult {
  const { context, scope, state } = options;
  const roleVersion = context.roleVersion ?? 0;
  const seriesVersion = context.seriesVersion ?? 0;

  if (!state) {
    // No confirmed package: the read is honestly insufficient. No default account, no
    // shadow ledger and no template is consulted.
    return {
      schemaVersion: PLATFORM_PERFORMANCE_SCHEMA_VERSION,
      principalId: options.principalId,
      accountId: scope.accountId,
      seriesId: null,
      seriesVersion,
      roleVersion,
      inputKind: options.inputKind,
      status: 'insufficient',
      blockers: ['PERFORMANCE_SERIES_MISSING'],
      sourceIdentities: [],
      basketBindings: [],
      performance: null,
      executionBoundary: ACTUAL_PERFORMANCE_EXECUTION_BOUNDARY,
    };
  }

  const snapshot = context.snapshot;
  if (!snapshot) {
    throw new ActualPerformanceError('SOURCE_UNAVAILABLE', 404, 'the account has no confirmed snapshot to read the performance of', {
      reason: 'ACCOUNT_SNAPSHOT_MISSING',
    });
  }
  const packet = state.packet;
  if (packet.accountId !== snapshot.accountId) {
    throw new ActualPerformanceError('SOURCE_UNAVAILABLE', 404, `the confirmed package describes the account ${packet.accountId}; the snapshot describes ${snapshot.accountId}`, {
      reason: 'ACCOUNT_MISMATCH',
    });
  }
  if (scope.accountId !== snapshot.accountId) {
    throw new ActualPerformanceError('SOURCE_UNAVAILABLE', 404, `the requested scope is the account ${scope.accountId}; the snapshot describes ${snapshot.accountId}`, {
      reason: 'ACCOUNT_MISMATCH',
    });
  }
  if (scope.currency !== snapshot.currency) {
    throw new ActualPerformanceError(
      'CURRENCY_MISMATCH',
      409,
      `the requested currency is ${scope.currency}; the account is denominated in ${snapshot.currency}. Currencies are never converted.`,
      { reason: 'CURRENCY_MISMATCH' },
    );
  }

  const { facts, bindings, blockers } = buildPlatformPerformanceFacts({
    context,
    state,
    roleHistory: options.roleHistory,
    now: options.now,
  });

  // The kernel reads the account, the baskets and the transfers exactly as they were
  // confirmed. The endpoint mapping is handed over unchanged.
  const performance = buildActualPerformance({
    facts,
    scope: { accountId: scope.accountId, currency: scope.currency, start: scope.start, end: scope.end, basketId: scope.basketId, strategyKey: scope.strategyKey },
    now: () => options.now,
  });

  const metrics = performance.series.metrics;
  const status: PlatformPerformanceStatus =
    metrics.periodPnl.status === 'available' && metrics.periodReturn.status === 'available' && metrics.maxDrawdown.status === 'available'
      ? 'available'
      : 'insufficient';

  const sourceIdentities: Array<{ ref: string; sha256: string }> = [];
  const seen = new Set<string>();
  const addIdentity = (ref: string, sha256: string) => {
    const key = `${ref} ${sha256}`;
    if (seen.has(key)) return;
    seen.add(key);
    sourceIdentities.push({ ref, sha256 });
  };
  addIdentity(packet.sourceRef, packet.sourceSha256);
  const itemSources = [
    ...packet.valuations,
    ...packet.externalFlows,
    ...packet.basketValuations,
    ...packet.basketFlows,
    ...packet.holdings,
    ...packet.attributions,
    ...packet.events,
    ...packet.basketBindings,
  ];
  for (const row of [...itemSources].sort((a, b) => (a.sourceRef < b.sourceRef ? -1 : a.sourceRef > b.sourceRef ? 1 : 0))) {
    addIdentity(row.sourceRef, row.sourceSha256);
  }

  return {
    schemaVersion: PLATFORM_PERFORMANCE_SCHEMA_VERSION,
    principalId: options.principalId,
    accountId: scope.accountId,
    seriesId: packet.seriesId,
    seriesVersion: state.version,
    roleVersion,
    inputKind: options.inputKind,
    status,
    blockers: [...new Set([...blockers, ...performance.blockers])],
    sourceIdentities,
    basketBindings: bindings,
    performance,
    executionBoundary: ACTUAL_PERFORMANCE_EXECUTION_BOUNDARY,
  };
}
