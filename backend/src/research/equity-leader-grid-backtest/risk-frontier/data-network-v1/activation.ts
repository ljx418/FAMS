/**
 * PHASE31B-PROVIDER-BOUNDARY — the activation and the authority of the boundary.
 *
 * The activation receipt 153 is the ONLY authority of this stage. This module verifies the
 * physical bytes of the receipt and of every input that it binds, it refuses a receipt of
 * another stage, another attempt or another owner, and it refuses the live mode before any
 * name resolution and before any connection.
 *
 * The expected digests are PINNED IN THIS SOURCE. A receipt that carries another digest, a
 * receipt that was rewritten and a manifest that drifted are all refusals: the boundary
 * never trusts a document about itself.
 */

import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

import {
  PHASE31B_ATTEMPT,
  PHASE31B_CONTRACT_VERSION,
  PHASE31B_STAGE_ID,
  Phase31BError,
  phase31bIsPlainObject,
} from './contracts.js';
import { phase31bPhysicalFileSha256 } from './io.js';

/** The pinned physical digests of the frozen inputs of this stage. */
export const PHASE31B_PINNED_INPUTS: Readonly<Record<string, string>> = Object.freeze({
  '145_PHASE_3_1A_FINAL_ACCEPTANCE.json':
    'cd843d6a955d9e3668a0898c506a03c0828705d3386976348b18c801acf44556',
  '146_PHASE_3_1B_NETWORK_BOUNDARY_CONTRACT.md':
    'a4dba4768ca5d569e7c7fd36cdacb3c1d78fba38cd9f6db6e2b06e78afc55cb9',
  '147_PHASE_3_1B_INPUT_MANIFEST.json':
    '3c4e053d9723d5670ec94f383a5cfbb540f472801a43f875a46057acae8ecb87',
  '148_PHASE_3_1B_CLAUDECODE_PROMPT.md':
    'e6f1d4f0540b3c89cdef9d7074bb9c615a9463c2d35252c0fef4465d14a32c4b',
  '149_PHASE_3_1B_CONTRACT_REVIEW_AND_CLOSURE.md':
    '4033d4edc847d7106e0cb76fd652259a4907b55e200c7d65e19db7b76ee34e72',
  '150_PHASE_3_1B_PREPARATION_ACCEPTANCE.json':
    '76b2302360527a0db12d213d059805b98877fb72dd2b6fc7b313c3dcb6999aeb',
  '151_PHASE_3_1B_RESUME_PRECHECK.json':
    'abe351ca2c5ee3fb3b225e853b1251e55a518e5d1ab83ceb57f92d0f65e55fd3',
  '152_PHASE_3_1B_MOUNT_REATTACHMENT_AMENDMENT.md':
    '321e31bdca9b9d302033755a9d5e161e8453357b130a049bb2b8389de44cc528',
  '153_PHASE_3_1B_C0_ACTIVATION.json':
    '3a894883b0728f364ca07c1bf1ec89cafea75af05a3e642bf58df42014e309a0',
  '156_PHASE_3_1B_C0_CANDIDATE_INTAKE.json':
    'a237ac6a52110f2582f9be538ab59324346ba2b88a0ffa76ede221e9d72b8940',
  '157_PHASE_3_1B_C0_CONSOLIDATED_REVIEW.md':
    'd12f60503474fd812ac7e2788253747f64c595606c1d7a6cefcc099fe1329e70',
  '158_PHASE_3_1B_R1_CLAUDECODE_PROMPT.md':
    '8a46cd84acc5788970709b9907817322885de2ba106f50d314cc25e8ee692221',
  '159_PHASE_3_1B_R1_ACTIVATION.json':
    '392e988a75252a7f7c23da036fda55944088e3f05a001ccaadf7705711d357e6',
  '161_PHASE_3_1B_R1_INTERRUPTION_AND_CODEX_CONTINUATION.json':
    '95bdd5db51deb862864f6e6438b7f67ef320c4d31c225eecfc476b32dbf536c3',
  'software-manifest.json':
    'a987a0b56610f6e1d68d5c556266101afa6918a46e33012f73803e71a2154b5d',
});

/** The relative path of the software manifest inside the audit directory. */
export const PHASE31B_SOFTWARE_MANIFEST_RELATIVE = 'phase31b-inputs/software-manifest.json';

/** The authority of one run of the boundary. */
export interface Phase31BAuthority {
  readonly stageId: string;
  readonly attempt: string;
  readonly contractVersion: string;
  readonly jobId: string;
  readonly finalJobId: string;
  readonly finalNativeRoot: string;
  readonly containerOutput: string;
  readonly candidateRoot: string;
  readonly implementationOwner: string;
  readonly implementationWindow: string;
  readonly activationSha256: string;
  readonly manifestSha256: string;
  readonly contractSha256: string;
  readonly softwareManifestSha256: string;
  readonly precheckSha256: string;
  readonly wireBudgetMaximum: number;
  readonly publicNetworkRequests: number;
  readonly liveDataCandidates: number;
  readonly formalResearchCandidates: number;
  readonly permissions: Readonly<Record<string, boolean>>;
}

/** The parameters of the authority check. */
export interface Phase31BAuthorityInput {
  readonly contractPath: string;
  readonly manifestPath: string;
  readonly activationPath: string;
  readonly precheckPath: string;
}

/**
 * The physical digest of a file, refused when it is missing or unreadable.
 */
export function phase31bRequiredFileSha256(path: string): string {
  try {
    return phase31bPhysicalFileSha256(path, 64 * 1024 * 1024);
  } catch (error) {
    throw new Phase31BError('authority', `the input ${path} is missing or unreadable: ${String(error)}`);
  }
}

/**
 * The live mode is refused before any name resolution and before any connection.
 *
 * The check is deliberately the first statement of the entry points: it never depends on a
 * socket, on a resolver or on an environment variable.
 */
export function phase31bRefuseLiveMode(mode: string): void {
  if (mode === 'live') {
    throw new Phase31BError(
      'live-activation',
      'LIVE_ACTIVATION_REQUIRED: this candidate has no public network mode and no live receipt',
    );
  }
  if (mode.length === 0) {
    throw new Phase31BError('authority', 'the mode is empty');
  }
}

/**
 * Verify the activation and every bound input, and return the authority of the run.
 *
 * The check is a chain of exact physical digests. The receipt of another stage, another
 * attempt or another owner is refused, and so is a receipt whose bound inputs drifted.
 */
export function phase31bVerifyAuthority(input: Phase31BAuthorityInput): Phase31BAuthority {
  const activationSha256 = phase31bRequiredFileSha256(input.activationPath);
  const activationName = basename(input.activationPath);
  const expectedActivation = PHASE31B_PINNED_INPUTS[activationName];
  if (expectedActivation === undefined) {
    throw new Phase31BError('authority', `the activation ${activationName} is not a known receipt`);
  }
  if (activationSha256 !== expectedActivation) {
    throw new Phase31BError(
      'authority',
      `the activation carries the digest ${activationSha256} instead of the pinned digest`,
    );
  }
  const manifestSha256 = phase31bRequiredFileSha256(input.manifestPath);
  if (manifestSha256 !== PHASE31B_PINNED_INPUTS['147_PHASE_3_1B_INPUT_MANIFEST.json']) {
    throw new Phase31BError(
      'authority',
      `the manifest carries the digest ${manifestSha256} instead of the pinned digest`,
    );
  }
  const contractSha256 = phase31bRequiredFileSha256(input.contractPath);
  if (contractSha256 !== PHASE31B_PINNED_INPUTS['146_PHASE_3_1B_NETWORK_BOUNDARY_CONTRACT.md']) {
    throw new Phase31BError(
      'authority',
      `the contract carries the digest ${contractSha256} instead of the pinned digest`,
    );
  }
  const auditDirectory = dirname(resolve(input.manifestPath));
  for (const [name, expected] of Object.entries(PHASE31B_PINNED_INPUTS)) {
    const path = name === 'software-manifest.json'
      ? resolve(auditDirectory, PHASE31B_SOFTWARE_MANIFEST_RELATIVE)
      : resolve(auditDirectory, name);
    const actual = phase31bRequiredFileSha256(path);
    if (actual !== expected) {
      throw new Phase31BError(
        'authority',
        `the bound input ${name} carries the digest ${actual} instead of ${expected}`,
      );
    }
  }
  const precheckSha256 = phase31bRequiredFileSha256(input.precheckPath);
  if (precheckSha256 !== PHASE31B_PINNED_INPUTS['151_PHASE_3_1B_RESUME_PRECHECK.json']) {
    throw new Phase31BError('authority', 'the precheck carries another digest');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(input.activationPath, 'utf8')) as unknown;
  } catch {
    throw new Phase31BError('authority', 'the activation is not JSON');
  }
  if (!phase31bIsPlainObject(parsed)) {
    throw new Phase31BError('authority', 'the activation is not an object');
  }
  const continuation = parsed;
  if (activationName !== '161_PHASE_3_1B_R1_INTERRUPTION_AND_CODEX_CONTINUATION.json' ||
      continuation['implementationOwner'] !== 'Codex' || continuation['attempt'] !== 'R1') {
    throw new Phase31BError('authority', 'the current edit lease is the Codex continuation of R1');
  }
  const original = continuation['originalR1Activation'];
  if (!phase31bIsPlainObject(original) ||
      original['sha256'] !== PHASE31B_PINNED_INPUTS['159_PHASE_3_1B_R1_ACTIVATION.json']) {
    throw new Phase31BError('authority', 'the continuation does not bind the allocated R1');
  }
  const base: unknown = JSON.parse(readFileSync(resolve(auditDirectory, '159_PHASE_3_1B_R1_ACTIVATION.json'), 'utf8'));
  if (!phase31bIsPlainObject(base)) throw new Phase31BError('authority', 'the R1 receipt is invalid');
  // 161 changes only the lease owner. Permissions, routing and budgets remain those of
  // the already allocated R1; they are never accepted from an unverified boolean.
  const receipt: Record<string, unknown> = { ...base, implementationOwner: continuation['implementationOwner'],
    implementationAuthorized: continuation['implementationAuthorized'] };
  if (receipt['stageId'] !== PHASE31B_STAGE_ID) {
    throw new Phase31BError('authority', `the activation belongs to the stage ${String(receipt['stageId'])}`);
  }
  const attempt = String(receipt['attempt'] ?? '');
  if (attempt !== 'C0' && attempt !== 'R1') {
    throw new Phase31BError('authority', `the activation belongs to the attempt ${attempt}`);
  }
  if (attempt === 'R1' && PHASE31B_ATTEMPT !== 'R1') {
    throw new Phase31BError('authority', 'the R1 receipt is used by a C0 build');
  }
  if (receipt['contractVersion'] !== PHASE31B_CONTRACT_VERSION) {
    throw new Phase31BError('authority', 'the activation carries another contract version');
  }
  if (receipt['implementationAuthorized'] !== true) {
    throw new Phase31BError('authority', 'the activation does not authorize an implementation');
  }
  if (receipt['implementationOwner'] !== 'Codex') {
    throw new Phase31BError('authority', 'the activation names another implementation owner');
  }
  const bound = receipt['boundInputs'];
  if (!phase31bIsPlainObject(bound)) {
    throw new Phase31BError('authority', 'the activation carries no bound inputs');
  }
  for (const [name, expected] of Object.entries(PHASE31B_PINNED_INPUTS)) {
    if (name === 'software-manifest.json') continue;
    // A receipt does not bind itself, and the original C0 receipt is bound by the
    // supplementary field of the corrective receipt.
    if (name === activationName) continue;
    if (name === '153_PHASE_3_1B_C0_ACTIVATION.json') continue;
    if (name === '159_PHASE_3_1B_R1_ACTIVATION.json') continue;
    const entry = bound[name];
    if (!phase31bIsPlainObject(entry) || entry['sha256'] !== expected) {
      throw new Phase31BError('authority', `the activation does not bind the pinned digest of ${name}`);
    }
  }
  // The software manifest is bound by its own field of the receipt.
  const software = receipt['softwareManifest'];
  if (!phase31bIsPlainObject(software) ||
      software['sha256'] !== PHASE31B_PINNED_INPUTS['software-manifest.json']) {
    throw new Phase31BError('authority', 'the activation does not bind the pinned software manifest');
  }
  const budgets = receipt['budgets'];
  if (!phase31bIsPlainObject(budgets)) {
    throw new Phase31BError('authority', 'the activation carries no budgets');
  }
  if (attempt === 'C0' && (budgets['C0Allocated'] !== 1 || budgets['C0Remaining'] !== 0)) {
    throw new Phase31BError('authority', 'the C0 attempt budget of the activation drifted');
  }
  if (budgets['R2Allowed'] !== undefined && budgets['R2Allowed'] !== false) {
    throw new Phase31BError('authority', 'the activation allows an R2');
  }
  if (budgets['publicNetworkRequests'] !== 0 || budgets['liveDataCandidates'] !== 0 ||
      budgets['formalResearchCandidates'] !== 0) {
    throw new Phase31BError('authority', 'the activation allows a live, research or public request');
  }
  const permissions = receipt['permissions'];
  if (!phase31bIsPlainObject(permissions)) {
    throw new Phase31BError('authority', 'the activation carries no permissions');
  }
  const forbidden = [
    'publicNetwork', 'dnsPublic', 'productionDatabase', 'productionServices', 'performance',
    'api', 'frontend', 'scheduler', 'mcp', 'brokerOrder', 'capital', 'deployment',
  ];
  for (const key of forbidden) {
    if (permissions[key] !== false) {
      throw new Phase31BError('authority', `the activation allows ${key}`);
    }
  }
  if (permissions['fixturePrivateNetwork'] !== true) {
    throw new Phase31BError('authority', 'the activation does not allow the private fixture network');
  }
  const routing = receipt['routingSupplement'];
  const finalJobId = phase31bIsPlainObject(routing)
    ? String(routing['finalJobId'] ?? '')
    : String(receipt['finalJobId'] ?? '');
  const finalNativeRoot = phase31bIsPlainObject(routing)
    ? String(routing['finalNativeRoot'] ?? '')
    : String(receipt['finalNativeRoot'] ?? '');
  const candidateRoot = phase31bIsPlainObject(routing)
    ? String(routing['candidateRoot'] ?? '')
    : String(receipt['candidateRoot'] ?? '');
  if (finalJobId.length === 0 || finalNativeRoot.length === 0 || candidateRoot.length === 0) {
    throw new Phase31BError('authority', 'the activation carries no final job routing');
  }
  const ledger = receipt['attemptLedger'];
  if (phase31bIsPlainObject(ledger)) {
    const entry = ledger[attempt];
    if (!phase31bIsPlainObject(entry) || entry['allocated'] !== 1) {
      throw new Phase31BError('authority', `the attempt ledger does not allocate the attempt ${attempt}`);
    }
    if (ledger['R2Allowed'] !== false) {
      throw new Phase31BError('authority', 'the activation allows an R2');
    }
  }
  const jobId = process.env['PHASE31B_JOB_ID'] ?? finalJobId;
  return {
    stageId: PHASE31B_STAGE_ID,
    attempt,
    contractVersion: PHASE31B_CONTRACT_VERSION,
    jobId,
    finalJobId,
    finalNativeRoot,
    containerOutput: String(receipt['containerOutput'] ?? '/work/phase31b'),
    candidateRoot,
    implementationOwner: String(receipt['implementationOwner'] ?? ''),
    implementationWindow: String(receipt['implementationWindow'] ?? ''),
    activationSha256,
    manifestSha256,
    contractSha256,
    softwareManifestSha256: PHASE31B_PINNED_INPUTS['software-manifest.json'] as string,
    precheckSha256,
    wireBudgetMaximum: Number(
      budgets['wireFixtureMaximumPerJob'] ?? budgets['wireFixtureMaximum'] ?? 10_000,
    ),
    publicNetworkRequests: 0,
    liveDataCandidates: 0,
    formalResearchCandidates: 0,
    permissions: Object.freeze({ ...permissions }) as Readonly<Record<string, boolean>>,
  };
}

/** The basename of a path, used by the reports. */
export function phase31bBasename(path: string): string {
  return basename(path);
}
