/**
 * DLV3-DATA-301..305 — the level-parameterised research scope.
 *
 * L1 and L2 differ ONLY in the window boundaries and the level/gate labels.
 * The identity builder, the FieldEvaluation contract, the protocol-v2 verifier
 * and the partition accounting are shared, so a second parallel framework is
 * never created: the same code runs at L1 and L2 with a different scope.
 *
 * L1 (accepted by Codex): warmup 2018-01-01..2021-09-30, decision window
 * 2021-10-01..2024-09-30, hold-out 2025-10-01..2026-09-30.
 *
 * L2 (this stage): the same warmup, the FULL five-year decision window
 * 2021-10-01..2026-09-30, and the same hold-out, which is collected and
 * frozen but never read for research, selection or tuning.
 */

export interface ScopeSpec {
  dataLevel: 'L1' | 'L2';
  gateId: 'G2' | 'G3';
  decisionWindow: { from: string; to: string };
  warmupWindow: { from: string; to: string };
  /** The forbidden hold-out: collected and frozen, never read for research. */
  holdoutFrom: string;
  /** One day after the scope ceiling. */
  firstDayAfterCeiling: string;
  scopeCeiling: string;
  /** The pre-window membership anchor that proves membership on the first decision date. */
  membershipAnchor: string;
}

export const L1_SCOPE: ScopeSpec = {
  dataLevel: 'L1',
  gateId: 'G2',
  decisionWindow: { from: '2021-10-01', to: '2024-09-30' },
  warmupWindow: { from: '2018-01-01', to: '2021-09-30' },
  holdoutFrom: '2025-10-01',
  firstDayAfterCeiling: '2024-10-01',
  scopeCeiling: '2024-09-30',
  membershipAnchor: '2021-09-30',
};

export const L2_SCOPE: ScopeSpec = {
  dataLevel: 'L2',
  gateId: 'G3',
  decisionWindow: { from: '2021-10-01', to: '2026-09-30' },
  warmupWindow: { from: '2018-01-01', to: '2021-09-30' },
  holdoutFrom: '2025-10-01',
  firstDayAfterCeiling: '2026-10-01',
  scopeCeiling: '2026-09-30',
  membershipAnchor: '2021-09-30',
};

export const SCOPES: Record<string, ScopeSpec> = { l1: L1_SCOPE, l2: L2_SCOPE };

/** Resolve a scope from a CLI flag; unknown levels fail closed. */
export function resolveScope(name: string | undefined): ScopeSpec {
  if (!name) return L1_SCOPE;
  const s = SCOPES[name.toLowerCase()];
  if (!s) throw new Error(`unknown scope "${name}"; expected one of ${Object.keys(SCOPES).join(', ')}`);
  return s;
}

/**
 * G3-R1-01 — the DATA QUALIFICATION window and the RESEARCH READ window are two
 * DIFFERENT contracts and must never be expressed by one function.
 *
 * 1. DATA QUALIFICATION covers the COMPLETE formal window
 *    `2021-10-01..2026-09-30`, hold-out INCLUDED. It asks only whether a fact
 *    exists, is PIT-visible, carries the right unit, resolves its lineage, is
 *    conflict-free and hashes as published. It never produces eligibility,
 *    ranking, selection or performance.
 *
 * 2. RESEARCH / PERFORMANCE READ is restricted to the development window
 *    `2021-10-01..2025-09-30`. Any selection, tuning, return or holdings read
 *    of `2025-10-01..2026-09-30` must fail closed.
 *
 * The rejected candidate removed the hold-out from every evaluated identity,
 * which shrank the formal data denominator and made the plan (363,300
 * trade-state identities) disagree with the materialised sets (291,000).
 */
export function dataQualificationDecisionDates(decisionDates: string[], scope: ScopeSpec): string[] {
  return decisionDates
    .filter((d) => d >= scope.decisionWindow.from && d <= scope.decisionWindow.to)
    .sort();
}

/** The decision dates a research/performance consumer may read. */
export function researchReadableDecisionDates(decisionDates: string[], scope: ScopeSpec): string[] {
  return dataQualificationDecisionDates(decisionDates, scope).filter((d) => d < scope.holdoutFrom);
}

/** The decision dates that are collected, qualified, and NEVER readable by research. */
export function forbiddenHoldoutDates(decisionDates: string[], scope: ScopeSpec): string[] {
  return dataQualificationDecisionDates(decisionDates, scope).filter((d) => d >= scope.holdoutFrom);
}

/** True when a date is inside the forbidden hold-out. */
export function isHoldout(scope: ScopeSpec, date: string): boolean {
  return date >= scope.holdoutFrom;
}

/** The years a scope must acquire, inclusive. */
export function scopeYears(scope: ScopeSpec): number[] {
  const from = Number(scope.warmupWindow.from.slice(0, 4));
  const to = Number(scope.scopeCeiling.slice(0, 4));
  const out: number[] = [];
  for (let y = from; y <= to; y += 1) out.push(y);
  return out;
}

/**
 * The ONE canonical JSON serialisation used for every hashed artefact.
 *
 * Object keys are sorted recursively and array order is preserved. The producer
 * and the independent verifier MUST use the same function, or the same content
 * hashes differently and every hash comparison becomes a false alarm.
 */
export function canonicalJson(value: unknown): string {
  const walk = (v: unknown): string => {
    if (Array.isArray(v)) return `[${v.map(walk).join(',')}]`;
    if (v !== null && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${walk(o[k])}`).join(',')}}`;
    }
    return JSON.stringify(v === undefined ? null : v);
  };
  return walk(value);
}

/**
 * The ONE canonical set form: rows are ordered by their canonical form and
 * emitted in canonical form. The producer and the independent verifier must
 * agree on this, or the same content produces two different digests.
 */
export function canonSetRows(rows: unknown[]): unknown[] {
  return [...rows]
    .map((r) => canonicalJson(r))
    .sort()
    .map((r) => JSON.parse(r) as unknown);
}

// ---------------------------------------------------------------------------
// G3-R1-06 — versioned canonicalisation and verifier dispatch.
//
// The accepted L1 candidate was sealed BEFORE `canonicalJson` sorted object
// keys: its normalized fact rows keep INSERTION key order. Its bytes and its
// own checksums are valid and must stay replayable offline. Rather than weaken
// the current contract (or touch the old candidate), the canonical form is
// versioned and the verifier dispatches on the version sealed in the candidate.
// An unknown version fails closed.
// ---------------------------------------------------------------------------

export type CanonicalizationVersion = 'dlv3-canon.v1' | 'dlv3-canon.v2';

/** The form used by the accepted L1 candidate: rows keep their published key order. */
export const CANON_V1: CanonicalizationVersion = 'dlv3-canon.v1';
/** The form used from the Gate 3 corrective onward: recursively sorted keys. */
export const CANON_V2: CanonicalizationVersion = 'dlv3-canon.v2';

export const CANONICALIZATION_VERSIONS: readonly CanonicalizationVersion[] = Object.freeze([CANON_V1, CANON_V2]);

export class UnknownContractVersion extends Error {
  readonly code = 'UNKNOWN_CONTRACT_VERSION';
  constructor(what: string, version: string, known: readonly string[]) {
    super(`UNKNOWN_CONTRACT_VERSION: ${what} "${version}" is not one of ${known.join(', ')}; refusing to guess`);
  }
}

export function resolveCanonicalizationVersion(version: string | undefined): CanonicalizationVersion {
  const v = version ?? '';
  const hit = CANONICALIZATION_VERSIONS.find((x) => x === v);
  if (!hit) throw new UnknownContractVersion('canonicalizationVersion', v, CANONICALIZATION_VERSIONS);
  return hit;
}

/**
 * `dlv3-canon.v1`: the set form of the accepted L1 candidate.
 *
 * Rows are ordered by their PUBLISHED serialisation (so the order is stable)
 * but each row keeps the key order it was written with. Re-serialising a v1
 * candidate with the v2 form would change every digest, which is exactly the
 * reproducibility regression the review rejected.
 */
export function canonSetRowsV1(rows: unknown[]): unknown[] {
  return [...rows]
    .map((r) => ({ text: JSON.stringify(r), row: r }))
    .sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : 0))
    .map((x) => x.row);
}

/** The version-dispatching canonical set form used by every hashed artefact. */
export function canonSetRowsFor(version: CanonicalizationVersion, rows: unknown[]): unknown[] {
  return version === CANON_V1 ? canonSetRowsV1(rows) : canonSetRows(rows);
}

