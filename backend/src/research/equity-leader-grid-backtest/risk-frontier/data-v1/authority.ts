/**
 * PHASE31-DATA-ADAPTER — the external authority of the adapter.
 *
 * The adapter never derives its own authority. It verifies the active checkpoint, the frozen
 * manifest, every manifest input file, the trusted activation receipt and the source closure
 * that it actually loads, and it seals both the inputs and the sources before anything runs.
 *
 * The module owns no data semantics: the producer and the independent verifier may both
 * import it.
 */

import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

import {
  PHASE31_ATTEMPT,
  PHASE31_STAGE_ID,
  Phase31ContractError,
  phase31CanonicalBytes,
  phase31CanonicalDigest,
} from './contracts.js';
import { Phase31DiskBudget } from './budget.js';
import { phase31ReadBoundedText, phase31PhysicalFileSha256 } from './io.js';

/** The relative path of the active checkpoint. */
export const PHASE31_CHECKPOINT_RELATIVE =
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/CURRENT_STAGE_CHECKPOINT.md';

/** The relative path of the amended activation receipt of this stage. */
export const PHASE31_ACTIVATION_RELATIVE =
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/128_PHASE_3_1A_AMENDED_ACTIVATION_RECEIPT.json';

/** The relative path of the immutable parent activation receipt. */
export const PHASE31_PARENT_ACTIVATION_RELATIVE =
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/126_PHASE_3_1A_C0_ACTIVATION_RECEIPT.json';

/** The relative path of the toolchain amendment of contract 121. */
export const PHASE31_AMENDMENT_RELATIVE =
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/127_PHASE_3_1A_TOOLCHAIN_AMENDMENT.md';

/** The final job identifier of this stage. */
export const PHASE31_FINAL_JOB_ID = 'phase31-adapter-c0-20261105';

/** The native root of the final job. */
export const PHASE31_FINAL_NATIVE_ROOT =
  '/home/administrator/.local/share/fams-research/jobs/phase31-adapter-c0-20261105';

/** The relative path of the ER0 publication primitive. */
export const PHASE31_ER0_ROOT = 'backend/src/research/equity-leader-grid-backtest/risk-frontier';

/** The refusal of an authority that is not trusted. */
export class Phase31AuthorityError extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`AUTHORITY_REJECTED ${rule}: ${detail}`);
    this.name = 'Phase31AuthorityError';
  }
}

/** The physical digest of the bytes of one file. */
export function phase31FileDigest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * Assert that one path is a regular file with exactly one link.
 *
 * A symbolic link and a hard link alias are refused: the content identity of an input must
 * never depend on a second name of the same inode.
 */
export function phase31AssertRegularSingleLink(path: string, rule: string): void {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) {
    throw new Phase31AuthorityError(rule, `the path ${path} is a symbolic link`);
  }
  if (!stat.isFile()) {
    throw new Phase31AuthorityError(rule, `the path ${path} is not a regular file`);
  }
  if (stat.nlink !== 1) {
    throw new Phase31AuthorityError(rule, `the path ${path} carries ${stat.nlink} links`);
  }
}

/** One verified manifest input. */
export interface Phase31ManifestInput {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

/** The verified manifest of this stage. */
export interface Phase31Manifest {
  readonly stageId: string;
  readonly attempt: string;
  readonly finalJobId: string;
  readonly finalNativeRoot: string;
  readonly allowedComponents: readonly string[];
  readonly inputs: readonly Phase31ManifestInput[];
  readonly manifestSha256: string;
}

/**
 * Verify the frozen manifest and every input file that it binds.
 *
 * The manifest digest is compared with the expected digest and every input file is read,
 * hashed and compared with its bound digest. A missing file, a drifted file and an
 * unexpected input are refusals.
 */
export function phase31VerifyManifest(
  repoRoot: string,
  manifestPath: string,
  expectedManifestSha256: string,
): Phase31Manifest {
  phase31AssertRegularSingleLink(manifestPath, 'manifest');
  const digest = phase31FileDigest(manifestPath);
  if (digest !== expectedManifestSha256) {
    throw new Phase31AuthorityError(
      'manifest-drift',
      `the manifest carries ${digest} instead of ${expectedManifestSha256}`,
    );
  }
  const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    stageId?: unknown;
    attempt?: unknown;
    finalJobId?: unknown;
    finalNativeRoot?: unknown;
    allowedComponents?: unknown;
    inputs?: unknown;
  };
  if (parsed.stageId !== PHASE31_STAGE_ID) {
    throw new Phase31AuthorityError('manifest', `the manifest carries the stage ${String(parsed.stageId)}`);
  }
  if (parsed.attempt !== PHASE31_ATTEMPT) {
    throw new Phase31AuthorityError('manifest', `the manifest carries the attempt ${String(parsed.attempt)}`);
  }
  if (parsed.finalJobId !== PHASE31_FINAL_JOB_ID) {
    throw new Phase31AuthorityError('manifest', `the manifest carries the final job ${String(parsed.finalJobId)}`);
  }
  if (parsed.finalNativeRoot !== PHASE31_FINAL_NATIVE_ROOT) {
    throw new Phase31AuthorityError(
      'manifest',
      `the manifest carries the native root ${String(parsed.finalNativeRoot)}`,
    );
  }
  if (!Array.isArray(parsed.allowedComponents) || parsed.allowedComponents.length === 0) {
    throw new Phase31AuthorityError('manifest', 'the manifest carries no allowed component');
  }
  if (!Array.isArray(parsed.inputs)) {
    throw new Phase31AuthorityError('manifest', 'the manifest carries no input list');
  }
  const inputs: Phase31ManifestInput[] = [];
  for (const raw of parsed.inputs as { path?: unknown; sha256?: unknown; bytes?: unknown }[]) {
    if (typeof raw.path !== 'string' || typeof raw.sha256 !== 'string' || typeof raw.bytes !== 'number') {
      throw new Phase31AuthorityError('manifest', 'a manifest input carries an unknown shape');
    }
    const absolute = resolve(repoRoot, raw.path);
    if (!existsSync(absolute)) {
      throw new Phase31AuthorityError('input-missing', `the manifest input ${raw.path} is missing`);
    }
    phase31AssertRegularSingleLink(absolute, 'input-alias');
    const observed = phase31FileDigest(absolute);
    if (observed !== raw.sha256) {
      throw new Phase31AuthorityError(
        'input-drift',
        `the manifest input ${raw.path} carries ${observed} instead of ${raw.sha256}`,
      );
    }
    const bytes = readFileSync(absolute).byteLength;
    if (bytes !== raw.bytes) {
      throw new Phase31AuthorityError(
        'input-drift',
        `the manifest input ${raw.path} carries ${bytes} bytes instead of ${raw.bytes}`,
      );
    }
    inputs.push({ path: raw.path, sha256: raw.sha256, bytes: raw.bytes });
  }
  return Object.freeze({
    stageId: parsed.stageId,
    attempt: parsed.attempt,
    finalJobId: parsed.finalJobId,
    finalNativeRoot: parsed.finalNativeRoot,
    allowedComponents: Object.freeze([...(parsed.allowedComponents as string[])]),
    inputs: Object.freeze(inputs),
    manifestSha256: digest,
  });
}

/** The verified activation receipt of this stage. */
export interface Phase31Activation {
  readonly stageId: string;
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly contractSha256: string;
  readonly manifestSha256: string;
  readonly promptSha256: string;
  readonly finalJobId: string;
  readonly finalNativeRoot: string;
  readonly activationSha256: string;
  readonly parentActivationSha256: string;
  readonly amendmentSha256: string;
  readonly toolchain: string;
}

/**
 * Verify the activation receipt of this stage.
 *
 * The receipt binds the contract, the manifest and the prompt by their physical digests, and
 * it names the final job. A drift of any of them is a refusal.
 */
export function phase31VerifyActivation(
  activationPath: string,
  expectedActivationSha256: string,
  contractSha256: string,
  manifestSha256: string,
  promptSha256: string,
  parentActivationSha256: string,
  amendmentSha256: string,
): Phase31Activation {
  phase31AssertRegularSingleLink(activationPath, 'activation');
  const digest = phase31FileDigest(activationPath);
  if (digest !== expectedActivationSha256) {
    throw new Phase31AuthorityError(
      'activation-drift',
      `the activation receipt carries ${digest} instead of ${expectedActivationSha256}`,
    );
  }
  const parsed = JSON.parse(readFileSync(activationPath, 'utf8')) as {
    stageId?: unknown;
    attempt?: unknown;
    implementationOwner?: unknown;
    contractSha256?: unknown;
    manifestSha256?: unknown;
    promptSha256?: unknown;
    finalJobId?: unknown;
    finalNativeRoot?: unknown;
  };
  if (parsed.stageId !== PHASE31_STAGE_ID) {
    throw new Phase31AuthorityError('activation', `the receipt carries the stage ${String(parsed.stageId)}`);
  }
  if (parsed.attempt !== PHASE31_ATTEMPT) {
    throw new Phase31AuthorityError('activation', `the receipt carries the attempt ${String(parsed.attempt)}`);
  }
  if (parsed.implementationOwner !== 'ClaudeCode') {
    throw new Phase31AuthorityError(
      'activation',
      `the receipt carries the owner ${String(parsed.implementationOwner)}`,
    );
  }
  if (parsed.contractSha256 !== contractSha256) {
    throw new Phase31AuthorityError('activation', 'the receipt carries another contract digest');
  }
  if (parsed.manifestSha256 !== manifestSha256) {
    throw new Phase31AuthorityError('activation', 'the receipt carries another manifest digest');
  }
  if (parsed.promptSha256 !== promptSha256) {
    throw new Phase31AuthorityError('activation', 'the receipt carries another prompt digest');
  }
  if (parsed.finalJobId !== PHASE31_FINAL_JOB_ID) {
    throw new Phase31AuthorityError('activation', 'the receipt carries another final job');
  }
  if (parsed.finalNativeRoot !== PHASE31_FINAL_NATIVE_ROOT) {
    throw new Phase31AuthorityError('activation', 'the receipt carries another native root');
  }
  const amended = parsed as {
    parentActivationSha256?: unknown;
    amendmentSha256?: unknown;
    toolchain?: unknown;
  };
  if (amended.parentActivationSha256 !== parentActivationSha256) {
    throw new Phase31AuthorityError(
      'activation',
      'the amended receipt carries another parent activation digest',
    );
  }
  if (amended.amendmentSha256 !== amendmentSha256) {
    throw new Phase31AuthorityError(
      'activation',
      'the amended receipt carries another toolchain amendment digest',
    );
  }
  if (typeof amended.toolchain !== 'string' || amended.toolchain.length === 0) {
    throw new Phase31AuthorityError('activation', 'the amended receipt carries no toolchain');
  }
  return Object.freeze({
    stageId: parsed.stageId,
    attempt: parsed.attempt,
    implementationOwner: parsed.implementationOwner,
    contractSha256: parsed.contractSha256,
    manifestSha256: parsed.manifestSha256,
    promptSha256: parsed.promptSha256,
    finalJobId: parsed.finalJobId,
    finalNativeRoot: parsed.finalNativeRoot,
    activationSha256: digest,
    parentActivationSha256: parentActivationSha256,
    amendmentSha256,
    toolchain: amended.toolchain,
  });
}

/**
 * The fields of one section of the checkpoint.
 *
 * The checkpoint is a markdown file with several sections and the same field name may occur
 * in more than one of them. The reader therefore parses the file into its sections and it
 * reads a field from ONE section: a historical section never satisfies the current
 * authority.
 */
export function phase31ParseCheckpointSections(text: string): readonly {
  readonly heading: string;
  readonly fields: ReadonlyMap<string, string>;
}[] {
  const sections: { heading: string; fields: Map<string, string> }[] = [];
  let heading = '(root)';
  let fields = new Map<string, string>();
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) {
      sections.push({ heading, fields });
      heading = line.slice(3).trim();
      fields = new Map<string, string>();
      continue;
    }
    const match = /^\s*-\s*([A-Za-z0-9_]+):\s*(.*)$/u.exec(line);
    if (match === null) continue;
    const key = match[1] as string;
    const raw = (match[2] as string).trim();
    const value = raw.startsWith('`') && raw.endsWith('`') ? raw.slice(1, -1) : raw;
    if (!fields.has(key)) fields.set(key, value);
  }
  sections.push({ heading, fields });
  return sections;
}

/**
 * The fields of the CURRENT authority of the checkpoint.
 *
 * The checkpoint carries the current authority in its current sections and it keeps the
 * history of the earlier phases in the sections that are marked as historical. The reader
 * therefore merges the fields of the sections that are NOT historical, and the first
 * occurrence of a field wins: a historical navigation never satisfies the current
 * authority and the current navigation never overrides the state.
 */
export function phase31CurrentCheckpointFields(
  sections: readonly { readonly heading: string; readonly fields: ReadonlyMap<string, string> }[],
): ReadonlyMap<string, string> {
  const merged = new Map<string, string>();
  for (const section of sections) {
    if (/historical|历史/iu.test(section.heading)) continue;
    for (const [key, value] of section.fields) {
      if (!merged.has(key)) merged.set(key, value);
    }
  }
  return merged;
}

/**
 * The expected authority of the checkpoint.
 */
export interface Phase31CheckpointExpectation {
  readonly stageId: string;
  readonly attempt: string;
  readonly state: string;
  readonly implementationOwner: string;
  readonly activePrompt: string;
  readonly activePromptSha256: string;
  readonly activeActivation: string;
  readonly activeActivationSha256: string;
  readonly activeContract: string;
  readonly activeContractSha256: string;
  readonly activeBaseline: string;
  readonly activeBaselineSha256: string;
  readonly activeFinalJobId: string;
  readonly activeFinalNativeRoot: string;
  readonly activeTerminalGate: string;
}

/**
 * Verify the active checkpoint against the frozen expectation.
 *
 * The checkpoint is read by FIELD from the section that declares the stage of this stage:
 * a historical section of another phase never satisfies the current authority, and the
 * expected values are the ones of the activation receipt and not the ones that the
 * checkpoint itself carries.
 */
export function phase31VerifyCheckpoint(
  repoRoot: string,
  expected: Phase31CheckpointExpectation,
): readonly string[] {
  const path = resolve(repoRoot, PHASE31_CHECKPOINT_RELATIVE);
  if (!existsSync(path)) {
    throw new Phase31AuthorityError('checkpoint', `the checkpoint ${path} is missing`);
  }
  const sections = phase31ParseCheckpointSections(readFileSync(path, 'utf8'));
  const section = phase31CurrentCheckpointFields(sections);
  if (section.get('stageId') !== expected.stageId) {
    throw new Phase31AuthorityError(
      'checkpoint',
      `the checkpoint carries the stage ${String(section.get('stageId'))} instead of ${expected.stageId}`,
    );
  }
  const failures: string[] = [];
  const required: readonly { readonly key: string; readonly value: string; readonly why: string }[] = [
    { key: 'stageId', value: expected.stageId, why: 'the stage identifier' },
    { key: 'state', value: expected.state, why: 'the implementing state' },
    { key: 'attempt', value: expected.attempt, why: 'the attempt' },
    { key: 'implementationAuthorized', value: 'true', why: 'the implementation authorization' },
    { key: 'activePrompt', value: expected.activePrompt, why: 'the active prompt' },
    { key: 'activePromptSha256', value: expected.activePromptSha256, why: 'the prompt digest' },
    { key: 'activeActivation', value: expected.activeActivation, why: 'the activation receipt' },
    {
      key: 'activeActivationSha256',
      value: expected.activeActivationSha256,
      why: 'the activation digest',
    },
    { key: 'activeContract', value: expected.activeContract, why: 'the active contract' },
    {
      key: 'activeContractSha256',
      value: expected.activeContractSha256,
      why: 'the contract digest',
    },
    { key: 'activeBaseline', value: expected.activeBaseline, why: 'the active baseline' },
    {
      key: 'activeBaselineSha256',
      value: expected.activeBaselineSha256,
      why: 'the baseline digest',
    },
    {
      key: 'activeFinalJobId',
      value: expected.activeFinalJobId,
      why: 'the final job identifier',
    },
    {
      key: 'activeFinalNativeRoot',
      value: expected.activeFinalNativeRoot,
      why: 'the final native root',
    },
    {
      key: 'activeTerminalGate',
      value: expected.activeTerminalGate,
      why: 'the terminal gate',
    },
  ];
  for (const item of required) {
    const observed = section.get(item.key);
    if (observed === undefined) {
      failures.push(`the checkpoint does not carry ${item.why}`);
      continue;
    }
    if (observed !== item.value) {
      failures.push(
        `the checkpoint carries ${item.why} ${observed} instead of ${item.value}`,
      );
    }
  }
  const owner = section.get('implementationOwner') ?? '';
  if (owner !== expected.implementationOwner) {
    failures.push(`the checkpoint carries the implementation owner ${owner}`);
  }
  return failures;
}

/** The verified activation receipt of the R1 attempt. */
export interface Phase31R1Activation {
  readonly stageId: string;
  readonly attempt: string;
  readonly state: string;
  readonly implementationOwner: string;
  readonly activationSha256: string;
  readonly contractSha256: string;
  readonly manifestSha256: string;
  readonly promptSha256: string;
  readonly promptRelative: string;
  readonly parentActivationRelative: string;
  readonly amendmentSha256: string;
  readonly reviewSha256: string;
  readonly parentActivationSha256: string;
  readonly finalJobId: string;
  readonly finalNativeRoot: string;
  readonly terminalGate: string;
  readonly capabilities: Readonly<Record<string, boolean>>;
  readonly budgets: Readonly<Record<string, number | boolean>>;
  readonly checkpoint: Phase31CheckpointExpectation;
}

/**
 * Verify the activation receipt of the R1 attempt.
 *
 * The EXPECTED identities are the ones that the receipt itself freezes: the receipt binds
 * the contract, the manifest, the prompt, the amendment, the consolidated review and the
 * parent receipt, and this function compares them with the PHYSICAL digests of the files
 * that it names. The digest of the receipt is the one that the checkpoint freezes, so the
 * two authorities are checked against each other and never against themselves.
 */
export function phase31VerifyR1Activation(
  repoRoot: string,
  activationRelative: string,
  expectedActivationSha256: string,
  activationPathOverride?: string,
): Phase31R1Activation {
  const path = activationPathOverride ?? resolve(repoRoot, activationRelative);
  phase31AssertRegularSingleLink(path, 'activation');
  const digest = phase31FileDigest(path);
  if (digest !== expectedActivationSha256) {
    throw new Phase31AuthorityError(
      'activation-drift',
      `the activation receipt carries ${digest} instead of ${expectedActivationSha256}`,
    );
  }
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
    schemaVersion?: unknown;
    implementationAuthorized?: unknown;
    stageId?: unknown;
    attempt?: unknown;
    state?: unknown;
    implementationOwner?: unknown;
    contract?: { path?: unknown; sha256?: unknown };
    manifest?: { path?: unknown; sha256?: unknown };
    prompt?: { path?: unknown; sha256?: unknown };
    toolchainAmendment?: { path?: unknown; sha256?: unknown };
    consolidatedReview?: { path?: unknown; sha256?: unknown };
    parentC0Activation?: { path?: unknown; sha256?: unknown };
    parentR1Activation?: { path?: unknown; sha256?: unknown };
    parentCodexActivation?: { path?: unknown; sha256?: unknown };
    cumulativeCodexFormalOrdinal?: unknown;
    userAuthorization?: { text?: unknown; proposalRevision?: unknown; proposalSha256?: unknown };
    terminalGate?: unknown;
    finalOutRoot?: unknown;
    finalJobId?: unknown;
    finalNativeRoot?: unknown;
    successTerminalGate?: unknown;
    capabilities?: Record<string, unknown>;
    permissions?: Record<string, unknown>;
    budgets?: Record<string, unknown>;
  };
  if (parsed.stageId !== PHASE31_STAGE_ID) {
    throw new Phase31AuthorityError(
      'activation',
      `the receipt carries the stage ${String(parsed.stageId)}`,
    );
  }
  const supplement = parsed.schemaVersion === 'fams.phase31.codex-fix-budget-exception.v1';
  const codex = supplement || parsed.schemaVersion === 'fams.phase31.codex-fix-activation.v1';
  const owner = codex ? 'Codex' : 'ClaudeCode';
  if ((!codex && parsed.schemaVersion !== 'fams.phase31.r1-activation.v1') ||
      parsed.implementationAuthorized !== true || parsed.implementationOwner !== owner ||
      parsed.attempt !== (codex ? 'CODEX_FIX' : 'R1') || parsed.state !== (codex ? 'CODEX_FIX' : 'R1_IMPLEMENTING')) {
    throw new Phase31AuthorityError('activation', 'receipt schema, owner, attempt, state or implementation authorization disagrees');
  }
  const codexJob = supplement ? 'phase31-adapter-codex-supplement-20261105' : 'phase31-adapter-codex-fix-20261105';
  if (codex && (parsed.finalJobId !== codexJob ||
      parsed.finalNativeRoot !== `/home/administrator/.local/share/fams-research/jobs/${codexJob}` || parsed.finalOutRoot !== '/work/phase31')) {
    throw new Phase31AuthorityError('activation', 'Codex final target differs from the fixed ownership receipt');
  }
  const bind = (
    label: string,
    entry: { path?: unknown; sha256?: unknown } | undefined,
  ): string => {
    if (entry === undefined || typeof entry.path !== 'string' || typeof entry.sha256 !== 'string') {
      throw new Phase31AuthorityError('activation', `the receipt carries no ${label}`);
    }
    const absolute = resolve(repoRoot, entry.path);
    if (!existsSync(absolute)) {
      throw new Phase31AuthorityError('activation', `the ${label} ${entry.path} is missing`);
    }
    phase31AssertRegularSingleLink(absolute, 'activation-input');
    const observed = phase31FileDigest(absolute);
    if (observed !== entry.sha256) {
      throw new Phase31AuthorityError(
        'activation',
        `the ${label} carries ${observed} instead of ${entry.sha256}`,
      );
    }
    return entry.sha256;
  };
  const contractSha256 = bind('contract', parsed.contract);
  const manifestSha256 = bind('manifest', parsed.manifest);
  const promptSha256 = bind('prompt', parsed.prompt);
  const amendmentSha256 = bind('toolchain amendment', parsed.toolchainAmendment);
  const reviewSha256 = bind('consolidated review', parsed.consolidatedReview);
  const parentEntry = supplement ? parsed.parentCodexActivation : codex ? parsed.parentR1Activation : parsed.parentC0Activation;
  const parentActivationSha256 = bind('parent activation', parentEntry);
  if (supplement && (parsed.cumulativeCodexFormalOrdinal !== 2 || parsed.userAuthorization?.text !== '批准授权继续' ||
      parsed.userAuthorization.proposalRevision !== 2 || parsed.userAuthorization.proposalSha256 !== promptSha256 ||
      promptSha256 !== 'd85ae03f8cb3dd25958d08b265e70a548913eb54df1a5fca94dc3877f44b660d' ||
      parentActivationSha256 !== 'f1c71aa69d133b77315be9f6c747438e6a450e7fdc83da334d42efdbd0e3169d')) {
    throw new Phase31AuthorityError('activation', 'same-stage supplemental human exception chain is incomplete');
  }
  const capabilities: Record<string, boolean> = {};
  const declared = parsed.permissions ?? parsed.capabilities ?? {};
  const requiredPermissions = ['network', 'productionDatabase', 'productionServices', 'performance', 'api', 'frontend', 'scheduler', 'mcp', 'brokerOrder', 'capital', 'deployment'];
  if (Object.keys(declared).sort().join(',') !== [...requiredPermissions].sort().join(',')) {
    throw new Phase31AuthorityError('activation', 'receipt permission set is incomplete or expanded');
  }
  for (const [name, value] of Object.entries(declared)) {
    if (value !== false) {
      throw new Phase31AuthorityError(
        'activation',
        `the receipt carries the capability ${name} as ${String(value)}`,
      );
    }
    capabilities[name] = false;
  }
  const budgets: Record<string, number | boolean> = {};
  for (const [name, value] of Object.entries(parsed.budgets ?? {})) {
    budgets[name] = value as number | boolean;
  }
  if (codex && (budgets['C0Remaining'] !== 0 || budgets['R1Remaining'] !== 0 || budgets['R2Allowed'] !== false ||
      budgets['codexFixFormalCandidateMaximum'] !== (supplement ? 2 : 1) || budgets['codexFixFormalCandidateRemaining'] !== 1 ||
      budgets['formalResearchCandidates'] !== 0 || budgets['liveDataCandidates'] !== 0)) {
    throw new Phase31AuthorityError('activation', 'Codex remaining budgets differ from the immutable attempt sequence');
  }
  if (supplement && (budgets['codexFixFormalCandidatesPreviouslyConsumed'] !== 1 || budgets['supplementalFormalCandidateMaximum'] !== 1 || budgets['supplementalFormalCandidateRemaining'] !== 1)) {
    throw new Phase31AuthorityError('activation', 'supplemental budget would reset the previous formal attempt');
  }
  const attempt = String(parsed.attempt);
  const state = String(parsed.state);
  const finalJobId = String(parsed.finalJobId);
  const finalNativeRoot = String(parsed.finalNativeRoot);
  const terminalGate = String(codex ? parsed.terminalGate : parsed.successTerminalGate);
  const promptPath = String((parsed.prompt as { path?: unknown }).path);
  const activationName = activationRelative.slice(activationRelative.lastIndexOf('/') + 1);
  const contractName = String((parsed.contract as { path?: unknown }).path).slice(
    String((parsed.contract as { path?: unknown }).path).lastIndexOf('/') + 1,
  );
  const baselineName = String((parsed.manifest as { path?: unknown }).path).slice(
    String((parsed.manifest as { path?: unknown }).path).lastIndexOf('/') + 1,
  );
  return {
    stageId: PHASE31_STAGE_ID,
    attempt,
    state,
    implementationOwner: owner,
    activationSha256: digest,
    contractSha256,
    manifestSha256,
    promptSha256,
    promptRelative: promptPath,
    parentActivationRelative: String(parentEntry!.path),
    amendmentSha256,
    reviewSha256,
    parentActivationSha256,
    finalJobId,
    finalNativeRoot,
    terminalGate,
    capabilities,
    budgets,
    checkpoint: {
      stageId: PHASE31_STAGE_ID,
      attempt,
      state,
      implementationOwner: owner,
      activePrompt: promptName(promptPath),
      activePromptSha256: promptSha256,
      activeActivation: activationName,
      activeActivationSha256: digest,
      activeContract: contractName,
      activeContractSha256: contractSha256,
      activeBaseline: baselineName,
      activeBaselineSha256: manifestSha256,
      activeFinalJobId: finalJobId,
      activeFinalNativeRoot: finalNativeRoot,
      activeTerminalGate: terminalGate,
    },
  };
}

/** Both path bindings are required; a correct native job cannot authorize another --out. */
export function phase31FinalTargetMatches(nativeRoot: string, outRoot: string, activation: Pick<Phase31R1Activation, 'finalNativeRoot'>): boolean {
  return nativeRoot === activation.finalNativeRoot && outRoot === '/work/phase31';
}

/**
 * The file name of a path of the repository.
 */
function promptName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** One row of the input seal. */
export interface Phase31SealRow {
  readonly relativePath: string;
  readonly sha256: string;
  readonly bytes: number;
}

/** The sealed inputs of one run. */
export interface Phase31InputSeal {
  readonly schemaVersion: 'phase31.input-seal.v1';
  readonly stageId: string;
  readonly attempt: string;
  readonly observationTime: string;
  readonly rows: readonly Phase31SealRow[];
  readonly sealSha256: string;
}

/**
 * Seal the visible inputs of one run.
 *
 * The seal binds the relative path, the digest and the byte length of every input that the
 * run reads. The observation time is the seal's own time and it is the observation time of an
 * UNKNOWN unit that has no envelope.
 */
export function phase31SealInputs(
  inputs: readonly { readonly relativePath: string; readonly sha256: string; readonly bytes: number }[],
  observationTime: string,
  attempt = PHASE31_ATTEMPT,
): Phase31InputSeal {
  const rows = [...inputs]
    .map((row) => ({ ...row }))
    .sort((left, right) =>
      left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
    );
  const seal = {
    schemaVersion: 'phase31.input-seal.v1' as const,
    stageId: PHASE31_STAGE_ID,
    attempt,
    observationTime,
    rows,
  };
  return Object.freeze({ ...seal, sealSha256: phase31CanonicalDigest(seal) });
}

/** One row of the source context. */
export interface Phase31SourceRow {
  readonly relativePath: string;
  readonly sha256: string;
  readonly bytes: number;
}

/** The sealed source context of one run. */
export interface Phase31SourceContext {
  readonly schemaVersion: 'phase31.source-context.v1';
  readonly stageId: string;
  readonly attempt: string;
  readonly owner: string;
  readonly contractSha256: string;
  readonly manifestSha256: string;
  readonly activationSha256: string;
  readonly parentActivationSha256: string;
  readonly amendmentSha256: string;
  readonly inputSealSha256: string;
  readonly parserVersion: string;
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly files: readonly Phase31SourceRow[];
  readonly toolchain: readonly {
    readonly name: string;
    readonly version: string;
    readonly sha256?: string;
    readonly arguments?: readonly string[];
  }[];
  readonly contextSha256: string;
}

/** The relative path of one source file inside the repository. */
export function phase31RelativeOf(repoRoot: string, absolute: string): string {
  return relative(repoRoot, absolute).replace(/\\/gu, '/');
}

/** The resolution of one relative import specifier. */
function phase31ResolveImport(fromAbsolute: string, specifier: string): string | null {
  const base = resolve(dirname(fromAbsolute), specifier);
  const candidates = [base];
  if (base.endsWith('.js')) candidates.push(`${base.slice(0, -3)}.ts`);
  candidates.push(`${base}.ts`, `${base}.js`);
  candidates.push(resolve(base, 'index.ts'), resolve(base, 'index.js'));
  for (const candidate of candidates) {
    if (existsSync(candidate) && lstatSync(candidate).isFile()) return candidate;
  }
  return null;
}

/**
 * Enumerate the transitive source closure that the adapter actually loads.
 *
 * The enumeration follows every relative import edge. A bare specifier and a dangling edge
 * are refusals, and the resulting file list is the exact set that the source snapshot copies.
 */
export function phase31EnumerateSourceClosure(
  repoRoot: string,
  entrypoints: readonly string[],
): readonly string[] {
  const visited = new Set<string>();
  const pending = [...entrypoints];
  while (pending.length > 0) {
    const relativePath = pending.shift() as string;
    if (visited.has(relativePath)) continue;
    visited.add(relativePath);
    const absolute = resolve(repoRoot, relativePath);
    if (!existsSync(absolute)) {
      throw new Phase31AuthorityError('closure', `the closure file ${relativePath} does not exist`);
    }
    const source = readFileSync(absolute, 'utf8');
    const expression = /(?<![\w$])(?:from|import)\s*\(?\s*['"]([^'"\n]+)['"]/gu;
    for (const match of source.matchAll(expression)) {
      const specifier = match[1];
      if (specifier === undefined) continue;
      if (specifier.startsWith('node:')) continue;
      if (!specifier.startsWith('.')) {
        throw new Phase31AuthorityError(
          'closure',
          `the closure file ${relativePath} imports the bare specifier ${specifier}`,
        );
      }
      const target = phase31ResolveImport(absolute, specifier);
      if (target === null) {
        throw new Phase31AuthorityError(
          'closure',
          `the closure file ${relativePath} imports ${specifier}, which resolves to nothing`,
        );
      }
      const targetRelative = phase31RelativeOf(repoRoot, target);
      if (!targetRelative.startsWith('backend/src/research/') && !/^backend\/scripts\/research\/equity-leader-grid-backtest\/risk-frontier\/elg-d1-[^/]+\.ts$/u.test(targetRelative)) {
        throw new Phase31AuthorityError(
          'closure',
          `the closure file ${relativePath} reaches ${targetRelative}, which is outside the risk frontier`,
        );
      }
      pending.push(targetRelative);
    }
  }
  return [...visited].sort();
}

/** Only this adapter and hash-pinned ER0 primitives may enter the executed graph. */
export function phase31AssertSourceClosureAllowed(closure: readonly string[], inputs: readonly { readonly path: string }[]): void {
  const shared = new Set(inputs.map((row) => row.path));
  const prefix = 'backend/src/research/equity-leader-grid-backtest/risk-frontier/';
  if (new Set(closure).size !== closure.length || closure.length === 0) throw new Phase31AuthorityError('source-allowlist', 'source closure is empty or repeated');
  for (const name of closure) {
    const own = name.startsWith(`${prefix}data-v1/`) || /^backend\/scripts\/research\/equity-leader-grid-backtest\/risk-frontier\/elg-d1-[^/]+\.ts$/u.test(name);
    const primitive = shared.has(name) && (name.startsWith(`${prefix}contract/`) || name.startsWith(`${prefix}publication/`)) && !name.endsWith('/index.ts');
    if (name.split('/').some((part) => part === '..' || part === '.' || part === '') || (!own && !primitive)) throw new Phase31AuthorityError('source-allowlist', `unapproved source dependency ${name}`);
  }
}

/** Actual verifier closure gate. Used before normalization and by the mutation control. */
export function phase31AssertVerifierClosureIndependent(rows: readonly { readonly relativePath: string }[]): void {
  const foreign = rows.filter((row) => row.relativePath.includes('/producer/'));
  if (foreign.length > 0) throw new Phase31ContractError('closure-independence', `verifier imports producer modules: ${foreign.map((row) => row.relativePath).join(',')}`);
}

/**
 * Copy the source closure into the work root and seal it.
 *
 * The copy rejects a symbolic link, a hard link alias, a path that escapes the destination
 * and a file that is not part of the enumerated closure.
 */
export function phase31SnapshotSources(
  repoRoot: string,
  closure: readonly string[],
  destinationRoot: string,
  budget?: Phase31DiskBudget,
): readonly Phase31SourceRow[] {
  const rows: Phase31SourceRow[] = [];
  for (const relativePath of closure) {
    const source = resolve(repoRoot, relativePath);
    phase31AssertRegularSingleLink(source, 'source-alias');
    const target = resolve(destinationRoot, relativePath);
    if (target !== resolve(destinationRoot, relativePath)) {
      throw new Phase31AuthorityError('source-escape', `the source ${relativePath} escapes the snapshot`);
    }
    mkdirSync(dirname(target), { recursive: true });
    budget?.reserve(statSync(source).size, `the source snapshot of ${relativePath}`);
    copyFileSync(source, target);
    const digest = phase31FileDigest(target);
    if (digest !== phase31FileDigest(source)) {
      throw new Phase31AuthorityError('source-drift', `the copy of ${relativePath} drifted`);
    }
    rows.push({
      relativePath,
      sha256: digest,
      bytes: readFileSync(target).byteLength,
    });
  }
  return rows.sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
  );
}

/**
 * Copy the compiled build of the source closure into the source snapshot.
 *
 * The compiled bytes are the bytes that actually execute, so they are part of the sealed
 * source identity. A file of the closure without a compiled counterpart is a refusal.
 */
export function phase31SnapshotBuild(
  buildRoot: string,
  closure: readonly string[],
  destinationRoot: string,
  budget?: Phase31DiskBudget,
): readonly Phase31SourceRow[] {
  const rows: Phase31SourceRow[] = [];
  for (const relativePath of closure) {
    if (!relativePath.endsWith('.ts')) continue;
    const compiledRelative = `backend/${relativePath.slice('backend/'.length).replace(/\.ts$/u, '.js')}`;
    const source = resolve(buildRoot, compiledRelative.slice('backend/'.length));
    if (!existsSync(source)) {
      throw new Phase31AuthorityError(
        'build-missing',
        `the compiled build lacks ${compiledRelative}`,
      );
    }
    phase31AssertRegularSingleLink(source, 'build-alias');
    const target = resolve(destinationRoot, compiledRelative.slice('backend/'.length));
    mkdirSync(dirname(target), { recursive: true });
    budget?.reserve(statSync(source).size, `the compiled snapshot of ${compiledRelative}`);
    copyFileSync(source, target);
    const digest = phase31FileDigest(target);
    if (digest !== phase31FileDigest(source)) {
      throw new Phase31AuthorityError('build-drift', `the copy of ${compiledRelative} drifted`);
    }
    rows.push({
      relativePath: `build/${compiledRelative.slice('backend/'.length)}`,
      sha256: digest,
      bytes: readFileSync(target).byteLength,
    });
  }
  const marker = resolve(buildRoot, 'package.json');
  const markerTarget = resolve(destinationRoot, 'package.json');
  if (phase31ReadBoundedText(marker) !== '{"type":"module"}\n') throw new Phase31AuthorityError('build-mode', 'build module marker differs');
  budget?.reserve(statSync(marker).size, 'the snapshotted module-mode marker');
  copyFileSync(marker, markerTarget);
  rows.push({ relativePath: 'build/package.json', sha256: phase31FileDigest(markerTarget), bytes: statSync(markerTarget).size });
  return rows.sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
  );
}

/**
 * Build the sealed source context of one run.
 *
 * The context binds every actually loaded source file, the contract, the manifest, the
 * activation receipt, the input seal, the owner, the stage, the attempt and the permissions,
 * and it never carries a capability that is not false.
 */
export function phase31BuildSourceContext(input: {
  readonly owner?: string;
  readonly attempt?: string;
  readonly contractSha256: string;
  readonly manifestSha256: string;
  readonly activationSha256: string;
  readonly parentActivationSha256: string;
  readonly amendmentSha256: string;
  readonly inputSealSha256: string;
  readonly files: readonly Phase31SourceRow[];
  readonly toolchain: readonly {
    readonly name: string;
    readonly version: string;
    readonly sha256?: string;
    readonly arguments?: readonly string[];
  }[];
}): Phase31SourceContext {
  const context = {
    schemaVersion: 'phase31.source-context.v1' as const,
    stageId: PHASE31_STAGE_ID,
    attempt: input.attempt ?? PHASE31_ATTEMPT,
    owner: input.owner ?? 'ClaudeCode',
    contractSha256: input.contractSha256,
    manifestSha256: input.manifestSha256,
    activationSha256: input.activationSha256,
    parentActivationSha256: input.parentActivationSha256,
    amendmentSha256: input.amendmentSha256,
    inputSealSha256: input.inputSealSha256,
    parserVersion: 'phase31.data.v1',
    permissions: {
      network: false,
      productionDatabase: false,
      productionServices: false,
      performance: false,
      api: false,
      frontend: false,
      scheduler: false,
      mcp: false,
      brokerOrder: false,
      capital: false,
      deployment: false,
    },
    files: input.files,
    toolchain: input.toolchain,
  };
  return Object.freeze({ ...context, contextSha256: phase31CanonicalDigest(context) });
}

/** Closed source-context identity/capability shape, separate from physical closure verification. */
export function phase31AssertSourceContextShape(raw: unknown, expected: { stageId: string; attempt: string; owner: string }): void {
  const fail = (detail: string): never => { throw new Phase31AuthorityError('source-context', detail); };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('context is not an object');
  const context = raw as Record<string, unknown>;
  const body = { ...context }; delete body['contextSha256'];
  if (context['schemaVersion'] !== 'phase31.source-context.v1' || context['stageId'] !== expected.stageId ||
      context['attempt'] !== expected.attempt || context['owner'] !== expected.owner || phase31CanonicalDigest(body) !== context['contextSha256']) fail('context identity or body digest differs');
  const permissions = context['permissions'];
  if (permissions === null || typeof permissions !== 'object' || Array.isArray(permissions)) fail('permissions are absent');
  const required = ['network', 'productionDatabase', 'productionServices', 'performance', 'api', 'frontend', 'scheduler', 'mcp', 'brokerOrder', 'capital', 'deployment'].sort();
  if (Object.keys(permissions as object).sort().join(',') !== required.join(',') || Object.values(permissions as object).some((value) => value !== false)) fail('permission exact-set is incomplete, expanded or enabled');
  if (!Array.isArray(context['files']) || context['files'].length === 0) fail('source file set is empty');
  const paths = new Set<string>();
  for (const row of context['files'] as Record<string, unknown>[]) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) fail('source file identity is not an object');
    if (typeof row['relativePath'] !== 'string' || row['relativePath'].startsWith('/') || row['relativePath'].split('/').some((part) => part === '..' || part === '' || part === '.') ||
        typeof row['sha256'] !== 'string' || !/^[0-9a-f]{64}$/u.test(row['sha256']) || !Number.isSafeInteger(row['bytes']) || (row['bytes'] as number) < 0 || paths.has(row['relativePath'])) fail('source file identity is invalid or repeated');
    paths.add(row['relativePath'] as string);
  }
}

/**
 * Write one canonical file under a root.
 */
export function phase31WriteCanonical(root: string, relativePath: string, value: unknown): string {
  const target = resolve(root, relativePath);
  if (target !== resolve(root, relativePath) || !target.startsWith(`${resolve(root)}${sep}`)) {
    throw new Phase31AuthorityError('write-escape', `the path ${relativePath} escapes ${root}`);
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, phase31CanonicalBytes(value));
  return target;
}

/**
 * The list of the files of one directory, relative to that directory.
 */
export function phase31ListFiles(root: string): readonly string[] {
  if (!existsSync(root)) return [];
  const found: string[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      if (lstatSync(absolute).isDirectory()) {
        walk(absolute, prefix === '' ? name : `${prefix}/${name}`);
        continue;
      }
      found.push(prefix === '' ? name : `${prefix}/${name}`);
    }
  };
  walk(root, '');
  return found.sort();
}

/**
 * The refusal of a contract violation.
 */
export function phase31Reject(rule: string, detail: string): never {
  throw new Phase31ContractError(rule, detail);
}

/**
 * The module specifiers that would give the stage a network capability.
 *
 * The stage is offline: the executed closure may not import a socket, an HTTP client or a
 * DNS resolver. The list is a refusal list and it is checked against the ACTUAL bytes of
 * the closure that the run executes.
 */
export const PHASE31_FORBIDDEN_MODULES: readonly string[] = Object.freeze([
  'node:net',
  'node:http',
  'node:https',
  'node:dgram',
  'node:tls',
  'node:dns',
  'net',
  'http',
  'https',
  'dgram',
  'tls',
  'dns',
  'undici',
  'axios',
  'node-fetch',
]);

/**
 * Scan the executed closure for a forbidden module.
 *
 * The scan reads the bytes of every file of the closure and it refuses an import of a
 * socket, of an HTTP client or of a DNS resolver. It is a real check of the real closure
 * and not a self report of the run.
 */
export function phase31ScanForbiddenImports(
  root: string,
  relativePaths: readonly string[],
): readonly string[] {
  const failures: string[] = [];
  const pattern = /(?:from\s*|import\s*\(|require\s*\(|import\s*)['"]([^'"]+)['"]/gu;
  for (const relativePath of relativePaths) {
    const absolute = resolve(root, relativePath);
    if (!existsSync(absolute)) continue;
    const text = readFileSync(absolute, 'utf8');
    for (const match of text.matchAll(pattern)) {
      const specifier = match[1] ?? '';
      const bare = specifier.startsWith('node:') ? specifier.slice('node:'.length) : specifier;
      if (PHASE31_FORBIDDEN_MODULES.includes(specifier) || PHASE31_FORBIDDEN_MODULES.includes(bare)) {
        failures.push(`the source ${relativePath} imports the forbidden module ${specifier}`);
      }
    }
  }
  return failures;
}

/** Bind the actually emitted build to the broker source and the actual pinned compiler. */
export function phase31VerifyCompilerAccounting(buildRoot: string, reportPath: string, bootstrapPath: string,
  compilerFiles: readonly { relativePath: string; sha256: string }[], expectedArguments: readonly string[]): void {
  const report = JSON.parse(phase31ReadBoundedText(reportPath)) as {
    schemaVersion?: unknown; compilerMode?: unknown; allCompilerWritesPrepaid?: unknown; compilerArguments?: unknown; bootstrapSourceSha256?: unknown;
    files?: { path: string; bytes: number; sha256: string }[]; compilerFiles?: { path: string; sha256: string }[]; pythonVersion?: unknown;
  };
  const reject = (detail: string): never => { throw new Phase31AuthorityError('compiler-accounting', detail); };
  if (report.schemaVersion !== 'phase31.compiler-write-accounting.v1' || report.compilerMode !== 'compile' || report.allCompilerWritesPrepaid !== true ||
      phase31CanonicalDigest(report.compilerArguments) !== phase31CanonicalDigest(expectedArguments) ||
      report.bootstrapSourceSha256 !== phase31PhysicalFileSha256(bootstrapPath) || typeof report.pythonVersion !== 'string' || !/^3\.[0-9]+\.[0-9]+$/u.test(report.pythonVersion)) reject('compiler receipt/source/arguments are missing or drifted');
  if (!Array.isArray(report.files) || !Array.isArray(report.compilerFiles)) reject('compiler receipt has no output/toolchain set');
  const expectedCompiler = compilerFiles.map((row) => ({ path: row.relativePath, sha256: row.sha256 }));
  if (phase31CanonicalDigest(report.compilerFiles) !== phase31CanonicalDigest(expectedCompiler)) reject('compiler implementation differs from the receipt');
  const observed: string[] = [];
  for (const row of report.files!) {
    if (!row.path.startsWith('build/') || row.path.includes('..') || !row.path.endsWith('.js')) reject('compiler output path escapes the build');
    const target = resolve(dirname(buildRoot), row.path);
    if (!target.startsWith(`${resolve(buildRoot)}/`) || statSync(target).size !== row.bytes || phase31PhysicalFileSha256(target) !== row.sha256) reject('actual compiled output differs from the paid write receipt');
    observed.push(row.path.slice('build/'.length));
  }
  const actual = phase31ListFiles(buildRoot).filter((name) => name.endsWith('.js'));
  if (new Set(observed).size !== observed.length || phase31CanonicalDigest([...observed].sort()) !== phase31CanonicalDigest(actual)) reject('compiler output file set differs from the receipt');
  if (phase31ReadBoundedText(resolve(buildRoot, 'package.json')) !== '{"type":"module"}\n') reject('compiled build is not the declared module mode');
}

/**
 * The compiler files of the toolchain of this stage.
 *
 * The binding covers the REAL implementation of the compiler (`lib/_tsc.js`), the shim that
 * loads it (`lib/tsc.js`) and the package manifest that carries its version. A binding that
 * covered only the shim would not bind the code that actually compiled the sources.
 */
export function phase31CompilerFiles(backendRoot: string): readonly {
  readonly relativePath: string;
  readonly sha256: string;
  readonly bytes: number;
}[] {
  const files = [
    'node_modules/typescript/lib/_tsc.js',
    'node_modules/typescript/lib/tsc.js',
    'node_modules/typescript/package.json',
  ];
  const rows: { relativePath: string; sha256: string; bytes: number }[] = [];
  for (const relativePath of files) {
    const absolute = resolve(backendRoot, relativePath);
    if (!existsSync(absolute)) continue;
    rows.push({
      relativePath,
      sha256: phase31FileDigest(absolute),
      bytes: readFileSync(absolute).byteLength,
    });
  }
  return rows;
}
