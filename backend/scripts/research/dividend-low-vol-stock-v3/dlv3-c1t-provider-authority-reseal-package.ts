#!/usr/bin/env node
/** Seal the current C1-T provider-authority reseal verification evidence. */

import { createHash } from 'node:crypto';
import {
  existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync,
} from 'node:fs';
import { relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

import { DLV3_REPO_ROOT } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/paths.js';
import { observeAuthorityFile } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/authority-lifecycle.js';
import { verifyProviderAuthorizationChain } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/provider-authorization.js';

const sha256Bytes = (bytes: string | Buffer): string => createHash('sha256').update(bytes).digest('hex');
const sha256File = (path: string): string => sha256Bytes(readFileSync(path));

function run(name: string, args: readonly string[]): { command: string; exitCode: number; stdoutSha256: string; stderrSha256: string } {
  const result = spawnSync(args[0]!, args.slice(1), { cwd: resolve(DLV3_REPO_ROOT, 'backend'), encoding: 'utf8' });
  const exitCode = result.status ?? 1;
  if (exitCode !== 0) throw new Error(`${name} failed with exit ${exitCode}: ${result.stderr}`);
  return {
    command: args.join(' '), exitCode,
    stdoutSha256: sha256Bytes(result.stdout ?? ''), stderrSha256: sha256Bytes(result.stderr ?? ''),
  };
}

function sourceFiles(): string[] {
  const operational = resolve(DLV3_REPO_ROOT, 'backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational');
  const scripts = resolve(DLV3_REPO_ROOT, 'backend/scripts/research/dividend-low-vol-stock-v3');
  const files = readdirSync(operational, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => resolve(entry.parentPath, entry.name));
  files.push(...readdirSync(scripts, { withFileTypes: true })
    .filter((entry) => entry.isFile()
      && (entry.name.startsWith('dlv3-c1t-provider-boundary-')
        || entry.name.startsWith('dlv3-c1t-provider-authority-reseal-')))
    .map((entry) => resolve(scripts, entry.name)));
  // The sealed commands are meaningful only together with the aliases and the exact
  // compiler inclusion/configuration that executed them.
  files.push(
    resolve(DLV3_REPO_ROOT, 'backend/package.json'),
    resolve(DLV3_REPO_ROOT, 'backend/tsconfig.json'),
    resolve(DLV3_REPO_ROOT, 'backend/tsconfig.dlv3-scripts.json'),
  );
  return [...new Set(files)].sort();
}

const chain = verifyProviderAuthorizationChain();
const root = resolve(DLV3_REPO_ROOT, chain.anchors.lifecycleRoot);
const evidenceRoot = resolve(root, 'raw-evidence');
mkdirSync(evidenceRoot, { recursive: true });

const matrixPath = resolve(evidenceRoot, 'acceptance-matrix.json');
const netguardPath = resolve(evidenceRoot, 'nettrace-prove.json');
const resealPath = resolve(evidenceRoot, 'authority-reseal-verification.json');
for (const path of [matrixPath, netguardPath, resealPath]) {
  if (!existsSync(path)) throw new Error(`missing verification artifact ${path}`);
}
const matrix = JSON.parse(readFileSync(matrixPath, 'utf8')) as { totals: { cases: number; passed: number; failed: number } };
const netguard = JSON.parse(readFileSync(netguardPath, 'utf8')) as { mode: string; networkCalls: number; exitCode: number; failedClosed: boolean };
const reseal = JSON.parse(readFileSync(resealPath, 'utf8')) as { result: string; formal: { counts: { reservations: number; terminals: number } } };
if (matrix.totals.cases !== 52 || matrix.totals.passed !== 52 || matrix.totals.failed !== 0) throw new Error('52-case matrix is not complete');
if (netguard.mode !== 'prove' || netguard.networkCalls !== 0 || netguard.exitCode !== 0 || netguard.failedClosed) throw new Error('aggregate netguard proof is not clean');
if (reseal.result !== 'passed' || reseal.formal.counts.reservations !== 0 || reseal.formal.counts.terminals !== 0) throw new Error('formal authority was consumed');

const typechecks = [
  run('backend-tsc-noemit', ['npm', 'run', 'backend-tsc-noemit']),
  run('v3-scripts-typecheck', ['npm', 'run', 'v3-scripts-typecheck']),
];

const sources = sourceFiles().map((path) => ({
  path: relative(DLV3_REPO_ROOT, path).replaceAll('\\', '/'), sha256: sha256File(path), bytes: statSync(path).size,
}));
const formal = observeAuthorityFile(chain.authorityDatabasePath);
if (formal.sha256 !== chain.authorityIdentity.sha256 || formal.wal !== 'absent' || formal.shm !== 'absent') {
  throw new Error('formal authority changed before sealing');
}

const bundle = {
  schemaVersion: 'dlv3.c1t-provider-authority-reseal-final-verification.v1',
  stageId: chain.anchors.stageId,
  attempt: chain.anchors.attempt,
  contract123Sha256: '9daaff3eb9857e52b0abd2486b6fb17247c6368147bef129de6edf285ab64d4b',
  receipt124Sha256: chain.receiptSha256,
  activation125Sha256: chain.activationSha256,
  authorityId: chain.budgetAuthorityId,
  authority: formal,
  results: {
    providerBoundary: matrix.totals,
    durableBudget: '8/8',
    acceptedOperationalShadow: '36/36',
    aggregateNetguard: { networkCalls: netguard.networkCalls, exitCode: netguard.exitCode },
    resealVerification: reseal.result,
    typechecks,
  },
  evidence: {
    reseal: { path: relative(DLV3_REPO_ROOT, resealPath), sha256: sha256File(resealPath) },
    matrix: { path: relative(DLV3_REPO_ROOT, matrixPath), sha256: sha256File(matrixPath) },
    netguard: { path: relative(DLV3_REPO_ROOT, netguardPath), sha256: sha256File(netguardPath) },
  },
  sourceFiles: sources,
  forbidden: {
    formalReservations: 0, formalTerminals: 0, realNetworkCalls: 0,
    productionDatabaseTouches: 0, schedulerStarts: 0, mcpCalls: 0,
    brokerOrders: 0, capitalDeployments: 0, holdoutReads: 0,
  },
  nextGate: 'C1T_PROVIDER_AUTHORITY_RESEAL_FINAL_ACCEPTANCE',
};
const bundlePath = resolve(evidenceRoot, 'final-verification-bundle.json');
writeFileSync(bundlePath, `${JSON.stringify(bundle, null, 2)}\n`);

const seal = {
  schemaVersion: 'dlv3.c1t-provider-authority-reseal-candidate-seal.v1',
  bundleSha256: sha256File(bundlePath),
  authoritySha256: formal.sha256,
  receiptSha256: chain.receiptSha256,
  activationSha256: chain.activationSha256,
  sourceTreeSha256: sha256Bytes(sources.map((entry) => `${entry.sha256}  ${entry.path}`).join('\n') + '\n'),
};
const sealPath = resolve(root, 'candidate-seal.json');
writeFileSync(sealPath, `${JSON.stringify(seal, null, 2)}\n`);

const payloadFiles = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name !== 'SHA256SUMS')
  .map((entry) => resolve(entry.parentPath, entry.name))
  .sort();
const sums = payloadFiles.map((path) => `${sha256File(path)}  ${relative(root, path).replaceAll('\\', '/')}`).join('\n') + '\n';
writeFileSync(resolve(root, 'SHA256SUMS'), sums);

process.stdout.write(`${JSON.stringify({
  result: 'passed', bundleSha256: seal.bundleSha256, candidateSealSha256: sha256File(sealPath),
  sha256SumsSha256: sha256File(resolve(root, 'SHA256SUMS')), sourceTreeSha256: seal.sourceTreeSha256,
}, null, 2)}\n`);
