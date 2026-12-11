#!/usr/bin/env node
/**
 * DLV3-R6-01 — artifact identity verification, one shared contract.
 *
 * R5 defect: `verifyTree` (happy path) and `collectProblems` (negative path)
 * implemented DIFFERENT rules, and the count guard only checked "no required
 * artifact is missing". Setting `artifactCount` to 999 printed PASS and
 * exited zero.
 *
 * Both paths now call `validateArtifactSet` from the shared module. This file
 * adds no rules of its own.
 *
 * `--compose` performs a real staging -> final atomic rename in a mktemp
 * directory and runs the SAME validator on the final tree, then injects the
 * required mutations and requires the SAME validator to reject each one
 * through its intended guard. It never writes a `runs/P1-*` path.
 *
 * `--emit <path>` writes the structured artifact proof (G1-R6-03): current
 * exact-set result, post-rename exact-set result, run.json byte stability,
 * staging removal, and every mutation's real exit/guard/result.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  REQUIRED_ARTIFACTS, validateArtifactSet,
  type ArtifactValidation, type RunArtifactRecord,
} from '../../../src/research/dividend-low-vol-stock-v3/data/release-validators.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const RUNS_ROOT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs');
const HERE = dirname(fileURLToPath(import.meta.url));
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const DIR = arg('dir', join(RUNS_ROOT, RUN_ID || ''));
const COMPOSE = argv.includes('--compose');
const EMIT = arg('emit', '');

const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const shaFile = (p: string): string | null => (existsSync(p) ? sha256(readFileSync(p)) : null);
const sizeOf = (p: string): number | null => (existsSync(p) ? statSync(p).size : null);

const ACCESSORS = {
  exists: (p: string): boolean => existsSync(p),
  sha256: shaFile,
  size: sizeOf,
  resolveIn: (runRoot: string, rel: string): string | null => {
    const abs = resolve(runRoot, rel);
    const root = resolve(runRoot);
    return abs === root || abs.startsWith(root + '/') ? abs : null;
  },
  isAbsolutePath: isAbsolute,
  containsDotDot: (p: string): boolean => p.split('/').includes('..'),
};

/** The ONE contract check used by every path. */
function validate(runDir: string): ArtifactValidation {
  const run = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as RunArtifactRecord;
  return validateArtifactSet(run, runDir, ACCESSORS);
}

function report(label: string, v: ArtifactValidation): void {
  for (const [k, ok] of Object.entries(v.checks)) {
    process.stdout.write(`  ${ok ? 'PASS' : 'FAIL'}  ${label}: ${k}\n`);
  }
  process.stdout.write(`        declared=${v.declaredCount} required=${v.requiredCount} artifactCount=${String(v.observed.artifactCount)}` +
    ` missing=[${v.observed.missing.join(',')}] extra=[${v.observed.extra.join(',')}] duplicate=[${v.observed.duplicate.join(',')}]\n`);
  for (const p of v.problems) process.stdout.write(`        problem: ${p}\n`);
}

interface Mutation { id: string; fault: string; expect: RegExp; apply: (dir: string) => void }
const MUTATIONS: Mutation[] = [
  {
    id: 'AM-countMismatch', fault: 'artifactCount set to 999 while artifacts stay correct',
    expect: /artifactCount \(999\) !== artifacts\.length/,
    apply: (dir) => {
      const p = join(dir, 'run.json');
      const r = JSON.parse(readFileSync(p, 'utf8')) as { artifactCount: number };
      r.artifactCount = 999;
      writeFileSync(p, `${JSON.stringify(r, null, 2)}\n`, 'utf8');
    },
  },
  {
    id: 'AM-extraPath', fault: 'a real, correctly hashed EXTRA file added to both arrays',
    expect: /undeclared extra artifacts present|declared artifact set is not exactly equal/,
    apply: (dir) => {
      const p = join(dir, 'run.json');
      const r = JSON.parse(readFileSync(p, 'utf8')) as { artifacts: Array<{ path: string; sha256: string; sizeBytes: number }>; artifactHashes: typeof r.artifacts; artifactCount: number };
      const extra = join(dir, 'extra-artifact.json');
      writeFileSync(extra, '{"note":"a real file that is not part of the required set"}\n', 'utf8');
      const entry = { path: 'extra-artifact.json', sha256: shaFile(extra)!, sizeBytes: statSync(extra).size };
      r.artifacts.push(entry); r.artifactHashes.push(entry); r.artifactCount = r.artifacts.length;
      writeFileSync(p, `${JSON.stringify(r, null, 2)}\n`, 'utf8');
    },
  },
  {
    id: 'AM-duplicatePath', fault: 'a required path declared twice in both arrays',
    expect: /duplicate artifact paths/,
    apply: (dir) => {
      const p = join(dir, 'run.json');
      const r = JSON.parse(readFileSync(p, 'utf8')) as { artifacts: Array<{ path: string; sha256: string; sizeBytes: number }>; artifactHashes: typeof r.artifacts; artifactCount: number };
      const dup = r.artifacts[0]!;
      r.artifacts.push({ ...dup }); r.artifactHashes.push({ ...dup }); r.artifactCount = r.artifacts.length;
      writeFileSync(p, `${JSON.stringify(r, null, 2)}\n`, 'utf8');
    },
  },
  {
    id: 'AM-missingRequired', fault: 'a required artifact path removed',
    expect: /required artifacts not declared|not exactly equal/,
    apply: (dir) => {
      const p = join(dir, 'run.json');
      const r = JSON.parse(readFileSync(p, 'utf8')) as { artifacts: Array<{ path: string; sha256: string; sizeBytes: number }>; artifactHashes: typeof r.artifacts; artifactCount: number };
      r.artifacts = r.artifacts.filter((a) => a.path !== REQUIRED_ARTIFACTS[0]);
      r.artifactHashes = r.artifactHashes.filter((a) => a.path !== REQUIRED_ARTIFACTS[0]);
      r.artifactCount = r.artifacts.length;
      writeFileSync(p, `${JSON.stringify(r, null, 2)}\n`, 'utf8');
    },
  },
  {
    id: 'AM-hashDrift', fault: 'a declared sha256 no longer matches the bytes',
    expect: /size\/sha256/,
    apply: (dir) => {
      const p = join(dir, 'run.json');
      const r = JSON.parse(readFileSync(p, 'utf8')) as { artifacts: Array<{ sha256: string }>; artifactHashes: Array<{ sha256: string }> };
      r.artifacts[0]!.sha256 = 'f'.repeat(64);
      r.artifactHashes[0]!.sha256 = 'f'.repeat(64);
      writeFileSync(p, `${JSON.stringify(r, null, 2)}\n`, 'utf8');
    },
  },
  {
    id: 'AM-pathTraversal', fault: 'a path escaping the run root',
    expect: /absolute, escapes the run root/,
    apply: (dir) => {
      const p = join(dir, 'run.json');
      const r = JSON.parse(readFileSync(p, 'utf8')) as { artifacts: Array<{ path: string }>; artifactHashes: Array<{ path: string }> };
      r.artifacts[0]!.path = '../../etc/passwd'; r.artifactHashes[0]!.path = '../../etc/passwd';
      writeFileSync(p, `${JSON.stringify(r, null, 2)}\n`, 'utf8');
    },
  },
  {
    id: 'AM-stagingOnly', fault: 'a path repointed into a .staging-* directory',
    expect: /staging/i,
    apply: (dir) => {
      const p = join(dir, 'run.json');
      const r = JSON.parse(readFileSync(p, 'utf8')) as { artifacts: Array<{ path: string }>; artifactHashes: Array<{ path: string }> };
      const bad = `backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/.staging-${RUN_ID}/${r.artifacts[0]!.path}`;
      r.artifacts[0]!.path = bad; r.artifactHashes[0]!.path = bad;
      writeFileSync(p, `${JSON.stringify(r, null, 2)}\n`, 'utf8');
    },
  },
  {
    id: 'AM-arraysDiverge', fault: 'artifactHashes diverges from artifacts',
    expect: /not identical/,
    apply: (dir) => {
      const p = join(dir, 'run.json');
      const r = JSON.parse(readFileSync(p, 'utf8')) as { artifactHashes: Array<{ sha256: string }> };
      r.artifactHashes[0]!.sha256 = 'a'.repeat(64);
      writeFileSync(p, `${JSON.stringify(r, null, 2)}\n`, 'utf8');
    },
  },
];

function main(): number {
  if (argv.includes('--json')) {
    const v = validate(DIR);
    process.stdout.write(`${JSON.stringify({ dir: DIR, problems: v.problems, checks: v.checks, declaredCount: v.declaredCount, requiredCount: v.requiredCount, observed: v.observed }, null, 2)}\n`);
    return v.problems.length === 0 ? 0 : 1;
  }
  const proof: Record<string, unknown> = {
    schemaVersion: 'dividend_low_vol_stock_v3.artifact-path-proof.v1',
    runId: RUN_ID,
    source: 'dlv3-data-5-verify-artifacts.ts (production verifier, single shared validator)',
    requiredArtifacts: REQUIRED_ARTIFACTS,
  };
  let failures = 0;
  const fail = (m: string): void => { failures += 1; process.stdout.write(`  FAIL  ${m}\n`); };
  const pass = (m: string): void => { process.stdout.write(`  PASS  ${m}\n`); };

  process.stdout.write('DLV3-R6-01 artifact exact-set verification\n');
  process.stdout.write('===========================================\n');
  if (!existsSync(DIR)) { process.stderr.write(`  FAIL  run directory not found: ${DIR}\n`); return 2; }

  const current = validate(DIR);
  report('current tree', current);
  proof.currentTree = current;
  if (current.problems.length > 0) { for (const p of current.problems) fail(`current tree: ${p}`); }

  if (COMPOSE) {
    const tmp = mkdtempSync(join(tmpdir(), 'dlv3-r6-artifacts-'));
    try {
      const staging = join(tmp, 'runs', `.staging-${RUN_ID}`);
      const final = join(tmp, 'runs', RUN_ID ?? 'final');
      mkdirSync(staging, { recursive: true });
      cpSync(DIR, staging, { recursive: true });
      const before = readFileSync(join(staging, 'run.json'));
      renameSync(staging, final);
      const stagingGone = !existsSync(staging);
      const bytesStable = readFileSync(join(final, 'run.json')).equals(before);
      stagingGone ? pass('composition: staging directory removed by the atomic rename') : fail('composition: staging directory still present');
      bytesStable ? pass('composition: run.json bytes unchanged by the rename') : fail('composition: run.json bytes changed');
      const after = validate(final);
      report('after atomic rename', after);
      proof.afterAtomicRename = after;
      proof.runJsonBytesUnchanged = bytesStable;
      proof.stagingPathRemoved = stagingGone;
      if (after.problems.length > 0) { for (const p of after.problems) fail(`after rename: ${p}`); }

      const results: Array<Record<string, unknown>> = [];
      for (const m of MUTATIONS) {
        const dir = join(tmp, `mut-${m.id}`);
        cpSync(final, dir, { recursive: true });
        m.apply(dir);
        // Run the SAME validator through the SAME CLI, not a local shortcut.
        const out = join(tmp, `out-${m.id}.log`);
        const r = spawnSync('node', [TSX, join(HERE, 'dlv3-data-5-verify-artifacts.ts'), '--run-id', RUN_ID!, '--dir', dir], { encoding: 'utf8' });
        const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
        writeFileSync(out, text, 'utf8');
        const guard = m.expect.test(text);
        const rejected = r.status !== 0;
        const ok = rejected && guard;
        if (ok) pass(`${m.id}: rejected with the intended guard (${m.fault})`);
        else fail(`${m.id}: rejected=${rejected} guardMatched=${guard}`);
        process.stdout.write(`        exit=${r.status} expectedGuard=${m.expect} logSha256=${sha256(text).slice(0, 16)}…\n`);
        results.push({ id: m.id, fault: m.fault, exitCode: r.status, expectedGuard: String(m.expect), guardMatched: guard, rejected, logSha256: sha256(text), pass: ok });
        rmSync(dir, { recursive: true, force: true });
      }
      proof.mutations = results;
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }

  proof.overall = failures === 0 ? 'pass' : 'fail';
  if (EMIT) {
    mkdirSync(dirname(EMIT), { recursive: true });
    writeFileSync(EMIT, `${JSON.stringify(proof, null, 2)}\n`, 'utf8');
    process.stdout.write(`  wrote ${EMIT}\n`);
  }
  process.stdout.write('===========================================\n');
  process.stdout.write(failures === 0 ? 'PASS: artifact identity is an exact set and is publication stable\n' : `FAIL: ${failures} artifact-identity problem(s)\n`);
  return failures === 0 ? 0 : 1;
}

process.exit(main());
