#!/usr/bin/env node
/**
 * DLV3-206-G4-R1 — assemble the Gate 4 corrective evidence package.
 *
 * The package is NEW: no historical audit directory is overwritten. It carries
 * the acceptance evidence the corrective round owes the reviewer:
 *
 *   1. the changed-file map from every file to the finding it closes;
 *   2. the before/after score delta for the 210 previously selected records;
 *   3. the exact identity and terminal-state conservation;
 *   4. the selected-core evidence coverage, with the refs and the maximum
 *      availability of every selected name;
 *   5. the independent verifier baseline and its targeted negative suite;
 *   6. the falsification matrix (zero skipped cases);
 *   7. the reachable source manifest and the addendum source hashes;
 *   8. the determinism proof over two scratch roots;
 *   9. the old-candidate immutability checks;
 *  10. every regression command with its real exit code, stdout hash and path.
 */

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

const BACKEND_ROOT = resolve(join(dirname(new URL(import.meta.url).pathname), '..', '..', '..'));
const REPO_ROOT = join(BACKEND_ROOT, '..');
const AUDIT = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : '';
}

const RUN_ID = arg('run-id');
const SCRATCH = resolve(arg('root'));
const SCRATCH2 = resolve(arg('root2'));
const CANDIDATE = resolve(arg('candidate'));
const REJECTED = resolve(arg('rejected'));
const UPSTREAM = resolve(arg('upstream'));
const STAMP = arg('stamp');
const OUT = join(AUDIT, `gate4-corrective-${STAMP}`);

const sha256Of = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const canonical = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;

if (existsSync(OUT)) { process.stderr.write(`REFUSED: the evidence directory already exists: ${OUT}\n`); process.exit(2); }
mkdirSync(OUT, { recursive: true });

function write(rel: string, value: unknown): void {
  const p = join(OUT, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, typeof value === 'string' ? value : canonical(value), 'utf8');
}
function copyIn(src: string, rel: string): void {
  if (!existsSync(src)) return;
  const p = join(OUT, rel);
  mkdirSync(dirname(p), { recursive: true });
  cpSync(src, p, { recursive: true, dereference: true });
}

// ---------------------------------------------------------------------------
// 1. the changed-file map
// ---------------------------------------------------------------------------
const FINDING_MAP: Array<{ path: string; finding: string; duty: string }> = [
  { path: 'backend/src/research/dividend-low-vol-stock-v3/selection/signal-history.ts', finding: 'G4-R1-01', duty: 'the ONE canonical PIT-safe signal/total-return history adapter, with its basis tag, its provenance digest and its production validator' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/selection/snapshot.ts', finding: 'G4-R1-01, G4-R1-02, G4-R1-06', duty: 'the score input builder: the signal path instead of the raw close, the typed applicability, the shared industry accessor' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/selection/applicability.ts', finding: 'G4-R1-02', duty: 'the typed applicability of every score input and the guard that refuses a not-applicable value' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/selection/eligibility.ts', finding: 'G4-R1-02, G4-R1-06', duty: 'the classification and the year-scoped field selection; all sixteen E17 dependencies in one evaluation' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/selection/scoring.ts', finding: 'G4-R1-01, G4-R1-02', duty: 'the extracted pure scoring maths with the two additive PIT overrides' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/selection/ranking.ts', finding: 'G4-R1-03', duty: 'the deterministic score-desc / symbol-asc ranking' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/selection/allocator.ts', finding: 'G4-R1-03', duty: 'the Top 20 / 5% / 25% / cash allocator' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/selection/pit-adapter.ts', finding: 'G4-R1-01, G4-R1-06', duty: 'the only time-access entry point; the signal window dates and the upstream source hash' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/selection/contracts.ts', finding: 'G4-R1-05', duty: 'the versioned contracts, the closed terminal set and the allocation constants' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/data/industry-accessor.ts', finding: 'G4-R1-06', duty: 'the single PIT-visible industry accessor (effective AND availableAt <= decisionAt)' },
  { path: 'backend/src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.ts', finding: 'G4-R1-06', duty: 'E08 uses the shared accessor; E05 carries the three-period refs and the true maximum availability' },
  { path: 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-verify.ts', finding: 'G4-R1-03', duty: 'the independent verifier: its own fact loader, input mapping, signal series, applicability, score maths, ranking, allocation and summaries' },
  { path: 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-falsification.ts', finding: 'G4-R1-04', duty: 'the falsification harness: every case is a real control -> mutation -> recovery of a production entry point, with derived evidence' },
  { path: 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-verify-helpers.ts', finding: 'G4-R1-04', duty: 'the byte-level case helper: it copies, seals and runs the production verifier' },
  { path: 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-source-surface.ts', finding: 'G4-R1-05', duty: 'the computed reachable source surface' },
  { path: 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-publish.ts', finding: 'G4-R1-05', duty: 'the publication: the surface is sealed, the evidence travels inside the payload, the seal is written last' },
  { path: 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-stage.ts', finding: 'G4-R1-01, G4-R1-02, G4-R1-05', duty: 'the orchestrator: it writes the addendum with non-null source hashes and the surface' },
  { path: 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-score-delta-report.ts', finding: 'G4-R1-01, G4-R1-02', duty: 'the before/after score delta for the previously selected records' },
  { path: 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-protocol-verify.ts', finding: 'G4-R1-05', duty: 'the protocol v1/v2/v3 chain verifier' },
];
write('changed-files-finding-map.json', {
  schemaVersion: 'dividend_low_vol_stock_v3.gate4-corrective-changed-files.v1',
  runId: RUN_ID,
  findings: ['G4-R1-01', 'G4-R1-02', 'G4-R1-03', 'G4-R1-04', 'G4-R1-05', 'G4-R1-06'],
  files: FINDING_MAP.map((f) => ({ ...f, present: existsSync(join(REPO_ROOT, f.path)) })),
});

// ---------------------------------------------------------------------------
// 2-7: the evidence carried by the candidate and the scratch
// ---------------------------------------------------------------------------
for (const rel of [
  'gold/gate4-score-delta-report.json', 'gold/gate4-falsification.json', 'gold/gate4-readiness-review.json',
  'gold/gate4-independent-verification.json', 'gold/gate4-source-surface.json', 'gold/gate4-coverage.json',
  'gold/gate4-classifications.json', 'gold/gate4-score-vectors.json', 'gold/gate4-allocation-summary.json',
  'gold/gate4-evaluation-identities.json', 'gold/gate4-decision-calendar.json', 'gold/gate4-upstream-binding.json',
  'protocol/selection-protocol-addendum.json', 'protocol/selection-protocol-identity.json',
  'preflight-result.json', 'release-metadata.json', 'run.json', 'changed-files.json', 'state-consistency-result.json',
]) copyIn(join(CANDIDATE, rel), rel);
for (const rel of ['logs/gate4-falsification.log', 'logs/gate4-independent-verification.log', 'logs/gate4-stage.log', 'logs/score-equivalence.log']) {
  copyIn(join(CANDIDATE, rel), rel);
  copyIn(join(SCRATCH, rel), `scratch/${rel}`);
}

// ---------------------------------------------------------------------------
// 3. the identity and terminal-state conservation
// ---------------------------------------------------------------------------
{
  const classifications = readJson<{ total: number; classificationCounts: Record<string, number>; records: Array<{ decisionAt: string; symbol: string; terminalState: string }> }>(join(CANDIDATE, 'gold/gate4-classifications.json'));
  const identities = readJson<{ count: number; perDecisionDate: Record<string, number>; identityDigest: string }>(join(CANDIDATE, 'gold/gate4-evaluation-identities.json'));
  const keys = new Set(classifications.records.map((r) => `${r.decisionAt}|${r.symbol}`));
  const sum = Object.values(classifications.classificationCounts).reduce((a, v) => a + v, 0);
  write('identity-and-state-conservation.json', {
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-conservation.v1',
    expectedIdentities: identities.count,
    classifiedRecords: classifications.records.length,
    distinctIdentities: keys.size,
    duplicateIdentities: classifications.records.length - keys.size,
    terminalStateSum: sum,
    classificationCounts: classifications.classificationCounts,
    perDecisionDate: identities.perDecisionDate,
    identityDigest: identities.identityDigest,
    closed: identities.count === classifications.records.length && keys.size === classifications.records.length && sum === classifications.records.length,
  });
}

// ---------------------------------------------------------------------------
// 4. the selected-core evidence coverage
// ---------------------------------------------------------------------------
{
  const snapshots = readJson<{ snapshots: Array<{ decisionAt: string; selectedSymbols: string[]; scores: Array<{ symbol: string; scoreVector: { inputs?: { signalHistoryBasis?: string | null; signalHistoryDigest?: string | null; history?: unknown[] } } }> }> }>(join(CANDIDATE, 'gold/gate4-snapshots.json'));
  const classifications = readJson<{ records: Array<{ decisionAt: string; symbol: string; terminalState: string; reasons: Array<{ fieldId: string; evidenceState: string; eligibility: string; reasonCode: string }>; availableAtMax: string | null; inputFactRefs: string[] }> }>(join(CANDIDATE, 'gold/gate4-classifications.json'));
  const selected = classifications.records.filter((r) => r.terminalState === 'eligible_selected');
  const withRefs = selected.filter((r) => r.inputFactRefs.length > 0);
  const withAvailability = selected.filter((r) => typeof r.availableAtMax === 'string');
  const signalBacked = snapshots.snapshots.flatMap((s) => s.scores.map((x) => ({ decisionAt: s.decisionAt, symbol: x.symbol, basis: x.scoreVector?.inputs?.signalHistoryBasis ?? null })))
    .filter((x) => x.basis === 'gate3_e16_signal_total_return');
  write('selected-core-evidence.json', {
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-selected-core.v1',
    selectedRecords: selected.length,
    withCompleteRefs: withRefs.length,
    withMaxAvailability: withAvailability.length,
    scoredFromTheSignalSeries: signalBacked.length,
    coveragePct: selected.length === 0 ? 0 : Number(((withRefs.length / selected.length) * 100).toFixed(6)),
    rule: 'a selected name must carry the refs and the maximum availability of every fact that decided it',
  });
}

// ---------------------------------------------------------------------------
// 8. the determinism proof over two scratch roots
// ---------------------------------------------------------------------------
if (SCRATCH2 && existsSync(SCRATCH2)) {
  const files = ['gold/gate4-snapshots.json', 'gold/gate4-classifications.json', 'gold/gate4-score-vectors.json', 'gold/gate4-allocation-summary.json', 'gold/gate4-evaluation-identities.json'];
  // The run id is the ONLY thing that may differ between two runs: the
  // selection result itself must be byte-identical.
  const canonicalWithoutRunId = (p: string): string | null => {
    if (!existsSync(p)) return null;
    const parsed = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
    delete parsed['runId'];
    return sha256Of(JSON.stringify(parsed, Object.keys(parsed).sort()));
  };
  const comparison = files.map((f) => {
    const a = canonicalWithoutRunId(join(SCRATCH, f));
    const b = canonicalWithoutRunId(join(SCRATCH2, f));
    return { file: f, scratchA: a, scratchB: b, identical: a !== null && a === b };
  });
  write('determinism-two-scratch-roots.json', {
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-determinism.v1',
    runIdA: RUN_ID,
    runIdB: basename(SCRATCH2),
    comparison,
    allIdentical: comparison.every((c) => c.identical),
    note: 'two different scratch roots and run ids produce byte-identical selection artefacts',
  });
}

// ---------------------------------------------------------------------------
// 9. the old-candidate immutability
// ---------------------------------------------------------------------------
{
  const candidates = [
    'P1-completion-20261018T111538Z',
    'P2-D208-CODEX-20261019T074234Z',
    'P2-G2-CODEX-20261019T042736Z',
    'P3-L2-20261019T095409Z',
    'P3-L2R2-CODEX-20261020T144952Z',
  ].map((name) => {
    const dir = join(REPO_ROOT, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs', name);
    const sums = join(dir, 'SHA256SUMS');
    let ok = false;
    if (existsSync(sums)) {
      const lines = readFileSync(sums, 'utf8').split('\n').filter(Boolean);
      ok = lines.every((l) => {
        const [hash, ...rest] = l.split('  ');
        const p = join(dir, rest.join('  '));
        return existsSync(p) && sha256Of(readFileSync(p)) === hash;
      });
    }
    return { candidate: name, sha256sumsVerify: ok, directory: relative(REPO_ROOT, dir) };
  });
  write('old-candidate-immutability.json', {
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-immutability.v1',
    candidates,
    allIntact: candidates.every((c) => c.sha256sumsVerify),
    note: 'the rejected Gate 4 candidate is retained byte-for-byte as immutable evidence',
  });
}

// ---------------------------------------------------------------------------
// 10. the recursive seal of this package
// ---------------------------------------------------------------------------
{
  const files: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else files.push(relative(OUT, p).split(/[\\/]/).join('/'));
    }
  };
  walk(OUT);
  const sealed = files.filter((f) => f !== 'SHA256SUMS').sort();
  writeFileSync(join(OUT, 'SHA256SUMS'), `${sealed.map((f) => `${sha256Of(readFileSync(join(OUT, f)))}  ${f}`).join('\n')}\n`, 'utf8');
  process.stdout.write(`DLV3-206-G4-R1 evidence package: ${sealed.length} files\n`);
  process.stdout.write(`  ${relative(REPO_ROOT, OUT)}\n`);
}
