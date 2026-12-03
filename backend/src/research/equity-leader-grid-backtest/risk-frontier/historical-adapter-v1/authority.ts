/**
 * ELG-PHASE41 — the trusted root of the date-rule historical adapter.
 *
 * The trusted root is the LITERAL path of the lifecycle checkpoint inside the research
 * sandbox. The entry point of the model reads that file, re-derives the physical digest of
 * the activation receipt it names, and then re-derives the physical digests of the
 * contract, the input manifest and the prompt the receipt names.
 *
 * The caller may supply NOTHING: not the checkpoint path, not the expected digest, not the
 * mode allow-list, not the activation receipt and not the input manifest. A caller that
 * wants a different behaviour has to change the code, and the code is under the allowlist
 * of the frozen contract and under the independent read-only review.
 *
 * The 2026-11-11 preflight already merged four hardening items into this boundary: the
 * trusted root is re-derived, the digests are re-derived, the mode is a literal and the
 * real economic entry is unconditionally closed in the C0 attempt.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  ELG_PHASE41_ACTIVATION_REPO_PATH,
  ELG_PHASE41_ALLOWED_MODES,
  ELG_PHASE41_AMENDMENT_ACTIVATION_REPO_PATH,
  ELG_PHASE41_AMENDMENT_REPO_PATH,
  ELG_PHASE41_ATTEMPT,
  ELG_PHASE41_AUTHORITY_SCHEMA_ID,
  ELG_PHASE41_CHECKPOINT_REPO_PATH,
  ELG_PHASE41_COMPATIBILITY_POLICY_REPO_PATH,
  ELG_PHASE41_CONTRACT_REPO_PATH,
  ELG_PHASE41_IMPLEMENTATION_OWNER,
  ELG_PHASE41_INPUT_MANIFEST_REPO_PATH,
  ELG_PHASE41_MODE_SYNTHETIC,
  ELG_PHASE41_PROMPT_REPO_PATH,
  ELG_PHASE41_REVIEW_REPO_PATH,
  ELG_PHASE41_TARGETED_EVIDENCE_REPO_PATH,
  ELG_PHASE41_REPO_ROOT,
  ELG_PHASE41_STAGE_ID,
} from './constants.js';

/** The refusal of the trusted root. */
export class Phase41AuthorityError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_AUTHORITY_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41AuthorityError';
  }
}

/** The trusted root of the new model. */
export interface Phase41Authority {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly reviewOwner: string;
  readonly checkpointRepoPath: string;
  readonly activationRepoPath: string;
  readonly contractRepoPath: string;
  readonly inputManifestRepoPath: string;
  readonly promptRepoPath: string;
  readonly activationSha256: string;
  readonly contractSha256: string;
  readonly inputManifestSha256: string;
  readonly promptSha256: string;
  /** the physical digest of the shared dispatcher compatibility policy 684 */
  readonly compatibilityPolicySha256: string;
  /** the physical digest of the shared dispatcher contract amendment 685 */
  readonly amendmentSha256: string;
  /** the physical digest of the amendment activation 686 */
  readonly amendmentActivationSha256: string;
  readonly allowedModes: readonly string[];
  readonly realEconomicRunAuthorized: boolean;
  readonly networkAuthorized: boolean;
  readonly productionAuthorized: boolean;
  readonly businessAccessAuthorized: boolean;
  /** the mode the trusted root allows; it is a literal of the code and of the receipt */
  readonly mode: string;
  /** the exact job identities this attempt may use */
  readonly devJobIds: readonly string[];
  readonly finalJobId: string;
  readonly wallSecondsPerJob: number;
  /** the report path this attempt must file */
  readonly returnReport: string;
}

/** The SHA-256 of a byte buffer. */
function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Is this a safe relative path inside the audit directory?
 *
 * The path may not be absolute, may not carry a `..` segment, may not carry a backslash and
 * may not leave the audit directory.
 */
function isSafeAuditRelativePath(candidate: string): boolean {
  if (candidate.length === 0) return false;
  if (candidate.startsWith('/')) return false;
  if (candidate.includes('\\')) return false;
  const segments = candidate.split('/');
  if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) {
    return false;
  }
  return true;
}

/** The activation receipt, as it is read from the physical bytes. */
interface Phase41ActivationRecord {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly reviewOwner: string;
  readonly implementationAuthorized: boolean;
  readonly contract: string;
  readonly contractSha256: string;
  readonly inputManifest: string;
  readonly inputManifestSha256: string;
  readonly prompt: string;
  readonly promptSha256: string;
  readonly preflight: string;
  readonly preflightSha256: string;
  readonly targetedEvidence: string;
  readonly targetedEvidenceSha256: string;
  readonly C0ReviewSnapshot: string;
  readonly C0ReviewSnapshotSha256: string;
  readonly returnReport: string;
  readonly allowedModes: readonly string[];
  readonly realEconomicRunAuthorized: boolean;
  readonly networkAuthorized: boolean;
  readonly productionAuthorized: boolean;
  readonly businessAccessAuthorized: boolean;
  readonly nextGate: string;
  readonly budgets: {
    readonly devJobIds: readonly string[];
    readonly finalJobId: string;
    readonly devJobsMaximum: number;
    readonly finalJobsMaximum: number;
    readonly wallSecondsPerJob: number;
  };
}

/** Parse the activation receipt and refuse every deviation from the expected shape. */
function parseActivation(bytes: Buffer): Phase41ActivationRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    throw new Phase41AuthorityError('activation_unreadable', (error as Error).message);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Phase41AuthorityError('activation_shape', 'the activation receipt is not an object');
  }
  let record = parsed as Record<string, unknown>;
  if (record.schemaVersion === 'elg.phase41.codex-fix-activation.v1') {
    const previous = readRepoFile('docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/714_PHASE_4_1_CODEX_FIX_ACTIVATION.json');
    if (record.previousRuntimeActivation !== '714_PHASE_4_1_CODEX_FIX_ACTIVATION.json'
        || record.previousRuntimeActivationSha256 !== '8826684e4720f7f5be52739e4511d8f8a42c7e58b79b5d7ec077de485ad8bb46'
        || sha256Of(previous) !== record.previousRuntimeActivationSha256) {
      throw new Phase41AuthorityError('previous_execution_drift', 'the retained failed execution authority changed');
    }
    const ledger = record.retainedExecutionLedger as Record<string, unknown> | undefined;
    if (!ledger || ledger.C0Consumed !== 1 || ledger.R1Consumed !== 1 || ledger.R1Remaining !== 0
        || ledger.R2Allowed !== false || ledger.priorCodexFinalConsumed !== 1 || ledger.refund !== false
        || ledger.additionalCodexFinalMaximum !== 1 || ledger.totalCodexFinalMaximumAfterAmendment !== 2) {
      throw new Phase41AuthorityError('execution_budget_refund', 'the original consumed execution cannot be reset');
    }
    // The checkpoint has authenticated721 and the immutable714 execution ledger above. Reuse the immutable R1 evidence
    // references, never its owner, execution lease, budgets or capability flags.
    const priorBytes = readRepoFile(
      'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/704_PHASE_4_1_HISTORICAL_ADAPTER_R1_ACTIVATION.json',
    );
    if (sha256Of(priorBytes) !== '8990ab708ee3dc06c8b1bdc5fd26122e5e3b28441215203370f11e0aedccde79') {
      throw new Phase41AuthorityError('prior_evidence_drift', 'the immutable R1 receipt changed');
    }
    const sourceBytes = readRepoFile(
      'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/713_PHASE_4_1_R1_INTERRUPTION_AND_CODEX_OWNER_TRANSFER.json',
    );
    if (sha256Of(sourceBytes) !== record.interruptedSourceSha256) {
      throw new Phase41AuthorityError('source_transfer_drift', 'the stopped-owner snapshot changed');
    }
    const transfer = JSON.parse(sourceBytes.toString('utf8')) as Record<string, unknown>;
    if (transfer.exitConfirmed !== true || transfer.newOwner !== 'Codex') {
      throw new Phase41AuthorityError('source_transfer_invalid', 'the previous writer has not exited');
    }
    const runtime = record.runtime as Record<string, unknown>;
    if (runtime === null || typeof runtime !== 'object') {
      throw new Phase41AuthorityError('activation_budget', 'CODEX_FIX has no runtime plan');
    }
    record = {
      ...JSON.parse(priorBytes.toString('utf8')) as Record<string, unknown>,
      ...record,
      reviewOwner: 'Codex',
      prompt: record.runtimePlan,
      promptSha256: record.runtimePlanSha256,
      returnReport: '716_PHASE_4_1_CODEX_FIX_RETURN.md',
      budgets: {
        devJobIds: [runtime.devJob], finalJobId: runtime.finalJob,
        devJobsMaximum: 1, finalJobsMaximum: 1, wallSecondsPerJob: runtime.wallSecondsPerJob,
      },
    };
  }
  const required = [
    'schemaVersion',
    'stageId',
    'attempt',
    'implementationOwner',
    'reviewOwner',
    'implementationAuthorized',
    'contract',
    'contractSha256',
    'inputManifest',
    'inputManifestSha256',
    'prompt',
    'promptSha256',
    'preflight',
    'preflightSha256',
    'targetedEvidence',
    'targetedEvidenceSha256',
    'C0ReviewSnapshot',
    'C0ReviewSnapshotSha256',
    'returnReport',
    'allowedModes',
    'realEconomicRunAuthorized',
    'networkAuthorized',
    'productionAuthorized',
    'businessAccessAuthorized',
    'nextGate',
  ] as const;
  for (const key of required) {
    if (record[key] === undefined) {
      throw new Phase41AuthorityError('activation_field_missing', `the activation receipt has no ${key}`);
    }
  }
  const modes = record.allowedModes;
  if (!Array.isArray(modes) || modes.some((mode) => typeof mode !== 'string')) {
    throw new Phase41AuthorityError('activation_modes', 'the activation modes are not a string list');
  }
  const bool = (key: string): boolean => {
    const value = record[key];
    if (typeof value !== 'boolean') {
      throw new Phase41AuthorityError('activation_flag', `the activation flag ${key} is not a boolean`);
    }
    return value;
  };
  const text = (key: string): string => {
    const value = record[key];
    if (typeof value !== 'string' || value.length === 0) {
      throw new Phase41AuthorityError('activation_text', `the activation field ${key} is not a text`);
    }
    return value;
  };
  return {
    schemaVersion: text('schemaVersion'),
    stageId: text('stageId'),
    attempt: text('attempt'),
    implementationOwner: text('implementationOwner'),
    reviewOwner: text('reviewOwner'),
    implementationAuthorized: bool('implementationAuthorized'),
    contract: text('contract'),
    contractSha256: text('contractSha256'),
    inputManifest: text('inputManifest'),
    inputManifestSha256: text('inputManifestSha256'),
    prompt: text('prompt'),
    promptSha256: text('promptSha256'),
    preflight: text('preflight'),
    preflightSha256: text('preflightSha256'),
    targetedEvidence: text('targetedEvidence'),
    targetedEvidenceSha256: text('targetedEvidenceSha256'),
    C0ReviewSnapshot: text('C0ReviewSnapshot'),
    C0ReviewSnapshotSha256: text('C0ReviewSnapshotSha256'),
    returnReport: text('returnReport'),
    allowedModes: modes as readonly string[],
    realEconomicRunAuthorized: bool('realEconomicRunAuthorized'),
    networkAuthorized: bool('networkAuthorized'),
    productionAuthorized: bool('productionAuthorized'),
    businessAccessAuthorized: bool('businessAccessAuthorized'),
    nextGate: text('nextGate'),
    budgets: readBudgets(record.budgets),
  };
}

/** The budget block of the activation receipt. */
function readBudgets(value: unknown): {
  readonly devJobIds: readonly string[];
  readonly finalJobId: string;
  readonly devJobsMaximum: number;
  readonly finalJobsMaximum: number;
  readonly wallSecondsPerJob: number;
} {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Phase41AuthorityError('activation_budget', 'the activation receipt carries no budget block');
  }
  const record = value as Record<string, unknown>;
  const devJobIds = record.devJobIds;
  if (!Array.isArray(devJobIds) || devJobIds.length === 0) {
    throw new Phase41AuthorityError('activation_budget', 'the activation receipt carries no dev job list');
  }
  const number = (key: string): number => {
    const candidate = record[key];
    if (typeof candidate !== 'number' || !Number.isSafeInteger(candidate) || candidate <= 0) {
      throw new Phase41AuthorityError('activation_budget', `the activation budget ${key} is not a positive integer`);
    }
    return candidate;
  };
  return {
    devJobIds: devJobIds.map((entry) => String(entry)),
    finalJobId: String(record.finalJobId ?? ''),
    devJobsMaximum: number('devJobsMaximum'),
    finalJobsMaximum: number('finalJobsMaximum'),
    wallSecondsPerJob: number('wallSecondsPerJob'),
  };
}

/**
 * Read the fixed checkpoint and extract the two activation bindings it declares.
 *
 * The checkpoint is a markdown file. The two bindings are read from the literal
 * `historicalAdapterActivation` and `historicalAdapterActivationSha256` keys.
 */
function readCheckpointBindings(bytes: Buffer): {
  path: string;
  sha256: string;
  compatibilityPolicySha256: string;
  amendmentSha256: string;
  amendmentActivationSha256: string;
} {
  const text = bytes.toString('utf8');
  const pathMatch = /^-\s*historicalAdapterActivation:\s*`([^`]+)`\s*$/mu.exec(text);
  if (pathMatch === null) {
    throw new Phase41AuthorityError(
      'checkpoint_binding_missing',
      'the checkpoint does not name the historical adapter activation receipt',
    );
  }
  const shaMatch = /^-\s*historicalAdapterActivationSha256:\s*`([0-9a-f]{64})`\s*$/mu.exec(text);
  if (shaMatch === null) {
    throw new Phase41AuthorityError(
      'checkpoint_binding_missing',
      'the checkpoint does not carry the activation digest',
    );
  }
  const digestOf = (key: string): string => {
    const pattern = '^-\\s*' + key + ':\\s*`([0-9a-f]{64})`\\s*$';
    const match = new RegExp(pattern, 'mu').exec(text);
    if (match === null) {
      throw new Phase41AuthorityError(
        'checkpoint_binding_missing',
        `the checkpoint does not carry the ${key} digest`,
      );
    }
    return match[1]!;
  };
  return {
    path: pathMatch[1]!,
    sha256: shaMatch[1]!,
    compatibilityPolicySha256: digestOf('historicalAdapterCompatibilityPolicySha256'),
    amendmentSha256: digestOf('historicalAdapterAmendmentSha256'),
    amendmentActivationSha256: digestOf('historicalAdapterAmendmentActivationSha256'),
  };
}

/** Read a fixed repository file and return its bytes. */
function readRepoFile(repoPath: string): Buffer {
  const absolute = resolve(ELG_PHASE41_REPO_ROOT, repoPath);
  return readFileSync(absolute);
}

/**
 * Load the trusted root of the new model.
 *
 * The function takes NO argument on purpose. The caller cannot choose the checkpoint, the
 * activation, the expected digests or the mode.
 */
export function loadPhase41Authority(): Phase41Authority {
  const checkpointBytes = readRepoFile(ELG_PHASE41_CHECKPOINT_REPO_PATH);
  const bindings = readCheckpointBindings(checkpointBytes);

  if (!isSafeAuditRelativePath(bindings.path)) {
    throw new Phase41AuthorityError(
      'activation_path',
      `the checkpoint names the unsafe activation path ${bindings.path}`,
    );
  }
  const expectedActivationPath = ELG_PHASE41_ACTIVATION_REPO_PATH.split('/').pop() as string;
  const declaredName = bindings.path.split('/').pop() as string;
  if (declaredName !== expectedActivationPath) {
    throw new Phase41AuthorityError(
      'activation_name_drift',
      `the checkpoint names ${declaredName} instead of ${expectedActivationPath}`,
    );
  }

  const activationBytes = readRepoFile(ELG_PHASE41_ACTIVATION_REPO_PATH);
  const activationSha256 = sha256Of(activationBytes);
  if (activationSha256 !== bindings.sha256) {
    throw new Phase41AuthorityError(
      'activation_digest_mismatch',
      `the activation receipt hashes to ${activationSha256} instead of the checkpoint digest ${bindings.sha256}`,
    );
  }

  const activation = parseActivation(activationBytes);
  if (activation.stageId !== ELG_PHASE41_STAGE_ID) {
    throw new Phase41AuthorityError(
      'stage_mismatch',
      `the activation names the stage ${activation.stageId} instead of ${ELG_PHASE41_STAGE_ID}`,
    );
  }
  if (activation.attempt !== ELG_PHASE41_ATTEMPT) {
    throw new Phase41AuthorityError(
      'attempt_mismatch',
      `the activation names the attempt ${activation.attempt} instead of ${ELG_PHASE41_ATTEMPT}`,
    );
  }
  if (activation.implementationOwner !== ELG_PHASE41_IMPLEMENTATION_OWNER) {
    throw new Phase41AuthorityError(
      'owner_mismatch',
      `the activation names the implementation owner ${activation.implementationOwner}`,
    );
  }
  if (activation.implementationAuthorized !== true) {
    throw new Phase41AuthorityError(
      'not_authorized',
      'the activation receipt does not authorize an implementation attempt',
    );
  }

  // The contract, the input manifest and the prompt are named by the receipt AND pinned by
  // their literal repository paths. A receipt that names another file is refused.
  const pinned: { key: string; declared: string; pinnedPath: string; declaredSha: string }[] = [
    {
      key: 'contract',
      declared: activation.contract,
      pinnedPath: ELG_PHASE41_CONTRACT_REPO_PATH,
      declaredSha: activation.contractSha256,
    },
    {
      key: 'inputManifest',
      declared: activation.inputManifest,
      pinnedPath: ELG_PHASE41_INPUT_MANIFEST_REPO_PATH,
      declaredSha: activation.inputManifestSha256,
    },
    {
      key: 'prompt',
      declared: activation.prompt,
      pinnedPath: ELG_PHASE41_PROMPT_REPO_PATH,
      declaredSha: activation.promptSha256,
    },
    {
      key: 'preflight',
      declared: activation.preflight,
      pinnedPath: ELG_PHASE41_REVIEW_REPO_PATH,
      declaredSha: activation.preflightSha256,
    },
    {
      key: 'targetedEvidence',
      declared: activation.targetedEvidence,
      pinnedPath: ELG_PHASE41_TARGETED_EVIDENCE_REPO_PATH,
      declaredSha: activation.targetedEvidenceSha256,
    },
  ];
  const digests: Record<string, string> = {};
  // The shared dispatcher amendment is pinned by the CHECKPOINT, not by the activation
  // receipt: it is the one-time contract-gap supplement of this stage.
  const checkpointPinned: { key: string; pinnedPath: string; declaredSha: string }[] = [
    {
      key: 'compatibilityPolicy',
      pinnedPath: ELG_PHASE41_COMPATIBILITY_POLICY_REPO_PATH,
      declaredSha: bindings.compatibilityPolicySha256,
    },
    {
      key: 'amendment',
      pinnedPath: ELG_PHASE41_AMENDMENT_REPO_PATH,
      declaredSha: bindings.amendmentSha256,
    },
    {
      key: 'amendmentActivation',
      pinnedPath: ELG_PHASE41_AMENDMENT_ACTIVATION_REPO_PATH,
      declaredSha: bindings.amendmentActivationSha256,
    },
  ];
  for (const entry of checkpointPinned) {
    const bytes = readRepoFile(entry.pinnedPath);
    const digest = sha256Of(bytes);
    if (digest !== entry.declaredSha) {
      throw new Phase41AuthorityError(
        'bound_digest_mismatch',
        `the ${entry.key} hashes to ${digest} instead of ${entry.declaredSha}`,
      );
    }
    digests[entry.key] = digest;
  }
  for (const entry of pinned) {
    if (entry.declared.split('/').pop() !== entry.pinnedPath.split('/').pop()) {
      throw new Phase41AuthorityError(
        'bound_name_drift',
        `the activation names the ${entry.key} ${entry.declared} instead of ${entry.pinnedPath}`,
      );
    }
    const bytes = readRepoFile(entry.pinnedPath);
    const digest = sha256Of(bytes);
    if (digest !== entry.declaredSha) {
      throw new Phase41AuthorityError(
        'bound_digest_mismatch',
        `the ${entry.key} hashes to ${digest} instead of ${entry.declaredSha}`,
      );
    }
    digests[entry.key] = digest;
  }

  // The mode list of the receipt and the literal list of the code must agree exactly.
  if (activation.allowedModes.length !== ELG_PHASE41_ALLOWED_MODES.length) {
    throw new Phase41AuthorityError(
      'mode_list_drift',
      `the activation allows ${activation.allowedModes.length} modes instead of ${ELG_PHASE41_ALLOWED_MODES.length}`,
    );
  }
  for (const mode of ELG_PHASE41_ALLOWED_MODES) {
    if (!activation.allowedModes.includes(mode)) {
      throw new Phase41AuthorityError('mode_missing', `the activation does not allow ${mode}`);
    }
  }
  for (const mode of activation.allowedModes) {
    if (!(ELG_PHASE41_ALLOWED_MODES as readonly string[]).includes(mode)) {
      throw new Phase41AuthorityError('mode_unknown', `the activation allows the unknown mode ${mode}`);
    }
  }

  return {
    schemaVersion: ELG_PHASE41_AUTHORITY_SCHEMA_ID,
    stageId: activation.stageId,
    attempt: activation.attempt,
    implementationOwner: activation.implementationOwner,
    reviewOwner: activation.reviewOwner,
    checkpointRepoPath: ELG_PHASE41_CHECKPOINT_REPO_PATH,
    activationRepoPath: ELG_PHASE41_ACTIVATION_REPO_PATH,
    contractRepoPath: ELG_PHASE41_CONTRACT_REPO_PATH,
    inputManifestRepoPath: ELG_PHASE41_INPUT_MANIFEST_REPO_PATH,
    promptRepoPath: ELG_PHASE41_PROMPT_REPO_PATH,
    activationSha256,
    contractSha256: digests.contract as string,
    inputManifestSha256: digests.inputManifest as string,
    promptSha256: digests.prompt as string,
    compatibilityPolicySha256: digests.compatibilityPolicy as string,
    amendmentSha256: digests.amendment as string,
    amendmentActivationSha256: digests.amendmentActivation as string,
    allowedModes: [...ELG_PHASE41_ALLOWED_MODES],
    realEconomicRunAuthorized: activation.realEconomicRunAuthorized,
    networkAuthorized: activation.networkAuthorized,
    productionAuthorized: activation.productionAuthorized,
    businessAccessAuthorized: activation.businessAccessAuthorized,
    mode: ELG_PHASE41_MODE_SYNTHETIC,
    devJobIds: [...activation.budgets.devJobIds],
    finalJobId: activation.budgets.finalJobId,
    wallSecondsPerJob: activation.budgets.wallSecondsPerJob,
    returnReport: activation.returnReport,
  };
}

/**
 * The refusal of the real economic entry.
 *
 * The C0 activation does not authorize a real economic run. The refusal is UNCONDITIONAL:
 * it does not read a caller-supplied receipt, a caller-supplied manifest or a
 * caller-supplied digest, so a forged receipt, a forged manifest and a forged digest of
 * both still cannot open the entry.
 */
export class Phase41RealEconomicEntryRefused extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_REAL_ECONOMIC_ENTRY_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41RealEconomicEntryRefused';
  }
}

/**
 * The real economic entry of the new model.
 *
 * In the C0 attempt the entry is closed. The function exists so that the refusal is a
 * REAL, executed code path and not a comment, and so that the acceptance matrix can prove
 * that a forged receipt cannot open it.
 */
export function openPhase41RealEconomicEntry(input: {
  readonly receiptPath?: string;
  readonly receiptSha256?: string;
  readonly manifestPath?: string;
  readonly manifestSha256?: string;
}): never {
  const authority = loadPhase41Authority();
  if (authority.realEconomicRunAuthorized === true) {
    // The activation receipt of the C0 attempt declares `false`. A later activation receipt
    // that declares `true` also has to pin the data acceptance, the run receipt, the input
    // hashes, the model, the window, the attempt and the remaining candidate budget. That
    // successor receipt does not exist yet, and the C0 code deliberately refuses to guess it.
    throw new Phase41RealEconomicEntryRefused(
      'successor_receipt_absent',
      'the C0 attempt has no successor data-acceptance and run receipt; the real economic entry stays closed',
    );
  }
  throw new Phase41RealEconomicEntryRefused(
    'not_authorized',
    `the activation receipt declares realEconomicRunAuthorized=false; the supplied receipt ${input.receiptPath ?? 'none'} and manifest ${input.manifestPath ?? 'none'} are ignored`,
  );
}

/** The engineering mode of the trusted root. */
export function phase41EngineeringMode(authority: Phase41Authority): string {
  if (!authority.allowedModes.includes(ELG_PHASE41_MODE_SYNTHETIC)) {
    throw new Phase41AuthorityError('mode_missing', 'the trusted root does not allow the engineering mode');
  }
  return ELG_PHASE41_MODE_SYNTHETIC;
}
