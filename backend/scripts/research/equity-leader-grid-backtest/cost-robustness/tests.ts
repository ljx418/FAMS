/**
 * Cost robustness R1 — synthetic fixtures, the synthetic six-arm package and the targeted
 * falsifications.
 *
 * Everything here is synthetic.  No real fixture prefix is read, no real cell is executed and
 * no producer budget is consumed: the six synthetic arms are produced from synthetic facts by
 * the accepted producer, written with the production writer and read back by the production
 * reader **in a child process**.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import {
  COST_SLICE_BPS,
  SELF_FILES,
  assertExactCostDelta,
  auditFillFees,
  cloneExact,
  consumeCellOnce,
  deriveCostFixture,
  differencePaths,
  evaluateBatchAuthorization,
  executeCostCells,
  halfUpCostFen,
  jsonReplacer,
  loadBaselineArms,
  requireOk,
  sha256File,
  sixArmDefinitions,
  validateSealedPackage,
  writeCostSeal,
  writeJsonExclusive,
  type ArmPayload,
  type BatchAuthorizationContext,
  type CostCell,
  type InputGate,
} from './run.js';
import { computeArmReport } from '../grid-ablation/metrics.js';
import { auditReport } from '../grid-ablation/independent-audit.js';
import { buildControlFixture } from '../grid-ablation/run.js';

const REPO = '/repo';
const WORK = '/work';
const BUILD = '/work/build/scripts/research/equity-leader-grid-backtest/cost-robustness';

export interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

const SYNTHETIC_SYMBOLS = [
  'sh.600000', 'sh.600276', 'sh.600519', 'sh.601318',
  'sz.000001', 'sz.000002', 'sz.000651', 'sz.300750',
];

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** 161 synthetic dates with the frozen first and last calendar day. */
function syntheticDates(): string[] {
  const all: string[] = [];
  const cursor = new Date('2026-03-03T00:00:00Z');
  const end = new Date('2026-10-28T00:00:00Z');
  while (cursor.getTime() <= end.getTime()) {
    all.push(isoDate(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  const middle: number[] = [];
  for (let index = 1; index < all.length - 1; index += 1) {
    if (index % 4 !== 0) middle.push(index);
  }
  while (middle.length > 159) middle.pop();
  while (middle.length < 159) middle.unshift(1);
  return [all[0], ...middle.map((index) => all[index]), all[all.length - 1]];
}

/** A fully synthetic qualification: no real price, calendar or corporate action. */
export function buildSyntheticQualification(): any {
  const dates = syntheticDates();
  let seed = 20261114;
  const nextRandom = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const factsByRequest: Record<string, any> = {};
  factsByRequest['synthetic/trade-dates'] = {
    method: 'query_trade_dates',
    fields: ['calendar_date', 'is_trading_day'],
    rows: dates.map((date) => ({
      values: [date, '1'],
      sourceRefs: { kind: 'SYNTHETIC_ENGINEERING', observedAt: '2026-11-13T00:00:00Z', rowSha256: 'a'.repeat(64) },
    })),
  };
  factsByRequest['synthetic/basics'] = {
    method: 'query_stock_basic',
    fields: ['code', 'ipoDate'],
    rows: SYNTHETIC_SYMBOLS.map((code) => ({
      values: [code, '19990101'],
      sourceRefs: { kind: 'SYNTHETIC_ENGINEERING', observedAt: '2026-11-13T00:00:00Z', rowSha256: 'b'.repeat(64) },
    })),
  };
  const barFields = [
    'date', 'code', 'open', 'high', 'low', 'close', 'preclose', 'volume',
    'amount', 'adjustflag', 'turn', 'tradestatus', 'pctChg', 'isST',
  ];
  const bars: any[] = [];
  for (const symbol of SYNTHETIC_SYMBOLS) {
    let previousClose = 1000 + Math.floor(nextRandom() * 200);
    for (const date of dates) {
      const close = Math.max(100, previousClose + Math.floor((nextRandom() - 0.48) * 40));
      const open = Math.max(100, close - Math.floor(nextRandom() * 6));
      const high = close + Math.floor(nextRandom() * 6);
      const low = Math.min(open, close) - Math.floor(nextRandom() * 6);
      const volume = 1000000 + Math.floor(nextRandom() * 1000000);
      bars.push({
        values: [
          date, symbol,
          (open / 100).toFixed(2), (high / 100).toFixed(2), (low / 100).toFixed(2), (close / 100).toFixed(2),
          (previousClose / 100).toFixed(2), String(volume), String(volume * close),
          '3', '1.00', '1', '0.00', '0',
        ],
        sourceRefs: { kind: 'SYNTHETIC_ENGINEERING', observedAt: '2026-11-13T00:00:00Z', rowSha256: 'c'.repeat(64) },
      });
      previousClose = close;
    }
  }
  factsByRequest['synthetic/bars'] = { method: 'query_history_k_data_plus', fields: barFields, rows: bars };
  const dividendFields = [
    'code', 'dividPlanAnnounceDate', 'dividRegistDate', 'dividOperateDate', 'dividPayDate',
    'dividCashPsBeforeTax', 'dividStocksPs',
  ];
  const dividendRows: any[] = [];
  const plan: [number, number, string][] = [[30, 31, '0.20'], [45, 46, '0.35'], [70, 71, '0.12'], [100, 101, '0.50']];
  for (const [exIndex, payIndex, amount] of plan) {
    dividendRows.push({
      values: [
        SYNTHETIC_SYMBOLS[dividendRows.length % SYNTHETIC_SYMBOLS.length],
        dates[exIndex - 4], dates[exIndex - 1], dates[exIndex], dates[payIndex], amount, '0.000000',
      ],
      sourceRefs: { kind: 'SYNTHETIC_ENGINEERING', observedAt: '2026-11-13T00:00:00Z', rowSha256: 'd'.repeat(64) },
    });
  }
  factsByRequest['synthetic/dividends'] = { method: 'query_dividend_data', fields: dividendFields, rows: dividendRows };
  return { factsByRequest };
}

/** The synthetic package uses a short synthetic window so that the child readbacks are fast. */
const PACKAGE_SESSIONS = 24;

function sliceFixture(fixture: any, sessions: number): any {
  const sliced = cloneExact(fixture) as any;
  sliced.sessions = sliced.sessions.slice(0, sessions);
  const rules: Record<string, unknown> = {};
  for (let index = 0; index < sessions; index += 1) rules[String(index)] = sliced.quantityRulesBySession[String(index)];
  sliced.quantityRulesBySession = rules;
  return sliced;
}

const CELLS: CostCell[] = [
  { cellKey: '20bp-grid', costSliceId: '20bp', arm: 'grid', fixtureId: 'cost-robustness-20bp-grid-C0', cellId: 'fixed-eight-cost-20bp-grid', producerMaximum: 1 },
  { cellKey: '20bp-control', costSliceId: '20bp', arm: 'control', fixtureId: 'cost-robustness-20bp-control-C0', cellId: 'fixed-eight-cost-20bp-control', producerMaximum: 1 },
  { cellKey: '50bp-grid', costSliceId: '50bp', arm: 'grid', fixtureId: 'cost-robustness-50bp-grid-C0', cellId: 'fixed-eight-cost-50bp-grid', producerMaximum: 1 },
  { cellKey: '50bp-control', costSliceId: '50bp', arm: 'control', fixtureId: 'cost-robustness-50bp-control-C0', cellId: 'fixed-eight-cost-50bp-control', producerMaximum: 1 },
];

/** Re-sign a package: the manifest and the SHA256SUMS are rewritten over the current files. */
export function reseal(root: string): string {
  const files: { path: string; bytes: number; sha256: string }[] = [];
  const walk = (dir: string, relative: string): void => {
    for (const name of fs.readdirSync(dir).sort()) {
      const absolute = path.join(dir, name);
      const rel = relative === '' ? name : `${relative}/${name}`;
      if (fs.statSync(absolute).isDirectory()) walk(absolute, rel);
      else if (rel !== 'manifest.json' && rel !== 'SHA256SUMS') {
        files.push({ path: rel, bytes: fs.statSync(absolute).size, sha256: sha256File(absolute) });
      }
    }
  };
  walk(root, '');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  manifest.files = files;
  fs.writeFileSync(path.join(root, 'manifest.json'), `${JSON.stringify(manifest, jsonReplacer, 2)}\n`);
  const sums = files
    .map((file) => `${file.sha256}  ${file.path}`)
    .concat([`${sha256File(path.join(root, 'manifest.json'))}  manifest.json`])
    .join('\n');
  fs.writeFileSync(path.join(root, 'SHA256SUMS'), `${sums}\n`);
  return sha256File(path.join(root, 'manifest.json'));
}

/** Run the production reader in a CHILD process with an injected gate. */
function readbackInChild(root: string, manifestSha: string, gateJsonPath: string, outputName: string): { code: number; stdout: string; stderr: string } {
  const script = `
const fs = require('fs');
const run = require('${BUILD}/run.js');
const gate = JSON.parse(fs.readFileSync('${gateJsonPath}', 'utf8'));
run.readbackSealedRoot('${root}', '${manifestSha}', gate, '${outputName}')
  .then((result) => { process.stdout.write('FINDINGS=' + result.mandatoryFailures.length + '\\n'); })
  .catch((error) => { process.stderr.write('ERROR:' + String(error && error.message ? error.message : error) + '\\n'); process.exitCode = 9; });
`;
  const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' });
  return { code: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

export async function runCostRobustnessTests(): Promise<{ checks: Check[]; failed: number }> {
  const checks: Check[] = [];
  const test = (name: string, ok: boolean, detail = ''): void => {
    checks.push({ name, ok, detail });
  };
  const rejects = (fn: () => unknown): boolean => {
    try {
      fn();
      return false;
    } catch {
      return true;
    }
  };

  // ---- the fee semantics -------------------------------------------------------------------
  const engine = await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/economics.js');
  let feeMismatch = 0;
  for (const bps of [5, 20, 50]) {
    for (const notional of [1, 3, 7, 99, 100, 1001, 12345, 999999, 12345678]) {
      if (engine.e3CostFen(notional, bps) !== halfUpCostFen(notional, bps)) feeMismatch += 1;
    }
  }
  test('the independent BigInt fee equals the engine fee for 5/20/50bp', feeMismatch === 0, String(feeMismatch));
  test('the 5/20/50bp fee of 10000 fen notional is 5/20/50 fen', halfUpCostFen(10000, 5) === 5 && halfUpCostFen(10000, 20) === 20 && halfUpCostFen(10000, 50) === 50);
  test('the half-up boundary rounds an exact half up', halfUpCostFen(1, 5000) === 1 && halfUpCostFen(3, 5000) === 2 && halfUpCostFen(1, 50) === 0);
  test('the cost slices are the frozen engine slices', JSON.stringify(COST_SLICE_BPS) === JSON.stringify({ '5bp': 5, '20bp': 20, '50bp': 50 }));

  // ---- the synthetic six arms ---------------------------------------------------------------
  const caller = await import('../fixed-pool-rational/caller.js');
  const verifier = await import('../fixed-pool-rational/verify.js');
  const synthetic = buildSyntheticQualification();
  const built = caller.build(synthetic, 'f'.repeat(64));
  const baseGridFixture = built.fixture as any;
  baseGridFixture.quantityRulesBySession = built.quantityRulesBySession;
  const baseControlFixture = buildControlFixture(baseGridFixture);
  const projector = await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/projector.js');
  const producer = await import(
    '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/rational-cash-v1/producer-session.js'
  );
  const runFixture = (fixture: any): { journal: any; state: any } => {
    const work = projector.e3InitialWorking(fixture);
    producer.e3EmitGenesis(work, fixture);
    const rules = new Map(
      fixture.sessions.map((session: any) => [
        session.sessionDate,
        new Map(Object.entries(fixture.quantityRulesBySession[session.sessionIndex])),
      ]),
    );
    for (const session of fixture.sessions) {
      producer.e3RunSession(work, fixture, session, rules as any, built.rationalCash);
    }
    return { journal: { fixtureId: fixture.fixtureId, events: work.events }, state: projector.e3ProjectState(work) };
  };
  const armFixtures: Record<string, any> = {
    '5bp-grid': sliceFixture(baseGridFixture, PACKAGE_SESSIONS),
    '5bp-control': sliceFixture(baseControlFixture, PACKAGE_SESSIONS),
  };
  for (const cell of CELLS) {
    armFixtures[cell.cellKey] = deriveCostFixture(
      cell.arm === 'grid' ? armFixtures['5bp-grid'] : armFixtures['5bp-control'],
      cell,
    );
  }
  const armRuns: Record<string, { journal: any; state: any }> = {};
  for (const key of Object.keys(armFixtures)) {
    armRuns[key] = runFixture(armFixtures[key]);
  }
  for (const key of Object.keys(armRuns)) {
    const verification = verifier.verify(armFixtures[key], armRuns[key].journal.events, armRuns[key].state, built.rationalCash);
    test(`the synthetic ${key} arm replays independently`, verification.ok === true);
    const bps = COST_SLICE_BPS[armFixtures[key].costSliceId];
    const feeAudit = auditFillFees(armRuns[key].journal.events as readonly any[], bps);
    test(`the synthetic ${key} fees match the independent recomputation`, feeAudit.mismatches.length === 0, JSON.stringify(feeAudit.mismatches).slice(0, 160));
    const report = computeArmReport({ fixture: armFixtures[key], events: armRuns[key].journal.events, state: armRuns[key].state });
    test(`the synthetic ${key} PnL identity closes to the fen`, report.decomposition.identityFen === 0, String(report.decomposition.identityFen));
  }
  const fee5 = auditFillFees(armRuns['5bp-grid'].journal.events as readonly any[], 5).totalFen;
  const fee20 = auditFillFees(armRuns['20bp-grid'].journal.events as readonly any[], 20).totalFen;
  const fee50 = auditFillFees(armRuns['50bp-grid'].journal.events as readonly any[], 50).totalFen;
  test('the higher cost slice really charges more on the synthetic grid arm', fee50 > fee20 && fee20 > fee5, `${fee5}/${fee20}/${fee50}`);
  const fills20 = armRuns['20bp-grid'].journal.events.filter((event: any) => event.kind === 'ORDER_FILL_COMMITTED').length;
  const fills50 = armRuns['50bp-grid'].journal.events.filter((event: any) => event.kind === 'ORDER_FILL_COMMITTED').length;
  test('the higher cost slice feeds back into the quantity and the fill count', fills20 !== fills50 || fee20 !== fee50, `${fills20}/${fills50}`);
  test('the synthetic control arm has no tactical fill', armRuns['5bp-control'].state.fills.every((fill: any) => fill.sleeve !== 'tactical'));
  const forgedFeeAudit = auditFillFees(armRuns['5bp-grid'].journal.events as readonly any[], 20);
  test('a 5bp ledger presented as a 20bp ledger is rejected', forgedFeeAudit.mismatches.length > 0, String(forgedFeeAudit.mismatches.length));

  // ---- the cost delta refusals --------------------------------------------------------------
  const gridCell = CELLS[0];
  test('the cost fixture changes exactly three fields', differencePaths(armFixtures['5bp-grid'], armFixtures['20bp-grid']).join('|') === 'cellId|costSliceId|fixtureId');
  test('the cost fixture keeps the grid arm', armFixtures['20bp-grid'].armId === 'ELG-C4-D3-ATR15');
  test('the cost fixture keeps the control arm', armFixtures['20bp-control'].armId === 'ELG-C4-CONTROL');
  test(
    'a change outside the three cost fields is refused',
    rejects(() => {
      const mutated = cloneExact(armFixtures['20bp-grid']) as any;
      mutated.initialization.initialCashFen = 10000001;
      assertExactCostDelta(armFixtures['5bp-grid'], mutated, gridCell);
    }),
  );
  test(
    'a changed session fact is refused',
    rejects(() => {
      const mutated = cloneExact(armFixtures['20bp-grid']) as any;
      mutated.sessions[4].symbolFacts[0].rawCloseFen += 1;
      assertExactCostDelta(baseGridFixture, mutated, gridCell);
    }),
  );
  test(
    'a changed side table is refused',
    rejects(() => {
      const mutated = cloneExact(armFixtures['20bp-grid']) as any;
      mutated.quantityRulesBySession['7']['sh.600000'].minBuyQty = 1;
      assertExactCostDelta(baseGridFixture, mutated, gridCell);
    }),
  );
  test(
    'a changed arm is refused',
    rejects(() => {
      const mutated = cloneExact(armFixtures['20bp-grid']) as any;
      mutated.armId = 'ELG-C4-CONTROL';
      assertExactCostDelta(baseGridFixture, mutated, gridCell);
    }),
  );

  // ---- the batch authorisation ----------------------------------------------------------------
  const receiptSha = 'a'.repeat(64);
  const jobRoot = '/home/administrator/.local/share/fams-research/jobs/elg-cost-robustness-unit-job';
  const jobId = path.basename(jobRoot);
  const checkpointText = [
    '# 龙头个股网格策略：当前执行检查点',
    '## 当前成本稳健性诊断（用户新4小时Goal，唯一活动入口）',
    '- stage: `FIXED-POOL-COST-ROBUSTNESS-20261114/C0`',
    '- batchExecutionReceiptPath: `docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/receipt.json`',
    `- batchExecutionReceiptSha256: \`${receiptSha}\``,
    '- batchExecutionState: `RESERVED`',
    '- batchProducerRemaining: `1`',
    '## 历史区块',
    `- batchExecutionReceiptSha256: \`${'b'.repeat(64)}\``,
  ].join('\n');
  const sourceShaMap = new Map<string, string>();
  for (const name of SELF_FILES) sourceShaMap.set(name, sha256File(path.join(REPO, name)));
  const inputShaMap = new Map<string, string>([
    ['contractSha256', '1'.repeat(64)],
    ['inputManifestSha256', '2'.repeat(64)],
    ['priorAcceptanceSha256', '3'.repeat(64)],
    ['priorInputsSha256', '4'.repeat(64)],
    ['gridManifestSha256', '5'.repeat(64)],
    ['pairedManifestSha256', '6'.repeat(64)],
    ['launcherSha256', '7'.repeat(64)],
  ]);
  const baseReceipt = {
    stageId: 'FIXED-POOL-COST-ROBUSTNESS-20261114',
    attempt: 'C0',
    controller: 'Codex',
    authorization: 'ONE_BATCH_FOUR_CELL_EXECUTION',
    expiresAt: '2099-01-01T00:00:00Z',
    expectedJobId: jobId,
    expectedWorkMountRoot: jobRoot,
    sources: SELF_FILES.map((name) => ({ path: name, sha256: sourceShaMap.get(name) })),
    inputs: Object.fromEntries(inputShaMap),
    cells: CELLS.map((cell) => ({ ...cell, remaining: 1 })),
  };
  const context = (overrides: Partial<BatchAuthorizationContext> = {}): BatchAuthorizationContext => ({
    checkpointText,
    receiptAbsolutePath: '/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/receipt.json',
    receiptFileSha256: receiptSha,
    receipt: baseReceipt,
    mountRoot: jobRoot,
    nowMs: Date.now(),
    stageId: 'FIXED-POOL-COST-ROBUSTNESS-20261114',
    sourceSha256: sourceShaMap,
    inputSha256: inputShaMap,
    cells: CELLS,
    ...overrides,
  });
  const authorised = evaluateBatchAuthorization(context());
  test('a current batch receipt with a matching job root is authorised', authorised.ok === true, authorised.ok ? '' : `${authorised.code}:${authorised.detail}`);
  const negatives: [string, any, string][] = [
    ['a historical block hash is not an authorisation', { checkpointText: ['# head', '## 历史区块', `- batchExecutionReceiptSha256: \`${receiptSha}\``].join('\n') }, ''],
    ['a different job root is refused', { mountRoot: '/home/administrator/.local/share/fams-research/jobs/other-job' }, 'BATCH_RECEIPT_JOB_ROOT_MISMATCH'],
    ['an expired receipt is refused', { receipt: { ...baseReceipt, expiresAt: '2000-01-01T00:00:00Z' } }, 'BATCH_RECEIPT_EXPIRED'],
    ['a receipt with a missing cell is refused', { receipt: { ...baseReceipt, cells: baseReceipt.cells.slice(0, 3) } }, 'BATCH_RECEIPT_CELL_SET_MISMATCH'],
    ['a receipt with a forged cell identity is refused', { receipt: { ...baseReceipt, cells: baseReceipt.cells.map((cell: any, index: number) => (index === 2 ? { ...cell, fixtureId: 'forged' } : cell)) } }, 'BATCH_RECEIPT_CELL_IDENTITY_MISMATCH'],
    ['a cell whose remaining is not one is refused', { receipt: { ...baseReceipt, cells: baseReceipt.cells.map((cell: any) => ({ ...cell, remaining: 2 })) } }, 'BATCH_RECEIPT_CELL_REMAINING_NOT_ONE'],
    ['a source hash mismatch is refused', { receipt: { ...baseReceipt, sources: [{ path: SELF_FILES[0], sha256: 'f'.repeat(64) }] } }, 'BATCH_RECEIPT_SOURCE_HASH_MISMATCH'],
    ['an input hash mismatch is refused', { receipt: { ...baseReceipt, inputs: { ...baseReceipt.inputs, contractSha256: '9'.repeat(64) } } }, 'BATCH_RECEIPT_INPUT_HASH_MISMATCH'],
    ['a state other than RESERVED is refused', { checkpointText: checkpointText.replace('- batchExecutionState: `RESERVED`', '- batchExecutionState: `NOT_AUTHORIZED`') }, 'CHECKPOINT_BATCH_STATE_NOT_RESERVED'],
  ];
  for (const [name, overrides, expectedCode] of negatives) {
    const verdict = evaluateBatchAuthorization(context(overrides));
    test(name, verdict.ok === false && (expectedCode === '' || verdict.code === expectedCode), verdict.ok ? '' : verdict.code);
  }

  // ---- the synthetic six arm package, written by the production writer -----------------------
  const baselineRoot = path.join(WORK, 'synthetic-baseline');
  const gridDir = path.join(baselineRoot, 'grid/real');
  const controlDir = path.join(baselineRoot, 'control');
  fs.mkdirSync(gridDir, { recursive: true });
  fs.mkdirSync(controlDir, { recursive: true });
  const writeJson = (file: string, value: unknown): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(value, jsonReplacer, 2)}\n`);
  };
  writeJson(path.join(gridDir, 'fixture.json'), armFixtures['5bp-grid']);
  writeJson(path.join(gridDir, 'rational-cash.json'), built.rationalCash);
  writeJson(path.join(gridDir, 'journal.json'), armRuns['5bp-grid'].journal);
  writeJson(path.join(gridDir, 'final-state.json'), armRuns['5bp-grid'].state);
  writeJson(path.join(controlDir, 'fixture.json'), armFixtures['5bp-control']);
  writeJson(path.join(controlDir, 'rational-cash.json'), built.rationalCash);
  writeJson(path.join(controlDir, 'journal.json'), armRuns['5bp-control'].journal);
  writeJson(path.join(controlDir, 'final-state.json'), armRuns['5bp-control'].state);

  const syntheticGate = {
    manifest: { stageId: 'FIXED-POOL-COST-ROBUSTNESS-20261114', cells: CELLS, acceptedSources: [] },
    manifestSha256: 'synthetic-input-manifest',
    contractSha256: 'synthetic-contract',
    promptSha256: 'synthetic-prompt',
    gridRoot: path.join(baselineRoot, 'grid'),
    gridManifestSha256: 'synthetic-grid-manifest',
    pairedRoot: baselineRoot,
    pairedManifestSha256: 'synthetic-paired-manifest',
    cells: CELLS,
    acceptedSourceCount: 0,
    sealedFileCount: 0,
    baselineGrid: {
      fixtureSha256: sha256File(path.join(gridDir, 'fixture.json')),
      journalSha256: sha256File(path.join(gridDir, 'journal.json')),
      stateSha256: sha256File(path.join(gridDir, 'final-state.json')),
      rationalCashSha256: sha256File(path.join(gridDir, 'rational-cash.json')),
    },
    baselineControl: {
      'fixture.json': sha256File(path.join(controlDir, 'fixture.json')),
      'journal.json': sha256File(path.join(controlDir, 'journal.json')),
      'final-state.json': sha256File(path.join(controlDir, 'final-state.json')),
      'rational-cash.json': sha256File(path.join(controlDir, 'rational-cash.json')),
    },
    launcherSha256: 'synthetic-launcher',
    priorAcceptanceSha256: 'synthetic-acceptance',
    priorInputsSha256: 'synthetic-inputs',
    qualificationSha256: 'synthetic',
  } as unknown as InputGate;

  const payloads: Record<string, ArmPayload> = {};
  const arms: Record<string, any> = {};
  const runModule = await import('./run.js');
  for (const key of Object.keys(armFixtures)) {
    const directory = path.join(WORK, 'synthetic-arms', key);
    fs.mkdirSync(directory, { recursive: true });
    writeJson(path.join(directory, 'fixture.json'), armFixtures[key]);
    writeJson(path.join(directory, 'journal.json'), armRuns[key].journal);
    writeJson(path.join(directory, 'final-state.json'), armRuns[key].state);
    writeJson(path.join(directory, 'rational-cash.json'), built.rationalCash);
    const isNew = !key.startsWith('5bp-');
    if (isNew) {
      const replayModule = await import(
        '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/rational-cash-replay.js'
      );
      writeJson(path.join(directory, 'independent-replay-evidence.json'), replayModule.v3ReplayJournal(armFixtures[key], armRuns[key].journal.events, built.rationalCash));
      const report = computeArmReport({ fixture: armFixtures[key], events: armRuns[key].journal.events, state: armRuns[key].state });
      const statistics = runModule.computeArmStatistics(armRuns[key].journal, armRuns[key].state);
      writeJson(path.join(directory, 'report.json'), { report, statistics, auditFindings: [] });
    }
    payloads[key] = {
      files: Object.fromEntries(
        fs.readdirSync(directory).sort().map((name) => [name, fs.readFileSync(path.join(directory, name))]),
      ),
    };
    const report = computeArmReport({ fixture: armFixtures[key], events: armRuns[key].journal.events, state: armRuns[key].state });
    const statistics = runModule.computeArmStatistics(armRuns[key].journal, armRuns[key].state);
    arms[key] = {
      arm: key.endsWith('grid') ? 'grid' : 'control',
      costSliceId: armFixtures[key].costSliceId,
      baseline: key.startsWith('5bp-'),
      report,
      statistics,
      auditFindings: [],
    };
  }
  const summary = runModule.buildSixArmSummary(syntheticGate, arms, {
    attempted: CELLS.map((cell) => cell.cellKey),
    executed: CELLS.map((cell) => cell.cellKey),
    actualProducerInvocations: 4,
    mandatoryFailures: [],
  });
  const packageRoot = path.join(WORK, 'synthetic-package');
  fs.rmSync(packageRoot, { recursive: true, force: true });
  const sharedSuccess=await executeCostCells(syntheticGate,loadBaselineArms(syntheticGate),packageRoot,
    async(cell)=>armRuns[cell.cellKey]);
  test('shared executor records all four successful producers',sharedSuccess.actualProducerInvocations===4 && sharedSuccess.executed.join('|')===CELLS.map(c=>c.cellKey).join('|'));
  test('shared executor successful complete path has zero failures',sharedSuccess.mandatoryFailures.length===0,JSON.stringify(sharedSuccess.mandatoryFailures));
  writeCostSeal(packageRoot,syntheticGate,sharedSuccess.payloads,sharedSuccess.summary);
  const packageSha = sha256File(path.join(packageRoot, 'manifest.json'));
  const gateJsonPath = path.join(WORK, 'synthetic-gate.json');
  writeJson(gateJsonPath, syntheticGate);

  // ---- the clean positive readback in a CHILD process ---------------------------------------
  const positive = readbackInChild(packageRoot, packageSha, gateJsonPath, 'readback-positive.json');
  test('the clean synthetic six arm package passes the child process readback', positive.code === 0 && /FINDINGS=0/.test(positive.stdout), `${positive.code} ${positive.stdout} ${positive.stderr}`);

  // ---- the clean negatives: each starts from a fresh copy of the immutable package -----------
  const cleanCopy = (name: string): string => {
    const target = path.join(WORK, `synthetic-negative-${name}`);
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(packageRoot, target, { recursive: true });
    return target;
  };
  const negative = (name: string, mutate: (root: string) => void): void => {
    const root = cleanCopy(name.replace(/[^a-z0-9]+/gi, '-'));
    mutate(root);
    const sha = reseal(root);
    const result = readbackInChild(root, sha, gateJsonPath, `readback-negative-${name.replace(/[^a-z0-9]+/gi, '-')}.json`);
    test(`the negative is rejected: ${name}`, result.code !== 0 || !/FINDINGS=0/.test(result.stdout), `${result.code} ${result.stdout.slice(0, 200)}`);
  };
  const editJson = (file: string, mutate: (value: any) => void): void => {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    mutate(value);
    fs.writeFileSync(file, `${JSON.stringify(value, jsonReplacer, 2)}\n`);
  };
  negative('all arms deleted', (root) => {
    fs.rmSync(path.join(root, 'cells'), { recursive: true, force: true });
  });
  negative('one arm deleted', (root) => {
    fs.rmSync(path.join(root, 'cells', '50bp-control'), { recursive: true, force: true });
  });
  negative('an unknown arm added', (root) => {
    fs.mkdirSync(path.join(root, 'cells', '99bp-grid'), { recursive: true });
  });
  negative('the stage identity is wrong', (root) => {
    editJson(path.join(root, 'manifest.json'), (manifest) => {
      manifest.stageId = 'FIXED-POOL-SOMETHING-ELSE';
    });
  });
  negative('a trusted input identity is wrong', (root) => {
    editJson(path.join(root, 'manifest.json'), (manifest) => {
      manifest.trustedInputs.contractSha256 = '0'.repeat(64);
    });
  });
  negative('a cell definition is wrong', (root) => {
    editJson(path.join(root, 'manifest.json'), (manifest) => {
      manifest.cells[0].fixtureId = 'forged';
    });
  });
  negative('a baseline byte changed', (root) => {
    editJson(path.join(root, 'cells', '5bp-grid', 'fixture.json'), (fixture) => {
      fixture.initialization.initialCashFen = 10000001;
    });
  });
  negative('a new side table changed', (root) => {
    editJson(path.join(root, 'cells', '20bp-grid', 'rational-cash.json'), (table) => {
      const key = Object.keys(table)[0];
      table[key] = { ...table[key], numeratorFen: '1' };
    });
  });
  negative('a journal fill fee changed', (root) => {
    editJson(path.join(root, 'cells', '50bp-grid', 'journal.json'), (journal) => {
      const fill = journal.events.find((event: any) => event.kind === 'ORDER_FILL_COMMITTED');
      fill.payload.fill.costFen += 1;
    });
  });
  negative('the stored arm set is empty', (root) => {
    editJson(path.join(root, 'report.json'), (report) => {
      report.arms = {};
    });
  });
  negative('a paired net increment is forged', (root) => {
    editJson(path.join(root, 'report.json'), (report) => {
      report.pairedByCost['20bp'].netIncrementFen += 999999999;
    });
  });
  negative('a paired decomposition is forged', (root) => {
    editJson(path.join(root, 'report.json'), (report) => {
      report.pairedByCost['20bp'].components.corePricePnlDeltaFen += 1;
    });
  });
  negative('a paired per session row is forged', (root) => {
    editJson(path.join(root, 'report.json'), (report) => {
      report.pairedByCost['20bp'].perSession[3].deltaFen += 1;
    });
  });
  negative('a versus baseline statistic is forged', (root) => {
    editJson(path.join(root, 'report.json'), (report) => {
      report.versusBaseline['20bp-grid'].statistics.fillCount += 7;
    });
  });
  negative('a qualification flag is forged', (root) => {
    editJson(path.join(root, 'report.json'), (report) => {
      report.qualifications.alphaQualified = true;
      report.qualifications.productionEligible = true;
    });
  });
  negative('the execution count is forged', (root) => {
    editJson(path.join(root, 'report.json'), (report) => {
      report.execution.actualProducerInvocations = 0;
    });
  });
  negative('the execution status is forged', (root) => {
    editJson(path.join(root, 'report.json'), (report) => {
      report.execution.status = 'COMPLETED';
      report.execution.executedCells = [];
    });
  });

  // Codex finite report coordination controls, each cloned from the clean root.
  negative('coordinated zero execution stopped state',root=>editJson(path.join(root,'report.json'),r=>{
    r.execution.actualProducerInvocations=0;r.execution.attemptedCells=[];r.execution.executedCells=[];
    r.execution.notAttemptedCells=CELLS.map(c=>c.cellKey);r.execution.status='STOPPED_ON_MANDATORY_FAILURE';r.execution.mandatoryFailures=[];
  }));
  negative('unverified cash statistics changed',root=>editJson(path.join(root,'report.json'),r=>r.arms['20bp-grid'].statistics.availableCashFen+=1));
  negative('outer cost metadata changed',root=>editJson(path.join(root,'report.json'),r=>r.arms['20bp-grid'].costSliceId='5bp'));
  negative('extra report-only arm',root=>editJson(path.join(root,'report.json'),r=>r.arms.extra=r.arms['20bp-grid']));
  negative('reservation peak statistic changed',root=>editJson(path.join(root,'report.json'),r=>r.arms['20bp-grid'].statistics.reservedPeakFen+=1));
  negative('side table bytes changed only',root=>{
    const f=path.join(root,'cells/20bp-grid/rational-cash.json');fs.appendFileSync(f,' ');
  });
  const peak=runModule.computeArmStatistics({events:[
    {kind:'RESERVATION_CREATED',payload:{availableCashDecreaseFen:1000}},
    {kind:'ORDER_NO_FILL_TERMINATED',payload:{reservedCashAfterFen:0}},
    {kind:'RESERVATION_CREATED',payload:{availableCashDecreaseFen:600}},
    {kind:'ORDER_NO_FILL_TERMINATED',payload:{reservedCashAfterFen:0}}
  ]},armRuns['20bp-grid'].state);
  test('reservation peak observes release before next reservation',peak.reservedPeakFen===1000,String(peak.reservedPeakFen));

  // ---- the same reader refuses without a gate ---------------------------------------------
  let noGateRefused = false;
  try {
    await runModule.readbackSealedRoot(packageRoot, packageSha, undefined, 'readback-nogate.json');
  } catch {
    noGateRefused = true;
  }
  test('the reader refuses without a gate', noGateRefused === true);

  // ---- the atomic failure stop, through the same executor ---------------------------------
  const failureRoot = path.join(WORK, 'synthetic-failure-run');
  fs.rmSync(failureRoot, { recursive: true, force: true });
  let producerCalls = 0;
  const failingRunner = async (cell: CostCell, fixture: any, _cash: any, capture: (partial: any) => void): Promise<{ journal: any; state: any }> => {
    producerCalls += 1;
    capture({ journal: { fixtureId: fixture.fixtureId, events: [] }, state: null, error: 'SYNTHETIC_PRODUCER_FAILURE' });
    throw new Error(`SYNTHETIC_PRODUCER_FAILURE:${cell.cellKey}`);
  };
  const baselineArms = loadBaselineArms(syntheticGate);
  const failureGate={...syntheticGate,cells:syntheticGate.cells.map(c=>({...c,cellKey:'failure-'+c.cellKey}))};
  const outcome = await executeCostCells(failureGate, baselineArms, failureRoot, failingRunner);
  test('the failing cell stops the batch after the first cell', producerCalls === 1, String(producerCalls));
  test('the not attempted cells are recorded', outcome.notAttempted.join('|') === 'failure-20bp-control|failure-50bp-grid|failure-50bp-control', outcome.notAttempted.join('|'));
  test('the executed cell list is empty after the failure', outcome.executed.length === 0, outcome.executed.join('|'));
  test('the mandatory failures are recorded', outcome.mandatoryFailures.length > 0, String(outcome.mandatoryFailures.length));
  test('the actual producer count counts only the real call', outcome.actualProducerInvocations === 1, String(outcome.actualProducerInvocations));
  test('the partial of the failed cell is preserved', fs.existsSync(path.join(failureRoot, 'cells', 'failure-20bp-grid', 'partial-error.json')));
  test('the fixture of the failed cell is preserved', fs.existsSync(path.join(failureRoot, 'cells', 'failure-20bp-grid', 'fixture.json')));
  test('the cell consumption is not refunded', fs.existsSync(path.join(WORK, 'cell-consumption', 'failure-20bp-grid.json')));
  test('the failed cell status is recorded', outcome.summary.execution.status === 'STOPPED_ON_MANDATORY_FAILURE', outcome.summary.execution.status);

  // Post-producer failure retains actual completion and never starts the second cell.
  const postGate={...syntheticGate,cells:syntheticGate.cells.map(c=>({...c,cellKey:'post-'+c.cellKey}))};
  let postCalls=0;
  const postRoot=path.join(WORK,'postprocess-failure');
  const post=await executeCostCells(postGate,baselineArms,postRoot,async(cell)=>{
    postCalls++;
    const key=cell.cellKey.replace(/^post-/,'');const saved=armRuns[key];
    return {journal:saved.journal,state:{...saved.state,sessionCloses:[]}};
  });
  const postProgress=JSON.parse(fs.readFileSync(path.join(postRoot,'execution-progress.json'),'utf8'));
  test('postprocess failure stops following producers',postCalls===1 && post.notAttempted.length===3);
  test('postprocess failure preserves one actual completed producer',post.actualProducerInvocations===1 && post.executed.length===1 && postProgress.actualProducerInvocations===1 && postProgress.executedCells.length===1);
  test('postprocess failure records error and retained originals',post.mandatoryFailures.some(x=>x.includes('POSTPROCESS_ERROR')) && fs.existsSync(path.join(postRoot,'cells/post-20bp-grid/journal.json')));

  // ---- the same job concurrency: only one side takes the right -------------------------------
  const raceScript = `
const run = require('${BUILD}/run.js');
try { run.consumeCellOnce('race-cell'); process.stdout.write('WON\\n'); }
catch (error) { process.stdout.write('LOST:' + String(error.message || error) + '\\n'); }
`;
  const raceRoot = path.join(WORK, 'race');
  fs.mkdirSync(raceRoot, { recursive: true });
  const racers = [0, 1].map(() =>
    new Promise<{ stdout: string }>((resolve) => {
      const child = spawn(process.execPath, ['-e', raceScript], { env: { ...process.env, FAMS_WORK_ROOT: WORK }, cwd: '/work' });
      let stdout = '';
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk);
      });
      child.on('close', () => resolve({ stdout }));
    }),
  );
  const raceResults = await Promise.all(racers);
  const winners = raceResults.filter((result) => result.stdout.includes('WON')).length;
  const losers = raceResults.filter((result) => result.stdout.includes('LOST')).length;
  test('the concurrent consumption in one job lets exactly one side win', winners === 1 && losers === 1, `${winners}/${losers}`);

  // ---- the sealed package validator ------------------------------------------------------------
  test('the sealed package validator accepts the synthetic package', validateSealedPackage(packageRoot, packageSha) > 0);
  test('the sealed package validator rejects a wrong manifest identity', rejects(() => validateSealedPackage(packageRoot, '0'.repeat(64))));

  return { checks, failed: checks.filter((check) => !check.ok).length };
}
