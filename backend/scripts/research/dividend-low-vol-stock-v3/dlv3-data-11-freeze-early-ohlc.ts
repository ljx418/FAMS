#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/studies/contracts.js';

const argv = process.argv.slice(2);
const at = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return argv[index + 1]!; };
const planPath = resolve(at('plan'));
const root = resolve(at('root'));
const verificationPath = resolve(at('verification'));
const output = resolve(at('output'));
const sha = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const planBytes = readFileSync(planPath);
const plan = JSON.parse(planBytes.toString('utf8')) as { expectedPartitions: number; identitySetSha256: string; partitions: Array<{ identity: string; symbol: string; year: number; from: string; to: string; structuralEmpty: boolean }> };
const verificationBytes = readFileSync(verificationPath);
const verification = JSON.parse(verificationBytes.toString('utf8')) as { passed: boolean; expectedPartitions: number; rows: number; valid: number; validEmpty: number; authorizationSha256: string };
if (sha(planBytes) !== '42c355e8b61a0dd5e346fd6a948e9cbe9b5f232cf79f7b76743b2c056a495f1c') throw new Error('STAGE11_EARLY_PLAN_HASH_MISMATCH');
if (!verification.passed || verification.expectedPartitions !== 1524 || plan.expectedPartitions !== 1524 || plan.partitions.length !== 1524) throw new Error('STAGE11_EARLY_INPUT_NOT_VERIFIED');

const partitions = plan.partitions.map((partition) => {
  const relativeDirectory = partition.identity;
  const rawResponseBytes = readFileSync(resolve(root, relativeDirectory, 'raw-response.json'));
  const payloadBytes = readFileSync(resolve(root, relativeDirectory, 'payload.json'));
  const metadataBytes = readFileSync(resolve(root, relativeDirectory, 'metadata.json'));
  const metadata = JSON.parse(metadataBytes.toString('utf8')) as { authorizationSha256: string; planSha256: string; rawResponseSha256: string; payloadSha256: string };
  const payload = JSON.parse(payloadBytes.toString('utf8')) as { rowCount: number; rows: Array<{ date: string }> };
  if (metadata.authorizationSha256 !== verification.authorizationSha256
      || metadata.planSha256 !== sha(planBytes)
      || metadata.rawResponseSha256 !== sha(rawResponseBytes)
      || metadata.payloadSha256 !== sha(payloadBytes)
      || payload.rowCount !== payload.rows.length) throw new Error(`STAGE11_EARLY_PARTITION_DRIFT:${partition.identity}`);
  return {
    ...partition,
    relativeDirectory,
    state: payload.rows.length === 0 ? 'valid_empty' : 'valid',
    rowCount: payload.rows.length,
    minDate: payload.rows.map((row) => row.date).sort()[0] ?? null,
    maxDate: payload.rows.map((row) => row.date).sort().at(-1) ?? null,
    rawResponseSha256: metadata.rawResponseSha256,
    payloadSha256: metadata.payloadSha256,
    metadataSha256: sha(metadataBytes),
  };
});
const partitionIdentitySha256 = sha(canonicalJson(partitions.map((partition) => ({
  identity: partition.identity,
  state: partition.state,
  rowCount: partition.rowCount,
  rawResponseSha256: partition.rawResponseSha256,
  payloadSha256: partition.payloadSha256,
  metadataSha256: partition.metadataSha256,
}))));
const manifest = {
  schemaVersion: 'dlv3.stage11-early-ohlc-input-manifest.v1',
  status: 'VERIFIED_FROZEN_INPUT',
  planSha256: sha(planBytes),
  identitySetSha256: plan.identitySetSha256,
  authorizationSha256: verification.authorizationSha256,
  verificationSha256: sha(verificationBytes),
  counts: { partitions: partitions.length, valid: verification.valid, validEmpty: verification.validEmpty, rows: verification.rows },
  partitionIdentitySha256,
  holdoutReads: 0,
  productionTouches: 0,
  partitions,
};
writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ status: manifest.status, counts: manifest.counts, partitionIdentitySha256, output, sha256: sha(readFileSync(output)) })}\n`);
