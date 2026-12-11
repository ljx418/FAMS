#!/usr/bin/env node
/**
 * Data contract tests for the v3 data workstream.
 *
 * Verifies the closed partition-state vocabulary, the tri-state
 * vocabulary, the board/tick rules and the frozen-value contracts. Every
 * assertion can fail.
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PARTITION_STATES,
  TRI_STATES,
  roundToTick,
  resolveBoardRule,
  boardLimitRatio,
  corporateActionIdentity,
  checkFundamentalsSchema,
  FUNDAMENTALS_AVAILABLE_AT_FIELD,
  FUNDAMENTALS_REPORT_PERIOD_FIELD,
} from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = resolve(HERE, '..', '..', '..');

let failures = 0;
function check(label: string, cond: boolean, detail?: string): void {
  if (cond) {
    process.stdout.write(`  PASS  ${label}\n`);
  } else {
    failures += 1;
    process.stdout.write(`  FAIL  ${label}${detail ? `  ${detail}` : ''}\n`);
  }
}

process.stdout.write('DLV3 data contract tests\n');
process.stdout.write('=========================\n');

// partition state vocabulary
check('partition vocabulary has exactly 11 closed states', PARTITION_STATES.length === 11, `got ${PARTITION_STATES.length}`);
check('partition vocabulary contains valid and valid_empty',
  PARTITION_STATES.includes('valid') && PARTITION_STATES.includes('valid_empty'));
check('partition vocabulary distinguishes valid_empty from missing',
  PARTITION_STATES.includes('valid_empty') && PARTITION_STATES.includes('missing'));
check('tri-state vocabulary is exactly true/false/unknown',
  TRI_STATES.length === 3 && TRI_STATES.join(',') === 'true,false,unknown');

// fundamentals availability contract
check('availableAt comes from pubDate, never from statDate',
  FUNDAMENTALS_AVAILABLE_AT_FIELD === 'pubDate' &&
  FUNDAMENTALS_REPORT_PERIOD_FIELD === 'statDate' &&
  // The two constants are distinct literal types, so TS proves this at compile
  // time; the runtime check is kept because it documents the invariant.
  (FUNDAMENTALS_AVAILABLE_AT_FIELD as string) !== (FUNDAMENTALS_REPORT_PERIOD_FIELD as string));
check('schema check rejects a payload missing pubDate',
  checkFundamentalsSchema(['code', 'statDate']).ok === false &&
  checkFundamentalsSchema(['code', 'statDate']).availableAtFieldPresent === false);
check('schema check rejects a payload with no fields at all',
  checkFundamentalsSchema([]).ok === false);
check('schema check accepts the real baostock profit layout',
  checkFundamentalsSchema([
    'code', 'pubDate', 'statDate', 'roeAvg', 'npMargin', 'gpMargin',
    'netProfit', 'epsTTM', 'MBRevenue', 'totalShare', 'liqaShare',
  ]).ok === true);

// tick rounding
check('roundToTick(11.0055) === 11.01', roundToTick(11.0055) === 11.01, String(roundToTick(11.0055)));
check('roundToTick(11.0044) === 11.00', roundToTick(11.0044) === 11, String(roundToTick(11.0044)));
check('roundToTick(14.25 * 1.1) === 15.68', roundToTick(14.25 * 1.1) === 15.68, String(roundToTick(14.25 * 1.1)));
check('roundToTick(NaN) is NaN', Number.isNaN(roundToTick(Number.NaN)));

// board rules
const boardCases: Array<[string, string, boolean, string]> = [
  ['600000', '2020-01-02', false, 'main_10'],
  ['688001', '2020-01-02', false, 'star_20'],
  ['300001', '2020-08-21', false, 'chinext_10'],
  ['300001', '2020-08-24', false, 'chinext_20'],
  ['301001', '2020-09-01', false, 'chinext_20'],
  ['600000', '2020-01-02', true, 'st_5'],
  ['300001', '2020-09-01', true, 'st_5'],
  ['12345', '2020-01-02', false, 'unknown'],
];
for (const [sym, date, st, expected] of boardCases) {
  const got = resolveBoardRule(sym, date, st);
  check(`board rule ${sym}@${date} st=${st} => ${expected}`, got === expected, `got ${got}`);
}
check('unknown board has no limit ratio', boardLimitRatio('unknown') === null);
check('st_5 ratio is 0.05', boardLimitRatio('st_5') === 0.05);

// corporate action identity determinism and sensitivity
const baseId = corporateActionIdentity({
  symbol: '600000', announcementDate: '2021-01-01', recordDate: '2021-06-01',
  exDate: '2021-06-02', payoutDate: '2021-06-02', grossCashPerShare: 0.5, bonusSharesPerShare: 0,
});
const sameId = corporateActionIdentity({
  symbol: '600000', announcementDate: '2021-01-01', recordDate: '2021-06-01',
  exDate: '2021-06-02', payoutDate: '2021-06-02', grossCashPerShare: 0.5, bonusSharesPerShare: 0,
});
const diffId = corporateActionIdentity({
  symbol: '600000', announcementDate: '2021-01-01', recordDate: '2021-06-01',
  exDate: '2021-06-02', payoutDate: '2021-06-02', grossCashPerShare: 0.6, bonusSharesPerShare: 0,
});
check('identical action inputs produce the same identity', baseId === sameId);
check('a different cash amount produces a different identity', baseId !== diffId);
check('identity is a 64-hex sha256', /^[0-9a-f]{64}$/.test(baseId));

// the migration really declares the tri-state contract and the v3 tables
const migration = readFileSync(
  join(BACKEND_ROOT, 'prisma/manual-migrations/20261015_dividend_low_vol_stock_v3_pit.sql'),
  'utf-8',
);
for (const t of [
  'Dlv3IndexMembershipInterval',
  'Dlv3SecurityDailyState',
  'Dlv3PointInTimeFundamentalFact',
  'Dlv3CorporateActionFact',
  'Dlv3ResearchRunManifest',
]) {
  check(`migration creates ${t}`, migration.includes(`CREATE TABLE IF NOT EXISTS "${t}"`));
}
check('migration registers the _FamsManualMigration marker',
  migration.includes('20261015_dividend_low_vol_stock_v3_pit'));
check('migration enforces the tri-state closed set',
  migration.includes("Dlv3SecurityDailyState_tristate_chk"));
check('migration enforces the evidence-grade closed set',
  migration.includes("Dlv3IndexMembershipInterval_evidenceGrade_chk"));
check('migration declares no destructive statement',
  !/\bDROP\s+(TABLE|COLUMN|INDEX)\b/i.test(migration) && !/\bALTER\s+TABLE\b/i.test(migration));

process.stdout.write('=========================\n');
process.stdout.write(failures === 0 ? 'PASS: data contract tests\n' : `FAIL: ${failures} contract check(s)\n`);
process.exit(failures === 0 ? 0 : 1);
