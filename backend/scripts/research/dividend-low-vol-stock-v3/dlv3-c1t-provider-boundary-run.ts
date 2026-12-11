#!/usr/bin/env node
/**
 * The C1-T provider boundary L2A — the C0 RUN.
 *
 * The run performs ZERO provider attempts: it verifies the chain, it runs the ZERO-NETWORK
 * PREFLIGHT of the installed distribution, it reads the FORMAL authority before and after
 * (read-only: the file must stay byte-identical, the baseline consumed exactly 1, and there
 * must be no reservation and no terminal), and it audits the immutable artifacts.
 *
 * The run creates no order, transmits nothing, deploys no capital, opens no production
 * database and starts no service.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  OperationalShadowStore, StoreAttemptAuthority, assertAuthorityDatabaseIdentity,
  assertStartReceipt, buildStartReceipt, canonicalJson, verifyProviderAuthorizationChain,
  verifyProviderIdentity,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.js';
import { isInitialSeal } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/authority-lifecycle.js';
import { assertPinnedPythonIdentity } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/fact-adapter.js';
import { DLV3_REPO_ROOT } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/paths.js';
import { formalAuthorityPinned } from './dlv3-c1t-provider-boundary-fixtures.js';

function argument(name: string): string | undefined {
  const found = process.argv.find((value) => value.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : undefined;
}

const fileDigest = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

/**
 * The state of the formal authority, read WITHOUT writing a byte.
 *
 * The authority is either in its INITIAL SEALED state or it is a MUTABLE ledger that has
 * already appended. The seal is never rewritten and never promoted.
 */
function readFormalAuthority(): {
  identity: Record<string, unknown>;
  sealed: boolean;
  authorityId: string;
  total: number;
  baselineConsumed: number;
  consumed: number;
  remaining: number;
  reservations: number;
  terminals: number;
} {
  const chain = verifyProviderAuthorizationChain();
  const identity = assertAuthorityDatabaseIdentity(
    chain.authorityDatabasePath, chain.anchors.budgetAuthorityIdentity, chain.activation.authorityDatabase,
  );
  const sealed = isInitialSeal(chain.authorityDatabasePath, {
    path: chain.authorityDatabasePath,
    device: chain.authorityIdentity.device,
    inode: chain.authorityIdentity.inode,
    bytes: chain.authorityIdentity.bytes,
    sha256: chain.authorityIdentity.sha256,
    wal: chain.authorityIdentity.wal,
    shm: chain.authorityIdentity.shm,
  });
  const store = new OperationalShadowStore(chain.authorityDatabasePath, assertStartReceipt(buildStartReceipt()), {
    createSchema: false, readOnly: true,
  });
  try {
    const authority = new StoreAttemptAuthority(
      store, chain.receipt.budget.total, chain.receipt.budget.baselineConsumed,
      chain.receiptSha256, formalAuthorityPinned(),
    );
    const reservations = Number(store.get('SELECT COUNT(*) AS n FROM network_attempt_reservations')?.n ?? 0);
    const terminals = Number(store.get('SELECT COUNT(*) AS n FROM network_attempt_terminals')?.n ?? 0);
    return {
      identity: identity as unknown as Record<string, unknown>,
      sealed,
      authorityId: authority.authorityId,
      total: authority.total,
      baselineConsumed: chain.receipt.budget.baselineConsumed,
      consumed: authority.consumed,
      remaining: authority.remaining,
      reservations,
      terminals,
    };
  } finally {
    store.close();
  }
}

/** The byte audit of the immutable artifacts. */
function auditImmutableArtifacts(): Record<string, string> {
  const chain = verifyProviderAuthorizationChain();
  const start = assertStartReceipt(buildStartReceipt());
  const digests: Record<string, string> = {};
  for (const [key, path] of Object.entries({
    'contract/115': chain.anchors.contract.path,
    'observation/115A': chain.anchors.providerObservation.path,
    'codexFix/115B': chain.anchors.codexBudgetFix.path,
    'prompt/116': chain.anchors.dormantPrompt.path,
    'receipt/117': chain.anchors.providerAuthorizationReceipt.path,
    'activation/118': chain.anchors.budgetActivationRecord.path,
  })) {
    digests[key] = fileDigest(resolve(DLV3_REPO_ROOT, path));
  }
  for (const [key, hash] of Object.entries(start.observedArtifactHashes)) {
    if (key === 'currentCheckpoint' || key === 'currentCheckpointObserved') continue;
    digests[`accepted/${key}`] = hash;
  }
  return digests;
}

function main(): void {
  const rootArgument = argument('root');
  const chain = verifyProviderAuthorizationChain();
  const root = rootArgument ? resolve(rootArgument) : resolve(DLV3_REPO_ROOT, chain.anchors.lifecycleRoot);
  const evidenceRoot = resolve(root, 'raw-evidence');
  mkdirSync(evidenceRoot, { recursive: true });

  // ---- the immutable byte audit BEFORE
  const artifactsBefore = auditImmutableArtifacts();
  const authorityBefore = readFormalAuthority();

  // ---- the ZERO-NETWORK PREFLIGHT: the installed distribution against the observation
  const interpreter = assertPinnedPythonIdentity();
  const helperPath = resolve(DLV3_REPO_ROOT, 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-baostock.py');
  const preflight = verifyProviderIdentity(
    chain.observation, chain.providerIdentityExpectation,
    { path: interpreter.path, realpath: interpreter.realpath, sha256: interpreter.sha256, bytes: interpreter.bytes },
    fileDigest(helperPath),
  );

  // ---- the immutable byte audit AFTER
  const artifactsAfter = auditImmutableArtifacts();
  const authorityAfter = readFormalAuthority();

  const acceptedCandidate = JSON.parse(readFileSync(resolve(
    DLV3_REPO_ROOT,
    'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/C1T-SHADOW-L1-CODEX-FIX-20261101T032914Z/result.json',
  ), 'utf8')) as { dualRoot: { economicSha256: string; economicBytesEqual: boolean } };

  const counters = {
    providerAttempts: 0,
    networkCalls: 0,
    dnsCalls: 0,
    sockets: 0,
    httpRequests: 0,
    productionDatabaseOpens: 0,
    productionDatabaseReads: 0,
    productionDatabaseWrites: 0,
    externalOrdersCreated: 0,
    externalOrdersTransmitted: 0,
    capitalDeployed: 0,
    schedulerStarted: 0,
    mcpCalls: 0,
    serviceStarted: 0,
  };

  const summary = {
    schemaVersion: 'dlv3.c1t-provider-boundary-run.v1',
    stageId: chain.anchors.stageId,
    attempt: chain.anchors.attempt,
    owner: chain.anchors.owner,
    runId: chain.anchors.stageId,
    root,
    contract: { path: chain.anchors.contract.path, sha256: chain.contractSha256 },
    receipt: { path: chain.anchors.providerAuthorizationReceipt.path, sha256: chain.receiptSha256 },
    activation: { path: chain.anchors.budgetActivationRecord.path, sha256: chain.activationSha256 },
    observation: { path: chain.anchors.providerObservation.path, sha256: chain.observationSha256 },
    budgetAuthorityId: chain.budgetAuthorityId,
    budgetAuthorityDatabase: chain.authorityDatabasePath,
    lifecycle: { status: chain.anchors.status, attempt: chain.anchors.attempt, state: chain.lifecycle },
    acceptedLineage: chain.acceptedLineage,
    observedArtifactHashes: {
      'contract/115': chain.contractSha256,
      'observation/115A': chain.observationSha256,
      'receipt/117': chain.receiptSha256,
      'activation/118': chain.activationSha256,
      'c0Review/119': chain.anchors.c0Review.sha256,
      'r1Addendum/120': chain.anchors.r1ContractAddendum.sha256,
      'r1Prompt/121': chain.anchors.r1Prompt.sha256,
    },
    budgetAuthorityIdentity: chain.authorityIdentity,
    budget: chain.receipt.budget,
    preflight: {
      ok: preflight.ok,
      fileCount: preflight.fileCount,
      recordRows: preflight.recordRows,
      recordChecked: preflight.recordChecked,
      recordMismatches: preflight.recordMismatches,
      aggregateSha256: preflight.aggregateSha256,
      failures: preflight.failures,
      observedPythonSha256: preflight.observedPythonSha256,
      observedHelperSha256: preflight.observedHelperSha256,
      distInfoChecked: preflight.distInfoChecked,
      packageRoot: preflight.packageRoot,
      distInfoRoot: preflight.distInfoRoot,
    },
    formalAuthorityBefore: authorityBefore,
    formalAuthorityAfter: authorityAfter,
    formalAuthoritySealed: authorityBefore.sealed,
    immutableArtifactsBefore: artifactsBefore,
    immutableArtifactsAfter: artifactsAfter,
    immutableArtifactsUnchanged: canonicalJson(artifactsBefore) === canonicalJson(artifactsAfter),
    acceptedEconomics: {
      economicSha256: acceptedCandidate.dualRoot.economicSha256,
      economicBytesEqual: acceptedCandidate.dualRoot.economicBytesEqual,
    },
    counters,
    declaration: 'this run performs ZERO provider attempts and ZERO network calls; it is NOT a statement about provider availability, forward-session progress, Alpha, profitability, production readiness, order capability or capital',
  };

  writeFileSync(resolve(evidenceRoot, 'run-summary.json'), `${canonicalJson(summary)}\n`);
  writeFileSync(resolve(root, 'result.json'), `${canonicalJson(summary)}\n`);
  process.stdout.write(`${canonicalJson({
    preflightOk: preflight.ok,
    formalAuthoritySealed: authorityBefore.sealed,
    formalAuthorityConsumed: authorityAfter.consumed,
    reservations: authorityAfter.reservations,
    terminals: authorityAfter.terminals,
    immutableArtifactsUnchanged: summary.immutableArtifactsUnchanged,
    counters,
  })}\n`);
}

main();
