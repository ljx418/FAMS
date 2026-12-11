#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw new Error('candidate path required');
const catalog = JSON.parse(readFileSync(resolve(root, 'catalog.json'), 'utf8')) as { catalog: Array<Record<string, unknown>> };
const packet = JSON.parse(readFileSync(resolve(root, 'audit-packet.json'), 'utf8')) as Record<string, unknown> & { contentHash: string };
const canonical = (value: unknown): string => JSON.stringify(Array.isArray(value) ? value.map((row) => JSON.parse(canonical(row))) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, JSON.parse(canonical(child))])) : value);
assert.deepEqual(catalog.catalog.map((row) => row['versionId']), ['U2', 'V3', 'X2', 'X2Q']);
assert.equal(catalog.catalog.every((row) => row['eligibility'] === 'production_ineligible'), true);
assert.equal(catalog.catalog.find((row) => row['versionId'] === 'X2Q')?.['lifecycle'], 'retired_qualification');
assert.equal((catalog.catalog.find((row) => row['versionId'] === 'X2Q')?.['metrics'] as Record<string, number>)['maxDrawdown'], 0.24244140097606381);
const { contentHash, userId: _userId, ...payload } = packet;
assert.equal(contentHash, createHash('sha256').update(canonical(payload)).digest('hex'));
assert.deepEqual(Object.values(packet['capabilities'] as Record<string, boolean>), [false, false, false, false, false, false]);
process.stdout.write(`${JSON.stringify({ schemaVersion: 'dlv3.maint1-independent-verification.v1', findings: [], verified: true })}\n`);

