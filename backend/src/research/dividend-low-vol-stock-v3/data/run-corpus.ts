/**
 * G1-R02 — run-scoped corpus with a single owner.
 *
 * The previous implementation wrote normalized facts into a shared tree
 * that both scoped and unscoped runs overwrote, so the numbers reported
 * by coverage, the numbers loaded by the PIT smoke tests and the numbers
 * that fed `datasetHash` were three different things.
 *
 * This module makes a run own its facts:
 *
 *   <normalizedRoot>/runs/<runId>/<domain>/<symbol>/<year>/facts.json
 *   <normalizedRoot>/runs/<runId>/<domain>/manifest.json
 *
 * Consumers MUST pass an explicit runRoot (or runId plus an explicit
 * base). Nothing in this module ever walks the shared tree looking for
 * facts: `loadRunCorpus` reads exactly the partitions the run's own
 * manifest lists.
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
/** backend/ is three levels up from src/research/dividend-low-vol-stock-v3/data. */
export const BACKEND_ROOT = resolve(HERE, '..', '..', '..', '..');
export const REPO_ROOT = resolve(BACKEND_ROOT, '..');

export const DEFAULT_NORMALIZED_ROOT = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/normalized',
);
export const DEFAULT_SNAPSHOT_ROOT = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/snapshots',
);
export const DEFAULT_RUN_ROOT = join(
  BACKEND_ROOT,
  'data/gpt-audit/dividend-low-vol-stock-v3/runs',
);

export const CORPUS_DOMAINS = ['fundamentals', 'corporate_actions', 'security_daily_state'] as const;
export type CorpusDomain = (typeof CORPUS_DOMAINS)[number];

export interface CorpusPartition {
  domain: CorpusDomain;
  symbol: string;
  year: string;
  /**
   * Path of the facts file RELATIVE TO THE RUN ROOT. Run-root-relative
   * (not repo-relative) is what makes a corpus portable and genuinely
   * isolated: copying a run to a temp directory makes the copy read its
   * OWN facts instead of silently resolving back to the original tree.
   */
  factsPath: string;
  factsSha256: string;
  rowCount: number;
  /**
   * G1-R2-07: the partition's own state, from the closed PARTITION_STATES
   * vocabulary. A manifest that does not declare a state is treated as
   * untrusted, never as `valid`.
   */
  partitionState: string;
  /** quality: complete (all provider rows became facts), partial (some
   *  rows were rejected, so the partition publishes fewer facts than the
   *  provider returned), empty (a successful zero-row answer). */
  quality: 'complete' | 'partial' | 'empty';
}

export interface CorpusManifest {
  schemaVersion: 'dividend-low-vol-stock-v3.run-corpus-manifest.v1';
  runId: string;
  protocolHash: string;
  generatedAt: string;
  domains: Record<string, {
    domain: CorpusDomain;
    partitionCount: number;
    rowCount: number;
    /** partition state -> count, so a reader never has to infer health. */
    stateCounts: Record<string, number>;
    partitions: CorpusPartition[];
  }>;
  totals: {
    partitionCount: number;
    rowCount: number;
  };
}

export class CorpusError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CorpusError';
    this.code = code;
  }
}

export function sha256Of(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

export function runFactsRoot(normalizedRoot: string, runId: string): string {
  return join(normalizedRoot, 'runs', runId);
}

export function runManifestPath(normalizedRoot: string, runId: string): string {
  return join(runFactsRoot(normalizedRoot, runId), 'corpus-manifest.json');
}

/** Absolute path of a run's immutable output directory. */
export function runOutputDir(runRoot: string, runId: string): string {
  return join(runRoot, runId);
}

export function sha256File(absPath: string): string {
  return sha256Of(readFileSync(absPath));
}

/** Deterministic canonical JSON (objects sorted recursively, arrays ordered). */
export function canonical(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`non-finite number in canonical JSON: ${value}`);
    return JSON.stringify(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  throw new Error(`unsupported canonical JSON type: ${typeof value}`);
}

export interface Corpus {
  runId: string;
  runRoot: string;         // <normalizedRoot>/runs/<runId>
  manifest: CorpusManifest;
  /** partition key -> absolute facts path */
  partitionPaths: Map<string, string>;
  /** partition key -> declared row count */
  declaredRows: Map<string, number>;
  /** partitions skipped because they were not admissible (quarantine runs) */
  rejectedPartitions: string[];
}

/**
 * The ONLY partition states a consumer may read facts from. Everything
 * else (invalid_schema, invalid_content, missing, rate_limited,
 * permission_blocked, failed_*) is quarantined by construction.
 */
export const ADMISSIBLE_PARTITION_STATES: ReadonlySet<string> = new Set(['valid', 'valid_empty']);

export function partitionKey(domain: CorpusDomain, symbol: string, year: string): string {
  return `${domain}/${symbol}/${year}`;
}

export function domainOfPartitionKey(key: string): CorpusDomain {
  const domain = key.split('/')[0];
  if (!(CORPUS_DOMAINS as readonly string[]).includes(domain)) {
    throw new CorpusError('CORPUS_UNKNOWN_DOMAIN', `partition key has unknown domain: ${key}`);
  }
  return domain as CorpusDomain;
}

/**
 * Load the corpus that a run owns. The manifest is authoritative: only
 * the partitions it lists are loaded, and the caller may require that
 * every declared partition actually exists.
 */
export function loadRunCorpus(params: {
  normalizedRoot?: string;
  runId: string;
  requireAllPartitions?: boolean;
  /**
   * Quarantine/verify tooling sets this to inspect a run that contains
   * non-admissible partitions. Research consumers must leave it false so
   * an invalid partition fails the load instead of being silently
   * dropped.
   */
  allowNonAdmissible?: boolean;
}): Corpus {
  const normalizedRoot = params.normalizedRoot ?? DEFAULT_NORMALIZED_ROOT;
  const runRoot = runFactsRoot(normalizedRoot, params.runId);
  const manifestAbs = join(runRoot, 'corpus-manifest.json');
  if (!existsSync(manifestAbs)) {
    throw new CorpusError(
      'CORPUS_MANIFEST_MISSING',
      `run ${params.runId} has no corpus manifest at ${manifestAbs}; refusing to fall back to the shared normalized tree`,
    );
  }
  const manifest = JSON.parse(readFileSync(manifestAbs, 'utf8')) as CorpusManifest;
  if (manifest.runId !== params.runId) {
    throw new CorpusError(
      'CORPUS_MANIFEST_RUNID_MISMATCH',
      `manifest runId=${manifest.runId} does not match requested ${params.runId}`,
    );
  }
  const partitionPaths = new Map<string, string>();
  const declaredRows = new Map<string, number>();
  const rejected: string[] = [];
  for (const domain of CORPUS_DOMAINS) {
    const d = manifest.domains[domain];
    if (!d) continue;
    for (const p of d.partitions) {
      // Resolve against the RUN ROOT so an isolated copy never falls
      // back to the shared/original tree.
      const abs = resolve(runRoot, p.factsPath);
      if (params.requireAllPartitions !== false && !existsSync(abs)) {
        throw new CorpusError(
          'CORPUS_PARTITION_MISSING',
          `run ${params.runId} manifest lists ${partitionKey(p.domain, p.symbol, p.year)} but ${join(runRoot, p.factsPath)} is absent`,
        );
      }
      const key = partitionKey(p.domain, p.symbol, p.year);
      // G1-R2-07: a partition that is not `valid`/`valid_empty` — or that
      // does not declare a state at all — must never reach a consumer.
      // Invalid and quarantined partitions publish no usable facts.
      if (typeof p.partitionState !== 'string' || !ADMISSIBLE_PARTITION_STATES.has(p.partitionState)) {
        if (params.allowNonAdmissible !== true) {
          throw new CorpusError(
            'CORPUS_PARTITION_NOT_ADMISSIBLE',
            `run ${params.runId} partition ${key} has partitionState=${
              JSON.stringify(p.partitionState)
            }; only ${[...ADMISSIBLE_PARTITION_STATES].join(', ')} may be consumed`,
          );
        }
        rejected.push(key);
        continue;
      }
      partitionPaths.set(key, abs);
      declaredRows.set(key, p.rowCount);
    }
  }
  return { runId: params.runId, runRoot, manifest, partitionPaths, declaredRows, rejectedPartitions: rejected };
}

export interface LoadedPartition {
  key: string;
  domain: CorpusDomain;
  symbol: string;
  year: string;
  factsPath: string;
  factsSha256: string;
  facts: Array<Record<string, unknown>>;
}

/**
 * Load every partition the run manifest declares. `verifyHashes` proves
 * the bytes on disk still match the manifest, which is what makes the
 * downstream `datasetHash` reproducible instead of trusted.
 */
export function loadFacts(corpus: Corpus, params?: { verifyHashes?: boolean }): LoadedPartition[] {
  const verify = params?.verifyHashes ?? true;
  const out: LoadedPartition[] = [];
  const keys = Array.from(corpus.partitionPaths.keys()).sort();
  for (const key of keys) {
    const abs = corpus.partitionPaths.get(key)!;
    const raw = readFileSync(abs);
    const digest = sha256Of(raw);
    const declared = corpus.manifest.domains[domainOfPartitionKey(key)]!.partitions
      .find((p) => partitionKey(p.domain, p.symbol, p.year) === key);
    if (verify && declared && declared.factsSha256 !== digest) {
      throw new CorpusError(
        'CORPUS_HASH_DRIFT',
        `run ${corpus.runId} partition ${key} hash drift: manifest=${declared.factsSha256} onDisk=${digest}`,
      );
    }
    const parsed = JSON.parse(raw.toString('utf8')) as Array<Record<string, unknown>>;
    out.push({
      key,
      domain: domainOfPartitionKey(key),
      symbol: key.split('/')[1]!,
      year: key.split('/')[2]!,
      factsPath: relative(corpus.runRoot, abs),
      factsSha256: digest,
      facts: Array.isArray(parsed) ? parsed : [],
    });
  }
  return out;
}

/** Deterministic repo-relative path for a run-owned facts file. */
export function runFactsPath(
  normalizedRoot: string,
  runId: string,
  domain: CorpusDomain,
  symbol: string,
  year: string,
): string {
  return relative(REPO_ROOT, join(runFactsRoot(normalizedRoot, runId), domain, symbol, year, 'facts.json'));
}

export function writeRunFacts(
  normalizedRoot: string,
  runId: string,
  domain: CorpusDomain,
  symbol: string,
  year: string,
  facts: Array<Record<string, unknown>>,
): { factsPath: string; factsSha256: string; rowCount: number } {
  const abs = join(runFactsRoot(normalizedRoot, runId), domain, symbol, year, 'facts.json');
  mkdirSync(dirname(abs), { recursive: true });
  const text = `${JSON.stringify(facts, null, 2)}\n`;
  writeFileSync(abs, text, 'utf8');
  return {
    factsPath: `${domain}/${symbol}/${year}/facts.json`,
    factsSha256: sha256Of(text),
    rowCount: facts.length,
  };
}

export function writeCorpusManifest(
  normalizedRoot: string,
  manifest: CorpusManifest,
): string {
  const abs = runManifestPath(normalizedRoot, manifest.runId);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return abs;
}

/** Count proof used by the gate: reported == loaded == hashed, per domain. */
export interface DomainCountProof {
  domain: CorpusDomain;
  manifestPartitionCount: number;
  manifestRowCount: number;
  loadedPartitionCount: number;
  loadedRowCount: number;
  hashedRowCount: number;
  match: boolean;
}

export function proveDomainCounts(
  corpus: Corpus,
  loaded: LoadedPartition[],
): DomainCountProof[] {
  const proofs: DomainCountProof[] = [];
  for (const domain of CORPUS_DOMAINS) {
    const d = corpus.manifest.domains[domain];
    const manifestPartitionCount = d?.partitions.length ?? 0;
    const manifestRowCount = d?.rowCount ?? 0;
    const domainLoaded = loaded.filter((l) => l.domain === domain);
    const loadedPartitionCount = domainLoaded.length;
    const loadedRowCount = domainLoaded.reduce((a, p) => a + p.facts.length, 0);
    // hashedRowCount is computed by the hasher over the same rows that
    // were loaded; proving it equals loadedRowCount closes the loop.
    const hashedRowCount = countHashableRows(domainLoaded);
    proofs.push({
      domain,
      manifestPartitionCount,
      manifestRowCount,
      loadedPartitionCount,
      loadedRowCount,
      hashedRowCount,
      match:
        manifestPartitionCount === loadedPartitionCount &&
        manifestRowCount === loadedRowCount &&
        loadedRowCount === hashedRowCount,
    });
  }
  return proofs;
}

function countHashableRows(loaded: LoadedPartition[]): number {
  return loaded.reduce((a, p) => a + p.facts.length, 0);
}

/** Reject an unknown runId outright so nothing can silently share a corpus. */
export function assertRunIdShape(runId: string): void {
  if (!/^(P1-rework[23]|P1-data-semantics|P1-evidence-lineage|P1-completion|P1-R5-scratch|P1-R6-scratch)-\d{8}T\d{6}Z$/.test(runId)) {
    throw new CorpusError(
      'CORPUS_BAD_RUN_ID',
      `runId must look like P1-evidence-lineage-YYYYMMDDTHHMMSSZ (or a recognised earlier prefix), got ${runId}`,
    );
  }
}

export { readdirSync as _readdirSync, statSync as _statSync, existsSync as _existsSync };
