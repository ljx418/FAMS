/**
 * ELG-E3 — the VERIFIER's public surface.
 *
 * The verifier answers one question: does the observed journal of one fixture equal the
 * journal that the sealed facts REQUIRE? It answers it twice: once by deriving the
 * expected atomic outcome of every due order from the facts and from its own prior state,
 * and once by replaying the observed journal through an independent projector that checks
 * every equation of contract 92 §6 and §8.
 *
 * A semantically coordinated mutation is rejected even when every downstream hash, report
 * hash and seal was recomputed: the verifier derives the after rows itself and it never
 * consumes a producer-supplied after row as reducer input.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { v3CanonicalDigest, v3CanonicalJson } from './projector.js';
import { V3_FIXTURE_SCHEMA, V3_ROOT_ARTIFACT_SCHEMA, v3ValidateClosed } from './schemas.js';
import {
  V3ReplayResult,
  V3ResolutionEconomicTrace,
  resolutionDigest,
  v3ReplayJournal,
} from './replay.js';
import { v3GuardAliases, v3GuardClosure } from './source-guard.js';
import { V3Event, V3Fixture, V3ProjectedState } from './types.js';

export * from './types.js';
export * from './economics.js';
export * from './projector.js';
export * from './resolution.js';
export * from './replay.js';
export * from './schemas.js';
export * from './source-guard.js';
export * from './publication.js';

/**
 * The alias reader of the verifier's own source guard.
 *
 * The name is the short alias of the E2 verifier, so a caller of the Stage may use one
 * spelling for the whole campaign.
 */
export const vGuardAliases = v3GuardAliases;

/** The closure guard of the verifier's own source guard, under its short alias. */
export const vGuardClosure = v3GuardClosure;

/** One verification check of the verifier. */
export interface VVerificationCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The result of the verification of one fixture. */
export interface VVerificationResult {
  readonly fixtureId: string;
  readonly ok: boolean;
  readonly checks: readonly VVerificationCheck[];
  readonly failedCheckIds: readonly string[];
  readonly expectedEventCount: number;
  readonly observedEventCount: number;
  readonly verifiedBoundaryCount: number;
  readonly expectedJournalSha256: string;
  readonly observedJournalSha256: string;
  readonly derivedStateSha256: string;
  readonly observedStateSha256: string;
  readonly resolutionEconomicTraces: readonly V3ResolutionEconomicTrace[];
}

/** One hand vector of the fixture manifest. */
export interface VHandVector {
  readonly sessionIndex?: number;
  readonly expectedEventKinds?: readonly string[];
  readonly expectedEventIds?: readonly string[];
  readonly expectedEventCount?: number;
  readonly expectedPreCloseStateSha256?: string;
}

/** The input of the verification of one fixture. */
export interface VVerifyFixtureInput {
  readonly fixture: unknown;
  readonly events: readonly unknown[];
  readonly finalState: unknown | null;
  readonly handVectors?: readonly unknown[];
}

/**
 * Verify the observed journal of one fixture against the sealed facts.
 *
 * The verifier derives the expected atomic outcome of every due order from the sealed
 * facts and from its OWN prior state, it compares the derived after rows with the declared
 * ones and it checks every equation of contract 92 §6 and §8.
 *
 * The two journal digests cover the ATOMIC-RESOLUTION events: they are the part of the
 * journal that the verifier derives independently. They are comparable with each other.
 */
export function vVerifyFixture(input: VVerifyFixtureInput): VVerificationResult {
  const checks: VVerificationCheck[] = [];
  const fixture = input.fixture as V3Fixture;
  const events = input.events as readonly V3Event[];
  const replay: V3ReplayResult = v3ReplayJournal(fixture, events);
  for (const check of replay.checks) {
    checks.push({
      checkId: check.checkId,
      name: check.name,
      ok: check.ok,
      detail: check.detail,
    });
  }

  // ---- the independently projected final state ----------------------------------------------------------
  const derivedStateSha256 = v3CanonicalDigest(replay.state);
  const observedStateSha256 =
    input.finalState === null ? '' : v3CanonicalDigest(input.finalState as V3ProjectedState);
  const stateOk =
    input.finalState !== null &&
    v3CanonicalJson(replay.state) === v3CanonicalJson(input.finalState as V3ProjectedState);
  checks.push({
    checkId: 'E3-VR-34',
    name: 'the observed final state equals the independently projected final state',
    ok: stateOk,
    detail: stateOk
      ? 'the final state matches the independently projected state exactly'
      : 'the final state differs from the independently projected final state',
  });

  // ---- the hand vectors, when the caller binds them ---------------------------------------------------
  const handVectors = (input.handVectors ?? []) as readonly VHandVector[];
  if (handVectors.length > 0) {
    const failures: string[] = [];
    for (const vector of handVectors) {
      const sessionEvents = events.filter(
        (event) => vector.sessionIndex === undefined || event.sessionIndex === vector.sessionIndex,
      );
      if (vector.expectedEventCount !== undefined && sessionEvents.length !== vector.expectedEventCount) {
        failures.push(
          `the session ${String(vector.sessionIndex)} carries ${sessionEvents.length} events instead of ${vector.expectedEventCount}`,
        );
      }
      if (vector.expectedEventKinds !== undefined) {
        const kinds = sessionEvents.map((event) => event.kind);
        if (v3CanonicalJson(kinds) !== v3CanonicalJson(vector.expectedEventKinds)) {
          failures.push(`the event kinds of the session ${String(vector.sessionIndex)} differ`);
        }
      }
      if (vector.expectedEventIds !== undefined) {
        const ids = sessionEvents.map((event) => event.eventId);
        if (v3CanonicalJson(ids) !== v3CanonicalJson(vector.expectedEventIds)) {
          failures.push(`the event identifiers of the session ${String(vector.sessionIndex)} differ`);
        }
      }
      if (vector.expectedPreCloseStateSha256 !== undefined) {
        const close = sessionEvents.find((event) => event.kind === 'SESSION_CLOSED');
        const observed = close?.payload['preCloseStateSha256'];
        if (observed !== vector.expectedPreCloseStateSha256) {
          failures.push(
            `the pre-close state digest of the session ${String(vector.sessionIndex)} differs`,
          );
        }
      }
    }
    checks.push({
      checkId: 'E3-VR-36',
      name: 'the hand vectors of the fixture manifest are reproduced',
      ok: failures.length === 0,
      detail:
        failures.length === 0
          ? `the ${handVectors.length} hand vectors are reproduced exactly`
          : failures.join('; '),
    });
  }

  const failedCheckIds = checks.filter((check) => !check.ok).map((check) => check.checkId);
  return {
    fixtureId: fixture.fixtureId,
    ok: failedCheckIds.length === 0,
    checks,
    failedCheckIds,
    expectedEventCount: replay.expectedEventCount,
    observedEventCount: replay.observedEventCount,
    verifiedBoundaryCount: replay.verifiedBoundaryCount,
    expectedJournalSha256: resolutionDigest(replay.derivedResolutionEvents),
    observedJournalSha256: resolutionDigest(replay.observedResolutionEvents),
    derivedStateSha256,
    observedStateSha256,
    resolutionEconomicTraces: replay.resolutionEconomicTraces,
  };
}

/** The result of the verification of one disposable work root. */
export interface VWorkRootResult {
  readonly ok: boolean;
  readonly checks: readonly VVerificationCheck[];
  readonly failedCheckIds: readonly string[];
  readonly observedFixtureIds: readonly string[];
  readonly expectedEventCount: number;
  readonly observedEventCount: number;
  readonly verifiedBoundaryCount: number;
  readonly hashes: Readonly<Record<string, string>>;
}

/** The input of the verification of one disposable work root. */
export interface VVerifyWorkRootInput {
  /** the absolute disposable work root: it carries `fixtures/<fixtureId>.json` and `journal.json` */
  readonly root: string;
  /** the exact expected fixture set */
  readonly expectedFixtureIds: readonly string[];
}

/**
 * Verify every fixture of one disposable work root.
 *
 * The function is READ ONLY: it reads the fixtures and the root artifact of the work root
 * and it never writes anything.
 */
export function vVerifyWorkRoot(input: VVerifyWorkRootInput): VWorkRootResult {
  const checks: VVerificationCheck[] = [];
  const hashes: Record<string, string> = {};
  const journalPath = resolve(input.root, 'journal.json');
  if (!existsSync(journalPath)) {
    checks.push({
      checkId: 'E3-VW-01',
      name: 'the work root carries the root artifact',
      ok: false,
      detail: `${journalPath} is missing`,
    });
    return {
      ok: false,
      checks,
      failedCheckIds: ['E3-VW-01'],
      observedFixtureIds: [],
      expectedEventCount: 0,
      observedEventCount: 0,
      verifiedBoundaryCount: 0,
      hashes,
    };
  }
  const artifact = JSON.parse(readFileSync(journalPath, 'utf8')) as {
    readonly journal: readonly { readonly fixtureId: string; readonly events: readonly V3Event[] }[];
    readonly finalState: readonly { readonly fixtureId: string; readonly finalState: V3ProjectedState }[];
  };
  // The root artifact is CLOSED: an unknown field is a failure.
  const artifactSchema = v3ValidateClosed(V3_ROOT_ARTIFACT_SCHEMA, artifact as unknown);
  checks.push({
    checkId: 'E3-VW-03',
    name: 'the root artifact validates against the closed schema of the verifier',
    ok: artifactSchema.ok,
    detail: artifactSchema.ok
      ? 'the root artifact validates against the closed schema of the verifier'
      : artifactSchema.errors.slice(0, 3).join('; '),
  });
  const observedFixtureIds = artifact.journal.map((entry) => entry.fixtureId).sort();
  const expected = [...input.expectedFixtureIds].sort();
  const missing = expected.filter((id) => !observedFixtureIds.includes(id));
  const extra = observedFixtureIds.filter((id) => !expected.includes(id));
  checks.push({
    checkId: 'E3-VW-01',
    name: 'the work root carries exactly the expected fixture set',
    ok: missing.length === 0 && extra.length === 0,
    detail:
      missing.length === 0 && extra.length === 0
        ? `the ${observedFixtureIds.length} fixtures of the work root are exactly the expected set`
        : `the missing fixtures are ${missing.join(',')} and the extra fixtures are ${extra.join(',')}`,
  });

  let expectedEventCount = 0;
  let observedEventCount = 0;
  let verifiedBoundaryCount = 0;
  for (const fixtureId of observedFixtureIds) {
    const fixturePath = resolve(input.root, `fixtures/${fixtureId}.json`);
    if (!existsSync(fixturePath)) {
      checks.push({
        checkId: `E3-VW-02:${fixtureId}`,
        name: `the fixture ${fixtureId} is present in the work root`,
        ok: false,
        detail: `${fixturePath} is missing`,
      });
      continue;
    }
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as V3Fixture;
    const fixtureSchema = v3ValidateClosed(V3_FIXTURE_SCHEMA, fixture as unknown);
    const entry = artifact.journal.find((row) => row.fixtureId === fixtureId);
    const stateEntry = artifact.finalState.find((row) => row.fixtureId === fixtureId);
    const result = vVerifyFixture({
      fixture: fixture as unknown,
      events: (entry?.events ?? []) as unknown as readonly unknown[],
      finalState: stateEntry === undefined ? null : (stateEntry.finalState as unknown),
    });
    expectedEventCount += result.expectedEventCount;
    observedEventCount += result.observedEventCount;
    verifiedBoundaryCount += result.verifiedBoundaryCount;
    hashes[`${fixtureId}.derivedStateSha256`] = result.derivedStateSha256;
    hashes[`${fixtureId}.observedStateSha256`] = result.observedStateSha256;
    hashes[`${fixtureId}.expectedJournalSha256`] = result.expectedJournalSha256;
    hashes[`${fixtureId}.observedJournalSha256`] = result.observedJournalSha256;
    checks.push({
      checkId: `E3-VW-02:${fixtureId}`,
      name: `the fixture ${fixtureId} passes the independent verification`,
      ok: fixtureSchema.ok && result.ok,
      detail: fixtureSchema.ok && result.ok
        ? `the fixture ${fixtureId} passes every check`
        : `the failed checks are ${fixtureSchema.ok ? result.failedCheckIds.join(',') : fixtureSchema.errors.slice(0, 2).join('; ')}`,
    });
  }

  const failedCheckIds = checks.filter((check) => !check.ok).map((check) => check.checkId);
  return {
    ok: failedCheckIds.length === 0,
    checks,
    failedCheckIds,
    observedFixtureIds,
    expectedEventCount,
    observedEventCount,
    verifiedBoundaryCount,
    hashes,
  };
}

/** One row of the resolution matrix of contract 92 §7. */
export interface VResolutionMatrixRow {
  readonly caseId: string;
  readonly orderClass: string;
  readonly proposalClass: string;
  readonly fundingClass: string;
  readonly allocationClass: string;
  readonly tier1Before: boolean;
  readonly tier2Before: boolean;
  readonly expectedMember: string;
  readonly expectedOrderState: string | null;
  readonly expectedTier1After: boolean;
  readonly expectedTier2After: boolean;
  readonly expectedReservationDeltaFen: number;
  readonly expectedCashDeltaKind: string;
  readonly persistentReissueRequired: boolean;
}

/** The seven frozen order classes of the resolution matrix. */
const V_MATRIX_ORDER_CLASSES: readonly string[] = Object.freeze([
  'BUY_ORDINARY',
  'BUY_GRID',
  'SELL_ORDINARY',
  'SELL_GRID',
  'SELL_TIER1',
  'SELL_TIER2',
  'SELL_RISK_LIQUIDATION',
]);

/**
 * The verifier's OWN independent regeneration of the forty-six case resolution matrix of
 * contract 92 §7.
 *
 * The matrix is a GENERATED contract artifact. The producer seals it and the verifier
 * regenerates it independently: a missing, an extra, a duplicate or a wrong member fails.
 *
 * The expected reservation delta is `-1` when the resolution releases the complete
 * remaining reservation amount out of the reserved pool and `0` when no reservation
 * changes. The eleven invalid cases write no journal at all.
 */
export function vBuildResolutionMatrix(): readonly VResolutionMatrixRow[] {
  const rows: VResolutionMatrixRow[] = [];
  let counter = 0;
  const push = (row: Omit<VResolutionMatrixRow, 'caseId'>): void => {
    counter += 1;
    rows.push({ caseId: `E3-RM-${String(counter).padStart(3, '0')}`, ...row });
  };
  for (const orderClass of V_MATRIX_ORDER_CLASSES) {
    const isBuy = orderClass === 'BUY_ORDINARY' || orderClass === 'BUY_GRID';
    const isTier1 = orderClass === 'SELL_TIER1';
    const isTier2 = orderClass === 'SELL_TIER2';
    const isLiquidation = orderClass === 'SELL_RISK_LIQUIDATION';
    // A tier-2 order is legal only when tier one is already taken and tier two is not.
    const tier1Before = isTier2;
    const tier2Before = false;
    // ---- the zero proposal ---------------------------------------------------------------------------
    push({
      orderClass,
      proposalClass: 'ZERO',
      fundingClass: 'NOT_APPLICABLE',
      allocationClass: 'NOT_APPLICABLE',
      tier1Before,
      tier2Before,
      expectedMember: 'ORDER_NO_FILL_TERMINATED',
      expectedOrderState: 'EXPIRED',
      expectedTier1After: tier1Before,
      expectedTier2After: tier2Before,
      expectedReservationDeltaFen: isBuy ? -1 : 0,
      expectedCashDeltaKind: isBuy ? 'RESERVATION_RELEASED_TO_AVAILABLE' : 'NO_CASH_DELTA',
      persistentReissueRequired: isLiquidation,
    });
    // ---- the positive proposals ------------------------------------------------------------------------
    for (const proposalClass of ['POSITIVE_PARTIAL', 'POSITIVE_FULL'] as const) {
      for (const sufficient of [true, false] as const) {
        const commits = sufficient;
        push({
          orderClass,
          proposalClass,
          fundingClass: isBuy
            ? sufficient
              ? 'FUNDING_SUFFICIENT'
              : 'FUNDING_INSUFFICIENT'
            : 'NOT_APPLICABLE',
          allocationClass: isBuy
            ? 'NOT_APPLICABLE'
            : sufficient
              ? 'ALLOCATION_SUFFICIENT'
              : 'ALLOCATION_INSUFFICIENT',
          tier1Before,
          tier2Before,
          expectedMember: commits ? 'ORDER_FILL_COMMITTED' : 'ORDER_NO_FILL_TERMINATED',
          expectedOrderState: commits
            ? proposalClass === 'POSITIVE_FULL'
              ? 'FILLED'
              : 'PARTIALLY_FILLED'
            : 'EXPIRED',
          expectedTier1After: commits && isTier1 ? true : tier1Before,
          expectedTier2After: commits && isTier2 ? true : tier2Before,
          expectedReservationDeltaFen: isBuy ? -1 : 0,
          expectedCashDeltaKind: commits
            ? isBuy
              ? 'AVAILABLE_CONSUMED'
              : 'CASH_RECEIVED'
            : isBuy
              ? 'RESERVATION_RELEASED_TO_AVAILABLE'
              : 'NO_CASH_DELTA',
          persistentReissueRequired: isLiquidation && !commits,
        });
      }
    }
  }
  // ---- the eleven invalid cases -------------------------------------------------------------------------
  for (const orderClass of V_MATRIX_ORDER_CLASSES) {
    const isTier1 = orderClass === 'SELL_TIER1';
    const isTier2 = orderClass === 'SELL_TIER2';
    push({
      orderClass,
      proposalClass: 'ZERO',
      fundingClass: 'NOT_APPLICABLE',
      allocationClass: 'NOT_APPLICABLE',
      tier1Before: isTier1 ? true : isTier2,
      tier2Before: false,
      expectedMember: 'INVALID_EVIDENCE',
      expectedOrderState: null,
      expectedTier1After: isTier1 ? true : false,
      expectedTier2After: false,
      expectedReservationDeltaFen: 0,
      expectedCashDeltaKind: 'NO_JOURNAL',
      persistentReissueRequired: false,
    });
  }
  push({
    orderClass: 'SELL_TIER1',
    proposalClass: 'ZERO',
    fundingClass: 'NOT_APPLICABLE',
    allocationClass: 'NOT_APPLICABLE',
    tier1Before: true,
    tier2Before: false,
    expectedMember: 'INVALID_EVIDENCE',
    expectedOrderState: null,
    expectedTier1After: true,
    expectedTier2After: false,
    expectedReservationDeltaFen: 0,
    expectedCashDeltaKind: 'NO_JOURNAL',
    persistentReissueRequired: false,
  });
  for (const [tier1Before, tier2Before] of [
    [false, false],
    [false, true],
    [true, true],
  ] as const) {
    push({
      orderClass: 'SELL_TIER2',
      proposalClass: 'ZERO',
      fundingClass: 'NOT_APPLICABLE',
      allocationClass: 'NOT_APPLICABLE',
      tier1Before,
      tier2Before,
      expectedMember: 'INVALID_EVIDENCE',
      expectedOrderState: null,
      expectedTier1After: tier1Before,
      expectedTier2After: tier2Before,
      expectedReservationDeltaFen: 0,
      expectedCashDeltaKind: 'NO_JOURNAL',
      persistentReissueRequired: false,
    });
  }
  return rows;
}
