#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SELECTED_IDENTITY, STAGE12, STAGE12_BROAD_SHA256, WINDOW_TO, parseArg, sha256 } from './dlv3-data-13-common.js';

const output = parseArg('output'); const source = resolve(STAGE12, 'evidence/broad-results.json'); const bytes = readFileSync(source); if (sha256(bytes) !== STAGE12_BROAD_SHA256) throw new Error('STAGE13_STAGE12_HASH_DRIFT'); const parsed = JSON.parse(bytes.toString('utf8')) as { candidateDetail: { identity: string; targets: unknown[] } }; if (parsed.candidateDetail.identity !== SELECTED_IDENTITY) throw new Error('STAGE13_STAGE12_IDENTITY_MISMATCH'); const payload = { schemaVersion: 'dlv3.stage13-targets-only.v1', sourceSha256: STAGE12_BROAD_SHA256, selectedIdentity: SELECTED_IDENTITY, maximumFactDate: WINDOW_TO, containsPerformanceValues: false, targets: parsed.candidateDetail.targets }; writeFileSync(output, `${JSON.stringify(payload, null, 2)}\n`); process.stdout.write(`${JSON.stringify({ targets: payload.targets.length, sha256: sha256(readFileSync(output)) })}\n`);
