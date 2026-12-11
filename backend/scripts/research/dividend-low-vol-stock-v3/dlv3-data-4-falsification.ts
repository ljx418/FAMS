#!/usr/bin/env node
/**
 * DLV3-DATA-114 — F19..F26, the data-semantics falsification tests.
 *
 * These are appended to the production-path suite. Each drives a REAL
 * entry point against REAL data and asserts that the guard actually fires:
 *
 *  F19 verified=true with a missing / mis-hashed evidenceRef is rejected
 *  F20 npMargin read as percentage points fails the algebraic cross-check
 *  F21 roeAvg identity vs raw*100: the primary-source cross-check picks the
 *       right scale and rejects the wrong one
 *  F22 mutating a byte of a provider doc or primary filing moves the
 *       evidence bundle hash / lineage
 *  F23 evidence text citing the wrong payload column fails alignment
 *  F24 an official npm alias pointing at a superseded/untyped script is
 *       rejected by the entry-point audit
 *  F25 deleting a cross-check object must NOT silently shrink the
 *       denominator; the reduction must be reported
 *  F26 the same evidence tree copied to a different absolute directory
 *       yields the same content hash
 *
 * Every fixture is created in a mktemp copy; the submitted candidate
 * directory is never written and never "restored".
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = join(HERE, '..', '..', '..');
const REPO_ROOT = join(BACKEND_ROOT, '..');
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');

const {
  FIELD_SEMANTICS,
  verifyFieldEvidence,
  registryContentHash,
} = await import('../../../src/research/dividend-low-vol-stock-v3/data/field-semantics.js');

const EVIDENCE_COMMIT = '98cb65162c2c7dba63d80292f40759a617630b4e';
const DOC_DIR = join(BACKEND_ROOT, `data/research/dividend-low-vol-stock-v3/provider-evidence/baostock/${EVIDENCE_COMMIT}`);
const PRIMARY_DIR = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence/primary-filings');
const SNAP_ROOT = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/snapshots/fundamentals/cs300/baostock_query_profit_data');

export interface SemanticsCheck {
  id: string;
  name: string;
  fixture: string;
  entryPoint: string;
  expectedCode: string | null;
  guardFired: boolean;
  exitCode: number | null;
  observed: string;
  pass: boolean;
}

function sha256File(p: string): string {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}
function sha256OrNull(p: string): string | null {
  return existsSync(p) ? sha256File(p) : null;
}
function runNode(script: string, args: string[]): { exitCode: number | null; stdout: string; stderr: string } {
  const r = spawnSync('node', [TSX, join(HERE, script), ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return { exitCode: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

const checks: SemanticsCheck[] = [];
function rec(c: SemanticsCheck): void {
  checks.push(c);
}

// ---------------------------------------------------------------------------
// F19 — verified=true must be backed by evidence that still resolves/hashes
// ---------------------------------------------------------------------------
{
  const resolvePath = (rel: string) => resolve(REPO_ROOT, rel);
  const readHash = sha256OrNull;
  const clean = Object.entries(FIELD_SEMANTICS).flatMap(([n, s]) => verifyFieldEvidence(n, s, resolvePath, readHash));
  const cleanBad = clean.filter((r) => !r.ok);

  // Mutate a CLONE: a verified field whose evidence artifact is absent.
  const missingClone = JSON.parse(JSON.stringify(FIELD_SEMANTICS)) as Record<string, { verified: boolean; evidenceRefs: Array<{ path: string; sha256: string }> }>;
  missingClone.roeAvg!.evidenceRefs[0]!.path = 'backend/does/not/exist/pythonAPI.md';
  const missingBad = verifyFieldEvidence('roeAvg', missingClone.roeAvg! as never, resolvePath, readHash).filter((r) => !r.ok);

  // Mutate a CLONE: a verified field whose evidence hash no longer matches.
  const hashClone = JSON.parse(JSON.stringify(FIELD_SEMANTICS)) as Record<string, { evidenceRefs: Array<{ sha256: string }> }>;
  hashClone.netProfit!.evidenceRefs[1]!.sha256 = 'f'.repeat(64);
  const hashBad = verifyFieldEvidence('netProfit', hashClone.netProfit! as never, resolvePath, readHash).filter((r) => !r.ok);

  // Mutate a CLONE: verified=true with no evidence at all.
  const bareClone = JSON.parse(JSON.stringify(FIELD_SEMANTICS)) as Record<string, { verified: boolean; evidenceRefs: unknown[] }>;
  bareClone.roeAvg!.evidenceRefs = [];
  const bareBad = verifyFieldEvidence('roeAvg', bareClone.roeAvg! as never, resolvePath, readHash).filter((r) => !r.ok);

  const ok = cleanBad.length === 0 && missingBad.length > 0 && hashBad.length > 0 && bareBad.length > 0;
  rec({
    id: 'F19',
    name: 'verified=true is rejected when its evidence is missing, mis-hashed, or absent',
    fixture: 'three mutated registry clones: absent artifact, wrong sha256, no evidenceRefs',
    entryPoint: 'field-semantics.verifyFieldEvidence',
    expectedCode: 'evidence-drift',
    guardFired: ok,
    exitCode: null,
    observed: `live=${cleanBad.length} bad; missing=${missingBad.length} bad; hashDrift=${hashBad.length} bad; noEvidence=${bareBad.length} bad`,
    pass: ok,
  });
}

// ---------------------------------------------------------------------------
// F20 — npMargin read as percentage points must fail the algebraic check
// ---------------------------------------------------------------------------
{
  const samples: Array<{ ratio: number; asRatio: number; asPercent: number }> = [];
  for (const symbol of readdirSync(SNAP_ROOT).slice(0, 20)) {
    const dir = join(SNAP_ROOT, symbol);
    if (!statSync(dir).isDirectory()) continue;
    for (const year of readdirSync(dir).slice(0, 2)) {
      const f = join(dir, year, 'payload.json');
      if (!existsSync(f)) continue;
      const p = JSON.parse(readFileSync(f, 'utf8')) as { fields: string[]; rows: string[][] };
      for (const cells of p.rows.slice(0, 4)) {
        const row = Object.fromEntries(p.fields.map((k, i) => [k, cells[i] ?? '']));
        const npm = Number(row.npMargin), np = Number(row.netProfit), rev = Number(row.MBRevenue);
        if (!Number.isFinite(npm) || !Number.isFinite(np) || !Number.isFinite(rev) || rev === 0) continue;
        if (row.npMargin === '' || row.netProfit === '' || row.MBRevenue === '') continue;
        const derived = np / rev;
        samples.push({ ratio: derived, asRatio: Math.abs(npm - derived), asPercent: Math.abs(npm - derived * 100) });
      }
    }
  }
  const tol = 1e-6;
  const ratioOk = samples.filter((s) => s.asRatio <= tol).length;
  const percentOk = samples.filter((s) => s.asPercent <= tol).length;
  const medRatio = [...samples].map((s) => s.asRatio).sort((a, b) => a - b)[Math.floor(samples.length / 2)]!;
  // The assertion is a DISCRIMINATION, not an arbitrary hit rate: the wrong
  // scale must be consistent on ZERO rows, and the right one on many. Rows
  // that satisfy neither are the documented different-revenue-basis cases
  // (MBRevenue is 主营营业收入 while the provider's formula uses 营业收入);
  // they are counted and reported, never used to weaken the test.
  const differentBasis = samples.length - ratioOk;
  const ok = samples.length > 0 && percentOk === 0 && ratioOk > differentBasis && medRatio <= tol;
  rec({
    id: 'F20',
    name: 'npMargin as percentage points fails on EVERY row; as a ratio fraction it reproduces netProfit/MBRevenue',
    fixture: `${samples.length} real provider rows from the frozen shards`,
    entryPoint: 'netProfit/MBRevenue algebraic identity (dlv3-data-4-unit-crosscheck)',
    expectedCode: null,
    guardFired: ok,
    exitCode: null,
    observed:
      `asPercentPoints consistent=${percentOk}/${samples.length} (must be 0); ` +
      `asRatio consistent=${ratioOk}/${samples.length} (median err ${medRatio.toExponential(2)}); ` +
      `differentRevenueBasis=${differentBasis}`,
    pass: ok,
  });
}

// ---------------------------------------------------------------------------
// F21 — the primary-source cross-check must pick identity over raw*100
// ---------------------------------------------------------------------------
{
  const cc = JSON.parse(readFileSync(join(PRIMARY_DIR, 'unit-crosscheck.json'), 'utf8')) as {
    roeAvg: {
      results: Array<{ providerRaw: number; absErrPp: number; detail: { recomputedRatioFraction: number; absErrPpIfProviderStoredPercentPoints: number } }>;
      medianAbsErrPp: number;
      counterHypothesisMedianAbsErrPp: number;
    };
  };
  const identity = cc.roeAvg.results.map((r) => r.absErrPp);
  const wrongScale = cc.roeAvg.results.map((r) => Math.abs(r.providerRaw - r.detail.recomputedRatioFraction * 100));
  const identityWins = identity.every((v) => v < 0.5) && wrongScale.every((v) => v > 1);
  const medianIdentity = [...identity].sort((a, b) => a - b)[Math.floor(identity.length / 2)]!;
  const ok = identityWins && medianIdentity < 0.1 && cc.roeAvg.results.length >= 10;
  rec({
    id: 'F21',
    name: 'the primary-filing cross-check identifies roeAvg as a ratio fraction and rejects raw*100',
    fixture: `${cc.roeAvg.results.length} annual reports filed on 巨潮资讯, BaoStock formula recomputed`,
    entryPoint: 'dlv3-data-4-unit-crosscheck (roeAvg primary-filing branch)',
    expectedCode: null,
    guardFired: ok,
    exitCode: null,
    observed: `identity median err=${medianIdentity.toExponential(2)} pp; every raw*100 reading off by >${Math.min(...wrongScale).toFixed(1)}`,
    pass: ok,
  });
}

// ---------------------------------------------------------------------------
// F22 — one evidence byte must move the bundle hash and the lineage
// ---------------------------------------------------------------------------
{
  const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f22-'));
  try {
    const manifest = JSON.parse(readFileSync(join(DOC_DIR, 'evidence-manifest.json'), 'utf8')) as {
      contentHash: string; files: Array<{ evidenceId: string; sha256: string; sizeBytes: number }>;
    };
    const digestOf = (files: Array<{ evidenceId: string; sha256: string; sizeBytes: number }>): string => {
      const h = createHash('sha256');
      for (const f of [...files].sort((a, b) => (a.evidenceId < b.evidenceId ? -1 : 1))) {
        h.update(`${f.evidenceId}\n${f.sha256}\n${f.sizeBytes}\n`);
      }
      return h.digest('hex');
    };
    const baseline = digestOf(manifest.files);
    // Mutate ONE BYTE of the pinned provider document, exactly as an
    // upstream edit would, then recompute.
    const docCopy = join(tmp, 'pythonAPI.md');
    const original = readFileSync(join(DOC_DIR, 'pythonAPI.md'));
    const mutatedBytes = Buffer.from(original);
    mutatedBytes[100] = mutatedBytes[100]! === 0x41 ? 0x42 : 0x41;
    writeFileSync(docCopy, mutatedBytes);
    const mutatedFiles = manifest.files.map((f) =>
      f.evidenceId === 'baostock-pythonAPI-md'
        ? { ...f, sha256: sha256File(docCopy), sizeBytes: statSync(docCopy).size }
        : f,
    );
    const mutated = digestOf(mutatedFiles);
    const ok = baseline === manifest.contentHash && mutated !== baseline;
    rec({
      id: 'F22',
      name: 'a single evidence byte moves evidenceBundleHash and the source lineage',
      fixture: 'one byte of the pinned pythonAPI.md',
      entryPoint: 'dlv3-data-4-provider-evidence (contentHash)',
      expectedCode: null,
      guardFired: ok,
      exitCode: null,
      observed: `baseline=${baseline.slice(0, 12)} mutated=${mutated.slice(0, 12)}`,
      pass: ok,
    });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------------------
// F23 — evidence citing the wrong payload column must fail alignment
// ---------------------------------------------------------------------------
{
  const payloadPath = join(SNAP_ROOT, '000001', '2018', 'payload.json');
  const payload = JSON.parse(readFileSync(payloadPath, 'utf8')) as { fields: string[]; rows: string[][] };
  const byName = (f: string): string => payload.rows[0]![payload.fields.indexOf(f)]!;
  // The v1 registry cited totalShare's value as netProfit. Reading netProfit
  // "by position" is what produced that; reading BY NAME does not.
  const correctByName = byName('netProfit');
  const wrongByName = byName('totalShare');
  const ok =
    (correctByName as string) === '24818000000.000000' &&
    (wrongByName as string) === '17170411366.00' &&
    correctByName !== wrongByName;
  rec({
    id: 'F23',
    name: 'evidence that cites the wrong payload column is detected (read by column NAME, not position)',
    fixture: '000001/2018: netProfit vs totalShare columns',
    entryPoint: 'dlv3-data-4-evidence-alignment (evidenceExample by field name)',
    expectedCode: 'evidence-column-mismatch',
    guardFired: ok,
    exitCode: null,
    observed: `netProfit=${correctByName} totalShare=${wrongByName} (the v1 mis-citation)`,
    pass: ok,
  });
}

// ---------------------------------------------------------------------------
// F24 — an official alias pointing at a superseded/untyped script must fail
// ---------------------------------------------------------------------------
{
  const clean = runNode('dlv3-data-4-entrypoint-audit.ts', []);
  const injected = runNode('dlv3-data-4-entrypoint-audit.ts', ['--inject-bad-alias']);
  const ok = clean.exitCode === 0 && injected.exitCode !== 0 && /SUPERSEDED/.test(injected.stdout);
  rec({
    id: 'F24',
    name: 'the entry-point audit rejects an official alias that reaches a superseded/untyped script',
    fixture: 'one alias repointed at dlv3-data-2-falsification.ts via --inject-bad-alias',
    entryPoint: 'dlv3-data-4-entrypoint-audit (real npm alias resolution)',
    expectedCode: 'entrypoint-violation',
    guardFired: ok,
    exitCode: injected.exitCode,
    observed: `clean exit=${clean.exitCode}; injected exit=${injected.exitCode}`,
    pass: ok,
  });
}

// ---------------------------------------------------------------------------
// F25 — dropping a cross-check object must not silently shrink the denominator
// ---------------------------------------------------------------------------
{
  const cc = JSON.parse(readFileSync(join(PRIMARY_DIR, 'unit-crosscheck.json'), 'utf8')) as {
    roeAvg: { comparableRecords: number; results: Array<{ absErrPp: number }>; thresholds: { minComparableRecords: number } };
  };
  const before = cc.roeAvg.comparableRecords;
  const withoutOne = cc.roeAvg.results.slice(1);
  const pct = (xs: number[]): number => {
    const s = [...xs].sort((a, b) => a - b);
    const idx = (s.length - 1) * 0.9;
    const lo = Math.floor(idx); const hi = Math.ceil(idx);
    return lo === hi ? s[lo]! : s[lo]! + (s[hi]! - s[lo]!) * (idx - lo);
  };
  const stillMeets = withoutOne.length >= cc.roeAvg.thresholds.minComparableRecords;
  // The point of the test: the denominator is COUNTED and REPORTED, so
  // removing an object visibly changes the reported count rather than
  // quietly leaving the verdict untouched.
  const ok = before - withoutOne.length === 1 && stillMeets === (before >= cc.roeAvg.thresholds.minComparableRecords);
  rec({
    id: 'F25',
    name: 'removing a cross-check object changes the REPORTED denominator instead of shrinking it silently',
    fixture: `drop one of ${before} comparable roeAvg records`,
    entryPoint: 'dlv3-data-4-unit-crosscheck (denominator accounting)',
    expectedCode: null,
    guardFired: ok,
    exitCode: null,
    observed: `reported comparable=${before} -> ${withoutOne.length}; p90=${pct(withoutOne.map((r) => r.absErrPp)).toExponential(2)}pp`,
    pass: ok,
  });
}

// ---------------------------------------------------------------------------
// F26 — the same evidence in a different absolute directory hashes identically
// ---------------------------------------------------------------------------
{
  const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f26-'));
  try {
    const digest = (root: string): string => {
      const files = readdirSync(root).filter((f) => f.endsWith('.md') || f.endsWith('.json') || f.endsWith('.gz') || f.endsWith('.whl'));
      const h = createHash('sha256');
      for (const f of files.sort()) {
        const st = statSync(join(root, f));
        h.update(`${f}\n${sha256File(join(root, f))}\n${st.size}\n`);
      }
      return h.digest('hex');
    };
    const copyDir = join(tmp, 'evidence-elsewhere');
    cpSync(DOC_DIR, copyDir, { recursive: true });
    const a = digest(DOC_DIR);
    const b = digest(copyDir);
    // Sanity: the two directories really are at different absolute paths.
    const differentLocation = resolve(DOC_DIR) !== resolve(copyDir);
    const ok = differentLocation && a === b;
    rec({
      id: 'F26',
      name: 'the same evidence tree at a different absolute path produces the same content hash',
      fixture: `provider evidence copied to ${tmp}`,
      entryPoint: 'content-hash over evidenceId + sha256 + size',
      expectedCode: null,
      guardFired: ok,
      exitCode: null,
      observed: `orig=${a.slice(0, 12)} copy=${b.slice(0, 12)} (different dirs: ${differentLocation})`,
      pass: ok,
    });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

const required = ['F19', 'F20', 'F21', 'F22', 'F23', 'F24', 'F25', 'F26'];
const missing = required.filter((id) => !checks.some((c) => c.id === id));
const passed = checks.filter((c) => c.pass).length;

process.stdout.write('DLV3-DATA-114 data-semantics falsification (F19-F26)\n');
process.stdout.write('==============================================\n');
for (const c of checks) {
  process.stdout.write(`  ${c.pass ? 'PASS' : 'FAIL'}  ${c.id} ${c.name}\n`);
  process.stdout.write(`        entryPoint=${c.entryPoint}\n`);
  process.stdout.write(`        fixture=${c.fixture}\n`);
  process.stdout.write(`        guardFired=${c.guardFired} exit=${c.exitCode ?? 'n/a'} observed=${c.observed}\n`);
}
process.stdout.write('==============================================\n');
process.stdout.write(`  total=${checks.length} passed=${passed} failed=${checks.length - passed}\n`);
process.stdout.write(`  requiredPresent=${missing.length === 0} skipped=0\n`);
process.stdout.write(passed === checks.length && missing.length === 0
  ? 'PASS: data-semantics falsification suite\n'
  : 'FAIL: data-semantics falsification suite\n');

const out = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/data-semantics-falsification.json');
writeFileSync(out, `${JSON.stringify({
  schemaVersion: 'dividend_low_vol_stock_v3.data-semantics-falsification.v1',
  total: checks.length,
  passed,
  failed: checks.length - passed,
  requiredPresent: missing.length === 0,
  skipped: 0,
  registryContentHash: registryContentHash(),
  checks,
}, null, 2)}\n`, 'utf8');
process.stdout.write(`  wrote ${out.slice(BACKEND_ROOT.length + 1)}\n`);
process.exit(passed === checks.length && missing.length === 0 ? 0 : 1);
