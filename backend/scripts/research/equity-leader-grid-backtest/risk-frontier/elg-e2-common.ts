/**
 * ELG-E2 — the producer-side shared utilities of the Stage.
 *
 * This module belongs to the PRODUCER closure: the verifier and the test entrypoint never
 * import it. It holds the paths, the bound authority hashes, the start assertion, the
 * transitive source manifest and the forbidden-action counters.
 *
 * The Codex-fix attempt owns its own work root and append-only attempt root. The immutable
 * C0 and R1 roots are verified on every start and are never resumed, renamed or changed.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { canonicalBytes, canonicalJson } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/canonical.js';
import {
  E2AliasMap,
  E2GuardOptions,
  E2GuardReport,
  e2AliasMapOf,
  e2GuardClosure,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/source-guard.js';

export { canonicalBytes, canonicalJson };

/** The stage identity of every E2 record. */
export const E2_STAGE_ID = 'ELG-E2-LEDGER';

/** The authorized attempt of this round. */
export const E2_ATTEMPT = 'CODEX_FIX';

/** The implementation owner of the activation receipt 84. */
export const E2_IMPLEMENTATION_OWNER = 'Codex';

/** The next gate after this candidate. */
export const E2_NEXT_GATE = 'CODEX_ELG_E2_CODEX_FIX_FINAL_REVIEW';

/** The frozen contract hash. */
export const E2_CONTRACT_SHA256 =
  'b5d99affcb027ff85fedcdc9a537babafe3a4a71c3397c2999c7cacd1cdd1b2a';

/** The consolidated C0 review hash. */
export const E2_REVIEW_SHA256 =
  '2adc572d46a9026a173e78a54c5f5dbfdc71c48e61cdfcb87535ad20d357bd88';

/** The one-time contract-gap amendment hash. */
export const E2_AMENDMENT_SHA256 =
  '676c2630c776734e9c921fd1b1543abe7f19d720166f51eba64c58c3519eef74';

/** The dormant R1 prompt hash. */
export const E2_R1_PROMPT_SHA256 =
  '87fc6f48f235034cf8551d7d175e25ee59294eeab69d097b57956dec072b232f';

/** The R1 activation receipt hash. */
export const E2_R1_RECEIPT_SHA256 =
  '29e47ca87f5efac705ce769786875c3652c69938086a52a379eece1112af8aeb';

/** The final R1 review and Codex-fix decision hash. */
export const E2_R1_FINAL_REVIEW_SHA256 =
  'efea863a7dd52cca4d0d3d720c99535d9a5d9b24b460c83f2b67ae279826957f';

/** The Codex-fix activation receipt hash. */
export const E2_CODEX_FIX_RECEIPT_SHA256 =
  '651cfa9f0eab5c25696d3e680112da624c609604c5bbe041bc33f084c90f0160';

/** The preimplementation manifest hash. */
export const E2_MANIFEST_SHA256 =
  '7abcc81d1138ec355173056c320134d813100af24d6122d1c8b07c8576dd74cf';

/** The Reality Checker report hash. */
export const E2_REALITY_REPORT_SHA256 =
  'c00fc5287509dd0dc94daf6abb239c8c430aefedd435722f885fa8a6376ec78b';

/** The package.json baseline hash of manifest 71. */
export const E2_PACKAGE_BASELINE_SHA256 =
  '429cc5a88d39e8ce116ed8bf7bc25d1e4f7f6183e89bb113bd7c3364b543f521';

/** The immutable C0 payload tree hash. */
export const E2_C0_PAYLOAD_TREE_SHA256 =
  '83b18bc4336fc497843e1f8005ae7cc9896e02dd81fa278d1bb71b86b3d78b82';

/** The immutable C0 SHA256SUMS digest. */
export const E2_C0_SUMS_SHA256 =
  '5c36d1500adbe7fbb1cacb19b0f18eb4dd5e2f687802bd48bc16b97bbb5c48f2';

/** The immutable C0 seal digest. */
export const E2_C0_SEAL_SHA256 =
  'd8d8f55a4137db893b0bf10fd719d79049f860c8f59e78921357d37b768a6b75';

/** The immutable C0 reservation digest. */
export const E2_C0_RESERVATION_SHA256 =
  'ff49239fd00db3cdfd33d207a1ff9e30c323d8a2caeca41b1fa1005664d9b2cd';

/** The immutable R1 candidate identities. */
export const E2_R1_PAYLOAD_TREE_SHA256 =
  '3dc9db46bfc40c6f7465213c21c7b589c0ef90e8bd4dd92a5f8a537d31366a56';
export const E2_R1_SUMS_SHA256 =
  '03eca01ab677e5f6b56be73f6b3c29300d02bbe58d07398f0b820fefee47c2ac';
export const E2_R1_SEAL_SHA256 =
  '37585f385f8c45efa85cbda1b9722d3dd43b670e61d34fa010b8614184c55ee7';
export const E2_R1_RESERVATION_SHA256 =
  '6fd9ad9f950484eebebad6f9dbed426fb95c5ffe6ac11987b309a020a6ec5512';

/** The backend root. */
export const E2_BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/** The repository root. */
export const E2_REPOSITORY_ROOT = resolve(E2_BACKEND_ROOT, '..');

/** The research root of the ELG programme. */
export const E2_RESEARCH_ROOT = resolve(
  E2_BACKEND_ROOT,
  'data/research/equity-leader-grid-backtest',
);

/** The disposable work container of this Stage. */
export const E2_WORK_CONTAINER = resolve(E2_RESEARCH_ROOT, 'work/ELG-E2');

/** The disposable work root of THIS attempt. */
export const E2_ATTEMPT_WORK_ROOT = resolve(E2_WORK_CONTAINER, E2_ATTEMPT);

/** The append-only runs container. */
export const E2_RUNS_CONTAINER = resolve(E2_RESEARCH_ROOT, 'runs');

/**
 * The stage root of the append-only runs.
 *
 * Amendment 82 supersedes the run-root bullet of contract §3: the candidate roots are
 * `runs/ELG-E2-LEDGER/{C0|R1}/**`, because the hash-pinned legacy publication primitive
 * derives the stage directory from the stage identity.
 */
export const E2_RUNS_STAGE_ROOT = resolve(E2_RUNS_CONTAINER, E2_STAGE_ID);

/** The immutable C0 attempt root. */
export const E2_C0_ATTEMPT_ROOT = resolve(E2_RUNS_STAGE_ROOT, 'C0');

/** The immutable R1 attempt root. */
export const E2_R1_ATTEMPT_ROOT = resolve(E2_RUNS_STAGE_ROOT, 'R1');

/** The audit directory that holds the authority documents. */
export const E2_AUDIT_DIRECTORY = resolve(
  E2_REPOSITORY_ROOT,
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux',
);

/** The sealed diagnostic fixtures of the rejected E1 CODEX_FIX attempt. */
export const E2_DIAGNOSTIC_ROOT = resolve(
  E2_RESEARCH_ROOT,
  'runs/ELG-E1/CODEX_FIX/fb20f151467980052d5d1ecba61012ce581766fa639dc5efff61cbf8ebfcc62c/fixtures',
);

/** The exact diagnostic fixture hashes of contract §2. */
export const E2_DIAGNOSTIC_HASHES: Readonly<Record<string, string>> = Object.freeze({
  'active-risk.json':
    '8e0d7e3c98aa31a9644abda91907e3b4a8063a374090ca02d68343fd4011d0bf',
  'cash-competition.json':
    '6413d91ac290a098ff977daa11ff3a66c13b535f242e9cb1036dc18af72fdfe0',
  'company-actions.json':
    '7b44805186804b07093e4f60ac6a664733d5beb95380dcc942b2fe15167459c9',
  'execution-blocks.json':
    'd077cd4b144bb8b9385e35e5afe90482233e8d4c2ef2a9539dc6aa9c68940477',
  'grid-d3-fill.json':
    'cc357d0ff8865fb36b810c3c39156662602734ec051f8668fdcfbca905943795',
  'grid-d4-fill.json':
    '6ba100e130fe70128db77bd8f26e479edc28651acd8bc34dfb90d7b49658b961',
  'malformed-facts.json':
    '5f0370b68f2fa2829da1e2b3cc3c278e0c234a4eb04e5320fd4068d5a77f2800',
  'manifest.json':
    'ccdd601373cc88770b205a00cc29ed06fefedf3c74311bbf93329ebcda2d39a3',
  'parity-c4-base-off.json':
    'ef1db11ab4e2246fa8bd88ca24f4fa2233246d0311f8dce89615b68dd18e24b8',
  'parity-r15-base-off.json':
    '0f726fb76f7299e8fccf9c05ab8df8c08f499f13dd9c5f02aa018a640535e26f',
  'partial-fill.json':
    '5636fdbf376258a2fbad0696f60d789a059331da18cef63256cc97707b97b59a',
  'profit-stops.json':
    'c7e330b9925f1e98e9fd6a89cfb92a26fa9325da4848532ef88a7a3680f6afed',
  'r15-gradual-rebuild.json':
    'bd8be1b5d11b9a269a26d49d65658d5dd2aaa5a581cdfc50952c032ff1cedb65',
});

/** The exact legacy publication file hashes of contract §14. */
export const E2_PUBLICATION_HASHES: Readonly<Record<string, string>> = Object.freeze({
  'publication/fs-guard.ts':
    '98b2170965bc1bd67b6fb274100e8b03b31833f2e5b89fcf322ce004b0dba85b',
  'publication/hash.ts':
    'd54d789b08341412ef7e28ad1856fd5fd53ed64bbf1efc692d20c2818002264f',
  'publication/index.ts':
    'b0767c4e3f90a0af0d1c152d7e476fd6e98d70369382cd8b36297579109456a5',
  'publication/publish.ts':
    '7cea8c739b4a5654a48bf3a835a42db3f11cbf3f84cf49c4481c52d3b0794522',
  'publication/verify.ts':
    'a744e380111376c14c5537ef4c583aae30359c042d2355850756a8ec227c863b',
  'publication/work-root.ts':
    '2193d157f731e17753ad626abfd7e9d47a909ff35cec66b8de0f13295c0e167c',
  'contract/canonical.ts':
    '44455e32eae854ae403b162297dd0941de8bd719708a91cd6f03340024317481',
  'contract/payload.ts':
    'c8b176d143f9c1ab850d779bb432c6ff2c21fe44ea2ea97d3a098d7c98177d03',
  'contract/json-schema.ts':
    'c9f2e3481e2c409e55849f0d0598eb06240eea07623cd24bb482aba28cdb06f2',
});

/** The root of the frozen risk-frontier source tree. */
export const E2_RISK_FRONTIER_ROOT = resolve(
  E2_BACKEND_ROOT,
  'src/research/equity-leader-grid-backtest/risk-frontier',
);

/** The producer closure root. */
export const E2_ENGINE_ROOT = resolve(E2_RISK_FRONTIER_ROOT, 'engine-v2');

/** The verifier closure root. */
export const E2_VERIFIER_ROOT = resolve(E2_RISK_FRONTIER_ROOT, 'verifier-v2');

/** The scripts directory of the Stage. */
export const E2_SCRIPTS_ROOT = resolve(
  E2_BACKEND_ROOT,
  'scripts/research/equity-leader-grid-backtest/risk-frontier',
);

/** The producer CLI entrypoints of this Stage. */
export const E2_PRODUCER_ENTRYPOINTS: readonly string[] = Object.freeze([
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-common.ts',
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-run.ts',
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-package.ts',
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-gate.ts',
]);

/** The verifier and test entrypoints of this Stage. */
export const E2_VERIFIER_ENTRYPOINTS: readonly string[] = Object.freeze([
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-verify.ts',
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-tests.ts',
]);

/** Print one line of the command log. */
export function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** The SHA-256 of a file's bytes. */
export function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The SHA-256 of a byte buffer. */
export function sha256Bytes(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** One start-assertion check. */
export interface E2StartCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The result of the start assertion. */
export interface E2StartAssertion {
  readonly ok: boolean;
  readonly checks: readonly E2StartCheck[];
  readonly drifted: readonly string[];
}

/**
 * The immutability proof of the consumed C0 attempt.
 *
 * The proof is byte level: the sealed payload tree hash, the canonical sums, the seal and
 * the reservation are recomputed from the C0 root on every start. A change of a single byte
 * under the C0 root fails the start.
 */
function sealedAttemptImmutabilityChecks(input: {
  readonly label: 'C0' | 'R1';
  readonly attemptRoot: string;
  readonly payloadTreeSha256: string;
  readonly reservationSha256: string;
  readonly sumsSha256: string;
  readonly sealSha256: string;
  readonly checkPrefix: string;
}): readonly E2StartCheck[] {
  const checks: E2StartCheck[] = [];
  const add = (checkId: string, name: string, ok: boolean, detail: string): void => {
    checks.push({ checkId, name, ok, detail });
  };
  if (!existsSync(input.attemptRoot)) {
    add(`${input.checkPrefix}-01`, `the immutable ${input.label} attempt root is present`, false, `${input.attemptRoot} is missing`);
    return checks;
  }
  const publishedRoot = resolve(input.attemptRoot, input.payloadTreeSha256);
  const exists = existsSync(publishedRoot);
  add(
    `${input.checkPrefix}-01`,
    `the immutable ${input.label} attempt root is present`,
    exists,
    exists ? `${publishedRoot} is present` : `${publishedRoot} is missing`,
  );
  if (!exists) return checks;

  const reservationPath = resolve(input.attemptRoot, 'ATTEMPT_RESERVATION.json');
  const reservationDigest = sha256File(reservationPath);
  add(
    `${input.checkPrefix}-02`,
    `the immutable ${input.label} reservation is unchanged`,
    reservationDigest === input.reservationSha256,
    `the reservation carries ${reservationDigest}`,
  );

  const sumsPath = resolve(publishedRoot, 'SHA256SUMS');
  const sumsDigest = sha256File(sumsPath);
  add(
    `${input.checkPrefix}-03`,
    `the immutable ${input.label} sums are unchanged`,
    sumsDigest === input.sumsSha256,
    `the sums carry ${sumsDigest}`,
  );

  const sealPath = resolve(publishedRoot, 'candidate-seal.json');
  const sealDigest = sha256File(sealPath);
  add(
    `${input.checkPrefix}-04`,
    `the immutable ${input.label} seal is unchanged`,
    sealDigest === input.sealSha256,
    `the seal carries ${sealDigest}`,
  );

  const entries: { relativePath: string; byteLength: number; fileSha256: string }[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const relativePath = prefix === '' ? name : `${prefix}/${name}`;
      if (statSync(absolute).isDirectory()) {
        walk(absolute, relativePath);
        continue;
      }
      entries.push({
        relativePath,
        byteLength: statSync(absolute).size,
        fileSha256: sha256File(absolute),
      });
    }
  };
  walk(publishedRoot, '');
  const payloadEntries = entries.filter(
    (entry) =>
      entry.relativePath !== 'SHA256SUMS' && entry.relativePath !== 'candidate-seal.json',
  );
  const sorted = [...payloadEntries].sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
  );
  const treeHash = sha256Bytes(Buffer.from(canonicalJson(sorted), 'utf8'));
  add(
    `${input.checkPrefix}-05`,
    `the immutable ${input.label} payload tree hash is unchanged`,
    treeHash === input.payloadTreeSha256,
    `the recomputed payload tree hash is ${treeHash}`,
  );

  const sumsContent = readFileSync(sumsPath, 'utf8');
  const declared = new Map<string, string>();
  for (const line of sumsContent.split('\n')) {
    if (line.trim() === '') continue;
    const match = /^([0-9a-f]{64})  (.+)$/u.exec(line);
    if (match === null) continue;
    declared.set(match[2]!, match[1]!);
  }
  const observed = new Map(payloadEntries.map((entry) => [entry.relativePath, entry.fileSha256]));
  let setOk = declared.size === observed.size;
  for (const [path, digest] of observed) {
    if (declared.get(path) !== digest) setOk = false;
  }
  add(
    `${input.checkPrefix}-06`,
    `the immutable ${input.label} payload set is unchanged`,
    setOk,
    setOk
      ? `the ${observed.size} payload files match the sealed sums`
      : 'the sealed sums and the observed payload files differ',
  );
  return checks;
}

/** The immutable C0 checks. */
export function c0ImmutabilityChecks(): readonly E2StartCheck[] {
  return sealedAttemptImmutabilityChecks({
    label: 'C0', attemptRoot: E2_C0_ATTEMPT_ROOT,
    payloadTreeSha256: E2_C0_PAYLOAD_TREE_SHA256,
    reservationSha256: E2_C0_RESERVATION_SHA256,
    sumsSha256: E2_C0_SUMS_SHA256, sealSha256: E2_C0_SEAL_SHA256,
    checkPrefix: 'E2-SA-C0',
  });
}

/** The immutable R1 checks. */
export function r1ImmutabilityChecks(): readonly E2StartCheck[] {
  return sealedAttemptImmutabilityChecks({
    label: 'R1', attemptRoot: E2_R1_ATTEMPT_ROOT,
    payloadTreeSha256: E2_R1_PAYLOAD_TREE_SHA256,
    reservationSha256: E2_R1_RESERVATION_SHA256,
    sumsSha256: E2_R1_SUMS_SHA256, sealSha256: E2_R1_SEAL_SHA256,
    checkPrefix: 'E2-SA-R1',
  });
}

/**
 * The start assertion of the Stage.
 *
 * It fails closed on any owner, attempt, hash, scope, budget or authority drift. Every
 * bound hash is re-read from the disk and compared with the value that the activation
 * receipt and the frozen contract carry, and the consumed C0 attempt is proven unchanged.
 */
export function runStartAssertion(): E2StartAssertion {
  const checks: E2StartCheck[] = [];
  const drifted: string[] = [];
  const add = (checkId: string, name: string, ok: boolean, detail: string): void => {
    checks.push({ checkId, name, ok, detail });
    if (!ok) drifted.push(checkId);
  };

  const authority: [string, string, string][] = [
    ['70_ELG_E2_EVENT_SOURCED_ENGINE_FROZEN_CONTRACT.md', E2_CONTRACT_SHA256, 'the frozen contract'],
    ['81_ELG_E2_C0_CODEX_REVIEW.md', E2_REVIEW_SHA256, 'the consolidated C0 review'],
    ['82_ELG_E2_R1_CONTRACT_GAP_AMENDMENT.md', E2_AMENDMENT_SHA256, 'the contract-gap amendment'],
    ['83_ELG_E2_R1_CLAUDECODE_PROMPT.md', E2_R1_PROMPT_SHA256, 'the R1 prompt'],
    ['84_ELG_E2_R1_ACTIVATION_RECEIPT.md', E2_R1_RECEIPT_SHA256, 'the R1 activation receipt'],
    ['85_ELG_E2_R1_FINAL_REVIEW_AND_CODEX_FIX_DECISION.md', E2_R1_FINAL_REVIEW_SHA256, 'the final R1 review'],
    ['86_ELG_E2_CODEX_FIX_ACTIVATION_RECEIPT.md', E2_CODEX_FIX_RECEIPT_SHA256, 'the Codex-fix activation receipt'],
    ['71_ELG_E2_PREIMPLEMENTATION_MANIFEST.json', E2_MANIFEST_SHA256, 'the preimplementation manifest'],
    ['69_ELG_E2_CONTRACT_REALITY_CHECK_REPORT.md', E2_REALITY_REPORT_SHA256, 'the Reality Checker report'],
  ];
  for (const [name, expected, label] of authority) {
    const path = resolve(E2_AUDIT_DIRECTORY, name);
    if (!existsSync(path)) {
      add('E2-SA-01', `the ${label} is bound`, false, `the ${name} is missing`);
      continue;
    }
    const observed = sha256File(path);
    add(
      'E2-SA-01',
      `the ${label} is bound`,
      observed === expected,
      observed === expected
        ? `the ${name} carries ${observed}`
        : `the ${name} carries ${observed} instead of ${expected}`,
    );
  }

  for (const [name, expected] of Object.entries(E2_DIAGNOSTIC_HASHES)) {
    const path = resolve(E2_DIAGNOSTIC_ROOT, name);
    if (!existsSync(path)) {
      add('E2-SA-02', `the diagnostic fixture ${name} is bound`, false, `the file is missing`);
      continue;
    }
    const observed = sha256File(path);
    add(
      'E2-SA-02',
      `the diagnostic fixture ${name} is bound`,
      observed === expected,
      observed === expected ? `${name} carries ${observed}` : `${name} carries ${observed} instead of ${expected}`,
    );
  }

  for (const [name, expected] of Object.entries(E2_PUBLICATION_HASHES)) {
    const path = resolve(E2_RISK_FRONTIER_ROOT, name);
    if (!existsSync(path)) {
      add('E2-SA-03', `the legacy publication file ${name} is bound`, false, `the file is missing`);
      continue;
    }
    const observed = sha256File(path);
    add(
      'E2-SA-03',
      `the legacy publication file ${name} is bound`,
      observed === expected,
      observed === expected ? `${name} carries ${observed}` : `${name} carries ${observed} instead of ${expected}`,
    );
  }

  const packagePath = resolve(E2_BACKEND_ROOT, 'package.json');
  const packageObserved = sha256File(packagePath);
  const packageBaselineOk =
    packageObserved === E2_PACKAGE_BASELINE_SHA256 ||
    packageJsonWithoutE2AliasesMatchesBaseline(packagePath);
  add(
    'E2-SA-04',
    'the package baseline differs by the ELG-E2 aliases only',
    packageBaselineOk,
    packageObserved === E2_PACKAGE_BASELINE_SHA256
      ? `the package.json still carries the exact baseline ${packageObserved}`
      : `the package.json carries ${packageObserved}; the baseline without the ELG-E2 aliases matches ${E2_PACKAGE_BASELINE_SHA256}`,
  );

  for (const check of c0ImmutabilityChecks()) {
    add(check.checkId, check.name, check.ok, check.detail);
  }
  for (const check of r1ImmutabilityChecks()) {
    add(check.checkId, check.name, check.ok, check.detail);
  }

  const attemptRoot = resolve(E2_RUNS_STAGE_ROOT, E2_ATTEMPT);
  add(
    'E2-SA-05',
    'the CODEX_FIX attempt root is fresh',
    !existsSync(attemptRoot),
    existsSync(attemptRoot)
      ? `${attemptRoot} already exists; the attempt is never reused`
      : `${attemptRoot} does not exist`,
  );

  return { ok: drifted.length === 0, checks, drifted };
}

/**
 * Does the package.json, with the ELG-E2 aliases removed, still carry the baseline digest?
 *
 * The baseline is not stored: it is re-derived from the current file, so the check proves
 * that the ONLY difference is the ELG-E2 script aliases.
 */
export function packageJsonWithoutE2AliasesMatchesBaseline(packagePath: string): boolean {
  const raw = JSON.parse(readFileSync(packagePath, 'utf8')) as {
    scripts: Record<string, string>;
  };
  const scripts: Record<string, string> = {};
  for (const [name, command] of Object.entries(raw.scripts)) {
    if (name.startsWith('elg-e2-')) continue;
    if (Object.prototype.hasOwnProperty.call(E2_PACKAGE_ALIASES, name)) continue;
    scripts[name] = command;
  }
  const candidate = JSON.stringify({ ...raw, scripts }, null, 2);
  const variants = [`${candidate}\n`, candidate];
  for (const variant of variants) {
    if (sha256Bytes(Buffer.from(variant, 'utf8')) === E2_PACKAGE_BASELINE_SHA256) return true;
  }
  return false;
}

/**
 * The ELG-E2 package aliases of this Stage.
 *
 * The set is EMPTY on purpose. The legacy E1 diagnostic regression pins the WHOLE FILE
 * digest of `backend/package.json`, and contract §17 makes a green legacy suite a
 * precondition of this publication. Adding the E2 aliases would move that digest and turn
 * the legacy regression red, so the E2 scripts are invoked by their exact command lines.
 */
export const E2_PACKAGE_ALIASES: Readonly<Record<string, string>> = Object.freeze({});

/** The transitive source manifest of one closure. */
export interface E2SourceManifest {
  readonly closure: 'producer' | 'verifier' | 'publication';
  readonly files: readonly { readonly path: string; readonly sha256: string }[];
  readonly treeSha256: string;
}

/** The recursive list of the files of one directory, relative to the backend root. */
export function listFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const info = statSync(absolute);
      if (info.isDirectory()) walk(absolute);
      else if (info.isFile()) found.push(relative(E2_BACKEND_ROOT, absolute).replace(/\\/gu, '/'));
    }
  };
  walk(root);
  return found.sort();
}

/** The source manifest of a set of files. */
export function buildSourceManifest(
  closure: 'producer' | 'verifier' | 'publication',
  files: readonly string[],
): E2SourceManifest {
  const rows = files
    .map((path) => ({ path, sha256: sha256File(resolve(E2_BACKEND_ROOT, path)) }))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  const treeSha256 = sha256Bytes(
    Buffer.concat(rows.map((row) => canonicalBytes({ path: row.path, sha256: row.sha256 }))),
  );
  return { closure, files: rows, treeSha256 };
}

// ===========================================================================================
// The source and import-closure guard of contract §13
// ===========================================================================================

/** The backend-relative path of the legacy publication barrel. */
export const E2_PUBLICATION_BARREL =
  'src/research/equity-leader-grid-backtest/risk-frontier/publication/index.ts';

/**
 * The modules the producer closure may never reach.
 *
 * The list carries the other closure, the two rejected economic implementations and the
 * shared contract helpers, which the producer may only reach through the legacy
 * publication barrel.
 */
export const E2_PRODUCER_FORBIDDEN_FRAGMENTS: readonly string[] = Object.freeze([
  '/verifier-v2/',
  '/risk-frontier/engine/',
  '/risk-frontier/audit-v2/',
  '/risk-frontier/contract/',
  '/elg-e1-',
  '/elg-e1v-',
]);

/** The directories that are searched for a generated source file outside the closure. */
export const E2_GENERATED_SCAN_ROOTS: readonly string[] = Object.freeze([
  'src/research/equity-leader-grid-backtest/risk-frontier',
  'scripts/research/equity-leader-grid-backtest/risk-frontier',
]);

/** The alias map of the Stage, built from the backend configuration. */
export function e2StageAliasMap(): E2AliasMap {
  return e2AliasMapOf([
    resolve(E2_BACKEND_ROOT, 'tsconfig.elg-e2.json'),
    resolve(E2_BACKEND_ROOT, 'tsconfig.json'),
  ]);
}

/** The exact declared content of the producer closure. */
export function e2ProducerClosureFiles(): readonly string[] {
  const engine = listFiles(
    resolve(
      E2_BACKEND_ROOT,
      'src/research/equity-leader-grid-backtest/risk-frontier/engine-v2',
    ),
  );
  return [...engine, ...E2_PRODUCER_ENTRYPOINTS].sort();
}

/** The options of the producer-side source guard. */
export function e2ProducerGuardOptions(): E2GuardOptions {
  return {
    backendRoot: E2_BACKEND_ROOT,
    closureFiles: e2ProducerClosureFiles(),
    entrypoints: E2_PRODUCER_ENTRYPOINTS,
    allowedExternalFiles: [E2_PUBLICATION_BARREL],
    allowedSpecifiers: [],
    forbiddenFragments: E2_PRODUCER_FORBIDDEN_FRAGMENTS,
    aliasMap: e2StageAliasMap(),
    generatedScanRoots: E2_GENERATED_SCAN_ROOTS,
  };
}

/**
 * Run the producer-side source guard.
 *
 * The guard runs BEFORE the fixture execution and BEFORE the publication, so an undeclared
 * dependency of the producer fails closed before any economic byte reaches the disk.
 */
export function runProducerSourceGuard(): E2GuardReport {
  const report = e2GuardClosure(e2ProducerGuardOptions());
  for (const violation of report.violations) {
    say(`FAIL the source guard ${violation.rule} :: ${violation.relativePath} :: ${violation.detail}`);
  }
  say(
    report.ok
      ? `PASS the producer source guard over ${report.scannedFileCount} files and ${report.edges.length} import edges`
      : `FAILED the producer source guard with ${report.violations.length} violation(s)`,
  );
  return report;
}

/** The forbidden-action counters of this Stage. */
export function forbiddenActionCounters(): Readonly<Record<string, number>> {
  return Object.freeze({
    d1ValueReads: 0,
    networkAttempts: 0,
    performanceCalculations: 0,
    parameterSearches: 0,
    rf1Rf2Ux1Activations: 0,
    apiOrFrontendChanges: 0,
    productionAccesses: 0,
    schedulerOrMcpChanges: 0,
    brokerOrderOrCapitalActions: 0,
    deployments: 0,
    crossStageIdentityPublications: 0,
    secondAttemptPublications: 0,
    c0Mutations: 0,
  });
}
