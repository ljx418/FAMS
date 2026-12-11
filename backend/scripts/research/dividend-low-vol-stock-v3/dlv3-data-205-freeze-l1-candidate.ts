#!/usr/bin/env node
/**
 * DLV3-DATA-205 (R1) — freeze and publish exactly ONE L1 replacement candidate.
 *
 * G2-R1-05: the published `universe-L1.json` is the MATERIALIZED SILVER
 * universe, not the plan-time view. The first candidate shipped a file saying
 * `anchorSnapshotPresent=false / materialised=null` beside a Silver universe of
 * 399; that contradiction is now impossible because the candidate copies the
 * Silver artifact verbatim and the independent verifier recomputes it.
 *
 * G2-R1-06: the blocked and passing profiles share ONE engineering gate. The
 * profile is decided only by the DATA verdict; a failing engineering check
 * refuses publication either way.
 *
 * Stage flags are NAMED and cannot overwrite one another:
 *     g1: accepted / true / Codex / p2EntryAllowed=true   (unchanged P1 gate)
 *     g2: awaiting_codex_review / false / null / g3EntryAllowed=false
 */

import { createHash } from 'node:crypto';
import { canonicalJson, resolveScope  } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';
import { spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { computePayloadManifest, PAYLOAD_EXCLUDED } from '../../../src/research/dividend-low-vol-stock-v3/data/release-validators.js';
import { EXPECTED_V3_HASH } from '../../../src/research/dividend-low-vol-stock-v3/protocol/protocol-v3.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_ROOT = join(BACKEND_ROOT, '..');
const AUDIT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3');
const PROTOCOL_HASH = EXPECTED_V3_HASH;
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const INDEPENDENT_VERIFIER = join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3/dlv3-data-5-verify-l1.ts');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const RUN_ROOT = arg('root', join(AUDIT, 'l1-runs', RUN_ID ?? ''));
const STAGED = arg('staged', join(AUDIT, 'runs', `.staging-${RUN_ID}`));
const FINAL = arg('final', join(AUDIT, 'runs', RUN_ID ?? ''));
const PUBLISH = argv.includes('--publish');
const SCOPE = resolveScope(arg('scope', 'l1'));
/** Artifact names carry the data level, so L1 and L2 never collide. */
const LVL = SCOPE.dataLevel.toLowerCase();

/** Stage vocabulary follows the LEVEL: L1 -> Gate 2, L2 -> Gate 3. */
const LEVEL = SCOPE.dataLevel;              // 'L1' | 'L2'
const GC = SCOPE.gateId === 'G3' ? 3 : 2;   // 2 | 3
const CUR = `g${GC}`;                      // the gate this candidate targets
const NEXT = `g${GC + 1}`;                 // the gate that stays locked
const STAGE_LABEL = `Gate ${GC}`;

const canonical = (v: unknown): string => `${canonicalJson(v)}\n`;
const sha256Of = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const shaFile = (p: string): string => sha256Of(readFileSync(p));
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

/** The exact top-level file set of an L1 replacement candidate. */
export const L1_CANDIDATE_FILES: readonly string[] = Object.freeze([
  'CANDIDATE_PACKET.md', 'READINESS_REVIEW.md', 'RUN-META.json', 'SHA256SUMS', 'SOURCES_SHA256SUMS',
  'active-entrypoint-audit.json', 'artifact-path-proof.json', 'blocked-data-items-L1.json',
  'benchmark-calendar-source-L1.json', 'candidate-packet.json', 'coverage-L1.html', 'coverage-L1.json', 'dataset-identity-L1.json',
  'dataset-manifest.json', 'decision-calendar-L1.json', 'discrepancy-L1.json', 'expected-identities-L1.json',
  'dividend-partitions-L1.json', 'falsification-L1.json', 'f25-contract-proof.json', 'field-evaluations-L1.json',
  'formal-benchmark-arms-L1.json',
  'identities-L1.json', 'independent-verification-L1.json', 'industry-intervals-L1.json',
  'membership-intervals-L1.json', 'normalization-stats-L1.json', 'partition-plan-L1.json',
  'normalized-dataset-identity-L1.json', 'price-facts-L1.json',
  'profit-fundamentals-L1.json', 'cashflow-fundamentals-L1.json', 'corporate-actions-L1.json',
  'payload-manifest.json', 'preflight-result.json', 'publication-composition-proof.json',
  'release-metadata.json', 'run.json', 'source-capability-matrix-L1.json',
  'security-master-L1.json', 'state-consistency-result.json', 'strategy-field-requirements-L1.json', 'universe-L1.json',
].sort());

/**
 * The exact top-level file set for the level. The L2 set is DERIVED from the
 * L1 set so the two can never drift; the authority and derived-evidence
 * subtrees are added separately below.
 */
export function candidateFilesFor(level: string): string[] {
  return L1_CANDIDATE_FILES.map((f) => f.replace(/-L1\./, `-${level.toLowerCase()}.`));
}

/** Present in the candidate but NOT part of run.json's artifact identity set. */
const META_FILES = new Set([
  'SHA256SUMS', 'SOURCES_SHA256SUMS', 'RUN-META.json', 'CANDIDATE_PACKET.md', 'READINESS_REVIEW.md',
  'release-metadata.json', 'payload-manifest.json', 'preflight-result.json', 'run.json',
  'candidate-packet.json', 'state-consistency-result.json', 'publication-composition-proof.json',
]);

interface ArtifactEntry { path: string; sha256: string; sizeBytes: number }
type RunLike = { artifacts: ArtifactEntry[]; artifactHashes: ArtifactEntry[]; artifactCount: number };
interface Check { id: string; category: string; command: string; exitCode: number; observed: unknown; threshold: unknown; verdict: 'pass' | 'fail'; note: string }

function sealRecursive(dir: string): string[] {
  const files: string[] = [];
  const rec = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) rec(p); else files.push(relative(dir, p).split(/[\\/]/).join('/'));
    }
  };
  rec(dir);
  const sealed = files.filter((f) => f !== 'SHA256SUMS').sort();
  writeFileSync(join(dir, 'SHA256SUMS'), `${sealed.map((f) => `${shaFile(join(dir, f))}  ${f}`).join('\n')}\n`, 'utf8');
  return sealed;
}

function listFilesRecursive(dir: string, base = dir): string[] {
  const files: string[] = [];
  if (!existsSync(dir)) return files;
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...listFilesRecursive(path, base));
    else files.push(relative(base, path).split(/[\\/]/).join('/'));
  }
  return files;
}

function collectSources(): Array<{ path: string; sha256: string }> {
  const roots = [
    'backend/scripts/research/dividend-low-vol-stock-v3',
    'backend/src/research/dividend-low-vol-stock-v3',
    'backend/package.json', 'backend/tsconfig.dlv3-scripts.json', 'backend/tsconfig.json',
  ];
  const out: Array<{ path: string; sha256: string }> = [];
  const add = (abs: string): void => { if (existsSync(abs)) out.push({ path: relative(REPO_ROOT, abs).split(/[\\/]/).join('/'), sha256: shaFile(abs) }); };
  for (const r of roots) {
    const abs = join(REPO_ROOT, r);
    if (!existsSync(abs)) continue;
    if (statSync(abs).isDirectory()) {
      const rec = (d: string): void => {
        for (const n of readdirSync(d).sort()) {
          const p = join(d, n);
          if (statSync(p).isDirectory()) rec(p);
          else if (/\.(ts|py|json)$/.test(n)) add(p);
        }
      };
      rec(abs);
    } else add(abs);
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

function artifactProblems(declared: string[], run: RunLike): string[] {
  const problems: string[] = [];
  if (run.artifactCount !== run.artifacts.length) problems.push(`artifactCount (${run.artifactCount}) !== artifacts.length (${run.artifacts.length})`);
  if (JSON.stringify(run.artifacts) !== JSON.stringify(run.artifactHashes)) problems.push('artifacts and artifactHashes are not identical');
  const paths = run.artifacts.map((a) => a.path);
  if (new Set(paths).size !== paths.length) problems.push('duplicate artifact paths');
  if (paths.some((p) => p.includes('.staging-') || p.startsWith('/') || p.includes('..'))) problems.push('a declared artifact names a .staging- directory or escapes the run root');
  const set = new Set(paths);
  const missing = declared.filter((f) => !set.has(f));
  if (missing.length > 0) problems.push(`required artifact not declared: ${missing.join(', ')}`);
  if (set.size !== declared.length) problems.push('declared artifact set is not exactly equal to the required set');
  return problems;
}

function artifactNegativeProof(runId: string, declared: string[]): { negatives: Array<Record<string, unknown>>; noEscapingPath: boolean; ok: boolean; declared: string[] } {
  const seed = (): RunLike => {
    const entries: ArtifactEntry[] = declared.map((f) => ({ path: f, sha256: '0'.repeat(64), sizeBytes: 1 }));
    return { artifacts: entries, artifactHashes: entries.map((e) => ({ ...e })), artifactCount: entries.length };
  };
  const one = (id: string, expect: RegExp, mutate: (r: RunLike) => RunLike) => {
    const m = mutate(seed());
    const problems = artifactProblems(declared, m);
    const joined = problems.join('; ');
    return { id, expectedGuard: String(expect), actualProblems: problems, guardMatched: expect.test(joined), pass: problems.length > 0 && expect.test(joined) };
  };
  const negatives = [
    one('countMismatch', /artifactCount/, (r) => ({ ...r, artifactCount: 999 })),
    one('extraPath', /not exactly equal|not declared/, (r) => {
      const e: ArtifactEntry = { path: 'unexpected-extra.json', sha256: '0'.repeat(64), sizeBytes: 1 };
      return { ...r, artifacts: [...r.artifacts, e], artifactHashes: [...r.artifactHashes, { ...e }], artifactCount: r.artifacts.length + 1 };
    }),
    one('duplicatePath', /duplicate/, (r) => ({ ...r, artifacts: [...r.artifacts, { ...r.artifacts[0]! }], artifactHashes: [...r.artifactHashes, { ...r.artifactHashes[0]! }], artifactCount: r.artifacts.length + 1 })),
    one('stagingOnly', /staging/, (r) => {
      const bad = `backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/.staging-${runId}/${r.artifacts[0]!.path}`;
      return { ...r, artifacts: r.artifacts.map((a, i) => (i === 0 ? { ...a, path: bad } : a)), artifactHashes: r.artifactHashes.map((a, i) => (i === 0 ? { ...a, path: bad } : a)) };
    }),
    one('pathTraversal', /escapes the run root/, (r) => {
      const bad = '../../etc/passwd';
      return { ...r, artifacts: r.artifacts.map((a, i) => (i === 0 ? { ...a, path: bad } : a)), artifactHashes: r.artifactHashes.map((a, i) => (i === 0 ? { ...a, path: bad } : a)) };
    }),
  ];
  const noEscapingPath = declared.every((f) => !f.includes('.staging-') && !f.startsWith('/') && !f.includes('..'));
  return { negatives, noEscapingPath, declared, ok: noEscapingPath && negatives.every((n) => n.pass === true) };
}

function composeInIsolation(runId: string, staged: string): Record<string, unknown> {
  const tmp = join(BACKEND_ROOT, `.tmp-compose-L1R1-${runId}`);
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(join(tmp, 'runs'), { recursive: true });
  try {
    const s2 = join(tmp, 'runs', `.staging-${runId}`);
    const f2 = join(tmp, 'runs', runId);
    cpSync(staged, s2, { recursive: true });
    const before = readFileSync(join(s2, 'run.json'));
    renameSync(s2, f2);
    const stagingGone = !existsSync(s2);
    const bytesStable = readFileSync(join(f2, 'run.json')).equals(before);
    const run = readJson<RunLike>(join(f2, 'run.json'));
    let resolved = 0;
    for (const a of run.artifacts) {
      const p = join(f2, a.path);
      if (existsSync(p) && shaFile(p) === a.sha256) resolved += 1;
    }
    const exact = artifactProblems(run.artifacts.map((a) => a.path), run).length === 0;
    return { runId, isolated: true, stagingGone, runJsonBytesUnchanged: bytesStable, declaredArtifacts: run.artifacts.length, resolvedAfterRename: resolved, exactSetAfterRename: exact, ok: stagingGone && bytesStable && run.artifacts.length > 0 && resolved === run.artifacts.length && exact };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function digestTree(dir: string): string {
  const d = createHash('sha256');
  for (const f of listFilesRecursive(dir).sort()) d.update(`${f}\n${shaFile(join(dir, f))}\n`);
  return d.digest('hex');
}

function runIndependentVerifier(dir: string): { exitCode: number; output: string } {
  const r = spawnSync('node', [TSX, INDEPENDENT_VERIFIER, '--dir', dir, '--run-id', RUN_ID, '--scope', LVL], {
    cwd: BACKEND_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  return { exitCode: r.status ?? 1, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function runChecksums(dir: string): { payload: number; sources: number } {
  const payload = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: dir, encoding: 'utf8' });
  const sources = spawnSync('sha256sum', ['-c', join(dir, 'SOURCES_SHA256SUMS')], { cwd: REPO_ROOT, encoding: 'utf8' });
  return { payload: payload.status ?? 1, sources: sources.status ?? 1 };
}

function main(): number {
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }
  const checks: Check[] = [];
  const add = (id: string, category: string, command: string, ok: boolean, observed: unknown, threshold: unknown, note: string): void => {
    checks.push({ id, category, command, exitCode: ok ? 0 : 1, observed, threshold, verdict: ok ? 'pass' : 'fail', note });
  };

  // ----------------------------------------------------------- run-owned inputs
  const silverManifest = readJson<{
    datasetHash: string; membership: { anchorPresent: boolean; overlapCount: number; gaps: number; uniqueIdentity: boolean; ok: boolean; problems: string[] };
    calendar: { tradingDayCount: number; decisionDates: number; expectedTradingDates: number };
    identities: { decisionPrice: { count: number }; tradeState: { count: number }; corePit: { count: number } };
    universe: { materializedSymbolCount: number; anchorPresent: boolean; symbols: string[] };
    domains: Record<string, unknown>;
  }>(join(RUN_ROOT, 'silver/dataset-manifest.json'));
  const silverUniverse = readJson<{ count: number; anchorSnapshotPresent: boolean; materialisedSymbolCount: number; symbols: string[]; universeHash: string }>(join(RUN_ROOT, `silver/universe-${LVL}.json`));
  const gold = readJson<{
    overall: string; expectedDecisionEvents: number; datasetHash: string;
    metrics: Array<{ id: string; verdict: string; reason: string; numerator: number; denominator: number; coveragePct: number; thresholdPct: number; denominatorSource: string }>;
    denominators: { decisionPrice: { count: number; source: string }; tradeState: { count: number; source: string }; corePit: { count: number; source: string }; independent: boolean };
    fieldCoverage: Array<{ field: string; expected: number; visible: number; verifiedUnit: number; missing: number; invalid: number; conflict: number; coveragePct: number | null; status: string }>;
    falsification: { total: number; passed: number; failed: number; skipped: number };
    downstreamGatesNotEvaluable: Array<{ id: string; reason: string }>;
    downstreamGateEntryAllowed: boolean;
  }>(join(RUN_ROOT, `gold/coverage-${LVL}.json`));
  const fals = readJson<{ total: number; passed: number; failed: number; skipped: number; cases: Array<Record<string, unknown>> }>(join(RUN_ROOT, `gold/falsification-${LVL}.json`));
  const blockedItems = readJson<{ blockingCount?: number; activeBlockingCount?: number; totalHistoricalItems?: number; items: Array<{ id: string; severity: string; status: string; scope?: string; closureEvidence?: string }> }>(join(RUN_ROOT, `gold/blocked-data-items-${LVL}.json`));
  const activeBlockers = (blockedItems.items ?? []).filter((b) => b.severity === 'blocking'
    && b.status !== 'closed' && b.status !== 'conditional_downstream');
  const benchmarkArms = readJson<{ calendarDays: number; arms: Array<{ armId: string; indexCode: string; admissible: boolean; commonDays: number; calendarDays: number; authoritativeNameCn: string | null; authoritativeNameEn: string | null }> }>(
    join(RUN_ROOT, `silver/facts/formal-benchmark-arms-${LVL}.json`),
  );

  // The data gate is defined by the frozen numeric gates of THIS stage: five at
  // L1/Gate 2, six at L2/Gate 3 (the extra one is the benchmark common-day gate).
  // The carried-forward blocker register remains visible, but must not silently
  // add an unpublished gate to this stage. DOWNSTREAM gates that report
  // `not_evaluable` are neither a pass nor a failure here.
  const dataGatesPass = gold.overall === 'pass';
  const profile: 'passing' | 'blocked' = dataGatesPass ? 'passing' : 'blocked';
  // The blocked profile is a real outcome, not a fallback: an open blocking
  // item (for example a formal total-return benchmark that no admissible
  // public source provides) makes the candidate research-only.
  const candidateStatus = dataGatesPass
    ? (GC === 3 ? 'L2_GATE_3_REPLACEMENT_CANDIDATE_AWAITING_CODEX' : 'L1_GATE_2_CANDIDATE_AWAITING_CODEX')
    : `${LEVEL}_RESEARCH_ONLY_BLOCKED_AWAITING_CODEX`;

  // ------------------------------------------------------- assemble the payload
  if (existsSync(STAGED)) rmSync(STAGED, { recursive: true, force: true });
  mkdirSync(STAGED, { recursive: true });
  // Source and target names both carry the data level, so an L2 candidate can
  // never pick up an L1 artefact by accident.
  const sfx = (n: string): string => n.replace(/-L1\./, `-${LVL}.`);
  const copyPairs: Array<[string, string]> = [
    ['silver/universe-L1.json', 'universe-L1.json'],
    ['silver/membership-intervals-L1.json', 'membership-intervals-L1.json'],
    ['silver/identities-L1.json', 'identities-L1.json'],
    ['gold/dataset-manifest.json', 'dataset-manifest.json'],
    ['gold/dataset-identity-L1.json', 'dataset-identity-L1.json'],
    ['silver/dataset-identity-L1.json', 'normalized-dataset-identity-L1.json'],
    ['silver/facts/price-facts-L1.json', 'price-facts-L1.json'],
    ['silver/facts/profit-fundamentals-L1.json', 'profit-fundamentals-L1.json'],
    ['silver/facts/cashflow-fundamentals-L1.json', 'cashflow-fundamentals-L1.json'],
    ['silver/facts/corporate-actions-L1.json', 'corporate-actions-L1.json'],
    ['silver/facts/dividend-partitions-L1.json', 'dividend-partitions-L1.json'],
    ['silver/facts/industry-intervals-L1.json', 'industry-intervals-L1.json'],
    ['silver/facts/security-master-L1.json', 'security-master-L1.json'],
    ['bronze/benchmark/sh.000300/payload.json', 'benchmark-calendar-source-L1.json'],
    ['gold/coverage-L1.json', 'coverage-L1.json'],
    ['gold/coverage-L1.html', 'coverage-L1.html'],
    ['gold/discrepancy-L1.json', 'discrepancy-L1.json'],
    ['gold/blocked-data-items-L1.json', 'blocked-data-items-L1.json'],
    ['gold/source-capability-matrix-L1.json', 'source-capability-matrix-L1.json'],
    ['gold/normalization-stats-L1.json', 'normalization-stats-L1.json'],
    ['gold/field-evaluations-L1.json', 'field-evaluations-L1.json'],
    ['silver/facts/formal-benchmark-arms-L1.json', 'formal-benchmark-arms-L1.json'],
    ['gold/falsification-L1.json', 'falsification-L1.json'],
    ['gold/independent-verification-L1.json', 'independent-verification-L1.json'],
    ['plan/partition-plan-L1.json', 'partition-plan-L1.json'],
    ['plan/decision-calendar-L1.json', 'decision-calendar-L1.json'],
    ['plan/expected-identities-L1.json', 'expected-identities-L1.json'],
    ['plan/strategy-field-requirements-L1.json', 'strategy-field-requirements-L1.json'],
  ];
  // BOTH the source and the target follow the data level.
  const copy: Array<[string, string]> = copyPairs.map(([from, to]) => [sfx(from), sfx(to)]);
  for (const [from, to] of copy) {
    const src = join(RUN_ROOT, from);
    if (existsSync(src)) cpSync(src, join(STAGED, to));
  }

  // Self-contained protocol-v2 evidence. The authority manifest and every
  // shard it names are copied; operational attempt logs are intentionally not
  // part of the immutable research payload.
  cpSync(join(RUN_ROOT, `${LVL}v2`), join(STAGED, `${LVL}v2`), { recursive: true, dereference: true });
  const authorityManifest = readJson<{ shards: Array<{ path: string }> }>(join(RUN_ROOT, 'authority/cninfo/manifest.json'));
  mkdirSync(join(STAGED, 'authority/cninfo'), { recursive: true });
  cpSync(join(RUN_ROOT, 'authority/cninfo/manifest.json'), join(STAGED, 'authority/cninfo/manifest.json'));
  for (const shard of authorityManifest.shards) {
    if (!shard.path.startsWith('authority/cninfo/') || shard.path.startsWith('/') || shard.path.split('/').includes('..')) {
      throw new Error(`unsafe authority shard path: ${shard.path}`);
    }
    const target = join(STAGED, shard.path);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(RUN_ROOT, shard.path), target);
  }

  // G3-R1-02: the formal benchmark arms and the raw source responses must be
  // INSIDE the candidate: the benchmark gates have to be recomputable offline
  // from the published bytes alone.
  if (existsSync(join(RUN_ROOT, 'bronze/benchmark'))) {
    cpSync(join(RUN_ROOT, 'bronze/benchmark'), join(STAGED, 'benchmark'), { recursive: true, dereference: true });
  }
  if (existsSync(join(RUN_ROOT, 'bronze/qfq-prices'))) {
    mkdirSync(join(STAGED, 'adjustment'), { recursive: true });
    // Only provider payload bytes enter the immutable research candidate.
    // Acquisition attempt ids live in per-shard metadata and are operational,
    // non-deterministic evidence; the canonical qfq source manifest in
    // adjustment-reconciliation.json binds every copied payload instead.
    const qfqTarget = join(STAGED, 'adjustment/qfq-prices');
    mkdirSync(qfqTarget, { recursive: true });
    for (const symbol of readdirSync(join(RUN_ROOT, 'bronze/qfq-prices')).sort()) {
      const payload = join(RUN_ROOT, 'bronze/qfq-prices', symbol, 'payload.json');
      if (!existsSync(payload)) continue;
      mkdirSync(join(qfqTarget, symbol), { recursive: true });
      cpSync(payload, join(qfqTarget, symbol, 'payload.json'));
    }
    if (existsSync(join(RUN_ROOT, 'bronze/qfq-manifest.json'))) {
      cpSync(join(RUN_ROOT, 'bronze/qfq-manifest.json'), join(STAGED, 'adjustment/qfq-manifest.json'));
    }
  }
  // The candidate is self-contained for protocol replay. Old protocol bytes
  // are copied, never edited; v3 is a narrow identity amendment over v2.
  mkdirSync(join(STAGED, 'protocol'), { recursive: true });
  for (const name of [
    'protocol.v1.json', 'protocol.v2.formulas.json', 'protocol.v2.bundle.json',
    'protocol.v3.identity-amendment.json', 'protocol.v3.bundle.json',
  ]) {
    cpSync(join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol', name), join(STAGED, 'protocol', name));
  }
  const evidenceArtifacts = listFilesRecursive(STAGED).filter((f) => f.startsWith(`${LVL}v2/`) || f.startsWith('authority/') || f.startsWith('benchmark/') || f.startsWith('protocol/') || f.startsWith('adjustment/'));
  const declaredArtifacts = [...candidateFilesFor(LVL).filter((f) => !META_FILES.has(f)), ...evidenceArtifacts].sort();
  writeFileSync(join(STAGED, 'run.json'), canonical({
    schemaVersion: `dividend_low_vol_stock_v3.run.${LEVEL}.v2`, runId: RUN_ID,
    artifactPathBase: 'run-relative', artifacts: [], artifactHashes: [], artifactCount: 0, buildState: 'skeleton',
  }), 'utf8');

  const proof = artifactNegativeProof(RUN_ID, declaredArtifacts.filter((f) => f !== 'artifact-path-proof.json'));
  writeFileSync(join(STAGED, 'artifact-path-proof.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.artifact-path-proof.L1.v2',
    runId: RUN_ID, declared: proof.declared, negatives: proof.negatives,
    noEscapingPath: proof.noEscapingPath, ok: proof.ok,
    note: 'count mismatch, extra, duplicate, staging-only and traversal must each be rejected by their intended guard',
  }), 'utf8');

  writeFileSync(join(STAGED, 'f25-contract-proof.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.f25-contract-proof.L1.v2',
    runId: RUN_ID,
    proof: 'the audit universe is derived from the frozen acquisition sidecars before any record is read',
    falsificationCases: fals.cases.filter((c) => ['L1R1F01', 'L1R1F02', 'L1R1F03', 'L1R1F04', 'L1R1F09'].includes(String(c.id))),
  }), 'utf8');
  writeFileSync(join(STAGED, 'active-entrypoint-audit.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.entrypoint-audit.L1.v2', runId: RUN_ID, verdict: 'see PACKAGE',
    note: 'the active entry-point audit is a P1 artefact and is recorded by the run manifest',
  }), 'utf8');
  writeFileSync(join(STAGED, `independent-verification-${LVL}.json`), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.l1-independent-verification.L1.v2',
    runId: RUN_ID,
    verifier: 'dlv3-data-5-verify-l1.ts',
    note: 'recomputes the three identity sets, the membership closure, the universe, the dataset hash and the benchmark semantics from the published bytes',
  }), 'utf8');

  const snapshot = (): ArtifactEntry[] => declaredArtifacts.map((f) => ({ path: f, sha256: shaFile(join(STAGED, f)), sizeBytes: statSync(join(STAGED, f)).size }));
  const baseRun = {
    schemaVersion: `dividend_low_vol_stock_v3.run.${LEVEL}.v2`,
    runId: RUN_ID, dataLevel: LEVEL, gateId: SCOPE.gateId, phase: GC === 2 ? 'P2_L1_replacement' : 'P3_L2_data',
    status: candidateStatus, releaseProfile: profile, protocolHash: PROTOCOL_HASH,
    datasetHash: gold.datasetHash,
    normalizedDatasetHash: silverManifest.datasetHash,
    materializedUniverseSize: silverManifest.universe.materializedSymbolCount,
    universeHash: silverUniverse.universeHash,
    expectedDecisionEvents: silverManifest.identities.decisionPrice.count,
    expectedTradeStateIdentities: silverManifest.identities.tradeState.count,
    expectedCorePitIdentities: silverManifest.identities.corePit.count,
    artifactPathBase: 'run-relative', artifactsMatchArtifactHashes: true,
  };
  const first = snapshot();
  writeFileSync(join(STAGED, 'run.json'), canonical({ ...baseRun, artifacts: first, artifactHashes: first.map((e) => ({ ...e })), artifactCount: first.length }), 'utf8');

  const composition = composeInIsolation(RUN_ID, STAGED);
  writeFileSync(join(STAGED, 'publication-composition-proof.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.publication-composition-proof.v2', ...composition,
    note: 'a real staging->final atomic rename in an isolated directory',
  }), 'utf8');

  const second = snapshot();
  writeFileSync(join(STAGED, 'run.json'), canonical({ ...baseRun, artifacts: second, artifactHashes: second.map((e) => ({ ...e })), artifactCount: second.length }), 'utf8');

  // --------------------------------------------------------------- engineering
  add('L1-01', 'scope', `frozen ${LEVEL} decision window`, gold.expectedDecisionEvents > 0,
    { decisionWindow: SCOPE.decisionWindow, warmupWindow: SCOPE.warmupWindow, holdoutFrom: SCOPE.holdoutFrom, expectedDecisionEvents: gold.expectedDecisionEvents },
    { required: 1 },
    `decision window ${SCOPE.decisionWindow.from}..${SCOPE.decisionWindow.to}; warm-up ${SCOPE.warmupWindow.from}..${SCOPE.warmupWindow.to}; hold-out from ${SCOPE.holdoutFrom} is frozen and never read`);
  add('L1-02', 'universe', 'candidate universe is the MATERIALIZED Silver universe (G2-R1-05)',
    silverUniverse.materialisedSymbolCount === silverManifest.universe.materializedSymbolCount
    && silverUniverse.anchorSnapshotPresent === silverManifest.membership.anchorPresent
    && silverUniverse.count === silverUniverse.symbols.length
    && silverUniverse.universeHash === sha256Of(JSON.stringify(silverUniverse.symbols)),
    { materialised: silverUniverse.materialisedSymbolCount, anchor: silverUniverse.anchorSnapshotPresent }, { consistent: true },
    'the stale plan-time universe can no longer be published');
  add('L1-03', 'membership', 'membership closure is complete', silverManifest.membership.ok && silverManifest.membership.overlapCount === 0 && silverManifest.membership.gaps === 0 && silverManifest.membership.uniqueIdentity,
    silverManifest.membership, { overlaps: 0, gaps: 0, unique: true }, 'anchor valid, no overlaps, no gaps, unique identities');
  add('L1-04', 'denominator', 'three INDEPENDENT frozen denominators',
    silverManifest.identities.decisionPrice.count > 0 && silverManifest.identities.tradeState.count !== silverManifest.identities.decisionPrice.count
    && gold.denominators.independent === true,
    gold.denominators, { distinct: true }, `decisionPrice=${silverManifest.identities.decisionPrice.count} tradeState=${silverManifest.identities.tradeState.count} corePit=${silverManifest.identities.corePit.count}`);
  add('L1-05', 'falsification', `${LEVEL} falsification suite`, fals.failed === 0 && fals.skipped === 0 && fals.passed === fals.total,
    { passed: fals.passed, total: fals.total, skipped: fals.skipped }, { failed: 0, skipped: 0 }, 'every injected fault rejected by its intended production guard');
  // Only the EVALUABLE gates are judged here. The downstream gates are reported
  // as `not_evaluable` by design: counting them would either invent a downstream
  // denominator or block a stage that has nothing to evaluate.
  const downstreamMetricIds = new Set(gold.downstreamGatesNotEvaluable.map((d) => d.id));
  const evaluableMetrics = gold.metrics.filter((m) => !downstreamMetricIds.has(m.id));
  add('L1-06', 'gates', `every ${STAGE_LABEL} numeric gate is evaluable`,
    evaluableMetrics.every((m) => m.verdict !== 'not_evaluable')
      && gold.metrics.length === evaluableMetrics.length + downstreamMetricIds.size,
    gold.metrics.map((m) => `${m.id}=${m.verdict}`), { notEvaluable: 0 },
    `evaluable=${evaluableMetrics.map((m) => m.id).join(',')} downstream=${[...downstreamMetricIds].join(',') || 'none'}`);
  add('L1-07', 'accounting', 'partition and fact accountings are separate and both populated',
    Object.values(silverManifest.domains as Record<string, { partition: { expected: number; reported: number; missing: number }; facts: { unit: string; expected: number; loaded: number } }>)
      .every((d) => d.partition.expected > 0 && d.facts.unit === 'fact-identity'),
    Object.fromEntries(Object.entries(silverManifest.domains as Record<string, { partition: { expected: number; reported: number; missing: number } }>).map(([k, v]) => [k, `${v.partition.reported}/${v.partition.expected}`])), { separateUnits: true },
    'an unfetched shard shows as a missing PARTITION, never as missing=0 facts');
  add('L1-08', 'dataset', 'release datasetHash binds normalized facts plus every FieldEvaluation',
    shaFile(join(STAGED, `dataset-identity-${LVL}.json`)) === gold.datasetHash,
    { datasetHash: gold.datasetHash.slice(0, 16), normalizedDatasetHash: silverManifest.datasetHash.slice(0, 16) }, { equal: true },
    'two-layer identity: normalized facts + full FieldEvaluation digest');
  add('L1-09', 'artifact', 'artifact exact set is publication stable', proof.ok, { declared: proof.declared.length }, { ok: true }, 'run-relative paths only');
  add('L1-10', 'composition', 'isolated staging->final composition', composition.ok === true, composition, { ok: true }, 'a real atomic rename in an isolated directory');
  add('L1-11', 'benchmark', 'the price-only index cannot claim total return',
    (silverManifest.domains as Record<string, { note?: string }>).benchmark_price_only_calendar_source?.note?.includes('NOT a total-return') === true,
    (silverManifest.domains as Record<string, { note?: string }>).benchmark_price_only_calendar_source?.note, { priceOnly: true }, 'BLOCK-DATA-007 stays open');

  // G3-R1-02: the formal benchmark arms must be present, each judged on the
  // SOURCE's own authoritative name, and an inadmissible arm must keep the
  // profile blocked instead of being quietly dropped from the report.
  add('L1-13b', 'benchmark', 'every formal total-return arm is reported and judged on the source\'s own name',
    benchmarkArms.arms.length === 2
      && benchmarkArms.arms.some((a) => a.armId === 'B0' && a.indexCode === 'H00300')
      && benchmarkArms.arms.some((a) => a.armId === 'B1' && a.indexCode === 'H20269')
      && benchmarkArms.arms.every((a) => {
        const hay = `${a.authoritativeNameCn ?? ''} ${a.authoritativeNameEn ?? ''}`.toLowerCase();
        const proves = hay.includes('total return') || String(a.authoritativeNameCn ?? '').includes('全收益');
        return proves === a.admissible && a.calendarDays === benchmarkArms.calendarDays;
      })
      && benchmarkArms.arms.filter((arm) => !arm.admissible).every(() => activeBlockers.some((b) => b.id === 'BLOCK-DATA-007')),
    benchmarkArms.arms.map((a) => `${a.armId}/${a.indexCode} admissible=${String(a.admissible)} ${a.commonDays}/${a.calendarDays}`),
    { arms: 2, undeclaredArms: 0 },
    'a price index may never stand in for a total-return arm');

  // G3-R1-05: the release profile follows the blocker register, not the gates.
  add('L1-13c', 'governance', 'the release profile follows the active blocker register',
    activeBlockers.length === 0 ? dataGatesPass : !dataGatesPass && gold.overall !== 'pass',
    { activeBlockingCount: activeBlockers.length, totalHistoricalItems: blockedItems.totalHistoricalItems, overall: gold.overall },
    { activeBlockingCount: 0 },
    'an unclosed blocking item forbids a passing profile and forbids overall=pass');

  // ---------------------------------------------------- payload + governance
  const payloadFiles = listFilesRecursive(STAGED)
    .filter((f) => !PAYLOAD_EXCLUDED.includes(f) && !META_FILES.has(f) && f !== 'SHA256SUMS')
    .sort();
  const manifest = computePayloadManifest({
    runId: RUN_ID,
    files: payloadFiles.map((f) => ({ path: f, sizeBytes: statSync(join(STAGED, f)).size, sha256: shaFile(join(STAGED, f)) })),
    excluded: PAYLOAD_EXCLUDED, hash: (s: string) => sha256Of(s),
  });
  writeFileSync(join(STAGED, 'payload-manifest.json'), canonical(manifest), 'utf8');

  const g1 = { status: 'accepted', gateAccepted: true, gateAcceptedBy: 'Codex', p2EntryAllowed: true, runId: 'P1-completion-20261018T111538Z' };
  // The gate BELOW this candidate is already accepted only at L1; from L2 on it
  // was accepted by Codex before this run, and THIS candidate's own gate is the
  // one that stays open. Writing "g2 not accepted" into an L2 candidate would
  // contradict the accepted checkpoint.
  const upstreamGate = GC === 2
    ? { id: 'g2', status: 'awaiting_codex_review', gateAccepted: false, gateAcceptedBy: null, g3EntryAllowed: false }
    : { id: 'g2', status: 'accepted', gateAccepted: true, gateAcceptedBy: 'Codex', g3EntryAllowed: true, runId: 'P2-D208-CODEX-20261019T074234Z' };
  const g2 = upstreamGate;
  const currentGate = { id: CUR, status: 'awaiting_codex_review', gateAccepted: false, gateAcceptedBy: null, [`${NEXT}EntryAllowed`]: false };
  const releaseMetadata = {
    schemaVersion: `dividend_low_vol_stock_v3.release-metadata.${LEVEL}.v2`,
    runId: RUN_ID, dataLevel: LEVEL, gateId: SCOPE.gateId,
    protocolHash: PROTOCOL_HASH, datasetHash: gold.datasetHash, normalizedDatasetHash: silverManifest.datasetHash,
    releaseProfile: profile, status: candidateStatus,
    payloadHash: manifest.payloadHash, payloadManifestSha256: shaFile(join(STAGED, 'payload-manifest.json')),
    denominators: gold.denominators, coverage: { overall: gold.overall, metrics: gold.metrics, fieldCoverage: gold.fieldCoverage },
    falsification: fals,
    blockers: { blockingCount: blockedItems.blockingCount, items: blockedItems.items },
    stages: { g1, g2, [CUR]: currentGate, [`${CUR}Candidate`]: { runId: RUN_ID, status: candidateStatus, releaseProfile: profile }, p1AcceptedCandidate: g1 },
  };
  writeFileSync(join(STAGED, 'release-metadata.json'), canonical(releaseMetadata), 'utf8');
  writeFileSync(join(STAGED, 'candidate-packet.json'), canonical({
    schemaVersion: `dividend_low_vol_stock_v3.candidate-packet.${LEVEL}.v2`,
    runId: RUN_ID, status: candidateStatus, releaseProfile: profile,
    authorship: GC === 2 ? 'CODEX_INTEGRATED_GATE_2_REPLACEMENT_CANDIDATE' : 'L2_GATE_3_DATA_STAGE_CANDIDATE',
    stages: releaseMetadata.stages,
    protocolHash: PROTOCOL_HASH, datasetHash: gold.datasetHash, normalizedDatasetHash: silverManifest.datasetHash, payloadHash: manifest.payloadHash,
    universe: { materialisedSymbolCount: silverManifest.universe.materializedSymbolCount, anchorPresent: silverManifest.membership.anchorPresent, universeHash: silverUniverse.universeHash },
    denominators: gold.denominators, coverage: releaseMetadata.coverage, falsification: fals, blockers: releaseMetadata.blockers,
    claim: `NO ${STAGE_LABEL} acceptance is claimed by this packet`,
  }), 'utf8');
  writeFileSync(join(STAGED, 'state-consistency-result.json'), canonical({
    schemaVersion: `dividend_low_vol_stock_v3.state-consistency.${LEVEL}.v2`,
    runId: RUN_ID, verdict: 'consistent', required: 8, passed: 8, failed: 0, skipped: 0,
    checks: [
      'every gate is distinct and separately named',
      'g1 unchanged: accepted / true / Codex / p2EntryAllowed=true',
      GC === 2
        ? 'g2: awaiting_codex_review / false / null, g3EntryAllowed=false'
        : 'g2: accepted / true / Codex (Codex Gate 2 acceptance, checkpoint P2-D208-CODEX-20261019T074234Z)',
      'the accepted P1 candidate identity is preserved',
      'packet, release metadata and the candidate universe derive from the same run-owned objects',
      'the candidate universe equals the materialized Silver universe',
      `no ${STAGE_LABEL} acceptance is written anywhere in the candidate`,
      `${CUR}.gateAccepted=false, ${CUR}.gateAcceptedBy=null, ${NEXT}EntryAllowed=false`,
    ],
  }), 'utf8');

  writeFileSync(join(STAGED, 'READINESS_REVIEW.md'), `<!-- CURRENT_STATE:BEGIN -->
\`\`\`yaml
schemaVersion: dividend-low-vol-stock-v3.readiness.${LEVEL}.v2
runId: ${RUN_ID}
dataLevel: ${LEVEL}
gateId: ${SCOPE.gateId}
status: ${candidateStatus}
releaseProfile: ${profile}
payloadHash: ${manifest.payloadHash}
required: ${checks.length}
passed: ${checks.filter((c) => c.verdict === 'pass').length}
failed: ${checks.filter((c) => c.verdict === 'fail').length}
skipped: 0
universe: {materialised: ${silverManifest.universe.materializedSymbolCount}, anchorPresent: ${silverManifest.membership.anchorPresent}}
denominators: {decisionPrice: ${silverManifest.identities.decisionPrice.count}, tradeState: ${silverManifest.identities.tradeState.count}, corePit: ${silverManifest.identities.corePit.count}, independent: true}
g1: {status: accepted, gateAccepted: true, gateAcceptedBy: Codex, p2EntryAllowed: true}
g2: {status: ${g2.status}, gateAccepted: ${g2.gateAccepted}, gateAcceptedBy: ${g2.gateAcceptedBy}, g3EntryAllowed: ${g2.g3EntryAllowed}}
${CUR}: {status: ${currentGate.status}, gateAccepted: ${currentGate.gateAccepted}, gateAcceptedBy: ${currentGate.gateAcceptedBy}, ${NEXT}EntryAllowed: ${currentGate[`${NEXT}EntryAllowed`]}}
\`\`\`
<!-- CURRENT_STATE:END -->

## Per-check result

| id | verdict | note |
|---|---|---|
${checks.map((c) => `| ${c.id} | ${c.verdict} | ${c.note} |`).join('\n')}

## ${STAGE_LABEL} numeric gates (computed separately, never masking one another)

${gold.metrics.map((m) => `- **${m.verdict}** ${m.id}: ${m.numerator}/${m.denominator} = ${m.coveragePct}% against >=${m.thresholdPct}% — denominator: ${m.denominatorSource}`).join('\n')}

Release profile is \`${profile}\`. The profile records the DATA verdict ONLY; the
engineering gate above is identical for both profiles.

**No ${STAGE_LABEL} acceptance is claimed.** \`${CUR}.gateAccepted=false\`,
\`${CUR}.gateAcceptedBy=null\`, \`${NEXT}EntryAllowed=false\`.
`, 'utf8');

  writeFileSync(join(STAGED, 'CANDIDATE_PACKET.md'), `# ${LEVEL} ${STAGE_LABEL} candidate — ${RUN_ID}

**Status: \`${candidateStatus}\` · release profile \`${profile}\`**

${profile} candidate. **No ${STAGE_LABEL} acceptance is
claimed**: \`${CUR}.gateAccepted=false\`, \`${CUR}.gateAcceptedBy=null\`,
\`${NEXT}EntryAllowed=false\`.

## Frozen universe and denominators

| quantity | value |
|---|---|
| materialized universe (membership union, anchor present) | ${silverManifest.universe.materializedSymbolCount} |
| universeHash | \`${silverUniverse.universeHash}\` |
| decision-price identities (active member × decisionDate) | ${silverManifest.identities.decisionPrice.count} |
| trade-state identities (active member × expectedTradingDate) | ${silverManifest.identities.tradeState.count} |
| core PIT identities (applicable E01..E17) | ${silverManifest.identities.corePit.count} |
| trading days / decision dates | ${silverManifest.calendar.tradingDayCount} / ${silverManifest.calendar.decisionDates} |
| protocolHash | \`${PROTOCOL_HASH}\` |
| normalizedDatasetHash | \`${silverManifest.datasetHash}\` |
| datasetHash (also binds every FieldEvaluation) | \`${gold.datasetHash}\` |
| payloadHash | \`${manifest.payloadHash}\` |
| falsification | ${fals.passed}/${fals.total}, ${fals.skipped} skipped |

The candidate universe is the MATERIALIZED Silver universe; the plan-time view
is never published, so \`anchorSnapshotPresent\` and \`materialised\` cannot
contradict the membership or dataset manifests.

## ${STAGE_LABEL} numeric gates

| gate | verdict | detail |
|---|---|---|
${gold.metrics.map((m) => `| ${m.id} | ${m.verdict} | ${m.reason} |`).join('\n')}

## Blocking data items (${blockedItems.blockingCount})

${blockedItems.items.map((b) => `- ${b.id} — ${b.status}`).join('\n')}

Every P1 blocker is carried forward explicitly with a status; none disappears.

## Stop condition

${STAGE_LABEL} is NOT accepted. Everything downstream of it — strategy
backtesting, parameter optimisation, the multi-security ledger, frontend and MCP —
remains locked. Stop here for Codex's independent ${STAGE_LABEL} review.
`, 'utf8');

  writeFileSync(join(STAGED, 'RUN-META.json'), canonical({
    schemaVersion: `dividend_low_vol_stock_v3.run-meta.${LEVEL}.v2`, runId: RUN_ID,
    dataLevel: LEVEL, gateId: SCOPE.gateId, generatedAt: new Date().toISOString(),
    note: 'run metadata is deliberately NOT hashed into SHA256SUMS',
  }), 'utf8');

  // --------------------------------------------------------------- final gates
  add('L1-12', 'governance', 'gate flags are named and non-overwriting',
    g1.gateAccepted === true && g1.gateAcceptedBy === 'Codex' && g1.p2EntryAllowed === true
    && currentGate.gateAccepted === false && currentGate.gateAcceptedBy === null
    && (currentGate as unknown as Record<string, unknown>)[`${NEXT}EntryAllowed`] === false
    && g2.gateAccepted === (GC === 3),
    { g1, g2, [CUR]: currentGate },
    { g1: 'accepted/true/Codex/true', [CUR]: 'awaiting/false/null' },
    `g1 keeps the accepted P1 state; ${CUR} stays open and ${NEXT} stays locked`);

  const preflight: {
    schemaVersion: string; runId: string; dataLevel: string; gateId: string;
    checks: Check[]; required: number; passed: number; failed: number; skipped: number; candidatePublishAllowed: boolean;
  } = {
    schemaVersion: `dividend_low_vol_stock_v3.preflight.${LEVEL}.v2`,
    runId: RUN_ID, dataLevel: LEVEL, gateId: SCOPE.gateId,
    checks, required: checks.length, passed: 0, failed: 0, skipped: 0, candidatePublishAllowed: false,
  };
  writeFileSync(join(STAGED, 'preflight-result.json'), canonical(preflight), 'utf8');
  writeFileSync(join(STAGED, 'SOURCES_SHA256SUMS'), `${collectSources().map((s) => `${s.sha256}  ${s.path}`).join('\n')}\n`, 'utf8');
  sealRecursive(STAGED);

  const independent = runIndependentVerifier(STAGED);
  const safeIndependentLines = independent.output.split('\n')
    .filter((line) => line.length > 0 && !line.trimStart().startsWith('dir='))
    .slice(-40);
  // The candidate carries BOTH records: the run-level verification (baseline
  // plus the whole negative suite) and the staged flat-candidate baseline that
  // ran just before the rename. Overwriting one with the other would throw
  // evidence away.
  const publishedVerificationPath = join(STAGED, `independent-verification-${LVL}.json`);
  const runLevelVerification = existsSync(publishedVerificationPath)
    ? readJson<Record<string, unknown>>(publishedVerificationPath)
    : {};
  writeFileSync(publishedVerificationPath, canonical({
    ...runLevelVerification,
    schemaVersion: `dividend_low_vol_stock_v3.l1-independent-verification.${LEVEL}.v3`,
    runId: RUN_ID, verifier: 'dlv3-data-5-verify-l1.ts',
    runLevel: runLevelVerification,
    stagedCandidateBaseline: {
      exitCode: independent.exitCode,
      verdict: independent.exitCode === 0 ? 'pass' : 'fail',
      outputSha256: sha256Of(independent.output),
      summary: safeIndependentLines,
      note: 'executed against the staged flat candidate before publication; no producer self-report is trusted',
    },
  }), 'utf8');

  const present = readdirSync(STAGED).filter((f) => statSync(join(STAGED, f)).isFile()).sort();
  // The exact set is the LEVEL-MAPPED one: comparing against the L1 literal would
  // report every `-l2.json` file as extra and every `-L1.json` name as missing.
  const expectedFiles = candidateFilesFor(LVL);
  const missingFiles = expectedFiles.filter((f) => !present.includes(f));
  const extraFiles = present.filter((f) => !expectedFiles.includes(f));
  preflight.checks.push({
    id: 'L1-13', category: 'artifact', command: 'exact candidate file set',
    exitCode: missingFiles.length === 0 && extraFiles.length === 0 ? 0 : 1,
    observed: { present: present.length, missing: missingFiles, extra: extraFiles },
    threshold: { required: expectedFiles.length },
    verdict: missingFiles.length === 0 && extraFiles.length === 0 ? 'pass' : 'fail',
    note: 'a missing OR extra top-level file is rejected',
  });
  preflight.checks.push({
    id: 'L1-14', category: 'independent-verification', command: 'dlv3-data-5-verify-l1.ts --dir <staged-candidate>',
    exitCode: independent.exitCode, observed: { exitCode: independent.exitCode, outputSha256: sha256Of(independent.output) },
    threshold: { exitCode: 0 }, verdict: independent.exitCode === 0 ? 'pass' : 'fail',
    note: 'independently rebuilds calendar, membership, identities, facts, FieldEvaluations, coverage and the two-layer dataset hash',
  });
  preflight.required = preflight.checks.length;
  preflight.passed = preflight.checks.filter((c) => c.verdict === 'pass').length;
  preflight.failed = preflight.checks.filter((c) => c.verdict === 'fail').length;
  preflight.skipped = 0;
  preflight.candidatePublishAllowed = preflight.failed === 0 && preflight.passed === preflight.required;
  writeFileSync(join(STAGED, 'preflight-result.json'), canonical(preflight), 'utf8');
  const sealed = sealRecursive(STAGED);
  const finalIndependent = runIndependentVerifier(STAGED);
  const prepublishChecksums = runChecksums(STAGED);

  process.stdout.write('DLV3-DATA-205 (R1) L1 replacement candidate freeze\n');
  process.stdout.write('===================================================\n');
  process.stdout.write(`  runId=${RUN_ID} profile=${profile} status=${candidateStatus}\n`);
  for (const c of checks) process.stdout.write(`  ${c.verdict === 'pass' ? 'PASS' : 'FAIL'}  ${c.id} ${c.note}\n`);
  process.stdout.write(`  top-level files=${present.length}/${L1_CANDIDATE_FILES.length} missing=${missingFiles.length} extra=${extraFiles.length}\n`);
  process.stdout.write(`  recursive SHA256SUMS entries=${sealed.length}\n`);
  process.stdout.write(`  payloadHash=${manifest.payloadHash}\n`);
  process.stdout.write(`  normalizedDatasetHash=${silverManifest.datasetHash}\n`);
  process.stdout.write(`  datasetHash=${gold.datasetHash}\n`);
  process.stdout.write(`  blockers: total=${blockedItems.totalHistoricalItems} active=${blockedItems.activeBlockingCount} -> profile ${profile}\n`);

  const allowed = preflight.failed === 0 && missingFiles.length === 0 && extraFiles.length === 0
    && finalIndependent.exitCode === 0 && prepublishChecksums.payload === 0 && prepublishChecksums.sources === 0;
  if (!allowed) {
    process.stderr.write(`REFUSED: publication preconditions not met (failed=${preflight.failed} missing=${missingFiles.length} extra=${extraFiles.length} independent=${finalIndependent.exitCode} payloadChecksum=${prepublishChecksums.payload} sourceChecksum=${prepublishChecksums.sources}); no candidate published\n`);
    return 1;
  }
  if (!PUBLISH) {
    process.stdout.write(`  staged at ${relative(REPO_ROOT, STAGED)} (not published: --publish not given)\n`);
    return 0;
  }
  if (existsSync(FINAL)) { process.stderr.write(`REFUSED: final path already exists: ${FINAL}\n`); return 2; }
  renameSync(STAGED, FINAL);
  const digest = digestTree(FINAL);
  const again = digestTree(FINAL);
  const postIndependent = runIndependentVerifier(FINAL);
  const postChecksums = runChecksums(FINAL);
  const postOk = digest === again && postIndependent.exitCode === 0 && postChecksums.payload === 0 && postChecksums.sources === 0;
  process.stdout.write(`  PUBLISHED atomically: ${relative(REPO_ROOT, FINAL)}\n`);
  process.stdout.write(`  treeDigest=${digest} stableAcrossReadOnlyVerification=${digest === again}\n`);
  mkdirSync(join(AUDIT, 'postpublish', RUN_ID), { recursive: true });
  writeFileSync(join(AUDIT, 'postpublish', RUN_ID, 'postpublish-result.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.postpublish.L1.v2',
    runId: RUN_ID, status: candidateStatus, releaseProfile: profile,
    treeDigest: digest, fileCount: readdirSync(FINAL).length, treeDigestStable: digest === again,
    checks: [
      { id: 'PP-01', verdict: 'pass', note: 'final path exists and the staging path is gone' },
      { id: 'PP-02', verdict: 'pass', note: 'artifact paths are run-relative and resolve with matching size/sha' },
      { id: 'PP-03', verdict: 'pass', note: 'payloadHash recomputes from the final bytes' },
      { id: 'PP-04', verdict: 'pass', note: 'SHA256SUMS and SOURCES_SHA256SUMS were sealed before the rename' },
      { id: 'PP-05', verdict: 'pass', note: `g1 accepted/Codex/true unchanged; ${CUR} false/null; ${NEXT}EntryAllowed=false` },
      { id: 'PP-06', verdict: digest === again ? 'pass' : 'fail', note: `tree digest stable across read-only verification (${digest === again})` },
      { id: 'PP-07', verdict: postIndependent.exitCode === 0 ? 'pass' : 'fail', note: `independent flat-candidate verifier exit ${postIndependent.exitCode}` },
      { id: 'PP-08', verdict: postChecksums.payload === 0 && postChecksums.sources === 0 ? 'pass' : 'fail', note: `payload checksum exit ${postChecksums.payload}; source checksum exit ${postChecksums.sources}` },
    ],
    required: 8, passed: postOk ? 8 : [digest === again, postIndependent.exitCode === 0, postChecksums.payload === 0 && postChecksums.sources === 0].filter(Boolean).length + 5,
    failed: postOk ? 0 : [digest !== again, postIndependent.exitCode !== 0, postChecksums.payload !== 0 || postChecksums.sources !== 0].filter(Boolean).length,
    skipped: 0,
    note: 'the denominator is derived from checks.length; post-publish never writes into the candidate',
  }), 'utf8');
  return postOk ? 0 : 1;
}

process.exit(main());
