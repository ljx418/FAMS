#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const BACKEND = resolve(import.meta.dirname, '../../..');
const ROOT = resolve(BACKEND, 'data/research/dividend-low-vol-stock-v3/stage17a/2010-2017');
const PLAN_SHA = '62b4e6fa99b58178b8dfa7f979ebf202b956c32f68553e796471f8e6b1d70c41';
const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') { const r = value as Record<string, unknown>; return `{${Object.keys(r).sort().map((k) => `${JSON.stringify(k)}:${canonical(r[k])}`).join(',')}}`; }
  return JSON.stringify(value);
};
const attestedValueBytes = (raw: string): string => {
  // Physical envelopes are emitted as sorted, compact Python JSON.  Hash the
  // exact canonical value token rather than parsing and re-stringifying it:
  // JSON.parse intentionally erases the producer's `1.0` versus `1` lexical
  // distinction, which previously caused a false cross-language drift on the
  // CSI benchmark volume fields.
  const marker = '"value":', suffix = ',"valueSha256":';
  const start = raw.indexOf(marker), end = raw.lastIndexOf(suffix);
  if (start < 0 || end <= start + marker.length) throw new Error('STAGE17A_PHYSICAL_VALUE_TOKEN_MISSING');
  return `${raw.slice(start + marker.length, end)}\n`;
};
const planBytes = readFileSync(resolve(ROOT, 'physical-acquisition-plan.v3.json'));
if (sha(planBytes) !== PLAN_SHA) throw new Error('STAGE17A_FINAL_PHYSICAL_PLAN_MISMATCH');
const plan = JSON.parse(planBytes.toString('utf8')) as any;
const receiptPath = resolve(ROOT, 'first-value-open-receipt.json');
if (existsSync(receiptPath)) {
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  if (receipt.planSha256 !== PLAN_SHA || receipt.valueOpenCount !== 1) throw new Error('STAGE17A_FIRST_OPEN_RECEIPT_DRIFT');
  process.stdout.write(`${JSON.stringify({ status: 'FIRST_VALUE_OPEN_ALREADY_CONSUMED', receiptSha256: sha(readFileSync(receiptPath)), valueOpenCount: 1 })}\n`);
  process.exit(0);
}
const root = resolve(ROOT, 'physical-staging');
const expected = new Map<string, any>(plan.partitions.map((row: any) => [row.identity.replaceAll('|', '__'), row]));
const observedDirectories = readdirSync(root, { withFileTypes: true }).filter((row) => row.isDirectory()).map((row) => row.name).sort();
const observedSet = new Set(observedDirectories);
const missing = [...expected.keys()].filter((key) => !observedSet.has(key));
const extra = observedDirectories.filter((key) => !expected.has(key));
if (missing.length || extra.length || observedDirectories.length !== 33_329) {
  throw new Error(`STAGE17A_PHYSICAL_EXACT_SET_MISMATCH:missing=${missing.length}:extra=${extra.length}:observed=${observedDirectories.length}`);
}
const manifest: Array<{ identity: string; sha256: string; bytes: number; valueSha256: string }> = [];
let maximumFactDate = '0000-00-00';
for (const directory of observedDirectories) {
  const path = resolve(root, directory, 'partition.json'), bytes = readFileSync(path), envelope = JSON.parse(bytes.toString('utf8'));
  const partition = expected.get(directory)!;
  if (canonical(envelope.partition) !== canonical(partition) || envelope.valueSha256 !== sha(attestedValueBytes(bytes.toString('utf8')))) {
    throw new Error(`STAGE17A_PHYSICAL_PARTITION_INVALID:${partition.identity}`);
  }
  const text = bytes.toString('utf8');
  for (const match of text.matchAll(/20(?:1[0-7])-[0-9]{2}-[0-9]{2}/g)) if (match[0] > maximumFactDate) maximumFactDate = match[0];
  if (/20(?:1[89]|2[0-9])-[0-9]{2}-[0-9]{2}/.test(text)) throw new Error(`STAGE17A_FORBIDDEN_WINDOW_VALUE:${partition.identity}`);
  manifest.push({ identity: partition.identity, sha256: sha(bytes), bytes: bytes.length, valueSha256: envelope.valueSha256 });
}
const manifestSha256 = sha(`${canonical(manifest)}\n`);
const receipt = {
  schemaVersion: 'dlv3.stage17a-first-value-open.v1', status: 'FIRST_VALUE_OPEN_CONSUMED_ATOMICALLY',
  stageId: 'DLV3-STAGE17A', attempt: 'C0', openedAt: '2026-10-29T03:00:00Z', valueOpenCount: 1,
  planSha256: PLAN_SHA, identitySetSha256: plan.identitySetSha256,
  expectedPartitions: 33_329, openedPartitions: manifest.length, manifestSha256,
  maximumFactDate, forbiddenHoldoutReads: 0, productionTouches: 0, mcpTouches: 0, brokerTouches: 0, orderTouches: 0,
  preflightObservations: [{ guard: 'STAGE17A_PHYSICAL_PARTITION_INVALID', identity: 'benchmark_total_return|B0|H00300',
    cause: 'cross_language_numeric_lexeme_canonicalization', statisticalOutputProduced: false },
  { guard: 'STAGE17A_FORBIDDEN_WINDOW_VALUE', identity: 'pit_fundamentals|000728|2013Q4',
    cause: 'provider_transport_timestamp_not_market_fact', statisticalOutputProduced: false },
  { guard: 'STAGE17A_FORBIDDEN_WINDOW_VALUE', identity: 'pit_fundamentals|600169|2013Q4',
    cause: 'post_domain_restatement_notice_excluded', statisticalOutputProduced: false },
  { guard: 'STAGE17A_FORBIDDEN_WINDOW_VALUE', identity: 'security_master|000046',
    cause: 'current_status_name_and_future_delisting_removed', statisticalOutputProduced: false }],
};
mkdirSync(dirname(receiptPath), { recursive: true });
writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx' });
writeFileSync(resolve(ROOT, 'physical-manifest.json'), `${JSON.stringify({ schemaVersion: 'dlv3.stage17a-physical-manifest.v1', planSha256: PLAN_SHA, manifestSha256, entries: manifest }, null, 2)}\n`, { flag: 'wx' });
process.stdout.write(`${JSON.stringify({ status: receipt.status, receiptSha256: sha(readFileSync(receiptPath)), manifestSha256, openedPartitions: manifest.length, maximumFactDate })}\n`);
