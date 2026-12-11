/**
 * Daily control V1 — the new-process, sealed-only readback.
 *
 * This process reads a sealed candidate package and nothing else. It never imports a
 * producer decision function and never believes a report boolean.
 *
 * The reader is TRUSTED-ANCHORED (finding F04):
 *   1. the caller MUST pin the manifest digest AND the root digest; a reader that runs
 *      without a pin refuses, so a re-signed package cannot pass;
 *   2. the package must be exactly the frozen required file set;
 *   3. every layer must carry its schema and its frozen SEMANTICS: the stage, the
 *      attempt, the profile, the bound hashes, the two original arms, the gradual-rebuild
 *      flag, the execution policy, the qualification flags, the budget facts, the price
 *      rules, the fee, the tax, the band and the dividend lifecycle;
 *   4. the source anchor is the GENERATOR: it must exist, and every persisted series -
 *      including the volume, the industry map, the group chains, the decision and
 *      execution indices, the risk-warning status, the dated rules and the session
 *      overrides - must be exactly what the generator produces. A package that drops the
 *      generator or edits a mapping is refused;
 *   5. the persisted decisions, fills, cash, lots, final state and economic report must be
 *      reproduced by the independent audit.
 */

import { admitSyntheticFixture } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/admission.js';
import fs from 'node:fs';
import path from 'node:path';
import {
  ARC1_C4_CONFIG,
  ARC1_C4_CONFIG_SHA256,
  Arc1OriginalConfig,
  ARC1_R15_CONFIG,
  ARC1_R15_CONFIG_SHA256,
  DAILY_CONTROL_BOUND_HASHES,
  DAILY_CONTROL_PROFILE_ID,
  DAILY_CONTROL_STAGE_ID,
  DAILY_CONTROL_ATTEMPT,
  DAILY_CONTROL_SOURCE_FILES,
  canonicalSha256,
  sha256Text,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/contracts.js';
import {
  PersistedArm,
  auditCandidate,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/independent-audit.js';
import {
  REQUIRED_PACKAGE_FILES,
  SerializedDataset,
  SyntheticSpec,
  buildSyntheticDataset,
  deserializeDataset,
  serializeDataset,
  listingEvidenceOf,
} from './fixtures.js';

export interface VerifyResult {
  readonly ok: boolean;
  readonly checks: number;
  readonly problems: readonly string[];
  readonly manifestSha256: string;
  readonly rootSha256: string;
  readonly auditChecks: number;
  readonly auditFindings: number;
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
  readonly files: readonly ManifestFile[];
  readonly rootSha256: string;
}

type JsonType = 'string' | 'number' | 'boolean' | 'array' | 'object';

interface SchemaEntry {
  readonly path: string;
  readonly type: JsonType;
}

/** The frozen schema of every layer of the package. */
const FILE_SCHEMAS: Readonly<Record<string, readonly SchemaEntry[]>> = Object.freeze({
  'config.json': [
    { path: 'stageId', type: 'string' },
    { path: 'attempt', type: 'string' },
    { path: 'profileId', type: 'string' },
    { path: 'boundHashes', type: 'object' },
    { path: 'arms', type: 'array' },
    { path: 'armConfigHashes', type: 'object' },
    { path: 'gradualRebuild', type: 'boolean' },
    { path: 'executionPolicy', type: 'string' },
    { path: 'referenceExecutionPolicy', type: 'string' },
    { path: 'qualification', type: 'object' },
    { path: 'budget', type: 'object' },
    { path: 'selfFiles', type: 'array' },
    { path: 'selfHashes', type: 'object' },
  ],
  'policy.json': [
    { path: 'feeBpsOneWayAllIn', type: 'number' },
    { path: 'dividendWithholdingBps', type: 'number' },
    { path: 'accountTradeBandBps', type: 'number' },
    { path: 'initialCashFenPerArm', type: 'number' },
    { path: 'lotRule', type: 'object' },
    { path: 'tickFen', type: 'number' },
    { path: 'limitBands', type: 'object' },
    { path: 'settlement', type: 'string' },
    { path: 'executionAttempt', type: 'string' },
    { path: 'competitionOrder', type: 'array' },
    { path: 'dividendLifecycle', type: 'array' },
    { path: 'accountBandComparison', type: 'string' },
    { path: 'priceLimitResolution', type: 'string' },
    { path: 'modelAssumptions', type: 'array' },
    { path: 'forbidden', type: 'array' },
  ],
  'inputs.json': [
    { path: 'kind', type: 'string' },
    { path: 'fixtureId', type: 'string' },
    { path: 'profile', type: 'string' },
    { path: 'generator', type: 'object' },
    { path: 'calendar', type: 'array' },
    { path: 'symbols', type: 'array' },
    { path: 'groupOf', type: 'object' },
    { path: 'groupIds', type: 'array' },
    { path: 'qfqClose', type: 'object' },
    { path: 'volume', type: 'object' },
    { path: 'rawCloseFen', type: 'object' },
    { path: 'rawOpenFen', type: 'object' },
    { path: 'rawVolume', type: 'object' },
    { path: 'benchmarkClose', type: 'array' },
    { path: 'groupSeries', type: 'object' },
    { path: 'corporateActions', type: 'array' },
    { path: 'decisionIndices', type: 'array' },
    { path: 'executionIndices', type: 'array' },
    { path: 'stStatus', type: 'object' },
    { path: 'priceLimitRules', type: 'array' },
    { path: 'sessionOverrides', type: 'object' },
    { path: 'listingEvidence', type: 'object' },
  ],
  'report.json': [
    { path: 'stageId', type: 'string' },
    { path: 'attempt', type: 'string' },
    { path: 'profileId', type: 'string' },
    { path: 'status', type: 'string' },
    { path: 'admission', type: 'object' },
    { path: 'realEconomicProducerInvocations', type: 'number' },
    { path: 'priorEconomicExecutions', type: 'number' },
    { path: 'arms', type: 'array' },
  ],
  'final-state.json': [
    { path: 'arms', type: 'array' },
  ],
  'independent-report.json': [
    { path: 'ok', type: 'boolean' },
    { path: 'checks', type: 'number' },
    { path: 'findings', type: 'array' },
    { path: 'recomputed', type: 'object' },
  ],
});

function jsonTypeOf(value: unknown): JsonType {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'object';
  return typeof value as JsonType;
}

export function verifyPackage(
  packageRoot: string,
  expectedManifestSha256: string | null,
  expectedRootSha256: string | null,
): VerifyResult {
  const problems: string[] = [];
  let checks = 0;
  const expect = (condition: boolean, detail: string): void => {
    checks += 1;
    if (!condition) problems.push(detail);
  };

  // ---- the trusted pins are mandatory (finding F04) ----
  expect(typeof expectedManifestSha256 === 'string' && /^[a-f0-9]{64}$/.test(expectedManifestSha256), 'the trusted manifest digest pin is required');
  expect(typeof expectedRootSha256 === 'string' && /^[a-f0-9]{64}$/.test(expectedRootSha256), 'the trusted root digest pin is required');
  const refused = (): VerifyResult => ({ ok: false, checks, problems, manifestSha256: '', rootSha256: '', auditChecks: 0, auditFindings: 0 });
  if (problems.length > 0) return refused();
  if (!fs.existsSync(packageRoot) || !fs.lstatSync(packageRoot).isDirectory() || fs.lstatSync(packageRoot).isSymbolicLink()) {
    expect(false, 'the package root must be a real directory');
    return refused();
  }
  const manifestPath = path.join(packageRoot, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    return { ok: false, checks: checks + 1, problems: [...problems, `the package has no manifest at ${manifestPath}`], manifestSha256: '', rootSha256: '', auditChecks: 0, auditFindings: 0 };
  }
  const manifestText = fs.readFileSync(manifestPath, 'utf8');
  let manifest: Manifest;
  try { manifest = JSON.parse(manifestText) as Manifest; }
  catch { expect(false, 'the manifest is not valid JSON'); return refused(); }
  const manifestSha256 = sha256Text(manifestText);
  if (expectedManifestSha256 !== null) {
    expect(manifestSha256 === expectedManifestSha256, `the manifest digest ${manifestSha256} does not match the pinned digest ${expectedManifestSha256}`);
  }
  if (expectedRootSha256 !== null) {
    expect(manifest.rootSha256 === expectedRootSha256, `the root digest ${manifest.rootSha256} does not match the pinned digest ${expectedRootSha256}`);
  }
  expect(manifest.stageId === DAILY_CONTROL_STAGE_ID, `the manifest stage ${manifest.stageId} is not ${DAILY_CONTROL_STAGE_ID}`);
  expect(manifest.attempt === DAILY_CONTROL_ATTEMPT, `the manifest attempt ${manifest.attempt} is not ${DAILY_CONTROL_ATTEMPT}`);
  expect(manifest.profileId === DAILY_CONTROL_PROFILE_ID, `the manifest profile ${manifest.profileId} is not the frozen profile`);
  expect(manifest.schemaVersion === 'leader.daily-control.manifest.v1', 'the manifest schema is not the frozen schema');
  if (!Array.isArray(manifest.files)) { expect(false, 'manifest.files must be an array'); return refused(); }
  const requiredPayloads = [...REQUIRED_PACKAGE_FILES].filter((name) => name !== 'manifest.json' && name !== 'SHA256SUMS').sort();
  expect(JSON.stringify(manifest.files.map((file) => file.path).sort()) === JSON.stringify(requiredPayloads), 'the manifest payload set is not the frozen exact set');
  expect(manifest.files.every((file) => requiredPayloads.includes(file.path) && Number.isSafeInteger(file.bytes) && file.bytes >= 0
    && typeof file.sha256 === 'string' && /^[a-f0-9]{64}$/.test(file.sha256)), 'invalid manifest file identity');

  // ---- the exact required file set ----
  const actualFiles = fs.existsSync(packageRoot) ? fs.readdirSync(packageRoot).sort() : [];
  expect(
    JSON.stringify(actualFiles) === JSON.stringify([...REQUIRED_PACKAGE_FILES].sort()),
    `the package file set differs from the frozen required set: ${actualFiles.join(',')}`,
  );
  expect(actualFiles.every((name) => {
    const stat = fs.lstatSync(path.join(packageRoot, name));
    return stat.isFile() && !stat.isSymbolicLink();
  }), 'package payloads must be regular files, never links or directories');
  if (problems.length > 0) return refused();
  for (const file of manifest.files) {
    const absolute = path.join(packageRoot, file.path);
    if (!fs.existsSync(absolute)) {
      expect(false, `the manifest lists ${file.path} but the file is missing`);
      continue;
    }
    const bytes = fs.statSync(absolute).size;
    expect(bytes === file.bytes, `the size of ${file.path} is ${bytes} and not ${file.bytes}`);
    const digest = sha256Text(fs.readFileSync(absolute, 'utf8'));
    expect(digest === file.sha256, `the hash of ${file.path} is ${digest} and not ${file.sha256}`);
  }
  const sumsPath = path.join(packageRoot, 'SHA256SUMS');
  if (fs.existsSync(sumsPath)) {
    const sums = fs.readFileSync(sumsPath, 'utf8').trim().split('\n');
    expect(sums.length === manifest.files.length + 1, `SHA256SUMS lists ${sums.length} entries and not ${manifest.files.length + 1}`);
    const seen = new Set<string>();
    for (const line of sums) {
      const [digest, relative] = line.split(/\s+/, 2);
      const expected = relative === 'manifest.json' ? manifestSha256 : manifest.files.find((file) => file.path === relative)?.sha256;
      if (expected === undefined || seen.has(relative) || digest !== expected) {
        expect(false, 'SHA256SUMS is not the exact bound checksum set');
        continue;
      }
      seen.add(relative);
      const absolute = path.join(packageRoot, relative);
      if (!fs.existsSync(absolute)) {
        expect(false, `SHA256SUMS lists ${relative} but the file is missing`);
        continue;
      }
      expect(sha256Text(fs.readFileSync(absolute, 'utf8')) === digest, `SHA256SUMS does not match the file ${relative}`);
    }
    expect(seen.size === manifest.files.length + 1, 'SHA256SUMS omits a required file');
  }
  const recomputedRoot = canonicalSha256(manifest.files.map((file) => ({ path: file.path, sha256: file.sha256 })));
  expect(recomputedRoot === manifest.rootSha256, `the root digest does not recompute: ${recomputedRoot} vs ${manifest.rootSha256}`);

  // ---- the layer schemas ----
  const readJson = (name: string): Record<string, unknown> | null => {
    const absolute = path.join(packageRoot, name);
    if (!fs.existsSync(absolute)) {
      expect(false, `the required file ${name} is missing`);
      return null;
    }
    return JSON.parse(fs.readFileSync(absolute, 'utf8')) as Record<string, unknown>;
  };
  for (const [name, schema] of Object.entries(FILE_SCHEMAS)) {
    const value = readJson(name);
    if (value === null) continue;
    for (const entry of schema) {
      const present = Object.prototype.hasOwnProperty.call(value, entry.path);
      expect(present, `${name} has no ${entry.path}`);
      if (!present) continue;
      const actual = jsonTypeOf(value[entry.path]);
      expect(actual === entry.type, `${name}.${entry.path} is a ${actual} and not a ${entry.type}`);
    }
  }
  for (const name of ['decisions.jsonl', 'sessions.jsonl']) {
    const absolute = path.join(packageRoot, name);
    if (!fs.existsSync(absolute)) {
      expect(false, `the required file ${name} is missing`);
      continue;
    }
    const lines = fs.readFileSync(absolute, 'utf8').trim().split('\n').filter((line) => line.length > 0);
    expect(lines.length > 0, `${name} is empty`);
    for (const line of lines) {
      const row = JSON.parse(line) as Record<string, unknown>;
      expect(typeof row.armId === 'string', `${name} carries a row without an arm id`);
    }
  }

  // ---- the frozen semantics of config.json ----
  const config = readJson('config.json');
  if (config !== null) {
    expect(config.stageId === DAILY_CONTROL_STAGE_ID, `config.stageId ${String(config.stageId)} is not ${DAILY_CONTROL_STAGE_ID}`);
    expect(config.attempt === DAILY_CONTROL_ATTEMPT, `config.attempt ${String(config.attempt)} is not ${DAILY_CONTROL_ATTEMPT}`);
    expect(config.profileId === DAILY_CONTROL_PROFILE_ID, `config.profileId ${String(config.profileId)} is not the frozen profile`);
    expect(canonicalSha256(config.boundHashes) === canonicalSha256(DAILY_CONTROL_BOUND_HASHES), 'config.boundHashes does not carry the frozen bound hashes');
    expect(config.referenceExecutionPolicy === 'ORIGINAL_ENGINE_EXECUTED_AT_THE_NEXT_RAW_CLOSE', 'reference execution policy changed');
    expect(canonicalSha256(config.armConfigHashes) === canonicalSha256({ [ARC1_R15_CONFIG.id]: ARC1_R15_CONFIG_SHA256, [ARC1_C4_CONFIG.id]: ARC1_C4_CONFIG_SHA256 }), 'arm config hash declarations drifted');
    expect(config.gradualRebuild === false, 'config.gradualRebuild is not false');
    expect(config.executionPolicy === 'NEXT_RAW_OPEN_DIAGNOSTIC', `config.executionPolicy ${String(config.executionPolicy)} is not the frozen next-open policy`);
    const arms = (config.arms ?? []) as Arc1OriginalConfig[];
    expect(arms.length === 2, `config.arms carries ${arms.length} arms and not 2`);
    const r15 = arms.find((arm) => arm.id === ARC1_R15_CONFIG.id);
    const c4 = arms.find((arm) => arm.id === ARC1_C4_CONFIG.id);
    expect(r15 !== undefined && canonicalSha256(r15) === ARC1_R15_CONFIG_SHA256, 'the persisted R15 configuration is not the original REPLAY_LOCK object');
    expect(c4 !== undefined && canonicalSha256(c4) === ARC1_C4_CONFIG_SHA256, 'the persisted C4 configuration is not the original REPLAY_LOCK object');
    const qualification = (config.qualification ?? {}) as Record<string, unknown>;
    for (const key of ['formalReady', 'economicReady', 'historicalPIT', 'alphaQualified', 'productionReady']) {
      expect(qualification[key] === false, `config.qualification.${key} is not false`);
    }
    expect(qualification.syntheticOnly === true, 'synthetic fixture qualification must remain explicit');
    const budget = (config.budget ?? {}) as Record<string, unknown>;
    expect(budget.realEconomicProducerInvocations === 0, 'config.budget.realEconomicProducerInvocations is not zero');
    expect(budget.priorEconomicExecutions === 8, 'config.budget.priorEconomicExecutions is not 8');
    expect(budget.conditionalFutureMaximum === 2, 'conditional maximum changed');
    expect(budget.networkBudget === 0, 'config.budget.networkBudget is not zero');
    // The source hashes must match the sources of this runtime when they are mounted.
    const selfHashes = (config.selfHashes ?? {}) as Record<string, string>;
    expect(JSON.stringify(Object.keys(selfHashes).sort()) === JSON.stringify([...DAILY_CONTROL_SOURCE_FILES].sort()), 'source hashes omit or add a component');
    expect(JSON.stringify([...(config.selfFiles as string[] ?? [])].sort()) === JSON.stringify([...DAILY_CONTROL_SOURCE_FILES].sort()), 'source file identities are not the frozen exact set');
    for (const [relative, digest] of Object.entries(selfHashes)) {
      if (!DAILY_CONTROL_SOURCE_FILES.includes(relative) || !/^[a-f0-9]{64}$/.test(digest)) { expect(false, 'invalid source identity'); continue; }
      const absolute = path.join('/repo/backend', relative.replace(/^backend\//, ''));
      if (!fs.existsSync(absolute)) { expect(false, `source is unavailable: ${relative}`); continue; }
      expect(sha256Text(fs.readFileSync(absolute, 'utf8')) === digest, `the source hash of ${relative} does not match the source in this runtime`);
    }
  }

  // ---- the frozen semantics of policy.json ----
  const policy = readJson('policy.json');
  if (policy !== null) {
    expect(policy.feeBpsOneWayAllIn === 5, 'policy.feeBpsOneWayAllIn is not 5');
    expect(policy.dividendWithholdingBps === 2000, 'policy.dividendWithholdingBps is not 2000');
    expect(policy.accountTradeBandBps === 600, 'policy.accountTradeBandBps is not 600');
    expect(policy.initialCashFenPerArm === 10000000, 'policy.initialCashFenPerArm is not 10000000');
    expect(policy.tickFen === 1, 'policy.tickFen is not one fen');
    expect(canonicalSha256(policy.limitBands) === canonicalSha256({ main: 0.10, mainRiskWarning: 0.05, star: 0.20, chinext: 0.20 }), 'policy limit bands drifted');
    expect(canonicalSha256(policy.modelAssumptions) === canonicalSha256([
      'MODEL_ASSUMPTION_ORDINARY_A_SHARE_LOT_RULES', 'MODEL_ASSUMPTION_SYMMETRIC_PRICE_LIMIT_BANDS',
      'MODEL_ASSUMPTION_TICK_0_01_CNY', 'MODEL_ASSUMPTION_T_PLUS_1_SETTLEMENT',
      'MODEL_ASSUMPTION_FIVE_BP_ALL_IN_NO_EXTRA_TAX_STACK', 'MODEL_ASSUMPTION_FIXED_20_PERCENT_DIVIDEND_WITHHOLDING',
    ]), 'policy model assumptions drifted');
    expect(canonicalSha256(policy.forbidden) === canonicalSha256(['GRADUAL_REBUILD', 'SEVENTY_PERCENT_CORE_CONTROL', 'GRID', 'PRICE_BAND', 'QFQ_AS_RAW', 'FORCED_LIQUIDATION']), 'policy forbidden boundaries drifted');
    expect(policy.settlement === 'T+1', 'policy.settlement is not T+1');
    expect(policy.executionAttempt === 'ONE_ATTEMPT_AT_THE_NEXT_CANONICAL_OPEN', 'policy.executionAttempt is not the frozen one-attempt policy');
    expect(policy.accountBandComparison === 'EXACT_INTEGER_CROSS_MULTIPLICATION_NO_PRE_ROUNDING', 'policy.accountBandComparison is not the exact integer comparison');
    expect(policy.priceLimitResolution === 'ONE_APPLICABLE_DATED_RULE_BY_ST_STATUS_OR_SESSION_OVERRIDE', 'policy.priceLimitResolution is not the frozen rule resolution');
    expect(JSON.stringify(policy.competitionOrder) === JSON.stringify(['RISK_OR_LIQUIDATION_SELL', 'ORDINARY_REDUCE_SELL', 'BUY']), 'policy.competitionOrder is not the frozen competition order');
    expect(JSON.stringify(policy.dividendLifecycle) === JSON.stringify(['RECORD_CLOSE_ENTITLEMENT', 'EX_OPEN_RECEIVABLE', 'PAY_SESSION_CLOSE_PENDING', 'NEXT_OPEN_CASH']), 'policy.dividendLifecycle is not the frozen lifecycle');
    const lotRule = (policy.lotRule ?? {}) as Record<string, unknown>;
    expect(lotRule.buyMinimum === 100 && lotRule.buyIncrement === 100 && lotRule.sellMinimum === 100 && lotRule.sellIncrement === 100 && lotRule.oddLotFullLiquidationAllowed === true, 'policy.lotRule is not the frozen lot rule');
  }

  // ---- the source anchor: the generator must exist and must reproduce every series ----
  const serialized = readJson('inputs.json') as unknown as SerializedDataset | null;
  if (serialized !== null) {
    if (!serialized.generator || typeof serialized.generator !== 'object') {
      expect(false, 'inputs.generator is missing: the source anchor cannot be dropped');
    } else {
      const regenerated = buildSyntheticDataset(serialized.generator as unknown as SyntheticSpec);
      expect(canonicalSha256(serializeDataset(regenerated)) === canonicalSha256(serialized), 'complete source identity/fields including kind, profile, fixture and listing evidence differ from generator');
      expect(JSON.stringify(regenerated.calendar) === JSON.stringify(serialized.calendar), 'the persisted calendar does not match the generator');
      expect(JSON.stringify(regenerated.symbols) === JSON.stringify(serialized.symbols), 'the persisted symbols do not match the generator');
      expect(JSON.stringify([...regenerated.groupOf.entries()].sort()) === JSON.stringify(Object.entries(serialized.groupOf).sort()), 'the persisted industry map does not match the generator');
      expect(JSON.stringify([...regenerated.groupIds]) === JSON.stringify([...serialized.groupIds]), 'the persisted industry list does not match the generator');
      for (const symbol of regenerated.symbols) {
        expect(JSON.stringify(regenerated.qfqClose.get(symbol)) === JSON.stringify(serialized.qfqClose[symbol]), `the persisted qfq series of ${symbol} does not match the generator`);
        expect(JSON.stringify(regenerated.volume.get(symbol)) === JSON.stringify(serialized.volume[symbol]), `the persisted volume series of ${symbol} does not match the generator`);
        expect(JSON.stringify(regenerated.rawCloseFen.get(symbol)) === JSON.stringify(serialized.rawCloseFen[symbol]), `the persisted raw close series of ${symbol} does not match the generator`);
        expect(JSON.stringify(regenerated.rawOpenFen.get(symbol)) === JSON.stringify(serialized.rawOpenFen[symbol]), `the persisted raw open series of ${symbol} does not match the generator`);
        expect(JSON.stringify(regenerated.rawVolume.get(symbol)) === JSON.stringify(serialized.rawVolume[symbol]), `the persisted raw volume series of ${symbol} does not match the generator`);
        expect(JSON.stringify(regenerated.stStatus.get(symbol)) === JSON.stringify(serialized.stStatus[symbol]), `the persisted risk-warning status of ${symbol} does not match the generator`);
      }
      expect(JSON.stringify(regenerated.benchmarkClose) === JSON.stringify(serialized.benchmarkClose), 'the persisted benchmark series does not match the generator');
      for (const groupId of regenerated.groupIds) {
        expect(JSON.stringify(regenerated.groupSeries.get(groupId)) === JSON.stringify(serialized.groupSeries[groupId]), `the persisted group series of ${groupId} does not match the generator`);
      }
      expect(JSON.stringify(regenerated.corporateActions) === JSON.stringify(serialized.corporateActions), 'the persisted corporate actions do not match the generator');
      expect(JSON.stringify([...regenerated.decisionIndices]) === JSON.stringify([...serialized.decisionIndices]), 'the persisted decision indices do not match the generator');
      expect(JSON.stringify([...regenerated.executionIndices]) === JSON.stringify([...serialized.executionIndices]), 'the persisted execution indices do not match the generator');
      expect(JSON.stringify(regenerated.priceLimitRules) === JSON.stringify(serialized.priceLimitRules), 'the persisted price-limit rules do not match the generator');
      const regeneratedOverrides = JSON.stringify([...regenerated.sessionOverrides.entries()].map(([symbol, entries]) => [symbol, [...entries.entries()].sort()]));
      const persistedOverrides = JSON.stringify(Object.entries(serialized.sessionOverrides).map(([symbol, entries]) => [symbol, Object.entries(entries).sort()]));
      expect(regeneratedOverrides === persistedOverrides, 'the persisted session overrides do not match the generator');
    }
  }

  // ---- the independent audit of the persisted decisions and sessions ----
  const dataset = serialized !== null ? deserializeDataset(serialized) : null;
  if (dataset !== null) {
    const decisions = fs.readFileSync(path.join(packageRoot, 'decisions.jsonl'), 'utf8').trim().split('\n').filter((line) => line.length > 0).map((line) => JSON.parse(line));
    const sessions = fs.readFileSync(path.join(packageRoot, 'sessions.jsonl'), 'utf8').trim().split('\n').filter((line) => line.length > 0).map((line) => JSON.parse(line));
    const finalState = readJson('final-state.json');
    const report = readJson('report.json');
    if (report !== null) {
      expect(report.stageId === DAILY_CONTROL_STAGE_ID && report.attempt === DAILY_CONTROL_ATTEMPT && report.profileId === DAILY_CONTROL_PROFILE_ID, 'report stage/profile/attempt drifted');
      expect(report.status === 'COMPLETED' && report.failure === null && report.fixtureKind === 'SYNTHETIC', 'report is not a completed synthetic fixture');
      expect(report.realEconomicProducerInvocations === 0 && report.priorEconomicExecutions === 8, 'report budget changed');
      const expectedKeys = ['schemaVersion', 'stageId', 'attempt', 'profileId', 'fixtureId', 'fixtureKind', 'status', 'failure', 'admission', 'fixtureInvocations', 'realEconomicProducerInvocations', 'priorEconomicExecutions', 'arms', 'decisions', 'sessions'];
      expect(JSON.stringify(Object.keys(report).sort()) === JSON.stringify(expectedKeys.sort()), 'report has missing or undeclared fields');
    }
    const expectedIds = [ARC1_R15_CONFIG.id, ARC1_C4_CONFIG.id].sort();
    const exactArms = (rows: readonly { armId?: string }[]): boolean => canonicalSha256(rows.map((row) => row?.armId).sort()) === canonicalSha256(expectedIds);
    expect(decisions.every((row) => expectedIds.includes(row.armId)), 'decision stream contains an undeclared arm');
    expect(sessions.every((row) => expectedIds.includes(row.armId)), 'session stream contains an undeclared arm');
    expect(exactArms((report?.arms ?? []) as { armId?: string }[]), 'report arms are not the unique exact frozen arm set');
    expect(exactArms((finalState?.arms ?? []) as { armId?: string }[]), 'final state arms are not the unique exact frozen arm set');
    if (report !== null) {
      const admitted = admitSyntheticFixture({ dataset, configs: [ARC1_R15_CONFIG, ARC1_C4_CONFIG], listingEvidence: listingEvidenceOf(serialized!) });
      expect(report.fixtureId === dataset.fixtureId && report.fixtureInvocations === 1, 'report fixture identity/count changed');
      expect(canonicalSha256(report.admission) === canonicalSha256({ ready: admitted.ready, gaps: admitted.gaps, denominators: admitted.denominators }), 'report admission is not the actual shared admission');
      expect(canonicalSha256(report.decisions) === canonicalSha256([ARC1_R15_CONFIG.id, ARC1_C4_CONFIG.id].map((id) => decisions.filter((row) => row.armId === id).length)), 'reported decision counts differ');
      expect(canonicalSha256(report.sessions) === canonicalSha256([ARC1_R15_CONFIG.id, ARC1_C4_CONFIG.id].map((id) => sessions.filter((row) => row.armId === id).length)), 'reported session counts differ');
    }
    if (problems.length > 0) return refused();
    const armIds = [...new Set(sessions.map((session) => session.armId as string))].sort();
    const reportArms = ((report?.arms ?? []) as { armId: string }[]);
    const arms: PersistedArm[] = armIds.map((armId) => ({
      armId,
      sessions: sessions.filter((session) => session.armId === armId),
      decisions: decisions.filter((decision) => decision.armId === armId),
      finalState: ((finalState?.arms ?? []) as PersistedArm['finalState'][]).find((state) => state?.armId === armId) ?? null,
      report: reportArms.find((arm) => arm.armId === armId) as unknown as PersistedArm['report'],
    }));
    expect(armIds.length === 2, `the package carries ${armIds.length} arms and not the two frozen arms`);
    const audit = auditCandidate({ dataset, arms, expectedArmIds: [ARC1_R15_CONFIG.id, ARC1_C4_CONFIG.id] }, [ARC1_R15_CONFIG, ARC1_C4_CONFIG]);
    expect(audit.ok, `the independent audit found ${audit.findings.length} findings: ${audit.findings.slice(0, 6).map((finding) => `${finding.code}@${finding.sessionIndex}:${finding.symbol}`).join(', ')}`);
    checks += audit.checks;
    const persistedAudit = readJson('independent-report.json');
    if (persistedAudit !== null) {
      expect(persistedAudit.ok === true, 'the persisted independent report is not ok');
      expect(persistedAudit.checks === audit.checks, `the persisted independent report carries ${String(persistedAudit.checks)} checks and not ${audit.checks}`);
      expect(canonicalSha256(persistedAudit) === canonicalSha256(audit), 'persisted independent evidence does not match the actual recomputation');
    }
    return {
      ok: problems.length === 0,
      checks,
      problems,
      manifestSha256,
      rootSha256: manifest.rootSha256,
      auditChecks: audit.checks,
      auditFindings: audit.findings.length,
    };
  }

  return {
    ok: problems.length === 0,
    checks,
    problems,
    manifestSha256,
    rootSha256: manifest.rootSha256,
    auditChecks: 0,
    auditFindings: 0,
  };
}

function option(argv: readonly string[], name: string): string | null {
  const index = argv.indexOf(name);
  return index >= 0 && index + 1 < argv.length ? argv[index + 1] : null;
}

function main(): number {
  const argv = process.argv.slice(2);
  const packageRoot = option(argv, '--package');
  if (packageRoot === null) {
    process.stdout.write('VERIFY_REFUSED reason=NO_PACKAGE\n');
    return 2;
  }
  const result = verifyPackage(packageRoot, option(argv, '--expected-manifest-sha256'), option(argv, '--expected-root-sha256'));
  process.stdout.write(`VERIFY package=${packageRoot} manifestSha256=${result.manifestSha256} rootSha256=${result.rootSha256} checks=${result.checks} problems=${result.problems.length} auditChecks=${result.auditChecks} auditFindings=${result.auditFindings}\n`);
  for (const problem of result.problems) process.stdout.write(`VERIFY_PROBLEM ${problem}\n`);
  return result.ok ? 0 : 1;
}

if (require.main === module) {
  process.exitCode = main();
}
