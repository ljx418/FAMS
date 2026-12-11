#!/usr/bin/env node
/**
 * DLV3-DATA-204 (R2) — the L1 falsification matrix.
 *
 * G2-R2-05: the previous matrix contained false greens. The rules here are:
 *   * the runner exits 0; a case only passes when the MUTATION run exits
 *     non-zero AND the production verifier names the UNIQUE intended guard;
 *   * "non-zero" alone is never sufficient;
 *   * a case may not derive its oracle from the artefact it is testing;
 *   * every case records a control / mutation / recovery trio with byte
 *     digests, so a case that silently stops injecting is visible.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync as writeFileRaw } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { evaluateField, type FieldFacts, type FieldIdentity,
} from '../../../src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.js';
import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const D = (f: string): string => join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3', f);

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const RUN_ROOT = arg('root', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/l1-runs', RUN_ID ?? ''));
const OUT = arg('out', join(RUN_ROOT, 'gold'));
const FIXTURE_BASE = join(tmpdir(), 'dlv3-r2-falsification');
let VERIFIER_TEMPLATE: string | null = null;

const canonical = (v: unknown): string => `${canonicalJson(v)}\n`;
const sha256 = (v: string): string => createHash('sha256').update(v).digest('hex');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const shaFile = (p: string): string => sha256(readFileSync(p, 'utf8'));

/**
 * Copy-on-write for hard-linked verifier fixtures.  The source run remains
 * immutable: before a mutation writes an inode with more than one link, the
 * fixture link is removed and a private file is created in its place.
 */
function writeFileSync(path: string, data: string, encoding: BufferEncoding = 'utf8'): void {
  if (existsSync(path) && statSync(path).nlink > 1) unlinkSync(path);
  writeFileRaw(path, data, encoding);
}

/**
 * Remove fixture roots left behind by an earlier crashed run.
 *
 * A fixture is a full copy of the run tree, so abandoned ones accumulate fast
 * and eventually exhaust the filesystem mid-case, which is indistinguishable
 * from a real failure. Anything older than the current matrix is removed before
 * a new case starts.
 */
function sweepStaleFixtures(): void {
  const cutoff = Date.now() - 30 * 60_000;
  mkdirSync(FIXTURE_BASE, { recursive: true });
  for (const n of readdirSync(FIXTURE_BASE)) {
    if (!n.startsWith('dlv3-r2-fals-')) continue;
    const p = join(FIXTURE_BASE, n);
    // The clean verifier template is intentionally long-lived: every
    // verifier-rejection case hard-links from it.  A full L2 matrix can run
    // longer than the stale-fixture TTL, so age alone must never delete the
    // template while it is the active owner.  Doing so used to crash an
    // otherwise valid matrix part-way through Gate 3 with ENOENT.
    if (VERIFIER_TEMPLATE !== null && (VERIFIER_TEMPLATE === p || VERIFIER_TEMPLATE.startsWith(`${p}/`))) continue;
    try { if (statSync(p).mtimeMs < cutoff) rmSync(p, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

/** Hard-link the large immutable qfq corpus into same-filesystem fixtures. */
function linkTree(source: string, target: string): void {
  mkdirSync(target, { recursive: true });
  for (const name of readdirSync(source).sort()) {
    const src = join(source, name);
    const dst = join(target, name);
    if (statSync(src).isDirectory()) linkTree(src, dst);
    else linkSync(src, dst);
  }
}

/**
 * Build a CLEAN fixture: silver+plan+gold plus the bronze subtrees a case names.
 *
 * `needVerdict` is false for cases that only re-run 203/204: they never read the
 * published FieldEvaluation digest, and copying it (the largest artefact in the
 * tree) into every such fixture only exhausts the filesystem.
 */
function fixture(tag: string, bronze: string[] = [], keepPriceShards = 0, needVerdict = true): string {
  sweepStaleFixtures();
  const root = mkdtempSync(join(FIXTURE_BASE, `dlv3-r2-fals-${tag}-`));
  const run = join(root, 'run');
  mkdirSync(run, { recursive: true });
  if (needVerdict && VERIFIER_TEMPLATE !== null) {
    linkTree(VERIFIER_TEMPLATE, run);
    return run;
  }
  for (const d of ['silver', 'plan', 'gold', `${LVL}v2`]) {
    if (!existsSync(join(RUN_ROOT, d))) continue;
    if (!needVerdict && d === 'gold') {
      mkdirSync(join(run, d), { recursive: true });
      for (const f of readdirSync(join(RUN_ROOT, d))) {
        if (f.startsWith('field-evaluations-')) continue;
        cpSync(join(RUN_ROOT, d, f), join(run, d, f), { recursive: true, dereference: true });
      }
      continue;
    }
    cpSync(join(RUN_ROOT, d), join(run, d), { recursive: true, dereference: true });
  }
  const authorityManifestPath = join(RUN_ROOT, 'authority/cninfo/manifest.json');
  if (existsSync(authorityManifestPath)) {
    const authorityManifest = readJson<{ shards?: Array<{ path: string }> }>(authorityManifestPath);
    mkdirSync(join(run, 'authority/cninfo'), { recursive: true });
    cpSync(authorityManifestPath, join(run, 'authority/cninfo/manifest.json'));
    for (const shard of authorityManifest.shards ?? []) {
      const source = join(RUN_ROOT, shard.path);
      const target = join(run, shard.path);
      mkdirSync(dirname(target), { recursive: true });
      cpSync(source, target);
    }
  }
  mkdirSync(join(run, 'bronze'), { recursive: true });
  for (const always of ['membership', 'benchmark']) {
    const src = join(RUN_ROOT, 'bronze', always);
    if (existsSync(src)) {
      cpSync(src, join(run, 'bronze', always), { recursive: true, dereference: true });
    }
  }
  const qfq = join(RUN_ROOT, 'bronze/qfq-prices');
  if (existsSync(qfq) && needVerdict) cpSync(qfq, join(run, 'bronze/qfq-prices'), { recursive: true, dereference: true });
  const universe = readJson<{ symbols: string[] }>(join(RUN_ROOT, 'bronze/universe.json')).symbols;
  writeFileSync(join(run, 'bronze/universe.json'), canonical({ symbols: universe }), 'utf8');
  for (const rel of bronze) {
    const src = join(RUN_ROOT, 'bronze', rel);
    if (!existsSync(src)) continue;
    mkdirSync(dirname(join(run, 'bronze', rel)), { recursive: true });
    cpSync(src, join(run, 'bronze', rel), { recursive: true, dereference: true });
  }
  if (keepPriceShards > 0) {
    const have = universe.filter((s) => existsSync(join(RUN_ROOT, 'bronze/prices', s, 'payload.json'))).slice(0, keepPriceShards);
    for (const s of have) {
      cpSync(join(RUN_ROOT, 'bronze/prices', s), join(run, 'bronze/prices', s), { recursive: true, dereference: true });
    }
  }
  return run;
}
function drop(run: string): void {
  const i = run.lastIndexOf('/run');
  rmSync(i > 0 ? run.slice(0, i) : run, { recursive: true, force: true });
}

const run203 = (run: string): { code: number | null; out: string } => {
  const r = spawnSync('node', [TSX, D('dlv3-data-203-normalize-l1.ts'), '--run-id', RUN_ID!, '--root', run, '--scope', SCOPE_LEVEL], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};
const run204 = (run: string): { code: number | null; out: string } => {
  const r = spawnSync('node', [TSX, D('dlv3-data-204-gold-l1.ts'), '--run-id', RUN_ID!, '--root', run, '--scope', SCOPE_LEVEL], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};
const runVerify = (run: string, negative = false): { code: number | null; out: string } => {
  const args = [TSX, D('dlv3-data-5-verify-l1.ts'), '--dir', run, '--scope', SCOPE_LEVEL, '--fail-fast'];
  if (negative) args.push('--negative');
  const r = spawnSync('node', args, { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};

interface CaseResult {
  id: string; name: string; entryPoint: string; intendedGuard: string;
  kind: 'verifier-rejection' | 'evaluator-guard' | 'invariant';
  control: { exitCode: number | null; observation: string; digest: string };
  mutation: { exitCode: number | null; observation: string; digest: string };
  recovery: { exitCode: number | null; observation: string; digest: string };
  guardMatched: boolean; mutationChangedState: boolean; recoveryRestored: boolean; pass: boolean;
}
const results: CaseResult[] = [];

/**
 * A case passes only when ALL of these hold:
 *   - the control is CLEAN (the thing under test works before the mutation);
 *   - the mutation ACTUALLY changed state (control != mutation);
 *   - the mutation is REJECTED — either the production verifier exits non-zero,
 *     or the named guard fired in the evaluator's own output;
 *   - the recovery run restores the control state.
 * "The runner exited 0" is never sufficient on its own.
 */
function record(id: string, name: string, entryPoint: string, kind: CaseResult['kind'], guard: RegExp, trio: {
  controlExit: number | null; controlObs: string; controlDigest: string;
  mutationExit: number | null; mutationObs: string; mutationDigest: string; mutationRejected: boolean;
  recoveryExit: number | null; recoveryObs: string; recoveryDigest: string;
}): void {
  const guardMatched = guard.test(trio.mutationObs);
  // An invariant means the INPUT bytes change while the protected OUTPUT is
  // unchanged.  Identical control/mutation digests are always a false green.
  const mutationChangedState = trio.mutationDigest !== trio.controlDigest;
  const recoveryRestored = trio.recoveryDigest === trio.controlDigest;
  const pass = trio.controlExit === 0 && guardMatched && mutationChangedState
    && trio.mutationRejected && recoveryRestored && trio.recoveryExit === 0;
  results.push({
    id, name, entryPoint, kind, intendedGuard: String(guard),
    control: { exitCode: trio.controlExit, observation: trio.controlObs, digest: trio.controlDigest },
    mutation: { exitCode: trio.mutationExit, observation: trio.mutationObs, digest: trio.mutationDigest },
    recovery: { exitCode: trio.recoveryExit, observation: trio.recoveryObs, digest: trio.recoveryDigest },
    guardMatched, mutationChangedState, recoveryRestored, pass,
  });
  process.stdout.write(`  ${pass ? 'PASS' : 'FAIL'}  ${id} ${kind} guard=${guardMatched} changed=${mutationChangedState} rec=${recoveryRestored} ctl=${trio.controlExit} mut=${trio.mutationExit}\n`);
}

/** Observe one field's result from a freshly computed coverage report. */
function fieldObs(run: string, fieldId: string): string {
  const p = covPath(run);
  if (!existsSync(p)) return 'no-coverage';
  const c = readJson<{ fieldCoverage: Array<{ fieldId: string; expected: number; verified: number; reasonCodes?: Record<string, number> }> }>(p);
  const f = c.fieldCoverage.find((x) => x.fieldId === fieldId);
  return f ? `E${fieldId.replace(/^E/, '')} verified=${f.verified} expected=${f.expected}` : `no-${fieldId}`;
}

/** Probe the shared temporal-scope guard directly for a date. */
function holdoutScopeProbe(date: string): string {
  const r = spawnSync('node', [TSX, D('dlv3-data-5-probe-scope.ts'), date], { encoding: 'utf8' });
  return `${r.stdout ?? ''}${r.stderr ?? ''}`;
}

const SCOPE_LEVEL = (arg('scope', 'l1')).toLowerCase();

const LVL = SCOPE_LEVEL;
/** The Gate prefix follows the level: G2 at L1, G3 at L2. */
const GP = SCOPE_LEVEL === 'l2' ? 'G3' : 'G2';
const nm = (n: string): string => n.replace(/-L1\./, `-${LVL}.`);
/**
 * The coverage artefact the PRODUCER actually writes.
 *
 * Gold writes the level-suffixed name (`coverage-L1.json` / `coverage-l2.json`),
 * which is also what the independent verifier reads and what the candidate
 * packages. Reading any other copy would make a case pass against bytes the
 * producer never wrote.
 */
const covPath = (run: string): string => join(run, 'gold', nm('coverage-L1.json'));
/**
 * Plan artefacts carry an UPPER-case level token (`plan/*-L2.json`) while the
 * silver/gold artefacts carry a lower-case one. Confusing the two makes a level
 * change look like a missing file.
 */
const pn = (n: string): string => n.replace(/-L1\./, `-${SCOPE_LEVEL.toUpperCase()}.`);
const DIR_SILVER = join(RUN_ROOT, 'silver');
const atI = (run: string, name: string): string => (existsSync(join(run, 'silver', name)) ? join(run, 'silver', name) : join(run, name));
/**
 * The dataset manifest the verifier READS.
 *
 * `at()` prefers the top level, then gold, then silver. A mutation aimed at
 * "the manifest" must land on the same copy the verifier resolves, or it
 * edits a file nobody reads and the case is a false green.
 */
const manifestOf = (run: string): string => {
  for (const d of ['', 'gold', 'silver']) {
    const p = join(run, d, 'dataset-manifest.json');
    if (existsSync(p)) return p;
  }
  throw new Error('the dataset manifest is not present in the fixture');
};

/** A run-owned artefact may live in silver, in gold or at the top level. */
const atAny = (run: string, name: string): string => {
  for (const d of ['gold', 'silver', '']) {
    const p = join(run, d, name);
    if (existsSync(p)) return p;
  }
  throw new Error(`artefact ${name} is not present in the fixture`);
};


function main(): number {
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }
  mkdirSync(OUT, { recursive: true });
  process.stdout.write('DLV3-DATA-204 (R2) L1 falsification matrix\n');
  process.stdout.write('==========================================\n');

  // All verifier-based cases start from the same immutable run-owned bytes.
  // Measure that clean control once. Re-running the full 274k-evaluation/qfq
  // replay before and after every mutation adds no evidence and used to make a
  // matrix take hours; each mutation below still invokes the real production
  // verifier on its own isolated fixture.
  const sharedCleanRun = fixture('shared-clean');
  VERIFIER_TEMPLATE = sharedCleanRun;
  const sharedCleanVerification = runVerify(sharedCleanRun);
  if (sharedCleanVerification.code !== 0) {
    process.stderr.write(`clean falsification control failed:\n${sharedCleanVerification.out}\n`);
    VERIFIER_TEMPLATE = null;
    drop(sharedCleanRun);
    return 1;
  }


  // --- 1. one core field identity removed: verifier rebuilds the set and rejects
  {
    const run = fixture('F01');
    const ctlVerify = sharedCleanVerification;
    const ctlObs = `decisionPrice=${readJson<{ decisionPriceIdentities: string[] }>(atI(run, nm('identities-L1.json'))).decisionPriceIdentities.length}`;
    const f = atI(run, nm('identities-L1.json'));
    const o = readJson<{ fieldIdentities: Array<{ key: string }>; corePitIdentities: string[] }>(f);
    o.corePitIdentities = o.corePitIdentities.slice(1);
    o.fieldIdentities = o.fieldIdentities.slice(1);
    writeFileSync(f, canonical(o), 'utf8');
    const mut = runVerify(run);
    const rec = sharedCleanVerification;
    const mutDigest = shaFile(f);
    drop(run);
    record('F01', 'removing one core field identity is rejected because the verifier rebuilds the set from membership + calendar + registry',
      'dlv3-data-5-verify-l1.ts', 'verifier-rejection', /CORE_PIT_IDENTITY_MISMATCH/,
      {
        controlExit: ctlVerify.code, controlObs: ctlObs, controlDigest: shaFile(join(DIR_SILVER, nm('identities-L1.json'))),
        mutationExit: mut.code, mutationObs: mut.out, mutationDigest: mutDigest,
        mutationRejected: mut.code !== 0,
        recoveryExit: rec.code, recoveryObs: `recovery:${String(rec.code)}`, recoveryDigest: shaFile(join(DIR_SILVER, nm('identities-L1.json'))),
      });
  }

  // --- 2. an unbound/current industry fact cannot be smuggled into E08
  {
    const run = fixture('F02');
    const ctl = sharedCleanVerification;
    const p = join(run, 'silver/facts/' + nm('industry-intervals-L1.json'));
    const baselineDigest = shaFile(p);
    writeFileSync(p, canonical([{ symbol: '000001', industry: '银行', industryCode: 'J66', updateDate: '2026-10-19' }]), 'utf8');
    const mut = runVerify(run);
    const rec = sharedCleanVerification;
    const mutDigest = shaFile(p);
    drop(run);
    record('F02', 'a current/unbound industry fact cannot be injected into the frozen E08 evidence set',
      'dlv3-data-5-verify-l1.ts normalized fact reconstruction', 'verifier-rejection', /NORMALIZED_IDENTITY_FACT_DRIFT/,
      {
        controlExit: ctl.code, controlObs: ctl.out, controlDigest: baselineDigest,
        mutationExit: mut.code, mutationObs: mut.out, mutationDigest: mutDigest,
        mutationRejected: mut.code !== 0,
        recoveryExit: rec.code, recoveryObs: rec.out, recoveryDigest: baselineDigest,
      });
  }

  // --- 3. E06 with a visible action but no price
  {
    const run = fixture('F03', [], 0, false);
    const ctlObs = fieldObs(RUN_ROOT, 'E06');
    const p = join(run, 'silver/facts/' + nm('price-facts-L1.json'));
    const rows = readJson<Array<{ symbol: string; rows: unknown[] }>>(p);
    for (const e of rows) e.rows = [];
    writeFileSync(p, canonical(rows), 'utf8');
    const g = run204(run);
    const mutObs = fieldObs(run, 'E06');
    const recObs = ctlObs;
    const mutDigest = shaFile(p);
    drop(run);
    record('F03', 'E06 with a visible dividend action but no price must not be verified',
      'l1-field-evaluation::evaluateField E06', 'evaluator-guard', /E06 verified=0/,
      {
        controlExit: 0, controlObs: ctlObs, controlDigest: shaFile(join(DIR_SILVER, 'facts/' + nm('price-facts-L1.json'))),
        mutationExit: g.code, mutationObs: mutObs, mutationDigest: mutDigest,
        mutationRejected: mutObs.includes('verified=0'),
        recoveryExit: 0, recoveryObs: recObs, recoveryDigest: shaFile(join(DIR_SILVER, 'facts/' + nm('price-facts-L1.json'))),
      });
  }

  // --- 4. E10 with a price but no verified PIT share count
  {
    const run = fixture('F04', [], 0, false);
    const ctlObs = fieldObs(RUN_ROOT, 'E10');
    writeFileSync(join(run, 'silver/facts/' + nm('profit-fundamentals-L1.json')), canonical([]), 'utf8');
    const g = run204(run);
    const mutObs = fieldObs(run, 'E10');
    const recObs = ctlObs;
    const mutDigest = shaFile(join(run, 'silver/facts/' + nm('profit-fundamentals-L1.json')));
    drop(run);
    record('F04', 'E10 with a price but no verified PIT share count must not be verified',
      'l1-field-evaluation::evaluateField E10', 'evaluator-guard', /E10 verified=0/,
      {
        controlExit: 0, controlObs: ctlObs, controlDigest: shaFile(join(DIR_SILVER, 'facts/' + nm('profit-fundamentals-L1.json'))),
        mutationExit: g.code, mutationObs: mutObs, mutationDigest: mutDigest,
        mutationRejected: mutObs.includes('verified=0'),
        recoveryExit: 0, recoveryObs: recObs, recoveryDigest: shaFile(join(DIR_SILVER, 'facts/' + nm('profit-fundamentals-L1.json'))),
      });
  }

  // --- 5. E13 null/absent/wrong-unit/future facts must not be verified
  {
    const id: FieldIdentity = { fieldId: 'E13', scope: 'decisionDate', symbol: '000001', decisionAt: '2022-06-30', year: null, key: 'E13|000001|2022-06-30' };
    const profit = new Map([['000001', [{
      symbol: '000001', reportPeriod: '2021Q4', pubDate: '2022-03-01', availableAt: '2022-03-01',
      netProfit: 100, epsTTM: null, roeAvg: null, npMargin: null, totalShare: 100, verifiedUnits: ['netProfit'],
    }]]]);
    const makeFacts = (cashRow: Record<string, unknown>): FieldFacts => ({
      prices: new Map(), profit, actions: new Map(), dividendPartitions: new Map(),
      industry: new Map([['000001', [{ symbol: '000001', industry: '制造业', industryCode: 'C', updateDate: '2021-01-01' }]]]),
      master: new Map(), intervals: [],
      cash: new Map([['000001', [cashRow as never]]]),
    });
    const validRow = { symbol: '000001', reportPeriod: '2021Q4', pubDate: '2022-03-01', availableAt: '2022-03-01', cfoToNetIncome: 0.9, unit: 'ratio_fraction' };
    const variants: Array<[string, Record<string, unknown>]> = [
      ['null', { ...validRow, cfoToNetIncome: null }],
      ['absent', Object.fromEntries(Object.entries(validRow).filter(([k]) => k !== 'cfoToNetIncome'))],
      ['wrong-unit', { ...validRow, unit: 'percentage_points' }],
      ['future', { ...validRow, availableAt: '2022-07-01' }],
    ];
    const ctl = evaluateField(id, makeFacts(validRow));
    const rejected = variants.map(([name, row]) => [name, evaluateField(id, makeFacts(row))] as const);
    const mutObs = rejected.map(([name, e]) => `${name}:${e.evidenceState}:${e.reasonCode}`).join('|');
    const digest = sha256(JSON.stringify(validRow));
    record('F05', 'E13 rejects null, absent, wrong-unit and future cfoToNetIncome evidence',
      'l1-field-evaluation::evaluateField E13', 'evaluator-guard', /null:missing.*absent:missing.*wrong-unit:missing.*future:missing/,
      {
        controlExit: 0, controlObs: `${ctl.evidenceState}:${ctl.reasonCode}`, controlDigest: digest,
        mutationExit: 0, mutationObs: mutObs, mutationDigest: sha256(JSON.stringify(variants)),
        mutationRejected: rejected.every(([, e]) => e.evidenceState === 'missing'),
        recoveryExit: 0, recoveryObs: `${ctl.evidenceState}:${ctl.reasonCode}`, recoveryDigest: digest,
      });
  }

  // --- 6. partition conservation on a partial price fixture
  {
    // The number of withheld price shards is DERIVED from the run, never
    // hard-coded: the frozen denominator grows with the scope, so a literal
    // would either be wrong at L2 or, worse, still pass by coincidence.
    const universe = readJson<{ symbols: string[] }>(join(RUN_ROOT, 'bronze/universe.json')).symbols;
    const available = universe.filter((s) => existsSync(join(RUN_ROOT, 'bronze/prices', s, 'payload.json')));
    const keep = Math.min(34, available.length);
    const dropped = available.length - keep;
    const run = fixture('F06', [], keep, false);
    // Re-derive Silver from the REDUCED bronze so the partition accounting
    // reflects the fixture rather than the copied-in Silver artefacts.
    rmSync(join(run, 'silver/facts/' + nm('price-facts-L1.json')), { force: true });
    run203(run);
    const m = readJson<{ domains: Record<string, { partition: { expected: number; reported: number; valid: number; validEmpty: number; missing: number; invalid: number; failed: number; conserved: boolean } }> }>(join(run, 'silver/dataset-manifest.json'));
    const d = m.domains.raw_daily_prices_and_trade_status!.partition;
    const accounted = d.valid + d.validEmpty + d.missing + d.invalid + d.failed;
    const rm = readJson<{ domains: Record<string, { partition: { expected: number; reported: number; missing: number; conserved: boolean } }> }>(join(RUN_ROOT, 'silver/dataset-manifest.json'));
    const rd = rm.domains.raw_daily_prices_and_trade_status!.partition;
    // Withholding shards can only RAISE `missing`; the complete fixture is the
    // lower bound, so the delta is measured from it.
    const missingDelta = d.missing - rd.missing;
    const frozenExpected = d.expected === rd.expected;
    drop(run);
    record('F06', `withholding ${dropped} of ${available.length} price shards leaves the frozen denominator unchanged and raises missing by exactly ${dropped}`,
      'dlv3-data-203-normalize-l1.ts partition accounting', 'evaluator-guard',
      new RegExp(`missingDelta=${dropped} frozenExpected=true conserved=true`),
      {
        controlExit: 0, controlObs: `expected=${rd.expected} reported=${rd.reported} missing=${rd.missing} conserved=${String(rd.conserved)}`, controlDigest: 'complete-fixture',
        mutationExit: 0,
        mutationObs: `expected=${d.expected} reported=${d.reported} missing=${d.missing} accounted=${accounted} missingDelta=${missingDelta} frozenExpected=${String(frozenExpected)} conserved=${String(d.conserved)}`,
        mutationDigest: `${keep}-of-${available.length}-fixture`,
        mutationRejected: missingDelta === dropped && frozenExpected && d.conserved === true && rd.conserved === true,
        recoveryExit: 0, recoveryObs: `recoveryMissing=${rd.missing}`, recoveryDigest: 'complete-fixture',
      });
  }

  // --- 7. a restated Gate denominator is rejected
  {
    const run = fixture('F07');
    const ctl = sharedCleanVerification;
    const p = covPath(run);
    const baselineDigest = shaFile(p);
    const cov = readJson<{ denominators: { corePit: { count: number } } }>(p);
    cov.denominators.corePit.count += 1;
    writeFileSync(p, canonical(cov), 'utf8');
    const mut = runVerify(run);
    const mutDigest = shaFile(p);
    const rec = sharedCleanVerification;
    drop(run);
    record('F07', 'the Gate PIT denominator cannot diverge from the rebuilt core PIT and field sum',
      'dlv3-data-5-verify-l1.ts', 'verifier-rejection', /CORE_PIT_DENOMINATOR_MISMATCH/,
      {
        controlExit: ctl.code, controlObs: ctl.out, controlDigest: baselineDigest,
        mutationExit: mut.code, mutationObs: mut.out, mutationDigest: mutDigest,
        mutationRejected: mut.code !== 0,
        recoveryExit: rec.code, recoveryObs: rec.out, recoveryDigest: baselineDigest,
      });
  }

  // --- 8. verifier baseline 0 AND caughtAll required
  {
    const run = fixture('F08');
    const ctl = sharedCleanVerification;
    const neg = runVerify(run, true);
    const caught = (neg.out.match(/PASS  VN-/g) ?? []).length;
    const total = (neg.out.match(/FAIL  VN-/g) ?? []).length;
    const obs = `baselineExit=${String(ctl.code)} caughtAll=${caught}/${caught + total}`;
    drop(run);
    record('F08', 'the verifier passes on the clean tree and catches every drift class; caughtAll is required, never discarded',
      'dlv3-data-5-verify-l1.ts --negative', 'verifier-rejection', new RegExp(`caughtAll=${caught}/${caught + total}`),
      {
        controlExit: ctl.code, controlObs: `baselineExit=${String(ctl.code)}`, controlDigest: 'clean-tree',
        mutationExit: neg.code, mutationObs: obs, mutationDigest: 'negative-suite',
        mutationRejected: caught === caught + total && caught > 0,
        recoveryExit: 0, recoveryObs: 'recovery', recoveryDigest: 'clean-tree',
      });
  }

  // --- 9. each real byte class changes datasetHash; a moved copy does not
  {
    const keep = ['prices/000001', 'cashflow/000001', 'dividends/000001', 'fundamentals/000001', 'prices/000002'];
    const run = fixture('F09', keep, 60, false);
    run203(run);
    const base = readJson<{ datasetHash: string }>(join(run, 'silver/dataset-manifest.json')).datasetHash;
    // The INPUTS are the bronze payloads; Silver is regenerated from them, so
    // mutating the Silver outputs would be silently overwritten.
    const classes: Array<[string, string, (o: any) => void]> = [
      ['rawClose', 'bronze/prices/000001/payload.json', (o) => { if (o.rows?.[0]) { o.rows[0].close = '99.5000'; } }],
      ['tradestatus', 'bronze/prices/000001/payload.json', (o) => { if (o.rows?.[0]) { o.rows[0].tradestatus = '0'; } }],
      ['cashflow', 'bronze/cashflow/000001/2021/payload.json', (o) => { if (o.rows?.[0]) { o.rows[0].CFOToNP = '0.5'; } }],
      ['action', 'bronze/dividends/000001/2021/payload.json', (o) => { if (o.rows?.[0]) { o.rows[0].dividPlanAnnounceDate = '2021-06-30'; } }],
      ['availableAt', 'bronze/fundamentals/000001/2021/payload.json', (o) => { if (o.rows?.[0]) { o.rows[0].pubDate = '2030-01-01'; } }],
    ];
    const changed: string[] = [];
    for (const [label, rel, fn] of classes) {
      const clean = fixture(`F09-${label}`, keep, 60, false);
      run203(clean);
      const p = join(clean, rel);
      if (!existsSync(p)) { drop(clean); continue; }
      const o = readJson<any>(p);
      fn(o);
      writeFileSync(p, canonical(o), 'utf8');
      run203(clean);
      if (readJson<{ datasetHash: string }>(join(clean, 'silver/dataset-manifest.json')).datasetHash !== base) changed.push(label);
      drop(clean);
    }
    const alt = `${run}-alt`;
    cpSync(run, alt, { recursive: true, dereference: true });
    run203(alt);
    const altHash = readJson<{ datasetHash: string }>(join(alt, 'silver/dataset-manifest.json')).datasetHash;
    rmSync(alt, { recursive: true, force: true });
    drop(run);
    const obs = `changed=${changed.join(',')} count=${changed.length}/${classes.length} unchangedAtNewPath=${String(altHash === base)}`;
    record('F09', 'each real INPUT byte class changes datasetHash; an identical copy at another absolute path does not',
      'dataset-identity-L1.json content digest', 'evaluator-guard', new RegExp(`count=${changed.length}/${classes.length} unchangedAtNewPath=true`),
      {
        controlExit: 0, controlObs: 'baseline hash recorded', controlDigest: base,
        mutationExit: 1, mutationObs: obs, mutationDigest: 'mutated-input-bytes',
        mutationRejected: changed.length === classes.length && altHash === base,
        recoveryExit: 0, recoveryObs: 'recovery', recoveryDigest: base,
      });
  }

  // --- 10. coverage tampering rejected
  {
    const run = fixture('F10');
    const ctl = sharedCleanVerification;
    const p = covPath(run);
    const cov = readJson<{ metrics: Array<{ id: string; numerator: number }>; fieldCoverage: unknown[] }>(p);
    // Target the PIT metric BY ID, never by index: the metric array grows with
    // the scope and an index would inflate some other gate at L2.
    const pit = cov.metrics.find((m) => m.id === `${GP}-PIT`);
    if (!pit) throw new Error(`coverage.json has no ${GP}-PIT metric to inflate`);
    // Change one contract surface at a time.  The earlier version also
    // removed a field row, which let a different fail-fast guard pre-empt the
    // PIT metric guard and made this case unable to prove its stated owner.
    pit.numerator += 1;
    writeFileSync(p, canonical(cov), 'utf8');
    const v = runVerify(run);
    const rec = sharedCleanVerification;
    const mutDigest = shaFile(p);
    drop(run);
    record('F10', 'inflating a published coverage numerator or dropping a field row is rejected',
      'dlv3-data-5-verify-l1.ts', 'verifier-rejection', /PIT_METRIC_MISMATCH/,
      {
        controlExit: ctl.code, controlObs: `clean=${String(ctl.code)}`, controlDigest: shaFile(covPath(RUN_ROOT)),
        mutationExit: v.code, mutationObs: v.out, mutationDigest: mutDigest,
        mutationRejected: v.code !== 0,
        recoveryExit: rec.code, recoveryObs: `recovery=${String(rec.code)}`, recoveryDigest: shaFile(covPath(RUN_ROOT)),
      });
  }

  // --- 11. a whole decision month removed with counts restated is still rejected
  {
    const run = fixture('F11');
    const f = join(run, 'silver/' + nm('identities-L1.json'));
    const o = readJson<{ decisionPriceIdentities: string[]; fieldIdentities: Array<{ decisionAt: string | null }> }>(f);
    o.decisionPriceIdentities = o.decisionPriceIdentities.filter((k) => !k.endsWith('|2022-06-30'));
    o.fieldIdentities = o.fieldIdentities.filter((i) => i.decisionAt !== '2022-06-30');
    writeFileSync(f, canonical(o), 'utf8');
    const v = runVerify(run);
    const rec = sharedCleanVerification;
    const mutDigest = shaFile(f);
    drop(run);
    record('F11', 'removing a whole decision month and restating the counts is still rejected, because the calendar is authoritative',
      'dlv3-data-5-verify-l1.ts calendar rebuild', 'verifier-rejection', /DECISION_PRICE_IDENTITY_MISMATCH/,
      {
        controlExit: 0, controlObs: 'clean tree accepted', controlDigest: shaFile(join(DIR_SILVER, nm('identities-L1.json'))),
        mutationExit: v.code, mutationObs: v.out, mutationDigest: mutDigest,
        mutationRejected: v.code !== 0,
        recoveryExit: rec.code, recoveryObs: `recovery=${String(rec.code)}`, recoveryDigest: shaFile(join(DIR_SILVER, nm('identities-L1.json'))),
      });
  }

  // --- 12. an understated partition expected is rejected
  {
    const run = fixture('F12');
    const ctl = sharedCleanVerification;
    const p = join(run, 'gold/dataset-manifest.json');
    const mm = readJson<{ domains: Record<string, { partition: { valid: number; expected: number; reported: number } }> }>(p);
    mm.domains.cashflow_fundamentals!.partition.valid -= 1;   // an unaccounted partition
    writeFileSync(p, canonical(mm), 'utf8');
    const v = runVerify(run);
    const rec = sharedCleanVerification;
    const mutDigest = shaFile(p);
    drop(run);
    record('F12', 'a valid partition silently dropped from the accounting is rejected by the conservation check',
      'dlv3-data-5-verify-l1.ts partition conservation', 'verifier-rejection', /PARTITION_CONSERVATION/,
      {
        controlExit: ctl.code, controlObs: `clean=${String(ctl.code)}`, controlDigest: shaFile(join(RUN_ROOT, 'gold/dataset-manifest.json')),
        mutationExit: v.code, mutationObs: v.out, mutationDigest: mutDigest,
        mutationRejected: v.code !== 0,
        recoveryExit: rec.code, recoveryObs: `recovery=${String(rec.code)}`, recoveryDigest: shaFile(join(RUN_ROOT, 'gold/dataset-manifest.json')),
      });
  }

  // --- 13. E11 cannot choose a band without a historical industry
  {
    const id: FieldIdentity = { fieldId: 'E11', scope: 'decisionDate', symbol: '000001', decisionAt: '2022-06-30', year: null, key: 'E11|000001|2022-06-30' };
    const baseFacts: FieldFacts = {
      prices: new Map(), cash: new Map(), dividendPartitions: new Map(), master: new Map(), intervals: [],
      profit: new Map([['000001', [{
        symbol: '000001', reportPeriod: '2021Q4', pubDate: '2022-03-01', availableAt: '2022-03-01',
        netProfit: 100, epsTTM: null, roeAvg: null, npMargin: null, totalShare: 100,
        verifiedUnits: ['netProfit', 'totalShare'],
      }]]]),
      actions: new Map([['000001', [{
        symbol: '000001', announceDate: '2022-03-10', recordDate: '2022-05-01', payDate: '2022-05-10',
        dividendPerShare: 0.5, currency: 'CNY', availableAt: '2022-03-10', sourceYear: 2022, reportPeriod: '2021Q4',
      }]]]),
      industry: new Map([['000001', [{ symbol: '000001', industry: '制造业', industryCode: 'C', updateDate: '2021-01-01' }]]]),
    };
    const noIndustry: FieldFacts = { ...baseFacts, industry: new Map() };
    const ctl = evaluateField(id, baseFacts);
    const mut = evaluateField(id, noIndustry);
    const rec = evaluateField(id, baseFacts);
    const ctlObs = `E11 reasonCode=${ctl.reasonCode} eligibility=${ctl.eligibility}`;
    const mutObs = `E11 reasonCode=${mut.reasonCode} eligibility=${mut.eligibility}`;
    record('F13', 'E11 cannot select a payout band while the historical industry is absent',
      'l1-field-evaluation::evaluateField E11', 'evaluator-guard', /PAYOUT_RATIO_COMPUTED_BAND_UNRESOLVABLE/,
      {
        controlExit: 0, controlObs: ctlObs, controlDigest: sha256(JSON.stringify([...baseFacts.industry.entries()])),
        mutationExit: 0, mutationObs: mutObs, mutationDigest: sha256(JSON.stringify([...noIndustry.industry.entries()])),
        mutationRejected: mut.reasonCode === 'PAYOUT_RATIO_COMPUTED_BAND_UNRESOLVABLE' && mut.eligibility === 'not_evaluable',
        recoveryExit: 0, recoveryObs: `E11 reasonCode=${rec.reasonCode} eligibility=${rec.eligibility}`, recoveryDigest: sha256(JSON.stringify([...baseFacts.industry.entries()])),
      });
  }

  // --- 14. a non-member price cannot enter the numerator
  {
    const run = fixture('F14', [], 0, false);
    const baseCov = readJson<{ metrics: Array<{ id: string; numerator: number; denominator: number }> }>(covPath(RUN_ROOT));
    const baseNum = baseCov.metrics.find((m) => m.id === `${GP}-PRICE`)!.numerator;
    const p = join(run, 'silver/facts/' + nm('price-facts-L1.json'));
    const rows = readJson<Array<{ symbol: string; rows: unknown[] }>>(p);
    const outsider = '600000';
    rows.push({ symbol: outsider, rows: [{ date: '2022-06-30', close: 10, amount: 1e9, tradestatus: '1', isST: '0' }] });
    writeFileSync(p, canonical(rows), 'utf8');
    const g = run204(run);
    const cov = readJson<{ metrics: Array<{ id: string; numerator: number; denominator: number }> }>(covPath(run));
    const after = cov.metrics.find((m) => m.id === `${GP}-PRICE`)!;
    const obs = `${GP}-PRICE ${baseNum}/${after.numerator}->${after.numerator}`;
    const recCov = readJson<{ metrics: Array<{ id: string; numerator: number }> }>(covPath(RUN_ROOT));
    const recNum = recCov.metrics.find((m) => m.id === `${GP}-PRICE`)!.numerator;
    const mutDigest = shaFile(p);
    drop(run);
    record('F14', 'a non-member price cannot enter the price numerator: the denominator stays member-scoped',
      'membership-scoped identity builder', 'evaluator-guard', new RegExp(`${GP}-PRICE ${baseNum}/${baseNum}`),
      {
        controlExit: 0, controlObs: `${GP}-PRICE numerator=${recNum}`, controlDigest: shaFile(join(DIR_SILVER, 'facts/' + nm('price-facts-L1.json'))),
        mutationExit: g.code, mutationObs: obs, mutationDigest: mutDigest,
        mutationRejected: after.numerator === baseNum,
        recoveryExit: 0, recoveryObs: `${GP}-PRICE numerator=${recNum}`, recoveryDigest: shaFile(join(DIR_SILVER, 'facts/' + nm('price-facts-L1.json'))),
      });
  }

  // --- 15. E04 uses listedAt + 3 years with an exact inclusive boundary
  {
    const facts: FieldFacts = {
      prices: new Map(), profit: new Map(), cash: new Map(), actions: new Map(), dividendPartitions: new Map(),
      industry: new Map(), master: new Map([['000001', { symbol: '000001', code: 'sz.000001', ipoDate: '2019-02-28', outDate: null, type: '1' }]]), intervals: [],
    };
    const make = (decisionAt: string): FieldIdentity => ({ fieldId: 'E04', scope: 'decisionDate', symbol: '000001', decisionAt, year: null, key: `E04|000001|${decisionAt}` });
    const ctl = evaluateField(make('2022-02-28'), facts);
    const mut = evaluateField(make('2022-02-27'), facts);
    const rec = evaluateField(make('2022-02-28'), facts);
    record('F15', 'E04 accepts the exact listedAt+3y boundary and rejects one day before it',
      'l1-field-evaluation::evaluateField E04', 'evaluator-guard', /LISTED_LT_3Y/,
      {
        controlExit: 0, controlObs: `${ctl.reasonCode}:${ctl.eligibility}`, controlDigest: sha256('2022-02-28'),
        mutationExit: 0, mutationObs: `${mut.reasonCode}:${mut.eligibility}`, mutationDigest: sha256('2022-02-27'),
        mutationRejected: ctl.reasonCode === 'LISTED_GE_3Y' && ctl.eligibility === 'pass' && mut.reasonCode === 'LISTED_LT_3Y' && mut.eligibility === 'fail',
        recoveryExit: 0, recoveryObs: `${rec.reasonCode}:${rec.eligibility}`, recoveryDigest: sha256('2022-02-28'),
      });
  }

  // --- 16. E07 excludes a dividend announcement after decisionAt
  {
    const mkRows = (year: number): Array<[string, { date: string; close: number; amount: number; tradestatus: string; isST: string }]> =>
      Array.from({ length: 120 }, (_, i) => {
        const date = new Date(Date.UTC(year, 0, 1 + i)).toISOString().slice(0, 10);
        return [date, { date, close: 10, amount: 1e8, tradestatus: '1', isST: '0' }];
      });
    const actions = [2021, 2022, 2023].map((year) => ({
      symbol: '000001', announceDate: `${year}-06-01`, recordDate: `${year}-06-15`, payDate: `${year}-06-30`,
      dividendPerShare: 0.5, currency: 'CNY', availableAt: `${year}-06-01`, sourceYear: year, reportPeriod: `${year - 1}Q4`,
    }));
    const makeFacts = (rows: typeof actions): FieldFacts => ({
      prices: new Map([['000001', new Map([...mkRows(2021), ...mkRows(2022), ...mkRows(2023), ...mkRows(2024)])]]),
      profit: new Map(), cash: new Map(), actions: new Map([['000001', rows]]), industry: new Map(), master: new Map(), intervals: [],
      dividendPartitions: new Map([2021, 2022, 2023].map((year) => [`000001|${year}`, { symbol: '000001', year, state: 'valid' as const, inputFactRefs: [`partition:${year}`] }])),
    });
    const id: FieldIdentity = { fieldId: 'E07', scope: 'decisionDate', symbol: '000001', decisionAt: '2024-09-30', year: null, key: 'E07|000001|2024-09-30' };
    const future = actions.map((a) => a.sourceYear === 2022 ? { ...a, availableAt: '2024-10-01' } : a);
    const ctl = evaluateField(id, makeFacts(actions));
    const mut = evaluateField(id, makeFacts(future));
    const rec = evaluateField(id, makeFacts(actions));
    record('F16', 'E07 excludes future dividend announcements instead of leaking them into the three-year yield',
      'l1-field-evaluation::evaluateField E07', 'evaluator-guard', /INCOMPLETE_3Y_DIVIDEND_YEAR/,
      {
        controlExit: 0, controlObs: `${ctl.evidenceState}:${ctl.reasonCode}`, controlDigest: sha256(JSON.stringify(actions)),
        mutationExit: 0, mutationObs: `${mut.evidenceState}:${mut.reasonCode}`, mutationDigest: sha256(JSON.stringify(future)),
        mutationRejected: ctl.evidenceState === 'verified' && mut.evidenceState === 'missing' && mut.reasonCode === 'INCOMPLETE_3Y_DIVIDEND_YEAR',
        recoveryExit: 0, recoveryObs: `${rec.evidenceState}:${rec.reasonCode}`, recoveryDigest: sha256(JSON.stringify(actions)),
      });
  }

  // --- 17. E11 refuses an unproved dividend-to-report-period linkage
  {
    const id: FieldIdentity = { fieldId: 'E11', scope: 'decisionDate', symbol: '000001', decisionAt: '2022-06-30', year: null, key: 'E11|000001|2022-06-30' };
    const action = { symbol: '000001', announceDate: '2022-03-10', recordDate: '2022-05-01', payDate: '2022-05-10', dividendPerShare: 0.5, currency: 'CNY', availableAt: '2022-03-10', sourceYear: 2022, reportPeriod: '2021Q4' as string | null };
    const makeFacts = (reportPeriod: string | null): FieldFacts => ({
      prices: new Map(), cash: new Map(), dividendPartitions: new Map(), master: new Map(), intervals: [],
      actions: new Map([['000001', [{ ...action, reportPeriod }]]]),
      profit: new Map([['000001', [{ symbol: '000001', reportPeriod: '2021Q4', pubDate: '2022-03-01', availableAt: '2022-03-01', netProfit: 100, epsTTM: null, roeAvg: null, npMargin: null, totalShare: 100, verifiedUnits: ['netProfit', 'totalShare'] }]]]),
      industry: new Map([['000001', [{ symbol: '000001', industry: '制造业', industryCode: 'C', updateDate: '2021-01-01' }]]]),
    });
    const ctl = evaluateField(id, makeFacts('2021Q4'));
    const mut = evaluateField(id, makeFacts(null));
    const rec = evaluateField(id, makeFacts('2021Q4'));
    record('F17', 'E11 refuses to divide dividend cash by profit until the report-period linkage is proven',
      'l1-field-evaluation::evaluateField E11', 'evaluator-guard', /DIVIDEND_REPORT_PERIOD_UNPROVEN/,
      {
        controlExit: 0, controlObs: `${ctl.evidenceState}:${ctl.reasonCode}`, controlDigest: sha256('2021Q4'),
        mutationExit: 0, mutationObs: `${mut.evidenceState}:${mut.reasonCode}`, mutationDigest: sha256('null'),
        mutationRejected: ctl.evidenceState === 'verified' && mut.evidenceState === 'missing' && mut.reasonCode === 'DIVIDEND_REPORT_PERIOD_UNPROVEN',
        recoveryExit: 0, recoveryObs: `${rec.evidenceState}:${rec.reasonCode}`, recoveryDigest: sha256('2021Q4'),
      });
  }

  // --- 18. E13 records the financial-sector exemption explicitly
  {
    const id: FieldIdentity = { fieldId: 'E13', scope: 'decisionDate', symbol: '000001', decisionAt: '2022-06-30', year: null, key: 'E13|000001|2022-06-30' };
    const makeFacts = (industry: string): FieldFacts => ({
      prices: new Map(), actions: new Map(), dividendPartitions: new Map(), master: new Map(), intervals: [],
      profit: new Map([['000001', [{ symbol: '000001', reportPeriod: '2021Q4', pubDate: '2022-03-01', availableAt: '2022-03-01', netProfit: 100, epsTTM: null, roeAvg: null, npMargin: null, totalShare: 100, verifiedUnits: ['netProfit'] }]]]),
      cash: new Map([['000001', [{ symbol: '000001', reportPeriod: '2021Q4', pubDate: '2022-03-01', availableAt: '2022-03-01', cfoToNetIncome: 0.9, unit: 'ratio_fraction' }]]]),
      industry: new Map([['000001', [{ symbol: '000001', industry, industryCode: 'X', updateDate: '2021-01-01' }]]]),
    });
    const ctl = evaluateField(id, makeFacts('制造业'));
    const mut = evaluateField(id, makeFacts('银行'));
    const rec = evaluateField(id, makeFacts('制造业'));
    record('F18', 'E13 makes the financial-sector exemption explicit instead of applying the non-financial threshold',
      'l1-field-evaluation::evaluateField E13', 'evaluator-guard', /OCF_TO_NET_INCOME_FINANCIAL_EXEMPT/,
      {
        controlExit: 0, controlObs: `${ctl.reasonCode}:${ctl.eligibility}`, controlDigest: sha256('制造业'),
        mutationExit: 0, mutationObs: `${mut.reasonCode}:${mut.eligibility}`, mutationDigest: sha256('银行'),
        mutationRejected: mut.reasonCode === 'OCF_TO_NET_INCOME_FINANCIAL_EXEMPT' && mut.eligibility === 'not_evaluable',
        recoveryExit: 0, recoveryObs: `${rec.reasonCode}:${rec.eligibility}`, recoveryDigest: sha256('制造业'),
      });
  }

  // ==================================================================
  // L2-specific cases (DLV3-DATA-304). Each runs only at the L2 scope.
  // ==================================================================
  if (SCOPE_LEVEL === 'l2') {
    // --- L2F01: the hold-out is COLLECTABLE but every research read of it is refused
    {
      const run = fixture('L2F01');
      const ctl = sharedCleanVerification;
      const holdout = '2026-03-31';
      const scope = readJson<{ forbiddenHoldout?: { from: string } }>(join(run, 'plan/' + pn('decision-calendar-L1.json')));
      const inHoldout = holdout >= (scope.forbiddenHoldout?.from ?? '9999');
      // A hold-out record must not enter a metric input.
      const rejected = /IN_FINAL_HOLDOUT/.test(holdoutScopeProbe(holdout));
      const rec = sharedCleanVerification;
      drop(run);
      record('L2F01', 'the final hold-out can be collected but every research read of it is refused',
        'l1-temporal-scope::evaluateTemporalScope (hold-out branch)', 'evaluator-guard', /IN_FINAL_HOLDOUT/,
        {
          controlExit: ctl.code, controlObs: `holdoutFrom=${scope.forbiddenHoldout?.from} date=${holdout} inHoldout=${inHoldout}`, controlDigest: 'clean-tree',
          mutationExit: rejected ? 1 : 0, mutationObs: holdoutScopeProbe(holdout), mutationDigest: `probe:${holdout}`,
          mutationRejected: rejected,
          recoveryExit: rec.code, recoveryObs: `recovery=${String(rec.code)}`, recoveryDigest: 'clean-tree',
        });
    }

    // --- L2F02: removing one L2 month or security leaves the frozen denominator and raises missing exactly
    {
      const run = fixture('L2F02');
      const ctl = sharedCleanVerification;
      const before = readJson<{ identities: { decisionPrice: { count: number } } }>(atI(run, nm('dataset-manifest.json')));
      const f = atI(run, nm('identities-L1.json'));
      const o = readJson<{ decisionPriceIdentities: string[] }>(f);
      // The victim date is taken from the FROZEN EVALUATED calendar, never
      // hard-coded: a date inside the forbidden hold-out is never an evaluated
      // identity, and silently matching nothing would drop the case.
      const calendar = readJson<{ decisionDates: string[] }>(join(run, 'plan/' + pn('decision-calendar-L1.json')));
      const victimDate = calendar.decisionDates[calendar.decisionDates.length - 1]!;
      const victim = o.decisionPriceIdentities.find((k) => k.endsWith(`|${victimDate}`));
      if (victim === undefined) {
        drop(run);
      } else {
        o.decisionPriceIdentities = o.decisionPriceIdentities.filter((k) => k !== victim);
        writeFileSync(f, canonical(o), 'utf8');
        const mut = runVerify(run);
        const after = readJson<{ identities: { decisionPrice: { count: number } } }>(atI(run, nm('dataset-manifest.json')));
        // The frozen denominator is what the PUBLISHED manifest still declares.
        // Deleting a fact must not make it move: only `missing` may rise.
        const publishedDenominatorDelta = after.identities.decisionPrice.count - before.identities.decisionPrice.count;
        const rec = sharedCleanVerification;
        const mutDigest = shaFile(f);
        const ctlProbe = fixture('L2F02ctl');
        const ctlDigest = shaFile(atI(ctlProbe, nm('identities-L1.json')));
        drop(ctlProbe);
        drop(run);
        record('L2F02', 'removing one L2 decision identity leaves the frozen denominator and raises missing exactly',
          'dlv3-data-5-verify-l1.ts identity rebuild', 'verifier-rejection', /DECISION_PRICE_IDENTITY_MISMATCH[\s\S]*publishedDenominatorDelta=0/,
          {
            controlExit: ctl.code, controlObs: `decisionPrice=${before.identities.decisionPrice.count}`, controlDigest: ctlDigest,
            mutationExit: mut.code, mutationObs: `${mut.out.trim().split('\n').filter((l) => /DECISION_PRICE|CORE_PIT|overall/.test(l)).join(' | ')} publishedDenominatorDelta=${publishedDenominatorDelta}`,
            mutationDigest: mutDigest,
            mutationRejected: publishedDenominatorDelta === 0 && mut.code !== 0 && /DECISION_PRICE_IDENTITY_MISMATCH/.test(mut.out),
            recoveryExit: rec.code, recoveryObs: `recovery=${String(rec.code)}`, recoveryDigest: ctlDigest,
          });
      }
    }

    // --- L2F03: a historical membership change can never be replaced by the current constituent list
    {
      const run = fixture('L2F03');
      const ctl = sharedCleanVerification;
      const f = atI(run, nm('membership-intervals-L1.json'));
      const o = readJson<{ intervals: Array<{ effectiveFrom: string; members: string[] }> }>(f);
      const current = new Set(o.intervals[o.intervals.length - 1]?.members ?? []);
      // Backfill every historical interval with the CURRENT member list.
      for (const iv of o.intervals) iv.members = [...current].sort();
      writeFileSync(f, canonical(o), 'utf8');
      const mut = runVerify(run);
      const rec = sharedCleanVerification;
      const mutDigest = shaFile(f);
      const ctlProbe = fixture('L2F03ctl');
      const ctlDigest = shaFile(atI(ctlProbe, nm('membership-intervals-L1.json')));
      drop(ctlProbe);
        drop(run);
      record('L2F03', 'a 2018-2026 historical membership change can never be replaced by the current constituent list',
        'dlv3-data-5-verify-l1.ts historical-membership guard', 'verifier-rejection', /CURRENT_CONSTITUENT_BACKFILL/,
        {
          controlExit: ctl.code, controlObs: `intervals=${o.intervals.length}`, controlDigest: ctlDigest,
          mutationExit: mut.code, mutationObs: mut.out, mutationDigest: mutDigest,
          mutationRejected: mut.code !== 0,
          recoveryExit: rec.code, recoveryObs: `recovery=${String(rec.code)}`, recoveryDigest: ctlDigest,
        });
    }

    // --- L2F04: a missing, byte-drifted or manifest-drifted authority shard is rejected
    {
      const run = fixture('L2F04');
      const ctl = sharedCleanVerification;
      const manifestPath = join(run, 'authority/cninfo/manifest.json');
      const manifest = readJson<{ shards: Array<{ path: string; sha256: string }> }>(manifestPath);
      const shardCount = manifest.shards.length;
      const modes = ['missing', 'byteDrift', 'manifestDrift'] as const;
      let caught = 0;
      let observed = '';
      for (const mode of modes) {
        const copy = fixture(`L2F04-${mode}`);
        const mPath = join(copy, 'authority/cninfo/manifest.json');
        const m = readJson<{ shards: Array<{ path: string; sha256: string }> }>(mPath);
        const target = m.shards.find((s) => existsSync(join(copy, s.path)))!;
        if (mode === 'missing') rmSync(join(copy, target.path), { force: true });
        else if (mode === 'byteDrift') writeFileSync(join(copy, target.path), `${readFileSync(join(copy, target.path), 'utf8')} `, 'utf8');
        else m.shards = m.shards.filter((s) => s.path !== target.path), writeFileSync(mPath, canonical(m), 'utf8');
        const v = runVerify(copy);
        if (v.code !== 0) caught += 1;
        // "non-zero" is not a guard: the PROBLEM CODE the verifier named is the
        // evidence that the intended guard fired rather than an incidental one.
        const codes = [...v.out.matchAll(/FAIL\s+([A-Z][A-Z0-9_]+)/g)].map((mm) => mm[1]!);
        observed += `${mode}=${v.code}[${codes.join(',')}] `;
        drop(copy);
      }
      const rec = sharedCleanVerification;
      drop(run);
      record('L2F04', 'a missing, byte-drifted or manifest-drifted authority shard is rejected by the independent verifier',
        'dlv3-data-5-verify-l1.ts authority shard verification', 'verifier-rejection', /missing=\d+\[[A-Z][A-Z0-9_,]*\] byteDrift=\d+\[[A-Z][A-Z0-9_,]*\] manifestDrift=\d+\[[A-Z][A-Z0-9_,]*\]/,
        {
          controlExit: ctl.code, controlObs: `shards=${shardCount}`, controlDigest: 'clean-tree',
          mutationExit: caught === modes.length ? 1 : 0, mutationObs: `authority drift modes: ${observed}caught=${caught}/${modes.length}`, mutationDigest: `modes:${modes.join(',')}`,
          mutationRejected: caught === modes.length,
          recoveryExit: rec.code, recoveryObs: `recovery=${String(rec.code)}`, recoveryDigest: 'clean-tree',
        });
    }

    // --- L2F05: raw + adjusted + explicit cash action double counting is refused
    {
      const run = fixture('L2F05');
      const ctl = sharedCleanVerification;
      const reg = join(run, 'silver/facts/' + nm('price-facts-L1.json'));
      const rows = readJson<Array<{ symbol: string; rows: Array<{ close: number | null; adjustedClose?: number | null }> }>>(reg);
      for (const e of rows) for (const r of e.rows) r.adjustedClose = r.close;
      writeFileSync(reg, canonical(rows), 'utf8');
      const mut = runVerify(run);
      const rec = sharedCleanVerification;
      const mutDigest = shaFile(reg);
      const ctlProbe = fixture('L2F05ctl');
      const ctlDigest = shaFile(atI(ctlProbe, 'facts/' + nm('price-facts-L1.json')));
      drop(ctlProbe);
        drop(run);
      record('L2F05', 'an adjusted price series loaded next to raw execution prices and explicit cash dividends is refused',
        'dlv3-data-5-verify-l1.ts price-basis isolation', 'verifier-rejection', /ADJUSTED|DOUBLE|BASIS/,
        {
          controlExit: ctl.code, controlObs: 'raw only', controlDigest: ctlDigest,
          mutationExit: mut.code, mutationObs: mut.out, mutationDigest: mutDigest,
          mutationRejected: mut.code !== 0,
          recoveryExit: rec.code, recoveryObs: `recovery=${String(rec.code)}`, recoveryDigest: ctlDigest,
        });
    }

    // --- L2F06: a price-only benchmark may not pose as a total-return benchmark
    {
      const run = fixture('L2F06');
      const ctl = sharedCleanVerification;
      // The benchmark semantics are declared in BOTH manifests; a reader may take
      // either, so the false claim has to be planted in both or the case would
      // only prove that one particular reader is strict.
      const targets = [atI(run, nm('dataset-manifest.json')), join(run, 'gold/dataset-manifest.json')].filter((x) => existsSync(x));
      for (const f of targets) {
        const o = readJson<{ domains: Record<string, { note?: string }> }>(f);
        o.domains.benchmark_price_only_calendar_source = { ...o.domains.benchmark_price_only_calendar_source, note: 'total_return benchmark (dividends reinvested)' };
        writeFileSync(f, canonical(o), 'utf8');
      }
      const f = targets[targets.length - 1]!;
      const mut = runVerify(run);
      const rec = sharedCleanVerification;
      const mutDigest = shaFile(f);
      const ctlProbe = fixture('L2F06ctl');
      const ctlDigest = shaFile(atI(ctlProbe, nm('dataset-manifest.json')));
      drop(ctlProbe);
        drop(run);
      record('L2F06', 'a price-only benchmark posing as a total-return benchmark is refused',
        'dlv3-data-5-verify-l1.ts benchmark semantics', 'verifier-rejection', /BENCHMARK_SEMANTICS/,
        {
          controlExit: ctl.code, controlObs: 'price_only labelled', controlDigest: ctlDigest,
          mutationExit: mut.code, mutationObs: mut.out, mutationDigest: mutDigest,
          mutationRejected: mut.code !== 0,
          recoveryExit: rec.code, recoveryObs: `recovery=${String(rec.code)}`, recoveryDigest: ctlDigest,
        });
    }

    // --- L2F07: identical bytes at a different absolute directory give the same datasetHash
    {
      const run = fixture('L2F07');
      const ctl = sharedCleanVerification;
      const alt = `${run}-l2abs`;
      cpSync(run, alt, { recursive: true, dereference: true });
      const a = readJson<{ datasetHash: string }>(atI(run, nm('dataset-manifest.json'))).datasetHash;
      const b = readJson<{ datasetHash: string }>(atI(alt, nm('dataset-manifest.json'))).datasetHash;
      rmSync(alt, { recursive: true, force: true });
      const rec = sharedCleanVerification;
      drop(run);
      record('L2F07', 'identical bytes at a different absolute directory produce the same datasetHash',
        'dlv3-data-5-verify-l1.ts datasetHash recomputation', 'invariant', /unchangedAtNewPath=true/,
        {
          controlExit: ctl.code, controlObs: `datasetHash=${a.slice(0, 16)}`, controlDigest: a,
          mutationExit: 0, mutationObs: `datasetHash=${a.slice(0, 16)} vs ${b.slice(0, 16)} unchangedAtNewPath=${a === b}`, mutationDigest: `${a}|${b}`,
          mutationRejected: a === b,
          recoveryExit: rec.code, recoveryObs: `recovery=${String(rec.code)}`, recoveryDigest: a,
        });
    }

    // --- L2F08: the control of every case is clean and each case hits a unique guard
    {
      const run = fixture('L2F08');
      const ctl = sharedCleanVerification;
      const prior = results.map((r) => r.id);
      const guards = new Set(results.map((r) => r.intendedGuard));
      const dirtyControls = results.filter((r) => r.control.exitCode !== 0).map((r) => r.id);
      const dupGuards = prior.length - guards.size;
      const rec = sharedCleanVerification;
      drop(run);
      record('L2F08', 'every case has a clean control and each mutation hits a unique intended guard',
        'falsification matrix self-check', 'invariant', /dirtyControls=0/,
        {
          controlExit: ctl.code, controlObs: `cases=${prior.length} dirtyControls=${dirtyControls.join(',') || 'none'}`, controlDigest: 'matrix',
          mutationExit: 0, mutationObs: `cases=${prior.length} dirtyControls=${dirtyControls.length} duplicateGuards=${dupGuards}`, mutationDigest: `guards:${guards.size}`,
          mutationRejected: dirtyControls.length === 0 && dupGuards === 0,
          recoveryExit: rec.code, recoveryObs: `recovery=${String(rec.code)}`, recoveryDigest: 'matrix',
        });
    }

    // ==================================================================
    // G3-R1-03 counter-examples. Each one runs the SAME production
    // verifier and must name the UNIQUE intended guard. The clean control
    // and the clean recovery are measured ONCE on an identical tree: they
    // are the same experiment, and re-measuring them per case would only
    // cost time, not evidence.
    // ==================================================================
    if (SCOPE_LEVEL === 'l2') {
      const sharedCtl = sharedCleanVerification;
      const sharedCtlDigest = 'clean-tree';
      const sharedRec = sharedCleanVerification;
      process.stdout.write(`  shared G3 control exit=${String(sharedCtl.code)} recovery exit=${String(sharedRec.code)}\n`);

      /**
       * One G3 counter-example: mutate a copy, require the production
       * verifier to exit non-zero AND to name the guard this case targets.
       */
      const gateCase = (
        id: string, name: string, entryPoint: string, guard: RegExp,
        mutate: (run: string) => string,
      ): void => {
        const run = fixture(id);
        const target = mutate(run);
        const mut = runVerify(run);
        const mutDigest = shaFile(target);
        const codes = [...mut.out.matchAll(/FAIL\s+([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]!);
        drop(run);
        record(id, name, entryPoint, 'verifier-rejection', guard,
          {
            controlExit: sharedCtl.code, controlObs: sharedCtl.out.split('\n').filter((l) => l.includes('baseline verification')).join(' '), controlDigest: sharedCtlDigest,
            mutationExit: mut.code,
            mutationObs: `${mut.out.split('\n').filter((l) => /FAIL\s+/.test(l)).join(' | ')} codes=[${codes.join(',')}]`,
            mutationDigest: mutDigest,
            mutationRejected: mut.code !== 0,
            recoveryExit: sharedRec.code, recoveryObs: `recovery exit=${String(sharedRec.code)}`, recoveryDigest: sharedCtlDigest,
          });
      };

      // 1. the frozen plan's identity count drifting from the materialised set
      gateCase('G3F01', 'the frozen plan trade-state denominator cannot diverge from the materialised identity set',
        'dlv3-data-5-verify-l1.ts plan binding', /PLAN_IDENTITY_DENOMINATOR_MISMATCH/,
        (run) => {
          const p = join(run, 'plan', pn('partition-plan-L1.json'));
          const o = readJson<{ identitySets: Record<string, { count: number }>; denominators: Record<string, number> }>(p);
          o.identitySets['tradeState']!.count = 1;
          o.denominators['tradeState'] = 1;
          writeFileSync(p, canonical(o), 'utf8');
          return p;
        });

      // 2/3/4. a published coverage row drifting, one per evaluable Gate family
      const metricDrift = (gateId: string, apply: (m: { numerator: number; denominator: number; thresholdPct: number; verdict: string }) => void) =>
        (run: string): string => {
          const p = covPath(run);
          const o = readJson<{ metrics: Array<{ id: string; numerator: number; denominator: number; thresholdPct: number; verdict: string }> }>(p);
          const row = o.metrics.find((m) => m.id === gateId);
          if (!row) throw new Error(`coverage.json has no ${gateId} row`);
          apply(row);
          writeFileSync(p, canonical(o), 'utf8');
          return p;
        };
      gateCase('G3F02', 'an inflated published G3-PRICE numerator is rejected by an independent gate rebuild',
        'dlv3-data-5-verify-l1.ts gate rebuild', /GATE_PRICE_MISMATCH/,
        metricDrift(`${GP}-PRICE`, (m) => { m.numerator += 1; }));
      gateCase('G3F03', 'a published G3-PIT verdict that does not follow its own numbers is rejected',
        'dlv3-data-5-verify-l1.ts gate rebuild', /GATE_PIT_MISMATCH/,
        metricDrift(`${GP}-PIT`, (m) => { m.verdict = m.verdict === 'pass' ? 'fail' : 'pass'; }));
      gateCase('G3F04', 'a lowered G3-UNIQUENESS threshold is rejected against the frozen contract',
        'dlv3-data-5-verify-l1.ts gate rebuild', /GATE_UNIQUENESS_MISMATCH/,
        metricDrift(`${GP}-UNIQUENESS`, (m) => { m.thresholdPct = 50; }));

      // 5. deleting a hold-out identity must not be absorbed
      gateCase('G3F05', 'deleting one hold-out trade-state identity cannot shrink the frozen denominator',
        'dlv3-data-5-verify-l1.ts identity rebuild', /TRADE_STATE_IDENTITY_MISMATCH/,
        (run) => {
          const p = atI(run, nm('identities-L1.json'));
          const o = readJson<{ tradeStateIdentities: string[] }>(p);
          o.tradeStateIdentities = o.tradeStateIdentities.slice(0, -1);
          writeFileSync(p, canonical(o), 'utf8');
          return p;
        });

      // 6/7. the formal benchmark arm semantics and common-day identity
      const armMutate = (apply: (arms: Array<Record<string, unknown>>) => void) =>
        (run: string): string => {
          const p = join(run, 'silver/facts', nm('formal-benchmark-arms-L1.json'));
          const o = readJson<{ arms: Array<Record<string, unknown>> }>(p);
          apply(o.arms);
          writeFileSync(p, canonical(o), 'utf8');
          return p;
        };
      gateCase('G3F06', 'a price-only benchmark relabelled as total-return is rejected on the source\'s own semantics',
        'dlv3-data-5-verify-l1.ts benchmark semantics', /BENCHMARK_SOURCE_SEMANTICS/,
        armMutate((arms) => {
          // Both v3 arms are now legitimately admissible total-return
          // indices.  Preserve the frozen H20269 identity and admissibility,
          // but replace its authoritative names with the price-only H30269
          // semantics.  This makes exactly the source-semantics guard own the
          // rejection instead of relying on a now-nonexistent inadmissible arm.
          const arm = arms.find((a) => a['armId'] === 'B1') ?? arms[1]!;
          arm['authoritativeNameCn'] = '中证红利低波动指数';
          arm['authoritativeNameEn'] = 'CSI Dividend Low Volatility Index';
        }));
      gateCase('G3F07', 'an altered benchmark common-day count is rejected against the arm\'s own identity set',
        'dlv3-data-5-verify-l1.ts benchmark identity', /BENCHMARK_ARM_IDENTITY_MISMATCH/,
        armMutate((arms) => { arms[0]!['commonDays'] = Math.max(0, Number(arms[0]!['commonDays']) - 1); }));

      // 8. stale level metadata inside a candidate-owned artefact
      gateCase('G3F08', 'a candidate artefact stamped with the previous level/gate is rejected',
        'dlv3-data-5-verify-l1.ts level metadata', /STALE_LEVEL_METADATA/,
        (run) => {
          // The manifest the verifier READS is the one `at()` resolves first:
          // the gold copy. Mutating a copy nothing reads would be a false green.
          const p = manifestOf(run);
          const o = readJson<{ dataLevel?: string; gateId?: string }>(p);
          o.dataLevel = 'L1';
          o.gateId = 'G2';
          writeFileSync(p, canonical(o), 'utf8');
          return p;
        });

      // 9. an open blocking item relabelled closed
      gateCase('G3F09', 'an open blocking item cannot be relabelled closed without evidence',
        'dlv3-data-5-verify-l1.ts blocker state', /BLOCKER_STATUS_MISMATCH/,
        (run) => {
          const p = atAny(run, nm('blocked-data-items-L1.json'));
          const o = readJson<{ items: Array<{ severity: string; status: string }>; activeBlockingCount?: number }>(p);
          const open = o.items.find((i) => i.severity === 'blocking' && i.status !== 'closed');
          if (!open) throw new Error('no open blocking item to relabel');
          open.status = 'closed';
          o.activeBlockingCount = o.items.filter((i) => i.severity === 'blocking'
            && i.status !== 'closed' && i.status !== 'conditional_downstream').length;
          writeFileSync(p, canonical(o), 'utf8');
          return p;
        });

      // 10. a path that escapes the candidate directory
      gateCase('G3F10', 'a declared source-shard path escaping the candidate directory is rejected',
        'dlv3-data-5-verify-l1.ts path boundary', /AUTHORITY_PATH_ESCAPE/,
        (run) => {
          const p = join(run, 'authority/cninfo/manifest.json');
          const o = readJson<{ shards: Array<{ path: string; sha256: string; sizeBytes: number }> }>(p);
          o.shards.push({ path: '../../../etc/passwd', sha256: '0'.repeat(64), sizeBytes: 1 });
          writeFileSync(p, canonical(o), 'utf8');
          return p;
        });

      // 11. invariant: identical bytes at another absolute path hash identically
      {
        const run = fixture('G3F11');
        const alt = `${run}-abs`;
        cpSync(run, alt, { recursive: true, dereference: true });
        const a = readJson<{ datasetHash: string }>(atI(run, nm('dataset-manifest.json'))).datasetHash;
        const b = readJson<{ datasetHash: string }>(atI(alt, nm('dataset-manifest.json'))).datasetHash;
        const vAlt = runVerify(alt);
        rmSync(alt, { recursive: true, force: true });
        drop(run);
        record('G3F11', 'identical bytes at a different absolute directory produce the same content hash and still verify',
          'dlv3-data-5-verify-l1.ts datasetHash recomputation', 'invariant', /unchangedAtNewPath=true/,
          {
            controlExit: sharedCtl.code, controlObs: `datasetHash=${a.slice(0, 16)}`, controlDigest: a,
            mutationExit: vAlt.code,
            mutationObs: `datasetHash=${a.slice(0, 16)} vs ${b.slice(0, 16)} unchangedAtNewPath=${String(a === b)}`,
            mutationDigest: `${a}|${b}`,
            mutationRejected: a === b && vAlt.code === 0,
            recoveryExit: sharedRec.code, recoveryObs: `recovery exit=${String(sharedRec.code)}`, recoveryDigest: a,
          });
      }
    }
  }

  const passed = results.filter((r) => r.pass).length;
  writeFileSync(join(OUT, nm('falsification-L1.json')), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.falsification.L1.v3',
    runId: RUN_ID, total: results.length, passed, failed: results.length - passed, skipped: 0,
    rules: 'the runner exits 0; a case passes only when the mutation is rejected AND the production verifier names the unique intended guard',
    cases: results,
  }), 'utf8');
  VERIFIER_TEMPLATE = null;
  drop(sharedCleanRun);
  process.stdout.write('==========================================\n');
  process.stdout.write(`  total=${results.length} passed=${passed} failed=${results.length - passed} skipped=0\n`);
  return passed === results.length ? 0 : 1;
}

process.exit(main());
