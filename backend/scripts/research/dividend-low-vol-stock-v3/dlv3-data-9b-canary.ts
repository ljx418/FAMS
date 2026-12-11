#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { validateCodeOnlyCanary } from '../../../src/research/dividend-low-vol-stock-v3/runtime/production-canary.js';
import { BlockedProductionForwardSnapshotAuthority, GATE9B_RELEASE_AUDIT_HASH } from '../../../src/research/dividend-low-vol-stock-v3/runtime/production-authority.js';

const value=(name:string):string=>{const i=process.argv.indexOf(name);return i>=0&&process.argv[i+1]?process.argv[i+1]!:''};
const asOf=value('--as-of');
if(!asOf)throw new Error('validate-only canary requires --as-of');
const receiptPath=resolve(value('--receipt')||'../docs/audits/production-incidents/H1A-20261027T224900+0800/08-H1A2-LOCK-ARCHIVAL-RECEIPT.json');
const receiptBytes=readFileSync(receiptPath);const receipt=JSON.parse(receiptBytes.toString('utf8')) as Record<string,unknown>;
const result=await validateCodeOnlyCanary({argv:process.argv.slice(2),request:{userId:value('--user-id')||'validate-only-user',instanceId:value('--instance-id')||'validate-only-instance',releaseAuditHash:GATE9B_RELEASE_AUDIT_HASH,asOf},receipt,receiptSha256:createHash('sha256').update(receiptBytes).digest('hex'),authority:new BlockedProductionForwardSnapshotAuthority()});
process.stdout.write(`${JSON.stringify({schemaVersion:'dlv3.stage9b-canary.v1',...result,receiptPath,networkReads:0,holdoutReads:0,schemaMigrations:0,mcpCalls:0,brokerCalls:0,ordersCreated:0})}\n`);
