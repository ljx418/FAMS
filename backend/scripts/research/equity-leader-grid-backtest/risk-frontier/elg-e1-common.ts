/**
 * ELG-E1 — the shared script helpers.
 *
 * The helpers are deterministic and they never reach the network, a production database or
 * a service. The scripts write to the repository ONLY where the contract §3 allows it,
 * and the ONLY script that writes under `runs/ELG-E1` is the package script.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';

import {
  ELG_E1_ARC1_ROOT,
  ElgE1Artifact,
  ElgE1Authority,
  ElgE1FixtureBundle,
  ElgE1RunResult,
  buildEngineContract,
  buildFixtureSuite,
  canonicalDigest,
  compareRuns,
  countsOf,
  engineContractDigest,
  runBundle,
  verifyRun,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/index.js';

/** The stage of the candidate. */
export const ELG_E1_STAGE_ID = 'ELG-E1';
/**
 * The attempt of the candidate.
 *
 * The consumed C0 and R1 attempts stay immutable.  The workflow-owned final repair is
 * published once under its own append-only CODEX_FIX attempt.
 */
export const ELG_E1_ATTEMPT = 'CODEX_FIX';
/** The implementation owner. */
export const ELG_E1_IMPLEMENTATION_OWNER = 'Codex';
/** The implementation window of the attempt. */
export const ELG_E1_IMPLEMENTATION_WINDOW = 'fams-龙头个股策略开发';

/** The backend root. */
export const ELG_E1_BACKEND_ROOT = resolve(import.meta.dirname, '../../../..');
/** The repository root. */
export const ELG_E1_REPO_ROOT = resolve(ELG_E1_BACKEND_ROOT, '..');
/** The data root of the ELG research programme. */
export const ELG_E1_DATA_ROOT = resolve(
  ELG_E1_BACKEND_ROOT,
  'data/research/equity-leader-grid-backtest',
);
/** The disposable work container. */
export const ELG_E1_WORK_CONTAINER = resolve(ELG_E1_DATA_ROOT, 'work');
/** The append-only published runs container. */
export const ELG_E1_RUNS_CONTAINER = resolve(ELG_E1_DATA_ROOT, 'runs');
/** The Stage root of the published runs. */
export const ELG_E1_RUNS_STAGE_ROOT = resolve(ELG_E1_RUNS_CONTAINER, ELG_E1_STAGE_ID);
/** The attempt root of the published runs. */
export const ELG_E1_RUNS_ATTEMPT_ROOT = resolve(ELG_E1_RUNS_STAGE_ROOT, ELG_E1_ATTEMPT);
/** The engine source root. */
export const ELG_E1_ENGINE_ROOT = resolve(
  ELG_E1_BACKEND_ROOT,
  'src/research/equity-leader-grid-backtest/risk-frontier/engine',
);
/** The accepted ARC-1 engine. */
export const ELG_E1_ARC1_ENGINE = resolve(
  ELG_E1_REPO_ROOT,
  ELG_E1_ARC1_ROOT,
  'changed-files/engine/execution-engine.mjs',
);
/** The E1 oracle harness. */
export const ELG_E1_ORACLE_SCRIPT = resolve(
  ELG_E1_BACKEND_ROOT,
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1-oracle.mjs',
);

/** The binding inputs of the contract §2 table. */
export const ELG_E1_BINDING_INPUTS: readonly { path: string; sha256: string }[] = Object.freeze([
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/11_ELG_RISK_FRONTIER_SERIAL_CAMPAIGN_CONTRACT.md', sha256: 'e7a4881fc4112c0c1e75090e294d0f57ed784b23fc094180a265bd0d50155ddc' },
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/19_ELG_REMAINING_LONG_RUN_DEVELOPMENT_PLAN.md', sha256: 'a4c8c569d5cb46a50fb5dab373d123e63f41245301f7a2a9ccec539cb11fef30' },
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/35_ELG_ER0_CODEX_FIX_FINAL_ACCEPTANCE.md', sha256: '64a49196d83889195a833fb4ef3f5dd944d8bed1f6895c78c74cbd88358daad6' },
  { path: `${ELG_E1_ARC1_ROOT}/result.json`, sha256: '91080d6d57dc7c061ba3aa95d39595a0f2ec0cb7c315508720f36226a6ad2c69' },
  { path: `${ELG_E1_ARC1_ROOT}/REPLAY_LOCK.json`, sha256: '8e2f99920dc809131d7aa0b5277d7f6070431bbd1ab2bf8310f923ff4f18ed49' },
  { path: `${ELG_E1_ARC1_ROOT}/RESEARCH_SPEC_LOCK.json`, sha256: '693d92a9ccdf6acae226fa12d53fa0dfb2b925f01d6c7c314f8543b902cfe3ff' },
  { path: `${ELG_E1_ARC1_ROOT}/FINAL_RESEARCH_REPORT.md`, sha256: 'fc21c9f8c4ca9af32bc56dd9293cfaf3b2deb347147ff983ba68a78bac3aabc3' },
  { path: `${ELG_E1_ARC1_ROOT}/changed-files/engine/execution-engine.mjs`, sha256: '724d0aacfbe48a77256db5dcdc12b0da20f2fda1df06654b9f1e1c62ec3db555' },
  { path: `${ELG_E1_ARC1_ROOT}/evidence/authority/CODEX_VERIFY_RESEARCH_STAGE.mjs`, sha256: '297f9405ef5b7b2e9a49c47a6db7644a03ef9e13bdd905afeca2da99ff553de2' },
  { path: 'docs/agent-handoff/05-agent-tasks.md', sha256: 'b8a9b8ad4e15f962d8657ca575aa83f425a9d50ef9e10e16da8ba73bc7c846a0' },
  { path: 'docs/agent-handoff/08-data-contract.md', sha256: 'd5f1f4f5020a16f3c5689f65b1064304de917e324ecb8ab35582b5f1c6dbd6af' },
  { path: 'backend/config/asset-strategies/c4-overheat-only-stock-ablation.json', sha256: 'ca95de3cabc8535c52396d4b43afbeb57834b754d56464466a1b13a8978503db' },
  { path: 'docs/agent-handoff/EQUITY_LEADER_GRID_BACKTEST_AND_FAMS_UX_MIGRATION_2026-11-01.md', sha256: 'd10485f33f95c087586e52b5fc147f34b04878f44d6e648107243a4518732e75' },
]);

/** The campaign package of the E1 attempt. */
export const ELG_E1_CAMPAIGN_PACKAGE: readonly { path: string; sha256: string }[] = Object.freeze([
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/36_ELG_E1_DETERMINISTIC_ENGINE_FROZEN_CONTRACT.md', sha256: 'f2db97e35c02eb51be47dee238ecdf40e00e1eca0688fa0bdc1e530b05255777' },
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/37_ELG_E1_CONTRACT_REALITY_CHECK_REPORT.md', sha256: '231ac5501deea40801008e2930a67c540e7ff0c5c52701ffbebbec3944260d13' },
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/38_ELG_E1_C0_CLAUDECODE_PROMPT.md', sha256: '34ed132e0cf19a53a476159375fce31489d4497df82653e0e575d270dc2bb41d' },
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/39_ELG_E1_C0_ACTIVATION_RECEIPT.md', sha256: '6f4221d76fa8c3145f219aec066bc32bc03892784a6d92926c314b09f00e72bb' },
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/40_ELG_E1_C0_CANDIDATE_REPORT.md', sha256: '3cc0a0c6896bb3c9589f985569110c26fffe7b3260be75d2a63afe7a240edb68' },
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/41_ELG_E1_C0_CODEX_REVIEW.md', sha256: 'b374e87d318427c9d5e74da4b3656c536ddf6cbf1ad5c8c16cc73a5717ce520e' },
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/42_ELG_E1_R1_CLAUDECODE_PROMPT.md', sha256: 'e5c2deb172da943a24617c553622d455bfc12a7ba8f48cb86af0ac6e2b6a3349' },
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/43_ELG_E1_R1_ACTIVATION_RECEIPT.md', sha256: 'dd7b9f26260d8b4bd042c2bf3d5a63d1a4886333bc1b3c62413a12ff905d8b82' },
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/44_ELG_E1_R1_CANDIDATE_REPORT.md', sha256: 'a2ebcf4fbd550dcf36504d65fb1d303eadd0581089818805e657345a10f8025b' },
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/45_ELG_E1_R1_FINAL_REVIEW_AND_CODEX_FIX_DECISION.md', sha256: 'dd8ba3b6a470984c6ac00abcc66c0e49d38d0644136bf8dab19fbd36d691c6d9' },
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/46_ELG_E1_CODEX_FIX_ACTIVATION_RECEIPT.md', sha256: '30797f93fcbf5ff7b1ff3f20a668fb8fe94f214c11d7c0f37dd6cb8819dd7f36' },
  { path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/25_ELG_SERIAL_WAVE_CAMPAIGN_AUTHORIZATION_RECEIPT.md', sha256: '3525463fe750cc4643aa1b63effc4f70f06a6b078186b90ddb06e6bd7826bdc4' },
]);

/** The preserved identities of the immutable C0 attempt. */
export const ELG_E1_PRESERVED_C0 = Object.freeze({
  payloadTreeHash: '6dd9b3a8e0a8addac1605787f128d2e5f13e7e019d399d3eafae94fc5fb8b542',
  sha256SumsSha256: 'd1f3acd9d512b43205579ee92f41963204cfe38fa71cb2f6ae2887d2f80cc47d',
  sealSha256: 'a2b804bfd0270ce467f8d37a29776d3d0def75ff141235d3758e693502cf7e91',
  reservationSha256: 'd8be9cb6dbd54652e32a4766acbbaed439c51766a2b99700ac3795d844351acd',
});

/** The backend-relative paths of the preserved C0 identities. */
export const ELG_E1_C0_FILE_PATHS: readonly string[] = Object.freeze([
  'data/research/equity-leader-grid-backtest/runs/ELG-E1/C0/ATTEMPT_RESERVATION.json',
  `data/research/equity-leader-grid-backtest/runs/ELG-E1/C0/${ELG_E1_PRESERVED_C0.payloadTreeHash}/SHA256SUMS`,
  `data/research/equity-leader-grid-backtest/runs/ELG-E1/C0/${ELG_E1_PRESERVED_C0.payloadTreeHash}/candidate-seal.json`,
]);

/** The exact digests of the R1 authority inputs. */
export const ELG_E1_R1_AUTHORITY_DIGESTS = Object.freeze({
  contractSha256: 'f2db97e35c02eb51be47dee238ecdf40e00e1eca0688fa0bdc1e530b05255777',
  promptSha256: 'e5c2deb172da943a24617c553622d455bfc12a7ba8f48cb86af0ac6e2b6a3349',
  activationReceiptSha256: '30797f93fcbf5ff7b1ff3f20a668fb8fe94f214c11d7c0f37dd6cb8819dd7f36',
  reviewSha256: 'dd8ba3b6a470984c6ac00abcc66c0e49d38d0644136bf8dab19fbd36d691c6d9',
  checkpointState: 'ELG_E1_CODEX_FIX_IMPLEMENTATION_ACTIVE',
});

/** The immutable R1 publication, which CODEX_FIX may read but never rewrite. */
export const ELG_E1_PRESERVED_R1 = Object.freeze({
  payloadTreeHash: '67f34b6b4586c9fa8d490df7f2427f60bdcc28dadd5b4f8846b1953d7590dd2e',
  sha256SumsSha256: 'a76564459ee45765d53eeb741320c24ee8f23f0808d74b44bb260e22dcb675b4',
  sealSha256: 'f9a832078f3cf01366f26bf264a8e8d1bb27ee12702d0eeae54fe5c61043c3c0',
  reservationSha256: '66da8634160c39d4b7f183e3e4eb2a86a85ffac87e2c18e16fc6297ab22ee531',
});

/**
 * The FULL authority of the R1 attempt.
 *
 * F1: the seal and the reservation carry the whole authority: the stage, the attempt, the
 * owner, the window, the exact digests of the contract, the prompt, the activation
 * receipt and the review, the checkpoint state and the preserved C0 identities.
 */
export function elgE1Authority(): ElgE1Authority {
  return {
    stageId: ELG_E1_STAGE_ID,
    attempt: ELG_E1_ATTEMPT,
    implementationOwner: ELG_E1_IMPLEMENTATION_OWNER,
    implementationWindow: ELG_E1_IMPLEMENTATION_WINDOW,
    contractSha256: ELG_E1_R1_AUTHORITY_DIGESTS.contractSha256,
    promptSha256: ELG_E1_R1_AUTHORITY_DIGESTS.promptSha256,
    activationReceiptSha256: ELG_E1_R1_AUTHORITY_DIGESTS.activationReceiptSha256,
    reviewSha256: ELG_E1_R1_AUTHORITY_DIGESTS.reviewSha256,
    checkpointState: ELG_E1_R1_AUTHORITY_DIGESTS.checkpointState,
    c0Preserved: { ...ELG_E1_PRESERVED_C0 },
  };
}

/** The accepted ER0 identities that E1 reads read-only. */
export const ELG_E1_ACCEPTED_ER0 = Object.freeze({
  reservationSha256: 'a354af145ea6649a340b416dd07b55ecd683e3f92f0996e797a5277d59f45181',
  payloadTreeHash: '87092fdc65743018d921b2a7483063b56e7c8becaeafb61923fdb94b0cabc854',
  sumsSha256: '87b83fdafb6ea4877d1a67a1d6b44e78bcd623399b0a53c3201361f6824cb81a',
  sealSha256: '45d98b00c13174a4fe1996d8df3f4124c8a625079e21c1e281248e8c571aed47',
  helperSourceManifestSha256: '1e648668f4b430e7ef5f8c47718384b55e44a136ae5deccfba040b9942920cba',
});

/** The backend-relative paths of the accepted ER0 identities. */
export const ELG_E1_ER0_FILE_PATHS: readonly string[] = Object.freeze([
  'data/research/equity-leader-grid-backtest/runs/ELG-ER0/CODEX_FIX/ATTEMPT_RESERVATION.json',
  `data/research/equity-leader-grid-backtest/runs/ELG-ER0/CODEX_FIX/${ELG_E1_ACCEPTED_ER0.payloadTreeHash}/SHA256SUMS`,
  `data/research/equity-leader-grid-backtest/runs/ELG-ER0/CODEX_FIX/${ELG_E1_ACCEPTED_ER0.payloadTreeHash}/candidate-seal.json`,
]);

/**
 * The AUTHORIZED package baseline of the attempt.
 *
 * F1: this is the ORIGINAL activation whole-package baseline pinned by the checkpoint. It
 * is the authority input of the attempt and it NEVER changes with the attempt. It is
 * recorded in the seal and in the reservation.
 */
export const ELG_E1_PACKAGE_BASELINE_SHA256 =
  '97dd61792cf3f856a440ff3eb5c9853fdfe7f8f1ed9857999e7a550aa5943abe';

/**
 * The REDUCED canonical digest of the package with the five E1 aliases removed.
 *
 * The whole-file digest necessarily moves when the aliases are added, so the reduced
 * digest is the invariant that protects the rest of the package: it proves that no other
 * parsed field and no pre-existing script value changed. F1: it is recorded IN ADDITION to
 * the authorized baseline and it never replaces it.
 */
export const ELG_E1_PACKAGE_REDUCED_DIGEST_SHA256 =
  '2e511080e6ae30100b011704c64cc5e05a227f657ca6eb1724a223544e69bc1d';

/** The whole-file digest of the package WITH the five E1 aliases, pinned at the R1 start. */
export const ELG_E1_PACKAGE_WHOLE_FILE_SHA256 =
  '429cc5a88d39e8ce116ed8bf7bc25d1e4f7f6183e89bb113bd7c3364b543f521';

/** The five E1 package aliases and their exact values. */
export const ELG_E1_PACKAGE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'test:equity-leader-grid-risk-frontier-e1':
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1-tests.ts',
  'verify:equity-leader-grid-risk-frontier-e1':
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1-verify.ts',
  'typecheck:equity-leader-grid-risk-frontier-e1':
    'node node_modules/typescript/bin/tsc --noEmit -p tsconfig.elg-e1.json',
  'run:equity-leader-grid-risk-frontier-e1-fixtures':
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1-run-fixtures.ts',
  'package:equity-leader-grid-risk-frontier-e1':
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1-package.ts',
});

/** The SHA-256 of a file. */
export function fileDigest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The map of the pinned input digests, for the acceptance tests. */
export function boundInputMapForTest(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const row of ELG_E1_BINDING_INPUTS) map[`binding/${row.path}`] = row.sha256;
  for (const row of ELG_E1_CAMPAIGN_PACKAGE) map[`campaign/${row.path}`] = row.sha256;
  return map;
}

/** The start-assertion result. */
export interface ElgE1StartAssertion {
  readonly ok: boolean;
  readonly drifted: readonly string[];
  readonly checks: readonly { checkId: string; name: string; ok: boolean; detail: string }[];
  readonly boundInputMap: Record<string, string>;
}

/**
 * The start assertion.
 *
 * It verifies the contract §2 binding inputs, the campaign package, the package baseline
 * and the accepted ER0 identities. A mismatch is an input drift and stops the Stage
 * BEFORE any write.
 */
export function runStartAssertion(
  options: {
    repoRoot?: string;
    backendRoot?: string;
    /**
     * The phase of the assertion.
     *
     * `PRE_PUBLICATION` is the START GATE: the attempt root and the candidate report must
     * be ABSENT, because an existing attempt is a consumed attempt and an existing report
     * is a published candidate. `ANY` is used by the READ-ONLY commands, which run both
     * before and after the publication and therefore accept either state.
     */
    phase?: 'PRE_PUBLICATION' | 'ANY';
  } = {},
): ElgE1StartAssertion {
  const repoRoot = options.repoRoot ?? ELG_E1_REPO_ROOT;
  const backendRoot = options.backendRoot ?? ELG_E1_BACKEND_ROOT;
  const phase = options.phase ?? 'ANY';
  const drifted: string[] = [];
  const checks: { checkId: string; name: string; ok: boolean; detail: string }[] = [];

  const verifyRows = (
    key: string,
    rows: readonly { path: string; sha256: string }[],
  ): { ok: boolean; detail: string; map: Record<string, string> } => {
    const map: Record<string, string> = {};
    const failures: string[] = [];
    for (const row of rows) {
      const absolute = resolve(repoRoot, row.path);
      let observed = 'MISSING';
      if (existsSync(absolute)) observed = fileDigest(absolute);
      map[`${key}/${row.path}`] = row.sha256;
      if (observed !== row.sha256) failures.push(`${row.path} carries ${observed}`);
    }
    return {
      ok: failures.length === 0,
      detail:
        failures.length === 0
          ? `all ${rows.length} ${key} inputs match`
          : failures.join('; '),
      map,
    };
  };

  const binding = verifyRows('binding', ELG_E1_BINDING_INPUTS);
  checks.push({
    checkId: 'ER0-E1-SA-01',
    name: 'every contract §2 binding input matches its pinned digest',
    ok: binding.ok,
    detail: binding.detail,
  });
  if (!binding.ok) drifted.push('binding-inputs');

  const campaign = verifyRows('campaign', ELG_E1_CAMPAIGN_PACKAGE);
  checks.push({
    checkId: 'ER0-E1-SA-02',
    name: 'every campaign package file matches its pinned digest',
    ok: campaign.ok,
    detail: campaign.detail,
  });
  if (!campaign.ok) drifted.push('campaign-package');

  let packageOk = false;
  let packageDetail = 'the package file is missing';
  try {
    const packagePath = resolve(backendRoot, 'package.json');
    const parsed = JSON.parse(readFileSync(packagePath, 'utf8')) as {
      scripts?: Record<string, string>;
    };
    const scripts = { ...(parsed.scripts ?? {}) };
    const wrongAliases: string[] = [];
    for (const [alias, expectedValue] of Object.entries(ELG_E1_PACKAGE_ALIASES)) {
      if (scripts[alias] !== expectedValue) wrongAliases.push(alias);
      delete scripts[alias];
    }
    const reduced = { ...parsed, scripts };
    const observedReduced = canonicalDigest(reduced);
    const observedWholeFile = fileDigest(packagePath);
    packageOk =
      observedReduced === ELG_E1_PACKAGE_REDUCED_DIGEST_SHA256 &&
      observedWholeFile === ELG_E1_PACKAGE_WHOLE_FILE_SHA256 &&
      wrongAliases.length === 0;
    packageDetail = packageOk
      ? `the package hashes to ${observedWholeFile}, the reduced package hashes to ${observedReduced} and the five E1 aliases carry their exact values`
      : `the package hashes to ${observedWholeFile} instead of ${ELG_E1_PACKAGE_WHOLE_FILE_SHA256}, the reduced package hashes to ${observedReduced} instead of ${ELG_E1_PACKAGE_REDUCED_DIGEST_SHA256}${
          wrongAliases.length === 0 ? '' : ` and the aliases ${wrongAliases.join(',')} are wrong`
        }`;
  } catch {
    packageOk = false;
  }
  checks.push({
    checkId: 'ER0-E1-SA-03',
    name: 'the package baseline is unchanged apart from the five E1 aliases',
    ok: packageOk,
    detail: packageDetail,
  });
  if (!packageOk) drifted.push('package-baseline');

  const er0Root = resolve(
    backendRoot,
    'data/research/equity-leader-grid-backtest/runs/ELG-ER0/CODEX_FIX',
  );
  const er0Rows: { path: string; sha256: string }[] = [
    { path: `${ELG_E1_ACCEPTED_ER0.reservationSha256}`, sha256: ELG_E1_ACCEPTED_ER0.reservationSha256 },
  ];
  void er0Rows;
  const er0Files: { path: string; expected: string }[] = [
    {
      path: 'data/research/equity-leader-grid-backtest/runs/ELG-ER0/CODEX_FIX/ATTEMPT_RESERVATION.json',
      expected: ELG_E1_ACCEPTED_ER0.reservationSha256,
    },
    {
      path: `data/research/equity-leader-grid-backtest/runs/ELG-ER0/CODEX_FIX/${ELG_E1_ACCEPTED_ER0.payloadTreeHash}/SHA256SUMS`,
      expected: ELG_E1_ACCEPTED_ER0.sumsSha256,
    },
    {
      path: `data/research/equity-leader-grid-backtest/runs/ELG-ER0/CODEX_FIX/${ELG_E1_ACCEPTED_ER0.payloadTreeHash}/candidate-seal.json`,
      expected: ELG_E1_ACCEPTED_ER0.sealSha256,
    },
  ];
  const er0Failures: string[] = [];
  for (const row of er0Files) {
    const absolute = resolve(backendRoot, row.path);
    let observed = 'MISSING';
    if (existsSync(absolute)) observed = fileDigest(absolute);
    if (observed !== row.expected) er0Failures.push(`${row.path} carries ${observed}`);
  }
  checks.push({
    checkId: 'ER0-E1-SA-04',
    name: 'the accepted ER0 reservation, sums and seal are unchanged',
    ok: er0Failures.length === 0,
    detail:
      er0Failures.length === 0
        ? `the accepted ER0 identities match (${er0Root})`
        : er0Failures.join('; '),
  });
  if (er0Failures.length > 0) drifted.push('accepted-er0');

  // F1: the C0 attempt is IMMUTABLE. Its four identities must still hold byte for byte.
  const c0Root = resolve(
    backendRoot,
    `data/research/equity-leader-grid-backtest/runs/ELG-E1/C0/${ELG_E1_PRESERVED_C0.payloadTreeHash}`,
  );
  const c0Files: { path: string; expected: string }[] = [
    {
      path: 'data/research/equity-leader-grid-backtest/runs/ELG-E1/C0/ATTEMPT_RESERVATION.json',
      expected: ELG_E1_PRESERVED_C0.reservationSha256,
    },
    {
      path: `data/research/equity-leader-grid-backtest/runs/ELG-E1/C0/${ELG_E1_PRESERVED_C0.payloadTreeHash}/SHA256SUMS`,
      expected: ELG_E1_PRESERVED_C0.sha256SumsSha256,
    },
    {
      path: `data/research/equity-leader-grid-backtest/runs/ELG-E1/C0/${ELG_E1_PRESERVED_C0.payloadTreeHash}/candidate-seal.json`,
      expected: ELG_E1_PRESERVED_C0.sealSha256,
    },
  ];
  const c0Failures: string[] = [];
  for (const row of c0Files) {
    const absolute = resolve(backendRoot, row.path);
    let observed = 'MISSING';
    if (existsSync(absolute)) observed = fileDigest(absolute);
    if (observed !== row.expected) c0Failures.push(`${row.path} carries ${observed}`);
  }
  if (!existsSync(c0Root)) c0Failures.push('the C0 payload tree is missing');
  checks.push({
    checkId: 'ER0-E1-SA-05',
    name: 'the immutable C0 attempt is preserved byte for byte',
    ok: c0Failures.length === 0,
    detail:
      c0Failures.length === 0
        ? 'the C0 reservation, sums and seal are unchanged'
        : c0Failures.join('; '),
  });
  if (c0Failures.length > 0) drifted.push('preserved-c0');

  // The consumed R1 publication is immutable and is an input to the Codex repair.
  const r1Root = resolve(
    backendRoot,
    `data/research/equity-leader-grid-backtest/runs/ELG-E1/R1/${ELG_E1_PRESERVED_R1.payloadTreeHash}`,
  );
  const r1Files = [
    {
      path: 'data/research/equity-leader-grid-backtest/runs/ELG-E1/R1/ATTEMPT_RESERVATION.json',
      expected: ELG_E1_PRESERVED_R1.reservationSha256,
    },
    {
      path: `data/research/equity-leader-grid-backtest/runs/ELG-E1/R1/${ELG_E1_PRESERVED_R1.payloadTreeHash}/SHA256SUMS`,
      expected: ELG_E1_PRESERVED_R1.sha256SumsSha256,
    },
    {
      path: `data/research/equity-leader-grid-backtest/runs/ELG-E1/R1/${ELG_E1_PRESERVED_R1.payloadTreeHash}/candidate-seal.json`,
      expected: ELG_E1_PRESERVED_R1.sealSha256,
    },
  ];
  const r1Failures: string[] = [];
  for (const row of r1Files) {
    const absolute = resolve(backendRoot, row.path);
    const observed = existsSync(absolute) ? fileDigest(absolute) : 'MISSING';
    if (observed !== row.expected) r1Failures.push(`${row.path} carries ${observed}`);
  }
  if (!existsSync(r1Root)) r1Failures.push('the R1 payload tree is missing');
  checks.push({
    checkId: 'ER0-E1-SA-06',
    name: 'the immutable R1 attempt is preserved byte for byte',
    ok: r1Failures.length === 0,
    detail:
      r1Failures.length === 0
        ? 'the R1 reservation, sums and seal are unchanged'
        : r1Failures.join('; '),
  });
  if (r1Failures.length > 0) drifted.push('preserved-r1');

  // CODEX_FIX is a single append-only publication.  It must not exist at the start.
  const fixRoot = resolve(
    backendRoot,
    'data/research/equity-leader-grid-backtest/runs/ELG-E1/CODEX_FIX',
  );
  const report47 = resolve(
    repoRoot,
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/47_ELG_E1_CODEX_FIX_CANDIDATE_REPORT.md',
  );
  const absentFailures: string[] = [];
  const attemptExists = existsSync(fixRoot);
  const reportExists = existsSync(report47);
  if (phase === 'PRE_PUBLICATION') {
    if (attemptExists) absentFailures.push('the CODEX_FIX attempt root already exists');
    if (reportExists) absentFailures.push('the CODEX_FIX candidate report already exists');
  }
  checks.push({
    checkId: 'ER0-E1-SA-07',
    name:
      phase === 'PRE_PUBLICATION'
        ? 'the CODEX_FIX attempt root and candidate report are absent before the start'
        : 'the CODEX_FIX attempt root and candidate report are in a consistent state',
    ok: absentFailures.length === 0,
    detail:
      absentFailures.length === 0
        ? `the CODEX_FIX attempt root is ${attemptExists ? 'present' : 'absent'} and the report is ${reportExists ? 'present' : 'absent'}`
        : absentFailures.join('; '),
  });
  if (absentFailures.length > 0) drifted.push('codex-fix-already-present');

  return {
    ok: drifted.length === 0,
    drifted,
    checks,
    boundInputMap: { ...binding.map, ...campaign.map },
  };
}

/** The complete implementation-and-gate source manifest and its digest. */
export function engineSourceManifest(): {
  readonly files: readonly { path: string; bytes: number; sha256: string }[];
  readonly treeSha256: string;
} {
  const files: { path: string; bytes: number; sha256: string }[] = [];
  const addFile = (absolute: string): void => {
    const stat = statSync(absolute);
    if (!stat.isFile()) return;
    files.push({
      path: relative(ELG_E1_REPO_ROOT, absolute).replace(/\\/gu, '/'),
      bytes: stat.size,
      sha256: fileDigest(absolute),
    });
  };
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const stat = statSync(absolute);
      if (stat.isDirectory()) {
        walk(absolute);
        continue;
      }
      addFile(absolute);
    }
  };
  walk(ELG_E1_ENGINE_ROOT);
  const scriptRoot = resolve(
    ELG_E1_BACKEND_ROOT,
    'scripts/research/equity-leader-grid-backtest/risk-frontier',
  );
  for (const name of readdirSync(scriptRoot).sort()) {
    if (/^elg-e1-.*\.(?:ts|mjs)$/u.test(name)) addFile(resolve(scriptRoot, name));
  }
  addFile(resolve(ELG_E1_BACKEND_ROOT, 'tsconfig.elg-e1.json'));
  files.sort((left, right) => left.path.localeCompare(right.path));
  const rows = files.map((file) => `${file.sha256}  ${file.path}`).join('\n');
  return {
    files,
    treeSha256: createHash('sha256').update(`${rows}\n`).digest('hex'),
  };
}

/** The canonical bytes of a value. */
export function canonicalBytes(value: unknown): Buffer {
  return Buffer.from(`${canonicalDigest(value)}\n`, 'utf8');
}

/** The fixture suite of the Stage. */
export function fixtureSuite(): ElgE1FixtureBundle[] {
  return buildFixtureSuite();
}

/** Run one bundle and return the result. */
export function runFixture(bundle: ElgE1FixtureBundle): ElgE1RunResult {
  return runBundle(bundle);
}

/** The counts of a run. */
export { countsOf };

/** Create a disposable OS temporary root. */
export function makeOsTempRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Remove a disposable OS temporary root. */
export function removeOsTempRoot(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

/** Print a line to stdout. */
export function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

export { buildEngineContract, compareRuns, engineContractDigest, runBundle, verifyRun };
export type { ElgE1Artifact };
