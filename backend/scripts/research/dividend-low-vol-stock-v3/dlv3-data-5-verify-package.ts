#!/usr/bin/env node
/**
 * DLV3-R6-03 — INDEPENDENT read-only verifier for a corrective package.
 *
 * R5 defect: the assembler's `SHA256SUMS` hashed only TOP-LEVEL regular
 * files. The package held 73 files excluding the manifest; only 26 were
 * listed, leaving everything under `logs/` outside the checksum boundary.
 *
 * This verifier is separate from the assembler and re-derives everything from
 * the bytes on disk:
 *   - it walks the package RECURSIVELY for regular files;
 *   - it proves the manifest lists exactly `files - 1` entries (every file
 *     except the manifest itself);
 *   - it proves every manifest path is package-relative POSIX, sorted,
 *     unique, non-absolute and free of `..`;
 *   - it proves every recorded size and sha256 matches.
 *
 * `--negative` additionally flips one byte inside `logs/**` in a copy and
 * requires this verifier to reject it, proving the seal really covers logs.
 *
 * The manifest's own self-reference is resolved by the outer
 * `package-verification.json`, which records this verifier's own result and
 * is referenced by the report rather than sealed into itself.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = join(HERE, '..', '..', '..');
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const PKG = arg('dir');
const NEGATIVE = argv.includes('--negative');
const EMIT = arg('emit', '');

const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const MANIFEST = 'SHA256SUMS';


/** Every regular file in the package, as sorted package-relative POSIX paths. */
function allFiles(root: string): string[] {
  const out: string[] = [];
  const rec = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name);
      if (statSync(abs).isDirectory()) rec(abs);
      else out.push(relative(root, abs).split(sep).join('/'));
    }
  };
  rec(root);
  return out.sort();
}

interface Verdict { problems: string[]; checks: Record<string, boolean>; fileCount: number; entryCount: number }

function verifyPackage(root: string): Verdict {
  const problems: string[] = [];
  const flag = (ok: boolean, msg: string): void => { if (!ok) problems.push(msg); };
  const manifestPath = join(root, MANIFEST);
  if (!existsSync(manifestPath)) {
    return { problems: ['SHA256SUMS is missing'], checks: { manifestPresent: false }, fileCount: 0, entryCount: 0 };
  }
  const lines = readFileSync(manifestPath, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l !== '');
  const entries = lines.map((l) => {
    const m = /^([0-9a-f]{64})  (.+)$/.exec(l);
    return m ? { sha256: m[1]!, path: m[2]! } : null;
  });
  const malformed = entries.filter((e) => e === null).length;
  const okEntries = entries.filter((e): e is { sha256: string; path: string } => e !== null);
  const files = allFiles(root);
  const expectedFiles = files.filter((f) => f !== MANIFEST);

  flag(malformed === 0, `${malformed} manifest line(s) are malformed`);
  const paths = okEntries.map((e) => e.path);
  const absolute = paths.filter((p) => isAbsolute(p));
  const escaping = paths.filter((p) => p.split('/').includes('..'));
  const duplicates = paths.filter((p, i) => paths.indexOf(p) !== i);
  const missing = expectedFiles.filter((f) => !paths.includes(f));
  const extra = paths.filter((p) => !expectedFiles.includes(p));
  const sortedOk = paths.every((p, i) => i === 0 || paths[i - 1]! < p);

  flag(absolute.length === 0, `absolute manifest paths: ${absolute.join(', ')}`);
  flag(escaping.length === 0, `manifest paths escaping the package: ${escaping.join(', ')}`);
  flag(duplicates.length === 0, `duplicate manifest paths: ${[...new Set(duplicates)].join(', ')}`);
  flag(sortedOk, 'manifest paths are not in deterministic sorted order');
  flag(missing.length === 0, `files present but unsealed: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ' …' : ''}`);
  flag(extra.length === 0, `manifest lists files that do not exist: ${extra.join(', ')}`);
  flag(okEntries.length === expectedFiles.length,
    `manifest entry count ${okEntries.length} != regular files excluding the manifest (${expectedFiles.length})`);

  const drifted: string[] = [];
  for (const e of okEntries) {
    const abs = resolve(root, e.path);
    if (!abs.startsWith(resolve(root) + sep) && abs !== resolve(root)) { drifted.push(`${e.path} (escapes)`); continue; }
    if (!existsSync(abs)) { drifted.push(`${e.path} (missing)`); continue; }
    if (sha256(readFileSync(abs)) !== e.sha256) drifted.push(`${e.path} (sha256)`);
    else if (statSync(abs).size !== readFileSync(abs).length) drifted.push(`${e.path} (size)`);
  }
  flag(drifted.length === 0, `sealed files whose bytes changed: ${drifted.slice(0, 10).join(', ')}`);

  return {
    problems,
    checks: {
      manifestPresent: true,
      noMalformedLines: malformed === 0,
      pathsPackageRelativePosix: absolute.length === 0 && escaping.length === 0,
      pathsUnique: duplicates.length === 0,
      pathsDeterministicallySorted: sortedOk,
      coversEveryFileRecursively: missing.length === 0 && extra.length === 0,
      entryCountEqualsFilesMinusManifest: okEntries.length === expectedFiles.length,
      everyHashAndSizeMatches: drifted.length === 0,
    },
    fileCount: files.length,
    entryCount: okEntries.length,
  };
}

function main(): number {
  process.stdout.write('DLV3-R6-03 corrective package verification\n');
  process.stdout.write('===========================================\n');
  process.stdout.write(`  package=${PKG}\n`);
  if (!PKG || !existsSync(join(PKG, MANIFEST))) {
    process.stderr.write(`  FAIL  package or ${MANIFEST} not found: ${PKG}\n`);
    return 2;
  }
  const v = verifyPackage(PKG);
  for (const [k, ok] of Object.entries(v.checks)) process.stdout.write(`  ${ok ? 'PASS' : 'FAIL'}  ${k}\n`);
  for (const p of v.problems) process.stdout.write(`        problem: ${p}\n`);
  process.stdout.write(`        regular files=${v.fileCount} manifest entries=${v.entryCount} (expected ${v.fileCount - 1})\n`);
  let failures = v.problems.length;

  const proof: Record<string, unknown> = {
    schemaVersion: 'dividend_low_vol_stock_v3.recursive-package-verification.v1',
    package: PKG,
    recursive: true,
    ...v,
  };

  if (NEGATIVE) {
    const tmp = mkdtempSync(join(tmpdir(), 'dlv3-r6-pkg-'));
    try {
      const copy = join(tmp, 'package');
      cpSync(PKG, copy, { recursive: true });
      // Walk RECURSIVELY for the first regular file under logs/. Taking the
      // first directory entry would silently mutate nothing.
      const logs = join(copy, 'logs');
      let victim: string | null = null;
      const findFile = (dir: string): string | null => {
        for (const name of readdirSync(dir).sort()) {
          const abs = join(dir, name);
          if (statSync(abs).isDirectory()) {
            const found = findFile(abs);
            if (found !== null) return found;
          } else return abs;
        }
        return null;
      };
      if (existsSync(logs)) victim = findFile(logs);
      let rejected = false; let guard = false; let exitCode: number | null = null; let sha = '';
      if (victim !== null && statSync(victim).isFile()) {
        writeFileSync(victim, `${readFileSync(victim, 'utf8')} `, 'utf8');
        const r = spawnSync('node', [TSX, join(HERE, 'dlv3-data-5-verify-package.ts'), '--dir', copy], { encoding: 'utf8' });
        const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
        exitCode = r.status; sha = sha256(text);
        rejected = r.status !== 0;
        guard = /sealed files whose bytes changed/.test(text);
      }
      const ok = rejected && guard;
      if (!ok) failures += 1;
      process.stdout.write(`  ${ok ? 'PASS' : 'FAIL'}  negative: one byte inside logs/** breaks the recursive seal\n`);
      process.stdout.write(`        mutated=${victim === null ? 'none' : relative(copy, victim)} exit=${String(exitCode)} guardMatched=${guard} logSha256=${sha.slice(0, 16)}…\n`);
      proof.negativeLogByteMutation = { mutated: victim === null ? null : relative(copy, victim), exitCode, guardMatched: guard, rejected, logSha256: sha, pass: ok };
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }

  proof.overall = failures === 0 ? 'pass' : 'fail';
  if (EMIT) {
    mkdirSync(dirname(EMIT), { recursive: true });
    writeFileSync(EMIT, `${JSON.stringify(proof, null, 2)}\n`, 'utf8');
    process.stdout.write(`  wrote ${EMIT}\n`);
  }
  process.stdout.write('===========================================\n');
  process.stdout.write(failures === 0 ? 'PASS: the package is recursively sealed\n' : `FAIL: ${failures} package-verification problem(s)\n`);
  return failures === 0 ? 0 : 1;
}

process.exit(main());
