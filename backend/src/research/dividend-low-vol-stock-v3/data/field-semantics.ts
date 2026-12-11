/**
 * DLV3-DATA-112 §4.4 — the SINGLE, versioned field-semantics registry (v2).
 *
 * Every consumer of a fundamental field's unit reads it from here:
 * the normalizer, the PIT accessors, the coverage calculator and any
 * selector. `contracts.ts` no longer keeps its own competing unit table.
 *
 * v2 changes over v1, each for a reason that is recorded, not cosmetic:
 *
 *  1. `roeAvg` and `npMargin` were `unknown`. Both are now PROVEN to be
 *     stored as ratio fractions, by two independent cross-checks
 *     (`dlv3-data-4-unit-crosscheck.ts`), and both evidence bundles are
 *     hash-pinned.
 *  2. v1 cited the wrong payload COLUMNS: it attributed 000001/FY2018
 *     `17170411366.00` to netProfit (that is `totalShare`) and
 *     `0.212636` to epsTTM (that is `npMargin`). `evidenceExample` below is
 *     machine-checked against the cited payload by
 *     `dlv3-data-4-evidence-alignment.ts`, so a column swap now fails the
 *     build instead of silently mis-describing the data.
 *  3. v1 described `liqaShare` as "per-share liquid assets" and
 *     `contracts.ts` typed it as CNY. It is 流通股本 — a SHARE COUNT.
 *
 * Storage scale is never inferred from a value's magnitude. A field is
 * `verified` only when every evidenceRef resolves, its hash matches, and the
 * corresponding cross-check passed; otherwise the canonical unit stays
 * `unknown` and the field cannot enter a coverage numerator.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const FIELD_SEMANTICS_REGISTRY_VERSION = 'dlv3-field-semantics.v3';

/**
 * Placeholder digest for an artifact whose digest is bound by the run-owned
 * semantic lock. It is NOT a valid sha256: any consumer that sees it must
 * refuse, which is exactly the fail-closed behaviour G1-R4-01 requires.
 */
export const DERIVED = 'DERIVED-BY-SEMANTIC-LOCK';

/** Placeholder path for the run-owned cross-check; the lock rewrites it. */
export const DERIVED_CROSSCHECK_PATH = '__RUN_OWNED_UNIT_CROSSCHECK__';

export type CanonicalUnit =
  | 'ratio_fraction'
  | 'percent'
  | 'CNY'
  | 'CNY_per_share'
  | 'shares'
  | 'unknown';

/** Availability rule, stated per field rather than assumed globally. */
export type AvailableAtRule = 'pubDate';

export type MissingPolicy = 'reject_chunk' | 'retain_as_unknown';

export interface EvidenceRef {
  evidenceId: string;
  kind: 'provider_doc' | 'provider_payload' | 'primary_filing' | 'cross_check_report';
  /**
   * Repo-relative path of the artifact this reference points at. For a
   * DERIVED artifact the path is the layer's OUTPUT path; its digest is
   * supplied by the semantic lock, never left empty in the lock itself.
   */
  path: string;
  /**
   * SHA-256 the artifact must still have. MUST be a concrete 64-hex digest
   * in a resolved registry. The empty string and the `runtime-hashed`
   * exemption are both forbidden: an unpinned reference behind
   * `verified=true` lets the evidence change without invalidating the run.
   */
  sha256: string;
  /** Human-locatable position inside the artifact (line range / row key). */
  locator: string;
  supports: string;
}

export interface Transform {
  transformId: string;
  transformVersion: number;
  description: string;
  apply: (v: number) => number;
}

/**
 * Presentation transforms are deliberately SEPARATE from storage transforms.
 * A UI that shows "21.26%" applies `percent_display` to a
 * `ratio_fraction`; it never rewrites the raw or canonical fact.
 */
export const TRANSFORMS: Readonly<Record<string, Transform>> = {
  identity: {
    transformId: 'identity',
    transformVersion: 1,
    description: 'value is already in its canonical unit; no conversion',
    apply: (v) => v,
  },
  percent_display: {
    transformId: 'percent_display',
    transformVersion: 1,
    description: 'PRESENTATION ONLY: ratio fraction -> percentage points for display',
    apply: (v) => v * 100,
  },
};

export interface FieldSemantic {
  providerColumn: string;
  businessMeaning: string;
  /** The unit BaoStock actually stores the raw value in. */
  providerStorageUnit: string;
  canonicalUnit: CanonicalUnit;
  transformId: string;
  transformVersion: number;
  verified: boolean;
  evidenceGrade: 'authoritative' | 'cross_checked' | 'insufficient';
  evidenceRefs: EvidenceRef[];
  /** Content hash of the provider evidence bundle the refs belong to. */
  evidenceBundleHash: string | null;
  availableAtRule: AvailableAtRule;
  missingPolicy: MissingPolicy;
  usableForStrategyFilter: boolean;
  usableForCoverageNumerator: boolean;
  /** Why the field is unverified. Null when verified. */
  unverifiedReason: string | null;
  /**
   * A value copied from the cited payload BY COLUMN NAME. The alignment test
   * reads this value back out of the raw payload; a column swap fails.
   */
  evidenceExample: { symbol: string; year: string; field: string; value: string } | null;
}

const DOC_COMMIT = '98cb65162c2c7dba63d80292f40759a617630b4e';
const DOC_DIR = `backend/data/research/dividend-low-vol-stock-v3/provider-evidence/baostock/${DOC_COMMIT}`;
/** Content hash of the provider evidence bundle, produced by dlv3-data-4-provider-evidence.ts. */
export const PROVIDER_EVIDENCE_BUNDLE_HASH = '0ba1fdf3189669794bb6e87c07630b40f7faa1d2e4b07d08dd9cc824f7bfaade';
const PAYLOAD_000001_2018 =
  'backend/data/research/dividend-low-vol-stock-v3/snapshots/fundamentals/cs300/baostock_query_profit_data/000001/2018/payload.json';
const PAYLOAD_000001_2018_SHA = '075ed5b4d8834bc18fe7c79f4b17589609f1c8cfc3305f02eb8fc4355c9fac05';
/**
 * The DERIVED evidence artifact is now the RUN-OWNED cross-check report. Its
 * path is supplied by the semantic lock; this constant is only the default
 * used when a lock is not in play, and the lock REPLACES it with the
 * run-owned path so two runs can never bind each other's cross-check.
 */
export const DEFAULT_CROSSCHECK_REL =
  'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/<runId>/unit-crosscheck.json';

/** pythonAPI.md L548-L555, the 返回数据说明 table for query_profit_data. */
const docRef = (evidenceId: string, locator: string, supports: string): EvidenceRef => ({
  evidenceId,
  kind: 'provider_doc',
  path: `${DOC_DIR}/pythonAPI.md`,
  sha256: '06369ec88c16977b2efe295f5a0d576c48d80066144b2f22df10cd909795e8fb',
  locator,
  supports,
});

export const FIELD_SEMANTICS: Readonly<Record<string, FieldSemantic>> = {
  roeAvg: {
    providerColumn: 'roeAvg',
    businessMeaning: '净资产收益率(平均): return on equity using the simple average of opening and closing equity attributable to the parent',
    providerStorageUnit: 'ratio_fraction',
    canonicalUnit: 'ratio_fraction',
    transformId: 'identity',
    transformVersion: 1,
    verified: true,
    evidenceGrade: 'cross_checked',
    evidenceBundleHash: PROVIDER_EVIDENCE_BUNDLE_HASH,
    evidenceRefs: [
      docRef('baostock-pythonAPI-md', 'L548 (净资产收益率(平均)(%) + the documented formula)',
        "states the DISPLAY unit as percent points and the formula 归母净利润/[(期初+期末归母权益)/2]*100%"),
      {
        evidenceId: 'roeAvg-primary-filing-crosscheck',
        kind: 'cross_check_report',
        // DERIVED: the digest is bound by the run-owned semantic lock, which
        // hashes the run-owned cross-check report. Leaving this empty in the
        // source registry is fine ONLY because the lock resolves it before
        // anything is allowed to treat the field as verified.
        path: DERIVED_CROSSCHECK_PATH,
        sha256: DERIVED,
        locator: 'roeAvg.admissible rows and median/p90',
        supports:
          "recomputing the documented formula from annual reports filed on 巨潮资讯 reproduces the " +
          'provider value to <0.001 percentage points, so the raw value is a ratio fraction, not percent points',
      },
      {
        evidenceId: 'baostock-pythonAPI-md-example',
        kind: 'provider_doc',
        path: `${DOC_DIR}/pythonAPI.md`,
        sha256: '06369ec88c16977b2efe295f5a0d576c48d80066144b2f22df10cd909795e8fb',
        locator: 'L536-L538 (the official return example row)',
        supports:
          'the SAME official row returns roeAvg=0.074617 while the table labels the column (%), which ' +
          'is the contradiction the cross-check resolves',
      },
    ],
    availableAtRule: 'pubDate',
    missingPolicy: 'reject_chunk',
    usableForStrategyFilter: true,
    usableForCoverageNumerator: true,
    unverifiedReason: null,
    evidenceExample: { symbol: '000001', year: '2018', field: 'roeAvg', value: '0.107415' },
  },
  npMargin: {
    providerColumn: 'npMargin',
    businessMeaning: '销售净利率: net profit over operating revenue',
    providerStorageUnit: 'ratio_fraction',
    canonicalUnit: 'ratio_fraction',
    transformId: 'identity',
    transformVersion: 1,
    verified: true,
    evidenceGrade: 'cross_checked',
    evidenceBundleHash: PROVIDER_EVIDENCE_BUNDLE_HASH,
    evidenceRefs: [
      docRef('baostock-pythonAPI-md', 'L549 (销售净利率(%) + the documented formula)',
        'states the display unit as percent points and the formula 净利润/营业收入*100%'),
      {
        evidenceId: 'npMargin-filing-crosscheck',
        kind: 'cross_check_report',
        path: DERIVED_CROSSCHECK_PATH,
        sha256: DERIVED,
        locator: 'npMargin.admissible rows and consistencyPct',
        supports:
          'netProfit / MBRevenue recomputed from the SAME provider row reproduces npMargin to the ' +
          'provider 6-decimal precision, so the raw value is a ratio fraction',
      },
    ],
    availableAtRule: 'pubDate',
    missingPolicy: 'reject_chunk',
    usableForStrategyFilter: true,
    usableForCoverageNumerator: true,
    unverifiedReason: null,
    evidenceExample: { symbol: '000001', year: '2018', field: 'npMargin', value: '0.212636' },
  },
  gpMargin: {
    providerColumn: 'gpMargin',
    businessMeaning: '销售毛利率: gross profit over revenue',
    providerStorageUnit: 'unknown',
    canonicalUnit: 'unknown',
    transformId: 'identity',
    transformVersion: 1,
    verified: false,
    evidenceGrade: 'insufficient',
    evidenceBundleHash: null,
    evidenceRefs: [],
    availableAtRule: 'pubDate',
    missingPolicy: 'retain_as_unknown',
    usableForStrategyFilter: false,
    usableForCoverageNumerator: false,
    unverifiedReason:
      'The payload captured gpMargin as an EMPTY cell for 000001/FY2018, so no in-corpus value exists ' +
      'to cross-check; the provider document labels it (%) but supplies no worked example that resolves ' +
      'the display/storage contradiction. Not a Gate-1 core field; left unknown rather than guessed.',
    evidenceExample: null,
  },
  netProfit: {
    providerColumn: 'netProfit',
    businessMeaning: '净利润 for the report period, as published by the provider',
    providerStorageUnit: 'CNY',
    canonicalUnit: 'CNY',
    transformId: 'identity',
    transformVersion: 1,
    verified: true,
    evidenceGrade: 'authoritative',
    evidenceBundleHash: PROVIDER_EVIDENCE_BUNDLE_HASH,
    evidenceRefs: [
      docRef('baostock-pythonAPI-md', 'L551 (净利润(元))', 'declares the column unit as 元 (CNY)'),
      {
        evidenceId: 'netProfit-column-alignment',
        kind: 'provider_payload',
        path: PAYLOAD_000001_2018,
        sha256: PAYLOAD_000001_2018_SHA,
        locator: 'rows[0] at fields.indexOf("netProfit")',
        supports:
          'the payload column named netProfit holds 24818000000.000000 for 000001/FY2018, which equals ' +
          'the 归属于本公司股东的净利润 disclosed in the annual report summary (24,818 百万元). This ' +
          'CORRECTS v1, which cited 17170411366.00 — that is the totalShare column.',
      },
    ],
    availableAtRule: 'pubDate',
    missingPolicy: 'reject_chunk',
    usableForStrategyFilter: true,
    usableForCoverageNumerator: true,
    unverifiedReason: null,
    evidenceExample: { symbol: '000001', year: '2018', field: 'netProfit', value: '24818000000.000000' },
  },
  epsTTM: {
    providerColumn: 'epsTTM',
    businessMeaning: '每股收益 TTM: trailing-twelve-month profit attributable to the parent per share',
    providerStorageUnit: 'CNY_per_share',
    canonicalUnit: 'CNY_per_share',
    transformId: 'identity',
    transformVersion: 1,
    verified: true,
    evidenceGrade: 'cross_checked',
    evidenceBundleHash: PROVIDER_EVIDENCE_BUNDLE_HASH,
    evidenceRefs: [
      docRef('baostock-pythonAPI-md', 'L552 (每股收益: 归属母公司股东的净利润TTM/最新总股本)',
        'the documented formula divides a CNY profit by a share count, so the result is CNY per share'),
      {
        evidenceId: 'epsTTM-column-alignment',
        kind: 'provider_payload',
        path: PAYLOAD_000001_2018,
        sha256: PAYLOAD_000001_2018_SHA,
        locator: 'rows[0] at fields.indexOf("epsTTM")',
        supports:
          'the payload column named epsTTM holds 1.445393 for 000001/FY2018. This CORRECTS v1, which ' +
          'cited 0.212636 — that is the npMargin column.',
      },
    ],
    availableAtRule: 'pubDate',
    missingPolicy: 'reject_chunk',
    usableForStrategyFilter: true,
    usableForCoverageNumerator: true,
    unverifiedReason: null,
    evidenceExample: { symbol: '000001', year: '2018', field: 'epsTTM', value: '1.445393' },
  },
  MBRevenue: {
    providerColumn: 'MBRevenue',
    businessMeaning: '主营业务收入 (main-business operating revenue)',
    providerStorageUnit: 'unknown',
    canonicalUnit: 'unknown',
    transformId: 'identity',
    transformVersion: 1,
    verified: false,
    evidenceGrade: 'insufficient',
    evidenceBundleHash: null,
    evidenceRefs: [],
    availableAtRule: 'pubDate',
    missingPolicy: 'retain_as_unknown',
    usableForStrategyFilter: false,
    usableForCoverageNumerator: false,
    unverifiedReason:
      'The provider document names the column 主营营业收入(元) but does not state whether the STORED ' +
      'value is in 元 or is scaled. It is NOT a Gate-1 core field. Left unknown rather than guessed; the ' +
      'npMargin cross-check independently shows this column differs from the 营业收入 used in the ' +
      'provider\'s own npMargin formula for a material share of issuers.',
    evidenceExample: { symbol: '000001', year: '2018', field: 'MBRevenue', value: '116716000000.000000' },
  },
  totalShare: {
    providerColumn: 'totalShare',
    businessMeaning: '总股本: total shares outstanding',
    providerStorageUnit: 'shares',
    canonicalUnit: 'shares',
    transformId: 'identity',
    transformVersion: 1,
    verified: true,
    evidenceGrade: 'cross_checked',
    evidenceBundleHash: PROVIDER_EVIDENCE_BUNDLE_HASH,
    evidenceRefs: [
      docRef('baostock-pythonAPI-md', 'L554 (总股本)', 'declares the column as total share capital'),
      {
        evidenceId: 'totalShare-vs-share-count',
        kind: 'provider_payload',
        path: PAYLOAD_000001_2018,
        sha256: PAYLOAD_000001_2018_SHA,
        locator: 'rows[0] at fields.indexOf("totalShare")',
        supports:
          '17170411366.00 shares matches the 17,170,411,366 total share capital disclosed in the annual ' +
          'report summary, and is consistent with epsTTM = TTM profit / totalShare',
      },
    ],
    availableAtRule: 'pubDate',
    missingPolicy: 'reject_chunk',
    usableForStrategyFilter: true,
    usableForCoverageNumerator: true,
    unverifiedReason: null,
    evidenceExample: { symbol: '000001', year: '2018', field: 'totalShare', value: '17170411366.00' },
  },
  liqaShare: {
    providerColumn: 'liqaShare',
    businessMeaning: '流通股本: FLOATING (tradable) shares outstanding — a SHARE COUNT',
    providerStorageUnit: 'shares',
    canonicalUnit: 'shares',
    transformId: 'identity',
    transformVersion: 1,
    verified: true,
    evidenceGrade: 'cross_checked',
    evidenceBundleHash: PROVIDER_EVIDENCE_BUNDLE_HASH,
    evidenceRefs: [
      docRef('baostock-pythonAPI-md', 'L555 (流通股本)',
        'declares the column as FLOATING SHARE CAPITAL, i.e. a count of shares'),
      {
        evidenceId: 'liqaShare-column-alignment',
        kind: 'provider_payload',
        path: PAYLOAD_000001_2018,
        sha256: PAYLOAD_000001_2018_SHA,
        locator: 'rows[0] at fields.indexOf("liqaShare")',
        supports:
          '17170246773.00 sits within 0.001% of totalShare 17170411366.00, which is the signature of a ' +
          'float-share count for a fully-circulating issuer. This CORRECTS v1, which called this ' +
          '"per-share liquid assets", and contracts.ts, which typed it as CNY.',
      },
    ],
    availableAtRule: 'pubDate',
    missingPolicy: 'reject_chunk',
    usableForStrategyFilter: true,
    usableForCoverageNumerator: true,
    unverifiedReason: null,
    evidenceExample: { symbol: '000001', year: '2018', field: 'liqaShare', value: '17170246773.00' },
  },
};

export function fieldSemantic(fieldName: string): FieldSemantic | null {
  return Object.prototype.hasOwnProperty.call(FIELD_SEMANTICS, fieldName)
    ? FIELD_SEMANTICS[fieldName]!
    : null;
}

/**
 * Canonical value for a raw provider value.
 * Returns null when the field's unit is unknown: an unknown scale must never
 * be converted by assumption.
 */
export function canonicalize(fieldName: string, valueText: string | null): {
  value: number | null;
  canonicalUnit: CanonicalUnit;
  transformId: string;
  transformVersion: number;
  usable: boolean;
} {
  const s = fieldSemantic(fieldName);
  if (s === null || valueText === null || valueText.trim() === '') {
    return { value: null, canonicalUnit: 'unknown', transformId: 'identity', transformVersion: 1, usable: false };
  }
  const raw = Number(valueText);
  if (!Number.isFinite(raw) || s.canonicalUnit === 'unknown') {
    return { value: null, canonicalUnit: 'unknown', transformId: 'identity', transformVersion: 1, usable: false };
  }
  const t = TRANSFORMS[s.transformId];
  return {
    value: t ? t.apply(raw) : raw,
    canonicalUnit: s.canonicalUnit,
    transformId: s.transformId,
    transformVersion: s.transformVersion,
    usable: true,
  };
}

/**
 * Verify that every evidenceRef of a registry ENTRY resolves on disk and
 * still hashes to the recorded digest.
 *
 * Exported and parameterised on the registry so the falsification suite can
 * run it against a MUTATED registry and observe it reject, instead of only
 * asserting that the happy path passes. A `verified: true` field whose
 * evidence cannot be produced must fail closed here.
 */
export function verifyFieldEvidence(
  fieldName: string,
  semantic: FieldSemantic,
  resolvePath: (repoRelative: string) => string,
  readHash: (absPath: string) => string | null,
): { evidenceId: string; ok: boolean; reason: string }[] {
  if (!semantic.verified && semantic.evidenceRefs.length > 0) {
    return [{ evidenceId: '*', ok: false, reason: `${fieldName} carries evidence but is not verified` }];
  }
  if (semantic.verified && semantic.evidenceRefs.length === 0) {
    return [{ evidenceId: '*', ok: false, reason: `${fieldName} claims verified=true with no evidenceRefs` }];
  }
  return semantic.evidenceRefs.map((ref) => {
    if (!SHA256_HEX_RE.test(ref.sha256)) {
      // No empty digest, no `runtime-hashed` exemption: an unpinned
      // reference behind verified=true is a hard failure.
      return {
        evidenceId: ref.evidenceId,
        ok: false,
        reason: `evidence ${ref.evidenceId} of ${fieldName} is not pinned (sha256=${JSON.stringify(ref.sha256)})`,
      };
    }
    const abs = resolvePath(ref.path);
    const hash = readHash(abs);
    if (hash === null) return { evidenceId: ref.evidenceId, ok: false, reason: `missing artifact ${ref.path}` };
    if (hash !== ref.sha256) {
      return { evidenceId: ref.evidenceId, ok: false, reason: `hash drift recorded=${ref.sha256} actual=${hash}` };
    }
    return { evidenceId: ref.evidenceId, ok: true, reason: '' };
  });
}

export const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

/**
 * Resolve every DERIVED reference to a concrete digest and return a registry
 * in which NO evidenceRef is unpinned. Throws if a derived ref has no binding
 * or a bound ref's digest is not a valid sha256.
 */
export function resolveRegistry(bindings: Record<string, string>): Record<string, FieldSemantic> {
  const out: Record<string, FieldSemantic> = {};
  for (const [name, f] of Object.entries(FIELD_SEMANTICS)) {
    out[name] = {
      ...f,
      evidenceRefs: f.evidenceRefs.map((ref) => {
        if (ref.sha256 !== DERIVED) return ref;
        const bound = bindings[ref.path];
        if (!bound || !SHA256_HEX_RE.test(bound)) {
          throw new Error(`evidence ${ref.evidenceId} of ${name} is DERIVED but no valid binding was supplied for ${ref.path}`);
        }
        return { ...ref, sha256: bound };
      }),
    };
  }
  return out;
}

/**
 * Hash the COMPLETE semantic content of a registry.
 *
 * Everything that can change what a field MEANS is included: business
 * meaning, provider column, storage and canonical units, transform and its
 * version, availability rule, missing policy, usable flags, the unverified
 * reason, and every evidence reference's id / kind / path / digest /
 * locator / support text. Only the bundle hash is included as an opaque
 * value. Any semantic byte change MUST move this hash.
 */
export function semanticContentHash(registry: Record<string, FieldSemantic>): string {
  const h = createHash('sha256');
  for (const name of Object.keys(registry).sort()) {
    const f = registry[name]!;
    const refs = [...f.evidenceRefs]
      .map((r) => [r.evidenceId, r.kind, r.path, r.sha256, r.locator, r.supports].join('\u0001'))
      .sort();
    h.update(
      [
        'field', name,
        'providerColumn', f.providerColumn,
        'businessMeaning', f.businessMeaning,
        'providerStorageUnit', f.providerStorageUnit,
        'canonicalUnit', f.canonicalUnit,
        'transform', `${f.transformId}@${f.transformVersion}`,
        'availableAtRule', f.availableAtRule,
        'missingPolicy', f.missingPolicy,
        'verified', String(f.verified),
        'evidenceGrade', f.evidenceGrade,
        'evidenceBundleHash', f.evidenceBundleHash ?? '',
        'usableForStrategyFilter', String(f.usableForStrategyFilter),
        'usableForCoverageNumerator', String(f.usableForCoverageNumerator),
        'unverifiedReason', f.unverifiedReason ?? '',
        'evidenceExample', f.evidenceExample ? canonicalJson(f.evidenceExample) : '',
      ].join('\u0001'),
    );
    h.update('\n');
    for (const r of refs) { h.update('\u0002'); h.update(r); h.update('\n'); }
  }
  return h.digest('hex');
}

/** Deterministic canonical JSON: object keys sorted recursively. */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`non-finite number: ${value}`);
    return JSON.stringify(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  throw new Error(`unsupported type: ${typeof value}`);
}

export function isFactUsableForCoverage(fieldName: string, valueText: string | null): boolean {
  if (valueText === null || valueText === '') return false;
  const s = fieldSemantic(fieldName);
  if (s === null) return false;
  return s.verified && s.canonicalUnit !== 'unknown' && s.usableForCoverageNumerator;
}

/**
 * Load the registry FROM a run-owned semantic lock.
 *
 * G1-R4-03: normalization, PIT and coverage must not read a mutable global
 * module-level registry. They read the lock the run actually froze, whose
 * every evidence reference is pinned to a concrete digest.
 */
export function loadSemanticLock(lockPath: string): {
  registry: Record<string, FieldSemantic>;
  semanticContentHash: string;
  runId: string;
  rawEvidenceManifestHash: string;
  crosscheckSha256: string;
} {
  const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as {
    runId: string; overall: string; semanticContentHash: string; registry: Record<string, FieldSemantic>;
    dag: { layer1RawEvidenceManifest: { contentHash: string }; layer2RunOwnedCrossCheck: { sha256: string } };
    failures: string[];
  };
  if (lock.overall !== 'pass' || lock.failures.length > 0) {
    throw new SemanticLockError(`semantic lock ${lockPath} is not usable: overall=${lock.overall} failures=${lock.failures.length}`);
  }
  const recomputed = semanticContentHash(lock.registry);
  if (recomputed !== lock.semanticContentHash) {
    throw new SemanticLockError(`semantic lock ${lockPath} does not match its own content hash`);
  }
  for (const [name, f] of Object.entries(lock.registry)) {
    for (const ref of f.evidenceRefs) {
      if (!SHA256_HEX_RE.test(ref.sha256)) {
        throw new SemanticLockError(`semantic lock ${lockPath}: ${name}/${ref.evidenceId} is unpinned`);
      }
    }
  }
  return {
    registry: lock.registry,
    semanticContentHash: lock.semanticContentHash,
    runId: lock.runId,
    rawEvidenceManifestHash: lock.dag.layer1RawEvidenceManifest.contentHash,
    crosscheckSha256: lock.dag.layer2RunOwnedCrossCheck.sha256,
  };
}

export class SemanticLockError extends Error {
  constructor(message: string) { super(message); this.name = 'SemanticLockError'; }
}

export const GATE1_CORE_PIT_FIELDS: readonly string[] = ['roeAvg', 'npMargin', 'netProfit', 'epsTTM'];

/** Stable hash over the registry's SEMANTIC content (no paths that vary). */
/** Backwards-compatible alias; now the FULL semantic content hash. */
export function registryContentHash(registry?: Record<string, FieldSemantic>): string {
  return semanticContentHash(registry ?? FIELD_SEMANTICS as unknown as Record<string, FieldSemantic>);
}

export interface FieldSemanticsSnapshot {
  registryVersion: string;
  contentHash: string;
  providerEvidenceBundleHash: string;
  fields: Readonly<Record<string, FieldSemantic>>;
  verifiedFields: string[];
  unverifiedFields: string[];
  gate1CoreFields: readonly string[];
  gate1CoreUsableFields: string[];
}

export function fieldSemanticsSnapshot(): FieldSemanticsSnapshot {
  const entries: Array<[string, FieldSemantic]> = Object.entries(FIELD_SEMANTICS);
  return {
    registryVersion: FIELD_SEMANTICS_REGISTRY_VERSION,
    contentHash: registryContentHash(),
    providerEvidenceBundleHash: PROVIDER_EVIDENCE_BUNDLE_HASH,
    fields: FIELD_SEMANTICS,
    verifiedFields: entries.filter(([, s]) => s.verified).map(([k]) => k),
    unverifiedFields: entries.filter(([, s]) => !s.verified).map(([k]) => k),
    gate1CoreFields: GATE1_CORE_PIT_FIELDS,
    gate1CoreUsableFields: GATE1_CORE_PIT_FIELDS.filter((f) => isFactUsableForCoverage(f, 'x')),
  };
}
