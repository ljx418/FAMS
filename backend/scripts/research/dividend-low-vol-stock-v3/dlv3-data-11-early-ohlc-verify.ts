#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const at = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return argv[index + 1]!; };
const plan = JSON.parse(readFileSync(resolve(at('plan')), 'utf8')) as {
  expectedPartitions: number;
  partitions: Array<{ identity: string; symbol: string; from: string; to: string; expectedAdjustflag: string; structuralEmpty: boolean }>;
};
const root = resolve(at('root'));
if (plan.expectedPartitions !== 1524 || plan.partitions.length !== 1524) throw new Error('STAGE11_ACQUISITION_PLAN_DENOMINATOR_MISMATCH');
const findings: string[] = [];
let rows = 0; let valid = 0; let validEmpty = 0;
const authorizationIdentities = new Set<string>();
for (const partition of plan.partitions) {
  const directory = resolve(root, partition.identity);
  const metadataPath = resolve(directory, 'metadata.json');
  const payloadPath = resolve(directory, 'payload.json');
  const rawResponsePath = resolve(directory, 'raw-response.json');
  if (!existsSync(metadataPath) || !existsSync(payloadPath) || !existsSync(rawResponsePath)) { findings.push(`MISSING:${partition.identity}`); continue; }
  const metadata = JSON.parse(readFileSync(metadataPath, 'utf8')) as { identity?: string; provider?: string; endpoint?: string; noCredentialRequired?: boolean; authorizationSha256?: string; planSha256?: string; rawResponseSha256?: string; payloadSha256?: string; adjustflag?: string; declaredFrom?: string; declaredTo?: string };
  const payloadBytes = readFileSync(payloadPath);
  const payloadSha256 = createHash('sha256').update(payloadBytes).digest('hex');
  const rawResponseBytes = readFileSync(rawResponsePath);
  const rawResponseSha256 = createHash('sha256').update(rawResponseBytes).digest('hex');
  authorizationIdentities.add(metadata.authorizationSha256 ?? '');
  if (metadata.identity !== partition.identity || !metadata.provider || !metadata.endpoint || metadata.noCredentialRequired !== true
      || !/^[a-f0-9]{64}$/u.test(metadata.authorizationSha256 ?? '')
      || metadata.planSha256 !== '42c355e8b61a0dd5e346fd6a948e9cbe9b5f232cf79f7b76743b2c056a495f1c'
      || metadata.rawResponseSha256 !== rawResponseSha256 || metadata.payloadSha256 !== payloadSha256
      || metadata.adjustflag !== partition.expectedAdjustflag || metadata.declaredFrom !== partition.from || metadata.declaredTo !== partition.to) findings.push(`LINEAGE:${partition.identity}`);
  const payload = JSON.parse(payloadBytes.toString('utf8')) as { identity?: string; rowCount?: number; rows: Array<Record<string, unknown>> };
  const rawResponse = JSON.parse(rawResponseBytes.toString('utf8')) as { fields?: string[]; rows?: string[][] };
  if (payload.identity !== partition.identity || payload.rowCount !== payload.rows.length) findings.push(`PAYLOAD_IDENTITY:${partition.identity}`);
  const responseFields = rawResponse.fields ?? [];
  const rawRows = (rawResponse.rows ?? []).map((values) => Object.fromEntries(responseFields.map((field, index) => [field, values[index]])));
  const normalizedPayloadRows = payload.rows.map((row) => Object.fromEntries(responseFields.map((field) => [field, row[field]])));
  if (JSON.stringify(rawRows) !== JSON.stringify(normalizedPayloadRows)) findings.push(`RAW_PAYLOAD_MISMATCH:${partition.identity}`);
  const dates = new Set<string>();
  let previousDate = '';
  for (const row of payload.rows) {
    const date = String(row['date']);
    if (date < partition.from || date > partition.to) findings.push(`DATE_BOUNDARY:${partition.identity}:${date}`);
    if (dates.has(date)) findings.push(`DUPLICATE_DATE:${partition.identity}:${date}`);
    if (previousDate && date <= previousDate) findings.push(`DATE_ORDER:${partition.identity}:${date}`);
    dates.add(date);
    previousDate = date;
    if (String(row['code']).slice(-6) !== partition.symbol || String(row['adjustflag']) !== partition.expectedAdjustflag) findings.push(`IDENTITY:${partition.identity}:${date}`);
    for (const field of ['open', 'high', 'low', 'close', 'preclose', 'volume', 'amount']) if (!Number.isFinite(Number(row[field]))) findings.push(`FIELD:${partition.identity}:${date}:${field}`);
    const open = Number(row['open']); const high = Number(row['high']); const low = Number(row['low']); const close = Number(row['close']);
    if (low > Math.min(open, close) || high < Math.max(open, close) || low > high) findings.push(`OHLC_ORDER:${partition.identity}:${date}`);
    if (Number(row['volume']) < 0 || Number(row['amount']) < 0) findings.push(`NEGATIVE_FLOW:${partition.identity}:${date}`);
    if (!['0', '1'].includes(String(row['tradestatus'])) || !['0', '1'].includes(String(row['isST']))) findings.push(`STATE:${partition.identity}:${date}`);
  }
  if (payload.rows.length === 0) {
    validEmpty += 1;
    if (!partition.structuralEmpty) findings.push(`UNPROVEN_EMPTY:${partition.identity}`);
  } else valid += 1;
  rows += payload.rows.length;
}
if (authorizationIdentities.size > 0 && (authorizationIdentities.size !== 1 || !/^[a-f0-9]{64}$/u.test([...authorizationIdentities][0] ?? ''))) findings.push('AUTHORIZATION_IDENTITY_NOT_UNIQUE');
const result = { schemaVersion: 'dlv3.stage11-early-ohlc-verification.v1', expectedPartitions: 1524, valid, validEmpty, missingOrInvalid: findings.length, rows, authorizationSha256: authorizationIdentities.size === 1 ? [...authorizationIdentities][0] : null, findings: findings.slice(0, 200), passed: findings.length === 0 };
process.stdout.write(`${JSON.stringify(result)}\n`);
if (!result.passed) process.exitCode = 1;
