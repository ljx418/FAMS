/**
 * DLV3 C1-T provider boundary — the CHECKPOINT-ANCHORED authorization chain.
 *
 * A prompt is dormant. The authority of this Stage is the CHECKPOINT together with the two
 * records it pins:
 *
 *   1. the provider authorization receipt (117): the human authorization, the contract, the
 *      observation, the ACCEPTED LINEAGE, the candidate root, the authority database and
 *      the budget;
 *   2. the budget activation record (118): the derived authority ID, the authority
 *      database identity and the baseline.
 *
 * The chain is ADDITIVE: it does not replace the accepted C1-T chain of contract 108, it
 * adds the provider authorization on top of it. The checkpoint is DISCOVERED from the
 * repository-owned constant path; the receipt and the activation are read from the paths
 * the CHECKPOINT pins; their physical SHA-256 values are recomputed here and compared.
 *
 * A caller-selected receipt path, a receipt that self-reports its own digest, an
 * implementation constant and a copied authority database are NOT authority. Every one of
 * them is refused before any writable database is opened and before any process is spawned.
 *
 * R1 — the FINITE CHECKPOINT LIFECYCLE (addendum 120 §2): the chain remains valid only in
 * the states the addendum names, and the immutable attempt, the owner, the budgets and the
 * capabilities must match the state. An unknown, a stale or an earlier awaiting-dispatch
 * state refuses.
 *
 * R1 — the ACCEPTED LINEAGE (F5) is consumed FROM THE RECEIPT and every pinned artifact is
 * physically hashed: the original authorization 110, the acceptance 114, the accepted
 * candidate seal and the accepted network evidence.
 */

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

import { C1TShadowError } from './contracts.js';
import { assertMutableAuthorityLedger } from './authority-lifecycle.js';
import { canonicalJson, sha256 } from './identity.js';
import { DLV3_BACKEND_ROOT, DLV3_REPO_ROOT } from './paths.js';
import type { OperationalShadowStore } from './store.js';
import {
  verifyProviderIdentity, type ProviderIdentityExpectation, type ProviderIdentityReport,
  type ProviderObservation,
} from './provider-identity.js';

type ReadOnlyDatabase = {
  prepare(sql: string): { get(...values: unknown[]): Record<string, unknown> | undefined; all(...values: unknown[]): unknown[] };
  close(): void;
};

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string, options: { readOnly: boolean; timeout: number }) => ReadOnlyDatabase;
};

/**
 * The repository-owned constant path of the authoritative checkpoint.
 *
 * It is the ONLY path that may be a constant: everything else is discovered from it.
 */
export const C1T_CHECKPOINT_PATH = 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/CURRENT_STAGE_CHECKPOINT.md' as const;

/** The FINITE lifecycle of the Stage (addendum 120 §2). */
export interface L2ALifecycleState {
  /** the immutable attempt the checkpoint must name in this state */
  readonly attempt: 'C0' | 'R1';
  /** the C0 must be consumed */
  readonly c0Consumed: true;
  /** the R1 must be consumed */
  readonly r1Consumed: boolean;
  /** the state needs the final Codex acceptance artifact named by the checkpoint */
  readonly requiresAcceptance: boolean;
}

export const L2A_LIFECYCLE: Readonly<Record<string, L2ALifecycleState>> = Object.freeze({
  C1T_PROVIDER_BOUNDARY_L2A_C0_IMPLEMENTING: Object.freeze({ attempt: 'C0', c0Consumed: true, r1Consumed: false, requiresAcceptance: false }),
  C1T_PROVIDER_BOUNDARY_L2A_C0_REVIEW: Object.freeze({ attempt: 'C0', c0Consumed: true, r1Consumed: false, requiresAcceptance: false }),
  C1T_PROVIDER_BOUNDARY_L2A_R1_IMPLEMENTING: Object.freeze({ attempt: 'R1', c0Consumed: true, r1Consumed: true, requiresAcceptance: false }),
  C1T_PROVIDER_BOUNDARY_L2A_R1_FINAL_REVIEW: Object.freeze({ attempt: 'R1', c0Consumed: true, r1Consumed: true, requiresAcceptance: false }),
  C1T_PROVIDER_BOUNDARY_L2A_DEVELOPMENT_ACCEPTED: Object.freeze({ attempt: 'R1', c0Consumed: true, r1Consumed: true, requiresAcceptance: true }),
});

/** The L2A block of the checkpoint. */
export interface L2ACheckpointAnchors {
  readonly stageId: string;
  readonly attempt: string;
  readonly owner: string;
  readonly implementationAuthorized: boolean;
  readonly authorizedBy: string;
  readonly contract: { readonly path: string; readonly sha256: string };
  readonly providerObservation: { readonly path: string; readonly sha256: string };
  readonly codexBudgetFix: { readonly path: string; readonly sha256: string };
  readonly dormantPrompt: { readonly path: string; readonly sha256: string };
  readonly providerAuthorizationReceipt: { readonly path: string; readonly sha256: string };
  readonly budgetActivationRecord: { readonly path: string; readonly sha256: string };
  readonly c0Review: { readonly path: string; readonly sha256: string };
  readonly r1ContractAddendum: { readonly path: string; readonly sha256: string };
  readonly r1Prompt: { readonly path: string; readonly sha256: string };
  /** Historical C0 root.  A later additive reseal must never overwrite it. */
  readonly c0CandidateRoot: string;
  readonly candidateRoot: string;
  readonly r1CandidateRoot: string;
  readonly budgetAuthorityDatabase: string;
  readonly budgetAuthorityIdentity: {
    readonly device: string; readonly inode: string; readonly bytes: number;
    readonly sha256: string; readonly wal: string; readonly shm: string;
  };
  readonly budgetAuthorityId: string;
  readonly c0BudgetRemaining: number;
  readonly r1BudgetRemaining: number;
  readonly r2Allowed: boolean;
  readonly formalCandidateBudget: number;
  readonly acceptedBaselineAttemptsConsumed: number;
  readonly maximumRemainingAttempts: number;
  readonly realNetworkAllowed: boolean;
  readonly productionDatabaseAllowed: boolean;
  readonly productionServiceSchedulerMcpBrokerOrderCapitalAllowed: boolean;
  readonly holdoutReuseAllowed: boolean;
  readonly nextGate: string;
  readonly acceptanceArtifact: { readonly path: string; readonly sha256: string } | null;
  /** the lifecycle state the checkpoint is in */
  readonly status: string;
  /** the run id of the checkpoint */
  readonly runId: string;
  /** the candidate root of the CURRENT attempt */
  readonly lifecycleRoot: string;
}

/** The refusal of a stale or unauthorized handoff. */
export function refusedHandoff(reason: string, detail: Record<string, unknown> = {}): C1TShadowError {
  return new C1TShadowError('C1T_SHADOW_START_NOT_VERIFIED', reason, detail);
}

/** The digest of a file. */
export function readDigest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * Parse the `key: value` pairs of one block of the checkpoint.
 *
 * The checkpoint is a markdown document with a YAML block. Only the flat scalar pairs and
 * the inline flow maps of the named block are read: the parser is deliberately small, and
 * it never evaluates anything.
 */
export function parseCheckpointBlock(text: string, block: string): Record<string, string | Record<string, string>> {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line === `${block}:` || line.startsWith(`${block}:`));
  if (start < 0) {
    throw refusedHandoff(`the checkpoint has no block ${block}`, { block });
  }
  const out: Record<string, string | Record<string, string>> = {};
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim() === '') continue;
    if (!/^ {2}\S/u.test(line)) break;
    const match = /^ {2}([A-Za-z0-9_]+):\s*(.*)$/u.exec(line);
    if (!match) continue;
    const key = match[1]!;
    const raw = match[2]!.trim();
    out[key] = raw.startsWith('{')
      ? raw.slice(1, -1).split(/,\s*(?=[A-Za-z0-9_]+:)/u).reduce<Record<string, string>>((accumulator, pair) => {
        const [pairKey, pairValue] = pair.split(':');
        if (pairKey === undefined || pairValue === undefined) return accumulator;
        accumulator[pairKey.trim()] = pairValue.trim().replace(/^'|'$/gu, '');
        return accumulator;
      }, {})
      : raw.replace(/^'|'$/gu, '');
  }
  return out;
}

/** The checkpoint anchors of the L2A Stage. */
export function readL2ACheckpointAnchors(options: { repoRoot?: string; text?: string } = {}): L2ACheckpointAnchors {
  const repoRoot = options.repoRoot ?? DLV3_REPO_ROOT;
  const checkpointPath = resolve(repoRoot, C1T_CHECKPOINT_PATH);
  if (options.text === undefined && !existsSync(checkpointPath)) {
    throw refusedHandoff('the authoritative checkpoint does not exist', { path: checkpointPath });
  }
  // The text may be INJECTED by the lifecycle fixtures: the state machine is proved with
  // synthetic checkpoints, and the production path always reads the file.
  const text = options.text ?? readFileSync(checkpointPath, 'utf8');
  const block = parseCheckpointBlock(text, 'c1tProviderBoundaryL2A');
  const coordinate = parseCheckpointBlock(text, 'programCoordinate');
  const status = /^status:\s*(\S+)$/mu.exec(text)?.[1] ?? '';
  const runId = /^runId:\s*(\S+)$/mu.exec(text)?.[1] ?? '';
  const required = (key: string): string => {
    const value = block[key];
    if (typeof value !== 'string' || value === '') {
      throw refusedHandoff(`the checkpoint does not pin ${key}`, { key });
    }
    return value;
  };
  const identity = block['budgetAuthorityIdentity'];
  if (identity === undefined || typeof identity === 'string') {
    throw refusedHandoff('the checkpoint does not pin the authority identity', {});
  }
  const stageId = coordinate['currentStage'] ?? '';
  if (stageId !== 'C1T-PROVIDER-BOUNDARY-L2A') {
    throw refusedHandoff('the checkpoint does not name the L2A stage in its program coordinate', { stageId });
  }
  if (!runId.startsWith(`${stageId}-`)) {
    throw refusedHandoff('the checkpoint run does not belong to the L2A stage', { runId });
  }
  const acceptancePath = block['c1tProviderBoundaryL2AAcceptanceArtifact'];
  const acceptanceSha = block['c1tProviderBoundaryL2AAcceptanceSha256'];
  const lifecycle = L2A_LIFECYCLE[status];
  if (!lifecycle) {
    throw refusedHandoff('the checkpoint status is not a state of this Stage', {
      status, allowed: Object.keys(L2A_LIFECYCLE),
    });
  }
  const attempt = required('attempt');
  if (attempt !== lifecycle.attempt) {
    throw refusedHandoff('the checkpoint attempt does not match its lifecycle state', {
      status, expected: lifecycle.attempt, observed: attempt,
    });
  }
  if (required('owner') !== 'ClaudeCode' || required('implementationAuthorized') !== 'true') {
    throw refusedHandoff('the checkpoint does not name ClaudeCode as the authorized owner', {});
  }
  const c0BudgetRemaining = Number(required('c0BudgetRemaining'));
  const r1BudgetRemaining = Number(required('r1BudgetRemaining'));
  if (lifecycle.c0Consumed && c0BudgetRemaining !== 0) {
    throw refusedHandoff('the state requires the C0 to be consumed', { c0BudgetRemaining });
  }
  if (lifecycle.r1Consumed && r1BudgetRemaining !== 0) {
    throw refusedHandoff('the state requires the R1 to be consumed', { r1BudgetRemaining });
  }
  if (!lifecycle.r1Consumed && r1BudgetRemaining !== 1) {
    throw refusedHandoff('the state requires exactly one R1 to remain', { r1BudgetRemaining });
  }
  if (required('r2Allowed') === 'true' || Number(required('formalCandidateBudget')) !== 0) {
    throw refusedHandoff('the checkpoint authorizes an R2 or a formal candidate', {});
  }
  if (required('realNetworkAllowed') === 'true'
    || required('productionDatabaseAllowed') === 'true'
    || required('productionServiceSchedulerMcpBrokerOrderCapitalAllowed') === 'true'
    || required('holdoutReuseAllowed') === 'true') {
    throw refusedHandoff('the checkpoint authorizes a forbidden capability', {});
  }
  return {
    stageId,
    attempt: required('attempt'),
    owner: required('owner'),
    implementationAuthorized: required('implementationAuthorized') === 'true',
    authorizedBy: required('authorizedBy'),
    contract: { path: required('contract'), sha256: required('contractSha256') },
    providerObservation: { path: required('providerObservation'), sha256: required('providerObservationSha256') },
    codexBudgetFix: { path: required('codexBudgetFix'), sha256: required('codexBudgetFixSha256') },
    dormantPrompt: { path: required('dormantPrompt'), sha256: required('dormantPromptSha256') },
    providerAuthorizationReceipt: { path: required('providerAuthorizationReceipt'), sha256: required('providerAuthorizationReceiptSha256') },
    budgetActivationRecord: { path: required('budgetActivationRecord'), sha256: required('budgetActivationRecordSha256') },
    c0Review: { path: required('c0Review'), sha256: required('c0ReviewSha256') },
    r1ContractAddendum: { path: required('r1ContractAddendum'), sha256: required('r1ContractAddendumSha256') },
    r1Prompt: { path: required('r1Prompt'), sha256: required('r1PromptSha256') },
    c0CandidateRoot: required('c0CandidateRoot'),
    candidateRoot: required('candidateRoot'),
    r1CandidateRoot: required('r1CandidateRoot'),
    budgetAuthorityDatabase: required('budgetAuthorityDatabase'),
    budgetAuthorityIdentity: {
      device: identity['device'] ?? '',
      inode: identity['inode'] ?? '',
      bytes: Number(identity['bytes'] ?? '0'),
      sha256: identity['sha256'] ?? '',
      wal: identity['wal'] ?? '',
      shm: identity['shm'] ?? '',
    },
    budgetAuthorityId: required('budgetAuthorityId'),
    c0BudgetRemaining: Number(required('c0BudgetRemaining')),
    r1BudgetRemaining: Number(required('r1BudgetRemaining')),
    r2Allowed: required('r2Allowed') === 'true',
    formalCandidateBudget: Number(required('formalCandidateBudget')),
    acceptedBaselineAttemptsConsumed: Number(required('acceptedBaselineAttemptsConsumed')),
    maximumRemainingAttempts: Number(required('maximumRemainingAttempts')),
    realNetworkAllowed: required('realNetworkAllowed') === 'true',
    productionDatabaseAllowed: required('productionDatabaseAllowed') === 'true',
    productionServiceSchedulerMcpBrokerOrderCapitalAllowed: required('productionServiceSchedulerMcpBrokerOrderCapitalAllowed') === 'true',
    holdoutReuseAllowed: required('holdoutReuseAllowed') === 'true',
    nextGate: required('nextGate'),
    acceptanceArtifact: typeof acceptancePath === 'string' && typeof acceptanceSha === 'string'
      ? { path: acceptancePath, sha256: acceptanceSha }
      : null,
    status,
    runId,
    lifecycleRoot: lifecycle === undefined
      ? required('candidateRoot')
      : lifecycle.attempt === 'C0' ? required('candidateRoot') : required('r1CandidateRoot'),
  };
}

/**
 * The candidate root of the CURRENT attempt.
 *
 * The C0 lives in the C0 root; the R1 lives in the R1 root. The authority database stays
 * where the activation put it: in the C0 root.
 */
export function currentCandidateRoot(anchors: L2ACheckpointAnchors): string {
  return anchors.lifecycleRoot;
}

/** The provider authorization receipt, as read from the checkpoint-pinned path. */
export interface ProviderAuthorizationReceipt {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly implementationAuthorized: boolean;
  readonly authorizedBy: string;
  readonly contract: { readonly path: string; readonly sha256: string; readonly version: string };
  readonly prompt: { readonly path: string; readonly sha256: string };
  readonly providerObservation: { readonly path: string; readonly sha256: string };
  readonly acceptedLineage: {
    readonly originalAuthorization110Sha256: string;
    readonly acceptance114Sha256: string;
    readonly acceptedCandidateSealSha256: string;
    readonly acceptedNetworkAttemptEvidence: string;
    readonly acceptedNetworkAttemptEvidenceSha256: string;
  };
  readonly candidateRoot: string;
  readonly budgetAuthorityDatabase: string;
  readonly budget: {
    readonly schemaVersion: string; readonly total: number; readonly baselineConsumed: number;
    readonly maximumRemaining: number; readonly baselineEvidenceSha256: string;
  };
  readonly providerIdentity: Omit<ProviderIdentityExpectation, 'helperSha256' | 'distInfoHashes'>;
  readonly budgets: {
    readonly c0Remaining: number; readonly r1Remaining: number; readonly r2Allowed: boolean;
    readonly formalCandidateBudget: number;
  };
  readonly capabilities: {
    readonly networkAllowed: boolean; readonly productionDatabaseAllowed: boolean;
    readonly productionServiceAllowed: boolean; readonly schedulerAllowed: boolean;
    readonly mcpAllowed: boolean; readonly brokerOrderAllowed: boolean; readonly capitalAllowed: boolean;
    readonly holdoutReuseAllowed: boolean;
  };
  readonly terminalGate: string;
}

/** The budget activation record, as read from the checkpoint-pinned path. */
export interface BudgetActivationRecord {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly authorizationReceipt: string;
  readonly authorizationReceiptSha256: string;
  readonly authoritySchemaVersion: string;
  readonly budgetAuthorityId: string;
  readonly derivationCanonicalJson: string;
  readonly authorityDatabase: {
    readonly path: string; readonly device: string; readonly inode: string; readonly bytes: number;
    readonly sha256: string; readonly wal: string; readonly shm: string;
  };
  readonly budget: {
    readonly total: number; readonly baselineConsumed: number; readonly remaining: number;
    readonly reservationRows: number; readonly terminalRows: number; readonly baselineEvidenceSha256: string;
  };
  readonly integrityCheck: string;
  readonly testOnly: boolean;
  readonly networkAllowed: boolean;
}

/** The verified authorization chain. */
export interface VerifiedProviderAuthorization {
  readonly anchors: L2ACheckpointAnchors;
  readonly receipt: ProviderAuthorizationReceipt;
  readonly receiptSha256: string;
  readonly activation: BudgetActivationRecord;
  readonly activationSha256: string;
  readonly observation: ProviderObservation;
  readonly observationSha256: string;
  readonly contractSha256: string;
  readonly contractText: string;
  readonly budgetAuthorityId: string;
  readonly authorityDatabasePath: string;
  readonly authorityIdentity: {
    readonly device: string; readonly inode: string; readonly bytes: number; readonly sha256: string;
    readonly wal: string; readonly shm: string;
  };
  readonly lifecycle: L2ALifecycleState;
  readonly acceptedLineage: Readonly<Record<string, string>>;
  readonly providerIdentityExpectation: ProviderIdentityExpectation;
}

/** The paths of the ACCEPTED LINEAGE, as the repository names them. */
const ACCEPTED_LINEAGE_PATHS = Object.freeze({
  originalAuthorization110Sha256: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/110_C1T_OPERATIONAL_SHADOW_C0_AUTHORIZATION_RECEIPT.json',
  acceptance114Sha256: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/114_C1T_OPERATIONAL_SHADOW_CODEX_FIX_ACCEPTANCE.md',
  acceptedCandidateSealSha256: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/C1T-SHADOW-L1-CODEX-FIX-20261101T032914Z/candidate-seal.json',
});

/**
 * The digest of the accepted BaoStock helper, read from the HASH-PINNED contract.
 *
 * It is not an implementation constant: the contract is the frozen source and its bytes are
 * verified against the checkpoint before the table is read.
 */
export function contractHelperSha256(contractText: string): string {
  const match = /pre-L2A BaoStock helper\s*\|\s*`([0-9a-f]{64})`/u.exec(contractText);
  if (!match) {
    throw refusedHandoff('the frozen contract does not pin the BaoStock helper digest', {});
  }
  return match[1]!;
}

/**
 * Verify the whole chain.
 *
 * Every digest is RECOMPUTED from the bytes on disk. Nothing is trusted because a file
 * says so.
 */
export function verifyProviderAuthorizationChain(options: { repoRoot?: string; text?: string } = {}): VerifiedProviderAuthorization {
  const repoRoot = options.repoRoot ?? DLV3_REPO_ROOT;
  const anchors = readL2ACheckpointAnchors({ repoRoot, text: options.text });

  // ---- the FINITE LIFECYCLE (addendum 120 §2) is enforced by the anchor parser; the
  //      acceptance artifact of the accepted state is checked here.
  const lifecycle = L2A_LIFECYCLE[anchors.status]!;
  if (lifecycle.requiresAcceptance) {
    if (!anchors.acceptanceArtifact) {
      throw refusedHandoff('the accepted state requires the final Codex acceptance artifact named by the checkpoint', {});
    }
    const acceptancePath = resolve(repoRoot, anchors.acceptanceArtifact.path);
    if (!existsSync(acceptancePath)) {
      throw refusedHandoff('the acceptance artifact of the accepted state does not exist', { path: acceptancePath });
    }
    if (readDigest(acceptancePath) !== anchors.acceptanceArtifact.sha256) {
      throw refusedHandoff('the acceptance artifact of the accepted state drifted', {
        expected: anchors.acceptanceArtifact.sha256, observed: readDigest(acceptancePath),
      });
    }
  }

  // ---- the pinned documents: their physical digests
  const pinnedDocuments: Array<[string, string, string]> = [
    ['contract/115', anchors.contract.path, anchors.contract.sha256],
    ['observation/115A', anchors.providerObservation.path, anchors.providerObservation.sha256],
    ['codexFix/115B', anchors.codexBudgetFix.path, anchors.codexBudgetFix.sha256],
    ['prompt/116', anchors.dormantPrompt.path, anchors.dormantPrompt.sha256],
    ['c0Review/119', anchors.c0Review.path, anchors.c0Review.sha256],
    ['r1Addendum/120', anchors.r1ContractAddendum.path, anchors.r1ContractAddendum.sha256],
    ['r1Prompt/121', anchors.r1Prompt.path, anchors.r1Prompt.sha256],
  ];
  for (const [label, path, expected] of pinnedDocuments) {
    const absolute = resolve(repoRoot, path);
    if (!existsSync(absolute)) {
      throw refusedHandoff(`the pinned document ${label} does not exist`, { path: absolute });
    }
    const observed = readDigest(absolute);
    if (observed !== expected) {
      throw refusedHandoff(`the pinned document ${label} drifted`, { expected, observed, path: absolute });
    }
  }

  const receiptPath = resolve(repoRoot, anchors.providerAuthorizationReceipt.path);
  const receiptSha256 = readDigest(receiptPath);
  if (receiptSha256 !== anchors.providerAuthorizationReceipt.sha256) {
    throw refusedHandoff('the provider authorization receipt drifted', {
      expected: anchors.providerAuthorizationReceipt.sha256, observed: receiptSha256,
    });
  }
  const activationPath = resolve(repoRoot, anchors.budgetActivationRecord.path);
  const activationSha256 = readDigest(activationPath);
  if (activationSha256 !== anchors.budgetActivationRecord.sha256) {
    throw refusedHandoff('the budget activation record drifted', {
      expected: anchors.budgetActivationRecord.sha256, observed: activationSha256,
    });
  }

  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as ProviderAuthorizationReceipt;
  const activation = JSON.parse(readFileSync(activationPath, 'utf8')) as BudgetActivationRecord;
  const observationPath = resolve(repoRoot, anchors.providerObservation.path);
  const observationSha256 = readDigest(observationPath);
  const observation = JSON.parse(readFileSync(observationPath, 'utf8')) as ProviderObservation;
  const contractText = readFileSync(resolve(repoRoot, anchors.contract.path), 'utf8');

  // ---- the receipt must agree with the checkpoint
  // The receipt was issued for the C0 attempt and it stays valid across the later states
  // of the Stage (addendum 120 §2). The ATTEMPT is coupled to the STATE of the checkpoint,
  // not to the receipt.
  if (receipt.stageId !== anchors.stageId || receipt.attempt !== 'C0'
    || receipt.implementationOwner !== anchors.owner || !receipt.implementationAuthorized) {
    throw refusedHandoff('the receipt does not name the authorized stage, attempt and owner', {
      receipt: { stageId: receipt.stageId, attempt: receipt.attempt, owner: receipt.implementationOwner },
    });
  }
  if (receipt.contract.sha256 !== anchors.contract.sha256
    || receipt.providerObservation.sha256 !== anchors.providerObservation.sha256
    || receipt.prompt.sha256 !== anchors.dormantPrompt.sha256) {
    throw refusedHandoff('the receipt pins other artifacts than the checkpoint', {});
  }
  if (receipt.candidateRoot !== anchors.candidateRoot
    || receipt.budgetAuthorityDatabase !== anchors.budgetAuthorityDatabase) {
    throw refusedHandoff('the receipt names another candidate root or authority database', {});
  }
  if (receipt.capabilities.networkAllowed || receipt.capabilities.productionDatabaseAllowed
    || receipt.capabilities.productionServiceAllowed || receipt.capabilities.schedulerAllowed
    || receipt.capabilities.mcpAllowed || receipt.capabilities.brokerOrderAllowed
    || receipt.capabilities.capitalAllowed || receipt.capabilities.holdoutReuseAllowed) {
    throw refusedHandoff('the receipt authorizes a forbidden capability', { capabilities: receipt.capabilities });
  }
  if (receipt.budgets.r2Allowed || receipt.budgets.formalCandidateBudget !== 0) {
    throw refusedHandoff('the receipt authorizes an R2 or a formal candidate', { budgets: receipt.budgets });
  }

  // ---- the ACCEPTED LINEAGE (F5): every pinned artifact is physically hashed
  const acceptedLineage: Record<string, string> = {};
  const lineage = receipt.acceptedLineage;
  const lineageEntries: Array<[string, string, string]> = [
    ['originalAuthorization110Sha256', ACCEPTED_LINEAGE_PATHS.originalAuthorization110Sha256, lineage.originalAuthorization110Sha256],
    ['acceptance114Sha256', ACCEPTED_LINEAGE_PATHS.acceptance114Sha256, lineage.acceptance114Sha256],
    ['acceptedCandidateSealSha256', ACCEPTED_LINEAGE_PATHS.acceptedCandidateSealSha256, lineage.acceptedCandidateSealSha256],
    ['acceptedNetworkAttemptEvidenceSha256', lineage.acceptedNetworkAttemptEvidence, lineage.acceptedNetworkAttemptEvidenceSha256],
  ];
  for (const [label, path, expected] of lineageEntries) {
    const absolute = resolve(repoRoot, path);
    if (!existsSync(absolute)) {
      throw refusedHandoff(`the accepted lineage artifact ${label} does not exist`, { path: absolute });
    }
    const observed = readDigest(absolute);
    if (observed !== expected) {
      throw refusedHandoff(`the accepted lineage artifact ${label} drifted`, { label, expected, observed });
    }
    acceptedLineage[label] = observed;
  }

  // ---- the activation must agree with the receipt and with the checkpoint
  if (activation.authorizationReceiptSha256 !== receiptSha256
    || activation.authorizationReceipt !== anchors.providerAuthorizationReceipt.path) {
    throw refusedHandoff('the activation does not name the authorized receipt', {});
  }
  if (activation.stageId !== anchors.stageId || activation.attempt !== 'C0') {
    throw refusedHandoff('the activation does not name the authorized stage and attempt', {
      activation: { stageId: activation.stageId, attempt: activation.attempt },
    });
  }
  if (activation.testOnly || activation.networkAllowed) {
    throw refusedHandoff('the activation is not a formal, network-free activation', {
      testOnly: activation.testOnly, networkAllowed: activation.networkAllowed,
    });
  }
  if (activation.budget.total !== receipt.budget.total
    || activation.budget.baselineConsumed !== receipt.budget.baselineConsumed
    || activation.budget.remaining !== receipt.budget.maximumRemaining) {
    throw refusedHandoff('the activation and the receipt disagree about the budget', {
      activation: activation.budget, receipt: receipt.budget,
    });
  }

  // ---- the authority ID is DERIVED, never copied
  const derived = sha256(activation.derivationCanonicalJson);
  if (derived !== activation.budgetAuthorityId || derived !== anchors.budgetAuthorityId) {
    throw refusedHandoff('the derived authority ID does not match the pinned one', {
      derived, activation: activation.budgetAuthorityId, checkpoint: anchors.budgetAuthorityId,
    });
  }
  const derivation = JSON.parse(activation.derivationCanonicalJson) as {
    authorizationReceiptSha256: string; baselineEvidenceSha256: string; schemaVersion: string; total: number;
  };
  if (derivation.authorizationReceiptSha256 !== receiptSha256
    || derivation.schemaVersion !== activation.authoritySchemaVersion
    || derivation.total !== receipt.budget.total
    || derivation.baselineEvidenceSha256 !== receipt.budget.baselineEvidenceSha256) {
    throw refusedHandoff('the authority derivation does not bind the receipt and the baseline evidence', { derivation });
  }
  if (receipt.budget.total !== 3200 || receipt.budget.baselineConsumed !== 1
    || receipt.budget.maximumRemaining !== 3199) {
    throw refusedHandoff('the budget is not the authorized one', { budget: receipt.budget });
  }
  if (anchors.acceptedBaselineAttemptsConsumed !== receipt.budget.baselineConsumed
    || anchors.maximumRemainingAttempts !== receipt.budget.maximumRemaining) {
    throw refusedHandoff('the checkpoint and the receipt disagree about the consumed attempts', {});
  }

  // ---- the authority database identity, verified BEFORE it is opened
  const authorityDatabasePath = resolve(repoRoot, anchors.budgetAuthorityDatabase);
  if (authorityDatabasePath !== resolve(repoRoot, receipt.budgetAuthorityDatabase)) {
    throw refusedHandoff('the checkpoint and the receipt name different authority databases', {});
  }
  const identity = assertAuthorityDatabaseIdentity(authorityDatabasePath, anchors.budgetAuthorityIdentity, activation.authorityDatabase);
  if (!identity.sealed) {
    const database = new DatabaseSync(authorityDatabasePath, { readOnly: true, timeout: 5_000 });
    const readOnlyStore = {
      databasePath: authorityDatabasePath,
      get: (sql: string, ...values: unknown[]) => database.prepare(sql).get(...values),
      all: (sql: string, ...values: unknown[]) => database.prepare(sql).all(...values),
    } as unknown as OperationalShadowStore;
    try {
      assertMutableAuthorityLedger(readOnlyStore, {
        path: authorityDatabasePath,
        device: activation.authorityDatabase.device,
        inode: activation.authorityDatabase.inode,
        bytes: activation.authorityDatabase.bytes,
        sha256: activation.authorityDatabase.sha256,
        wal: activation.authorityDatabase.wal,
        shm: activation.authorityDatabase.shm,
      }, {
        authorityId: derived,
        authorizationReceiptSha256: receiptSha256,
        baselineEvidenceSha256: receipt.budget.baselineEvidenceSha256,
        schemaVersion: activation.authoritySchemaVersion,
        total: receipt.budget.total,
        baselineConsumed: receipt.budget.baselineConsumed,
      });
    } finally {
      database.close();
    }
  }

  // ---- the provider identity expectation: the receipt plus the observation's five
  //      dist-info digests plus the contract's helper digest
  const distInfoHashes: Record<string, string> = {};
  for (const [name, entry] of Object.entries(observation.distInfo)) {
    distInfoHashes[name] = entry.sha256;
  }
  if (Object.keys(distInfoHashes).length !== 5) {
    throw refusedHandoff('the observation does not carry the five dist-info digests', {
      observed: Object.keys(distInfoHashes),
    });
  }
  const providerIdentityExpectation: ProviderIdentityExpectation = {
    ...receipt.providerIdentity,
    helperSha256: contractHelperSha256(contractText),
    distInfoHashes,
  };

  return {
    anchors,
    receipt,
    receiptSha256,
    activation,
    activationSha256,
    observation,
    observationSha256,
    contractSha256: anchors.contract.sha256,
    contractText,
    budgetAuthorityId: derived,
    authorityDatabasePath,
    authorityIdentity: identity,
    lifecycle,
    acceptedLineage: Object.freeze(acceptedLineage),
    providerIdentityExpectation,
  };
}

/**
 * The EXACT identity of the authority database AT ACTIVATION.
 *
 * The device, the inode, the size and the digest must all match, and the WAL and the SHM
 * must be absent: a copied database has another inode, and a database with a live WAL is
 * not the pinned one. After a legitimate append the authority is MUTABLE and this seal no
 * longer applies; `authority-lifecycle.ts` verifies that case instead.
 */
export function assertAuthorityDatabaseIdentity(
  databasePath: string,
  checkpointIdentity: { readonly device: string; readonly inode: string; readonly bytes: number; readonly sha256: string; readonly wal: string; readonly shm: string },
  activationIdentity: { readonly device: string; readonly inode: string; readonly bytes: number; readonly sha256: string; readonly wal: string; readonly shm: string },
): { readonly device: string; readonly inode: string; readonly bytes: number; readonly sha256: string; readonly wal: string; readonly shm: string; readonly sealed: boolean } {
  if (!existsSync(databasePath)) {
    throw refusedHandoff('the authority database does not exist', { path: databasePath });
  }
  const link = lstatSync(databasePath);
  if (link.isSymbolicLink() || !link.isFile() || link.nlink !== 1) {
    throw refusedHandoff('the authority database is not the unique regular activated file', {
      path: databasePath, symbolicLink: link.isSymbolicLink(), regular: link.isFile(), nlink: link.nlink,
    });
  }
  const stat = statSync(databasePath, { bigint: true });
  const observed = {
    device: stat.dev.toString(),
    inode: stat.ino.toString(),
    bytes: Number(stat.size),
    sha256: readDigest(databasePath),
    wal: existsSync(`${databasePath}-wal`) ? 'present' : 'absent',
    shm: existsSync(`${databasePath}-shm`) ? 'present' : 'absent',
  };
  const activationSeal = {
    device: activationIdentity.device, inode: activationIdentity.inode, bytes: activationIdentity.bytes,
    sha256: activationIdentity.sha256, wal: activationIdentity.wal, shm: activationIdentity.shm,
  };
  if (canonicalJson(checkpointIdentity) !== canonicalJson(activationSeal)) {
    throw refusedHandoff('the checkpoint and activation disagree about the initial authority seal', {
      checkpoint: checkpointIdentity, activation: activationIdentity,
    });
  }
  if (observed.device !== activationIdentity.device || observed.inode !== activationIdentity.inode) {
    throw refusedHandoff('the authority database is not the activated device and inode', {
      expected: { device: activationIdentity.device, inode: activationIdentity.inode },
      observed: { device: observed.device, inode: observed.inode },
    });
  }
  const sealed = observed.bytes === activationIdentity.bytes
    && observed.sha256 === activationIdentity.sha256
    && observed.wal === activationIdentity.wal
    && observed.shm === activationIdentity.shm;
  return { ...observed, sealed };
}

/**
 * The zero-network provider preflight.
 *
 * It verifies the installed distribution against the observation and the authorized
 * expectation, and it reports the authority state. It opens NO socket and makes NO query.
 */
export function providerPreflight(
  authorization: VerifiedProviderAuthorization,
  interpreter: { readonly path: string; readonly realpath: string; readonly sha256: string; readonly bytes: number },
  helperSha256: string | null,
): ProviderIdentityReport {
  return verifyProviderIdentity(
    authorization.observation,
    authorization.providerIdentityExpectation,
    interpreter,
    helperSha256,
  );
}

/** The authority derivation, recomputed from the activation record. */
export function deriveAuthorityId(activation: BudgetActivationRecord): string {
  return sha256(activation.derivationCanonicalJson);
}

/** The canonical bytes of the derivation, for the evidence. */
export function derivationBytes(activation: BudgetActivationRecord): string {
  return canonicalJson(JSON.parse(activation.derivationCanonicalJson) as Record<string, unknown>);
}

/** The backend root, re-exported for the scripts. */
export const PROVIDER_BACKEND_ROOT = DLV3_BACKEND_ROOT;
