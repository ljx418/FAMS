/**
 * Fixed display-input allowlist for the G1 read-only research workspace.
 *
 * The contract (fams.g1.readonly-workspace.v1.1, section 1) fixes the admitted display
 * inputs by relative path, byte length and sha256. This module embeds that allowlist so the
 * workspace enforces integrity even when the audit manifest file is not mounted, and it can
 * additionally cross-check the embedded rows against the on-disk
 * `docs/audits/platform-productization-2026-11-23-g1/G1_INPUT_MANIFEST.json` when present.
 *
 * Nothing here reads a protected value: every row is scope `read_sealed_history_or_report_only`.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type ResearchHistoryInputRow = {
  /** File name inside the admitted input root. Never a path fragment. */
  name: string;
  /** Path relative to the repository root, exactly as recorded in the accepted manifest. */
  relativePath: string;
  bytes: number;
  sha256: string;
  scope: 'read_sealed_history_or_report_only';
  /** Original accepted artifact this display copy was taken from. */
  originalPath: string;
};

export const RESEARCH_HISTORY_INPUT_ROOT_RELATIVE = 'docs/g1-input';

export const RESEARCH_HISTORY_INPUT_MANIFEST_RELATIVE =
  'docs/audits/platform-productization-2026-11-23-g1/G1_INPUT_MANIFEST.json';

/**
 * The admitted display inputs. Byte counts and digests are the accepted manifest values and
 * are verified against the file on disk before any byte is served.
 */
export const RESEARCH_HISTORY_INPUT_ALLOWLIST: readonly ResearchHistoryInputRow[] = Object.freeze([
  {
    name: 'pp-history.json',
    relativePath: 'docs/g1-input/pp-history.json',
    bytes: 976641,
    sha256: '73a2b6327a274683b76e925ed9438a9d39cbe87eba6d9c444b0091204add5a23',
    scope: 'read_sealed_history_or_report_only',
    originalPath: 'docs/audits/platform-productization-2026-11-21/pp-classic-history-evidence/pp-read.json',
  },
  {
    name: 'etf-history.json',
    relativePath: 'docs/g1-input/etf-history.json',
    bytes: 124859,
    sha256: 'ebfa450a64adc0e0ef8d8b753b87c334d77f95afea9fa0c2742cf1dd27079979',
    scope: 'read_sealed_history_or_report_only',
    originalPath: 'docs/audits/platform-productization-2026-11-21/etf-real-history-evidence/legacy-etf-read.json',
  },
  {
    name: 'qqq-rb-report.md',
    relativePath: 'docs/g1-input/qqq-rb-report.md',
    bytes: 31624,
    sha256: '751ea9acc8cb0e534b148193053279d3dbd66902556df2523b749971c7cd0f74',
    scope: 'read_sealed_history_or_report_only',
    originalPath: 'docs/audits/qqq-research/790_RB_TOTAL_RESEARCH_REPORT.md',
  },
  {
    name: 'qqq-rb-acceptance.json',
    relativePath: 'docs/g1-input/qqq-rb-acceptance.json',
    bytes: 2936,
    sha256: 'b55c393d91739bc9dc175f85aad6d7ddd3975e2d1818b02e5a08205c182df549',
    scope: 'read_sealed_history_or_report_only',
    originalPath: 'docs/audits/qqq-research/796_RB_GATE_B_USER_ACCEPTANCE.json',
  },
  {
    name: 'qqq-rb-review.html',
    relativePath: 'docs/g1-input/qqq-rb-review.html',
    bytes: 9378506,
    sha256: '5f439f2aec08330f788ba31960694a4c43e346dd283ac770566d4e228623016d',
    scope: 'read_sealed_history_or_report_only',
    originalPath: 'docs/audits/qqq-research/794_RB_REVIEW_ALL_IN_ONE.html',
  },
  {
    name: 'pp-acceptance.md',
    relativePath: 'docs/g1-input/pp-acceptance.md',
    bytes: 1889,
    sha256: '2a4af61453b0decc903285a9ca9d3ad5ba7fa6921cb86395d0002f273ed62691',
    scope: 'read_sealed_history_or_report_only',
    originalPath: 'docs/audits/platform-productization-2026-11-21/PP_HUMAN_ACCEPTANCE_RECEIPT.md',
  },
  {
    name: 'etf-acceptance.md',
    relativePath: 'docs/g1-input/etf-acceptance.md',
    bytes: 1913,
    sha256: '50c58c10758999f615e69da7272fab9e1c619776468b52b2201efd66238cf645',
    scope: 'read_sealed_history_or_report_only',
    originalPath: 'docs/audits/platform-productization-2026-11-21/ETF_HUMAN_ACCEPTANCE_AND_ROUTE_A.md',
  },
  {
    name: 'dividend-handoff.md',
    relativePath: 'docs/g1-input/dividend-handoff.md',
    bytes: 11795,
    sha256: '7e7d1596cd03a11402b77b48a641dd654130a123946a07ef133f2598e4521580',
    scope: 'read_sealed_history_or_report_only',
    originalPath: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/242_C1T_FAMS_READONLY_HISTORY_ADAPTATION_HANDOFF.md',
  },
  {
    name: 'dividend-handoff-manifest.json',
    relativePath: 'docs/g1-input/dividend-handoff-manifest.json',
    bytes: 2308,
    sha256: '5d37d5eb8b5e5bc1692478464d11e7d7aff40259a9c9fddd9bcb6bafa886ddc4',
    scope: 'read_sealed_history_or_report_only',
    originalPath: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/243_C1T_FAMS_HISTORY_HANDOFF_MANIFEST.json',
  },
  {
    name: 'leader-admission.md',
    relativePath: 'docs/g1-input/leader-admission.md',
    bytes: 4164,
    sha256: '40c1ec7d50466cdb0ba96517ce709f9ae5a8f2ffc80a0df823f7bd762f3a74bf',
    scope: 'read_sealed_history_or_report_only',
    originalPath: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1458_ROUTE_A_ADMISSION_DECISION.md',
  },
]);

/** Hard ceiling for a single admitted input; the largest admitted file is ~9.4 MB. */
export const RESEARCH_HISTORY_MAX_INPUT_BYTES = 16 * 1024 * 1024;

export type ResearchHistoryInputManifestCrossCheck = {
  status: 'matched' | 'mismatch' | 'unavailable';
  note: string;
  manifestPath: string;
};

/**
 * Digest of the admitted display inputs a response depends on.
 *
 * The digest is derived from the fixed allowlist (name, byte length and sha256), so it is a
 * stable identity of the admitted dependency set and is part of every cache key. A cached
 * payload can therefore never be served for a different dependency set or a different
 * projection version.
 */
export function admittedDependencyDigest(names: readonly string[]): string {
  const lines = [...names].sort().map((name) => {
    const row = RESEARCH_HISTORY_INPUT_ALLOWLIST.find((item) => item.name === name);
    if (!row) throw new Error(`admitted input ${name} is not part of the fixed allowlist`);
    return `${row.name}:${row.bytes}:${row.sha256}`;
  });
  return createHash('sha256').update(`${lines.join('\n')}\n`, 'utf8').digest('hex');
}

/**
 * Walks up from a starting directory until it finds the admitted input root.
 * The workspace is mounted at different prefixes (`/repo`, the Orca worktree, ...), so the
 * root is discovered from the module location instead of hard-coding one absolute path.
 */
export function resolveRepositoryRoot(startDirectory: string): string | null {
  let current = path.resolve(startDirectory);
  for (let depth = 0; depth < 12; depth += 1) {
    if (fs.existsSync(path.join(current, RESEARCH_HISTORY_INPUT_ROOT_RELATIVE))) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

function readManifestRows(manifestPath: string): {
  rows: { name: string; relativePath: string; bytes: number; sha256: string }[];
  error: string | null;
} {
  try {
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      inputRows?: { name?: unknown; path?: unknown; sha256?: unknown; bytes?: unknown }[];
    };
    if (!Array.isArray(parsed.inputRows)) return { rows: [], error: 'inputRows is not an array' };
    const rows: { name: string; relativePath: string; bytes: number; sha256: string }[] = [];
    for (const row of parsed.inputRows) {
      if (typeof row?.name !== 'string' || typeof row?.path !== 'string'
        || typeof row?.sha256 !== 'string' || typeof row?.bytes !== 'number') {
        return { rows: [], error: 'malformed inputRows entry' };
      }
      rows.push({ name: row.name, relativePath: row.path, bytes: row.bytes, sha256: row.sha256 });
    }
    return { rows, error: null };
  } catch (error) {
    return { rows: [], error: (error as Error).message };
  }
}

/**
 * Compares the embedded allowlist with the on-disk accepted manifest.
 * `unavailable` is recorded (not silently ignored) when the manifest file is not mounted.
 */
export function crossCheckInputManifest(repositoryRoot: string): ResearchHistoryInputManifestCrossCheck {
  const manifestPath = path.join(repositoryRoot, RESEARCH_HISTORY_INPUT_MANIFEST_RELATIVE);
  if (!fs.existsSync(manifestPath)) {
    return {
      status: 'unavailable',
      note: 'accepted input manifest file is not mounted; the embedded fixed allowlist still enforces byte length and sha256 for every admitted file',
      manifestPath: RESEARCH_HISTORY_INPUT_MANIFEST_RELATIVE,
    };
  }
  const { rows, error } = readManifestRows(manifestPath);
  if (error) {
    return { status: 'mismatch', note: `accepted input manifest could not be parsed: ${error}`, manifestPath: RESEARCH_HISTORY_INPUT_MANIFEST_RELATIVE };
  }
  if (rows.length !== RESEARCH_HISTORY_INPUT_ALLOWLIST.length) {
    return {
      status: 'mismatch',
      note: `accepted input manifest lists ${rows.length} rows, the embedded fixed allowlist has ${RESEARCH_HISTORY_INPUT_ALLOWLIST.length}`,
      manifestPath: RESEARCH_HISTORY_INPUT_MANIFEST_RELATIVE,
    };
  }
  for (const row of rows) {
    const embedded = RESEARCH_HISTORY_INPUT_ALLOWLIST.find((item) => item.name === row.name);
    if (!embedded) {
      return { status: 'mismatch', note: `accepted input manifest lists unknown input ${row.name}`, manifestPath: RESEARCH_HISTORY_INPUT_MANIFEST_RELATIVE };
    }
    if (embedded.relativePath !== row.relativePath || embedded.bytes !== row.bytes || embedded.sha256 !== row.sha256) {
      return { status: 'mismatch', note: `accepted input manifest identity differs for ${row.name}`, manifestPath: RESEARCH_HISTORY_INPUT_MANIFEST_RELATIVE };
    }
  }
  return { status: 'matched', note: 'embedded fixed allowlist matches the accepted input manifest', manifestPath: RESEARCH_HISTORY_INPUT_MANIFEST_RELATIVE };
}
