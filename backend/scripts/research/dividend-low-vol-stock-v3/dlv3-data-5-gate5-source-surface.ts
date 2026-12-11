#!/usr/bin/env node
/**
 * DLV3-310 — compute the reachable Gate 5 source surface.
 *
 * A hand-maintained list previously omitted raw OHLC acquisition, scoring and
 * reused execution primitives.  The formal seal is therefore derived from the
 * transitive relative-import closure of every Gate 5 production/verification
 * entry point, plus the copied protocol inputs and build configuration.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const BACKEND_ROOT = resolve(join(dirname(new URL(import.meta.url).pathname), '..', '..', '..'));
const REPO_ROOT = join(BACKEND_ROOT, '..');

const sha256OfFile = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');
const repoPath = (path: string): string => relative(REPO_ROOT, path).split(/[\\/]/).join('/');

function importsOf(path: string): string[] {
  const text = readFileSync(path, 'utf8');
  const imports: string[] = [];
  const from = /(?:^|\n)\s*(?:import|export)[^;\n]*?from\s+['"]([^'"]+)['"]/g;
  const sideEffect = /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = from.exec(text)) !== null) imports.push(match[1]!);
  while ((match = sideEffect.exec(text)) !== null) imports.push(match[1]!);
  return imports;
}

function resolveImport(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(from), specifier.replace(/\.js$/, '.ts'));
  for (const candidate of [base, `${base}.ts`, join(base, 'index.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

export interface Gate5SourceSurface {
  schemaVersion: 'dividend_low_vol_stock_v3.gate5-source-surface.v1';
  entryPoints: string[];
  sealedInputs: string[];
  files: Array<{ path: string; sha256: string; bytes: number }>;
  fileCount: number;
  outsideGate5Tree: string[];
  missingEntryPoints: string[];
  rule: string;
}

export function computeGate5SourceSurface(): Gate5SourceSurface {
  const ledgerDir = join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/ledger');
  const releaseDir = join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/release');
  const scriptsDir = join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3');
  const protocolDir = join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol');
  const entryPoints = [
    ...readdirSync(ledgerDir).filter((name) => name.endsWith('.ts')).map((name) => join(ledgerDir, name)),
    ...readdirSync(releaseDir).filter((name) => name.endsWith('.ts')).map((name) => join(releaseDir, name)),
    ...readdirSync(scriptsDir).filter((name) => name.startsWith('dlv3-data-5-gate5-') && name.endsWith('.ts')).map((name) => join(scriptsDir, name)),
    join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/data/raw-ohlc-acquisition.ts'),
    join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/selection/scoring.ts'),
  ];
  const sealedInputs = [
    ...readdirSync(protocolDir).filter((name) => statSync(join(protocolDir, name)).isFile()).map((name) => join(protocolDir, name)),
    join(BACKEND_ROOT, 'package.json'),
    join(BACKEND_ROOT, 'tsconfig.dlv3-scripts.json'),
  ];
  const missingEntryPoints = [...entryPoints, ...sealedInputs].filter((path) => !existsSync(path)).map(repoPath);
  const queue = entryPoints.filter(existsSync);
  const files = new Map<string, { sha256: string; bytes: number }>();

  for (const input of sealedInputs.filter(existsSync)) {
    files.set(repoPath(input), { sha256: sha256OfFile(input), bytes: statSync(input).size });
  }
  while (queue.length > 0) {
    const path = queue.pop()!;
    const rel = repoPath(path);
    if (files.has(rel)) continue;
    files.set(rel, { sha256: sha256OfFile(path), bytes: statSync(path).size });
    for (const specifier of importsOf(path)) {
      const imported = resolveImport(path, specifier);
      if (imported) queue.push(imported);
    }
  }

  const entries = [...files.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, identity]) => ({ path, ...identity }));
  const gate5Prefixes = [
    'backend/src/research/dividend-low-vol-stock-v3/ledger/',
    'backend/src/research/dividend-low-vol-stock-v3/release/',
    'backend/src/research/dividend-low-vol-stock-v3/data/raw-ohlc-acquisition.ts',
    'backend/src/research/dividend-low-vol-stock-v3/selection/scoring.ts',
    'backend/src/research/dividend-low-vol-stock-v3/protocol/',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-5-gate5-',
    'backend/package.json',
    'backend/tsconfig.dlv3-scripts.json',
  ];
  return {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-source-surface.v1',
    entryPoints: entryPoints.map(repoPath).sort(),
    sealedInputs: sealedInputs.map(repoPath).sort(),
    files: entries,
    fileCount: entries.length,
    outsideGate5Tree: entries.map((entry) => entry.path).filter((path) => !gate5Prefixes.some((prefix) => path.startsWith(prefix))),
    missingEntryPoints,
    rule: 'transitive relative-import closure of every Gate 5 production and verification entry point, plus every copied protocol input and build configuration',
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const surface = computeGate5SourceSurface();
  process.stdout.write(`${JSON.stringify(surface, null, 2)}\n`);
  process.exit(surface.missingEntryPoints.length === 0 ? 0 : 1);
}
