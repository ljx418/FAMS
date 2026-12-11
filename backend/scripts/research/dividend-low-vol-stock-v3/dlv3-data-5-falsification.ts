#!/usr/bin/env node
/**
 * DLV3-DATA-120 — F19..F26 as REAL production-entry-point negative tests.
 *
 * G1-R4-04: the previous F19-F26 were mostly helper-only — they recomputed a
 * boolean locally, read an existing happy-path report, or sliced an
 * in-memory array. Every test below instead:
 *
 *   1. builds a SANDBOX repository (read-only trees symlinked, mutable trees
 *      really copied) so nothing submitted is ever written;
 *   2. injects ONE specific fault into that sandbox;
 *   3. executes the REAL production CLI against the sandbox;
 *   4. records the command, the expected error, the real exit code and the
 *      SHA-256 of the captured log.
 *
 * No test passes by inspecting an existing happy-path report.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = join(HERE, '..', '..', '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}

const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const AUDIT_ROOT_F19 = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3');

const RUN_ID = arg('run-id');
/**
 * `--only F19,F26` runs a subset. The preflight orchestrator uses it to
 * re-probe individual contracts. A run with an unknown id FAILS rather than
 * silently running everything, so a typo can never look like a pass.
 */
const STAGED = arg('staged', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID || 'unknown'));
const ONLY = arg('only', '').split(',').map((s) => s.trim()).filter((s) => s !== '');
function selected(id: string): boolean { return ONLY.length === 0 || ONLY.includes(id); }
const LOG_DIR_LOCAL = arg('log-dir', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch-logs', RUN_ID || 'unknown', 'F19-F26'));

interface R {
  id: string; name: string; fixture: string; entryPoint: string; command: string;
  expectedCode: string | null; guardFired: boolean; exitCode: number | null;
  logSha256: string; observed: string; pass: boolean;
}
const results: R[] = [];
/**
 * Every sandbox this suite creates is registered and removed on exit. A
 * sandbox holds a full evidence tree; leaking eight of them per run filled
 * the temporary filesystem and made later cases fail for reasons unrelated to
 * what they were testing.
 */
const SANDBOXES: string[] = [];
process.on('exit', () => { for (const d of SANDBOXES) { try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } });
function rec(c: R): void { results.push(c); }

/** Sandbox: a repo-shaped tree where read-only inputs are symlinked. */
function sandbox(tag: string): { root: string; backend: string; scripts: string; runDir: string; evidence: string } {
  const root = mkdtempSync(join(tmpdir(), `dlv3-${tag}-`));
  SANDBOXES.push(root);
  const backend = join(root, 'repo', 'backend');
  mkdirSync(backend, { recursive: true });
  // node_modules is shared, not copied: it is not under test.
  symlinkSync(join(BACKEND_ROOT, 'node_modules'), join(backend, 'node_modules'), 'dir');
  for (const f of ['package.json', 'tsconfig.json', 'tsconfig.dlv3-scripts.json']) {
    cpSync(join(BACKEND_ROOT, f), join(backend, f));
  }
  // Code trees MUST be copied, not linked: a script resolves BACKEND_ROOT
  // from its own module URL, and a symlinked `src`/`scripts` would resolve
  // through to the REAL backend, silently defeating the sandbox (a mutated
  // data file would then be invisible to the CLI under test).
  for (const d of ['scripts', 'src']) {
    cpSync(join(BACKEND_ROOT, d), join(backend, d), { recursive: true, dereference: true });
  }
  // Copy ONLY the schema and migrations. Copying the whole prisma directory
  // drags in prisma/dev.db (multi-gigabyte) and filled the temp filesystem on
  // every case; nothing under test reads the development database.
  mkdirSync(join(backend, 'prisma'), { recursive: true });
  cpSync(join(BACKEND_ROOT, 'prisma/schema.prisma'), join(backend, 'prisma/schema.prisma'));
  if (existsSync(join(BACKEND_ROOT, 'prisma/manual-migrations'))) {
    cpSync(join(BACKEND_ROOT, 'prisma/manual-migrations'), join(backend, 'prisma/manual-migrations'), { recursive: true, dereference: true });
  }

  const evidence = join(backend, 'data/research/dividend-low-vol-stock-v3/provider-evidence');
  mkdirSync(join(evidence, '..'), { recursive: true });
  cpSync(join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence'), evidence, {
    recursive: true,
    // The 158 announcement PDFs are large and are never mutated by any case
    // (every fault is injected into JSON or markdown). They are LINKED, not
    // copied: dereferencing them cost ~101 MB per sandbox per copy.
    filter: (src) => !src.endsWith('.pdf'),
  });
  const srcPdfs = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence/primary-filings');
  const dstPdfs = join(evidence, 'primary-filings');
  mkdirSync(dstPdfs, { recursive: true });
  for (const name of readdirSync(srcPdfs)) {
    if (name.endsWith('.pdf')) symlinkSync(join(srcPdfs, name), join(dstPdfs, name), 'file');
  }
  // Snapshots are large and read-only for these tests: link them.
  // Link the snapshots IN: create the parent, not the link target itself.
  const snapGrandParent = join(backend, 'data/research/dividend-low-vol-stock-v3');
  mkdirSync(snapGrandParent, { recursive: true });
  symlinkSync(
    join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/snapshots'),
    join(snapGrandParent, 'snapshots'),
    'dir',
  );
  // The run under test is the STAGED release when one is supplied; before
  // publication the final run path deliberately does not exist yet.
  // The sample file and the RUN-OWNED NORMALIZED CORPUS are real inputs to
  // normalization and freeze. A sandbox that omits them makes those CLIs fail
  // with ENOENT/CorpusError, which would let a fault test pass for the wrong
  // reason. Snapshots stay linked (large, and never mutated by these cases).
  const dataRoot = join(backend, 'data/research/dividend-low-vol-stock-v3');
  mkdirSync(dataRoot, { recursive: true });
  cpSync(join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/sample'), join(dataRoot, 'sample'), { recursive: true, dereference: true });
  // Copy ONLY the run-owned corpus of the run under test. Copying the whole
  // `normalized/runs` tree (31 historical runs, 1.1 GB) for every case
  // exhausted host memory and aborted the suite mid-run. The sandbox needs
  // this run's corpus; it has no business seeing the others.
  const srcNorm = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/normalized/runs', RUN_ID ?? '');
  if (existsSync(srcNorm)) {
    mkdirSync(join(dataRoot, 'normalized', 'runs'), { recursive: true });
    cpSync(srcNorm, join(dataRoot, 'normalized', 'runs', RUN_ID!), { recursive: true, dereference: true });
  }

  const srcRun = existsSync(STAGED) ? STAGED : join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID ?? '');
  const runDir = join(backend, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID ?? 'unknown');
  mkdirSync(join(runDir, '..'), { recursive: true });
  if (!existsSync(srcRun)) {
    throw new Error(`sandbox: neither staged release ${STAGED} nor run ${srcRun} exists`);
  }
  cpSync(srcRun, runDir, { recursive: true });
  for (const f of ['active-entrypoint-audit.json', 'data-semantics-falsification.json']) {
    const src = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3', f);
    if (existsSync(src)) cpSync(src, join(backend, 'data/gpt-audit/dividend-low-vol-stock-v3', f));
  }
  return { root, backend, scripts: join(backend, 'scripts/research/dividend-low-vol-stock-v3'), runDir, evidence };
}

/**
 * Ensure the PDF links exist in a copied evidence tree, WITHOUT copying their
 * content. Idempotent: cpSync preserves symlinks, so a link that is already
 * there is left alone rather than raising EEXIST.
 */
function linkPdfs(src: string, dst: string): void {
  const srcPdfs = join(src, 'primary-filings');
  const dstPdfs = join(dst, 'primary-filings');
  if (!existsSync(srcPdfs)) return;
  mkdirSync(dstPdfs, { recursive: true });
  for (const name of readdirSync(srcPdfs)) {
    if (!name.endsWith('.pdf')) continue;
    const target = join(dstPdfs, name);
    if (existsSync(target)) continue;
    symlinkSync(join(srcPdfs, name), target, 'file');
  }
}

/** Execute a REAL CLI from the sandbox backend and capture its log digest. */
function runCli(sb: { scripts: string }, script: string, args: string[], tag: string): { exitCode: number | null; out: string; sha: string } {
  mkdirSync(LOG_DIR_LOCAL, { recursive: true });
  const r = spawnSync('node', [TSX, join(sb.scripts, script), ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const out = `--- ${script} ${args.join(' ')}\n--- stdout ---\n${r.stdout ?? ''}\n--- stderr ---\n${r.stderr ?? ''}\n`;
  writeFileSync(join(LOG_DIR_LOCAL, `${tag}.log`), out, 'utf8');
  return { exitCode: r.status, out, sha: createHash('sha256').update(out).digest('hex') };
}

const writeJson = (p: string, v: unknown): void => writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`, 'utf8');
const mutateOneByte = (p: string): void => {
  const b = Buffer.from(readFileSync(p));
  const i = Math.min(200, b.length - 1);
  b[i] = b[i]! === 0x41 ? 0x42 : 0x41;
  writeFileSync(p, b);
};

// ===========================================================================
// F19 — unpinned / mis-hashed / absent evidence on a verified field
// ===========================================================================
if (selected('F19')) {
  const sb = sandbox('f19');
  const lock = join(sb.runDir, 'semantic-lock.json');
  const emptyLock = join(sb.runDir, 'semantic-lock-empty.json');
  const l1 = JSON.parse(readFileSync(lock, 'utf8')) as { registry: Record<string, { evidenceRefs: Array<{ sha256: string; path: string }> }> };
  l1.registry.roeAvg!.evidenceRefs[0]!.sha256 = '';
  writeJson(emptyLock, l1);
  const v1 = runCli(sb, 'dlv3-data-5-verify-semantic-lock.ts', ['--run-id', RUN_ID!, '--lock', emptyLock], 'F19-empty-sha');
  const caughtEmpty = v1.exitCode !== 0 && /not pinned|no evidence reference is unpinned/.test(v1.out);

  const badLock = join(sb.runDir, 'semantic-lock-badsha.json');
  const l2 = JSON.parse(readFileSync(lock, 'utf8')) as { registry: Record<string, { evidenceRefs: Array<{ sha256: string; path: string }> }> };
  l2.registry.roeAvg!.evidenceRefs[0]!.sha256 = 'f'.repeat(64);
  writeJson(badLock, l2);
  const v2 = runCli(sb, 'dlv3-data-5-verify-semantic-lock.ts', ['--run-id', RUN_ID!, '--lock', badLock], 'F19-bad-sha');
  const caughtBad = v2.exitCode !== 0 && /hash drift|hashes as recorded/.test(v2.out);

  const missLock = join(sb.runDir, 'semantic-lock-missing.json');
  const l3 = JSON.parse(readFileSync(lock, 'utf8')) as { registry: Record<string, { evidenceRefs: Array<{ sha256: string; path: string }> }> };
  l3.registry.roeAvg!.evidenceRefs[0]!.path = 'backend/data/gpt-audit/does/not/exist.md';
  writeJson(missLock, l3);
  const v3 = runCli(sb, 'dlv3-data-5-verify-semantic-lock.ts', ['--run-id', RUN_ID!, '--lock', missLock], 'F19-missing');
  const caughtMissing = v3.exitCode !== 0 && /missing artifact|hashes as recorded/.test(v3.out);

  const ok = caughtEmpty && caughtBad && caughtMissing;
  rec({
    id: 'F19', name: 'semantic-lock verifier rejects empty, wrong and missing evidence digests on a verified field',
    fixture: 'three sandboxed semantic-lock variants: empty sha256 / wrong sha256 / missing artifact',
    entryPoint: 'dlv3-data-5-verify-semantic-lock.ts (production CLI)',
    command: `--run-id ${RUN_ID} --lock <sandbox lock>`,
    expectedCode: 'not pinned / hash drift / missing artifact',
    guardFired: ok, exitCode: v1.exitCode, logSha256: v1.sha,
    observed: `empty=${caughtEmpty}(exit ${v1.exitCode}) bad=${caughtBad}(exit ${v2.exitCode}) missing=${caughtMissing}(exit ${v3.exitCode})`,
    pass: ok,
  });
}

// ===========================================================================
// F20 — npMargin declared in percentage points must fail the real cross-check
// ===========================================================================
if (selected('F20')) {
  const sb = sandbox('f20');
  const pf = join(sb.evidence, 'primary-filings/primary-filings.json');
  const pfObj = JSON.parse(readFileSync(pf, 'utf8')) as { records: Array<{ parsed: { revenue: number[] | null } }> };
  for (const r of pfObj.records) if (r.parsed.revenue) r.parsed.revenue = r.parsed.revenue.map((v) => v / 100);
  writeJson(pf, pfObj);
  const out = join(sb.runDir, 'unit-crosscheck.json');
  const cc = runCli(sb, 'dlv3-data-5-unit-crosscheck.ts', ['--run-id', RUN_ID!, '--out', out], 'F20-crosscheck');
  const pass = cc.exitCode !== 0 && /npMargin/.test(cc.out);
  rec({
    id: 'F20', name: 'npMargin read as percentage points fails the real cross-check and therefore the lock',
    fixture: 'filing revenue divided by 100 -> derived ratio 100x too large (percentage-point misreading)',
    entryPoint: 'dlv3-data-5-unit-crosscheck.ts (production CLI)',
    command: `--run-id ${RUN_ID} --out <sandbox path>`,
    expectedCode: 'npMargin NOT_PROVEN / overall NOT_ALL_PROVEN',
    guardFired: pass, exitCode: cc.exitCode, logSha256: cc.sha,
    observed: `crosscheck exit=${cc.exitCode}`,
    pass,
  });
}

// ===========================================================================
// F21 — the wrong ROE candidate scale must fail the real cross-check
// ===========================================================================
if (selected('F21')) {
  const sb = sandbox('f21');
  const pf = join(sb.evidence, 'primary-filings/primary-filings.json');
  const pfObj = JSON.parse(readFileSync(pf, 'utf8')) as { records: Array<{ parsed: Record<string, number[] | null> }> };
  for (const r of pfObj.records) {
    const np = r.parsed.netProfitAttributable;
    if (np) r.parsed.netProfitAttributable = np.map((v) => v * 100);
  }
  writeJson(pf, pfObj);
  const out = join(sb.runDir, 'unit-crosscheck.json');
  const cc = runCli(sb, 'dlv3-data-5-unit-crosscheck.ts', ['--run-id', RUN_ID!, '--out', out], 'F21-crosscheck');
  const pass = cc.exitCode !== 0 && /roeAvg/.test(cc.out);
  rec({
    id: 'F21', name: 'the wrong ROE candidate scale fails the real cross-check and therefore the lock',
    fixture: 'filing parent-attributable profit multiplied by 100 (the raw*100 misreading)',
    entryPoint: 'dlv3-data-5-unit-crosscheck.ts (production CLI)',
    command: `--run-id ${RUN_ID} --out <sandbox path>`,
    expectedCode: 'roeAvg NOT_PROVEN / overall NOT_ALL_PROVEN',
    guardFired: pass, exitCode: cc.exitCode, logSha256: cc.sha,
    observed: `crosscheck exit=${cc.exitCode}`,
    pass,
  });
}

// ===========================================================================
// F22 — one evidence byte in three different artifacts must break the lineage
// ===========================================================================
if (selected('F22')) {
  const sb = sandbox('f22');
  // (a) provider document
  const doc = join(sb.evidence, `baostock/98cb65162c2c7dba63d80292f40759a617630b4e/pythonAPI.md`);
  const lock = join(sb.runDir, 'semantic-lock.json');
  const vBefore = runCli(sb, 'dlv3-data-5-verify-semantic-lock.ts', ['--run-id', RUN_ID!, '--lock', lock], 'F22-before');
  const okBefore = vBefore.exitCode === 0;
  mutateOneByte(doc);
  const vAfter = runCli(sb, 'dlv3-data-5-verify-semantic-lock.ts', ['--run-id', RUN_ID!, '--lock', lock], 'F22-doc');
  const docBroken = vAfter.exitCode !== 0;
  // freeze must then refuse to re-freeze the mutated evidence tree.
  const frozen = runCli(sb, 'dlv3-data-2-freeze.ts', ['--run-id', RUN_ID!, '--semantic-lock', lock], 'F22-freeze');
  const freezeRefused = frozen.exitCode !== 0;
  rec({
    id: 'F22', name: 'one byte of the provider document breaks the frozen lineage and freeze refuses',
    fixture: 'single byte of pythonAPI.md mutated in the sandbox',
    entryPoint: 'dlv3-data-5-verify-semantic-lock.ts then dlv3-data-2-freeze.ts (production CLIs)',
    command: `--run-id ${RUN_ID}`,
    expectedCode: 'hash drift / REFUSED',
    guardFired: okBefore && docBroken && freezeRefused, exitCode: vAfter.exitCode, logSha256: vAfter.sha,
    observed: `before=${vBefore.exitCode} afterDocByte=${vAfter.exitCode} freeze=${frozen.exitCode} (all: 0 / non-0 / non-0)`,
    pass: okBefore && docBroken && freezeRefused,
  });
}

// ===========================================================================
// F23 — evidence citing the wrong payload column must fail the alignment CLI
// ===========================================================================
if (selected('F23')) {
  const sb = sandbox('f23');
  const lock = join(sb.runDir, 'semantic-lock.json');
  const l = JSON.parse(readFileSync(lock, 'utf8')) as { registry: Record<string, { evidenceRefs: Array<{ evidenceId: string; supports: string }> }> };
  // Point the alignment-bearing evidence at the wrong column.
  l.registry.netProfit!.evidenceRefs[1]!.supports = 'rows[0] at fields.indexOf("totalShare") == 17170411366.00';
  writeJson(lock, l);
  const v = runCli(sb, 'dlv3-data-5-verify-semantic-lock.ts', ['--run-id', RUN_ID!, '--lock', lock], 'F23-alignment');
  // The semantic content hash must move when only the citation text changes.
    const pass = v.exitCode !== 0 && /semanticContentHash/.test(v.out);
  rec({
    id: 'F23', name: 'a wrong-column citation changes the semantic content hash and the verifier rejects it',
    fixture: 'evidence citation repointed from netProfit to totalShare',
    entryPoint: 'dlv3-data-5-verify-semantic-lock.ts (production CLI)',
    command: `--run-id ${RUN_ID} --lock <sandbox lock>`,
    expectedCode: 'semanticContentHash mismatch',
    guardFired: pass, exitCode: v.exitCode, logSha256: v.sha,
    observed: `verifier exit=${v.exitCode}`,
    pass,
  });
}

// ===========================================================================
// F24 — an official alias pointing at a superseded/untyped script must fail
// ===========================================================================
if (selected('F24')) {
  const sb = sandbox('f24');
  const pkg = join(sb.backend, 'package.json');
  const p = JSON.parse(readFileSync(pkg, 'utf8')) as { scripts: Record<string, string> };
  p.scripts['test:dividend-low-vol-stock-v3-falsification'] =
    'node node_modules/tsx/dist/cli.mjs scripts/research/dividend-low-vol-stock-v3/dlv3-data-2-falsification.ts';
  writeJson(pkg, p);
  const audit = runCli(sb, 'dlv3-data-4-entrypoint-audit.ts', [], 'F24-alias-injection');
  const pass = audit.exitCode !== 0 && /SUPERSEDED|EXCLUDED|NOT covered/.test(audit.out);
  rec({
    id: 'F24', name: 'the entry-point audit rejects an official alias that reaches a superseded or untypechecked script',
    fixture: 'a live alias repointed at the superseded dlv3-data-2-falsification.ts',
    entryPoint: 'dlv3-data-4-entrypoint-audit.ts (production CLI, real npm alias resolution)',
    command: '(no args)',
    expectedCode: 'SUPERSEDED / NOT covered',
    guardFired: pass, exitCode: audit.exitCode, logSha256: audit.sha,
    observed: `audit exit=${audit.exitCode}`,
    pass,
  });
}

// ===========================================================================
// F25 — deleting an expected primary source must NOT shrink the denominator
// ===========================================================================
if (selected('F25')) {
  const sb = sandbox('f25');
  const pf = join(sb.evidence, 'primary-filings/primary-filings.json');
  const pfObj = JSON.parse(readFileSync(pf, 'utf8')) as { records: Array<{ symbol: string; fiscalYear: number }> };
  const victim = pfObj.records[0]!;
  const victimIdentity = `${victim.symbol}|${victim.fiscalYear}`;

  // Control: with COMPLETE input the production cross-check passes.
  const controlOut = join(sb.runDir, 'unit-crosscheck-control.json');
  const control = runCli(sb, 'dlv3-data-5-unit-crosscheck.ts', ['--run-id', RUN_ID!, '--out', controlOut], 'F25-control');
  const controlResult = JSON.parse(readFileSync(controlOut, 'utf8')) as {
    overall: string;
    auditUniverse: { expectedCount: number; observedCount: number; missingCount: number; complete: boolean };
    roeAvg: { denominator: number }; npMargin: { denominator: number };
  };

  // Fault: remove exactly ONE expected source.
  pfObj.records = pfObj.records.slice(1);
  writeJson(pf, pfObj);
  const out = join(sb.runDir, 'unit-crosscheck.json');
  const cc = runCli(sb, 'dlv3-data-5-unit-crosscheck.ts', ['--run-id', RUN_ID!, '--out', out], 'F25-crosscheck');
  const result = JSON.parse(readFileSync(out, 'utf8')) as {
    overall: string; failures: string[];
    auditUniverse: { expectedCount: number; observedCount: number; missingCount: number; missingIdentities: string[]; complete: boolean };
    roeAvg: { denominator: number; expectedCount: number; observedCount: number; missingCount: number };
    npMargin: { denominator: number; expectedCount: number; observedCount: number; missingCount: number };
  };

  const u = result.auditUniverse;
  const c1_controlPasses = control.exitCode === 0 && controlResult.auditUniverse.complete
    && controlResult.auditUniverse.expectedCount === 158;
  const c2_denominatorHeld = result.roeAvg.denominator === controlResult.roeAvg.denominator
    && result.npMargin.denominator === controlResult.npMargin.denominator;
  const c3_expectedHeld = u.expectedCount === controlResult.auditUniverse.expectedCount
    && u.expectedCount === result.roeAvg.expectedCount;
  const c4_observedDropped = u.observedCount === controlResult.auditUniverse.observedCount - 1;
  const c5_missingExact = u.missingCount === 1 && u.missingIdentities.length === 1
    && u.missingIdentities[0] === victimIdentity;
  const c6_cliFailed = cc.exitCode !== 0;
  // The failure must come from the missing-evidence guard specifically, not
  // from an unrelated threshold that happened to trip at the same time.
  const c7_correctGuard = result.failures.some((f) => /primary evidence is incomplete/.test(f))
    && result.overall === 'NOT_ALL_PROVEN';
  // Nothing downstream may be bound: the semantic lock must refuse too.
  const lock = runCli(sb, 'dlv3-data-5-semantic-lock.ts', ['--run-id', RUN_ID!, '--out-dir', sb.runDir], 'F25-semantic-lock');
  const c8_lockRefused = lock.exitCode !== 0;

  // Recovery control: restoring the complete input makes the SAME production
  // entry point pass again, proving the guard is not simply always-on.
  pfObj.records = [victim, ...pfObj.records];
  writeJson(pf, pfObj);
  const restoreOut = join(sb.runDir, 'unit-crosscheck-restored.json');
  const restored = runCli(sb, 'dlv3-data-5-unit-crosscheck.ts', ['--run-id', RUN_ID!, '--out', restoreOut], 'F25-restored');
  const restoredResult = JSON.parse(readFileSync(restoreOut, 'utf8')) as {
    overall: string; auditUniverse: { missingCount: number; complete: boolean };
  };
  const c9_recovered = restored.exitCode === 0 && restoredResult.auditUniverse.missingCount === 0
    && restoredResult.auditUniverse.complete && restoredResult.overall === 'both_core_ratio_scales_PROVEN';

  const clauses = { c1_controlPasses, c2_denominatorHeld, c3_expectedHeld, c4_observedDropped, c5_missingExact, c6_cliFailed, c7_correctGuard, c8_lockRefused, c9_recovered };
  const pass = Object.values(clauses).every(Boolean);
  rec({
    id: 'F25', name: 'deleting one expected primary source keeps the audit denominator, records the missing identity and fails closed',
    fixture: `removed ${victimIdentity} from primary-filings.json in a sandbox; restored afterwards`,
    entryPoint: 'dlv3-data-5-unit-crosscheck.ts then dlv3-data-5-semantic-lock.ts (production CLIs)',
    command: `--run-id ${RUN_ID} --out <sandbox path>`,
    expectedCode: 'primary evidence is incomplete / NOT_ALL_PROVEN',
    guardFired: pass, exitCode: cc.exitCode, logSha256: cc.sha,
    observed:
      `control expected=${controlResult.auditUniverse.expectedCount} exit=${control.exitCode}; ` +
      `after removal expected=${u.expectedCount} observed=${u.observedCount} missing=${u.missingCount}` +
      ` identity=${JSON.stringify(u.missingIdentities)}; roeAvg denominator ${controlResult.roeAvg.denominator}->${result.roeAvg.denominator}` +
      ` (held=${c2_denominatorHeld}); crosscheck exit=${cc.exitCode}; semantic-lock exit=${lock.exitCode}` +
      `; restored exit=${restored.exitCode} missing=${restoredResult.auditUniverse.missingCount}`,
    pass,
  });
}


// ===========================================================================
// F26 — the production hasher is location independent AND byte sensitive
// ===========================================================================
if (selected('F26')) {
  const sb = sandbox('f26');
  const relocated = mkdtempSync(join(tmpdir(), 'dlv3-f26-relocated-'));
  cpSync(sb.evidence, join(relocated, 'provider-evidence'), { recursive: true, dereference: false });
  linkPdfs(sb.evidence, join(relocated, 'provider-evidence'));
  const relocatedManifest = join(relocated, 'provider-evidence/primary-filings/raw-evidence-manifest.json');

  const original = runCli(sb, 'dlv3-data-5-raw-evidence.ts', [
    '--evidence-root', sb.evidence,
    '--out', join(relocated, 'original-manifest.json'),
  ], 'F26-original');
  const moved = runCli(sb, 'dlv3-data-5-raw-evidence.ts', [
    '--evidence-root', join(relocated, 'provider-evidence'),
    '--out', relocatedManifest,
  ], 'F26-relocated');

  const hOrig = (JSON.parse(readFileSync(join(relocated, 'original-manifest.json'), 'utf8')) as { contentHash: string }).contentHash;
  const hMoved = (JSON.parse(readFileSync(relocatedManifest, 'utf8')) as { contentHash: string }).contentHash;

  // Same bytes, different absolute directory -> identical content hash.
  const locationIndependent = original.exitCode === 0 && moved.exitCode === 0 && hOrig === hMoved;

  // One byte of one document in the relocated copy -> hash MUST move.
  const mutatedRoot = mkdtempSync(join(tmpdir(), 'dlv3-f26-mutated-'));
  cpSync(sb.evidence, join(mutatedRoot, 'provider-evidence'), { recursive: true, dereference: false });
  linkPdfs(sb.evidence, join(mutatedRoot, 'provider-evidence'));
  const mutatedDoc = join(mutatedRoot, 'provider-evidence/baostock/98cb65162c2c7dba63d80292f40759a617630b4e/pythonAPI.md');
  mutateOneByte(mutatedDoc);
  const mutatedManifest = join(mutatedRoot, 'mutated-manifest.json');
  const mutated = runCli(sb, 'dlv3-data-5-raw-evidence.ts', [
    '--evidence-root', join(mutatedRoot, 'provider-evidence'),
    '--out', mutatedManifest,
  ], 'F26-mutated');
  const hMutated = (JSON.parse(readFileSync(mutatedManifest, 'utf8')) as { contentHash: string }).contentHash;
  const byteSensitive = hMutated !== hOrig;

  const pass = locationIndependent && byteSensitive;
  rec({
    id: 'F26', name: 'the production evidence hasher is location independent and sensitive to a single byte',
    fixture: 'evidence tree copied to two different absolute directories, then one document byte mutated',
    entryPoint: 'dlv3-data-5-raw-evidence.ts --evidence-root (production CLI)',
    command: `--evidence-root <dir> --out <path>`,
    expectedCode: null,
    guardFired: pass, exitCode: mutated.exitCode, logSha256: mutated.sha,
    observed: `original=${hOrig.slice(0, 16)} relocated=${hMoved.slice(0, 16)} (equal=${hOrig === hMoved}); mutated=${hMutated.slice(0, 16)} (differs=${hMutated !== hOrig})`,
    pass,
  });
}

const ALL_IDS = ['F19', 'F20', 'F21', 'F22', 'F23', 'F24', 'F25', 'F26'];
const unknown = ONLY.filter((id) => !ALL_IDS.includes(id));
const required = ONLY.length === 0 ? ALL_IDS : ONLY;
const missing = required.filter((id) => !results.some((r) => r.id === id));
if (unknown.length > 0) {
  process.stderr.write(`  FAIL  --only names unknown case id(s): ${unknown.join(', ')}\n`);
}
const passed = results.filter((r) => r.pass).length;

process.stdout.write('DLV3-DATA-120 data-semantics falsification (F19-F26, production entry points)\n');
process.stdout.write('==============================================================\n');
for (const r of results) {
  process.stdout.write(`  ${r.pass ? 'PASS' : 'FAIL'}  ${r.id} ${r.name}\n`);
  process.stdout.write(`        entryPoint=${r.entryPoint}\n`);
  process.stdout.write(`        command=${r.command}\n`);
  process.stdout.write(`        fixture=${r.fixture}\n`);
  process.stdout.write(`        expected=${r.expectedCode}\n`);
  process.stdout.write(`        guardFired=${r.guardFired} exit=${r.exitCode ?? 'n/a'} logSha256=${r.logSha256.slice(0, 16)}…\n`);
  process.stdout.write(`        observed=${r.observed}\n`);
}
process.stdout.write('==============================================================\n');
process.stdout.write(`  total=${results.length} passed=${passed} failed=${results.length - passed}\n`);
process.stdout.write(`  requiredPresent=${missing.length === 0} skipped=0\n`);
const outPath = arg('out', join(AUDIT_ROOT_F19, 'data-semantics-falsification.json'));
writeFileSync(outPath, `${JSON.stringify({
  schemaVersion: 'dividend_low_vol_stock_v3.data-semantics-falsification.v2',
  runId: RUN_ID, total: results.length, passed, failed: results.length - passed,
  requiredPresent: missing.length === 0, skipped: 0, checks: results,
}, null, 2)}\n`, 'utf8');
process.stdout.write(`  wrote ${outPath}\n`);
process.stdout.write(passed === results.length && missing.length === 0 && unknown.length === 0
  ? 'PASS: every data-semantics falsification drives a real production CLI\n'
  : 'FAIL: data-semantics falsification suite\n');
process.exit(passed === results.length && missing.length === 0 && unknown.length === 0 ? 0 : 1);
