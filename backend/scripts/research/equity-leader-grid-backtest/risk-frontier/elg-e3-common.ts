/**
 * ELG-E3 — the producer-side shared utilities of the Stage.
 *
 * This module belongs to the PRODUCER closure: the verifier and the test entrypoint never
 * import it. It holds the paths, the bound authority identities, the start assertion, the
 * transitive source manifests and the forbidden-action counters.
 *
 * The CODEX_FIX attempt owns its own work root and its own append-only attempt root. The rejected
 * E2 attempts are verified on every start: the E3 candidate never resumes, renames or
 * changes them.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  e3CanonicalBytes,
  e3CanonicalDigest,
  e3CanonicalJson,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.js';
import {
  E3_LIMITATIONS,
  E3_PERMISSIONS,
  E3_STAGE_ID,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/constants.js';

/** The backend root. */
export const E3_BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/** The repository root. */
export const E3_REPOSITORY_ROOT = resolve(E3_BACKEND_ROOT, '..');

/** The audit directory that holds the authority documents. */
export const E3_AUDIT_DIRECTORY = resolve(
  E3_REPOSITORY_ROOT,
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux',
);

/** The research root of the ELG program. */
export const E3_RESEARCH_ROOT = resolve(
  E3_BACKEND_ROOT,
  'data/research/equity-leader-grid-backtest',
);

/** The immutable E2 CODEX_FIX diagnostic fixtures of contract 92 §2. */
export const E3_DIAGNOSTIC_ROOT = resolve(
  E3_RESEARCH_ROOT,
  'runs/ELG-E2-LEDGER/CODEX_FIX/0f2d2a79894a326d3180d9c946f47070030ef6668ce6d9fadbffea8bdb38bea7/fixtures',
);

/** The disposable work container of the Stage. */
export const E3_WORK_CONTAINER = resolve(E3_RESEARCH_ROOT, 'work/ELG-E3');

/** The disposable work root of the authorized attempt. */
export const E3_ATTEMPT_WORK_ROOT = resolve(E3_WORK_CONTAINER, 'CODEX_FIX');

/** The append-only runs container. */
export const E3_RUNS_CONTAINER = resolve(E3_RESEARCH_ROOT, 'runs');

/** The append-only stage root of the Stage. */
export const E3_RUNS_STAGE_ROOT = resolve(E3_RUNS_CONTAINER, E3_STAGE_ID);

/** The workflow-defined Codex root-cause repair after the consumed R1. */
export const E3_ATTEMPT = 'CODEX_FIX';

/** The implementation owner of activation receipt 102. */
export const E3_IMPLEMENTATION_OWNER = 'Codex';

/** The next gate after this candidate. */
export const E3_NEXT_GATE = 'CODEX_ELG_E3_CODEX_FIX_FINAL_REVIEW';

/** The zero hash of the genesis predecessor. */
export const E3_ZERO_SHA256 = '0'.repeat(64);

/** The bound authority identities of contract 92 §2. */
export const E3_AUTHORITY: Readonly<Record<string, string>> = Object.freeze({
  '92_ELG_E3_ATOMIC_FILL_KERNEL_FROZEN_CONTRACT.md':
    '33ca827fab2aa835714f28cea87e2fdafbeb742f7ee1552c7fd400e9b87f765a',
  '93_ELG_E3_PREIMPLEMENTATION_MANIFEST.json':
    'de10d073a66bf87ba9196bf88bd8dcef8b2e81cccbda38ae1d869d81113e5014',
  '94_ELG_E3_C0_CLAUDECODE_PROMPT.md':
    '496bd8487b04570aaeaf08fd46d155824fd6da03c821cbb1352ba609b11eb239',
  '95_ELG_E3_C0_PRESTART_READ_ONLY_VALIDATION.md':
    'dd2d0d92efa7a93fbdbb437d8e0b4ad27b4bf81f4c51c7ec34b7e0c20ce7d630',
  '97_ELG_E3_C0_ACTIVATION_RECEIPT.md':
    '67ecdbfdcb8714615e0f7b6664b354bf12a5f97675d9a18613082169eee21e71',
  '98_ELG_E3_C0_CODEX_REVIEW.md':
    '274d7f1c7b6e0d508fa417c84cfe361775553302aab2e3c2507d0c090cd78ac8',
  '99_ELG_E3_R1_CLAUDECODE_PROMPT.md':
    'd7d78b8a5b5fcce928dd65992db5770c653608bb1717a20f2ceed621280f3ed3',
  '100_ELG_E3_R1_ACTIVATION_RECEIPT.md':
    '7c1064ad6edbb8566b716f16fec1090eeeb7ee0906347afdfe13e3afd3fa7f2b',
  '101_ELG_E3_R1_FINAL_REVIEW_AND_CODEX_FIX_DECISION.md':
    'cf90cb5eeb7be6cdf218bc54f2ee451bb169eadbc70b2b00c495005356a5afcf',
  '102_ELG_E3_CODEX_FIX_ACTIVATION_RECEIPT.md':
    'b5b8a86a2736d0fba3a3408721fe0ccca4ff526293b3b0801f6c3b46a7a1abba',
  '88_ELG_E3_ATOMIC_FILL_KERNEL_ROUTE_DECISION.md':
    'e1faa9a204f99b21323a52116e40110421aa5b8ecc95bb0fa86f0685ba195bbc',
  '89_ELG_E3_ATOMIC_FILL_KERNEL_DRAFT_CONTRACT.md':
    '542e43d8d5a295fe11b495ed443e63410ead289a45b074c08725105150eff6c2',
  '91_ELG_E3_CONTRACT_REALITY_CHECK_REPORT.md':
    '64b56967ed8b3c82b40e6f7c63d22ff3eebb928c32014b244a8733f13972c39e',
  '87_ELG_E2_CODEX_FIX_FINAL_REVIEW.md':
    '8309f416c24312bb0588ec1bb6fe6f776f4ac9599857266a37db111a2d479bff',
});

/** The twelve bound diagnostic fixture identities of contract 92 §2. */
export const E3_DIAGNOSTIC_HASHES: Readonly<Record<string, string>> = Object.freeze({
  'active-risk.json': '7d5796592abe72a381535b57f4b236905ee55f492f5ff1b406a6ab39ff58822b',
  'cash-competition.json': '6a1fb17143806c2656d990bd30c2959a6c34036dbef0367d1346efec9970ef94',
  'company-actions.json': 'bfb4685c4c81c3fac659fc93a66b84d97175f969330a70ec1f980a9d9bdf3eae',
  'execution-blocks.json': '2b0322545a3ef34d35e11aed36180727022fae7b254dbfc980af56ba30817951',
  'grid-d3-fill.json': '4e6a79afec32c50d08cf18b400f85e207819bff2444ed93b0ce1f6e65bca35c3',
  'grid-d4-fill.json': '84478944f005cf3ba7a0e32c39b4a25df8570bc3aafde4c01ada446d8c25933c',
  'malformed-facts.json': '04cbf13357f2d146c256a65d2dcd38f7a6b01a48efa6b1d5c320c4a4568bdcce',
  'parity-c4-base-off.json': 'b4144a9f9418260f2950f4e0c8b9df781cbee944b9bdcd2c57b4fc0f6108be16',
  'parity-r15-base-off.json': 'dc90fe42f2ec9fd275e8fdde41cad957cbd964f21f959676eced21d26f28cb33',
  'partial-fill.json': '216255ebe8235cc973258b257970188bd217b29eeb3f8d958f27533e7e53db57',
  'profit-stops.json': 'f035394d3539f49877209ed86ae49bfa19ea3f794c5c19153deac191f4a2a67c',
  'r15-gradual-rebuild.json': '709ad47bd882122a63d8ad4c49132fed80bb93d1faada97e4403d2a063a1163e',
});

/** The nine immutable legacy publication files of contract 92 §10. */
export const E3_PUBLICATION_HASHES: Readonly<Record<string, string>> = Object.freeze({
  'publication/fs-guard.ts': '98b2170965bc1bd67b6fb274100e8b03b31833f2e5b89fcf322ce004b0dba85b',
  'publication/hash.ts': 'd54d789b08341412ef7e28ad1856fd5fd53ed64bbf1efc692d20c2818002264f',
  'publication/index.ts': 'b0767c4e3f90a0af0d1c152d7e476fd6e98d70369382cd8b36297579109456a5',
  'publication/publish.ts': '7cea8c739b4a5654a48bf3a835a42db3f11cbf3f84cf49c4481c52d3b0794522',
  'publication/verify.ts': 'a744e380111376c14c5537ef4c583aae30359c042d2355850756a8ec227c863b',
  'publication/work-root.ts': '2193d157f731e17753ad626abfd7e9d47a909ff35cec66b8de0f13295c0e167c',
  'contract/canonical.ts': '44455e32eae854ae403b162297dd0941de8bd719708a91cd6f03340024317481',
  'contract/payload.ts': 'c8b176d143f9c1ab850d779bb432c6ff2c21fe44ea2ea97d3a098d7c98177d03',
  'contract/json-schema.ts': 'c9f2e3481e2c409e55849f0d0598eb06240eea07623cd24bb482aba28cdb06f2',
});

/** The read-only identities that the start assertion proves. */
export const E3_READ_ONLY_IDENTITIES: Readonly<Record<string, string>> = Object.freeze({
  'backend/package.json':
    '429cc5a88d39e8ce116ed8bf7bc25d1e4f7f6183e89bb113bd7c3364b543f521',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/trial-ledger.ts':
    '80a37ff947edd1575befde2bde717a5af0a3fbdaa70b8f25d8654f1153401f80',
  'backend/data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER/CODEX_FIX/0f2d2a79894a326d3180d9c946f47070030ef6668ce6d9fadbffea8bdb38bea7/contract/source-closures.json':
    'a917d009f9554296583806c586522b5352a28319ebd27851215acd02fa0b184f',
  'backend/data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER/CODEX_FIX/0f2d2a79894a326d3180d9c946f47070030ef6668ce6d9fadbffea8bdb38bea7/fixtures/fixture-manifest.json':
    '8da592f2fa2625e84fa8ffe334138c6b1ae187163ac1237c0551fbb23f19f695',
});

/** The immutable C0 attempt of this stage, which CODEX_FIX must never change. */
export const E3_REJECTED_C0_ATTEMPT: Readonly<{
  readonly tree: string;
  readonly sums: string;
  readonly seal: string;
  readonly reservation: string;
}> = Object.freeze({
  tree: '421e2a11ece6a9a31ed2278675823a1740560ac59b588a04bdeaa556d8169ee0',
  sums: 'abc658a7a971fe02f48359a1a7604f083373f57930895bd67605e15ae3984f5e',
  seal: '01420f0a64ada880c2d6363bad9d982e3aee9c9d82b6c9d76ce1b08a7ab67df6',
  reservation: '539c1004732f9ae094ad2fa4a55d50da8ebdee4dba8575eae6a7e57026e873d0',
});

/** The immutable R1 attempt of this stage, which CODEX_FIX must never change. */
export const E3_REJECTED_R1_ATTEMPT = Object.freeze({
  tree: 'bd3eb595a731acc4f09729a3e5d4a75cfffd09852a852ed735c6251c1821b74f',
  sums: 'a23bf03df603162ff0b6b1db302eded0d975709eeb47a3bf80b0e7fc24b89964',
  seal: 'bf05f32ce103bdbcc3345202081b472e0dffb93f6508969684753cdd8a94a849',
  reservation: 'c0c7da2b905978237dc49955c63f19ec1784add6ade158e806f358bd2cc2cc9c',
});

/** The immutable E2 attempt roots that must never change. */
export const E3_REJECTED_E2_ROOTS: readonly { readonly tree: string; readonly sums: string; readonly seal: string }[] =
  Object.freeze([
    {
      tree: '83b18bc4336fc497843e1f8005ae7cc9896e02dd81fa278d1bb71b86b3d78b82',
      sums: '5c36d1500adbe7fbb1cacb19b0f18eb4dd5e2f687802bd48bc16b97bbb5c48f2',
      seal: 'd8d8f55a4137db893b0bf10fd719d79049f860c8f59e78921357d37b768a6b75',
    },
    {
      tree: '3dc9db46bfc40c6f7465213c21c7b589c0ef90e8bd4dd92a5f8a537d31366a56',
      sums: '03eca01ab677e5f6b56be73f6b3c29300d02bbe58d07398f0b820fefee47c2ac',
      seal: '37585f385f8c45efa85cbda1b9722d3dd43b670e61d34fa010b8614184c55ee7',
    },
    {
      tree: '0f2d2a79894a326d3180d9c946f47070030ef6668ce6d9fadbffea8bdb38bea7',
      sums: 'e5d5f16dd2c1a95beab8283f73c85d9c6c2f7572621c6ddb5d998721f35051b8',
      seal: '2cf7a8e4345ef60d7a04f9563fcf314f698f15de91594398ab6a7cc8a6fb70e6',
    },
  ]);

/** Print one line of the command log. */
export function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** The SHA-256 of the bytes of a file. */
export function e3Sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The SHA-256 of a byte buffer. */
export function e3Sha256Bytes(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The SHA-256 of a text. */
export function e3Sha256Text(text: string): string {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

/** The recursive list of the files of one directory, relative to the backend root. */
export function e3ListFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const info = statSync(absolute);
      if (info.isDirectory()) walk(absolute);
      else if (info.isFile()) {
        found.push(relative(E3_BACKEND_ROOT, absolute).replace(/\\/gu, '/'));
      }
    }
  };
  walk(root);
  return found.sort();
}

/** The source manifest of one closure. */
export interface E3SourceManifest {
  readonly closure: 'shared' | 'producer' | 'verifier' | 'publication';
  readonly files: readonly { readonly path: string; readonly sha256: string }[];
  readonly treeSha256: string;
}

/** The source manifest of a set of files. */
export function e3BuildSourceManifest(
  closure: 'shared' | 'producer' | 'verifier' | 'publication',
  files: readonly string[],
): E3SourceManifest {
  const rows = files
    .map((path) => ({ path, sha256: e3Sha256File(resolve(E3_BACKEND_ROOT, path)) }))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  const treeSha256 = e3Sha256Bytes(
    Buffer.concat(rows.map((row) => e3CanonicalBytes({ path: row.path, sha256: row.sha256 }))),
  );
  return { closure, files: rows, treeSha256 };
}

/** The shared closure files. */
export function e3SharedClosureFiles(): readonly string[] {
  return e3ListFiles(
    resolve(
      E3_BACKEND_ROOT,
      'src/research/equity-leader-grid-backtest/risk-frontier/shared-v3',
    ),
  );
}

/** The producer closure files. */
export function e3ProducerClosureFiles(): readonly string[] {
  const engine = e3ListFiles(
    resolve(
      E3_BACKEND_ROOT,
      'src/research/equity-leader-grid-backtest/risk-frontier/engine-v3',
    ),
  );
  return [...engine, ...E3_PRODUCER_ENTRYPOINTS].sort();
}

/** The verifier closure files. */
export function e3VerifierClosureFiles(): readonly string[] {
  const verifier = e3ListFiles(
    resolve(
      E3_BACKEND_ROOT,
      'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3',
    ),
  );
  return [...verifier, ...E3_VERIFIER_ENTRYPOINTS].sort();
}

/** The publication closure files. */
export function e3PublicationClosureFiles(): readonly string[] {
  return Object.keys(E3_PUBLICATION_HASHES)
    .map((name) => `src/research/equity-leader-grid-backtest/risk-frontier/${name}`)
    .sort();
}

/** The producer CLI entrypoints of the Stage. */
export const E3_PRODUCER_ENTRYPOINTS: readonly string[] = Object.freeze([
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-common.ts',
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-run.ts',
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-package.ts',
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-gate.ts',
]);

/** The verifier and test entrypoints of the Stage. */
export const E3_VERIFIER_ENTRYPOINTS: readonly string[] = Object.freeze([
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-tests.ts',
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-verify.ts',
]);

/** The prohibited import fragments of the Stage. */
export const E3_PROHIBITED_FRAGMENTS: readonly string[] = Object.freeze([
  '/engine-v2/',
  '/verifier-v2/',
  '/risk-frontier/engine/',
  '/risk-frontier/audit-v2/',
  '/risk-frontier/contract/',
  '/elg-e1-',
  '/elg-e1v-',
  '/elg-e2-',
]);

/** One start-assertion check. */
export interface E3StartCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The result of the start assertion. */
export interface E3StartAssertion {
  readonly ok: boolean;
  readonly checks: readonly E3StartCheck[];
  readonly drifted: readonly string[];
}

/**
 * The start assertion of the Stage.
 *
 * It fails closed on any authority drift, on any read-only identity drift, on a stale owner
 * or on an existing attempt reservation. It never writes a byte.
 */
export function e3RunStartAssertion(): E3StartAssertion {
  const checks: E3StartCheck[] = [];
  const drifted: string[] = [];
  const add = (checkId: string, name: string, ok: boolean, detail: string): void => {
    checks.push({ checkId, name, ok, detail });
    if (!ok) drifted.push(checkId);
  };
  for (const [name, expected] of Object.entries(E3_AUTHORITY)) {
    const path = resolve(E3_AUDIT_DIRECTORY, name);
    if (!existsSync(path)) {
      add('E3-SA-01', `the authority document ${name} is bound`, false, 'the document is missing');
      continue;
    }
    const observed = e3Sha256File(path);
    add(
      'E3-SA-01',
      `the authority document ${name} is bound`,
      observed === expected,
      observed === expected ? `${name} carries ${observed}` : `${name} carries ${observed} instead of ${expected}`,
    );
  }
  for (const [name, expected] of Object.entries(E3_DIAGNOSTIC_HASHES)) {
    const path = resolve(E3_DIAGNOSTIC_ROOT, name);
    if (!existsSync(path)) {
      add('E3-SA-02', `the diagnostic fixture ${name} is bound`, false, 'the file is missing');
      continue;
    }
    const observed = e3Sha256File(path);
    add(
      'E3-SA-02',
      `the diagnostic fixture ${name} is bound`,
      observed === expected,
      observed === expected ? `${name} carries ${observed}` : `${name} carries ${observed} instead of ${expected}`,
    );
  }
  for (const [name, expected] of Object.entries(E3_PUBLICATION_HASHES)) {
    const path = resolve(
      E3_BACKEND_ROOT,
      'src/research/equity-leader-grid-backtest/risk-frontier',
      name,
    );
    if (!existsSync(path)) {
      add('E3-SA-03', `the publication file ${name} is bound`, false, 'the file is missing');
      continue;
    }
    const observed = e3Sha256File(path);
    add(
      'E3-SA-03',
      `the publication file ${name} is bound`,
      observed === expected,
      observed === expected ? `${name} carries ${observed}` : `${name} carries ${observed} instead of ${expected}`,
    );
  }
  for (const [name, expected] of Object.entries(E3_READ_ONLY_IDENTITIES)) {
    const path = resolve(E3_REPOSITORY_ROOT, name);
    if (!existsSync(path)) {
      add('E3-SA-04', `the read-only identity ${name} is bound`, false, 'the file is missing');
      continue;
    }
    const observed = e3Sha256File(path);
    add(
      'E3-SA-04',
      `the read-only identity ${name} is bound`,
      observed === expected,
      observed === expected ? `${name} carries ${observed}` : `${name} carries ${observed} instead of ${expected}`,
    );
  }
  for (const root of E3_REJECTED_E2_ROOTS) {
    const base = resolve(E3_RUNS_CONTAINER, 'ELG-E2-LEDGER');
    const candidate = [
      resolve(base, 'C0', root.tree),
      resolve(base, 'R1', root.tree),
      resolve(base, 'CODEX_FIX', root.tree),
    ].find((directory) => existsSync(directory));
    if (candidate === undefined) {
      add('E3-SA-05', `the rejected E2 attempt ${root.tree} is untouched`, false, 'the attempt root is missing');
      continue;
    }
    const sumsPath = resolve(candidate, 'SHA256SUMS');
    const sealPath = resolve(candidate, 'candidate-seal.json');
    const sumsOk = existsSync(sumsPath) && e3Sha256File(sumsPath) === root.sums;
    const sealOk = existsSync(sealPath) && e3Sha256File(sealPath) === root.seal;
    add(
      'E3-SA-05',
      `the rejected E2 attempt ${root.tree} is untouched`,
      sumsOk && sealOk,
      sumsOk && sealOk
        ? 'the sums and the seal are unchanged'
        : 'the sums or the seal of the rejected attempt changed',
    );
  }
  const c0Base = resolve(E3_RUNS_STAGE_ROOT, 'C0', E3_REJECTED_C0_ATTEMPT.tree);
  const c0SumsPath = resolve(c0Base, 'SHA256SUMS');
  const c0SealPath = resolve(c0Base, 'candidate-seal.json');
  const c0ReservationPath = resolve(
    E3_RUNS_STAGE_ROOT,
    'C0',
    'ATTEMPT_RESERVATION.json',
  );
  const c0Ok =
    existsSync(c0SumsPath) &&
    existsSync(c0SealPath) &&
    existsSync(c0ReservationPath) &&
    e3Sha256File(c0SumsPath) === E3_REJECTED_C0_ATTEMPT.sums &&
    e3Sha256File(c0SealPath) === E3_REJECTED_C0_ATTEMPT.seal &&
    e3Sha256File(c0ReservationPath) === E3_REJECTED_C0_ATTEMPT.reservation;
  add(
    'E3-SA-07',
    'the consumed C0 attempt of this stage is byte identical',
    c0Ok,
    c0Ok
      ? 'the C0 sums, seal and reservation are unchanged'
      : 'the C0 sums, seal or reservation changed',
  );
  const r1Base = resolve(E3_RUNS_STAGE_ROOT, 'R1', E3_REJECTED_R1_ATTEMPT.tree);
  const r1SumsPath = resolve(r1Base, 'SHA256SUMS');
  const r1SealPath = resolve(r1Base, 'candidate-seal.json');
  const r1ReservationPath = resolve(E3_RUNS_STAGE_ROOT, 'R1', 'ATTEMPT_RESERVATION.json');
  const r1Ok =
    existsSync(r1SumsPath) &&
    existsSync(r1SealPath) &&
    existsSync(r1ReservationPath) &&
    e3Sha256File(r1SumsPath) === E3_REJECTED_R1_ATTEMPT.sums &&
    e3Sha256File(r1SealPath) === E3_REJECTED_R1_ATTEMPT.seal &&
    e3Sha256File(r1ReservationPath) === E3_REJECTED_R1_ATTEMPT.reservation;
  add(
    'E3-SA-08',
    'the consumed R1 attempt of this stage is byte identical',
    r1Ok,
    r1Ok
      ? 'the R1 sums, seal and reservation are unchanged'
      : 'the R1 sums, seal or reservation changed',
  );
  const attemptRoot = resolve(E3_RUNS_STAGE_ROOT, E3_ATTEMPT);
  add(
    'E3-SA-06',
    'the CODEX_FIX attempt root is fresh',
    !existsSync(attemptRoot),
    existsSync(attemptRoot) ? `${attemptRoot} already exists` : `${attemptRoot} does not exist`,
  );
  return { ok: drifted.length === 0, checks, drifted };
}

/** The forbidden-action counters of this Stage. */
export function e3ForbiddenActionCounters(): Readonly<Record<string, number>> {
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
    packageJsonMutations: 0,
    e2SourceMutations: 0,
    earlierRunRootMutations: 0,
    secondAttemptPublications: 0,
  });
}

/** The limitations of every E3 artifact. */
export function e3Limitations(): readonly string[] {
  return E3_LIMITATIONS;
}

/** The permissions of every E3 artifact. */
export function e3Permissions(): Readonly<Record<string, boolean>> {
  return E3_PERMISSIONS;
}

/** The canonical JSON of one value. */
export function e3Json(value: unknown): string {
  return e3CanonicalJson(value);
}

/** The canonical digest of one value. */
export function e3Digest(value: unknown): string {
  return e3CanonicalDigest(value);
}
