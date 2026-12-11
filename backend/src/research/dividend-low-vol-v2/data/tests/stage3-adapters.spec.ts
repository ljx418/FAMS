import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  compareSameModeSeries,
  coverageAgainstCalendar,
  mergePages,
  parseCsindexPerformance,
  parseEastmoneyQfq,
  parseSinaRaw,
  parseTencentPage,
  sha256Bytes,
  stableJson,
} from '../sources.js';

type Test = { name: string; run: () => void };
const tests: Test[] = [];
const test = (name: string, run: () => void) => tests.push({ name, run });

const row = (date: string, close: number) => ({ date, open: close, high: close, low: close, close, volume: 1 });

test('Sina adapter parses and orders raw rows', () => {
  const rows = parseSinaRaw('[{"day":"2024-01-02","open":"1","high":"1.1","low":"0.9","close":"1.05","volume":"10"}]');
  assert.deepEqual(rows, [{ date: '2024-01-02', open: 1, high: 1.1, low: 0.9, close: 1.05, volume: 10 }]);
});

test('Tencent adapters keep qfq and bfq as distinct explicit modes', () => {
  const body = JSON.stringify({ code: 0, data: { sh512890: {
    qfqday: [['2024-01-02', '0.9', '1.0', '1.1', '0.8', '10']],
    day: [['2024-01-02', '1.9', '2.0', '2.1', '1.8', '10']],
  } } });
  assert.equal(parseTencentPage(body, 'sh512890', 'qfq')[0]?.close, 1);
  assert.equal(parseTencentPage(body, 'sh512890', 'bfq')[0]?.close, 2);
});

test('Tencent pagination merge deduplicates and sorts dates', () => {
  assert.deepEqual(mergePages([[row('2024-01-02', 2)], [row('2024-01-01', 1), row('2024-01-02', 2)]]).map((item) => item.date), [
    '2024-01-01', '2024-01-02',
  ]);
});

test('CSIndex adapter enforces official code and Chinese name', () => {
  const body = JSON.stringify({ code: '200', data: [{
    tradeDate: '20240102', indexCode: 'H00300', indexNameCnAll: '沪深300全收益指数', close: 5000,
  }] });
  assert.throws(() => parseCsindexPerformance(body, { code: 'H30269', name: '中证红利低波动指数' }), /code mismatch/);
});

test('official dividend-low-vol code and name preserve price versus total-return semantics', () => {
  const priceBody = JSON.stringify({ code: '200', data: [
    { tradeDate: '20240102', indexCode: 'H30269', indexNameCnAll: '中证红利低波动指数', close: 1000 },
    { tradeDate: '20240103', indexCode: 'H30269', indexNameCnAll: '中证红利低波动指数', close: 1001 },
  ] });
  const totalReturnBody = JSON.stringify({ code: '200', data: [
    { tradeDate: '20240102', indexCode: 'H20269', indexNameCnAll: '中证红利低波动全收益指数', close: 2000 },
    { tradeDate: '20240103', indexCode: 'H20269', indexNameCnAll: '中证红利低波动全收益指数', close: 2002 },
  ] });
  assert.equal(parseCsindexPerformance(priceBody, { code: 'H30269', name: '中证红利低波动指数' })[0]?.indexCode, 'H30269');
  assert.equal(parseCsindexPerformance(totalReturnBody, { code: 'H20269', name: '中证红利低波动全收益指数' })[0]?.indexCode, 'H20269');
  assert.throws(() => parseCsindexPerformance(priceBody, { code: 'H20269', name: '中证红利低波动全收益指数' }), /code mismatch/);
  assert.throws(() => parseCsindexPerformance(totalReturnBody, { code: 'H30269', name: '中证红利低波动指数' }), /code mismatch/);
});

test('Eastmoney qfq adapter parses kline strings', () => {
  const rows = parseEastmoneyQfq(JSON.stringify({ data: { klines: ['2024-01-02,1,1.05,1.1,0.9,10'] } }));
  assert.equal(rows[0]?.close, 1.05);
});

test('same-mode comparison reports dates and OHLC tolerances separately', () => {
  const result = compareSameModeSeries([row('2024-01-01', 1), row('2024-01-02', 2)], [row('2024-01-01', 1), row('2024-01-02', 2.02)], {
    dateOverlapMinimumPct: 100,
    closeRelativeErrorMaximumPct: 0.5,
  });
  assert.equal(result.overlappingDates, 2);
  assert.equal(result.primaryOnlyDates, 0);
  assert.equal(result.status, 'conflict');
  assert.equal(result.close.samplesOverTolerance, 1);
});

test('coverage uses an explicit reference trading calendar', () => {
  const result = coverageAgainstCalendar([row('2024-01-01', 1), row('2024-01-03', 1)], ['2024-01-01', '2024-01-02', '2024-01-03']);
  assert.equal(result.missingTradingDays, 1);
  assert.deepEqual(result.missingDates, ['2024-01-02']);
});

test('same normalized input replay is byte-identical', () => {
  const normalized = { schemaVersion: 'test.v1', rows: mergePages([[row('2024-01-02', 2)], [row('2024-01-01', 1)]]) };
  const first = stableJson(normalized);
  const second = stableJson({ schemaVersion: 'test.v1', rows: mergePages([[row('2024-01-02', 2)], [row('2024-01-01', 1)]]) });
  assert.equal(first, second);
  assert.equal(sha256Bytes(first), sha256Bytes(second));
});

test('frozen snapshot index hashes every listed raw response before parsing', () => {
  const inputsDir = join(process.cwd(), 'src/research/dividend-low-vol-v2/data/inputs');
  const indexPath = join(inputsDir, 'stage-3-snapshot-index.json');
  if (!existsSync(indexPath)) return;
  const snapshot = JSON.parse(readFileSync(indexPath, 'utf8')) as { captures: Array<{ file: string; sha256: string }> };
  assert.ok(snapshot.captures.length >= 7);
  for (const capture of snapshot.captures) {
    const bytes = readFileSync(join(inputsDir, capture.file));
    assert.equal(sha256Bytes(bytes), capture.sha256, capture.file);
  }
});

test('frozen official snapshots retain distinct H30269 price and H20269 total-return identities', () => {
  const inputsDir = join(process.cwd(), 'src/research/dividend-low-vol-v2/data/inputs');
  const indexPath = join(inputsDir, 'stage-3-snapshot-index.json');
  if (!existsSync(indexPath)) return;
  const snapshot = JSON.parse(readFileSync(indexPath, 'utf8')) as { captures: Array<{ sourceId: string; file: string }> };
  const priceCapture = snapshot.captures.find((item) => item.sourceId === 'csindex_official_H30269');
  const totalReturnCapture = snapshot.captures.find((item) => item.sourceId === 'csindex_official_H20269');
  assert.ok(priceCapture, 'H30269 official price-index capture missing');
  assert.ok(totalReturnCapture, 'H20269 official total-return capture missing');
  const priceRows = parseCsindexPerformance(readFileSync(join(inputsDir, priceCapture.file), 'utf8'), {
    code: 'H30269', name: '中证红利低波动指数',
  });
  const totalReturnRows = parseCsindexPerformance(readFileSync(join(inputsDir, totalReturnCapture.file), 'utf8'), {
    code: 'H20269', name: '中证红利低波动全收益指数',
  });
  assert.equal(priceRows.length, 2618);
  assert.equal(totalReturnRows.length, 2618);
  assert.equal(priceRows[0]?.date, '2016-01-01');
  assert.equal(totalReturnRows[0]?.date, '2016-01-01');
  assert.equal(priceRows.at(-1)?.date, '2026-10-14');
  assert.equal(totalReturnRows.at(-1)?.date, '2026-10-14');
});

let passed = 0;
for (const item of tests) {
  try {
    item.run();
    passed += 1;
    process.stdout.write(`PASS ${item.name}\n`);
  } catch (error) {
    process.stderr.write(`FAIL ${item.name}\n${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  }
}
process.stdout.write(`\n== ${passed} passed, ${tests.length - passed} failed ==\n`);
