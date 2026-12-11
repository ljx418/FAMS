#!/usr/bin/env node
/**
 * DLV3-DATA-120 — run-owned evidence alignment.
 *
 * Every registry entry that cites a raw provider value is read back out of
 * the cited payload BY COLUMN NAME and compared. A citation that names the
 * wrong column, or a value that no longer matches the payload, fails here.
 *
 * This is the machine form of the manual correction that the previous
 * registry got wrong: `netProfit` was described with the `totalShare`
 * column's value and `epsTTM` with `npMargin`'s. Prose cannot catch that;
 * reading the payload by column name can.
 *
 * Produces `evidence-alignment.json` in the run-owned release, which the
 * release metadata pins and the preflight matrix checks (PC-06).
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SNAP_ROOT = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/snapshots/fundamentals/cs300/baostock_query_profit_data');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const LOCK_PATH = arg('lock', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID || 'unknown', 'semantic-lock.json'));
const OUT = arg('out', join(dirname(LOCK_PATH), 'evidence-alignment.json'));

function sha256File(p: string): string { return createHash('sha256').update(readFileSync(p)).digest('hex'); }

/** Read a value from a raw fundamentals payload BY COLUMN NAME. */
function payloadValue(symbol: string, year: string, field: string): { value: string | null; sha: string | null } {
  const path = join(SNAP_ROOT, symbol, year, 'payload.json');
  if (!existsSync(path)) return { value: null, sha: null };
  const payload = JSON.parse(readFileSync(path, 'utf8')) as { fields: string[]; rows: string[][] };
  const idx = payload.fields.indexOf(field);
  if (idx < 0 || payload.rows.length === 0) return { value: null, sha: sha256File(path) };
  return { value: payload.rows[0]![idx] ?? null, sha: sha256File(path) };
}

function main(): number {
  if (!existsSync(LOCK_PATH)) { process.stderr.write(`semantic lock missing at ${LOCK_PATH}\n`); return 2; }
  const lock = JSON.parse(readFileSync(LOCK_PATH, 'utf8')) as {
    runId: string; overall: string; semanticContentHash: string;
    registry: Record<string, { providerColumn: string; verified: boolean; evidenceExample: { symbol: string; year: string; field: string; value: string } | null }>;
  };
  if (lock.runId !== RUN_ID) { process.stderr.write(`REFUSED: lock runId ${lock.runId} != ${RUN_ID}\n`); return 2; }

  const checks: Array<Record<string, unknown>> = [];
  const failures: string[] = [];
  for (const [name, f] of Object.entries(lock.registry)) {
    const ex = f.evidenceExample;
    if (!ex) {
      checks.push({ field: name, verified: f.verified, example: null, aligned: true, note: 'field carries no raw-value example' });
      continue;
    }
    // The example must name the SAME column the registry says it reads.
    if (ex.field !== f.providerColumn) {
      failures.push(`${name}: evidence example names column "${ex.field}" but the provider column is "${f.providerColumn}"`);
      checks.push({ field: name, example: ex, aligned: false, reason: 'column name disagrees with providerColumn' });
      continue;
    }
    const got = payloadValue(ex.symbol, ex.year, ex.field);
    const aligned = got.value === ex.value;
    if (!aligned) {
      failures.push(`${name}: cited ${ex.field}=${ex.value} but the payload holds ${String(got.value)}`);
    }
    checks.push({ field: name, example: ex, aligned, payloadValue: got.value, payloadSha256: got.sha });
  }

  const out = {
    schemaVersion: 'dividend_low_vol_stock_v3.evidence-alignment.v1',
    runId: RUN_ID,
    semanticContentHash: lock.semanticContentHash,
    method: 'every cited raw value is read back out of the cited payload BY COLUMN NAME',
    checked: checks.length,
    failures,
    overall: failures.length === 0 ? 'pass' : 'fail',
    checks,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
  process.stdout.write('DLV3-DATA-120 evidence alignment\n');
  process.stdout.write(`  checked=${checks.length} failures=${failures.length}\n`);
  for (const c of checks) {
    if (c.example !== null) {
      process.stdout.write(`  ${c.aligned ? 'OK  ' : 'FAIL'}  ${String(c.field)}: ${String((c.example as { field: string }).field)}=${String((c.example as { value: string }).value)} payload=${String(c.payloadValue)}\n`);
    }
  }
  process.stdout.write(`  wrote ${relative(BACKEND_ROOT, OUT)} sha256=${sha256File(OUT).slice(0, 16)}…\n`);
  if (failures.length > 0) {
    for (const f of failures) process.stderr.write(`  FAIL ${f}\n`);
    return 1;
  }
  process.stdout.write('PASS: every cited evidence value matches its payload column\n');
  return 0;
}

process.exit(main());
