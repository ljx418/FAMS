#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { buildStage17aMetadataPlan } from '../../../src/research/dividend-low-vol-stock-v3/qualification/metadata-plan.js';

const BACKEND_ROOT = resolve(import.meta.dirname, '../../..');
const WORKSPACE_ROOT = resolve(BACKEND_ROOT, '..');
const AUTH = resolve(WORKSPACE_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/64_STAGE17A_C0_AUTHORIZATION_RECEIPT.json');
const CONTRACT = resolve(WORKSPACE_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/60_STAGE17A_INDEPENDENT_QUALIFICATION_CONTRACT.md');
const OUTPUT = resolve(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/stage17a/2010-2017/metadata-request-plan.json');
const sha = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const expected = {
  authorization: '0e3d98d83684cc14c2f3f33468c994883c052d397e27cdedff84f5c1aeaa3d1c',
  contract: '5dadb6119577df331aedb08c2263d8e5af7f909114ab55b2f60ba64b17e381d6',
};
if (sha(readFileSync(AUTH)) !== expected.authorization) throw new Error('STAGE17A_AUTHORIZATION_MISMATCH');
if (sha(readFileSync(CONTRACT)) !== expected.contract) throw new Error('STAGE17A_INPUT_IDENTITY_MISMATCH');
const receipt = JSON.parse(readFileSync(AUTH, 'utf8')) as { authorized?: boolean; implementationOwner?: string; valueOpenBudget?: number };
if (receipt.authorized !== true || receipt.implementationOwner !== 'Codex' || receipt.valueOpenBudget !== 1) {
  throw new Error('STAGE17A_AUTHORIZATION_MISMATCH');
}
const plan = buildStage17aMetadataPlan();
const bytes = `${JSON.stringify(plan, null, 2)}\n`;
if (existsSync(OUTPUT)) {
  const prior = readFileSync(OUTPUT, 'utf8');
  if (prior !== bytes) throw new Error('STAGE17A_METADATA_PLAN_IMMUTABLE');
} else {
  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, bytes, { encoding: 'utf8', flag: 'wx' });
}
process.stdout.write(`${JSON.stringify({
  status: plan.status,
  output: OUTPUT,
  expectedRequestCount: plan.expectedRequestCount,
  requestIdentitySetSha256: plan.requestIdentitySetSha256,
  planSha256: sha(bytes),
  counters: plan.counters,
})}\n`);

