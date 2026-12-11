/**
 * DLV3-206-G4-R1 — the shared helper of the falsification matrix.
 *
 * It copies the candidate tree, optionally mutates the copy, runs the PRODUCTION
 * independent verifier on it and reports the guard codes it produced. The
 * harness derives `rejected` and `stateChanged` from this evidence; a case may
 * not assert them.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

const BACKEND_ROOT = resolve(join(dirname(new URL(import.meta.url).pathname), '..', '..', '..'));
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const VERIFIER = join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-verify.ts');

export interface HelperOutcome {
  digest: string;
  inputDigest: string;
  errorCode?: string;
  detail: string;
}

const sha256Of = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');

/** Copy a tree and seal the copy, so a byte-level mutation is observable. */
export function copyAndSeal(src: string): { dir: string; seal: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'dlv3-g4f-verify-'));
  cpSync(src, dir, { recursive: true, dereference: true });
  const seal = (): void => {
    const files: string[] = [];
    const walk = (d: string): void => {
      for (const n of readdirSync(d).sort()) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else files.push(relative(dir, p).split(/[\\/]/).join('/'));
      }
    };
    walk(dir);
    const sealed = files.filter((f) => f !== 'SHA256SUMS').sort();
    writeFileSync(join(dir, 'SHA256SUMS'), `${sealed.map((f) => `${sha256Of(readFileSync(join(dir, f)))}  ${f}`).join('\n')}\n`, 'utf8');
  };
  seal();
  return { dir, seal };
}

/**
 * Run the production independent verifier on a COPY of the candidate.
 *
 * `mutate` changes the copy; `expect` lists the guard codes the case claims.
 * The returned `errorCode` is the first EXPECTED code the verifier produced, so
 * a generic seal drift can never stand in for the semantic guard the case
 * targets.
 */
export function runVerifierOnCandidate(
  candidate: string,
  upstream: string,
  mode: 'full' | 'seal',
  expect: string[],
  mutate?: (dir: string) => void,
): HelperOutcome {
  const { dir } = copyAndSeal(candidate);
  try {
    if (mutate) mutate(dir);
    const r = spawnSync('node', [TSX, VERIFIER, '--dir', dir, '--upstream', upstream, '--mode', mode], {
      cwd: BACKEND_ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
    });
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    const codes = [...out.matchAll(/FAIL\s+([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]!);
    const matched = expect.find((e) => codes.includes(e));
    // The input digest must cover the WHOLE tree, recursively: a mutation
    // inside `gold/` changes the tree and the digest has to see it.
    const parts: string[] = [];
    const walk = (d: string): void => {
      for (const n of readdirSync(d).sort()) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else parts.push(`${relative(dir, p).split(/[\\/]/).join('/')}:${sha256Of(readFileSync(p))}`);
      }
    };
    walk(dir);
    const inputDigest = sha256Of(parts.join('|'));
    return {
      digest: sha256Of(`${matched ?? 'NO_EXPECTED_GUARD'}|${codes.join(',')}`),
      inputDigest,
      errorCode: matched ?? (codes.length > 0 ? codes[0]! : undefined),
      detail: `the verifier reported [${codes.join(', ')}] and the expected guard ${expect.join('/')} ${matched ? 'fired' : 'did NOT fire'}`,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
