/**
 * Retrospective B — the sealed-package verifier.
 *
 * PRIVATE PORT of the accepted daily-control V2 `verify.ts`
 * (sha256 09fc756a5ed280c7b5d663fec6f0fe2eaa7e42b5e3918c46386d01f99a089977).
 * The origin SHA is preserved in this header and the per-file delta is listed in the
 * candidate report.
 *
 * The verifier runs in a NEW process and reads ONLY the sealed files. It never trusts
 * `report.ok`, `independent-report.ok` or any self-reported boolean: it recomputes the
 * file set, the hashes, the manifest, the profit closure and the expected session sets
 * from the persisted bytes themselves.
 *
 * It rejects:
 *   - a missing or an extra file (the exact-set rule);
 *   - a path that escapes the package root;
 *   - a file whose hash differs from SHA256SUMS or from the manifest;
 *   - a manifest whose root hash was re-signed over a changed payload;
 *   - a `economicReady` that was re-signed to true;
 *   - an empty arm set, a missing session date or a missing action;
 *   - a share-tax metric that was upgraded from the explicit null to a real zero.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  RETROSPECTIVE_B_ATTEMPT,
  RETROSPECTIVE_B_BOUND_HASHES,
  RETROSPECTIVE_B_MODE,
  ARC1_R15_CONFIG,
  ARC1_C4_CONFIG,
  ArmVerificationResult,
  ScenarioPackageKind,
  canonicalJson,
  canonicalSha256,
  sha256Text,
  retrospectivePolicyCanonicalText,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/contracts.js';
import { auditShareCandidate, PersistedShareArm, PersistedShareSession, PersistedShareDecision } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/independent-audit.js';
import {
  admitRetrospectiveRealProjection,
  verifySealedArmPackage,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/admission.js';
import { REQUIRED_PACKAGE_FILES, buildEveryFixture, serializeShareDataset, SELF_FILES, selfHashes, fieldSourceMap } from './fixtures.js';

export interface VerifyFinding {
  readonly id: string;
  readonly detail: string;
  readonly locator: string;
}

export interface VerifyResult {
  readonly ok: boolean;
  readonly packageRoot: string;
  readonly checks: number;
  readonly findings: readonly VerifyFinding[];
  readonly manifestSha256: string | null;
  readonly rootSha256: string | null;
  readonly recomputed: {
    readonly armIds: readonly string[];
    readonly sessionCount: number;
    readonly decisionCount: number;
    readonly fillCount: number;
    readonly closureResidualFen: number | null;
  } | null;
  /** The machine-readable verification result that the next arm binds. */
  readonly verification?: ArmVerificationResult;
}

interface ManifestFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

interface Manifest {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly profileId: string;
  readonly mode: string;
  readonly files: readonly ManifestFile[];
  readonly rootSha256: string;
}

function listFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const absolute = path.join(directory, entry.name);
      const relative = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        found.push(relative);
        continue;
      }
      if (entry.isDirectory()) {
        walk(absolute, relative);
        continue;
      }
      found.push(relative);
    }
  };
  walk(root, '');
  return found.sort();
}

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

/** Read one JSON file; an unreadable or malformed file is a finding, never a crash. */
function readJsonSafe<T>(filePath: string, findings: VerifyFinding[], locator: string): T | null {
  try {
    return readJson<T>(filePath);
  } catch (error) {
    findings.push({ id: 'V.JSON', detail: `the file ${locator} is not valid JSON (${error instanceof Error ? error.message : String(error)})`, locator });
    return null;
  }
}

/** Verify one sealed package. */
function verifyPackageUnchecked(packageRoot: string): VerifyResult {
  const findings: VerifyFinding[] = [];
  let checks = 0;
  if (!fs.existsSync(packageRoot)) {
    return { ok: false, packageRoot, checks: 0, findings: [{ id: 'V.ROOT', detail: 'the package root does not exist', locator: packageRoot }], manifestSha256: null, rootSha256: null, recomputed: null };
  }
  if (fs.lstatSync(packageRoot).isSymbolicLink() || !fs.lstatSync(packageRoot).isDirectory()) {
    return { ok: false, packageRoot, checks: 1, findings: [{ id: 'V.PATH', detail: 'the package root must be a real directory', locator: packageRoot }], manifestSha256: null, rootSha256: null, recomputed: null };
  }
  const actual = listFiles(packageRoot);
  const expected = [...REQUIRED_PACKAGE_FILES].sort();
  checks += 1;
  const extra = actual.filter((file) => !expected.includes(file));
  const missing = expected.filter((file) => !actual.includes(file));
  if (extra.length > 0) {
    findings.push({ id: 'V.FILE_SET', detail: `the package carries ${extra.length} unexpected file(s): ${extra.join(',')}`, locator: packageRoot });
  }
  if (missing.length > 0) {
    findings.push({ id: 'V.FILE_SET', detail: `the package is missing ${missing.length} file(s): ${missing.join(',')}`, locator: packageRoot });
  }
  for (const file of actual) {
    const absolute = path.join(packageRoot, file);
    const resolved = path.resolve(absolute);
    if (!resolved.startsWith(`${path.resolve(packageRoot)}${path.sep}`)) {
      findings.push({ id: 'V.PATH', detail: `the file ${file} escapes the package root`, locator: file });
    }
    if (fs.lstatSync(absolute).isSymbolicLink()) {
      findings.push({ id: 'V.PATH', detail: `the file ${file} is a symbolic link`, locator: file });
    }
  }
  if (findings.length > 0) return { ok: false, packageRoot, checks, findings, manifestSha256: null, rootSha256: null, recomputed: null };

  let manifestSha256: string | null = null;
  let rootSha256: string | null = null;
  if (fs.existsSync(path.join(packageRoot, 'manifest.json'))) {
    const manifestText = fs.readFileSync(path.join(packageRoot, 'manifest.json'), 'utf8');
    manifestSha256 = sha256Text(manifestText);
    const manifest = readJsonSafe<Manifest>(path.join(packageRoot, 'manifest.json'), findings, 'manifest.json');
    if (manifest === null || !Array.isArray(manifest.files)) {
      findings.push({ id: 'V.MANIFEST', detail: 'manifest files must be an array', locator: 'manifest.json' });
      return { ok: false, packageRoot, checks, findings, manifestSha256, rootSha256, recomputed: null };
    }
    rootSha256 = manifest.rootSha256;
    checks += 1;
    if (manifest.stageId !== 'LEADER-RETROSPECTIVE-B-20261115') {
      findings.push({ id: 'V.MANIFEST', detail: `the stage id of the manifest is ${manifest.stageId}`, locator: 'manifest.json' });
    }
    if (manifest.attempt !== RETROSPECTIVE_B_ATTEMPT) {
      findings.push({ id: 'V.MANIFEST', detail: `the attempt of the manifest is ${manifest.attempt}`, locator: 'manifest.json' });
    }
    if (manifest.mode !== RETROSPECTIVE_B_MODE) {
      findings.push({ id: 'V.MANIFEST', detail: `the mode of the manifest is ${manifest.mode}`, locator: 'manifest.json' });
    }
    const declared = manifest.files.map((file) => file.path).sort();
    checks += 1;
    if (canonicalJson(declared) !== canonicalJson(expected.filter((file) => file !== 'manifest.json' && file !== 'SHA256SUMS'))) {
      findings.push({ id: 'V.MANIFEST', detail: `the manifest declares ${declared.join(',')}`, locator: 'manifest.json' });
    }
    for (const file of manifest.files) {
      if (typeof file.path !== 'string' || !expected.includes(file.path) || file.path === 'manifest.json' || file.path === 'SHA256SUMS') {
        findings.push({ id: 'V.PATH', detail: 'an untrusted manifest path is refused before reading it', locator: String(file.path) });
        continue;
      }
      const absolute = path.join(packageRoot, file.path);
      if (!fs.existsSync(absolute)) {
        findings.push({ id: 'V.MANIFEST', detail: `the manifest declares the missing file ${file.path}`, locator: file.path });
        continue;
      }
      const bytes = fs.statSync(absolute).size;
      const digest = sha256Text(fs.readFileSync(absolute, 'utf8'));
      checks += 1;
      if (bytes !== file.bytes || digest !== file.sha256) {
        findings.push({ id: 'V.MANIFEST', detail: `the file ${file.path} does not match the manifest`, locator: file.path });
      }
    }
    checks += 1;
    const recomputedRoot = canonicalSha256(manifest.files
      .slice()
      .sort((left, right) => left.path.localeCompare(right.path))
      .map((file) => ({ path: file.path, sha256: file.sha256 })));
    if (recomputedRoot !== manifest.rootSha256) {
      findings.push({ id: 'V.MANIFEST', detail: 'the root hash of the manifest was re-signed over a changed payload', locator: 'manifest.json' });
    }
  }

  if (fs.existsSync(path.join(packageRoot, 'SHA256SUMS'))) {
    const sums = fs.readFileSync(path.join(packageRoot, 'SHA256SUMS'), 'utf8').split('\n').filter((line) => line.trim().length > 0);
    const sumPaths: string[] = [];
    for (const line of sums) {
      const parts = line.split(/\s+/);
      const digest = parts[0];
      const relative = parts[1];
      if (!/^[a-f0-9]{64}$/.test(digest ?? '') || !relative || parts.length !== 2) {
        findings.push({ id: 'V.SUMS', detail: `the malformed checksum line ${line}`, locator: 'SHA256SUMS' });
        continue;
      }
      if (!expected.includes(relative) || relative === 'SHA256SUMS') {
        findings.push({ id: 'V.PATH', detail: 'an untrusted checksum path is refused before reading it', locator: relative });
        continue;
      }
      sumPaths.push(relative);
      const absolute = path.join(packageRoot, relative);
      if (!fs.existsSync(absolute)) {
        findings.push({ id: 'V.SUMS', detail: `the checksum line refers to the missing file ${relative}`, locator: 'SHA256SUMS' });
        continue;
      }
      checks += 1;
      if (sha256Text(fs.readFileSync(absolute, 'utf8')) !== digest) {
        findings.push({ id: 'V.SUMS', detail: `the file ${relative} does not match its checksum`, locator: relative });
      }
    }
    checks += 1;
    if (canonicalJson(sumPaths.sort()) !== canonicalJson(expected.filter((file) => file !== 'SHA256SUMS'))) {
      findings.push({ id: 'V.SUMS', detail: 'checksum paths must cover each expected file exactly once', locator: 'SHA256SUMS' });
    }
  }

  if (findings.length > 0) return { ok: false, packageRoot, checks, findings, manifestSha256, rootSha256, recomputed: null };
  const json = <T>(name: string): T => readJson<T>(path.join(packageRoot, name));
  const equal = (expectedValue: unknown, actualValue: unknown, locator: string) => {
    checks += 1;
    if (canonicalJson(expectedValue) !== canonicalJson(actualValue)) findings.push({ id: 'V.SEMANTIC', detail: `trusted expectation differs at ${locator}`, locator });
  };
  const fixtures = buildEveryFixture();
  const configs = [ARC1_R15_CONFIG, ARC1_C4_CONFIG];
  const datasets = fixtures.map((fixture) => serializeShareDataset(fixture.dataset));
  equal({ ...datasets[0], fixtures: datasets }, json('inputs.json'), 'inputs.json');
  equal(JSON.parse(retrospectivePolicyCanonicalText()), json('policy.json'), 'policy.json');
  const config = json<{ attempt: string; boundHashes: unknown; armConfigHashes: unknown; selfFiles: string[]; selfHashes: Record<string,string>; qualification: unknown; budget: { realEconomicProducerInvocations: number } }>('config.json');
  equal(RETROSPECTIVE_B_ATTEMPT, config.attempt, 'config.attempt');
  equal(RETROSPECTIVE_B_BOUND_HASHES, config.boundHashes, 'config.boundHashes');
  equal(Object.fromEntries(configs.map((arm) => [arm.id, canonicalSha256(arm)])), config.armConfigHashes, 'config.armConfigHashes');
  equal({ formalReady: false, economicReady: false, historicalPIT: false, alphaQualified: false,
    productionReady: false, syntheticOnly: true, retrospectiveScenarioOnly: true }, config.qualification, 'config.qualification');
  equal(0, config.budget.realEconomicProducerInvocations, 'config.budget.realEconomicProducerInvocations');
  const hashes = selfHashes();
  equal(SELF_FILES, config.selfFiles, 'config.selfFiles');
  equal(hashes, config.selfHashes, 'config.selfHashes');
  const source = json<{ files: {path:string;sha256:string}[]; sources: Record<string,string> }>('source/sources.json');
  equal(SELF_FILES.map((relative) => ({ path: relative, sha256: hashes[relative] })), source.files, 'source.files');
  equal([...SELF_FILES].sort(), Object.keys(source.sources).sort(), 'source.snapshotKeys');
  for (const relative of SELF_FILES) equal(hashes[relative], sha256Text(source.sources[relative]), `source.${relative}`);
  const catalogue = json<{ catalogue: { fieldSourceMap: unknown; fixtures: { fixtureId:string; dataset: unknown; expectation: unknown; generator: unknown }[] }; sourceSnapshots: Record<string,string> }>('fixture-catalogue.json');
  equal(source.sources, catalogue.sourceSnapshots, 'catalogue.sourceSnapshots');
  equal(fieldSourceMap(), catalogue.catalogue.fieldSourceMap, 'catalogue.fieldSourceMap');
  equal(catalogue.catalogue, json('field-source-map.json'), 'field-source-map.json');
  equal(fixtures.map((fixture) => fixture.spec.fixtureId), catalogue.catalogue.fixtures.map((fixture) => fixture.fixtureId), 'catalogue.fixtureIds');
  for (const fixture of fixtures) {
    const entry = catalogue.catalogue.fixtures.find((row) => row.fixtureId === fixture.spec.fixtureId);
    equal(serializeShareDataset(fixture.dataset), entry?.dataset, `catalogue.${fixture.spec.fixtureId}.dataset`);
    equal(fixture.expectation, entry?.expectation, `catalogue.${fixture.spec.fixtureId}.expectation`);
    equal(fixture.generator, entry?.generator, `catalogue.${fixture.spec.fixtureId}.generator`);
  }
  const readLines = <T>(name: string): T[] => fs.readFileSync(path.join(packageRoot, name), 'utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line) as T);
  const sessions = readLines<PersistedShareSession>('sessions.jsonl');
  const decisions = readLines<PersistedShareDecision>('decisions.jsonl');
  const finalStates = json<{ arms: PersistedShareArm['finalState'][] }>('final-state.json').arms;
  type ReportRecord = PersistedShareArm['report'] & { fixtureId: string; status: string; failure: unknown };
  const report = json<{ arms: ReportRecord[]; realEconomicProducerInvocations: number; status: string; failure: unknown }>('report.json');
  equal(0, report.realEconomicProducerInvocations, 'report.realEconomicProducerInvocations');
  equal('COMPLETED', report.status, 'report.status'); equal(null, report.failure, 'report.failure');
  const expectedArmKeys = fixtures.flatMap((fixture) => configs.map((arm) => `${fixture.spec.fixtureId}|${arm.id}`));
  const keyOf = (row: {fixtureId: string; armId: string}) => `${row.fixtureId}|${row.armId}`;
  equal(expectedArmKeys, finalStates.map(keyOf), 'final-state.armKeys');
  equal(expectedArmKeys, report.arms.map(keyOf), 'report.armKeys');
  const expectedSessionKeys = fixtures.flatMap((fixture) => configs.flatMap((arm) => fixture.expectation.sessionDates.map((date) => `${fixture.spec.fixtureId}|${arm.id}|${date}`)));
  equal(expectedSessionKeys, sessions.map((row) => `${keyOf(row)}|${row.date}`), 'sessions.exactKeys');
  const expectedDecisionKeys = fixtures.flatMap((fixture) => configs.flatMap((arm) => fixture.expectation.decisionDates.map((date) => `${fixture.spec.fixtureId}|${arm.id}|${date}`)));
  equal(expectedDecisionKeys, decisions.map((row) => `${keyOf(row)}|${row.decisionDate}`), 'decisions.exactKeys');
  // The share tax of the retrospective mode is ALWAYS the explicit null with its
  // excluded reason: a package that claims a real zero tax is rejected.
  checks += 1;
  for (const arm of report.arms) {
    if (arm.shareTaxActualFen !== null || typeof arm.shareTaxExcludedReason !== 'string') {
      findings.push({ id: 'V.SHARE_TAX', detail: `the arm ${arm.armId} of ${arm.fixtureId} does not carry the explicit null share-tax metric`, locator: `${keyOf(arm)}` });
    }
  }
  if (findings.length > 0) return { ok: false, packageRoot, checks, findings, manifestSha256, rootSha256, recomputed: null };
  const independent = [];
  for (const fixture of fixtures) {
    const arms: PersistedShareArm[] = configs.map((arm) => {
      const key = `${fixture.spec.fixtureId}|${arm.id}`;
      const record = report.arms.find((row) => keyOf(row) === key);
      if (!record) throw new Error(`missing report ${key}`);
      const { fixtureId: _fixtureId, status, failure, ...economics } = record;
      equal('COMPLETED', status, `${key}.status`); equal(null, failure, `${key}.failure`);
      return { armId: arm.id, fixtureId: fixture.spec.fixtureId,
        sessions: sessions.filter((row) => keyOf(row) === key), decisions: decisions.filter((row) => keyOf(row) === key),
        finalState: finalStates.find((row) => keyOf(row) === key)!, report: economics };
    });
    const audit = auditShareCandidate({ dataset: fixture.dataset, arms, expectedArmIds: configs.map((arm) => arm.id), expectations: [fixture.expectation] }, configs);
    independent.push(audit); checks += audit.checks;
    if (!audit.ok) for (const finding of audit.findings.slice(0, 20)) findings.push({ id: `V.${finding.id}`, detail: finding.detail, locator: finding.locator });
  }
  equal({ ok: true, arms: independent }, json('independent-report.json'), 'independent-report.json');
  const realAdmission = admitRetrospectiveRealProjection({ repoRoot: '/repo',
    inputManifestPath: '/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1078_RETROSPECTIVE_B_PINNED_INPUTS.json',
    sealedFactRoot: '/repo/backend/data/research/equity-leader-grid-backtest/accepted/LEADER-FACT-CLOSURE-20261114/CODEX_AUDIT/64d44c5a94afb78a205fca40a30e52838db1bfc784de58c5c237a737c0353749' });
  equal(realAdmission, json('real-admission.json'), 'real-admission.json');
  return { ok: findings.length === 0, packageRoot, checks, findings, manifestSha256, rootSha256,
    recomputed: { armIds: finalStates.map((row) => row.armId), sessionCount: sessions.length, decisionCount: decisions.length,
      fillCount: sessions.reduce((sum, row) => sum + row.fills.length, 0), closureResidualFen: findings.length === 0 ? 0 : null } };
}

/** Malformed evidence is a rejection, never an uncaught verifier success/crash. */
export function verifyPackage(packageRoot: string): VerifyResult {
  try { return verifyPackageUnchecked(packageRoot); } catch (error) {
    return { ok: false, packageRoot, checks: 0,
      findings: [{ id: 'V.INPUT_REFUSED', detail: error instanceof Error ? error.message : String(error), locator: packageRoot }],
      manifestSha256: null, rootSha256: null, recomputed: null };
  }
}

export interface VerifyOptions {
  /**
   * The INDEPENDENT pin of the manifest.
   *
   * It is REQUIRED: the verifier never learns the pin from the package under
   * verification (R1 IR06). A package without an external pin is refused.
   */
  readonly expectedManifestSha256: string;
  readonly kind: ScenarioPackageKind;
  readonly armIds: readonly string[];
}

/**
 * Verify one sealed package of an explicit kind against an INDEPENDENT manifest pin.
 *
 * The ONE_ARM and DUAL_ARM kinds are verified by the engine's independent verifier,
 * which recomputes the dataset, the policy and the source-set identities from the
 * payload and re-runs the independent accounting oracle.
 */
export function verifyPackageOfKind(packageRoot: string, options: VerifyOptions): VerifyResult {
  if (options.kind === 'SYNTHETIC_CATALOGUE') {
    const catalogue = verifyPackage(packageRoot);
    const manifestText = (() => {
      try { return sha256Text(require('node:fs').readFileSync(`${packageRoot}/manifest.json`, 'utf8')); }
      catch { return null; }
    })();
    if (manifestText !== options.expectedManifestSha256) {
      return {
        ...catalogue,
        ok: false,
        findings: [...catalogue.findings, { id: 'V.MANIFEST_PIN',
          detail: `the manifest sha256 ${manifestText ?? 'absent'} is not the independently pinned ${options.expectedManifestSha256}`, locator: 'manifest.json' }],
      };
    }
    return catalogue;
  }
  const result: ArmVerificationResult = verifySealedArmPackage({
    packageRoot,
    expectedManifestSha256: options.expectedManifestSha256,
    expectedPackageKind: options.kind,
    expectedArmIds: options.armIds,
  });
  return {
    ok: result.ok,
    packageRoot,
    checks: result.checks,
    findings: result.findings.map((finding) => ({ id: finding.id, detail: finding.detail, locator: finding.locator })),
    manifestSha256: result.manifestSha256,
    rootSha256: result.rootSha256,
    recomputed: {
      armIds: result.armId.split('+').filter((entry) => entry.length > 0),
      sessionCount: 0,
      decisionCount: 0,
      fillCount: 0,
      closureResidualFen: result.ok ? 0 : null,
    },
    verification: result,
  };
}

function option(argv: readonly string[], name: string): string | null {
  const index = argv.indexOf(name);
  return index >= 0 && index + 1 < argv.length ? argv[index + 1] : null;
}

function main(): number {
  const argv = process.argv.slice(2);
  const packageRoot = option(argv, '--package');
  const pin = option(argv, '--expect-manifest-sha256');
  const kind = (option(argv, '--kind') ?? 'ONE_ARM') as ScenarioPackageKind;
  const arm = option(argv, '--arm');
  const out = option(argv, '--out');
  if (packageRoot === null || pin === null) {
    process.stdout.write('usage: verify.js --package DIR --expect-manifest-sha256 SHA [--kind ONE_ARM|DUAL_ARM|SYNTHETIC_CATALOGUE] [--arm ARM] [--out FILE]\n');
    return 2;
  }
  const armIds = kind === 'DUAL_ARM'
    ? [ARC1_R15_CONFIG.id, ARC1_C4_CONFIG.id]
    : arm === null ? [] : [arm];
  const result = verifyPackageOfKind(packageRoot, { expectedManifestSha256: pin, kind, armIds });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(`VERIFY_OK ${result.ok} CHECKS ${result.checks} FINDINGS ${result.findings.length}\n`);
  if (out !== null && result.verification !== undefined) {
    fs.writeFileSync(out, `${JSON.stringify(result.verification, null, 2)}\n`);
    process.stdout.write(`VERIFICATION_PATH ${out}\n`);
    process.stdout.write(`VERIFICATION_SHA256 ${sha256Text(fs.readFileSync(out, 'utf8'))}\n`);
  }
  return result.ok ? 0 : 1;
}

if (require.main === module) {
  process.exitCode = main();
}
