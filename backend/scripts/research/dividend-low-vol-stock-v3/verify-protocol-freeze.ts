/**
 * DLV3 P0 protocol-freeze verification (final).
 *
 * Goals:
 *   1. protocol.v1.json parses and passes validateProtocolV1.
 *   2. canonicalJsonStringify / computeProtocolHashV1 are stable and
 *      nested-mutation / key-reorder / array-reorder sensitive (tested
 *      WITHOUT going through the validator, since the validator now
 *      refuses any mutation via the EXPECTED_FROZEN_PROTOCOL_HASH gate).
 *   3. validateProtocolV1 refuses:
 *      - unknown keys at any depth (incl. deeply nested);
 *      - missing required keys;
 *      - tampered E01..E17 rule strings;
 *      - tampered buildEligibility / parameterNeighborhood /
 *        marketAndIndustrySlices / dataLevelGates / ledgerInvariants /
 *        attribution.comparisons;
 *      - tampered frozen formulas (commission.formula,
 *        pitPolicy.fieldAvailableAtRule, exit.monthlyFundamental.rule,
 *        economicCost.*, build.trigger, etc.);
 *      - statusStates / errorCodes duplicates;
 *      - any nested mutation that changes the canonical hash (the
 *        validator's final hash gate).
 *   4. attempt event log:
 *      - event schema rejects unknown keys (closed set);
 *      - errorCode must be from protocol.frozen errorCodes;
 *      - progressAttempt / closeAttempt validate the attempt against the
 *        ledger before writing (no caller-supplied previousStatus);
 *      - orphan progress / orphan close / identity mismatch /
 *        terminal-after-write are rejected.
 *   5. feature flags default OFF; refuse P7 promotion.
 *   6. zero pollution of the production ledger.
 *
 * Test pollution: all writes go to a temp file under os.tmpdir(); the
 * production ledger is read-only and never appended.
 *
 * Exits 0 on success, 1 on any failure.
 */

import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  readFileSync,
  mkdirSync,
  statSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  loadProtocolV1FromDisk,
  validateProtocolV1,
  computeProtocolHashV1,
  getProtocolV1Hash,
  canonicalJsonStringify,
  EXPECTED_FROZEN_PROTOCOL_HASH,
  SchemaError as ProtocolSchemaError,
} from '../../../src/research/dividend-low-vol-stock-v3/protocol/protocol.v1.js';
import {
  openAttempt,
  progressAttempt,
  closeAttempt,
  readAllEvents,
  readAttemptsLatest,
  ledgerExists,
  setLedgerPath,
  resetLedgerPath,
  getLedgerPath,
  DLV3_ERROR_CODES,
  SchemaError as AttemptSchemaError,
} from '../../../src/research/dividend-low-vol-stock-v3/attempts/attempts.js';
import {
  getDlv3FeatureFlags,
  setDlv3FeatureFlags,
  resetDlv3FeatureFlags,
  isDlv3BacktestEnabled,
} from '../../../src/research/dividend-low-vol-stock-v3/featureFlags.js';

let failures = 0;
const FAILURES: string[] = [];

let proto: ReturnType<typeof loadProtocolV1FromDisk> | null = null;
let hashA = '';

function expectOk(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function expectThrows(fn: () => unknown, label: string, pattern?: RegExp): void {
  try {
    fn();
  } catch (e) {
    const msg = (e as Error).message;
    if (pattern && !pattern.test(msg)) {
      throw new Error(`${label}: expected message matching ${pattern}, got: ${msg}`);
    }
    if (!(e instanceof ProtocolSchemaError) && !(e instanceof AttemptSchemaError)) {
      if (e instanceof TypeError) {
        throw new Error(`${label}: leaked TypeError: ${msg}`);
      }
    }
    return;
  }
  throw new Error(`${label}: expected throw, got none`);
}

function check(label: string, fn: () => void): void {
  try {
    fn();
    process.stdout.write(`  PASS  ${label}\n`);
  } catch (e) {
    failures += 1;
    FAILURES.push(`${label}: ${(e as Error).message}`);
    process.stdout.write(`  FAIL  ${label}  ${(e as Error).message}\n`);
  }
}

function sha256OfFile(p: string): string {
  if (!existsSync(p)) return '<missing>';
  const buf = readFileSync(p);
  return createHash('sha256').update(buf).digest('hex');
}

function sha256OfString(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

// ---- Snapshot production ledger BEFORE ---------------------------------

const PROD_LEDGER = getLedgerPath();
const beforeExists = ledgerExists(PROD_LEDGER);
const beforeSize = beforeExists ? statSync(PROD_LEDGER).size : 0;
const beforeSha = beforeExists ? sha256OfFile(PROD_LEDGER) : '<missing>';
process.stdout.write(`  INFO  production ledger path=${PROD_LEDGER}\n`);
process.stdout.write(`  INFO  before: exists=${beforeExists} size=${beforeSize}B sha256=${beforeSha}\n`);

// ---- Inject temp ledger path for tests --------------------------------

const tmpRoot = join(tmpdir(), `dlv3-p0-${process.pid}-${Date.now()}`);
mkdirSync(tmpRoot, { recursive: true });
const tmpLedger = join(tmpRoot, 'attempts.jsonl');
setLedgerPath(tmpLedger);
process.stdout.write(`  INFO  test ledger path=${tmpLedger}\n`);

try {
  // ---------- 1. protocol parses + validates ----------
  check('protocol.v1.json parses and passes validateProtocolV1', () => {
    proto = loadProtocolV1FromDisk();
    expectOk(proto.strategyId === 'dividend_low_vol_stock_v3', 'strategyId');
    expectOk(proto.eligibilityHardFilters.length === 17, '17 hard filters');
    expectOk(proto.capital.primary.amount === 300000, 'primary 300k');
    expectOk(proto.capital.sensitivity.length === 3, 'sensitivity 3 entries');
  });

  // ---------- 2. canonical JSON hash (pure, no validator) ----------
  check('protocolHash stable across runs', () => {
    if (!proto) throw new Error('proto not loaded');
    hashA = computeProtocolHashV1(proto);
    const hashB = getProtocolV1Hash();
    expectOk(hashA === hashB, `hash differs: ${hashA} vs ${hashB}`);
    expectOk(/^[0-9a-f]{64}$/.test(hashA), 'hash sha256 hex');
    expectOk(hashA === EXPECTED_FROZEN_PROTOCOL_HASH, `hash must equal EXPECTED_FROZEN_PROTOCOL_HASH=${EXPECTED_FROZEN_PROTOCOL_HASH}`);
    expectOk(hashA !== '92d054cea3835803ecfb7f95a8c5767f9c091d00420fd00f6dc30cb2a8f2e4f8', 'hash differs from pre-rework v3');
    expectOk(hashA !== '56f6902db5d23d513bb1482f9f2e8a31f8895a215145b9bb3d632359bc61fd64', 'hash differs from previous v1');
  });
  process.stdout.write(`  INFO  protocolHash=${hashA}\n`);

  check('canonical hash changes when a NESTED description string changes', () => {
    if (!proto) throw new Error('proto not loaded');
    const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
    const benches = bad.benchmarks as { B0: { description: string } };
    benches.B0.description = 'changed description text';
    // Hash WITHOUT validation, since validation now rejects mutations.
    const badClone = bad as unknown as Parameters<typeof computeProtocolHashV1>[0];
    const h2 = computeProtocolHashV1(badClone);
    expectOk(h2 !== hashA, `nested description change did not change hash: ${h2}`);
  });

  check('canonical hash changes when a nested field changes', () => {
    if (!proto) throw new Error('proto not loaded');
    const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
    const pp = bad.pitPolicy as { fieldAvailableAtRule: string };
    pp.fieldAvailableAtRule = 'availableAt <= decisionCloseAt_v2';
    const badClone = bad as unknown as Parameters<typeof computeProtocolHashV1>[0];
    const h2 = computeProtocolHashV1(badClone);
    expectOk(h2 !== hashA, `nested field change did not change hash: ${h2}`);
  });

  check('canonical hash changes when array element reorders', () => {
    if (!proto) throw new Error('proto not loaded');
    const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
    const attr = bad.attribution as { comparisons: string[] };
    const c = attr.comparisons;
    if (c.length < 2) throw new Error('comparisons too short');
    const first = c[0];
    const second = c[1];
    if (typeof first !== 'string' || typeof second !== 'string') throw new Error('comparisons not strings');
    c[0] = second;
    c[1] = first;
    const badClone = bad as unknown as Parameters<typeof computeProtocolHashV1>[0];
    const h2 = computeProtocolHashV1(badClone);
    expectOk(h2 !== hashA, `array reorder did not change hash: ${h2}`);
  });

  check('canonical hash STABLE when top-level object keys are reordered', () => {
    if (!proto) throw new Error('proto not loaded');
    const obj = proto as unknown as Record<string, unknown>;
    const keys = Object.keys(obj);
    const reversed: Record<string, unknown> = {};
    for (const k of [...keys].reverse()) reversed[k] = obj[k];
    const h3 = sha256OfString(canonicalJsonStringify(reversed));
    expectOk(h3 === hashA, `top-level reorder changed hash: ${h3} vs ${hashA}`);
  });

  check('canonical hash STABLE when a nested object keys are reordered', () => {
    if (!proto) throw new Error('proto not loaded');
    const cost = proto.costModel as unknown as Record<string, unknown>;
    const nested = cost.commission as unknown as Record<string, unknown>;
    const reordered: Record<string, unknown> = {};
    for (const k of Object.keys(nested).reverse()) reordered[k] = nested[k];
    const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
    (bad.costModel as { commission: Record<string, unknown> }).commission = reordered;
    const badClone = bad as unknown as Parameters<typeof computeProtocolHashV1>[0];
    const h2 = computeProtocolHashV1(badClone);
    expectOk(h2 === hashA, `nested object key reorder changed hash: ${h2} vs ${hashA}`);
  });

  // ---------- 3. strict schema rejects bad input ----------

  check('rejects unknown TOP-LEVEL key', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      bad.unknownTopLevel = 1;
      validateProtocolV1(bad);
    }, 'unknown top-level key', /unknown key/);
  });

  check('rejects unknown NESTED key (capital.primary)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const cap = bad.capital as { primary: Record<string, unknown> };
      cap.primary.weirdExtra = 'oops';
      validateProtocolV1(bad);
    }, 'unknown nested key', /weirdExtra/);
  });

  check('rejects missing required key (strategyId)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      delete bad.strategyId;
      validateProtocolV1(bad);
    }, 'missing strategyId', /strategyId/);
  });

  check('rejects schemaVersion mismatch', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      bad.schemaVersion = 'wrong';
      validateProtocolV1(bad);
    }, 'schemaVersion mismatch', /schemaVersion/);
  });

  check('rejects protocolVersion != v1', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      bad.protocolVersion = 'dividend_low_vol_stock_v3.protocol.v2';
      validateProtocolV1(bad);
    }, 'protocolVersion not v1', /protocolVersion/);
  });

  check('rejects unknown enum (assetClass)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.universe as Record<string, unknown>).assetClass = 'cn_unknown_v3';
      validateProtocolV1(bad);
    }, 'unknown assetClass', /assetClass/);
  });

  check('rejects wrong hard filter count', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.eligibilityHardFilters as unknown[]).pop();
      validateProtocolV1(bad);
    }, '16 hard filters', /exactly 17 entries/);
  });

  check('rejects duplicate hard filter id', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const filters = bad.eligibilityHardFilters as Array<{ id: string; rule: string }>;
      filters[0]!.id = filters[1]!.id;
      // swap rules too so the rule whitelist check doesn't fire first
      filters[0]!.rule = filters[1]!.rule;
      filters[1]!.rule = filters[0]!.rule;
      validateProtocolV1(bad);
    }, 'duplicate hard filter', /duplicate E/);
  });

  check('rejects tampered hard filter id outside E01..E17', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const filters = bad.eligibilityHardFilters as Array<{ id: string }>;
      filters[0]!.id = 'E18';
      validateProtocolV1(bad);
    }, 'E18 filter', /E01\.\.E17/);
  });

  check('rejects non-existent hard filter id (gaps in E01..E17)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const filters = bad.eligibilityHardFilters as Array<{ id: string }>;
      filters.splice(1, 1);
      validateProtocolV1(bad);
    }, 'gap in E01..E17', /exactly 17 entries|missing required filter/);
  });

  check('rejects tampered E01 rule string (not the canonical wording)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const filters = bad.eligibilityHardFilters as Array<{ id: string; rule: string }>;
      filters[0]!.rule = 'fake_rule_001';
      validateProtocolV1(bad);
    }, 'tampered E01 rule', /eligibilityHardFilters\[0\]\.rule/);
  });

  check('rejects tampered buildEligibility', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.buildEligibility as Record<string, boolean>)['lowVolScore >= 65'] = false;
      validateProtocolV1(bad);
    }, 'tampered buildEligibility', /buildEligibility\.lowVolScore >= 65/);
  });

  check('rejects tampered buildEligibility (extra key)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.buildEligibility as Record<string, boolean>)['unknown_extra_eligibility'] = false;
      validateProtocolV1(bad);
    }, 'extra buildEligibility key', /buildEligibility/);
  });

  check('rejects tampered parameterNeighborhood (mutate value)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const pn = bad.parameterNeighborhood as Record<string, number[]>;
      pn.ttmDividendYieldPct = [3.0, 4.0, 4.5];
      validateProtocolV1(bad);
    }, 'tampered parameterNeighborhood', /parameterNeighborhood/);
  });

  check('rejects tampered parameterNeighborhood (extra key)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const pn = bad.parameterNeighborhood as Record<string, number[]>;
      pn.extraParam = [1, 2, 3];
      validateProtocolV1(bad);
    }, 'extra parameterNeighborhood key', /parameterNeighborhood/);
  });

  check('rejects tampered marketAndIndustrySlices', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.marketAndIndustrySlices as Record<string, unknown>).excludeTopContributor =
        'some_other_string';
      validateProtocolV1(bad);
    }, 'tampered marketAndIndustrySlices', /marketAndIndustrySlices/);
  });

  check('rejects tampered dataLevelGates.L0.purpose', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.dataLevelGates as Record<string, Record<string, unknown>>).L0.purpose = 'something_else';
      validateProtocolV1(bad);
    }, 'tampered dataLevelGates', /dataLevelGates/);
  });

  check('rejects tampered dataLevelGates (extra level)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const dlg = bad.dataLevelGates as Record<string, unknown>;
      dlg.L3 = { sample: 0 };
      validateProtocolV1(bad);
    }, 'extra dataLevelGates level', /dataLevelGates/);
  });

  check('rejects tampered ledgerInvariants.totalEquityEquals', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.ledgerInvariants as Record<string, string>).totalEquityEquals =
        'cashAvailable + marketValue';
      validateProtocolV1(bad);
    }, 'tampered ledgerInvariants', /ledgerInvariants\.totalEquityEquals/);
  });

  check('rejects tampered ledgerInvariants (extra key)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.ledgerInvariants as Record<string, unknown>).extraInvariant = true;
      validateProtocolV1(bad);
    }, 'extra ledgerInvariants key', /ledgerInvariants/);
  });

  check('rejects tampered frozen formula (commission.formula)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      ((bad.costModel as { commission: Record<string, string> }).commission).formula =
        'min(gross, 10)';
      validateProtocolV1(bad);
    }, 'tampered commission.formula', /costModel\.commission\.formula/);
  });

  check('rejects tampered frozen formula (pitPolicy.fieldAvailableAtRule)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.pitPolicy as Record<string, string>).fieldAvailableAtRule =
        'availableAt < decisionAt';
      validateProtocolV1(bad);
    }, 'tampered pitPolicy.fieldAvailableAtRule', /pitPolicy\.fieldAvailableAtRule/);
  });

  check('rejects tampered frozen formula (exit.monthlyFundamental.rule)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const mf = (bad.exit as Record<string, Record<string, string>>).monthlyFundamental;
      mf.rule = 'consecutive_one_decision_months_hard_filter_failed';
      validateProtocolV1(bad);
    }, 'tampered exit.monthlyFundamental.rule', /exit\.monthlyFundamental\.rule/);
  });

  check('rejects tampered frozen formula (economicCost.externalRecoveryFormula)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.economicCost as Record<string, string>).externalRecoveryFormula =
        'netCashDividend - allCosts';
      validateProtocolV1(bad);
    }, 'tampered economicCost.externalRecoveryFormula',
      /economicCost\.externalRecoveryFormula/);
  });

  check('rejects tampered build.trigger', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.build as Record<string, string>).trigger = 'first_valid_high_zone_signal';
      validateProtocolV1(bad);
    }, 'tampered build.trigger', /build\.trigger/);
  });

  check('rejects tampered attribution.comparisons entry', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const c = (bad.attribution as { comparisons: string[] }).comparisons;
      c[0] = 'R0_vs_B0 -> tampered';
      validateProtocolV1(bad);
    }, 'tampered attribution.comparisons', /attribution\.comparisons\[0\]/);
  });

  check('rejects statusStates with duplicates', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const ss = bad.statusStates as string[];
      ss.push('BLOCKED_DATA'); // duplicate
      validateProtocolV1(bad);
    }, 'statusStates duplicates', /statusStates/);
  });

  check('rejects errorCodes with duplicates', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const ec = bad.errorCodes as string[];
      ec.push('DLV3_DATA_BLOCKED'); // duplicate
      validateProtocolV1(bad);
    }, 'errorCodes duplicates', /errorCodes/);
  });

  check('rejects wrong capital primary amount', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.capital as { primary: { amount: number } }).primary.amount = 200000;
      validateProtocolV1(bad);
    }, 'wrong capital', /300000/);
  });

  check('rejects wrong sensitivity set', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.capital as { sensitivity: Array<{ amount: number }> }).sensitivity[0]!.amount = 99999;
      validateProtocolV1(bad);
    }, 'wrong sensitivity', /100000/);
  });

  check('rejects calendar-invalid date (2021-02-30)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.windows as { backtest: { from: string } }).backtest.from = '2021-02-30';
      validateProtocolV1(bad);
    }, 'invalid calendar date', /real ISO date/);
  });

  check('rejects out-of-window backtest range', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      (bad.windows as { backtest: { to: string } }).backtest.to = '2026-10-15';
      validateProtocolV1(bad);
    }, 'backtest window drift', /2026-09-30/);
  });

  check('rejects wrong fee (commission.feeRateBps)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      ((bad.costModel as { commission: { feeRateBps: number } }).commission).feeRateBps = 6;
      validateProtocolV1(bad);
    }, 'wrong fee', /feeRateBps/);
  });

  check('rejects wrong minCommissionCny', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      ((bad.costModel as { commission: { minCommissionCny: number } }).commission).minCommissionCny = 5;
      validateProtocolV1(bad);
    }, 'wrong minCommission', /minCommissionCny/);
  });

  check('rejects wrong maxConstituents (must be 20)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      ((bad.rankingAndAllocation as { maxConstituents: number }).maxConstituents) = 21;
      validateProtocolV1(bad);
    }, 'wrong maxConstituents', /20/);
  });

  check('rejects wrong maxSingleStockWeight (must be 0.05)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      ((bad.rankingAndAllocation as { maxSingleStockWeight: number }).maxSingleStockWeight) = 0.06;
      validateProtocolV1(bad);
    }, 'wrong single-stock weight', /0\.05/);
  });

  check('rejects wrong build fractions', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const phases = (bad.build as { phases: Array<{ targetWeightFraction: number }> }).phases;
      phases[1]!.targetWeightFraction = 0.5;
      validateProtocolV1(bad);
    }, 'wrong build fraction', /0\.3/);
  });

  check('rejects wrong core/satellite ratio', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      ((bad.coreSatellite as { coreWeightOfCompletedTarget: number }).coreWeightOfCompletedTarget) = 0.6;
      validateProtocolV1(bad);
    }, 'wrong core weight', /0\.70/);
  });

  check('rejects wrong bollinger thresholds', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const sat = ((bad.coreSatellite as { satellite: Record<string, unknown> }).satellite);
      sat.sellPercentBThreshold = 0.5;
      validateProtocolV1(bad);
    }, 'wrong bollinger sell threshold', /0\.55/);
  });

  check('rejects missing required forbidden behaviour', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const fb = bad.forbiddenBehaviors as string[];
      const idx = fb.indexOf('selling_on_limit_down_or_halt_day');
      fb.splice(idx, 1);
      validateProtocolV1(bad);
    }, 'missing forbidden behaviour', /missing required/);
  });

  check('rejects autoTradeAllowed=true', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      bad.autoTradeAllowed = true;
      validateProtocolV1(bad);
    }, 'autoTradeAllowed=true', /autoTradeAllowed/);
  });

  check('rejects unknown strategyArm id (R3 not in enum)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const arms = bad.strategyArms as Record<string, unknown>;
      arms.R3 = 'unknown';
      validateProtocolV1(bad);
    }, 'unknown arm R3', /unknown key/);
  });

  check('rejects missing required statusState', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const ss = bad.statusStates as string[];
      const idx = ss.indexOf('PAPER_VALIDATED');
      ss.splice(idx, 1);
      validateProtocolV1(bad);
    }, 'missing status state', /statusStates/);
  });

  check('rejects missing required errorCode', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const ec = bad.errorCodes as string[];
      const idx = ec.indexOf('DLV3_PROMOTION_BLOCKED');
      ec.splice(idx, 1);
      validateProtocolV1(bad);
    }, 'missing errorCode', /errorCodes/);
  });

  check('rejects ANY nested mutation via final hash gate (frozenBy mutation)', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      // frozenBy is a free-form string not in any whitelist, so per-field
      // checks pass; only the final hash gate catches this mutation.
      bad.frozenBy = 'claudecode-stage2-protocol-freeze-v3-tampered';
      validateProtocolV1(bad);
    }, 'final hash gate', /protocol frozen hash mismatch/);
  });

  check('rejects description-string mutation via final hash gate', () => {
    expectThrows(() => {
      const bad = JSON.parse(JSON.stringify(proto)) as Record<string, unknown>;
      const benches = bad.benchmarks as { B0: { description: string } };
      benches.B0.description = 'free-form changed text';
      validateProtocolV1(bad);
    }, 'description mutation hash gate', /protocol frozen hash mismatch/);
  });

  // ---------- 4. attempt event log ----------

  // Re-init test ledger for deterministic event-log tests
  writeFileSync(tmpLedger, '');

  check('attempts: open + progress + close lifecycle', () => {
    const start = openAttempt({
      taskId: 'DLV3-001',
      phase: 'P0',
      protocolHash: hashA,
      summary: 'P0 entry audit',
    });
    progressAttempt({
      attemptId: start.attemptId,
      summary: 'scanning',
    });
    closeAttempt({
      attemptId: start.attemptId,
      finalStatus: 'succeeded',
      protocolHash: hashA,
      exitCode: 0,
      summary: 'audit complete',
    });
    const events = readAllEvents(tmpLedger);
    expectOk(events.length === 3, `expected 3 events, got ${events.length}`);
    const summaries = readAttemptsLatest(tmpLedger);
    expectOk(summaries.length === 1, `expected 1 summary, got ${summaries.length}`);
    const s = summaries[0]!;
    expectOk(s.status === 'succeeded', 'final status succeeded');
    expectOk(s.eventCount === 3, 'eventCount 3');
    expectOk(s.protocolHash === hashA, 'protocolHash captured');
  });

  check('invalid taskId is rejected at openAttempt', () => {
    writeFileSync(tmpLedger, '');
    expectThrows(() => openAttempt({ taskId: 'NOT_DLV3', phase: 'P0' }), 'invalid taskId', /DLV3-\\d\{3\}/);
  });

  check('rejects unknown event key (closed-set)', () => {
    writeFileSync(tmpLedger, '');
    openAttempt({ taskId: 'DLV3-001', phase: 'P0', protocolHash: hashA });
    const events = readAllEvents(tmpLedger);
    const tampered = { ...events[0]!, bogusField: 'oops' } as Record<string, unknown>;
    appendFileSync(tmpLedger, JSON.stringify(tampered) + '\n');
    expectThrows(() => readAllEvents(tmpLedger), 'unknown event key', /unknown event key/);
    // clean
    writeFileSync(tmpLedger, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  });

  check('rejects unknown errorCode (not in protocol-frozen 7 codes)', () => {
    writeFileSync(tmpLedger, '');
    openAttempt({ taskId: 'DLV3-001', phase: 'P0', protocolHash: hashA });
    const events = readAllEvents(tmpLedger);
    const tampered = { ...events[0]!, errorCode: 'DLV3_BOGUS_CODE' } as Record<string, unknown>;
    appendFileSync(tmpLedger, JSON.stringify(tampered) + '\n');
    expectThrows(() => readAllEvents(tmpLedger), 'unknown errorCode', /not in frozen protocol set/);
    writeFileSync(tmpLedger, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  });

  check('rejects orphan progressAttempt (no start event)', () => {
    writeFileSync(tmpLedger, '');
    expectThrows(() => progressAttempt({
      attemptId: '00000000-0000-4000-8000-000000000000',
    }), 'orphan progress', /no events|not found/);
  });

  check('rejects orphan closeAttempt (no start event)', () => {
    writeFileSync(tmpLedger, '');
    expectThrows(() => closeAttempt({
      attemptId: '00000000-0000-4000-8000-000000000001',
      finalStatus: 'failed',
    }), 'orphan close', /no events|not found/);
  });

  check('rejects terminal-after-write (close then progress)', () => {
    writeFileSync(tmpLedger, '');
    const start = openAttempt({ taskId: 'DLV3-001', phase: 'P0', protocolHash: hashA });
    closeAttempt({
      attemptId: start.attemptId,
      finalStatus: 'succeeded',
      protocolHash: hashA,
    });
    expectThrows(() => progressAttempt({
      attemptId: start.attemptId,
    }), 'terminal after write', /cannot progress|current status/);
    // clean the closeAttempt residue
    writeFileSync(tmpLedger, '');
  });

  check('rejects duplicate eventId if injected', () => {
    writeFileSync(tmpLedger, '');
    openAttempt({ taskId: 'DLV3-001', phase: 'P0', protocolHash: hashA });
    const events = readAllEvents(tmpLedger);
    const first = events[0]!;
    const tampered = {
      ...first,
      eventType: 'attempt_progress',
      status: 'in_progress',
      occurredAt: new Date().toISOString(),
      eventId: first.eventId,
    };
    appendFileSync(tmpLedger, JSON.stringify(tampered) + '\n');
    expectThrows(() => readAttemptsLatest(tmpLedger), 'duplicate eventId', /duplicate eventId/);
    writeFileSync(tmpLedger, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  });

  check('rejects malformed attemptId (not UUIDv4)', () => {
    writeFileSync(tmpLedger, '');
    openAttempt({ taskId: 'DLV3-001', phase: 'P0', protocolHash: hashA });
    const raw = readFileSync(tmpLedger, 'utf8');
    const lines = raw.split('\n').filter((l) => l.trim().length > 0);
    const first = JSON.parse(lines[0]!) as Record<string, unknown>;
    (first as { attemptId: string }).attemptId = 'not-a-uuid';
    writeFileSync(tmpLedger, JSON.stringify(first) + '\n');
    expectThrows(() => readAttemptsLatest(tmpLedger), 'bad attemptId', /attemptId must be RFC4122 UUIDv4/);
    writeFileSync(tmpLedger, '');
  });

  check('rejects invalid protocolHash (not sha256)', () => {
    expectThrows(() => openAttempt({ taskId: 'DLV3-001', phase: 'P0', protocolHash: 'not-a-sha256' }),
      'bad protocolHash', /sha256 hex/);
  });

  check('rejects invalid status transition (terminal -> in_progress)', () => {
    writeFileSync(tmpLedger, '');
    const start = openAttempt({ taskId: 'DLV3-001', phase: 'P0', protocolHash: hashA });
    closeAttempt({
      attemptId: start.attemptId,
      finalStatus: 'failed',
    });
    expectThrows(() => progressAttempt({
      attemptId: start.attemptId,
    }), 'invalid lifecycle', /cannot progress|current status/);
    writeFileSync(tmpLedger, '');
  });

  check('protocol errorCodes set equals the 7 frozen codes exposed to events', () => {
    const expected = [
      'DLV3_DATA_BLOCKED',
      'DLV3_PIT_VIOLATION',
      'DLV3_LEDGER_MISMATCH',
      'DLV3_UNSUPPORTED_ACTION',
      'DLV3_PROVIDER_RATE_LIMIT',
      'DLV3_ARTIFACT_INVALID',
      'DLV3_PROMOTION_BLOCKED',
    ];
    expectOk(JSON.stringify([...DLV3_ERROR_CODES].sort()) === JSON.stringify([...expected].sort()),
      'DLV3_ERROR_CODES mismatch');
  });

  // ---------- 5. feature flags ----------
  resetDlv3FeatureFlags();
  check('feature flags default OFF', () => {
    const f = getDlv3FeatureFlags();
    expectOk(!f.researchAllowed, 'researchAllowed false');
    expectOk(!f.backtestAllowed, 'backtestAllowed false');
    expectOk(!f.brokerWriteAllowed, 'brokerWriteAllowed false');
    expectOk(!f.autoTradeAllowed, 'autoTradeAllowed false');
    expectOk(!isDlv3BacktestEnabled(), 'backtest disabled');
  });

  check('feature flags refuse to promote P7 trade gates', () => {
    setDlv3FeatureFlags({
      researchAllowed: true,
      backtestAllowed: true,
      brokerWriteAllowed: true,
      autoTradeAllowed: true,
      strategyRegistrationAllowed: true,
    });
    const f = getDlv3FeatureFlags();
    expectOk(f.researchAllowed, 'researchAllowed set');
    expectOk(f.backtestAllowed, 'backtestAllowed set');
    expectOk(!f.brokerWriteAllowed, 'brokerWriteAllowed STILL false (P7 gate)');
    expectOk(!f.autoTradeAllowed, 'autoTradeAllowed STILL false (P7 gate)');
    expectOk(!f.strategyRegistrationAllowed, 'strategyRegistrationAllowed STILL false (P7 gate)');
  });
  resetDlv3FeatureFlags();

  // ---------- 6. production ledger untouched ----------
  check('production ledger SHA-256 unchanged after tests', () => {
    const afterExists = ledgerExists(PROD_LEDGER);
    expectOk(afterExists === beforeExists, 'existence flag unchanged');
    if (!beforeExists) return;
    const afterSha = sha256OfFile(PROD_LEDGER);
    expectOk(afterSha === beforeSha, `production ledger changed: ${beforeSha} -> ${afterSha}`);
    const afterSize = statSync(PROD_LEDGER).size;
    expectOk(afterSize === beforeSize, `production ledger size changed: ${beforeSize} -> ${afterSize}`);
  });
} finally {
  resetLedgerPath();
  try {
    rmSync(tmpRoot, { recursive: true, force: true });
  } catch {
    // best-effort cleanup
  }
}

process.stdout.write('============================================\n');
if (failures > 0) {
  process.stdout.write(`FAIL: ${failures} check(s) failed\n`);
  for (const f of FAILURES) process.stdout.write(`  - ${f}\n`);
  process.exit(1);
}
process.stdout.write(`PASS: P0 protocol-freeze verification complete (protocolHash=${hashA})\n`);
process.exit(0);