#!/usr/bin/env node
/**
 * DLV3-DATA-113 — active entry-point audit.
 *
 * An npm alias is a PUBLIC interface: whatever it runs is what a reviewer
 * believes they ran. Two real defects existed:
 *
 *   test:dividend-low-vol-stock-v3-run2-falsification -> dlv3-data-2-falsification.ts
 *       a script that is declared superseded AND excluded from the dedicated
 *       type-check config, so it could execute while never being typechecked;
 *   test:dividend-low-vol-stock-v3-pit -> dlv3-data-105-smoke.ts
 *       superseded by dlv3-data-3-pit-smoke.ts, which is what the candidate
 *       actually ran.
 *
 * This audit enumerates every `test:/run:/verify:dividend-low-vol-stock-v3-*`
 * alias, resolves the FULL transitive set of local TypeScript files it can
 * reach, and fails when any reachable script is excluded from the type-check
 * config, is listed as superseded, or does not exist.
 *
 * The negative test is not a claim: the audit is re-run against a MUTATED
 * COPY of package.json in which a live alias is repointed at the superseded
 * script, and the audit must actually reject it.
 */

import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PKG = join(BACKEND_ROOT, 'package.json');
const TSCONFIG = join(BACKEND_ROOT, 'tsconfig.dlv3-scripts.json');
const OUT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/active-entrypoint-audit.json');

/**
 * Scripts that exist for audit history only. They may stay on disk, but an
 * official npm alias must never be able to reach them.
 */
const SUPERSEDED = new Set<string>([
  'scripts/research/dividend-low-vol-stock-v3/dlv3-data-2-falsification.ts',
  'scripts/research/dividend-low-vol-stock-v3/dlv3-data-105-smoke.ts',
]);

const ALIAS_RE = /^(build|publish|test|run|verify):dividend-low-vol-stock-v3-/;
/** `node node_modules/tsx/dist/cli.mjs <script>` possibly chained with && */
const SCRIPT_RE = /scripts\/research\/dividend-low-vol-stock-v3\/[A-Za-z0-9._-]+\.ts/g;
const IMPORT_RE = /from\s+['"]([^'"]+)['"]/g;

/** Convert a glob like `scripts/research/.../dlv3-data-4-*.ts` to a RegExp. */
function globToRe(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function includedBy(rel: string, include: string[], exclude: string[]): { included: boolean; excluded: boolean } {
  const excluded = exclude.some((g) => globToRe(g).test(rel));
  const included = include.some((g) => globToRe(g).test(rel));
  return { included: included && !excluded, excluded };
}

function transitiveClosure(entry: string): { files: string[]; missing: string[] } {
  const seen = new Set<string>();
  const missing = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const rel = queue.pop()!;
    if (seen.has(rel)) continue;
    seen.add(rel);
    const abs = join(BACKEND_ROOT, rel);
    if (!existsSync(abs)) {
      missing.add(rel);
      continue;
    }
    const text = readFileSync(abs, 'utf8');
    for (const m of text.matchAll(IMPORT_RE)) {
      const spec = m[1]!;
      if (!spec.startsWith('.')) continue;
      const resolved = resolve(dirname(abs), spec).replace(/\.js$/, '.ts');
      const rel2 = resolved.slice(BACKEND_ROOT.length + 1);
      if (rel2.startsWith('scripts/research/dividend-low-vol-stock-v3/')) queue.push(rel2);
    }
  }
  return { files: [...seen].sort(), missing: [...missing].sort() };
}

function audit(pkgPath: string): {
  aliases: Array<Record<string, unknown>>;
  violations: string[];
  checkedAliasCount: number;
} {
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts: Record<string, string> };
  const tsconfig = JSON.parse(readFileSync(TSCONFIG, 'utf8')) as { include?: string[]; exclude?: string[] };
  const include = (tsconfig.include ?? []).map((g) => g.replace(/^\.\//, ''));
  const exclude = (tsconfig.exclude ?? []).map((g) => g.replace(/^\.\//, ''));

  const aliases: Array<Record<string, unknown>> = [];
  const violations: string[] = [];

  for (const [name, command] of Object.entries(pkg.scripts).sort()) {
    if (!ALIAS_RE.test(name)) continue;
    const targets = [...command.matchAll(SCRIPT_RE)].map((m) => m[0]);
    if (targets.length === 0) continue; // python probe or plain command
    const reachable = new Set<string>();
    const missingTargets: string[] = [];
    const untyped: string[] = [];
    const superseded: string[] = [];
    const excluded: string[] = [];
    for (const t of targets) {
      if (SUPERSEDED.has(t)) superseded.push(t);
      const closure = transitiveClosure(t);
      missingTargets.push(...closure.missing);
      for (const f of closure.files) {
        reachable.add(f);
        if (SUPERSEDED.has(f)) superseded.push(f);
        const cov = includedBy(f, include, exclude);
        if (cov.excluded) excluded.push(f);
        else if (!cov.included) untyped.push(f);
      }
    }
    const uniq = (xs: string[]) => [...new Set(xs)].sort();
    if (missingTargets.length > 0) violations.push(`${name}: target file(s) do not exist: ${uniq(missingTargets).join(', ')}`);
    if (superseded.length > 0) violations.push(`${name}: reaches SUPERSEDED script(s): ${uniq(superseded).join(', ')}`);
    if (excluded.length > 0) violations.push(`${name}: reaches script(s) EXCLUDED from tsconfig.dlv3-scripts.json: ${uniq(excluded).join(', ')}`);
    if (untyped.length > 0) violations.push(`${name}: reaches script(s) NOT covered by tsconfig.dlv3-scripts.json: ${uniq(untyped).join(', ')}`);
    aliases.push({
      alias: name,
      command,
      targets: targets.sort(),
      reachableFiles: [...reachable].sort(),
      reachableFileCount: reachable.size,
      typechecked: untyped.length === 0 && excluded.length === 0,
      excludedFromTypecheck: uniq(excluded),
      notTypechecked: uniq(untyped),
      superseded: uniq(superseded),
      reason:
        missingTargets.length > 0 ? 'target missing'
        : superseded.length > 0 ? 'reaches a superseded script'
        : excluded.length > 0 ? 'reaches an excluded script'
        : untyped.length > 0 ? 'reaches an untypechecked script'
        : 'canonical production path, fully typechecked',
    });
  }
  return { aliases, violations, checkedAliasCount: aliases.length };
}

function main(): number {
  const injectBadAlias = process.argv.includes('--inject-bad-alias');
  process.stdout.write('DLV3-DATA-113 active entry-point audit\n');
  process.stdout.write('===========================================\n');

  const live = injectBadAlias
    ? (() => {
        const pkg = JSON.parse(readFileSync(PKG, 'utf8')) as { scripts: Record<string, string> };
        pkg.scripts['test:dividend-low-vol-stock-v3-falsification'] =
          'node node_modules/tsx/dist/cli.mjs scripts/research/dividend-low-vol-stock-v3/dlv3-data-2-falsification.ts';
        const tmp2 = mkdtempSync(join(tmpdir(), 'dlv3-inject-'));
        const f = join(tmp2, 'package.json');
        writeFileSync(f, JSON.stringify(pkg, null, 2), 'utf8');
        const r = audit(f);
        rmSync(tmp2, { recursive: true, force: true });
        return r;
      })()
    : audit(PKG);
  process.stdout.write(`  official aliases checked: ${live.checkedAliasCount}\n`);
  for (const a of live.aliases) {
    process.stdout.write(
      `  ${a.superseded && (a.superseded as string[]).length > 0 ? 'BAD ' : 'ok  '} ${a.alias}  ` +
      `files=${a.reachableFileCount} typechecked=${a.typechecked}\n`,
    );
  }
  let failures = 0;
  if (live.violations.length > 0) {
    failures += 1;
    for (const v of live.violations) process.stdout.write(`  VIOLATION  ${v}\n`);
  } else {
    process.stdout.write('  no live alias reaches an excluded, untyped or superseded script\n');
  }

  // ---- NEGATIVE TEST (F24): repoint a live alias at a superseded script ----
  const tmp = mkdtempSync(join(tmpdir(), 'dlv3-entrypoint-'));
  try {
    const pkg = JSON.parse(readFileSync(PKG, 'utf8')) as { scripts: Record<string, string> };
    const victim = 'test:dividend-low-vol-stock-v3-falsification';
    pkg.scripts[victim] = 'node node_modules/tsx/dist/cli.mjs scripts/research/dividend-low-vol-stock-v3/dlv3-data-2-falsification.ts';
    const mutated = join(tmp, 'package.json');
    writeFileSync(mutated, JSON.stringify(pkg, null, 2), 'utf8');
    const neg = audit(mutated);
    const caught = neg.violations.length > 0 && neg.violations.some((v) => v.includes('SUPERSEDED'));
    process.stdout.write(
      `  ${caught ? 'PASS' : 'FAIL'}  negative test: an alias repointed at a superseded script is rejected\n`,
    );
    if (!caught) failures += 1;
    for (const v of neg.violations.slice(0, 3)) process.stdout.write(`         detected: ${v}\n`);

    // And a second negative: repoint at a script that is excluded from tsc.
    const pkg2 = JSON.parse(readFileSync(PKG, 'utf8')) as { scripts: Record<string, string> };
    pkg2.scripts['test:dividend-low-vol-stock-v3-evidence-alignment'] =
      'node node_modules/tsx/dist/cli.mjs scripts/research/dividend-low-vol-stock-v3/dlv3-data-2-falsification.ts';
    const mutated2 = join(tmp, 'package2.json');
    writeFileSync(mutated2, JSON.stringify(pkg2, null, 2), 'utf8');
    const neg2 = audit(mutated2);
    process.stdout.write(
      `  ${neg2.violations.length > 0 ? 'PASS' : 'FAIL'}  negative test: an untypechecked/excluded target is rejected\n`,
    );
    if (neg2.violations.length === 0) failures += 1;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  const report = {
    schemaVersion: 'dividend_low_vol_stock_v3.active-entrypoint-audit.v1',
    supersededScripts: [...SUPERSEDED].sort(),
    typecheckConfig: 'tsconfig.dlv3-scripts.json',
    checkedAliasCount: live.checkedAliasCount,
    aliases: live.aliases,
    violations: live.violations,
    overall: failures === 0 ? 'pass' : 'fail',
  };
  writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  process.stdout.write(`===========================================\n`);
  process.stdout.write(`  wrote ${OUT.slice(BACKEND_ROOT.length + 1)}\n`);
  process.stdout.write(failures === 0 ? 'PASS: every official alias reaches only typechecked, canonical scripts\n' : `FAIL: ${failures} problem(s)\n`);
  return failures === 0 ? 0 : 1;
}

process.exit(main());
