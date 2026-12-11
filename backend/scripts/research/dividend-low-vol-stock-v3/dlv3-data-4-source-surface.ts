#!/usr/bin/env node
/**
 * DLV3-206-G4-R1 (G4-R1-05) — the REACHABLE SOURCE SURFACE.
 *
 * The previous candidate sealed 17 files and still missed reachable inputs
 * (`data/l1-identities.ts`, `protocol/protocol-v2.ts`,
 * `services/dividend-low-vol/dividendLowVolTypes.ts` and the protocol-chain
 * verifier). The surface is therefore COMPUTED, not listed: the transitive
 * import closure of every production and verification entry point, resolved
 * from the sealed bytes.
 *
 * The result is the manifest that the candidate seals, and the addendum's
 * per-input `sourceSha256` values are taken from it.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const BACKEND_ROOT = resolve(join(dirname(new URL(import.meta.url).pathname), '..', '..', '..'));
const REPO_ROOT = join(BACKEND_ROOT, '..');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : dflt;
}
const OUT = arg('out', '');

/** The entry points: every production module and every script of this stage. */
const ENTRY_POINTS = [
  'backend/src/research/dividend-low-vol-stock-v3/selection/contracts.ts',
  'backend/src/research/dividend-low-vol-stock-v3/selection/pit-adapter.ts',
  'backend/src/research/dividend-low-vol-stock-v3/selection/eligibility.ts',
  'backend/src/research/dividend-low-vol-stock-v3/selection/scoring.ts',
  'backend/src/research/dividend-low-vol-stock-v3/selection/ranking.ts',
  'backend/src/research/dividend-low-vol-stock-v3/selection/allocator.ts',
  'backend/src/research/dividend-low-vol-stock-v3/selection/snapshot.ts',
  'backend/src/research/dividend-low-vol-stock-v3/selection/signal-history.ts',
  'backend/src/research/dividend-low-vol-stock-v3/selection/applicability.ts',
  'backend/src/research/dividend-low-vol-stock-v3/data/industry-accessor.ts',
  'backend/src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.ts',
  'backend/src/research/dividend-low-vol-stock-v3/data/l1-field-registry.ts',
  'backend/src/research/dividend-low-vol-stock-v3/data/l1-identities.ts',
  'backend/src/research/dividend-low-vol-stock-v3/data/l1-scope.ts',
  'backend/src/research/dividend-low-vol-stock-v3/data/l1-temporal-scope.ts',
  'backend/src/research/dividend-low-vol-stock-v3/data/l2-access-policy.ts',
  'backend/src/research/dividend-low-vol-stock-v3/data/l2-gates.ts',
  'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol-v2.ts',
  'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol-v3.ts',
  'backend/src/services/dividend-low-vol/dividendLowVolScoringService.ts',
  'backend/src/services/dividend-low-vol/dividendLowVolTypes.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-stage.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-verify.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-publish.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-falsification.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-score-equivalence.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-protocol-verify.ts',
];

/** Non-code inputs the candidate binds: the sealed protocol and data files. */
const SEALED_INPUTS = [
  'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v1.json',
  'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v1.ts',
  'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v2.bundle.json',
  'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v2.formulas.json',
  'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v3.bundle.json',
  'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v3.identity-amendment.json',
];

const sha256Of = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');

/** The relative imports of a TypeScript source file. */
function importsOf(abs: string): string[] {
  const text = readFileSync(abs, 'utf8');
  const out: string[] = [];
  const re = /(?:^|\n)\s*(?:import|export)[^;\n]*?from\s+['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push(m[1]!);
  const re2 = /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;
  while ((m = re2.exec(text)) !== null) out.push(m[1]!);
  return out;
}

function resolveImport(fromAbs: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(fromAbs), spec.replace(/\.js$/, '.ts'));
  for (const candidate of [base, `${base}.ts`, join(base, 'index.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

export interface SourceSurface {
  schemaVersion: string;
  entryPoints: string[];
  sealedInputs: string[];
  fileCount: number;
  files: Array<{ path: string; sha256: string }>;
  outsideResearchTree: string[];
  missingEntryPoints: string[];
  rule: string;
}

/** The transitive relative-import closure of every production and verification entry point. */
export function computeSourceSurface(): SourceSurface {
  const surface = new Map<string, string>();   // repo-relative path -> sha256
  const missing: string[] = [];
  const queue: string[] = [];

  for (const rel of ENTRY_POINTS) {
    const abs = join(REPO_ROOT, rel);
    if (!existsSync(abs)) { missing.push(rel); continue; }
    queue.push(abs);
  }
  for (const rel of SEALED_INPUTS) {
    const abs = join(REPO_ROOT, rel);
    if (!existsSync(abs)) { missing.push(rel); continue; }
    surface.set(rel, sha256Of(abs));
  }

  while (queue.length > 0) {
    const abs = queue.pop()!;
    const rel = relative(REPO_ROOT, abs).split(/[\\/]/).join('/');
    if (surface.has(rel)) continue;
    surface.set(rel, sha256Of(abs));
    for (const spec of importsOf(abs)) {
      const target = resolveImport(abs, spec);
      if (target) queue.push(target);
    }
  }

  // the transitive closure may reach files outside the research tree; report them
  const outside = [...surface.keys()].filter((p) => !p.startsWith('backend/src/research/dividend-low-vol-stock-v3/') && !p.startsWith('backend/scripts/research/dividend-low-vol-stock-v3/'));

  return {
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-source-surface.v1',
    entryPoints: ENTRY_POINTS,
    sealedInputs: SEALED_INPUTS,
    fileCount: surface.size,
    files: [...surface.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([path, sha256]) => ({ path, sha256 })),
    outsideResearchTree: outside,
    missingEntryPoints: missing,
    rule: 'the transitive relative-import closure of every production and verification entry point, plus the sealed protocol inputs',
  };
}

const manifest = computeSourceSurface();

if (OUT) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}
process.stdout.write(`DLV3-206-G4-R1 reachable source surface: ${manifest.fileCount} files\n`);
for (const p of manifest.outsideResearchTree) process.stdout.write(`  outside the research tree: ${p}\n`);
for (const p of manifest.missingEntryPoints) process.stdout.write(`  MISSING ENTRY POINT: ${p}\n`);
