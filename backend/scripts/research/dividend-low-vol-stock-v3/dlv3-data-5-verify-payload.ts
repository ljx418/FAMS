#!/usr/bin/env node
/**
 * DLV3-R6-02 — final READ-ONLY payload -> preflight -> readiness -> seal verifier.
 *
 * R5 defect: `payloadHash` appeared only in `payload-manifest.json` and
 * `release-metadata.json`. It was absent from `preflight-result.json` and
 * both readiness reviews, and no production verifier recomputed it. Codex
 * reproduced the consequence: append one byte to a payload file, update that
 * artifact's hash in `run.json`, and BOTH the artifact verifier and the
 * state-consistency verifier exited 0 — a final seal could place a preflight
 * report beside a DIFFERENT payload without proving the 25 checks evaluated
 * those bytes.
 *
 * This verifier closes that: it recomputes the payload manifest from the
 * staged bytes with the SAME canonical algorithm the builder used, and then
 * requires every downstream artefact to carry that exact hash.
 *
 * `--negative` runs the six required mutations against this same production
 * verifier, each requiring the intended guard.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load as loadYaml } from 'js-yaml';

import {
  PAYLOAD_EXCLUDED, computePayloadManifest, verifyPayloadBinding,
} from '../../../src/research/dividend-low-vol-stock-v3/data/release-validators.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const HERE = dirname(fileURLToPath(import.meta.url));
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const STAGED = arg('staged');
const NEGATIVE = argv.includes('--negative');
const EMIT = arg('emit', '');

const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const shaFile = (p: string): string => sha256(readFileSync(p));

/** Recompute the payload manifest from the staged bytes. */
function recompute(staged: string): ReturnType<typeof computePayloadManifest> {
  const files = readdirSync(staged)
    .filter((f) => !PAYLOAD_EXCLUDED.includes(f))
    .filter((f) => statSync(join(staged, f)).isFile())
    .map((f) => ({ path: f, sizeBytes: statSync(join(staged, f)).size, sha256: shaFile(join(staged, f)) }));
  const h = createHash('sha256');
  return computePayloadManifest({ runId: RUN_ID ?? '', files, excluded: PAYLOAD_EXCLUDED, hash: (s: string) => { h.update(s); return h.digest('hex'); } });
}

function readBindings(staged: string): Record<string, string | null> {
  const j = (p: string): Record<string, unknown> | null =>
    (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown> : null);
  const pf = j(join(staged, 'preflight-result.json'));
  const rel = j(join(staged, 'release-metadata.json'));
  const pk = j(join(staged, 'candidate-packet.json'));
  const ws = j(join(staged, 'workstream-proposal.json'));
  let cp: Record<string, unknown> | null = null;
  const cpPath = join(staged, 'checkpoint-proposal.md');
  if (existsSync(cpPath)) {
    const text = readFileSync(cpPath, 'utf8');
    const a = text.indexOf('```', text.indexOf('<!-- CURRENT_STATE:BEGIN -->'));
    const b = text.indexOf('```', a + 3);
    // Strip the ```yaml language marker exactly as the state verifier does;
    // leaving it in makes js-yaml reject the whole document.
    const body = text.slice(a + 3, b).replace(/^\s*yaml\s*\n/, '');
    try { cp = loadYaml(body) as Record<string, unknown>; } catch { cp = null; }
  }
  // The final READINESS_REVIEW is a markdown document; its payloadHash line is
  // read as a structured field rather than by substring presence elsewhere.
  const rr = j(join(staged, 'READINESS_REVIEW.json'));
  const md = existsSync(join(staged, 'READINESS_REVIEW.md')) ? readFileSync(join(staged, 'READINESS_REVIEW.md'), 'utf8') : '';
  const mdHash = /^- `?payloadHash`?:\s*`([0-9a-f]{64})`/m.exec(md)?.[1] ?? null;
  const str = (o: Record<string, unknown> | null, k: string): string | null =>
    o && typeof o[k] === 'string' ? o[k] as string : null;
  return {
    'preflight-result.json': str(pf, 'payloadHash'),
    'release-metadata.json': str(rel, 'payloadHash'),
    'candidate-packet.json': str(pk, 'payloadHash'),
    'workstream-proposal.json': str(ws, 'payloadHash'),
    'checkpoint-proposal.md': cp && typeof cp.payloadHash === 'string' ? cp.payloadHash as string : null,
    'READINESS_REVIEW.md': mdHash ?? (rr ? str(rr, 'payloadHash') : null),
  };
}

interface Mutation { id: string; fault: string; expect: RegExp; apply: (dir: string) => void }
const MUTATIONS: Mutation[] = [
  {
    // The exact Codex reproduction: change a payload byte AND update the run's
    // artifact hash/size, so the ARTIFACT verifier passes and only the payload
    // binding can catch it.
    id: 'PM-payloadByteDrift', fault: 'a payload byte changes and run.json artifact hash/size is updated to match',
    expect: /payloadHash drift|payload entry drifted/,
    apply: (dir) => {
      const target = join(dir, 'field-unit-audit.json');
      writeFileSync(target, `${readFileSync(target, 'utf8')} `, 'utf8');
      const rp = join(dir, 'run.json');
      const run = JSON.parse(readFileSync(rp, 'utf8')) as { artifacts: Array<{ path: string; sha256: string; sizeBytes: number }>; artifactHashes: typeof run.artifacts };
      const entry = run.artifacts.find((a) => a.path === 'field-unit-audit.json');
      if (entry) {
        entry.sha256 = shaFile(target); entry.sizeBytes = statSync(target).size;
        const other = run.artifactHashes.find((a) => a.path === 'field-unit-audit.json');
        if (other) { other.sha256 = entry.sha256; other.sizeBytes = entry.sizeBytes; }
      }
      writeFileSync(rp, `${JSON.stringify(run, null, 2)}\n`, 'utf8');
    },
  },
  {
    id: 'PM-manifestEntryRemoved', fault: 'an entry is deleted from the payload manifest',
    expect: /payload files present but absent from the manifest|payloadHash drift/,
    apply: (dir) => {
      const p = join(dir, 'payload-manifest.json');
      const m = JSON.parse(readFileSync(p, 'utf8')) as { files: unknown[]; payloadHash: string };
      m.files = m.files.slice(1);
      writeFileSync(p, `${JSON.stringify(m, null, 2)}\n`, 'utf8');
    },
  },
  {
    id: 'PM-undeclaredPayloadFile', fault: 'a new payload file appears that the manifest does not list',
    expect: /absent from the manifest/,
    apply: (dir) => { writeFileSync(join(dir, 'undeclared-payload.json'), '{"note":"an undeclared payload file"}\n', 'utf8'); },
  },
  {
    id: 'PM-preflightStale', fault: 'one byte of the preflight payloadHash is changed',
    expect: /preflight-result\.json payloadHash is stale/,
    apply: (dir) => {
      const p = join(dir, 'preflight-result.json');
      const o = JSON.parse(readFileSync(p, 'utf8')) as { payloadHash: string };
      o.payloadHash = `${o.payloadHash.slice(0, -1)}${o.payloadHash.endsWith('0') ? '1' : '0'}`;
      writeFileSync(p, `${JSON.stringify(o, null, 2)}\n`, 'utf8');
    },
  },
  {
    id: 'PM-readinessStale', fault: 'one byte of the READINESS_REVIEW payloadHash is changed',
    expect: /READINESS_REVIEW\.md payloadHash is stale/,
    apply: (dir) => {
      const p = join(dir, 'READINESS_REVIEW.md');
      const t = readFileSync(p, 'utf8').replace(/(`?-?`?payloadHash`?:\s*`)([0-9a-f]{64})/, (_m, a, h) => `${a}${h.slice(0, -1)}${h.endsWith('0') ? '1' : '0'}`);
      writeFileSync(p, t, 'utf8');
    },
  },
  {
    id: 'PM-staleBinding', fault: 'release metadata / packet / checkpoint / workstream carry a stale payloadHash',
    expect: /payloadHash is stale/,
    apply: (dir) => {
      for (const [f, k] of [['release-metadata.json', 'payloadHash'], ['candidate-packet.json', 'payloadHash'], ['workstream-proposal.json', 'payloadHash']] as const) {
        const p = join(dir, f);
        if (!existsSync(p)) continue;
        const o = JSON.parse(readFileSync(p, 'utf8')) as Record<string, string>;
        o[k] = 'deadbeef';
        writeFileSync(p, `${JSON.stringify(o, null, 2)}\n`, 'utf8');
      }
      const cp = join(dir, 'checkpoint-proposal.md');
      if (existsSync(cp)) {
        writeFileSync(cp, readFileSync(cp, 'utf8').replace(/^payloadHash: .*$/m, 'payloadHash: deadbeef'), 'utf8');
      }
    },
  },
];

function main(): number {
  process.stdout.write('DLV3-R6-02 payload binding verification\n');
  process.stdout.write('===========================================\n');
  process.stdout.write(`  runId=${RUN_ID}\n  staged=${STAGED}\n`);
  process.stdout.write('===========================================\n');
  if (!RUN_ID || !STAGED || !existsSync(STAGED)) {
    process.stderr.write('  FAIL  --run-id and an existing --staged are required\n');
    return 2;
  }

  const recomputed = recompute(STAGED);
  const manifestPath = join(STAGED, 'payload-manifest.json');
  const manifest = existsSync(manifestPath)
    ? JSON.parse(readFileSync(manifestPath, 'utf8')) as ReturnType<typeof computePayloadManifest> : null;
  const bindings = readBindings(STAGED);
  const res = verifyPayloadBinding({ runId: RUN_ID!, recomputed, manifest, bindings });

  for (const [k, ok] of Object.entries(res.checks)) {
    process.stdout.write(`  ${ok ? 'PASS' : 'FAIL'}  payload binding: ${k}\n`);
  }
  for (const [name, v] of Object.entries(bindings)) {
    process.stdout.write(`  ${v === recomputed.payloadHash ? 'PASS' : 'FAIL'}  binding ${name} -> ${v === null ? 'ABSENT' : String(v).slice(0, 16)}\n`);
  }
  for (const p of res.problems) process.stdout.write(`        problem: ${p}\n`);
  let failures = res.problems.length;

  const proof: Record<string, unknown> = {
    schemaVersion: 'dividend_low_vol_stock_v3.payload-binding-proof.v1',
    runId: RUN_ID,
    recomputedPayloadHash: recomputed.payloadHash,
    payloadFileCount: recomputed.files.length,
    bindings,
    checks: res.checks,
    problems: res.problems,
  };

  if (NEGATIVE) {
    const results: Array<Record<string, unknown>> = [];
    for (const m of MUTATIONS) {
      const dir = mkdtempSync(join(tmpdir(), `dlv3-r6-payload-${m.id}-`));
      try {
        cpSync(STAGED, join(dir, 'release'), { recursive: true });
        const target = join(dir, 'release');
        m.apply(target);
        const r = spawnSync('node', [TSX, join(HERE, 'dlv3-data-5-verify-payload.ts'), '--run-id', RUN_ID!, '--staged', target], { encoding: 'utf8' });
        const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
        const guard = m.expect.test(text);
        const rejected = r.status !== 0;
        const ok = rejected && guard;
        if (ok) failures += 0; else failures += 1;
        process.stdout.write(`  ${ok ? 'PASS' : 'FAIL'}  ${m.id}: ${m.fault}\n`);
        process.stdout.write(`        exit=${r.status} expectedGuard=${m.expect} guardMatched=${guard} logSha256=${sha256(text).slice(0, 16)}…\n`);
        results.push({ id: m.id, fault: m.fault, exitCode: r.status, expectedGuard: String(m.expect), guardMatched: guard, rejected, logSha256: sha256(text), pass: ok });
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
    proof.mutations = results;
  }

  proof.overall = failures === 0 ? 'pass' : 'fail';
  if (EMIT) {
    mkdirSync(dirname(EMIT), { recursive: true });
    writeFileSync(EMIT, `${JSON.stringify(proof, null, 2)}\n`, 'utf8');
    process.stdout.write(`  wrote ${EMIT}\n`);
  }
  process.stdout.write('===========================================\n');
  process.stdout.write(failures === 0
    ? 'PASS: the payload, the preflight, both readiness reviews and the release all bind the same payload hash\n'
    : `FAIL: ${failures} payload-binding problem(s)\n`);
  return failures === 0 ? 0 : 1;
}

process.exit(main());
