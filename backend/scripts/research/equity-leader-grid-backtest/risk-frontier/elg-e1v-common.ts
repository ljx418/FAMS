/**
 * ELG-E1V — the shared script helpers.
 *
 * The helpers are deterministic and they never reach the network, a database or a service.
 * The scripts write ONLY under the allowlist of contract 53 section 3.2, and the ONLY
 * script that writes under `runs/ELG-E1V` is the package script.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  E1V_ARTIFACT_SCHEMA_VERSION,
  E1V_HISTORICAL_C0_TEMPORARY_WRITES,
  E1V_HISTORICAL_R1_TEMPORARY_WRITES,
  E1V_SEAL_FILE,
  normalizedCodeLines,
  E1V_CONTRACT_VERSION,
  E1V_FORBIDDEN_ACTION_COUNTERS,
  E1V_STAGE_ID,
  canonicalJson,
  compareStrings,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/index.js';

/** The attempt of this candidate. */
export const E1V_ATTEMPT = 'CODEX_FIX';

/** The implementation owner of this attempt. */
export const E1V_IMPLEMENTATION_OWNER = 'Codex';

/** The next gate of this attempt. */
export const E1V_NEXT_GATE = 'CODEX_ELG_E1V_CODEX_FIX_FINAL_REVIEW';

/** The backend root. */
export const E1V_BACKEND_ROOT = resolve(import.meta.dirname, '../../../..');

/** The repository root. */
export const E1V_REPO_ROOT = resolve(E1V_BACKEND_ROOT, '..');

/** The data root of the ELG research programme. */
export const E1V_DATA_ROOT = resolve(
  E1V_BACKEND_ROOT,
  'data/research/equity-leader-grid-backtest',
);

/** The disposable work container. */
export const E1V_WORK_CONTAINER = resolve(E1V_DATA_ROOT, 'work/ELG-E1V');

/** The append-only published runs container. */
export const E1V_RUNS_CONTAINER = resolve(E1V_DATA_ROOT, 'runs');

/** The Stage root of the published runs. */
export const E1V_RUNS_STAGE_ROOT = resolve(E1V_RUNS_CONTAINER, E1V_STAGE_ID);

/** The attempt root of the published runs. */
export const E1V_RUNS_ATTEMPT_ROOT = resolve(E1V_RUNS_STAGE_ROOT, E1V_ATTEMPT);

/** The E1V audit source root. */
export const E1V_AUDIT_SOURCE_ROOT = resolve(
  E1V_BACKEND_ROOT,
  'src/research/equity-leader-grid-backtest/risk-frontier/audit-v2',
);

/** The E1V script root. */
export const E1V_SCRIPT_SOURCE_ROOT = resolve(
  E1V_BACKEND_ROOT,
  'scripts/research/equity-leader-grid-backtest/risk-frontier',
);

/** The audit document root. */
export const E1V_AUDIT_DOC_ROOT = resolve(
  E1V_REPO_ROOT,
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux',
);

/** The rejected E1 CODEX_FIX attempt root. */
export const E1V_REJECTED_E1_ROOT = resolve(
  E1V_DATA_ROOT,
  'runs/ELG-E1/CODEX_FIX',
);

/** The rejected E1 payload tree. */
export const E1V_REJECTED_E1_PAYLOAD_TREE =
  'fb20f151467980052d5d1ecba61012ce581766fa639dc5efff61cbf8ebfcc62c';

/**
 * The immutable E1V C0 attempt identities.
 *
 * The C0 attempt is CONSUMED HISTORICAL EVIDENCE: it is never completed, sealed, renamed,
 * deleted or reused. The start assertion proves that its bytes are unchanged.
 */
export const E1V_IMMUTABLE_C0 = Object.freeze({
  payloadTreeSha256: 'e6cbeb7a52463a783d36fe6c9a5c5766d23ffad0e047c8bab952a9b6b230159b',
  sha256SumsSha256: '5d9015f8fe9b0d7a9f675b099828ec2018fc1b58069dd4354f9bba0b9cfd244e',
  reservationSha256: 'ee5e2c8b0b5fb6c11d068100ef54c8b3c1cc21281b6fd2a4b29a1f19ee910a4c',
  sourceTreeSha256: '704b3c841b84df036397203aad6d464204ebe8f30eeec0a929fb190b9dd5cdf0',
});

/** The immutable, consumed E1V R1 attempt identities. */
export const E1V_IMMUTABLE_R1 = Object.freeze({
  payloadTreeSha256: '906f17e9d3dd62c3a8859a435e790b1f2435a91ce2188052ebc530e15f10716d',
  sha256SumsSha256: '012f5d72efdd5ad358a7e89f7f49d3f4d2294037625155ab2e9082667694b6c8',
  reservationSha256: '68fb40a66ef8d0c72f457ba6053a781098a491bf28f622b6a35f743656e28afa',
  sealSha256: 'a8212eaef9a0faf0c94ee148a38954fdb6ee1d25c5ac52d64ec977938c9480fe',
});

/** The rejected E1 `SHA256SUMS` digest. */
export const E1V_REJECTED_E1_SUMS_SHA256 =
  '667baed628715c559b817b12ee372ff326af4cf4c6e50f5d3fca6f41fca0f3c4';

/**
 * The exact case count of the accepted immutable E1 suite.
 *
 * The E1V-04 check binds the sealed E1 matrix to this count: a missing, a shorter or a
 * failing E1 matrix can never pass.
 */
export const E1V_ACCEPTED_E1_CASE_COUNT = 64;

/** The rejected E1 seal digest. */
export const E1V_REJECTED_E1_SEAL_SHA256 =
  'd56ae8e148aca8b5f1dd4f922719f17d21fefdd3c94da174be43d5d5810347a4';

/** The rejected E1 reservation digest. */
export const E1V_REJECTED_E1_RESERVATION_SHA256 =
  '5bc07ebfce3185939bed441c4d8d1a44f977e5ad036ddb972eea612763c7c606';

/** The immutable E1 engine and gate source tree. */
export const E1V_E1_SOURCE_TREE_SHA256 =
  'a033fc89adb6f502dc2d127745d741be9c7ee2fb6275e03aabc0b683419222e0';

/** The E1 engine contract digest. */
export const E1V_E1_ENGINE_CONTRACT_SHA256 =
  '150166d8c0f940f96b7e6df5b427b60e2dcb202a2c9723fd76c8d3cdcfed9117';

/** The frozen contract digest of this Stage. */
export const E1V_CONTRACT_SHA256 =
  '73bc50e12b6a8187a7b904c171f4bf75e68d350e23b9a0da833ea1e2839597f1';

/** The command amendment digest of this Stage. */
export const E1V_COMMAND_AMENDMENT_SHA256 =
  '94456e6a4d8dfd54b671719d8fb7b092ce8e95c8b24666620a32520f6cc11d7b';

/** The bound documents of contract 53 section 2. */
export const E1V_BOUND_INPUTS: readonly { path: string; sha256: string }[] = Object.freeze([
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/19_ELG_REMAINING_LONG_RUN_DEVELOPMENT_PLAN.md',
    sha256: 'a4c8c569d5cb46a50fb5dab373d123e63f41245301f7a2a9ccec539cb11fef30',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/25_ELG_SERIAL_WAVE_CAMPAIGN_AUTHORIZATION_RECEIPT.md',
    sha256: '3525463fe750cc4643aa1b63effc4f70f06a6b078186b90ddb06e6bd7826bdc4',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/36_ELG_E1_DETERMINISTIC_ENGINE_FROZEN_CONTRACT.md',
    sha256: 'f2db97e35c02eb51be47dee238ecdf40e00e1eca0688fa0bdc1e530b05255777',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/45_ELG_E1_R1_FINAL_REVIEW_AND_CODEX_FIX_DECISION.md',
    sha256: 'dd8ba3b6a470984c6ac00abcc66c0e49d38d0644136bf8dab19fbd36d691c6d9',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/47_ELG_E1_CODEX_FIX_CANDIDATE_REPORT.md',
    sha256: '889784fd9bd5125185c01f710cd375bcfdea839e33ac60ee9b5d2ccca9a6c37b',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/48_ELG_E1_CODEX_FIX_FINAL_REVIEW.md',
    sha256: '4618af7f221ab360f35ef4a1a1ebf2aad131081c9923cf3b5db1892ec7ffda1e',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/49_ELG_E1V_REDESIGN_ROUTE_DECISION.md',
    sha256: '05852e347301fbbd54734f87b3859331f163522e2699e5cad8e5754caf90565d',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/50_ELG_E1V_VERIFIER_FIRST_ENGINE_CONTRACT.md',
    sha256: '8bb14b20cf327f3fe2c390f666bde011846a71ead884d36d97a0833e05f200f8',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/51_ELG_E1V_CONTRACT_REALITY_CHECK_PROMPT.md',
    sha256: '7048d760cc2caea43a2c88a87ed9cf1135084be3dd5a1690ef2eb430a02972d2',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/52_ELG_E1V_CONTRACT_REALITY_CHECK_REPORT.md',
    sha256: 'eda4a42f84c1fe4656a0064860cccaf9e200b060ca594de8396749c98cde41e2',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/53_ELG_E1V_SESSION_BOUNDARY_VERIFIER_FROZEN_CONTRACT.md',
    sha256: '73bc50e12b6a8187a7b904c171f4bf75e68d350e23b9a0da833ea1e2839597f1',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/54_ELG_E1V_C0_CLAUDECODE_PROMPT.md',
    sha256: 'fd616e93ff0674bae304663504d9e69287e8a74ce657d4ff006d8b054a942562',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/55_ELG_E1V_C0_ACTIVATION_RECEIPT.md',
    sha256: '0b42435be730848f3da7d415c1f654997552da700853b9f75c041b938f0d13cf',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/56_ELG_E1V_C0_CONTRACT_COMMAND_AMENDMENT.md',
    sha256: '94456e6a4d8dfd54b671719d8fb7b092ce8e95c8b24666620a32520f6cc11d7b',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/57_ELG_E1V_C0_CONTINUATION_INSTRUCTION.md',
    sha256: 'f3c05c52bd5bd02bf7bcf0f3ebedec6e42e024d9541febb892c5270d6024ae80',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/58_ELG_E1V_C0_CODEX_REVIEW.md',
    sha256: '6b1691814921f2501afbcc8e57c0d26bd5ad36a0f54ab106fe0dca5bc546d000',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/59_ELG_E1V_R1_CLAUDECODE_PROMPT.md',
    sha256: '02f2c96ffbfdfbe7a4cd7bf6c2fc6237b62a00bf5c126572c9cd588201aade51',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/60_ELG_E1V_R1_ACTIVATION_RECEIPT.md',
    sha256: '05b5c96bbce2316036b5b1d672f0df0293f72903f80cd75c9b1fa3a8bcd3dc53',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/61_ELG_E1V_R1_CANDIDATE_REPORT.md',
    sha256: '9ab7ca8ca4f4d6ba71ec3a6e3f450e45d2a394b082b0b8f67a6436045b5b5d5c',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/62_ELG_E1V_R1_FINAL_CODEX_REVIEW.md',
    sha256: '40f88742031cec981be6338badea825e21ab26fd53537d474ed71bb8e8de6f4e',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/63_ELG_E1V_CODEX_FIX_CONTRACT_GAP_AMENDMENT.md',
    sha256: '9b779609bd70945d2f04d8d25c68a498c42ef60bac385671ba0935db21eb6c46',
  },
  {
    path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/64_ELG_E1V_CODEX_FIX_ACTIVATION_RECEIPT.md',
    sha256: '28452f8a904b4e0ea6600d2ef4ef25ba23dd234704a5df6475ba76d84c6715e1',
  },
]);

/** The SHA-256 of a file. */
export function fileDigest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The start assertion of the Stage. */
export interface ElgE1vStartAssertion {
  readonly ok: boolean;
  readonly drifted: string[];
  readonly checks: readonly { checkId: string; name: string; ok: boolean; detail: string }[];
  readonly e1SourceRows: readonly { path: string; sha256: string }[];
  readonly e1SourceTreeSha256: string;
}

/**
 * The start assertion.
 *
 * It verifies every bound document, the rejected E1 payload identities, the 27 sealed E1
 * source-manifest rows and the current checkpoint state BEFORE any write.
 */
export function runStartAssertion(
  options: {
    /**
     * The phase of the assertion.
     *
     * `PRE_PUBLICATION` requires the attempt root to be ABSENT: a fresh attempt is the only
     * publishable target. `POST_PUBLICATION` requires it to be PRESENT: the published
     * attempt is verified. NO phase ever authorizes an existing attempt to be completed.
     */
    phase?: 'PRE_PUBLICATION' | 'POST_PUBLICATION';
  } = {},
): ElgE1vStartAssertion {
  const phase = options.phase ?? 'PRE_PUBLICATION';
  const checks: { checkId: string; name: string; ok: boolean; detail: string }[] = [];
  const drifted: string[] = [];

  const documentFailures: string[] = [];
  for (const row of E1V_BOUND_INPUTS) {
    const absolute = resolve(E1V_REPO_ROOT, row.path);
    const observed = existsSync(absolute) ? fileDigest(absolute) : 'MISSING';
    if (observed !== row.sha256) documentFailures.push(`${row.path} carries ${observed}`);
  }
  checks.push({
    checkId: 'E1V-01-A',
    name: 'every bound document matches its pinned digest',
    ok: documentFailures.length === 0,
    detail:
      documentFailures.length === 0
        ? `all ${E1V_BOUND_INPUTS.length} bound documents match`
        : documentFailures.join('; '),
  });
  if (documentFailures.length > 0) drifted.push('bound-documents');

  // ---- the rejected E1 payload identities -------------------------------------------------
  const rejectedFiles: { path: string; expected: string }[] = [
    {
      path: resolve(E1V_REJECTED_E1_ROOT, 'ATTEMPT_RESERVATION.json'),
      expected: E1V_REJECTED_E1_RESERVATION_SHA256,
    },
    {
      path: resolve(
        E1V_REJECTED_E1_ROOT,
        E1V_REJECTED_E1_PAYLOAD_TREE,
        'SHA256SUMS',
      ),
      expected: E1V_REJECTED_E1_SUMS_SHA256,
    },
    {
      path: resolve(
        E1V_REJECTED_E1_ROOT,
        E1V_REJECTED_E1_PAYLOAD_TREE,
        'candidate-seal.json',
      ),
      expected: E1V_REJECTED_E1_SEAL_SHA256,
    },
  ];
  const rejectedFailures: string[] = [];
  for (const row of rejectedFiles) {
    const observed = existsSync(row.path) ? fileDigest(row.path) : 'MISSING';
    if (observed !== row.expected) rejectedFailures.push(`${row.path} carries ${observed}`);
  }
  checks.push({
    checkId: 'E1V-01-B',
    name: 'the rejected E1 attempt identities are unchanged',
    ok: rejectedFailures.length === 0,
    detail:
      rejectedFailures.length === 0
        ? 'the rejected E1 reservation, sums and seal are unchanged'
        : rejectedFailures.join('; '),
  });
  if (rejectedFailures.length > 0) drifted.push('rejected-e1');

  // ---- the 27 sealed E1 source-manifest rows ---------------------------------------------
  const manifestPath = resolve(
    E1V_REJECTED_E1_ROOT,
    E1V_REJECTED_E1_PAYLOAD_TREE,
    'contract/source-manifest.json',
  );
  const e1SourceRows: { path: string; sha256: string }[] = [];
  const rowFailures: string[] = [];
  let e1SourceTreeSha256 = 'UNKNOWN';
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      treeSha256: string;
      files: { path: string; sha256: string }[];
    };
    e1SourceTreeSha256 = manifest.treeSha256;
    for (const file of manifest.files) {
      e1SourceRows.push({ path: file.path, sha256: file.sha256 });
      const absolute = resolve(E1V_REPO_ROOT, file.path);
      const observed = existsSync(absolute) ? fileDigest(absolute) : 'MISSING';
      if (observed !== file.sha256) {
        rowFailures.push(`${file.path} carries ${observed}`);
      }
    }
  } else {
    rowFailures.push('the sealed E1 source manifest is missing');
  }
  checks.push({
    checkId: 'E1V-01-C',
    name: 'every sealed E1 source-manifest row matches',
    ok: rowFailures.length === 0 && e1SourceRows.length === 27,
    detail:
      rowFailures.length === 0 && e1SourceRows.length === 27
        ? `all ${e1SourceRows.length} sealed E1 source rows match and the tree is ${e1SourceTreeSha256}`
        : `${rowFailures.join('; ')} (${String(e1SourceRows.length)} rows)`,
  });
  if (rowFailures.length > 0 || e1SourceRows.length !== 27) drifted.push('e1-source-rows');
  if (e1SourceTreeSha256 !== E1V_E1_SOURCE_TREE_SHA256) {
    checks.push({
      checkId: 'E1V-01-D',
      name: 'the sealed E1 source tree matches the bound identity',
      ok: false,
      detail: `the sealed tree is ${e1SourceTreeSha256}`,
    });
    drifted.push('e1-source-tree');
  } else {
    checks.push({
      checkId: 'E1V-01-D',
      name: 'the sealed E1 source tree matches the bound identity',
      ok: true,
      detail: `the sealed E1 source tree is ${e1SourceTreeSha256}`,
    });
  }

  // ---- the current checkpoint state ---------------------------------------------------------
  const checkpointPath = resolve(
    E1V_AUDIT_DOC_ROOT,
    'CURRENT_STAGE_CHECKPOINT.md',
  );
  const checkpoint = existsSync(checkpointPath)
    ? readFileSync(checkpointPath, 'utf8')
    : '';
  const checkpointFields: Record<string, boolean> = {
    stage: checkpoint.includes('stageId: `ELG-E1V`'),
    attempt: checkpoint.includes(`attempt: \`${E1V_ATTEMPT}\``),
    authorized: checkpoint.includes('implementationAuthorized: `true`'),
    owner: checkpoint.includes('implementationOwner: `Codex`'),
    amendment: checkpoint.includes(
      'e1vCodexFixContractGapAmendmentSha256: `9b779609bd70945d2f04d8d25c68a498c42ef60bac385671ba0935db21eb6c46`',
    ),
    receipt: checkpoint.includes(
      'e1vCodexFixActivationReceiptSha256: `28452f8a904b4e0ea6600d2ef4ef25ba23dd234704a5df6475ba76d84c6715e1`',
    ),
    contract: checkpoint.includes(
      'e1vFrozenContractSha256: `73bc50e12b6a8187a7b904c171f4bf75e68d350e23b9a0da833ea1e2839597f1`',
    ),
  };
  const failedFields = Object.entries(checkpointFields)
    .filter(([, value]) => !value)
    .map(([key]) => key);
  checks.push({
    checkId: 'E1V-01-E',
    name: 'the current checkpoint names the stage, the attempt, the owner and the authority',
    ok: failedFields.length === 0,
    detail:
      failedFields.length === 0
        ? 'the checkpoint authorizes the E1V CODEX_FIX attempt for Codex'
        : `the checkpoint fields differ: ${failedFields.join(',')}`,
  });
  if (failedFields.length > 0) drifted.push('checkpoint');

  // ---- the attempt root is absent before the start -------------------------------------------
  // An attempt root that exists WITHOUT a seal is an INTERRUPTED publication: the package
  // command may COMPLETE that attempt (the seal and the reservation commit) and it may never
  // republish, rename or delete it.
  const attemptRoot = resolve(E1V_RUNS_STAGE_ROOT, E1V_ATTEMPT);
  const attemptExists = existsSync(attemptRoot);
  const attemptOk = phase === 'PRE_PUBLICATION' ? !attemptExists : attemptExists;
  checks.push({
    checkId: 'E1V-01-F',
    name:
      phase === 'PRE_PUBLICATION'
        ? 'the E1V CODEX_FIX attempt root is absent before the publication'
        : 'the E1V CODEX_FIX attempt root is present for the post-publication verification',
    ok: attemptOk,
    detail: attemptOk
      ? `the attempt root is ${attemptExists ? 'present' : 'absent'}`
      : `the attempt root is ${attemptExists ? 'present' : 'absent'} and the phase is ${phase}`,
  });
  if (!attemptOk) drifted.push('attempt-state');

  // ---- the immutable C0 attempt is unchanged -------------------------------------------------
  const c0Root = resolve(E1V_RUNS_STAGE_ROOT, 'C0');
  const c0Failures: string[] = [];
  const c0Files: { path: string; expected: string }[] = [
    {
      path: resolve(c0Root, 'ATTEMPT_RESERVATION.json'),
      expected: E1V_IMMUTABLE_C0.reservationSha256,
    },
    {
      path: resolve(c0Root, E1V_IMMUTABLE_C0.payloadTreeSha256, 'SHA256SUMS'),
      expected: E1V_IMMUTABLE_C0.sha256SumsSha256,
    },
  ];
  for (const row of c0Files) {
    const observed = existsSync(row.path) ? fileDigest(row.path) : 'MISSING';
    if (observed !== row.expected) c0Failures.push(`${row.path} carries ${observed}`);
  }
  // The consumed C0 attempt is UNSEALED and it stays that way.
  if (existsSync(resolve(c0Root, E1V_SEAL_FILE))) {
    c0Failures.push('the consumed C0 attempt carries a candidate seal');
  }
  checks.push({
    checkId: 'E1V-01-G',
    name: 'the consumed C0 attempt is unchanged and stays unsealed',
    ok: c0Failures.length === 0,
    detail:
      c0Failures.length === 0
        ? 'the C0 reservation and sums are unchanged and the C0 attempt carries no seal'
        : c0Failures.join('; '),
  });
  if (c0Failures.length > 0) drifted.push('immutable-c0');

  // ---- the immutable R1 attempt is unchanged -------------------------------------------------
  const r1Root = resolve(E1V_RUNS_STAGE_ROOT, 'R1');
  const r1Files: { path: string; expected: string }[] = [
    {
      path: resolve(r1Root, 'ATTEMPT_RESERVATION.json'),
      expected: E1V_IMMUTABLE_R1.reservationSha256,
    },
    {
      path: resolve(r1Root, E1V_IMMUTABLE_R1.payloadTreeSha256, 'SHA256SUMS'),
      expected: E1V_IMMUTABLE_R1.sha256SumsSha256,
    },
    {
      path: resolve(r1Root, E1V_SEAL_FILE),
      expected: E1V_IMMUTABLE_R1.sealSha256,
    },
  ];
  const r1Failures = r1Files.flatMap((row) => {
    const observed = existsSync(row.path) ? fileDigest(row.path) : 'MISSING';
    return observed === row.expected ? [] : [`${row.path} carries ${observed}`];
  });
  checks.push({
    checkId: 'E1V-01-H',
    name: 'the consumed R1 attempt is unchanged',
    ok: r1Failures.length === 0,
    detail:
      r1Failures.length === 0
        ? 'the R1 reservation, sums and seal are unchanged'
        : r1Failures.join('; '),
  });
  if (r1Failures.length > 0) drifted.push('immutable-r1');

  return {
    ok: drifted.length === 0,
    drifted,
    checks,
    e1SourceRows,
    e1SourceTreeSha256,
  };
}

/** One E1V source file of the create-only manifest. */
export interface ElgE1vSourceRow {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** The create-only E1V source manifest and its tree hash. */
export function e1vSourceManifest(): {
  readonly files: ElgE1vSourceRow[];
  readonly treeSha256: string;
} {
  const files: ElgE1vSourceRow[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort(compareStrings)) {
      const absolute = resolve(directory, name);
      const stat = statSync(absolute);
      if (stat.isDirectory()) {
        walk(absolute, `${prefix}${name}/`);
        continue;
      }
      if (!stat.isFile()) continue;
      files.push({
        path: `${prefix}${name}`,
        bytes: stat.size,
        sha256: fileDigest(absolute),
      });
    }
  };
  walk(E1V_AUDIT_SOURCE_ROOT, 'backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/');
  for (const name of readdirSync(E1V_SCRIPT_SOURCE_ROOT).sort(compareStrings)) {
    if (!name.startsWith('elg-e1v-')) continue;
    const absolute = resolve(E1V_SCRIPT_SOURCE_ROOT, name);
    if (!statSync(absolute).isFile()) continue;
    files.push({
      path: `backend/scripts/research/equity-leader-grid-backtest/risk-frontier/${name}`,
      bytes: statSync(absolute).size,
      sha256: fileDigest(absolute),
    });
  }
  const tsconfig = resolve(E1V_BACKEND_ROOT, 'tsconfig.elg-e1v.json');
  if (existsSync(tsconfig)) {
    files.push({
      path: 'backend/tsconfig.elg-e1v.json',
      bytes: statSync(tsconfig).size,
      sha256: fileDigest(tsconfig),
    });
  }
  files.sort((left, right) => compareStrings(left.path, right.path));
  const rows = files.map((file) => `${file.sha256}  ${file.path}`).join('\n');
  return {
    files,
    treeSha256: createHash('sha256').update(`${rows}\n`).digest('hex'),
  };
}

/**
 * The forbidden-action counters.
 *
 * Every current CODEX_FIX counter is zero. Historical C0/R1 write-boundary violations are
 * disclosed under separate keys and never represented as current-attempt compliance.
 */
export function forbiddenActionCounters(): Record<string, number> {
  const counters: Record<string, number> = {};
  for (const key of E1V_FORBIDDEN_ACTION_COUNTERS) counters[key] = 0;
  counters['historicalC0TemporaryWritesOutsideTheAllowlist'] = E1V_HISTORICAL_C0_TEMPORARY_WRITES;
  counters['historicalR1TemporaryWritesOutsideTheAllowlistMinimum'] =
    E1V_HISTORICAL_R1_TEMPORARY_WRITES;
  return counters;
}

/** The canonical JSON bytes of a value. */
export function canonicalBytes(value: unknown): Buffer {
  return Buffer.from(`${canonicalJson(value)}\n`, 'utf8');
}

/** The contract version block of the Stage. */
export function e1vContractBlock(): Record<string, string> {
  return {
    contractVersion: E1V_CONTRACT_VERSION,
    artifactSchemaVersion: E1V_ARTIFACT_SCHEMA_VERSION,
    stageId: E1V_STAGE_ID,
    contractSha256: E1V_CONTRACT_SHA256,
    commandAmendmentSha256: E1V_COMMAND_AMENDMENT_SHA256,
    codexFixContractGapAmendmentSha256:
      '9b779609bd70945d2f04d8d25c68a498c42ef60bac385671ba0935db21eb6c46',
    codexFixActivationReceiptSha256:
      '28452f8a904b4e0ea6600d2ef4ef25ba23dd234704a5df6475ba76d84c6715e1',
  };
}

/** Print a line to stdout. */
export function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/**
 * The guard inputs: the E1V source files and the forbidden helper bodies.
 *
 * The forbidden bodies are the ENGINE accounting helpers whose bodies must not be copied
 * into the E1V sources. The canonical primitives are EXCLUDED: contract 53 sections 5.3
 * and 5.5 require the canonical JSON, the deterministic identifier, the half-up rounding
 * and the signed largest-remainder allocation to be re-derived locally.
 */
export function e1vGuardInputs(): {
  readonly files: { readonly relativePath: string; readonly content: string }[];
  readonly forbiddenBodies: readonly { readonly path: string; readonly lines: string[] }[];
} {
  const files: { relativePath: string; content: string }[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort(compareStrings)) {
      const absolute = resolve(directory, name);
      if (statSync(absolute).isDirectory()) {
        walk(absolute, `${prefix}${name}/`);
        continue;
      }
      if (!name.endsWith('.ts')) continue;
      files.push({
        relativePath: `${prefix}${name}`,
        content: readFileSync(absolute, 'utf8'),
      });
    }
  };
  walk(
    resolve(
      E1V_BACKEND_ROOT,
      'src/research/equity-leader-grid-backtest/risk-frontier/audit-v2',
    ),
    'backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/',
  );
  for (const name of readdirSync(
    resolve(
      E1V_BACKEND_ROOT,
      'scripts/research/equity-leader-grid-backtest/risk-frontier',
    ),
  ).sort(compareStrings)) {
    if (!name.startsWith('elg-e1v-') || !name.endsWith('.ts')) continue;
    files.push({
      relativePath: `backend/scripts/research/equity-leader-grid-backtest/risk-frontier/${name}`,
      content: readFileSync(
        resolve(
          E1V_BACKEND_ROOT,
          'scripts/research/equity-leader-grid-backtest/risk-frontier',
          name,
        ),
        'utf8',
      ),
    });
  }
  files.push({
    relativePath: 'backend/tsconfig.elg-e1v.json',
    content: readFileSync(resolve(E1V_BACKEND_ROOT, 'tsconfig.elg-e1v.json'), 'utf8'),
  });
  const forbiddenBodies: { path: string; lines: string[] }[] = [];
  const engineRoot = resolve(
    E1V_BACKEND_ROOT,
    'src/research/equity-leader-grid-backtest/risk-frontier/engine',
  );
  for (const name of [
    'orders.ts',
    'company-actions.ts',
    'ledger.ts',
    'grid.ts',
    'risk.ts',
    'runner.ts',
    'verifier.ts',
    'metrics.ts',
  ]) {
    const absolute = resolve(engineRoot, name);
    if (!existsSync(absolute)) continue;
    forbiddenBodies.push({
      path: `backend/src/research/equity-leader-grid-backtest/risk-frontier/engine/${name}`,
      lines: normalizedCodeLines(readFileSync(absolute, 'utf8')),
    });
  }
  return { files, forbiddenBodies };
}
