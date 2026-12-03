/**
 * ELG-ER0 — the bound read-only inputs, the checkpoint lifecycle and the rejected-E0
 * exact-set boundary.
 *
 * Every input of this Stage is PINNED by digest. The start assertion RE-COMPUTES each
 * digest from the bytes on disk: a self-reported digest is never accepted, and a missing
 * or changed input returns `BLOCKED_INPUT_DRIFT`.
 *
 * The R1 amendment §1 separates two kinds of evidence:
 *
 *   - the IMMUTABLE activation evidence: the base contract, the amendment, the prompt, the
 *     C0 review, the C0 candidate report, the activation receipts and the §1 input table.
 *     Their digests are pinned forever.
 *   - the MUTABLE lifecycle checkpoint: the document that Codex advances from one stage
 *     state to the next. Its BYTES are never pinned by the reusable test and verify
 *     commands, because a legal checkpoint transition must not make the candidate
 *     unverifiable. What the reusable commands DO check is the checkpoint's SEMANTIC
 *     binding: its state must be an allowed R1 lifecycle state and it must bind the
 *     immutable R1 activation receipt by that receipt's current file digest.
 *
 * The package command, which is the only command that mutates the repository, additionally
 * validates the EXACT pre-start checkpoint digest once, before it mutates anything.
 */

import { readFileSync } from 'node:fs';
import { lstatSync, readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { createHash } from 'node:crypto';

import { canonicalDigest, canonicalJson, fileDigest } from './canonical.js';

/** The repository root of the FAMS workspace. */
export const ELG_ER0_REPO_ROOT = resolve(import.meta.dirname, '../../../../../..');

/** The audit directory of this campaign. */
export const ELG_ER0_AUDIT_DIR = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux';

/** The accepted ARC-1 aligned package. */
export const ELG_ER0_ARC1_ROOT = '.equity-agent-staging/research-orchestrator-2026-10-14/codex-stage-arc-1-final-aligned';

/**
 * The §1 binding read-only inputs of the frozen contract.
 *
 * The order is the order of the contract table. The map is frozen: a later stage may not
 * substitute, extend or relax it.
 */
export const ELG_ER0_BOUND_INPUTS: Readonly<Record<string, { path: string; sha256: string }>> =
  Object.freeze({
    'handoff/migration': {
      path: 'docs/agent-handoff/EQUITY_LEADER_GRID_BACKTEST_AND_FAMS_UX_MIGRATION_2026-11-01.md',
      sha256: 'd10485f33f95c087586e52b5fc147f34b04878f44d6e648107243a4518732e75',
    },
    'arc1/result': {
      path: `${ELG_ER0_ARC1_ROOT}/result.json`,
      sha256: '91080d6d57dc7c061ba3aa95d39595a0f2ec0cb7c315508720f36226a6ad2c69',
    },
    'arc1/replay-lock': {
      path: `${ELG_ER0_ARC1_ROOT}/REPLAY_LOCK.json`,
      sha256: '8e2f99920dc809131d7aa0b5277d7f6070431bbd1ab2bf8310f923ff4f18ed49',
    },
    'arc1/research-spec-lock': {
      path: `${ELG_ER0_ARC1_ROOT}/RESEARCH_SPEC_LOCK.json`,
      sha256: '693d92a9ccdf6acae226fa12d53fa0dfb2b925f01d6c7c314f8543b902cfe3ff',
    },
    'arc1/final-research-report': {
      path: `${ELG_ER0_ARC1_ROOT}/FINAL_RESEARCH_REPORT.md`,
      sha256: 'fc21c9f8c4ca9af32bc56dd9293cfaf3b2deb347147ff983ba68a78bac3aabc3',
    },
    'arc1/execution-engine': {
      path: `${ELG_ER0_ARC1_ROOT}/changed-files/engine/execution-engine.mjs`,
      sha256: '724d0aacfbe48a77256db5dcdc12b0da20f2fda1df06654b9f1e1c62ec3db555',
    },
    'arc1/independent-verifier': {
      path: `${ELG_ER0_ARC1_ROOT}/evidence/authority/CODEX_VERIFY_RESEARCH_STAGE.mjs`,
      sha256: '297f9405ef5b7b2e9a49c47a6db7644a03ef9e13bdd905afeca2da99ff553de2',
    },
    'handoff/d3-d4-preregistration': {
      path: 'docs/agent-handoff/05-agent-tasks.md',
      sha256: 'b8a9b8ad4e15f962d8657ca575aa83f425a9d50ef9e10e16da8ba73bc7c846a0',
    },
    'handoff/data-contract': {
      path: 'docs/agent-handoff/08-data-contract.md',
      sha256: 'd5f1f4f5020a16f3c5689f65b1064304de917e324ecb8ab35582b5f1c6dbd6af',
    },
    'c4/deployed-research-binding': {
      path: 'backend/config/asset-strategies/c4-overheat-only-stock-ablation.json',
      sha256: 'ca95de3cabc8535c52396d4b43afbeb57834b754d56464466a1b13a8978503db',
    },
    'campaign/approved-long-run-plan': {
      path: `${ELG_ER0_AUDIT_DIR}/19_ELG_REMAINING_LONG_RUN_DEVELOPMENT_PLAN.md`,
      sha256: 'a4c8c569d5cb46a50fb5dab373d123e63f41245301f7a2a9ccec539cb11fef30',
    },
  });

/**
 * The IMMUTABLE campaign package of the R1 attempt.
 *
 * The mutable lifecycle checkpoint is deliberately NOT in this map.
 */
export const ELG_ER0_CAMPAIGN_PACKAGE: Readonly<Record<string, { path: string; sha256: string }>> =
  Object.freeze({
    'campaign/base-contract': {
      path: `${ELG_ER0_AUDIT_DIR}/11_ELG_RISK_FRONTIER_SERIAL_CAMPAIGN_CONTRACT.md`,
      sha256: 'e7a4881fc4112c0c1e75090e294d0f57ed784b23fc094180a265bd0d50155ddc',
    },
    'campaign/serial-wave-authorization-receipt': {
      path: `${ELG_ER0_AUDIT_DIR}/25_ELG_SERIAL_WAVE_CAMPAIGN_AUTHORIZATION_RECEIPT.md`,
      sha256: '3525463fe750cc4643aa1b63effc4f70f06a6b078186b90ddb06e6bd7826bdc4',
    },
    'campaign/c0-wave-activation-receipt': {
      path: `${ELG_ER0_AUDIT_DIR}/26_ELG_ER0_C0_WAVE_ACTIVATION_RECEIPT.md`,
      sha256: '783a2b768731a1d502c8c09b1b214e4b6fa309d79c3b2da0df8ee06d87604c67',
    },
    'r1/c0-candidate-report': {
      path: `${ELG_ER0_AUDIT_DIR}/16_ELG_ER0_C0_CANDIDATE_REPORT.md`,
      sha256: '0d6fe1eee23c6a210ea76c377acd84a5e4a2575a57949573449e3a2067895aeb',
    },
    'r1/c0-codex-review': {
      path: `${ELG_ER0_AUDIT_DIR}/27_ELG_ER0_C0_CODEX_REVIEW.md`,
      sha256: 'b3095f1d52d7502a3469f75989ab4ad57087f2cdfb0ce4561f34f52f4b12ad86',
    },
    'r1/contract-amendment': {
      path: `${ELG_ER0_AUDIT_DIR}/28_ELG_ER0_R1_CONTRACT_AMENDMENT.md`,
      sha256: '21cbd174c5b1d40bb7468d80fe2dced3187b73c12bce9dc48f0129c3cdf5fd3d',
    },
    'r1/prompt': {
      path: `${ELG_ER0_AUDIT_DIR}/29_ELG_ER0_R1_CLAUDECODE_PROMPT.md`,
      sha256: '1251957b80fc79f3e21d5154cb1b4df15c747920f77452326c21f299c57607cb',
    },
    'r1/activation-receipt': {
      path: `${ELG_ER0_AUDIT_DIR}/30_ELG_ER0_R1_ACTIVATION_RECEIPT.md`,
      sha256: 'c3dc84abbd41e9a79f753f249fe598bb253389278f1c8e5e4696d032ea13806c',
    },
    'codex-fix/r1-final-review': {
      path: `${ELG_ER0_AUDIT_DIR}/32_ELG_ER0_R1_FINAL_REVIEW_AND_CODEX_FIX_DECISION.md`,
      sha256: 'e1cc887fdf95b5c34359480553b5f436b55e0c96c4203f33ed54c84d1f1fdfa3',
    },
    'codex-fix/activation-receipt': {
      path: `${ELG_ER0_AUDIT_DIR}/33_ELG_ER0_CODEX_FIX_ACTIVATION_RECEIPT.md`,
      sha256: 'dd8d977a621523fa1d90bf36ae396d1fd58d4dcc59634b1ceb0a8c9e15d8530e',
    },
  });

/**
 * The C0 historical identity.
 *
 * These are the immutable identities of the consumed C0 attempt. R1 proves them unchanged
 * before and after its own work and may never repair, replace, rename, delete or
 * republish C0.
 */
export const ELG_ER0_C0_HISTORICAL_IDENTITY: Readonly<Record<string, string>> = Object.freeze({
  'c0/reservation-sha256': '9de36ff7bc0cf1bf391ed2c6184328a757d765292cf7663217c6960ec37054a4',
  'c0/payload-tree-hash': 'ac795c37e70dd998f21625c9a9aa53907b819dff6cace82da21f221ca8febf7d',
  'c0/sha256sums-sha256': '9092ffac7fbc07bebf2f7e257371464b837c876fe72784e035005252df09b14c',
  'c0/seal-sha256': '7d79ca6b9a7998c4e5ad28e0a066cbad1529830def277870765151756ac23c94',
});

/** The immutable identities of the consumed R1 publication. */
export const ELG_ER0_R1_HISTORICAL_IDENTITY: Readonly<Record<string, string>> = Object.freeze({
  'r1/reservation-sha256': 'bc833b06236e1f5ff75bcb78bb63bd46be24def2c9e6b78c87c9fe4a6b0f7ddf',
  'r1/payload-tree-hash': '98b84730d47bb058b929684560ef1f15caa81c4693dfa23b4ee471811421b9fc',
  'r1/sha256sums-sha256': '64acc6ed2bd95d49cd1ff8b5cd6a3502ef8b09f7d5a7824573e24e57a48a61ba',
  'r1/seal-sha256': '4036399f51c48228da3207f80e025eacd2bb2b98c2ea6c02369977c38e813a03',
});

/** The refused terminal state of the start assertion. */
export class ElgEr0BlockedInputDrift extends Error {
  constructor(readonly drifted: readonly string[]) {
    super(`BLOCKED_INPUT_DRIFT: ${drifted.join(', ')}`);
    this.name = 'ElgEr0BlockedInputDrift';
  }
}

/** One verification row of a bound input. */
export interface ElgEr0BoundInputCheck {
  readonly key: string;
  readonly path: string;
  readonly expectedSha256: string;
  readonly observedSha256: string;
  readonly ok: boolean;
}

/** The result of verifying one pinned input. */
export interface ElgEr0BoundInputResult {
  readonly inputs: readonly ElgEr0BoundInputCheck[];
  readonly ok: boolean;
  readonly drifted: readonly string[];
}

/** Re-compute one pinned digest from the bytes on disk. */
function verifyOne(
  key: string,
  entry: { path: string; sha256: string },
  repoRoot: string,
): ElgEr0BoundInputCheck {
  let observed = 'MISSING';
  try {
    observed = fileDigest(resolve(repoRoot, entry.path));
  } catch {
    observed = 'MISSING';
  }
  return {
    key,
    path: entry.path,
    expectedSha256: entry.sha256,
    observedSha256: observed,
    ok: observed === entry.sha256,
  };
}

/**
 * Verify every bound input and every immutable campaign package file.
 *
 * A missing or changed input is an input drift. The implementer may not select a
 * substitute and may not rewrite a bound input.
 */
export function verifyBoundInputs(options: { repoRoot?: string } = {}): ElgEr0BoundInputResult {
  const repoRoot = options.repoRoot ?? ELG_ER0_REPO_ROOT;
  const inputs: ElgEr0BoundInputCheck[] = [];
  for (const [key, entry] of Object.entries(ELG_ER0_BOUND_INPUTS)) {
    inputs.push(verifyOne(key, entry, repoRoot));
  }
  for (const [key, entry] of Object.entries(ELG_ER0_CAMPAIGN_PACKAGE)) {
    inputs.push(verifyOne(key, entry, repoRoot));
  }
  const drifted = inputs.filter((entry) => !entry.ok).map((entry) => entry.key);
  return { inputs, ok: drifted.length === 0, drifted };
}

/**
 * The map of bound input digests that the seal carries.
 *
 * The map is the EXACT set the verifier expects: the §1 inputs, the immutable campaign
 * package and the C0 historical identity.
 */
export function boundInputHashMap(): Readonly<Record<string, string>> {
  const map: Record<string, string> = {};
  for (const [key, entry] of Object.entries(ELG_ER0_BOUND_INPUTS)) map[key] = entry.sha256;
  for (const [key, entry] of Object.entries(ELG_ER0_CAMPAIGN_PACKAGE)) map[key] = entry.sha256;
  for (const [key, value] of Object.entries(ELG_ER0_C0_HISTORICAL_IDENTITY)) map[key] = value;
  return Object.freeze(map);
}

/** The rejected-E0 read-only manifest: its exact path and its exact bytes. */
export const ELG_ER0_REJECTED_E0_MANIFEST = Object.freeze({
  path: `${ELG_ER0_AUDIT_DIR}/23_ELG_REJECTED_E0_READ_ONLY_MANIFEST.json`,
  sha256: 'b9b51d4b0db3d43b89863a4a7f013d22b7fbeec97c9aff1adb25af00b19aaa97',
});

/** The frozen rejected-E0 source surface. */
export const ELG_ER0_REJECTED_E0_SOURCE_ROOT = 'backend/src/research/equity-leader-grid-backtest/contract';

/** The frozen rejected-E0 script surface and its top-level file pattern. */
export const ELG_ER0_REJECTED_E0_SCRIPT_ROOT = 'backend/scripts/research/equity-leader-grid-backtest';

/** The top-level rejected-E0 script file pattern. */
export const ELG_ER0_REJECTED_E0_SCRIPT_PATTERN = 'elg-e0-';

/** One rejected-E0 manifest entry check. */
export interface ElgEr0RejectedE0EntryCheck {
  readonly path: string;
  readonly expectedSha256: string;
  readonly observedSha256: string;
  readonly ok: boolean;
}

/** The result of verifying the rejected-E0 read-only manifest. */
export interface ElgEr0RejectedE0ManifestResult {
  readonly manifestPath: string;
  readonly manifestExpectedSha256: string;
  readonly manifestObservedSha256: string;
  readonly manifestOk: boolean;
  readonly entries: readonly ElgEr0RejectedE0EntryCheck[];
  readonly expectedPathSet: readonly string[];
  readonly observedPathSet: readonly string[];
  /** the observed files that the manifest does not declare */
  readonly extraPaths: readonly string[];
  /** the declared files that the surfaces do not carry */
  readonly missingPaths: readonly string[];
  readonly pathSetOk: boolean;
  readonly ok: boolean;
  readonly drifted: readonly string[];
}

/**
 * Enumerate the observed rejected-E0 files of the two frozen surfaces.
 *
 * The enumeration does NOT follow links: a symlink, a special file, a hardlink (when the
 * link count is reliable) and a non-regular file are all refused. The source surface is
 * enumerated RECURSIVELY; the script surface only takes the regular TOP-LEVEL files that
 * match the `elg-e0-` pattern.
 */
export function enumerateRejectedE0Files(
  options: { repoRoot?: string; enforceSingleLink: boolean } = { enforceSingleLink: true },
): { readonly observed: string[]; readonly problems: string[] } {
  const repoRoot = options.repoRoot ?? ELG_ER0_REPO_ROOT;
  const observed: string[] = [];
  const problems: string[] = [];

  const sourceRoot = resolve(repoRoot, ELG_ER0_REJECTED_E0_SOURCE_ROOT);
  const visit = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const stat = lstatSync(absolute, { bigint: true });
      if (stat.isSymbolicLink()) {
        problems.push(`the rejected-E0 entry ${name} is a symbolic link`);
        continue;
      }
      if (stat.isDirectory()) {
        visit(absolute);
        continue;
      }
      if (!stat.isFile()) {
        problems.push(`the rejected-E0 entry ${name} is not a regular file`);
        continue;
      }
      if (options.enforceSingleLink && stat.nlink !== 1n) {
        problems.push(`the rejected-E0 entry ${name} carries ${stat.nlink} links`);
        continue;
      }
      observed.push(relative(repoRoot, absolute).replace(/\\/gu, '/'));
    }
  };
  visit(sourceRoot);

  const scriptRoot = resolve(repoRoot, ELG_ER0_REJECTED_E0_SCRIPT_ROOT);
  for (const name of readdirSync(scriptRoot).sort()) {
    if (!name.startsWith(ELG_ER0_REJECTED_E0_SCRIPT_PATTERN)) continue;
    const absolute = resolve(scriptRoot, name);
    const stat = lstatSync(absolute, { bigint: true });
    if (stat.isSymbolicLink()) {
      problems.push(`the rejected-E0 script ${name} is a symbolic link`);
      continue;
    }
    if (!stat.isFile()) {
      problems.push(`the rejected-E0 script ${name} is not a regular file`);
      continue;
    }
    if (options.enforceSingleLink && stat.nlink !== 1n) {
      problems.push(`the rejected-E0 script ${name} carries ${stat.nlink} links`);
      continue;
    }
    observed.push(relative(repoRoot, absolute).replace(/\\/gu, '/'));
  }

  return { observed: observed.sort(), problems };
}

/**
 * Verify the rejected-E0 read-only manifest.
 *
 * The manifest bytes, the EXACT path set and EVERY per-file SHA-256 are verified. The
 * observed path set is ENUMERATED from the two frozen surfaces and compared with the
 * declared set in BOTH directions: a missing file and an extra file are both a drift.
 */
export function verifyRejectedE0Manifest(
  options: { repoRoot?: string; enforceSingleLink?: boolean } = {},
): ElgEr0RejectedE0ManifestResult {
  const repoRoot = options.repoRoot ?? ELG_ER0_REPO_ROOT;
  const manifestAbsolute = resolve(repoRoot, ELG_ER0_REJECTED_E0_MANIFEST.path);
  let manifestObservedSha256 = 'MISSING';
  let manifestOk = false;
  let expectedPathSet: string[] = [];
  let entries: ElgEr0RejectedE0EntryCheck[] = [];

  try {
    manifestObservedSha256 = fileDigest(manifestAbsolute);
    manifestOk = manifestObservedSha256 === ELG_ER0_REJECTED_E0_MANIFEST.sha256;
  } catch {
    manifestOk = false;
  }

  if (manifestOk) {
    const manifest = JSON.parse(readFileSync(manifestAbsolute, 'utf8')) as {
      sourceFiles: Array<{ path: string; sha256: string }>;
      scriptFiles: Array<{ path: string; sha256: string }>;
    };
    const declared = [...manifest.sourceFiles, ...manifest.scriptFiles];
    expectedPathSet = declared.map((entry) => entry.path).sort();
    for (const entry of declared) {
      let observed = 'MISSING';
      try {
        observed = fileDigest(resolve(repoRoot, entry.path));
      } catch {
        observed = 'MISSING';
      }
      entries.push({
        path: entry.path,
        expectedSha256: entry.sha256,
        observedSha256: observed,
        ok: observed === entry.sha256,
      });
    }
  }

  const enumeration = enumerateRejectedE0Files({
    repoRoot,
    enforceSingleLink: options.enforceSingleLink ?? true,
  });
  const observedPathSet = enumeration.observed;
  const expectedSet = new Set(expectedPathSet);
  const observedSet = new Set(observedPathSet);
  const extraPaths = observedPathSet.filter((path) => !expectedSet.has(path));
  const missingPaths = expectedPathSet.filter((path) => !observedSet.has(path));
  const pathSetOk =
    manifestOk && extraPaths.length === 0 && missingPaths.length === 0 && enumeration.problems.length === 0;

  const drifted = [
    ...(manifestOk ? [] : ['rejected-e0-manifest']),
    ...entries.filter((entry) => !entry.ok).map((entry) => entry.path),
    ...extraPaths.map((path) => `extra:${path}`),
    ...missingPaths.map((path) => `missing:${path}`),
    ...enumeration.problems,
  ];
  return {
    manifestPath: ELG_ER0_REJECTED_E0_MANIFEST.path,
    manifestExpectedSha256: ELG_ER0_REJECTED_E0_MANIFEST.sha256,
    manifestObservedSha256,
    manifestOk,
    entries,
    expectedPathSet,
    observedPathSet,
    extraPaths,
    missingPaths,
    pathSetOk,
    ok: drifted.length === 0,
    drifted,
  };
}

/**
 * The four package aliases this Stage may keep, with their exact values.
 *
 * The package baseline is the digest of the WHOLE package file at the R1 start. R1 adds no
 * alias and changes no parsed field, so the whole-file digest must not move.
 */
export const ELG_ER0_PACKAGE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'test:equity-leader-grid-risk-frontier-er0':
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-er0-tests.ts',
  'verify:equity-leader-grid-risk-frontier-er0':
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-er0-verify.ts',
  'typecheck:equity-leader-grid-risk-frontier-er0':
    'node node_modules/typescript/bin/tsc --noEmit -p tsconfig.elg-risk-frontier.json',
  'package:equity-leader-grid-risk-frontier-er0':
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-er0-package.ts',
});

/** The whole-file package baseline at the R1 start. */
export const ELG_ER0_PACKAGE_BASELINE = Object.freeze({
  path: 'backend/package.json',
  sha256: '97dd61792cf3f856a440ff3eb5c9853fdfe7f8f1ed9857999e7a550aa5943abe',
  reducedSha256: '9a1047d6d1d79db4933fab40c5c63e2e50c38749c02e7a2026b4a54f41e48d61',
});

/** The result of the package baseline check. */
export interface ElgEr0PackageBaselineResult {
  readonly path: string;
  readonly baselineFileSha256: string;
  readonly observedFileSha256: string;
  readonly expectedReducedSha256: string;
  readonly observedReducedSha256: string;
  readonly reducedOk: boolean;
  readonly fileOk: boolean;
  readonly aliasesOk: boolean;
  readonly missingAliases: readonly string[];
  readonly wrongAliases: readonly string[];
  readonly ok: boolean;
  readonly drifted: readonly string[];
}

/**
 * Verify the package baseline.
 *
 * The check has three halves: the whole-file digest must still be the pinned baseline,
 * the package with the four ER0 aliases removed must still hash to the pinned reduced
 * digest, and the four aliases must carry their exact values.
 */
export function verifyPackageBaseline(options: { repoRoot?: string } = {}): ElgEr0PackageBaselineResult {
  const repoRoot = options.repoRoot ?? ELG_ER0_REPO_ROOT;
  const relativePath = ELG_ER0_PACKAGE_BASELINE.path;
  const absolute = resolve(repoRoot, relativePath);
  const expectedFileSha256 = ELG_ER0_PACKAGE_BASELINE.sha256;
  let observedFileSha256 = 'MISSING';
  let observedReducedSha256 = 'MISSING';
  const missingAliases: string[] = [];
  const wrongAliases: string[] = [];

  try {
    observedFileSha256 = fileDigest(absolute);
    const parsed = JSON.parse(readFileSync(absolute, 'utf8')) as {
      scripts?: Record<string, string>;
      [key: string]: unknown;
    };
    const scripts = { ...(parsed.scripts ?? {}) };
    for (const [alias, expectedValue] of Object.entries(ELG_ER0_PACKAGE_ALIASES)) {
      const observedValue = scripts[alias];
      if (observedValue === undefined) {
        missingAliases.push(alias);
      } else if (observedValue !== expectedValue) {
        wrongAliases.push(alias);
      }
      delete scripts[alias];
    }
    const reduced = { ...parsed, scripts };
    observedReducedSha256 = canonicalDigest(reduced);
  } catch {
    observedFileSha256 = 'MISSING';
    observedReducedSha256 = 'MISSING';
  }

  const reducedOk = observedReducedSha256 === ELG_ER0_PACKAGE_BASELINE.reducedSha256;
  const fileOk = observedFileSha256 === expectedFileSha256;
  const aliasesOk = missingAliases.length === 0 && wrongAliases.length === 0;
  const drifted = [
    ...(reducedOk ? [] : ['package/reduced-baseline']),
    ...(fileOk ? [] : ['package/whole-file-baseline']),
    ...missingAliases.map((alias) => `package/missing-alias:${alias}`),
    ...wrongAliases.map((alias) => `package/wrong-alias:${alias}`),
  ];
  return {
    path: relativePath,
    baselineFileSha256: expectedFileSha256,
    observedFileSha256,
    expectedReducedSha256: ELG_ER0_PACKAGE_BASELINE.reducedSha256,
    observedReducedSha256,
    reducedOk,
    fileOk,
    aliasesOk,
    missingAliases,
    wrongAliases,
    ok: reducedOk && fileOk && aliasesOk,
    drifted,
  };
}

/** The path of the mutable lifecycle checkpoint. */
export const ELG_ER0_CHECKPOINT_PATH = `${ELG_ER0_AUDIT_DIR}/CURRENT_STAGE_CHECKPOINT.md`;

/** The result of the C0 historical identity check. */
export interface ElgEr0C0IdentityCheck {
  readonly rows: readonly {
    readonly key: string;
    readonly path: string;
    readonly expectedSha256: string;
    readonly observedSha256: string;
    readonly ok: boolean;
  }[];
  readonly ok: boolean;
  readonly drifted: readonly string[];
}

/** The repository-relative paths of the C0 historical identities. */
export const ELG_ER0_C0_IDENTITY_PATHS: Readonly<Record<string, string>> = Object.freeze({
  'c0/reservation-sha256':
    'backend/data/research/equity-leader-grid-backtest/runs/ELG-ER0/C0/ATTEMPT_RESERVATION.json',
  'c0/payload-tree-hash':
    'backend/data/research/equity-leader-grid-backtest/runs/ELG-ER0/C0/ac795c37e70dd998f21625c9a9aa53907b819dff6cace82da21f221ca8febf7d',
  'c0/sha256sums-sha256':
    'backend/data/research/equity-leader-grid-backtest/runs/ELG-ER0/C0/ac795c37e70dd998f21625c9a9aa53907b819dff6cace82da21f221ca8febf7d/SHA256SUMS',
  'c0/seal-sha256':
    'backend/data/research/equity-leader-grid-backtest/runs/ELG-ER0/C0/ac795c37e70dd998f21625c9a9aa53907b819dff6cace82da21f221ca8febf7d/candidate-seal.json',
});

/**
 * Prove that the consumed C0 attempt is UNCHANGED.
 *
 * The C0 bytes are immutable historical evidence: R1 reads them and proves them unchanged
 * before and after its own work, and it never repairs, replaces, renames, deletes or
 * republishes them.
 */
export function verifyC0HistoricalIdentity(
  options: { repoRoot?: string } = {},
): ElgEr0C0IdentityCheck {
  const repoRoot = options.repoRoot ?? ELG_ER0_REPO_ROOT;
  const rows: {
    key: string;
    path: string;
    expectedSha256: string;
    observedSha256: string;
    ok: boolean;
  }[] = [];
  for (const [key, expectedSha256] of Object.entries(ELG_ER0_C0_HISTORICAL_IDENTITY)) {
    const relativePath = ELG_ER0_C0_IDENTITY_PATHS[key]!;
    let observed = 'MISSING';
    try {
      observed =
        key === 'c0/payload-tree-hash'
          ? recomputePayloadTreeHash(resolve(repoRoot, relativePath))
          : fileDigest(resolve(repoRoot, relativePath));
    } catch {
      observed = 'MISSING';
    }
    rows.push({
      key,
      path: relativePath,
      expectedSha256,
      observedSha256: observed,
      ok: observed === expectedSha256,
    });
  }
  const drifted = rows.filter((row) => !row.ok).map((row) => row.key);
  return { rows, ok: drifted.length === 0, drifted };
}

/** The result shape shared by immutable historical-attempt checks. */
export type ElgEr0HistoricalIdentityCheck = ElgEr0C0IdentityCheck;

/** The repository-relative paths of the consumed R1 identities. */
export const ELG_ER0_R1_IDENTITY_PATHS: Readonly<Record<string, string>> = Object.freeze({
  'r1/reservation-sha256':
    'backend/data/research/equity-leader-grid-backtest/runs/ELG-ER0/R1/ATTEMPT_RESERVATION.json',
  'r1/payload-tree-hash':
    'backend/data/research/equity-leader-grid-backtest/runs/ELG-ER0/R1/98b84730d47bb058b929684560ef1f15caa81c4693dfa23b4ee471811421b9fc',
  'r1/sha256sums-sha256':
    'backend/data/research/equity-leader-grid-backtest/runs/ELG-ER0/R1/98b84730d47bb058b929684560ef1f15caa81c4693dfa23b4ee471811421b9fc/SHA256SUMS',
  'r1/seal-sha256':
    'backend/data/research/equity-leader-grid-backtest/runs/ELG-ER0/R1/98b84730d47bb058b929684560ef1f15caa81c4693dfa23b4ee471811421b9fc/candidate-seal.json',
});

/** Prove that the consumed R1 attempt remains byte-for-byte historical evidence. */
export function verifyR1HistoricalIdentity(
  options: { repoRoot?: string } = {},
): ElgEr0HistoricalIdentityCheck {
  const repoRoot = options.repoRoot ?? ELG_ER0_REPO_ROOT;
  const rows = Object.entries(ELG_ER0_R1_HISTORICAL_IDENTITY).map(
    ([key, expectedSha256]) => {
      const relativePath = ELG_ER0_R1_IDENTITY_PATHS[key]!;
      let observedSha256 = 'MISSING';
      try {
        observedSha256 =
          key === 'r1/payload-tree-hash'
            ? recomputePayloadTreeHash(resolve(repoRoot, relativePath))
            : fileDigest(resolve(repoRoot, relativePath));
      } catch {
        observedSha256 = 'MISSING';
      }
      return {
        key,
        path: relativePath,
        expectedSha256,
        observedSha256,
        ok: observedSha256 === expectedSha256,
      };
    },
  );
  const drifted = rows.filter((row) => !row.ok).map((row) => row.key);
  return { rows, ok: drifted.length === 0, drifted };
}

/**
 * Recompute the payload tree hash of a published attempt directory.
 *
 * The hash covers the PAYLOAD FILES only: the `SHA256SUMS` file and the seal are excluded,
 * so the hash never depends on itself.
 */
function recomputePayloadTreeHash(publishedDirectory: string): string {
  const entries: { relativePath: string; byteLength: number; fileSha256: string }[] = [];
  const visit = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const stat = lstatSync(absolute, { bigint: true });
      if (stat.isDirectory()) {
        visit(absolute);
        continue;
      }
      const relativePath = relative(publishedDirectory, absolute).replace(/\\/gu, '/');
      if (relativePath === 'SHA256SUMS' || relativePath === 'candidate-seal.json') continue;
      entries.push({
        relativePath,
        byteLength: Number(stat.size),
        fileSha256: fileDigest(absolute),
      });
    }
  };
  visit(publishedDirectory);
  entries.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  return createHash('sha256').update(canonicalJson(entries)).digest('hex');
}

/**
 * The exact digest of the checkpoint at the R1 implementation start.
 *
 * ONLY the package command compares the checkpoint bytes against this value, and only
 * once, before it mutates the repository. The reusable test and verify commands never
 * compare the checkpoint bytes, because Codex legally advances the checkpoint when the
 * candidate reaches its review gate.
 */
export const ELG_ER0_R1_PRESTART_CHECKPOINT_SHA256 =
  'c4dd6ac1a817ff04004a904a1eac102a47a21a70c3e18d89d42ebbf4d3027a82';

/** The checkpoint key that binds the immutable R1 activation receipt. */
export const ELG_ER0_CHECKPOINT_RECEIPT_KEY = 'er0CodexFixActivationReceiptSha256';

/** The allowed R1 lifecycle states of the mutable checkpoint. */
export const ELG_ER0_ALLOWED_R1_CHECKPOINT_STATES = Object.freeze([
  'ELG_ER0_CODEX_FIX_ACTIVE',
  'ELG_ER0_FINAL_CANDIDATE_REVIEW_ACTIVE',
  'ELG_ER0_ACCEPTED',
] as const);

/** The result of the checkpoint lifecycle check. */
export interface ElgEr0CheckpointCheck {
  readonly path: string;
  readonly observedSha256: string;
  readonly state: string | null;
  readonly boundReceiptSha256: string | null;
  readonly expectedReceiptSha256: string;
  readonly stateOk: boolean;
  readonly receiptOk: boolean;
  readonly exactDigestOk: boolean;
  readonly ok: boolean;
  readonly drifted: readonly string[];
}

/** Read one markdown list value of the checkpoint. */
function readCheckpointValue(content: string, key: string): string | null {
  const match = new RegExp(`^-\\s*${key}:\\s*\`?([^\`\\n]+)\`?\\s*$`, 'mu').exec(content);
  return match === null ? null : (match[1] ?? '').trim();
}

/**
 * Verify the mutable lifecycle checkpoint SEMANTICALLY.
 *
 * The check is independent of the checkpoint bytes: it reads the lifecycle state and the
 * binding of the immutable R1 activation receipt. It stays green when Codex advances the
 * checkpoint to the review state.
 */
export function verifyCheckpointLifecycle(options: { repoRoot?: string } = {}): ElgEr0CheckpointCheck {
  const repoRoot = options.repoRoot ?? ELG_ER0_REPO_ROOT;
  const absolute = resolve(repoRoot, ELG_ER0_CHECKPOINT_PATH);
  const expectedReceiptSha256 = ELG_ER0_CAMPAIGN_PACKAGE['codex-fix/activation-receipt']!.sha256;
  let observedSha256 = 'MISSING';
  let content = '';
  try {
    observedSha256 = fileDigest(absolute);
    content = readFileSync(absolute, 'utf8');
  } catch {
    return {
      path: ELG_ER0_CHECKPOINT_PATH,
      observedSha256,
      state: null,
      boundReceiptSha256: null,
      expectedReceiptSha256,
      stateOk: false,
      receiptOk: false,
      exactDigestOk: false,
      ok: false,
      drifted: ['checkpoint/missing'],
    };
  }
  const state = readCheckpointValue(content, 'state');
  const boundReceiptSha256 = readCheckpointValue(content, ELG_ER0_CHECKPOINT_RECEIPT_KEY);
  const stateOk = state !== null && (ELG_ER0_ALLOWED_R1_CHECKPOINT_STATES as readonly string[]).includes(state);
  const receiptOk = boundReceiptSha256 === expectedReceiptSha256;
  const drifted = [
    ...(stateOk ? [] : [`checkpoint/state:${state ?? 'none'}`]),
    ...(receiptOk ? [] : ['checkpoint/receipt-binding']),
  ];
  return {
    path: ELG_ER0_CHECKPOINT_PATH,
    observedSha256,
    state,
    boundReceiptSha256,
    expectedReceiptSha256,
    stateOk,
    receiptOk,
    exactDigestOk: observedSha256 === ELG_ER0_R1_PRESTART_CHECKPOINT_SHA256,
    ok: stateOk && receiptOk,
    drifted,
  };
}

/**
 * The forbidden program prefixes.
 *
 * The dividend-low-vol program is a DIFFERENT program with different parameters, a
 * different universe and different accepted bytes. Its data, its benchmark, its
 * parameters and its results are not inputs of this campaign.
 */
export const ELG_ER0_EXCLUDED_SOURCE_PREFIXES = Object.freeze([
  'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3',
  'backend/data/research/dividend-low-vol-stock-v3',
  'backend/src/research/dividend-low-vol-stock-v3',
  'backend/data/gpt-audit/dividend-low-vol-stock-v3',
]);

/** Is this path an EXCLUDED source? */
export function isExcludedSource(path: string): { excluded: boolean; reason: string | null } {
  const normalized = path.replace(/\\/gu, '/');
  for (const prefix of ELG_ER0_EXCLUDED_SOURCE_PREFIXES) {
    if (normalized.includes(prefix)) {
      return { excluded: true, reason: `the path belongs to the excluded dividend-low-vol program: ${prefix}` };
    }
  }
  return { excluded: false, reason: null };
}
