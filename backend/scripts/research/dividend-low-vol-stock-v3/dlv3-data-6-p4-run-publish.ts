#!/usr/bin/env node
/** Atomically publish the independently accepted P4-RUN replacement. */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const BACKEND_ROOT = resolve(join(new URL(import.meta.url).pathname, '..', '..', '..', '..'));
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const RUNS = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs');
const argv = process.argv.slice(2);
const arg = (name: string): string => {
  const index = argv.indexOf(`--${name}`);
  if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`);
  return argv[index + 1]!;
};
const SOURCE = resolve(arg('source'));
const RUN_ID = arg('run-id');
const ACCEPTED_AT = arg('accepted-at');
const TARGET = join(RUNS, RUN_ID);
const STAGING = join(RUNS, `.staging-${RUN_ID}`);
const sha256 = (bytes: string | Buffer): string => createHash('sha256').update(bytes).digest('hex');
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const writeJson = (path: string, value: unknown): void => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
const listFiles = (root: string, prefix = ''): string[] => {
  const result: string[] = [];
  for (const name of readdirSync(join(root, prefix)).sort()) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (statSync(join(root, path)).isDirectory()) result.push(...listFiles(root, path));
    else result.push(path);
  }
  return result.sort();
};
const pathIndependentHash = (entries: Array<{ path: string; sha256: string; bytes: number }>): string =>
  sha256(entries.slice().sort((a, b) => a.path.localeCompare(b.path)).map((entry) => `${entry.sha256}  ${entry.bytes}  ${entry.path}\n`).join(''));

if (!basename(SOURCE).startsWith('P4-RUN-CODEX-FIX-')) throw new Error(`FORMAL_SOURCE_REFUSED: ${SOURCE}`);
if (!RUN_ID.startsWith('P4-RUN-G6-CODEX-') || RUN_ID.includes('/') || RUN_ID.includes('..')) throw new Error(`FORMAL_RUN_ID_REFUSED: ${RUN_ID}`);
if (dirname(TARGET) !== RUNS || existsSync(TARGET) || existsSync(STAGING)) throw new Error(`FORMAL_TARGET_EXISTS_OR_UNSAFE: ${TARGET}`);
const existing = readdirSync(RUNS).filter((name) => name.startsWith('P4-RUN-G6-CODEX-'));
if (existing.length > 0) throw new Error(`FORMAL_BUDGET_EXHAUSTED: ${existing.join(', ')}`);

const checkpoint = readFileSync(join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/CURRENT_STAGE_CHECKPOINT.md'), 'utf8');
const block = checkpoint.slice(checkpoint.indexOf('p4RunCodexFix:'));
const value = (key: string): string => (new RegExp(`^\\s{2}${key}:\\s*(.+)$`, 'm').exec(block)?.[1] ?? '').trim();
if (value('authorized') !== 'true' || value('owner') !== 'Codex' || Number(value('formalPerformanceCandidateBudget')) !== 1) {
  throw new Error('FORMAL_PUBLICATION_UNAUTHORIZED');
}

const sourceSeal = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: SOURCE, encoding: 'utf8' });
if (sourceSeal.status !== 0) throw new Error(`SOURCE_SEAL_FAILED: ${sourceSeal.stderr || sourceSeal.stdout}`);
const sourceSealSha256 = sha256(readFileSync(join(SOURCE, 'SHA256SUMS')));
const sourceCandidate = readJson<Record<string, unknown>>(join(SOURCE, 'CANDIDATE.json'));
const sourceStatus = readJson<{ status: string; allGreen: boolean; blockers: string[] }>(join(SOURCE, 'STATUS.json'));
const independent = readJson<{ verdict: string; findingsCount: number; mutationsDetected: number }>(join(SOURCE, 'evidence/p4-run-independent-verification.json'));
if (sourceStatus.status !== 'P4_GATE_6_CANDIDATE_AWAITING_CODEX' || !sourceStatus.allGreen || sourceStatus.blockers.length !== 0
  || independent.verdict !== 'VERIFIED' || independent.findingsCount !== 0 || independent.mutationsDetected !== 5) {
  throw new Error('FORMAL_SOURCE_NOT_ACCEPTABLE');
}

mkdirSync(STAGING);
cpSync(SOURCE, STAGING, { recursive: true });
const oldSeal = join(STAGING, 'SHA256SUMS');
writeFileSync(oldSeal, '', 'utf8');
const publisherRelative = 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-run-publish.ts';
const publisherBytes = readFileSync(join(REPO_ROOT, publisherRelative));
const publisherDestination = join(STAGING, 'source-surface', publisherRelative);
mkdirSync(dirname(publisherDestination), { recursive: true });
writeFileSync(publisherDestination, publisherBytes);
const closurePath = join(STAGING, 'evidence/p4-run-source-closure.json');
const closureReport = readJson<{ roots: string[]; files: Array<{ path: string; sha256: string; bytes: number }>; fileCount: number; treeDigest: string }>(closurePath);
const updatedClosureFiles = [...closureReport.files, { path: publisherRelative, sha256: sha256(publisherBytes), bytes: publisherBytes.length }]
  .filter((entry, index, all) => all.findIndex((candidate) => candidate.path === entry.path) === index)
  .sort((a, b) => a.path.localeCompare(b.path));
const updatedClosure = {
  ...closureReport,
  roots: [...new Set([...closureReport.roots, publisherRelative])].sort(),
  files: updatedClosureFiles,
  fileCount: updatedClosureFiles.length,
  treeDigest: pathIndependentHash(updatedClosureFiles),
};
writeJson(closurePath, updatedClosure);
writeJson(join(STAGING, 'CODEX_ACCEPTANCE.json'), {
  schemaVersion: 'dividend_low_vol_stock_v3.gate6-codex-acceptance.v1',
  runId: RUN_ID,
  acceptedAt: ACCEPTED_AT,
  acceptedBy: 'Codex',
  sourceScratch: relative(REPO_ROOT, SOURCE),
  sourceScratchSealSha256: sourceSealSha256,
  verdict: 'ACCEPTED',
  conditions: {
    allGreen: true,
    blockers: 0,
    holdoutReads: 0,
    independentVerifier: 'VERIFIED',
    independentFindings: 0,
    mutationsDetected: 5,
    formalCandidateBudgetConsumed: 1,
  },
  downstreamEntryAllowed: false,
  note: 'Gate 6 is accepted. Production, frontend, MCP, broker, strategy registration, hold-out and live-trading entry remain separately locked.',
});
const packetPath = join(STAGING, 'CANDIDATE_PACKET.md');
const packet = readFileSync(packetPath, 'utf8')
  .replace('the P4-RUN Codex replacement scratch candidate', 'the accepted P4-RUN Gate 6 formal candidate')
  .replace(/- run id: `[^`]+`/, `- run id: \`${RUN_ID}\``)
  .replace(/- attempt: CODEX_FIX[^\n]*/, '- attempt: CODEX_ACCEPTED_FORMAL (the only formal performance candidate; budget 1/1 consumed)')
  .replace(/- status: `[^`]+`/, '- status: `P4_GATE_6_ACCEPTED`')
  .replace(/- candidate: `[^`]+`/, `- candidate: \`${relative(REPO_ROOT, TARGET)}\``);
writeFileSync(packetPath, packet, 'utf8');

const excluded = new Set(['SHA256SUMS', 'payload-manifest.json', 'CANDIDATE.json', 'STATUS.json']);
const payloadEntries = listFiles(STAGING).filter((path) => !excluded.has(path)).map((path) => ({
  path, sha256: sha256(readFileSync(join(STAGING, path))), bytes: statSync(join(STAGING, path)).size,
}));
const payloadTreeDigest = pathIndependentHash(payloadEntries);
writeJson(join(STAGING, 'payload-manifest.json'), {
  schemaVersion: 'dividend_low_vol_stock_v3.p4-run-payload-manifest.v1',
  runId: RUN_ID,
  definition: 'explicit payload set excluding payload-manifest.json, CANDIDATE.json, STATUS.json and SHA256SUMS',
  fileCount: payloadEntries.length,
  files: payloadEntries,
  payloadTreeDigest,
});
writeJson(join(STAGING, 'CANDIDATE.json'), {
  ...sourceCandidate,
  runId: RUN_ID,
  attempt: 'CODEX_ACCEPTED_FORMAL',
  candidateDirectory: relative(REPO_ROOT, TARGET),
  status: 'P4_GATE_6_ACCEPTED',
  formalPerformanceCandidatePublished: true,
  formalPerformanceCandidateBudgetConsumed: true,
  governance: { gateAccepted: true, gateAcceptedBy: 'Codex', gateAcceptedAt: ACCEPTED_AT, downstreamEntryAllowed: false },
  sourceClosure: updatedClosure,
  changedFiles: [...new Set([...(sourceCandidate['changedFiles'] as string[]), publisherRelative])].sort(),
  hashes: { ...(sourceCandidate['hashes'] as Record<string, unknown>), payloadTreeDigest, payloadFileCount: payloadEntries.length },
});
writeJson(join(STAGING, 'STATUS.json'), {
  schemaVersion: 'dividend_low_vol_stock_v3.p4-run-status.v1',
  runId: RUN_ID,
  attempt: 'CODEX_ACCEPTED_FORMAL',
  status: 'P4_GATE_6_ACCEPTED',
  allGreen: true,
  blockers: [],
  gateAccepted: true,
  gateAcceptedBy: 'Codex',
  downstreamEntryAllowed: false,
});

const sealed = listFiles(STAGING).filter((path) => path !== 'SHA256SUMS');
writeFileSync(join(STAGING, 'SHA256SUMS'), `${sealed.map((path) => `${sha256(readFileSync(join(STAGING, path)))}  ${path}`).join('\n')}\n`, 'utf8');
renameSync(STAGING, TARGET);
const finalSeal = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: TARGET, encoding: 'utf8' });
const recomputed = pathIndependentHash(listFiles(TARGET).filter((path) => !excluded.has(path)).map((path) => ({
  path, sha256: sha256(readFileSync(join(TARGET, path))), bytes: statSync(join(TARGET, path)).size,
})));
const sourceSealAfter = sha256(readFileSync(join(SOURCE, 'SHA256SUMS')));
if (finalSeal.status !== 0 || recomputed !== payloadTreeDigest || sourceSealAfter !== sourceSealSha256) {
  throw new Error(`FORMAL_POSTPUBLISH_FAILED: seal=${finalSeal.status} payload=${recomputed === payloadTreeDigest} source=${sourceSealAfter === sourceSealSha256}`);
}
process.stdout.write(JSON.stringify({ runId: RUN_ID, target: relative(REPO_ROOT, TARGET), status: 'P4_GATE_6_ACCEPTED', payloadTreeDigest, sealedFiles: sealed.length, sourceScratchUnchanged: true }, null, 2) + '\n');
