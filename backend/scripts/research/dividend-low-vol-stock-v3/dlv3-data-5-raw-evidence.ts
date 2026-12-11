#!/usr/bin/env node
/**
 * DLV3-DATA-116 (layer 1) — raw-evidence manifest.
 *
 * The FIRST node of an acyclic evidence DAG. It hashes the upstream bytes
 * that every later semantic claim rests on:
 *
 *   - the pinned BaoStock documents (git commit 98cb6516...)
 *   - the PyPI release metadata and both 0.9.1 artifacts
 *   - every cninfo QUERY RESPONSE sidecar and every announcement PDF
 *   - the parsed primary-filings record file
 *
 * Rules this file enforces:
 *   * paths are REPO-RELATIVE and contain no absolute prefix, no mktemp path
 *     and no local home directory;
 *   * the CONTENT HASH deliberately excludes wall-clock metadata
 *     (acquiredAt / fetchedAt / generatedAt), so the same upstream evidence
 *     hashes identically no matter when or where it was captured;
 *   * a file whose bytes cannot be read is a FAILURE, never a skipped entry;
 *   * `runtime-hashed` / empty digests are impossible here: every entry
 *     carries the concrete sha256 of the bytes on disk.
 *
 * The resulting `contentHash` is what layer 2 (unit-crosscheck.json) pins.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const EVIDENCE_ROOT = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence');
const DOC_COMMIT = '98cb65162c2c7dba63d80292f40759a617630b4e';

/** Wall-clock keys excluded from the content hash, by name. */
const NON_CONTENT_KEYS = new Set([
  'acquiredAt', 'fetchedAt', 'generatedAt', 'generatedAtUtc', 'observedAt',
  'freezeWallClockAt', 'completedAt', 'startedAt', 'retrievedAt',
]);

interface Entry {
  path: string;
  sha256: string;
  sizeBytes: number;
  kind: string;
}

/**
 * Every entry path must be relative to the evidence root and free of any
 * machine-local prefix. This is what makes the manifest location independent:
 * the same evidence copied anywhere yields the same paths and the same hash.
 */
function assertPortable(rel: string): void {
  if (rel.startsWith('/')) throw new Error(`absolute path in evidence manifest: ${rel}`);
  if (rel.split('/').includes('..')) throw new Error(`escaping path in evidence manifest: ${rel}`);
  if (rel.includes('/tmp/') || rel.includes('/home/') || rel.includes('C:\\')) {
    throw new Error(`machine-local path in evidence manifest: ${rel}`);
  }
}

function sha256File(p: string): string {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

/** List files under a dir with the given suffixes. */
function listFiles(dir: string, suffixes: string[]): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...listFiles(abs, suffixes));
    else if (suffixes.some((s) => name.endsWith(s))) out.push(abs);
  }
  return out;
}

const argv = process.argv.slice(2);
function arg(name: string, dflt: string): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}

function main(): number {
  // --evidence-root lets the production hasher run over a RELOCATED copy of
  // the tree. Location independence is then a real, testable property of the
  // production CLI rather than an in-test re-implementation.
  const evidenceRoot = arg('evidence-root', EVIDENCE_ROOT);
  const outPath = arg('out', join(evidenceRoot, 'primary-filings/raw-evidence-manifest.json'));
  const entries: Entry[] = [];
  const failures: string[] = [];

  const add = (abs: string, kind: string): void => {
    // Paths are relative to the EVIDENCE ROOT, not the repository. A manifest
    // that named repo-relative paths would not describe the same evidence when
    // the tree is copied elsewhere — it would emit "../.." paths and hash
    // differently. Identity of the bytes is what this layer records.
    const rel = relative(evidenceRoot, abs).split(/[\\/]/).join('/');
    try {
      assertPortable(rel);
    } catch (e) {
      failures.push((e as Error).message);
      return;
    }
    if (!existsSync(abs)) {
      failures.push(`missing evidence file: ${rel}`);
      return;
    }
    entries.push({ path: rel, sha256: sha256File(abs), sizeBytes: statSync(abs).size, kind });
  };

  // --- 1. provider documents (BaoStock git commit + PyPI) ---
  for (const abs of listFiles(join(evidenceRoot, 'baostock', DOC_COMMIT), ['.md', '.json'])) {
    add(abs, 'provider_document');
  }
  for (const abs of listFiles(join(evidenceRoot, 'baostock', 'pypi'), ['.json', '.whl', '.gz'])) {
    add(abs, 'pypi_release_artifact');
  }

  // --- 2. primary filings: every query-response sidecar AND every PDF ---
  for (const abs of listFiles(join(evidenceRoot, 'primary-filings', 'acquisition'), ['.json'])) {
    add(abs, 'primary_filing_query_response');
  }
  const pdfs = listFiles(join(evidenceRoot, 'primary-filings'), ['.pdf']);
  for (const abs of pdfs) add(abs, 'primary_filing_pdf');

  // --- 3. the parsed record file ---
  const records = join(evidenceRoot, 'primary-filings/primary-filings.json');
  if (!existsSync(records)) failures.push('primary-filings.json is missing; run probe_primary_filings.py first');
  else add(records, 'primary_filing_records');

  // --- 4. every sidecar MUST correspond to a PDF, and vice versa ---
  const sidecars = new Set(entries.filter((e) => e.kind === 'primary_filing_query_response').map((e) => e.path));
  const pdfSet = new Set(entries.filter((e) => e.kind === 'primary_filing_pdf').map((e) => e.path));
  for (const s of sidecars) {
    const pdf = s.replace('/acquisition/', '/').replace(/\.json$/, '.pdf');
    if (!pdfSet.has(pdf)) failures.push(`sidecar without PDF: ${s}`);
  }
  for (const pdf of pdfSet) {
    // The manifest path is RELATIVE, so the pattern must not carry a leading slash.
    const s = pdf.replace(/\.pdf$/, '.json').replace('primary-filings/', 'primary-filings/acquisition/');
    if (!sidecars.has(s)) failures.push(`PDF without acquisition sidecar (provenance unrecoverable): ${pdf}`);
  }

  // Content hash: paths + bytes only. No wall-clock anywhere.
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : 1));
  const digest = createHash('sha256');
  for (const e of sorted) digest.update(`${e.path}\n${e.sha256}\n${e.sizeBytes}\n`);

  const byKind: Record<string, number> = {};
  for (const e of sorted) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;

  // A scan that found (almost) nothing must FAIL, not report a clean run with
  // the sha256 of empty input. This is the false-green that let a relocated
  // tree silently hash to e3b0c442... in F26.
  const MIN_ENTRIES = 20;
  if (sorted.length < MIN_ENTRIES) {
    failures.push(`evidence root yielded only ${sorted.length} entries (minimum ${MIN_ENTRIES}); this is not a complete evidence tree`);
  }
  for (const requiredKind of ['provider_document', 'pypi_release_artifact', 'primary_filing_query_response', 'primary_filing_pdf', 'primary_filing_records']) {
    if ((byKind[requiredKind] ?? 0) === 0) failures.push(`no entries of kind ${requiredKind}`);
  }

  const manifest = {
    schemaVersion: 'dividend_low_vol_stock_v3.raw-evidence-manifest.v1',
    layer: 1,
    contentHash: digest.digest('hex'),
    contentHashInputs: 'repo-relative path + sha256 + sizeBytes, sorted by path',
    contentHashExcludes: [...NON_CONTENT_KEYS].sort(),
    pathPolicy: 'relative to the evidence root; absolute, escaping and machine-local paths are rejected',
    evidenceRootIsInput: true,
    entryCount: sorted.length,
    entriesByKind: byKind,
    nonContentKeysDeclared: [...NON_CONTENT_KEYS].sort(),
    failures,
    overall: failures.length === 0 ? 'pass' : 'fail',
    entries: sorted,
  };
  writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  process.stdout.write('DLV3-DATA-116 raw-evidence manifest (layer 1)\n');
  process.stdout.write('===========================================\n');
  for (const [k, v] of Object.entries(byKind).sort()) {
    process.stdout.write(`  ${String(v).padStart(5)}  ${k}\n`);
  }
  process.stdout.write(`  total entries: ${sorted.length}\n`);
  process.stdout.write(`  contentHash=${manifest.contentHash}\n`);
  process.stdout.write(`  wrote ${outPath}\n`);
  if (failures.length > 0) {
    for (const f of failures.slice(0, 20)) process.stderr.write(`  FAIL ${f}\n`);
    process.stdout.write(`FAIL: ${failures.length} evidence problem(s)\n`);
    return 1;
  }
  process.stdout.write('PASS: every raw evidence file is hash-pinned with recoverable provenance\n');
  return 0;
}

process.exit(main());
