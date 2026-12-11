/** Real raw-response/collection controls. UNKNOWN is an output state, never a fabricated throw. */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { phase31CanonicalJson, phase31LogicalId, phase31UnitId } from './contracts.js';
import { phase31FixedClock, phase31Request } from './transport.js';
import { phase31WriteSeal } from './seals.js';
import { phase31ProducerPhase } from './producer/phase.js';
import { phase31CreateVerifierLoader } from './verifier/loader.js';
import { phase31VerifierResolveActions, type Phase31VerifierCounts } from './verifier/rebuild.js';
import { phase31ShardRowStream } from './roots.js';
import { phase31RebuildRawUnits } from './readback.js';
import type { Phase31ControlResult } from './controls.js';

const time = '2026-11-05T00:00:00.000Z';
const window = { start: '2005-11-01', end: '2026-10-28' };
const symbol = '600000';
const fields = ['dividPlanDate', 'dividRegDate', 'dividOperateDate', 'dividPayDate', 'dividCashPsBeforeTax', 'dividStocksPs', 'dividReserveToStockPs', 'dividStockMarketDate'];
async function collect(root: string, rows: string[][], state: 'SUCCESS' | 'MISSING' | 'FAILED' | 'INCOMPLETE' | 'VERIFIED_EMPTY' = 'SUCCESS') {
  mkdirSync(root, { recursive: true });
  const rawRoot = resolve(root, 'raw-evidence');
  const request = async (method: string, args: Record<string, unknown>, columns: string[], values: string[][]) => phase31Request({
    logicalId: phase31LogicalId(method, args), method, args, attemptId: 'CODEX_FIX_ACTION_CONTROL', attemptNo: 1,
    observationTime: time, packageVersion: '0.9.1', moduleVersion: '00.9.10', sourceKind: 'FIXTURE', clock: phase31FixedClock(),
    ledgerPath: resolve(root, 'attempt-ledger.jsonl'), budgetPath: resolve(root, 'wire-budget.jsonl'), envelopeRoot: rawRoot, budgetLimit: 100,
    provider: { page: (_logicalId, _method, _args, pageNumber) => {
      const action = method === 'query_dividend_data';
      const failed = action && (state === 'FAILED' || (state === 'INCOMPLETE' && pageNumber === 2));
      return { fields: columns, rows: action && (state === 'VERIFIED_EMPTY' || state === 'FAILED') ? [] : failed && pageNumber === 2 ? [] : values,
        morePages: action && state === 'INCOMPLETE' && pageNumber === 1,
        outcome: failed ? 'PERMANENT' : 'SUCCESS', errorCode: failed ? 'FIXTURE_FAILURE' : '0', errorMessage: failed ? 'fixture terminal failure' : '' };
    } },
  });
  await request('query_trade_dates', { start_date: window.start, end_date: window.end }, ['calendar_date', 'is_trading_day'], [['2020-05-08', '1']]);
  const response = state === 'MISSING' ? null : await request('query_dividend_data', { code: 'sh.600000', year: '2020', yearType: 'report' }, fields, rows);
  if (response !== null && response.envelopePath === null) throw new Error('action control produced no physical response');
  const options = { stageId: 'PHASE31-DATA-ADAPTER', attempt: 'CODEX_FIX', sealedAt: time };
  const p = phase31WriteSeal(root, 'seals/physical-denominator.json', 'physical-denominator', { sourceKind: 'FIXTURE', profile: 'one-symbol-action-control' }, options);
  const m1 = phase31WriteSeal(root, 'seals/m1-universe.json', 'M1-universe', { sourceKind: 'FIXTURE', profile: 'one-symbol-action-control', symbols: [symbol] }, options);
  const physicalDenominator = { path: p.relativePath, sha256: p.fileSha256 };
  const universeSeal = { path: m1.relativePath, sha256: m1.fileSha256 };
  const outputRoot = resolve(root, 'producer');
  const report = phase31ProducerPhase({ rawRoot, outputRoot, symbols: [symbol], window, inputObservationTime: time,
    evidencePrefix: 'raw-evidence', physicalDenominator, universeSeal });
  if (report.validationFailures.length !== 0) throw new Error(`action control produced invalid units: ${report.validationFailures.join(';')}`);
  const source = response === null ? physicalDenominator.path : `raw-evidence/${response.envelopePath}`;
  const selected = (unit: Record<string, unknown>) => unit['axis'] === 'company_actions' && String(unit['effectiveTime']).startsWith('2020-');
  const produced = [...phase31ShardRowStream(outputRoot, 'data-units')].filter(selected);
  const rebuilt = [...phase31RebuildRawUnits({ rawRoot, symbols: [symbol], window, inputObservationTime: time, physicalDenominator, universeSeal })]
    .map((entry) => entry.unit).filter(selected);
  if (phase31CanonicalJson(produced) !== phase31CanonicalJson(rebuilt)) throw new Error('producer and independent raw readback disagree');
  const loader = phase31CreateVerifierLoader({ rawRoot, evidencePrefix: 'raw-evidence', window, inputObservationTime: time });
  const group = loader.load(symbol).actions.find((entry) => entry.year === 2020)!;
  const counts: Phase31VerifierCounts = { units: 0, observed: 0, derived: 0, unknown: 0, actions: 0, duplicateActions: 0, sessionCount: 0, symbolCount: 0, plannedStockUnits: 0, plannedMarketUnits: 0, unknownByReason: new Map() };
  const verified = phase31VerifierResolveActions(symbol, group, counts);
  if (verified.length !== produced.length || verified.some((entry, index) => entry.valueKind !== produced[index]!['valueKind'])) throw new Error('verifier action collection disagrees');
  return { produced, verified, source, sourceSha256: response?.envelopeSha256 ?? physicalDenominator.sha256 };
}

export async function phase31RunActionStateControls(scratch: string): Promise<readonly Phase31ControlResult[]> {
  const results: Phase31ControlResult[] = [];
  for (const id of ['A09-F3', 'A09-F4']) {
    let twinAccepted = false;
    try {
      const base = id === 'A09-F3'
        ? [['2020-05-06', '2020-05-07', '2020-05-08', '2020-05-08', '0.3', '0', '0', '']]
        : [['2020-05-06', '2020-05-07', '2020-05-08', '', '0', '0.5', '0.6', '2020-05-08']];
      const twin = await collect(resolve(scratch, `${id}-twin`), base);
      twinAccepted = twin.produced.length === 1 && twin.produced[0]!['valueKind'] === 'OBSERVED';
      if (!twinAccepted) throw new Error('the actual unmutated collection did not produce an observed action');
      const changed = id === 'A09-F3'
        ? [['2020-05-06', '', '', '', '0.3', '0', '0', ''], ['2020-05-06', '', '', '', '0.4', '0', '0', '']]
        : [['2020-05-06', '2020-05-07', '2020-05-08', '', '0', '-0.5', '0.6', '2020-05-08']];
      const actual = await collect(resolve(scratch, `${id}-mutation`), changed);
      const expectedCount = id === 'A09-F3' ? 2 : 1;
      if (actual.produced.length !== expectedCount || actual.produced.some((unit) => unit['valueKind'] !== 'UNKNOWN' || unit['payload'] !== null)) throw new Error('mutation was promoted, merged or lost');
      if (id === 'A09-F3') {
        const expected = [0, 1].map((index) => phase31UnitId({ axis: 'company_actions', symbol, sessionDate: null, adjustType: 'none', actionKey: `${symbol}|2020|UNRESOLVED_ROW:${index}` })).sort();
        if (phase31CanonicalJson(actual.produced.map((unit) => unit['unitId']).sort()) !== phase31CanonicalJson(expected)) throw new Error('unresolved provider row identities were not retained');
      } else if (actual.produced[0]!['unknownReason'] !== 'company_action_required_fields_missing:shareRatio') throw new Error('negative component has the wrong unresolved reason');
      results.push({ id, name: id === 'A09-F3' ? 'actual collections preserve two unresolved row identities' : 'raw negative stock component cannot be masked by a positive reserve component',
        kind: 'falsifying', ok: true, expectedRule: 'UNKNOWN', observedRule: 'UNKNOWN', twinAccepted,
        detail: `three actual paths retain ${expectedCount} UNKNOWN rows; raw source ${actual.sourceSha256}` });
    } catch (error) {
      results.push({ id, name: 'actual action-state control', kind: 'falsifying', ok: false, expectedRule: 'UNKNOWN',
        observedRule: (error as { rule?: string }).rule ?? (error as Error).name, twinAccepted, detail: String(error) });
    }
  }
  let twinAccepted = false;
  try {
    const rows = [['2020-05-06', '2020-05-07', '2020-05-08', '2020-05-08', '0.3', '0', '0', '']];
    const twin = await collect(resolve(scratch, 'A09-F5-twin'), rows);
    twinAccepted = twin.produced.length === 1 && twin.produced[0]!['valueKind'] === 'OBSERVED';
    if (!twinAccepted) throw new Error('complete action twin is not observed');
    const reasons = new Set<string>();
    for (const state of ['MISSING', 'FAILED', 'INCOMPLETE', 'VERIFIED_EMPTY'] as const) {
      const actual = await collect(resolve(scratch, `A09-F5-${state}`), rows, state);
      const expected = state === 'MISSING' ? 'company_action_provider_response_missing' : state === 'FAILED' ? 'company_action_provider_response_failed'
        : state === 'INCOMPLETE' ? 'company_action_provider_response_incomplete' : 'company_action_verified_empty_or_unresolved';
      if (actual.produced.length !== 1 || actual.produced[0]!['valueKind'] !== 'UNKNOWN' || actual.produced[0]!['payload'] !== null
        || actual.produced[0]!['unknownReason'] !== expected || actual.produced[0]!['sourcePath'] !== actual.source
        || actual.produced[0]!['sourceSha256'] !== actual.sourceSha256) throw new Error(`${state} lost its slot, provenance or distinct unknown reason`);
      reasons.add(expected);
    }
    if (reasons.size !== 4) throw new Error('annual unavailable states collapsed');
    results.push({ id: 'A09-F5', name: 'missing failed partial and verified-empty annual responses retain distinct UNKNOWN slots', kind: 'falsifying',
      ok: true, expectedRule: 'UNKNOWN', observedRule: 'UNKNOWN', twinAccepted, detail: 'actual transport and three collection paths preserve each 2020 symbol-year and its real raw/P-seal provenance' });
  } catch (error) {
    results.push({ id: 'A09-F5', name: 'annual unavailable state collection', kind: 'falsifying', ok: false,
      expectedRule: 'UNKNOWN', observedRule: (error as Error).name, twinAccepted, detail: String(error) });
  }
  return results;
}
