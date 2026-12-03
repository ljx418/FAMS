/**
 * ELG-BTUX-E0 — the accepted input identities and the closed byte allowlist.
 *
 * E0 may READ the accepted ARC-1 artifacts and the target handoff documents. It may not
 * mutate them, and it may not borrow the identity of another program.
 *
 * Every identity below is a PINNED digest of an ACCEPTED file. The verifier RE-COMPUTES each
 * of them from the bytes on disk: a self-reported digest is never accepted.
 *
 * The excluded dividend-low-vol program is refused by PATH and by PROGRAM MARKER. The
 * digest-level protection is provided by the CLOSED ACCEPTED-BYTE ALLOWLIST below: a byte
 * that does not come from the accepted set cannot enter a manifest, whatever it is called.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { fileDigest, sortedDigest } from './canonical.js';

/** The repository root of the FAMS workspace. */
export const ELG_REPO_ROOT = resolve(import.meta.dirname, '../../../../..');

/** The accepted ARC-1 aligned package. */
export const ARC1_ROOT = '.equity-agent-staging/research-orchestrator-2026-10-14/codex-stage-arc-1-final-aligned';

/** The accepted ARC-1 identities, pinned by digest. */
export const ACCEPTED_ARC1_INPUTS = Object.freeze({
  'arc1/result.json': {
    path: `${ARC1_ROOT}/result.json`,
    sha256: '91080d6d57dc7c061ba3aa95d39595a0f2ec0cb7c315508720f36226a6ad2c69',
  },
  'arc1/REPLAY_LOCK.json': {
    path: `${ARC1_ROOT}/REPLAY_LOCK.json`,
    sha256: '8e2f99920dc809131d7aa0b5277d7f6070431bbd1ab2bf8310f923ff4f18ed49',
  },
  'arc1/FINAL_RESEARCH_REPORT.md': {
    path: `${ARC1_ROOT}/FINAL_RESEARCH_REPORT.md`,
    sha256: 'fc21c9f8c4ca9af32bc56dd9293cfaf3b2deb347147ff983ba68a78bac3aabc3',
  },
  'arc1/EXECUTION_POLICY_LOCK.json': {
    path: `${ARC1_ROOT}/EXECUTION_POLICY_LOCK.json`,
    sha256: '420cc580a04ef1cc30934c9aa7618c4d889c26a0147e026d3626448b718f9be5',
  },
  'arc1/RESEARCH_SPEC_LOCK.json': {
    path: `${ARC1_ROOT}/RESEARCH_SPEC_LOCK.json`,
    sha256: '693d92a9ccdf6acae226fa12d53fa0dfb2b925f01d6c7c314f8543b902cfe3ff',
  },
  'arc1/SOURCE_LOCK.json': {
    path: `${ARC1_ROOT}/SOURCE_LOCK.json`,
    sha256: 'cee38aa63299308834b5f271a403d15267d3be328df5f6a3ee87801f3846dce5',
  },
  'arc1/UPSTREAM_PRICE_INPUT.json': {
    path: `${ARC1_ROOT}/UPSTREAM_PRICE_INPUT.json`,
    sha256: '34378acb266eede8dc3d37f4f5949268dfe4f9a6087b85c97e2b3e4d9bc6a432',
  },
  'arc1/universe-lock-groups.json': {
    path: `${ARC1_ROOT}/universe-lock-groups.json`,
    sha256: '8b3e9793f2f5f89bb450214ab8e3b1b5ae0cd94aa628afce133d694f90fceeb7',
  },
});

/** The target-only handoff documents. They are requirements, never facts or results. */
export const ELG_HANDOFF_INPUTS = Object.freeze({
  'handoff/migration': {
    path: 'docs/agent-handoff/EQUITY_LEADER_GRID_BACKTEST_AND_FAMS_UX_MIGRATION_2026-11-01.md',
    sha256: 'd10485f33f95c087586e52b5fc147f34b04878f44d6e648107243a4518732e75',
  },
  'handoff/agent-tasks': {
    path: 'docs/agent-handoff/05-agent-tasks.md',
    sha256: 'b8a9b8ad4e15f962d8657ca575aa83f425a9d50ef9e10e16da8ba73bc7c846a0',
  },
  'handoff/data-contract': {
    path: 'docs/agent-handoff/08-data-contract.md',
    sha256: 'd5f1f4f5020a16f3c5689f65b1064304de917e324ecb8ab35582b5f1c6dbd6af',
  },
});

/** The E0 audit documents. */
export const ELG_E0_AUDIT_INPUTS = Object.freeze({
  'audit/reality-inventory': {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/00_REALITY_INVENTORY.md',
    sha256: 'bec6cd86d1155617b61725f8c0ac020c3a9cc12ec15d03c90abc5f5609b76373',
  },
  'audit/frozen-contract': {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/01_FROZEN_CAMPAIGN_CONTRACT.md',
    sha256: 'bc5e651ecca64f3b12c38f8374bafac37dacba2677db6cc0a43d91bbd75f3e82',
  },
  'audit/dormant-prompt': {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/02_ELG_E0_CLAUDECODE_PROMPT.md',
    sha256: '5183f02447bde160c53e31dad3d43c611ebf0fc01d552492aafec7316b19a7d9',
  },
  'audit/authorization-receipt': {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/03_ELG_E0_C0_AUTHORIZATION_RECEIPT.md',
    sha256: '377bd1edad3e896e595c82cfa00befeba916e4f950804eb34724e40f02948fdd',
  },
});

/**
 * The accepted ARC-1 package files that carry the BYTE-LEVEL identity of the evidence
 * dataset and of the acquisition evidence.
 *
 * `SHA256SUMS` is an independent accepted identity source for the whole dataset tree: every
 * one of the 208 dataset files appears in it, so the dataset is bound twice and not once.
 */
export const ACCEPTED_ARC1_BYTE_SOURCES = Object.freeze({
  'arc1/SHA256SUMS': {
    path: `${ARC1_ROOT}/SHA256SUMS`,
    sha256: '48b7a8210a30da539accc83c1665dcb4bb669b83479b0f4d2d8093fd6ad26e9d',
  },
  'arc1/data/evidence-dataset-manifest.json': {
    path: `${ARC1_ROOT}/data/evidence-dataset-manifest.json`,
    sha256: '477d9923f769459f5ecc5f68cc7731311504484ae444fa6ce74b9ce8689a6e89',
  },
  'arc1/evidence/acquisition-ledger.jsonl': {
    path: `${ARC1_ROOT}/evidence/acquisition-ledger.jsonl`,
    sha256: 'da074a3c12248f6b887e78fff0fbca33706e346825dcbc56bf2d712ace39d84a',
  },
});

/** Every accepted input of this Stage, in one map. */
export const ELG_E0_ACCEPTED_INPUTS: Readonly<Record<string, { path: string; sha256: string }>> = Object.freeze({
  ...ACCEPTED_ARC1_INPUTS,
  ...ELG_HANDOFF_INPUTS,
  ...ELG_E0_AUDIT_INPUTS,
  ...ACCEPTED_ARC1_BYTE_SOURCES,
});

/**
 * The EXCLUDED sources.
 *
 * The dividend-low-vol program is a different program with different parameters, a different
 * universe and different accepted bytes. Its data, its benchmark, its parameters and its
 * results are NOT inputs of this Stage.
 */
export const ELG_E0_EXCLUDED_SOURCE_PREFIXES = Object.freeze([
  'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3',
  'backend/data/research/dividend-low-vol-stock-v3',
  'backend/src/research/dividend-low-vol-stock-v3',
  'backend/data/gpt-audit/dividend-low-vol-stock-v3',
]);

/** The DLV3 program identity, refused as an input. */
export const ELG_E0_DLV3_PROGRAM_MARKERS = Object.freeze([
  'dividend-low-vol',
  'dividend_low_vol',
  'dlv3',
  'u2-long25',
  'tail-risk',
]);

/** The refusal of an input drift. */
export class ElgE0InputDrift extends Error {
  constructor(readonly code: string, message: string, readonly detail: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'ElgE0InputDrift';
  }
}

/**
 * RE-COMPUTE every accepted identity from the bytes on disk.
 *
 * A mismatch is an input drift and stops the Stage: the denominators may never be built on
 * a moved artifact.
 */
export function verifyAcceptedInputs(options: { repoRoot?: string } = {}): {
  inputs: Array<{ key: string; path: string; expectedSha256: string; observedSha256: string; ok: boolean }>;
  ok: boolean;
} {
  const repoRoot = options.repoRoot ?? ELG_REPO_ROOT;
  const inputs: Array<{ key: string; path: string; expectedSha256: string; observedSha256: string; ok: boolean }> = [];
  for (const [key, entry] of Object.entries(ELG_E0_ACCEPTED_INPUTS)) {
    const absolute = resolve(repoRoot, entry.path);
    let observed = 'MISSING';
    try {
      observed = fileDigest(absolute);
    } catch {
      observed = 'MISSING';
    }
    inputs.push({ key, path: entry.path, expectedSha256: entry.sha256, observedSha256: observed, ok: observed === entry.sha256 });
  }
  return { inputs, ok: inputs.every((entry) => entry.ok) };
}

/**
 * Is this path an EXCLUDED source?
 *
 * The refusal is PATH-based and MARKER-based. It is deliberately NOT digest-based: a
 * renamed foreign byte carries no marker in its path. The digest-level refusal is the closed
 * accepted-byte allowlist (`buildAcceptedByteAllowlist` / `findForeignDigests`), which
 * rejects every byte that is not an accepted byte, whatever it is called.
 */
export function isExcludedSource(path: string): { excluded: boolean; reason: string | null } {
  const normalized = path.replace(/\\/gu, '/');
  for (const prefix of ELG_E0_EXCLUDED_SOURCE_PREFIXES) {
    if (normalized.includes(prefix)) {
      return { excluded: true, reason: `the path belongs to the excluded dividend-low-vol program: ${prefix}` };
    }
  }
  const lower = normalized.toLowerCase();
  for (const marker of ELG_E0_DLV3_PROGRAM_MARKERS) {
    if (lower.includes(marker)) {
      return { excluded: true, reason: `the path names the excluded dividend-low-vol program: ${marker}` };
    }
  }
  return { excluded: false, reason: null };
}

/** One accepted byte: a file digest, a declared identity or a derived identity. */
export interface ElgAcceptedByte {
  readonly kind: 'file' | 'declared' | 'derived';
  readonly path: string;
  readonly sha256: string;
}

/** The closed allowlist of bytes that may enter an E0 manifest. */
export interface ElgAcceptedByteAllowlist {
  readonly bytes: readonly ElgAcceptedByte[];
  readonly digests: ReadonlySet<string>;
  readonly digestSetSha256: string;
  readonly fileCount: number;
  readonly declaredCount: number;
}

/** Build the closed allowlist from the accepted file digests and the declared identities. */
export function buildAcceptedByteAllowlist(input: {
  readonly files: readonly { path: string; sha256: string }[];
  readonly declared: readonly { path: string; sha256: string }[];
}): ElgAcceptedByteAllowlist {
  const files = input.files
    .map((entry) => ({ kind: 'file' as const, path: entry.path, sha256: entry.sha256 }))
    .sort((left, right) => left.path.localeCompare(right.path));
  const declared = input.declared
    .map((entry) => ({ kind: 'declared' as const, path: entry.path, sha256: entry.sha256 }))
    .sort((left, right) => left.path.localeCompare(right.path));
  const bytes = [...files, ...declared];
  return {
    bytes,
    digests: new Set(bytes.map((entry) => entry.sha256)),
    digestSetSha256: sortedDigest(bytes.map((entry) => entry.sha256)),
    fileCount: files.length,
    declaredCount: declared.length,
  };
}

/** A 64-hex digest found in a value that is not an accepted byte. */
export interface ElgForeignDigest {
  readonly path: string;
  readonly digest: string;
}

/** Collect every string of a value with its path. */
function collectStrings(value: unknown, path = '$', out: Array<{ path: string; value: string }> = []): Array<{ path: string; value: string }> {
  if (typeof value === 'string') {
    out.push({ path, value });
    return out;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectStrings(item, `${path}[${index}]`, out));
    return out;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      collectStrings(child, `${path}.${key}`, out);
    }
  }
  return out;
}

/**
 * Find every digest in a value that is NOT an accepted byte.
 *
 * This is the mechanical proof that no foreign byte can enter a manifest: a renamed foreign
 * artifact keeps its own digest, and that digest is not in the closed allowlist.
 */
export function findForeignDigests(
  value: unknown,
  allowlist: ElgAcceptedByteAllowlist,
  extraAllowed: readonly string[] = [],
): ElgForeignDigest[] {
  const allowed = new Set([...allowlist.digests, ...extraAllowed]);
  return collectStrings(value)
    .filter((entry) => /^[0-9a-f]{64}$/.test(entry.value))
    .filter((entry) => !allowed.has(entry.value))
    .map((entry) => ({ path: entry.path, digest: entry.value }));
}

/** Read and parse an accepted JSON artifact. */
export function readAcceptedJson<T>(relativePath: string, options: { repoRoot?: string } = {}): T {
  const repoRoot = options.repoRoot ?? ELG_REPO_ROOT;
  const absolute = resolve(repoRoot, relativePath);
  const excluded = isExcludedSource(relativePath);
  if (excluded.excluded) {
    throw new ElgE0InputDrift('ELG_E0_EXCLUDED_SOURCE', `the source ${relativePath} is excluded: ${excluded.reason ?? ''}`, { path: relativePath });
  }
  return JSON.parse(readFileSync(absolute, 'utf8')) as T;
}
