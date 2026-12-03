import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { U2ForwardError } from './contracts.js';

export const U2_FORWARD_PLAN_SHA256 = '8a6fed93c19d91b9bcc8e1f96b55c58c206beffaa9d8200c40e2c4c5a9913f78';
const sha256 = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const canonical = (value: unknown): string => value === null || typeof value !== 'object' ? JSON.stringify(value) : Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(',')}}`;
const safe = (identity: string): string => identity.replaceAll('|', '__').replaceAll('/', '_');
export type PhysicalVerification = { partitionCount: number; valueBytes: number; valueHashSetSha256: string; byDomain: Record<string, number>; maximumObservedDate: string | null; minimumPriceEndDate: string | null };

export function verifyPhysicalExactSet(root: string): PhysicalVerification {
  const planPath = resolve(root, 'physical-acquisition-plan.json'), bytes = readFileSync(planPath);
  if (sha256(bytes) !== U2_FORWARD_PLAN_SHA256) throw new U2ForwardError('U2_FORWARD_PLAN_DRIFT', planPath);
  const plan = JSON.parse(bytes.toString('utf8')) as any, physical = resolve(root, 'physical-staging');
  const expected = new Set<string>((plan.partitions as Array<{ identity: string }>).map((row) => safe(row.identity)));
  const observed = new Set(readdirSync(physical, { withFileTypes: true }).filter((row) => row.isDirectory()).map((row) => row.name));
  const missing = [...expected].filter((row) => !observed.has(row)), extra = [...observed].filter((row) => !expected.has(row));
  if (missing.length || extra.length) throw new U2ForwardError('U2_FORWARD_PARTITION_EXACT_SET', `missing=${missing.length},extra=${extra.length}`);
  const hashes: string[] = [], byDomain: Record<string, number> = {}; let valueBytes = 0, maximumObservedDate: string | null = null, minimumPriceEndDate: string | null = null;
  for (const part of plan.partitions as any[]) {
    const envelopeBytes = readFileSync(resolve(physical, safe(part.identity), 'partition.json')); valueBytes += envelopeBytes.length;
    const text = envelopeBytes.toString('utf8'), envelope = JSON.parse(text) as any;
    if (envelope.planSha256 !== U2_FORWARD_PLAN_SHA256 || envelope.partition.identity !== part.identity) throw new U2ForwardError('U2_FORWARD_PARTITION_BINDING', part.identity);
    const marker = ',"value":', endMarker = ',"valueSha256":', start = text.indexOf(marker), end = text.indexOf(endMarker, start + marker.length);
    const valueHash = start >= 0 && end > start ? sha256(`${text.slice(start + marker.length, end)}\n`) : '';
    if (valueHash !== envelope.valueSha256) throw new U2ForwardError('U2_FORWARD_VALUE_HASH', part.identity);
    hashes.push(`${part.identity}:${envelope.valueSha256}`); byDomain[part.domain] = (byDomain[part.domain] ?? 0) + 1;
    if (part.domain === 'raw_ohlc_trade_state') {
      const fields: string[] = envelope.value.fields, dateIndex = fields.indexOf('date'), rows: string[][] = envelope.value.rows;
      const end = rows.at(-1)?.[dateIndex] ?? null;
      if (typeof end === 'string') {
        if (maximumObservedDate === null || end.localeCompare(maximumObservedDate) > 0) maximumObservedDate = end;
        if (minimumPriceEndDate === null || end.localeCompare(minimumPriceEndDate) < 0) minimumPriceEndDate = end;
      }
    }
  }
  return { partitionCount: plan.partitions.length, valueBytes, valueHashSetSha256: sha256(hashes.sort().join('\n')), byDomain, maximumObservedDate, minimumPriceEndDate };
}

