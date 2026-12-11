/** Tiny raw fixtures exercising three independent normalization/readback paths, never a data candidate. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { Phase31ContractError, PHASE31_REQUEST_HISTORY_FIELDS, phase31CanonicalBytes, phase31CanonicalJson, phase31LogicalId, phase31ValidateEnvelope, phase31ValidateDataUnit, } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/contracts.js';
import { phase31EnvelopeFileName } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/transport.js';
import { phase31WriteSeal } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/seals.js';
import { phase31CreateProducerLoader, phase31ProducerReadEnvelope } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/loader.js';
import { phase31CreateVerifierLoader, phase31VerifierReadEnvelope } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/loader.js';
import { phase31ProducerUnits } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/normalize.js';
import { phase31VerifierFill, phase31VerifierPlannedUnits } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/rebuild.js';
import { phase31ParseBars, phase31ParseCalendar } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/parse.js';
import { phase31VerifierBars, phase31VerifierCalendar } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/parse.js';
import { phase31WriteFactorDiagnostics } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/diagnostics.js';
import { phase31RebuildRawUnits, phase31VerifyFactorDiagnostics } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/readback.js';
const inputTime = '2026-11-05T00:00:00.000Z';
const session = '2006-11-01';
const window = { start: '2005-11-01', end: '2026-10-28' };
const historyArgs = (code, flag) => ({ code, fields: PHASE31_REQUEST_HISTORY_FIELDS,
    start_date: window.start, end_date: window.end, frequency: 'd', adjustflag: flag });
const row = (code, flag) => [session, code, '10', '11', '9', '10.5', '10', '100', '1050', flag, '1', '1', '5', '0'];
const actionFields = ['dividPlanDate', 'dividRegDate', 'dividOperateDate', 'dividPayDate', 'dividCashPsBeforeTax', 'dividStocksPs', 'dividReserveToStockPs', 'dividStockMarketDate'];
let fixtureNumber = 0;
function fixture(baseRoot = '/work/phase31/component-checks') {
    const root = `${baseRoot}/facts-${++fixtureNumber}`;
    const rawRoot = `${root}/raw-evidence`;
    mkdirSync(rawRoot, { recursive: true });
    const write = (method, args, fields, rows, time) => {
        const id = phase31LogicalId(method, args);
        const envelope = { logicalId: id, method, args, packageVersion: '0.9.1', moduleVersion: '00.9.10',
            attemptId: 'CODEX_FIX_COMPONENT', observationTime: time, fields, rows,
            pages: [{ pageNumber: 1, rowCount: rows.length, wireReservationId: `fixture-${id}`, complete: true, errorCode: '0' }],
            status: rows.length === 0 ? 'VERIFIED_EMPTY' : 'SUCCESS', errorCode: '0', errorMessage: '', sourceKind: 'FIXTURE' };
        assert.deepEqual(phase31ValidateEnvelope(envelope), []);
        const name = phase31EnvelopeFileName(id, 1);
        writeFileSync(`${rawRoot}/${name}`, phase31CanonicalBytes(envelope));
        return name;
    };
    const calendar = write('query_trade_dates', { start_date: window.start, end_date: window.end }, ['calendar_date', 'is_trading_day'], [[session, '1']], '2026-11-05T04:00:00.000Z');
    const basic = write('query_stock_basic', { code: 'sz.000002' }, ['code', 'code_name', 'ipoDate', 'outDate', 'type', 'status'], [['sz.000002', 'fixture', '2000-01-01', '', '1', '1']], '2026-11-05T01:00:00.000Z');
    const raw = write('query_history_k_data_plus', historyArgs('sz.000002', '3'), PHASE31_REQUEST_HISTORY_FIELDS.split(','), [row('sz.000002', '3')], '2026-11-05T02:00:00.000Z');
    const qfq = write('query_history_k_data_plus', historyArgs('sz.000002', '2'), PHASE31_REQUEST_HISTORY_FIELDS.split(','), [row('sz.000002', '2')], '2026-11-05T03:00:00.000Z');
    const benchmark = write('query_history_k_data_plus', historyArgs('sh.000300', '3'), PHASE31_REQUEST_HISTORY_FIELDS.split(','), [row('sh.000300', '3')], '2026-11-05T05:00:00.000Z');
    const factor = write('query_adjust_factor', { code: 'sz.000002', start_date: window.start, end_date: window.end }, ['code', 'dividOperateDate', 'foreAdjustFactor', 'backAdjustFactor', 'adjustFactor'], [['sz.000002', session, '1', '1', '1']], '2026-11-05T07:00:00.000Z');
    const actions = new Map();
    for (let year = 2005; year <= 2026; year += 1)
        actions.set(year, write('query_dividend_data', { code: 'sz.000002', year: String(year), yearType: 'report' }, actionFields, [], '2026-11-05T06:00:00.000Z'));
    const params = { stageId: 'PHASE31-DATA-ADAPTER', attempt: 'CODEX_FIX', sealedAt: inputTime };
    const physical = phase31WriteSeal(root, 'seals/physical-denominator.json', 'physical-denominator', { fixture: true }, params);
    const universe = phase31WriteSeal(root, 'seals/m1-universe.json', 'M1-universe', { fixture: true, symbols: ['000002'] }, params);
    const physicalRef = { path: physical.relativePath, sha256: physical.fileSha256 };
    const universeRef = { path: universe.relativePath, sha256: universe.fileSha256 };
    const hide = (name) => renameSync(`${rawRoot}/${name}`, `${root}/retained-${name}.bak`);
    const mutate = (name, status, rows) => {
        const data = JSON.parse(readFileSync(`${rawRoot}/${name}`, 'utf8'));
        const actualRows = rows ?? data.rows;
        const usable = status === 'SUCCESS' || status === 'VERIFIED_EMPTY';
        const updated = { ...data, rows: actualRows, status, errorCode: usable ? '0' : 'FIXTURE_ERROR',
            pages: [{ ...data.pages[0], rowCount: actualRows.length, complete: usable, errorCode: usable ? '0' : 'FIXTURE_ERROR' }] };
        assert.deepEqual(phase31ValidateEnvelope(updated), []);
        writeFileSync(`${rawRoot}/${name}`, phase31CanonicalBytes(updated));
    };
    const pair = () => {
        const pl = phase31CreateProducerLoader({ rawRoot, evidencePrefix: 'raw-evidence', window, inputObservationTime: inputTime });
        const vl = phase31CreateVerifierLoader({ rawRoot, evidencePrefix: 'raw-evidence', window, inputObservationTime: inputTime });
        const pc = phase31ProducerReadEnvelope(rawRoot, calendar).envelope;
        const vc = phase31VerifierReadEnvelope(rawRoot, calendar).envelope;
        const sessions = phase31ParseCalendar(pc, window);
        assert.deepEqual(phase31VerifierCalendar(vc, window), sessions);
        // This helper deliberately excludes a missing benchmark from raw rather than making an envelope.
        const pb = existsSync(`${rawRoot}/${benchmark}`) ? phase31ProducerReadEnvelope(rawRoot, benchmark).envelope : null;
        const vb = existsSync(`${rawRoot}/${benchmark}`) ? phase31VerifierReadEnvelope(rawRoot, benchmark).envelope : null;
        const producerCounts = { units: 0, observed: 0, derived: 0, unknown: 0, actions: 0, duplicateActions: 0, sessionCount: 0, symbolCount: 0, unknownByReason: new Map() };
        let ph = null;
        const psource = (_symbol, key) => {
            if (key === 'universe')
                return universeRef;
            if (key === 'calendar')
                return { path: `raw-evidence/${calendar}`, sha256: pc.sourceSha256 };
            if (key === 'benchmark-p0')
                return pb === null ? physicalRef : { path: `raw-evidence/${benchmark}`, sha256: pb.sourceSha256 };
            return ph?.evidence.get(key) ?? physicalRef;
        };
        const producer = [...phase31ProducerUnits({ sessions, symbols: ['000002'],
                loadSymbol: (symbol) => { ph = pl.load(symbol); return ph; },
                benchmark: pb === null ? [] : phase31ParseBars(pb, { code: 'sh.000300', adjustflag: '3', window }),
                benchmarkObservationTime: pb?.observationTime ?? inputTime, benchmarkStatus: pb?.status ?? 'MISSING',
                calendarObservationTime: pc.observationTime, inputObservationTime: inputTime, counters: producerCounts, sourceOf: psource })].map((entry) => entry.unit);
        const verifierCounts = { units: 0, observed: 0, derived: 0, unknown: 0, actions: 0, duplicateActions: 0, sessionCount: 0, symbolCount: 0, plannedStockUnits: 0, plannedMarketUnits: 0, unknownByReason: new Map() };
        let vh = null;
        const vsource = (_symbol, key) => {
            if (key === 'universe')
                return universeRef;
            if (key === 'calendar')
                return { path: `raw-evidence/${calendar}`, sha256: vc.sourceSha256 };
            if (key === 'benchmark-p0')
                return vb === null ? physicalRef : { path: `raw-evidence/${benchmark}`, sha256: vb.sourceSha256 };
            return vh?.evidence.get(key) ?? physicalRef;
        };
        const vinput = { sessions, symbols: ['000002'], loadSymbol: (symbol) => { vh = vl.load(symbol); return vh; },
            benchmark: vb === null ? [] : phase31VerifierBars(vb, { code: 'sh.000300', adjustflag: '3', window }),
            benchmarkObservationTime: vb?.observationTime ?? inputTime, benchmarkStatus: vb?.status ?? 'MISSING',
            calendarObservationTime: vc.observationTime, inputObservationTime: inputTime, sourceOf: vsource };
        const verifier = [];
        for (const entry of phase31VerifierPlannedUnits(vinput, verifierCounts))
            verifier.push(phase31VerifierFill(entry.planned, vinput, entry.symbol, entry.resolved));
        assert.equal(producer.length, 37);
        assert.equal(verifier.length, 37);
        assert.equal(new Set(producer.map((unit) => unit.axis)).size, 16);
        assert.deepEqual(producer.map(phase31CanonicalJson), verifier.map(phase31CanonicalJson));
        const rebuilt = [...phase31RebuildRawUnits({ rawRoot, symbols: ['000002'], window,
                inputObservationTime: inputTime, physicalDenominator: physicalRef, universeSeal: universeRef })].map((entry) => entry.unit);
        assert.deepEqual(producer.map(phase31CanonicalJson), rebuilt.map(phase31CanonicalJson));
        return { producer, verifier };
    };
    return { root, rawRoot, calendar, basic, raw, qfq, benchmark, factor, actions, physicalRef, hide, mutate, pair };
}
export function runListingStateControl(baseRoot) {
    const baseline = fixture(baseRoot).pair().producer.find((unit) => unit.axis === 'listing_status');
    assert.equal(baseline.valueKind, 'DERIVED');
    for (const status of ['VERIFIED_EMPTY', 'FAILED', 'INCOMPLETE', 'MISSING']) {
        const f = fixture(baseRoot);
        if (status === 'MISSING')
            f.hide(f.basic);
        else
            f.mutate(f.basic, status, status === 'VERIFIED_EMPTY' ? [] : undefined);
        const actual = f.pair().producer.find((unit) => unit.axis === 'listing_status');
        assert.equal(actual.valueKind, 'UNKNOWN');
        assert.equal(actual.payload, null);
        assert.equal(actual.unknownReason, status === 'VERIFIED_EMPTY' ? 'listing_date_authority_missing' : `listing_provider_response_${status.toLowerCase()}`);
        assert.equal(actual.sourcePath, status === 'MISSING' ? f.physicalRef.path : `raw-evidence/${f.basic}`);
    }
}
export function runFactChecks(check) {
    check('actual listing success empty failed partial and missing remain distinct across three paths', () => runListingStateControl('/work/phase31/component-checks/listing-state'));
    check('three independent paths preserve a valid small raw fixture and all sixteen axes', () => {
        const f = fixture();
        const { producer } = f.pair();
        assert.equal(producer.filter((unit) => unit.axis === 'company_actions').length, 22);
        assert.equal(producer.find((unit) => unit.axis === 'listing_status')?.valueKind, 'DERIVED');
        assert.equal(producer.find((unit) => unit.axis === 'raw_daily_bars')?.valueKind, 'OBSERVED');
        assert.equal(producer.find((unit) => unit.axis === 'benchmark_p0_diagnostic')?.valueKind, 'OBSERVED');
    });
    check('a missing annual response keeps exactly one UNKNOWN slot with input time and real P seal', () => {
        const f = fixture();
        f.hide(f.actions.get(2005));
        const { producer } = f.pair();
        const slot = producer.find((unit) => unit.axis === 'company_actions' && unit.effectiveTime.startsWith('2005-12-31'));
        assert.ok(slot);
        assert.equal(slot.unknownReason, 'company_action_provider_response_missing');
        assert.equal(slot.observationTime, inputTime);
        assert.equal(slot.sourcePath, f.physicalRef.path);
        assert.equal(slot.sourceSha256, f.physicalRef.sha256);
        assert.equal(slot.valueKind, 'UNKNOWN');
        assert.equal(slot.payload, null);
        assert.equal(producer.filter((unit) => unit.axis === 'company_actions').length, 22);
    });
    check('failed, partial and verified-empty annual responses remain distinct while retaining slots', () => {
        const f = fixture();
        const action = (year) => [`${year}-05-01`, `${year}-05-02`, `${year}-05-03`, `${year}-05-03`, '0.5', '0', '0', ''];
        f.mutate(f.actions.get(2005), 'FAILED', [action(2005)]);
        f.mutate(f.actions.get(2006), 'INCOMPLETE', [action(2006)]);
        f.mutate(f.actions.get(2008), 'SUCCESS', [action(2008)]);
        const { producer } = f.pair();
        const actions = producer.filter((unit) => unit.axis === 'company_actions');
        assert.equal(actions.length, 22);
        assert.equal(actions.find((unit) => unit.effectiveTime.startsWith('2005-12-31'))?.unknownReason, 'company_action_provider_response_failed');
        assert.equal(actions.find((unit) => unit.effectiveTime.startsWith('2006-12-31'))?.unknownReason, 'company_action_provider_response_incomplete');
        assert.equal(actions.find((unit) => unit.effectiveTime.startsWith('2007-12-31'))?.unknownReason, 'company_action_verified_empty_or_unresolved');
        const observed = actions.filter((unit) => unit.valueKind === 'OBSERVED');
        assert.equal(observed.length, 1);
        assert.equal(observed[0].payload?.cashPerShare, 0.5);
    });
    check('missing raw, qfq, master and P0 cannot shrink the denominator or lose raw/qfq identity', () => {
        const f = fixture();
        for (const name of [f.raw, f.qfq, f.basic, f.benchmark])
            f.hide(name);
        const { producer } = f.pair();
        for (const axis of ['raw_daily_bars', 'qfq_daily_bars', 'listing_status', 'benchmark_p0_diagnostic']) {
            const unit = producer.find((row) => row.axis === axis);
            assert.equal(unit.valueKind, 'UNKNOWN');
            assert.equal(unit.observationTime, inputTime);
            assert.equal(unit.sourcePath, f.physicalRef.path);
        }
        assert.equal(producer.find((unit) => unit.axis === 'raw_daily_bars')?.adjustType, 'raw');
        assert.equal(producer.find((unit) => unit.axis === 'qfq_daily_bars')?.adjustType, 'qfq');
    });
    check('FAILED rows cannot become observed bars/P0 or derived listing facts', () => {
        const f = fixture();
        for (const name of [f.raw, f.qfq, f.basic, f.benchmark])
            f.mutate(name, 'FAILED');
        const { producer } = f.pair();
        for (const axis of ['raw_daily_bars', 'qfq_daily_bars', 'listing_status', 'benchmark_p0_diagnostic']) {
            const unit = producer.find((row) => row.axis === axis);
            assert.equal(unit.valueKind, 'UNKNOWN');
            assert.ok(unit.unknownReason?.endsWith('_provider_response_failed'));
            assert.ok(unit.sourcePath.startsWith('raw-evidence/'));
        }
    });
    check('a verified-empty master preserves an unknown listing instead of crashing', () => {
        const f = fixture();
        f.mutate(f.basic, 'VERIFIED_EMPTY', []);
        const { producer } = f.pair();
        assert.equal(producer.find((unit) => unit.axis === 'listing_status')?.valueKind, 'UNKNOWN');
    });
    check('missing action columns retain UNKNOWN rows and named source fields across all three paths', () => {
        const f = fixture();
        const name = f.actions.get(2005);
        f.mutate(name, 'SUCCESS', [['2005-05-01', '2005-05-02', '2005-05-03', '2005-05-03', '0.5', '0', '0', '']]);
        const path = `${f.rawRoot}/${name}`;
        const envelope = JSON.parse(readFileSync(path, 'utf8'));
        const dropped = new Set(['dividPlanDate', 'dividCashPsBeforeTax']);
        const keep = envelope.fields.map((field, index) => ({ field, index })).filter(({ field }) => !dropped.has(field));
        const changed = { ...envelope, fields: keep.map(({ field }) => field), rows: envelope.rows.map((values) => keep.map(({ index }) => values[index])) };
        assert.deepEqual(phase31ValidateEnvelope(changed), []);
        writeFileSync(path, phase31CanonicalBytes(changed));
        const { producer } = f.pair();
        const action = producer.find((unit) => unit.axis === 'company_actions' && unit.sessionDate === '2005-05-03');
        assert.equal(action.valueKind, 'UNKNOWN');
        assert.equal(action.unknownReason, 'company_action_required_fields_missing:announcementDate,cashPerShareBeforeTax');
        assert.equal(action.payload, null);
        assert.equal(action.sourcePath, `raw-evidence/${name}`);
    });
    check('different invalid provider strings cannot collapse into a duplicate UNKNOWN action', () => {
        const f = fixture();
        const rows = ['not-a-number', 'still-not-a-number'].map((cash) => ['2005-05-01', '2005-05-02', '2005-05-03', '2005-05-03', cash, '0', '0', '']);
        f.mutate(f.actions.get(2005), 'SUCCESS', rows);
        const conflict = (error) => error instanceof Phase31ContractError && error.rule === 'action-conflict';
        assert.throws(() => f.pair(), conflict);
        const vl = phase31CreateVerifierLoader({ rawRoot: f.rawRoot, evidencePrefix: 'raw-evidence', window, inputObservationTime: inputTime });
        const vinput = { sessions: [session], symbols: ['000002'], loadSymbol: (symbol) => vl.load(symbol),
            benchmark: [], benchmarkObservationTime: inputTime, benchmarkStatus: 'MISSING',
            calendarObservationTime: inputTime, inputObservationTime: inputTime,
            sourceOf: () => f.physicalRef };
        const counts = { units: 0, observed: 0, derived: 0, unknown: 0, actions: 0, duplicateActions: 0, sessionCount: 0, symbolCount: 0, plannedStockUnits: 0, plannedMarketUnits: 0, unknownByReason: new Map() };
        assert.throws(() => [...phase31VerifierPlannedUnits(vinput, counts)], conflict);
        assert.throws(() => [...phase31RebuildRawUnits({ rawRoot: f.rawRoot, symbols: ['000002'], window,
                inputObservationTime: inputTime, physicalDenominator: f.physicalRef,
                universeSeal: { path: 'seals/m1-universe.json', sha256: f.physicalRef.sha256 } })], conflict);
    });
    check('source-bound factor diagnostics are independently rebuilt without a PIT or performance claim', () => {
        const f = fixture();
        const params = { rawRoot: f.rawRoot, symbols: ['000002'], physicalDenominator: f.physicalRef, inputObservationTime: inputTime };
        const report = phase31WriteFactorDiagnostics({ ...params, outputRoot: `${f.root}/diagnostics` });
        assert.equal(phase31VerifyFactorDiagnostics({ ...params, reportPath: report.path }), 1);
        const data = JSON.parse(readFileSync(report.path, 'utf8'));
        assert.equal(data.assessment, 'DESCRIPTIVE_ONLY_NO_PIT_OR_FORMAL_ELIGIBILITY');
        assert.equal(data.pairedSessions[0].qfqToRawRatio, 1);
        assert.equal(data.factorRows[0].foreAdjustFactor, 1);
        assert.equal(data.sources.factor.sourcePath, `raw-evidence/${f.factor}`);
    });
    check('a changed diagnostic ratio or changed factor source cannot survive independent readback', () => {
        const f = fixture();
        const params = { rawRoot: f.rawRoot, symbols: ['000002'], physicalDenominator: f.physicalRef, inputObservationTime: inputTime };
        const report = phase31WriteFactorDiagnostics({ ...params, outputRoot: `${f.root}/diagnostics` });
        const saved = readFileSync(report.path);
        const data = JSON.parse(saved.toString('utf8'));
        data.pairedSessions[0].qfqToRawRatio = 2;
        writeFileSync(report.path, phase31CanonicalBytes(data));
        const rejected = (error) => error instanceof Phase31ContractError && error.rule === 'factor-diagnostic';
        assert.throws(() => phase31VerifyFactorDiagnostics({ ...params, reportPath: report.path }), rejected);
        writeFileSync(report.path, saved);
        f.mutate(f.factor, 'SUCCESS', [['sz.000002', session, '1.1', '1', '1']]);
        assert.throws(() => phase31VerifyFactorDiagnostics({ ...params, reportPath: report.path }), rejected);
        const replacement = phase31WriteFactorDiagnostics({ ...params, outputRoot: `${f.root}/diagnostics-updated` });
        assert.equal(phase31VerifyFactorDiagnostics({ ...params, reportPath: replacement.path }), 1);
        assert.notEqual(replacement.sha256, report.sha256);
    });
    check('missing factors and FAILED qfq stay unavailable in descriptive diagnostics', () => {
        const f = fixture();
        f.hide(f.factor);
        f.mutate(f.qfq, 'FAILED');
        const params = { rawRoot: f.rawRoot, symbols: ['000002'], physicalDenominator: f.physicalRef, inputObservationTime: inputTime };
        const report = phase31WriteFactorDiagnostics({ ...params, outputRoot: `${f.root}/diagnostics` });
        assert.equal(phase31VerifyFactorDiagnostics({ ...params, reportPath: report.path }), 1);
        const data = JSON.parse(readFileSync(report.path, 'utf8'));
        assert.equal(data.sources.factor.status, 'MISSING');
        assert.equal(data.sources.factor.sourcePath, f.physicalRef.path);
        assert.equal(data.sources.qfq.status, 'FAILED');
        assert.equal(data.pairedSessions.length, 0);
        assert.equal(data.factorRows.length, 0);
        assert.deepEqual(data.rawOnlyDates, [session]);
        assert.equal(data.ratioRange.min, null);
        assert.equal(data.ratioRange.max, null);
    });
    check('the actual stage schema rejects historical membership/group projections and official benchmark substitution', () => {
        const { producer } = fixture().pair();
        for (const axis of ['pit_membership', 'industry_classification', 'benchmark_b0', 'benchmark_b1', 'dated_order_lot_rule']) {
            const unit = producer.find((entry) => entry.axis === axis);
            assert.deepEqual(phase31ValidateDataUnit(unit), []);
            const forged = { ...unit, valueKind: 'OBSERVED', grade: 'C', unknownReason: null, payload: { currentLabel: true } };
            assert.ok(phase31ValidateDataUnit(forged).some((failure) => failure.startsWith('stage-policy:')));
        }
        const p0 = producer.find((entry) => entry.axis === 'benchmark_p0_diagnostic');
        assert.deepEqual(phase31ValidateDataUnit(p0), []);
        assert.ok(phase31ValidateDataUnit({ ...p0, axis: 'benchmark_b0' }).some((failure) => failure.startsWith('stage-policy:')));
        assert.ok(phase31ValidateDataUnit({ ...p0, evidenceProfile: 'FORMAL', exposureStatus: 'UNEXPOSED' }).some((failure) => failure.startsWith('stage-policy:')));
    });
    check('FAILED calendar rows never confirm sessions in any of the three parsers', () => {
        const f = fixture();
        f.mutate(f.calendar, 'FAILED');
        const p = phase31ProducerReadEnvelope(f.rawRoot, f.calendar).envelope;
        const v = phase31VerifierReadEnvelope(f.rawRoot, f.calendar).envelope;
        const unavailable = (error) => error instanceof Phase31ContractError && error.rule === 'calendar-unavailable';
        assert.throws(() => phase31ParseCalendar(p, window), unavailable);
        assert.throws(() => phase31VerifierCalendar(v, window), unavailable);
        assert.throws(() => [...phase31RebuildRawUnits({ rawRoot: f.rawRoot, symbols: ['000002'], window,
                inputObservationTime: inputTime, physicalDenominator: f.physicalRef,
                universeSeal: { path: 'seals/m1-universe.json', sha256: f.physicalRef.sha256 } })], unavailable);
    });
}
//# sourceMappingURL=elg-d1-codex-facts-checks.js.map