#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import {
  assertCashflowSemanticAddon,
  assertDividendLineageLink,
  assertReplayIdentitySet,
  enhanceCashflowRow,
  linkDividendReportPeriod,
  normalizeDividendLineage,
  Stage7a1Error,
  type CashflowSemanticAddonRow,
  type DividendLineageLink,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a1-input-enhancement.js';

const outputIndex = process.argv.indexOf('--output');
const output = outputIndex >= 0 ? process.argv[outputIndex + 1] : undefined;
const base = { symbol: '600036', reportPeriod: '2023-12-31', availableAt: '2024-03-26', values: { CFOToNP: { rawValue: '0.8', value: null, canonicalUnit: 'unknown', transformId: 'identity', usable: false } } };
const source = normalizeDividendLineage({ SECURITY_CODE: '600036', REPORT_DATE: '2023-12-31', NOTICE_DATE: '2024-07-04', PLAN_NOTICE_DATE: '2024-03-26', EQUITY_RECORD_DATE: '2024-07-10', EX_DIVIDEND_DATE: '2024-07-11', PRETAX_BONUS_RMB: 19.72, BONUS_RATIO: 0, IT_RATIO: 0 });
const action = { eventKey: 'a', symbol: '600036', announcementDate: '2024-03-26', recordDate: '2024-07-10', exDate: '2024-07-11', cashDividendPerShare: 1.972, stockDividendPerShare: 0, reserveToStockPerShare: 0, conflict: false };

interface CaseResult { id: string; controlClean: boolean; faultRefused: boolean; stateChanged: boolean; recoveryIdentical: boolean; observedGuard: string | null; expectedGuard: string }
const cases: CaseResult[] = [];
const execute = (fn: () => void): { clean: boolean; guard: string | null } => {
  try { fn(); return { clean: true, guard: null }; }
  catch (error) { return { clean: false, guard: error instanceof Stage7a1Error ? error.code : 'UNEXPECTED_ERROR' }; }
};
const run = (id: string, expectedGuard: string, control: () => void, fault: () => void, recovery: () => void): void => {
  const controlResult = execute(control);
  const faultResult = execute(fault);
  const recoveryResult = execute(recovery);
  cases.push({
    id,
    controlClean: controlResult.clean,
    faultRefused: !faultResult.clean && faultResult.guard === expectedGuard,
    stateChanged: controlResult.guard !== faultResult.guard,
    recoveryIdentical: recoveryResult.clean === controlResult.clean && recoveryResult.guard === controlResult.guard,
    observedGuard: faultResult.guard,
    expectedGuard,
  });
};

const cashAddon = enhanceCashflowRow(base);
run('F01-percent-rescale', 'STAGE7A1_CASHFLOW_SEMANTICS_MISMATCH',
  () => assertCashflowSemanticAddon(base, cashAddon),
  () => assertCashflowSemanticAddon(base, { ...cashAddon, value: cashAddon.value! * 100 }),
  () => assertCashflowSemanticAddon(base, cashAddon));
const missingBase = { ...base, values: { CFOToNP: { ...base.values.CFOToNP, rawValue: '' } } };
const missingAddon = enhanceCashflowRow(missingBase);
run('F02-empty-zero', 'STAGE7A1_CASHFLOW_SEMANTICS_MISMATCH',
  () => assertCashflowSemanticAddon(missingBase, missingAddon),
  () => assertCashflowSemanticAddon(missingBase, { ...missingAddon, value: 0, usable: true } as CashflowSemanticAddonRow),
  () => assertCashflowSemanticAddon(missingBase, missingAddon));
const link = linkDividendReportPeriod(action, [source]);
run('F03-per-ten', 'STAGE7A1_DIVIDEND_LINEAGE_MISMATCH',
  () => assertDividendLineageLink(action, [source], link),
  () => assertDividendLineageLink({ ...action, cashDividendPerShare: 19.72 }, [source], link),
  () => assertDividendLineageLink(action, [source], link));
run('F04-report-year-guess', 'STAGE7A1_DIVIDEND_LINEAGE_MISMATCH',
  () => assertDividendLineageLink(action, [source], link),
  () => assertDividendLineageLink(action, [source], { ...link, reportPeriod: '2024-12-31' }),
  () => assertDividendLineageLink(action, [source], link));
const unmatchedAction = { ...action, cashDividendPerShare: 9 };
const unmatched = linkDividendReportPeriod(unmatchedAction, [source]);
run('F05-unmatched-pick', 'STAGE7A1_DIVIDEND_LINEAGE_MISMATCH',
  () => assertDividendLineageLink(unmatchedAction, [source], unmatched),
  () => assertDividendLineageLink(unmatchedAction, [source], { ...unmatched, status: 'linked', reportPeriod: '2023-12-31', sourceIdentities: [source.sourceIdentity] } as DividendLineageLink),
  () => assertDividendLineageLink(unmatchedAction, [source], unmatched));
const ambiguousSource = { ...source, reportPeriod: '2022-12-31', sourceIdentity: `${source.sourceIdentity}-other` };
const ambiguous = linkDividendReportPeriod(action, [source, ambiguousSource]);
run('F06-ambiguous-pick', 'STAGE7A1_DIVIDEND_LINEAGE_MISMATCH',
  () => assertDividendLineageLink(action, [source, ambiguousSource], ambiguous),
  () => assertDividendLineageLink(action, [source, ambiguousSource], { ...ambiguous, status: 'linked', reportPeriod: source.reportPeriod, sourceIdentities: [source.sourceIdentity] } as DividendLineageLink),
  () => assertDividendLineageLink(action, [source, ambiguousSource], ambiguous));
run('F07-future-notice', 'STAGE7A1_DIVIDEND_FUTURE_ROW',
  () => { normalizeDividendLineage({ SECURITY_CODE: '600036', REPORT_DATE: '2023-12-31', NOTICE_DATE: '2024-09-30' }); },
  () => { normalizeDividendLineage({ SECURITY_CODE: '600036', REPORT_DATE: '2023-12-31', NOTICE_DATE: '2024-10-01' }); },
  () => { normalizeDividendLineage({ SECURITY_CODE: '600036', REPORT_DATE: '2023-12-31', NOTICE_DATE: '2024-09-30' }); });
const dates = ['2024-08-30', '2024-09-30'];
const members = new Map<string, readonly string[]>(dates.map((date) => [date, ['600036', '601398']]));
const identities = dates.flatMap((decisionAt) => members.get(decisionAt)!.map((symbol) => ({ decisionAt, symbol })));
run('F08-denominator-shrink', 'STAGE7A1_REPLAY_IDENTITY_MISMATCH',
  () => assertReplayIdentitySet(dates, members, identities),
  () => assertReplayIdentitySet(dates, members, identities.slice(1)),
  () => assertReplayIdentitySet(dates, members, identities));
run('F09-holdout-identity', 'STAGE7A1_HOLDOUT_READ_FORBIDDEN',
  () => assertReplayIdentitySet(dates, members, identities),
  () => assertReplayIdentitySet(['2025-10-31'], new Map([['2025-10-31', ['600036']]]), [{ decisionAt: '2025-10-31', symbol: '600036' }]),
  () => assertReplayIdentitySet(dates, members, identities));

const passed = cases.filter((item) => item.controlClean && item.faultRefused && item.stateChanged && item.recoveryIdentical).length;
const result = { schemaVersion: 'dlv3.stage7a1.falsification.v2', passed, failed: cases.length - passed, skipped: 0, cases };
if (output) writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result));
if (result.failed) process.exitCode = 1;
