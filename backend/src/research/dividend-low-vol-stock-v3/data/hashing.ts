/**
 * G1-R06 / R2-08 — recomputable hash lineage.
 *
 * Every identity hash is derived from the bytes actually present on disk
 * for a run, never from a summary value that a previous step stored.
 *
 *   codeHash               -> the exact source/schema/migration/protocol
 *                             files this candidate executed
 *   sourceManifestHash     -> the acquired raw payloads, their metadata and
 *                             the expected-partition list
 *   normalizedManifestHash -> the run-owned normalized facts + their manifest
 *   datasetHash            -> the normalized facts themselves
 *
 * F11 in the second-round falsification suite mutates a real raw byte
 * and asserts that sourceManifestHash and datasetHash both move.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import {
  BACKEND_ROOT,
  CORPUS_DOMAINS,
  DEFAULT_SNAPSHOT_ROOT,
  REPO_ROOT,
  canonical,
  loadFacts,
  loadRunCorpus,
  partitionKey,
  runFactsRoot,
  sha256File,
  sha256Of,
  type Corpus,
  type CorpusDomain,
  type LoadedPartition,
} from './run-corpus.js';

const UNIT = '';

export interface HashedFile {
  /**
   * STABLE label used as hash input. Location independent: identical bytes
   * in a different directory produce the same label, so the hash reflects
   * the evidence rather than where the tree happens to sit.
   */
  path: string;
  /**
   * Repo-relative path, when the file lives inside the repo. Emitted in
   * SOURCES_SHA256SUMS so `sha256sum -c` can resolve it from the repo root.
   * Null for a tree outside the repo (a temp copy).
   */
  repoPath: string | null;
  sha256: string;
  sizeBytes: number;
}

/**
 * G1-R2-05: the COMPLETE transitive code surface this candidate
 * executes. It includes every module that produces, verifies, covers,
 * hashes and freezes the run, plus the frozen protocol, the Prisma
 * schema, the manual migration and the package manifest.
 */
/**
 * Runtime dependencies that static `import` analysis CANNOT discover:
 * Python probes invoked as subprocesses, configuration files, the Prisma
 * schema/migration, and the semantic-evidence tree that the candidate's
 * claims rest on. Every entry carries a REASON, and
 * `dlv3-data-4-entrypoint-audit.ts` fails if an official entrypoint can
 * reach something neither the static closure nor this list covers.
 */
export const RUNTIME_DEPENDENCIES: ReadonlyArray<{ path: string; reason: string }> = [
  { path: 'backend/prisma/schema.prisma', reason: 'schema the PIT migration is validated against' },
  { path: 'backend/prisma/manual-migrations/20261015_dividend_low_vol_stock_v3_pit.sql', reason: 'the PIT migration SQL executed by dlv3-data-101' },
  { path: 'backend/package.json', reason: 'declares the official entrypoints whose closure defines the rest of the surface' },
  { path: 'backend/tsconfig.dlv3-scripts.json', reason: 'defines which entrypoint-reachable scripts are typechecked' },
  { path: 'backend/scripts/research/dividend-low-vol-stock-v3/probe_membership.py', reason: 'subprocess: historical CSI300 membership capture (DLV3-101)' },
  { path: 'backend/scripts/research/dividend-low-vol-stock-v3/probe_prices.py', reason: 'subprocess: price/trade-state capture (DLV3-103/104)' },
  { path: 'backend/scripts/research/dividend-low-vol-stock-v3/probe_fundamentals.py', reason: 'subprocess: fundamentals capture (DLV3-102)' },
  { path: 'backend/scripts/research/dividend-low-vol-stock-v3/probe_primary_filings.py', reason: 'subprocess: primary-filing acquisition and parsing that backs roeAvg/npMargin' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v1.json', reason: 'the frozen protocol artifact hashed by the protocol verifier' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v2.formulas.json', reason: 'the immutable formula addendum composed into protocol v2' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v2.bundle.json', reason: 'the immutable protocol v2 composition bundle' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v3.identity-amendment.json', reason: 'the authority-backed B1 benchmark identity correction' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v3.bundle.json', reason: 'the protocol v3 identity composition bundle' },
];

/**
 * The COMPLETE transitive code surface, DERIVED at call time from the
 * official npm entrypoints rather than hand-maintained.
 *
 * G1-R4-02: the previous hand-maintained list omitted 14 official entry
 * targets — every DLV3-DATA-4 script, the active DLV3-DATA-3 falsification,
 * the protocol/data-contract/membership verifiers and the primary filing
 * probe — while still listing the SUPERSEDED DLV3-DATA-2 falsification. A
 * hand-kept list is guaranteed to drift, so the list is computed.
 */
export function computeCodeSurface(): readonly string[] {
  const backendRoot = resolve(REPO_ROOT, 'backend');
  const pkg = JSON.parse(readFileSync(resolve(backendRoot, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  // Release builders and the publisher are part of the executed candidate
  // surface too. Omitting build:/publish: would seal the verifier while
  // leaving the code that creates and publishes the candidate unhashed.
  const aliasRe = /^(build|publish|test|run|verify):dividend-low-vol-stock-v3-/;
  const scriptRe = /scripts\/research\/dividend-low-vol-stock-v3\/[A-Za-z0-9._-]+\.(ts|py)/g;
  const importRe = /from\s+['"]([^'"]+)['"]/g;

  const seen = new Set<string>();
  const queue: string[] = [];
  for (const [alias, command] of Object.entries(pkg.scripts)) {
    if (!aliasRe.test(alias)) continue;
    for (const m of command.matchAll(scriptRe)) queue.push(m[0]);
  }
  // Python entrypoints have no import graph; add them whole.
  for (const p of RUNTIME_DEPENDENCIES) {
    if (p.path.endsWith('.py')) queue.push(p.path.replace(/^backend\//, ''));
  }

  while (queue.length > 0) {
    const rel = queue.pop()!;
    const repoRel = rel.startsWith('backend/') ? rel : `backend/${rel}`;
    if (seen.has(repoRel)) continue;
    seen.add(repoRel);
    const abs = resolve(REPO_ROOT, repoRel);
    if (!existsSync(abs) || !repoRel.endsWith('.ts')) continue;
    for (const m of readFileSync(abs, 'utf8').matchAll(importRe)) {
      const spec = m[1]!;
      if (!spec.startsWith('.')) continue;
      const target = resolve(dirname(abs), spec).replace(/\.js$/, '.ts');
      const rel2 = relative(REPO_ROOT, target);
      if (rel2.startsWith('backend/src/research/dividend-low-vol-stock-v3/') ||
          rel2.startsWith('backend/scripts/research/dividend-low-vol-stock-v3/')) {
        queue.push(rel2);
      }
    }
  }
  for (const p of RUNTIME_DEPENDENCIES) seen.add(p.path);
  return [...seen].sort();
}

export const CODE_SURFACE: readonly string[] = computeCodeSurface();

export function hashFileList(entries: ReadonlyArray<{ label: string; abs: string }>): {
  files: HashedFile[];
  hash: string;
  missing: string[];
} {
  const files: HashedFile[] = [];
  const missing: string[] = [];
  for (const { label, abs } of [...entries].sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0))) {
    if (!existsSync(abs)) {
      missing.push(label);
      continue;
    }
    files.push({
      path: label,
      repoPath: abs.startsWith(REPO_ROOT) ? relative(REPO_ROOT, abs).split(/[\\/]/).join('/') : null,
      sha256: sha256File(abs),
      sizeBytes: statSync(abs).size,
    });
  }
  const hash = createHash('sha256');
  for (const f of files) {
    hash.update(f.path);
    hash.update(UNIT);
    hash.update(f.sha256);
    hash.update('\n');
  }
  return { files, hash: hash.digest('hex'), missing };
}

export function computeCodeHash(): {
  codeHash: string;
  files: HashedFile[];
  missing: string[];
} {
  // CODE_SURFACE holds repo-relative paths, so the absolute path is
  // simply that path resolved against the repo root.
  const r = hashFileList(CODE_SURFACE.map((p) => ({ label: p, abs: resolve(REPO_ROOT, p) })));
  return { codeHash: r.hash, files: r.files, missing: r.missing };
}

export interface RawPartitionSpec {
  /**
   * STABLE identity of the payload, used as the label inside the hash.
   * Never an absolute path: a hash that folds in where the tree happens to
   * live changes when the same data is copied elsewhere, which would make
   * "identical evidence" hash differently. Always
   * `snapshots/<path relative to the snapshot root>`.
   */
  payloadPath: string;
  /** stable identity of the metadata file, or null when there is none */
  metadataPath: string | null;
  /** absolute path actually read from disk */
  payloadAbs: string;
  metadataAbs: string | null;
}

/**
 * Hash the acquired raw evidence for a run.
 *
 * `expectedPartitions` is the partition list the run EXPECTS to hold. A
 * partition that is expected but absent is recorded in `missing` and is
 * deliberately part of the hash input, so acquiring data later changes
 * sourceManifestHash even when every present file is unchanged.
 */
/** Stable, location-independent label for a file under a snapshot root. */
function labelOf(snapshotRoot: string, abs: string): string {
  return `snapshots/${relative(snapshotRoot, abs).split(/[\\/]/).join('/')}`;
}

export function computeSourceManifestHash(params: {
  expectedPartitions: RawPartitionSpec[];
}): {
  sourceManifestHash: string;
  files: HashedFile[];
  missing: string[];
} {
  const unique = new Map<string, RawPartitionSpec>();
  for (const p of params.expectedPartitions) unique.set(p.payloadPath, p);
  const entries: Array<{ label: string; abs: string }> = [];
  for (const p of unique.values()) {
    entries.push({ label: p.payloadPath, abs: p.payloadAbs });
    if (p.metadataPath && p.metadataAbs) entries.push({ label: p.metadataPath, abs: p.metadataAbs });
  }
  const r = hashFileList(entries);
  // G1-R2-05: an expected-but-absent partition is part of the source
  // identity. If a missing file appears, or an existing one vanishes,
  // the hash MUST move.
  const missingDigest = sha256Of([...r.missing].sort().join('\n'));
  const combined = sha256Of(`${r.hash}\nmissing:${missingDigest}`);
  return { sourceManifestHash: combined, files: r.files, missing: r.missing };
}

/**
 * Discover the raw payload partitions that exist under a snapshot root
 * for a set of symbols. This enumerates the ACQUIRED evidence only; the
 * expected list is supplied separately by the acquisition planner so a
 * missing partition cannot hide.
 */
export function discoverRawPartitions(params: {
  snapshotRoot: string;
  symbols: readonly string[];
  years: readonly string[];
  layouts: ReadonlyArray<{ domain: string; dir: string }>;
}): RawPartitionSpec[] {
  const out: RawPartitionSpec[] = [];
  for (const { domain, dir } of params.layouts) {
    for (const symbol of params.symbols) {
      for (const year of params.years) {
        const dirAbs = join(params.snapshotRoot, dir, symbol, year);
        const payloadAbs = join(dirAbs, 'payload.json');
        const metaAbs = join(dirAbs, 'metadata.json');
        out.push({
          payloadPath: labelOf(params.snapshotRoot, payloadAbs),
          metadataPath: existsSync(metaAbs) ? labelOf(params.snapshotRoot, metaAbs) : null,
          payloadAbs,
          metadataAbs: existsSync(metaAbs) ? metaAbs : null,
        });
        void domain;
      }
    }
  }
  return out;
}

export const RAW_LAYOUTS: ReadonlyArray<{ domain: string; dir: string }> = [
  { domain: 'prices_raw', dir: 'prices/cs300/baostock_query_history_k_data_plus_raw' },
  { domain: 'prices_qfq', dir: 'prices/cs300/baostock_query_history_k_data_plus_qfq' },
  { domain: 'fundamentals', dir: 'fundamentals/cs300/baostock_query_profit_data' },
  { domain: 'corporate_actions', dir: 'corporate_actions/cs300/baostock_query_dividend_data' },
];

/**
 * Hash the run-owned normalized facts. The input is the rows that were
 * actually loaded for the run, not a stored summary digest.
 */
export function computeNormalizedHashes(params: {
  corpus: Corpus;
  loaded: LoadedPartition[];
}): {
  normalizedManifestHash: string;
  datasetHash: string;
  domainHashes: Record<string, string>;
} {
  const mh = createHash('sha256');
  const domainHashes: Record<string, string> = {};
  const dh = createHash('sha256');
  for (const domain of CORPUS_DOMAINS) {
    const parts = params.loaded
      .filter((p) => p.domain === domain)
      .map((p) => `${p.key}${UNIT}${p.factsSha256}`)
      .sort();
    mh.update(domain);
    mh.update(UNIT);
    for (const line of parts) {
      mh.update(line);
      mh.update('\n');
    }
    const rowsHash = createHash('sha256');
    for (const p of params.loaded.filter((x) => x.domain === domain).sort((a, b) => (a.key < b.key ? -1 : 1))) {
      for (const fact of p.facts) {
        const line = factProjection(domain, fact);
        rowsHash.update(line);
        rowsHash.update('\n');
        dh.update(line);
        dh.update('\n');
      }
    }
    domainHashes[domain] = rowsHash.digest('hex');
  }
  return {
    normalizedManifestHash: mh.digest('hex'),
    datasetHash: dh.digest('hex'),
    domainHashes,
  };
}

/**
 * G1-R2-05: datasetHash is computed over the COMPLETE canonical row
 * bytes, not a field projection. Every normalized fact is serialized
 * with sorted keys, so any byte change in any economic or state field
 * necessarily moves the hash.
 */
function factProjection(domain: CorpusDomain, fact: Record<string, unknown>): string {
  void domain;
  return canonical(fact);
}

/** Convenience: hash the run's corpus end to end. */
export function hashRun(params: {
  normalizedRoot?: string;
  runId: string;
}): {
  corpus: Corpus;
  loaded: LoadedPartition[];
  normalizedManifestHash: string;
  datasetHash: string;
  domainHashes: Record<string, string>;
} {
  const corpus = loadRunCorpus({
    normalizedRoot: params.normalizedRoot,
    runId: params.runId,
    requireAllPartitions: true,
  });
  const loaded = loadFacts(corpus, { verifyHashes: true });
  const h = computeNormalizedHashes({ corpus, loaded });
  return { corpus, loaded, ...h };
}

export { sha256Of, sha256File, canonical, partitionKey, runFactsRoot, BACKEND_ROOT, REPO_ROOT, DEFAULT_SNAPSHOT_ROOT, readFileSync, readdirSync, statSync, existsSync };
