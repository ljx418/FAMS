/** Small component checks for the Codex-owned repair; no provider or application imports. */
import { runFactChecks } from './elg-d1-codex-facts-checks.js';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Phase31DiskBudget, Phase31DiskBudgetError } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/budget.js';
import {
  PHASE31_RETRY_BACKOFF_MS,
  Phase31ContractError,
  phase31CanonicalBytes,
  phase31LogicalId,
  phase31ValidateEnvelope,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/contracts.js';
import { phase31FixedClock, phase31Request, phase31EnvelopeFileName, phase31ReadBudget, phase31ReservationId, type Phase31Provider } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/transport.js';
import { phase31ReadLedger, phase31AppendLedger, phase31LedgerRecordHash, type Phase31LedgerRecord } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/ledger.js';
import { phase31BoundedLines, phase31ReadBoundedText, phase31PhysicalFileSha256, Phase31IoError } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/io.js';
import { phase31ShardRowStream, phase31StreamShardRows, phase31ShardBoundaryRows } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/roots.js';
import { phase31CreateShardWriter, phase31WriteShardIndex, phase31VerifyShardIndex } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/shards.js';
import { phase31InspectAttemptEvidence, phase31ReadbackRequests, phase31InspectUniverseEvidence, phase31AssertReadbackCalendarCoverage } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/readback.js';
import { phase31PlanUnits } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/plan.js';
import { phase31VerifierRequests, phase31VerifierCompareRequests } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/requests.js';
import { phase31VerifyR1Activation, phase31VerifyCheckpoint, phase31FinalTargetMatches, Phase31AuthorityError, phase31SealInputs, phase31VerifyCompilerAccounting, phase31CompilerFiles, phase31EnumerateSourceClosure, phase31AssertVerifierClosureIndependent, phase31VerifyManifest, phase31BuildSourceContext, phase31AssertSourceContextShape, phase31AssertSourceClosureAllowed } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/authority.js';
import { phase31RunActionStateControls } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/action-controls.js';
import { phase31RunIoControls } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/io-controls.js';
import { phase31RewriteControlShard } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/controls.js';
import { phase31WriteFinalEvidence, phase31VerifyFinalEvidence } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/final-evidence.js';
import { phase31ProducerCanonicalResponse } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/loader.js';
import { phase31VerifierCanonicalResponse } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/loader.js';
import { phase31RebuildRawUnits } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/readback.js';
import { phase31ReadSeal, phase31WriteSeal } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/seals.js';

const cases: { name: string; ok: boolean; error?: string }[] = [];
const componentRoot = '/work/phase31/component-checks';
mkdirSync(componentRoot, { recursive: true });
for (const result of phase31RunIoControls(`${componentRoot}/actual-publication-io-controls`)) {
  cases.push({ name: result.name, ok: result.ok && result.twinAccepted === true, ...(result.ok ? {} : { error: result.detail }) });
}
function check(name: string, run: () => void): void {
  try {
    run();
    cases.push({ name, ok: true });
  } catch (error) {
    cases.push({ name, ok: false, error: String(error) });
  }
}
async function checkAsync(name: string, run: () => Promise<void>): Promise<void> {
  try { await run(); cases.push({ name, ok: true }); }
  catch (error) { cases.push({ name, ok: false, error: String(error) }); }
}

function envelope() {
  const method = 'query_stock_basic';
  const args = { code: 'sz.000002' };
  return {
    logicalId: phase31LogicalId(method, args), method, args,
    packageVersion: '0.9.1', moduleVersion: '00.9.10', attemptId: 'CODEX_FIX_COMPONENT',
    observationTime: '2026-11-05T00:00:00.000Z', sourceKind: 'FIXTURE',
    fields: ['code', 'code_name', 'ipoDate', 'outDate', 'type', 'status'],
    rows: [['sz.000002', 'fixture', '2000-01-01', '', '1', '1']],
    pages: [{ pageNumber: 1, rowCount: 1, wireReservationId: 'reserved-page-1', complete: true, errorCode: '0' }],
    status: 'SUCCESS', errorCode: '0', errorMessage: '',
  };
}

check('complete success is representable', () => {
  assert.deepEqual(phase31ValidateEnvelope(envelope()), []);
});
check('verified empty terminal response is representable', () => {
  const value = envelope();
  value.rows = [];
  value.pages[0]!.rowCount = 0;
  value.status = 'VERIFIED_EMPTY';
  assert.deepEqual(phase31ValidateEnvelope(value), []);
});
for (const status of ['INCOMPLETE', 'FAILED']) {
  check(`${status} preserves received rows with an incomplete last page`, () => {
    const value = envelope();
    value.status = status;
    value.errorCode = 'PAGE_LOST';
    value.pages[0]!.complete = false;
    value.pages[0]!.errorCode = 'PAGE_LOST';
    assert.deepEqual(phase31ValidateEnvelope(value), []);
  });
  check(`${status} cannot claim a complete last page`, () => {
    const value = envelope();
    value.status = status;
    value.errorCode = 'PAGE_LOST';
    assert.ok(phase31ValidateEnvelope(value).some((failure) => failure.includes('completion')));
  });
}
check('SUCCESS cannot hide a page-level error behind envelope errorCode zero', () => {
  const value = envelope();
  value.pages[0]!.errorCode = 'PROVIDER_ERROR';
  assert.ok(phase31ValidateEnvelope(value).some((failure) => failure.includes('non-zero error')));
});
check('negative page counts cannot cancel another page count', () => {
  const value = envelope();
  value.pages[0]!.rowCount = -1;
  value.pages[0]!.complete = false;
  value.pages.push({ pageNumber: 2, rowCount: 2, wireReservationId: 'reserved-page-2', complete: true, errorCode: '0' });
  assert.ok(phase31ValidateEnvelope(value).some((failure) => failure.includes('row count')));
});
check('duplicate field names are rejected', () => {
  const value = envelope();
  value.fields[1] = 'code';
  assert.ok(phase31ValidateEnvelope(value).some((failure) => failure.includes('duplicate field')));
});
check('retry backoff uses the frozen five and twenty SECONDS in milliseconds', () => {
  assert.deepEqual(PHASE31_RETRY_BACKOFF_MS, [5_000, 20_000]);
});

const resourceRule = (rule: string) => (error: unknown): boolean =>
  error instanceof Phase31DiskBudgetError && error.rule === rule;
check('a child exiting without commit cannot lose its reserved bytes', () => {
  const path = `${componentRoot}/child-budget.jsonl`;
  const moduleUrl = new URL('../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/budget.js', import.meta.url).href;
  const source = `import {Phase31DiskBudget} from ${JSON.stringify(moduleUrl)}; Phase31DiskBudget.open(${JSON.stringify(path)},4096).reserve(3000,'child-before-exit');`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  assert.ok(statSync(path).size > 0, 'the child must leave a durable reservation');
  const resumed = Phase31DiskBudget.open(path, 4096);
  assert.ok(resumed.spent >= 3000);
  assert.throws(() => resumed.reserve(3000, 'resumed-data'), resourceRule('disk-budget'));
});
check('refresh applies the same strict field parser as open', () => {
  const path = `${componentRoot}/refresh-budget.jsonl`;
  const held = Phase31DiskBudget.open(path, 4096);
  writeFileSync(path, '{}\n');
  assert.throws(() => held.reserve(1, 'after-corruption'), resourceRule('ledger'));
});
check('a plausible but undercharged cumulative total is refused', () => {
  const path = `${componentRoot}/arithmetic-budget.jsonl`;
  writeFileSync(path, phase31CanonicalBytes({ seq: 0, bytes: 3000, spentAfter: 1, what: 'forged' }));
  assert.throws(() => Phase31DiskBudget.open(path, 4096), resourceRule('ledger'));
});
check('a gap in the journal sequence is refused', () => {
  const path = `${componentRoot}/sequence-budget.jsonl`;
  writeFileSync(path, Buffer.concat([
    phase31CanonicalBytes({ seq: 0, bytes: 100, spentAfter: 100, what: 'first' }),
    phase31CanonicalBytes({ seq: 2, bytes: 100, spentAfter: 200, what: 'gap' }),
  ]));
  assert.throws(() => Phase31DiskBudget.open(path, 4096), resourceRule('ledger'));
});
check('a partial last record is refused rather than silently refunded', () => {
  const path = `${componentRoot}/partial-budget.jsonl`;
  writeFileSync(path, '{"seq":0');
  assert.throws(() => Phase31DiskBudget.open(path, 4096), resourceRule('ledger'));
});
check('sequential parent and child writers observe the same durable total', () => {
  const path = `${componentRoot}/sequential-budget.jsonl`;
  const parent = Phase31DiskBudget.open(path, 4096);
  parent.reserve(1000, 'parent-first');
  const beforeChild = parent.spent;
  const child = Phase31DiskBudget.open(path, 4096);
  child.reserve(2000, 'child');
  assert.ok(parent.spent > beforeChild);
  parent.reserve(100, 'parent-within-remaining-budget');
  assert.throws(() => parent.reserve(1000, 'parent-over-global-budget'), resourceRule('disk-budget'));
});
check('prepaid blocks include journal bytes and unused credit is not inherited', () => {
  const path = `${componentRoot}/prepaid-budget.jsonl`;
  const parent = Phase31DiskBudget.open(path);
  parent.reserve(1, 'first-small-write');
  const first = parent.spent;
  assert.ok(first >= 4 * 1024 * 1024 + statSync(path).size);
  const row = JSON.parse(readFileSync(path, 'utf8').trim()) as { bytes: number; spentAfter: number };
  assert.equal(row.spentAfter, first);
  assert.equal(row.bytes, first);
  const resumed = Phase31DiskBudget.open(path);
  assert.equal(resumed.spent, first);
  resumed.reserve(1, 'new-instance-must-pay-for-its-own-credit');
  assert.ok(resumed.spent > first);
  const afterResume = resumed.spent;
  parent.reserve(1, 'original-instance-can-use-its-own-paid-credit');
  assert.equal(parent.spent, afterResume);
});
check('invalid or oversized budget configuration cannot bypass the cap', () => {
  for (const limit of [NaN, Infinity, -1, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => Phase31DiskBudget.open(`${componentRoot}/invalid-limit`, limit), resourceRule('ledger'));
  }
});

function transportInput(name: string, provider: Phase31Provider) {
  const root = `${componentRoot}/${name}`;
  mkdirSync(root, { recursive: true });
  const method = 'query_stock_basic';
  const args = { code: 'sz.000002' };
  return {
    logicalId: phase31LogicalId(method, args), method, args, attemptId: 'CODEX_FIX_COMPONENT', attemptNo: 1,
    observationTime: '2026-11-05T00:00:00.000Z', packageVersion: '0.9.1', moduleVersion: '00.9.10',
    sourceKind: 'FIXTURE', provider, clock: phase31FixedClock(),
    ledgerPath: `${root}/ledger.jsonl`, budgetPath: `${root}/wire-budget.jsonl`,
    envelopeRoot: `${root}/raw`, budgetLimit: 100,
  };
}
function basicProvider(name = 'fixture'): Phase31Provider {
  return { page: () => ({ fields: envelope().fields,
    rows: [['sz.000002', name, '2000-01-01', '', '1', '1']],
    outcome: 'SUCCESS', errorCode: '0', errorMessage: '', morePages: false }) };
}
const contractRule = (rule: string) => (error: unknown): boolean =>
  error instanceof Phase31ContractError && error.rule === rule;
const digestFile = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');
await checkAsync('invalid arguments and identities refuse before any exchange or ledger write', async () => {
  let calls = 0;
  const input = transportInput('invalid-request', { page: (...args) => { calls += 1; return basicProvider().page(...args); } });
  await assert.rejects(phase31Request({ ...input, args: { ...input.args, unexpected: 'value' } }), contractRule('request'));
  await assert.rejects(phase31Request({ ...input, logicalId: 'forged' }), contractRule('request'));
  await assert.rejects(phase31Request({ ...input, packageVersion: 'other' }), contractRule('request'));
  assert.equal(calls, 0);
  assert.equal(existsSync(input.ledgerPath), false);
  assert.equal(existsSync(input.budgetPath), false);
});
await checkAsync('duplicate and conflicting successful attempts both persist real response bytes', async () => {
  const input = transportInput('resume-entities', basicProvider());
  const first = await phase31Request(input);
  assert.equal(first.resolution, 'EXECUTED');
  assert.equal(first.failures.length, 0);
  assert.ok(first.envelopePath);
  const originalPath = `${input.envelopeRoot}/${first.envelopePath}`;
  const originalHash = digestFile(originalPath);
  const second = await phase31Request({ ...input, attemptNo: 2, mode: 'resume', observationTime: '2026-11-05T01:00:00.000Z' });
  assert.equal(second.resolution, 'REUSED');
  assert.equal(first.responseContentSha256, second.responseContentSha256);
  assert.ok(second.envelopePath);
  assert.equal(digestFile(`${input.envelopeRoot}/${second.envelopePath}`), second.envelopeSha256);
  assert.notEqual(first.envelopeSha256, second.envelopeSha256);
  const third = await phase31Request({ ...input, attemptNo: 3, mode: 'resume', provider: basicProvider('changed') });
  assert.equal(third.resolution, 'CONFLICTING_SUCCESS');
  assert.ok(third.envelopePath);
  assert.equal(digestFile(`${input.envelopeRoot}/${third.envelopePath}`), third.envelopeSha256);
  assert.equal(digestFile(originalPath), originalHash);
  for (const record of phase31ReadLedger(input.ledgerPath).records) {
    if (record.envelopePath !== null) assert.equal(digestFile(`${input.envelopeRoot}/${record.envelopePath}`), record.envelopeSha256);
  }
});
await checkAsync('a sealed attempt number cannot issue another exchange or overwrite its response', async () => {
  let calls = 0;
  const input = transportInput('attempt-reuse', { page: (...args) => { calls += 1; return basicProvider().page(...args); } });
  const first = await phase31Request(input);
  assert.ok(first.envelopePath);
  const path = `${input.envelopeRoot}/${first.envelopePath}`;
  const before = digestFile(path);
  await assert.rejects(phase31Request({ ...input, mode: 'resume', provider: basicProvider('changed') }), contractRule('attempt-already-sealed'));
  assert.equal(calls, 1);
  assert.equal(digestFile(path), before);
  assert.equal(phase31ReadLedger(input.ledgerPath).records.length, 2);
});
await checkAsync('a missing prior response cannot authorize successful resume', async () => {
  const input = transportInput('missing-prior-response', basicProvider());
  const first = await phase31Request(input);
  assert.ok(first.envelopePath);
  const path = `${input.envelopeRoot}/${first.envelopePath}`;
  renameSync(path, `${input.envelopeRoot}/retained-original-response.bak`);
  await assert.rejects(phase31Request({ ...input, attemptNo: 2, mode: 'resume' }), contractRule('resume-evidence'));
});
await checkAsync('corrupt prior response bytes cannot authorize successful resume', async () => {
  const input = transportInput('corrupt-prior-response', basicProvider());
  const first = await phase31Request(input);
  assert.ok(first.envelopePath);
  const path = `${input.envelopeRoot}/${first.envelopePath}`;
  const data = JSON.parse(readFileSync(path, 'utf8')) as { rows: string[][] };
  data.rows[0]![1] = 'changed-without-new-evidence';
  writeFileSync(path, phase31CanonicalBytes(data));
  await assert.rejects(phase31Request({ ...input, attemptNo: 2, mode: 'resume' }), contractRule('resume-evidence'));
});
await checkAsync('consistent full pages followed by an empty terminal page remain complete', async () => {
  let calls = 0;
  const input = transportInput('page-success', { page: (...args) => {
    calls += 1;
    const base = basicProvider().page(...args);
    return { ...base, rows: calls < 3 ? base.rows : [], morePages: calls < 3 };
  } });
  const result = await phase31Request(input);
  assert.equal(calls, 3); assert.equal(result.complete, true);
  assert.ok(result.envelope);
  assert.equal(result.envelope.rows.length, 2); assert.equal(result.envelope.pages.length, 3);
});
await checkAsync('cross-page field drift refuses immediately without retry or promotion', async () => {
  let calls = 0;
  const input = transportInput('page-drift', { page: (...args) => {
    calls += 1;
    const base = basicProvider().page(...args);
    return { ...base, fields: calls === 2 ? [...base.fields].reverse() : base.fields, morePages: true };
  } });
  await assert.rejects(phase31Request(input), contractRule('page-fields'));
  assert.equal(calls, 2);
  assert.equal(phase31ReadLedger(input.ledgerPath).records.filter((record) => record.type === 'RESERVATION').length, 2);
  assert.equal(existsSync(`${input.envelopeRoot}/${phase31EnvelopeFileName(input.logicalId, 1)}`), false);
});
await checkAsync('success with a page error or malformed row refuses after exactly one paid call', async () => {
  for (const kind of ['error', 'width', 'duplicate-fields'] as const) {
    let calls = 0;
    const input = transportInput(`page-invalid-${kind}`, { page: (...args) => {
      calls += 1;
      const base = basicProvider().page(...args);
      return { ...base, errorCode: kind === 'error' ? 'BAD_PAGE' : '0',
        fields: kind === 'duplicate-fields' ? base.fields.map(() => 'code') : base.fields,
        rows: kind === 'width' ? [['sz.000002']] : base.rows };
    } });
    await assert.rejects(phase31Request(input), contractRule('page-schema'));
    assert.equal(calls, 1);
    assert.equal(phase31ReadLedger(input.ledgerPath).records.filter((record) => record.type === 'RESERVATION').length, 1);
  }
});
await checkAsync('ledger cache refuses same-size corruption even when its mtime is restored', async () => {
  const input = transportInput('ledger-cache-identity', basicProvider());
  await phase31Request(input);
  const before = phase31ReadLedger(input.ledgerPath);
  assert.ok(before.records.length > 0);
  assert.equal(phase31ReadLedger(input.ledgerPath).lastHash, before.lastHash);
  const metadata = statSync(input.ledgerPath);
  const bytes = readFileSync(input.ledgerPath);
  const changed = Buffer.from(bytes);
  const position = changed.indexOf(Buffer.from('"seq":0'));
  assert.ok(position >= 0);
  changed[position + 6] = '9'.charCodeAt(0);
  writeFileSync(input.ledgerPath, changed);
  utimesSync(input.ledgerPath, metadata.atime, metadata.mtime);
  assert.equal(statSync(input.ledgerPath).size, metadata.size);
  assert.throws(() => phase31ReadLedger(input.ledgerPath), contractRule('ledger'));
});
await checkAsync('ledger reader rejects a partial trailing record instead of ignoring it', async () => {
  const input = transportInput('ledger-partial', basicProvider());
  await phase31Request(input);
  const bytes = readFileSync(input.ledgerPath);
  writeFileSync(input.ledgerPath, bytes.subarray(0, bytes.length - 1));
  assert.throws(() => phase31ReadLedger(input.ledgerPath), (error: unknown) => error instanceof Phase31IoError && error.rule === 'row-format');
});
function evidenceBinding(input: ReturnType<typeof transportInput>) {
  return phase31InspectAttemptEvidence({ rawRoot: input.envelopeRoot, ledgerPath: input.ledgerPath,
    budgetPath: input.budgetPath, requests: [{ logicalId: input.logicalId, method: input.method, args: input.args }] });
}
function rewriteLedger(path: string, rows: readonly Phase31LedgerRecord[]): void {
  let previous = '0'.repeat(64);
  const signed = rows.map((row, seq) => {
    const changed = { ...row, seq, prevHash: previous };
    const recordHash = phase31LedgerRecordHash(changed);
    previous = recordHash;
    return { ...changed, recordHash };
  });
  writeFileSync(path, signed.map((record) => phase31CanonicalBytes(record)).reduce((all, row) => Buffer.concat([all, row]), Buffer.alloc(0)));
}
await checkAsync('independent attempt binding accepts actual completion, duplicate and conflicting entities', async () => {
  const input = transportInput('bindings-positive', basicProvider());
  await phase31Request(input);
  await phase31Request({ ...input, attemptNo: 2, mode: 'resume' });
  await phase31Request({ ...input, attemptNo: 3, mode: 'resume', provider: basicProvider('different') });
  const result = evidenceBinding(input);
  assert.equal(result.reservations, 3); assert.equal(result.completions, 1); assert.equal(result.terminals, 3);
});
await checkAsync('a rehashed chain cannot forge a completion reservation, request, entity, total or status', async () => {
  for (const kind of ['reservation', 'request', 'entity', 'total', 'status'] as const) {
    const input = transportInput(`bindings-forged-${kind}`, basicProvider());
    await phase31Request(input);
    evidenceBinding(input);
    const rows = phase31ReadLedger(input.ledgerPath).records.map((row) => row.type !== 'COMPLETION' ? row : {
      ...row, wireReservationId: kind === 'reservation' ? 'NOT_A_RESERVED_EXCHANGE' : row.wireReservationId,
      requestHash: kind === 'request' ? 'f'.repeat(64) : row.requestHash,
      envelopePath: kind === 'entity' ? '../other.json' : row.envelopePath,
      budgetAfter: kind === 'total' ? row.budgetAfter + 1 : row.budgetAfter,
      type: kind === 'status' ? 'FAILURE' : row.type });
    rewriteLedger(input.ledgerPath, rows);
    assert.equal(phase31ReadLedger(input.ledgerPath).records.length, rows.length);
    assert.throws(() => evidenceBinding(input), contractRule('attempt-binding'));
  }
});
await checkAsync('rebound response hashes cannot transfer a page reservation from another attempt', async () => {
  const input = transportInput('bindings-wrong-page', basicProvider());
  const first = await phase31Request(input);
  const second = await phase31Request({ ...input, attemptNo: 2, mode: 'resume' });
  assert.ok(first.envelope); assert.ok(second.envelope);
  evidenceBinding(input);
  const file = `${input.envelopeRoot}/${phase31EnvelopeFileName(input.logicalId, 2)}`;
  const changed = { ...second.envelope, pages: [{ ...second.envelope.pages[0]!, wireReservationId: first.envelope.pages[0]!.wireReservationId }] };
  writeFileSync(file, phase31CanonicalBytes(changed));
  const rows = phase31ReadLedger(input.ledgerPath).records.map((record) => record.type === 'DUPLICATE'
    ? { ...record, envelopeSha256: digestFile(file), wireReservationId: changed.pages[0]!.wireReservationId } : record);
  rewriteLedger(input.ledgerPath, rows);
  assert.throws(() => evidenceBinding(input), contractRule('attempt-binding'));
});
await checkAsync('real transport retries pay three times and use the injected second-based backoff', async () => {
  let calls = 0;
  const input = transportInput('retry-clock', { page: () => {
    calls += 1;
    return { fields: [], rows: [], outcome: 'TIMEOUT', errorCode: 'TIMEOUT', errorMessage: 'fixture timeout', morePages: false, durationMs: 40_001 };
  } });
  const outcome = await phase31Request(input);
  assert.equal(calls, 3);
  assert.equal(outcome.exchanges, 3);
  assert.equal(outcome.complete, false);
  assert.equal(outcome.status, 'FAILED');
  assert.equal(input.clock.now(), 3 * 40_001 + 5_000 + 20_000);
  assert.equal(phase31ReadLedger(input.ledgerPath).records.filter((row) => row.type === 'RESERVATION').length, 3);
  assert.equal(readFileSync(input.budgetPath, 'utf8').trim().split('\n').length, 3);
});
await checkAsync('a permanent response is not retried and its failed attempt remains readable after recovery', async () => {
  let calls = 0;
  const input = transportInput('failed-then-success', { page: () => {
    calls += 1;
    return { fields: [], rows: [], outcome: 'PERMANENT', errorCode: 'PERMANENT', errorMessage: 'fixture failure', morePages: false };
  } });
  const first = await phase31Request(input);
  assert.equal(calls, 1);
  assert.equal(first.status, 'FAILED');
  assert.equal(input.clock.now(), 0);
  assert.ok(first.envelopePath);
  const failedPath = `${input.envelopeRoot}/${first.envelopePath}`;
  assert.equal(digestFile(failedPath), first.envelopeSha256);
  const second = await phase31Request({ ...input, attemptNo: 2, mode: 'resume', provider: basicProvider() });
  assert.equal(second.status, 'SUCCESS');
  assert.equal(second.resolution, 'EXECUTED');
  assert.ok(second.envelopePath);
  assert.equal(digestFile(`${input.envelopeRoot}/${second.envelopePath}`), second.envelopeSha256);
  assert.equal(digestFile(failedPath), first.envelopeSha256);
});
await checkAsync('login, data and logout each observe their own already-durable debit', async () => {
  const order: string[] = [];
  let input: ReturnType<typeof transportInput>;
  const paid = (kind: string) => {
    order.push(kind);
    assert.equal(phase31ReadBudget(input.budgetPath, 100).spent, order.length);
    assert.equal(phase31ReadLedger(input.ledgerPath).records.at(-1)?.type, 'RESERVATION');
    return { outcome: 'SUCCESS' as const, errorCode: '0', errorMessage: '' };
  };
  input = transportInput('handshake-paid', {
    login: () => paid('login'), logout: () => paid('logout'),
    page: (...args) => { paid('page'); return basicProvider().page(...args); },
  });
  const result = await phase31Request(input);
  assert.deepEqual(order, ['login', 'page', 'logout']); assert.equal(result.exchanges, 3);
  assert.equal(result.complete, true); assert.equal(evidenceBinding(input).reservations, 3);
});
await checkAsync('two resets pay one relogin and both retries without repeating a relogin', async () => {
  const order: string[] = []; let pages = 0;
  const ok = () => ({ outcome: 'SUCCESS' as const, errorCode: '0', errorMessage: '' });
  const input = transportInput('handshake-reset', {
    login: () => { order.push('login'); return ok(); },
    relogin: () => { order.push('relogin'); return ok(); },
    logout: () => { order.push('logout'); return ok(); },
    page: (...args) => { order.push('page'); pages += 1;
      return pages < 3 ? { fields: [], rows: [], morePages: false, outcome: 'RESET', errorCode: 'RESET', errorMessage: 'fixture reset' } : basicProvider().page(...args); },
  });
  const result = await phase31Request(input);
  assert.deepEqual(order, ['login', 'page', 'relogin', 'page', 'page', 'logout']);
  assert.equal(result.exchanges, 6); assert.equal(input.clock.now(), 25000);
  assert.equal(result.complete, true); assert.equal(result.errorCode, '0'); evidenceBinding(input);
});
await checkAsync('an unpaid logout is never called and cannot leave an exhausted request complete', async () => {
  let logoutCalls = 0;
  const input = transportInput('handshake-quota', { login: () => ({ outcome: 'SUCCESS', errorCode: '0', errorMessage: '' }),
    logout: () => { logoutCalls += 1; return { outcome: 'SUCCESS', errorCode: '0', errorMessage: '' }; }, page: basicProvider().page });
  const result = await phase31Request({ ...input, budgetLimit: 2 });
  assert.equal(logoutCalls, 0); assert.equal(result.exchanges, 2);
  assert.equal(result.complete, false); assert.equal(result.status, 'INCOMPLETE'); assert.equal(result.errorCode, 'BUDGET_EXHAUSTED');
  assert.deepEqual(phase31ValidateEnvelope(result.envelope), []); evidenceBinding(input);
});
await checkAsync('failed response rows survive physically and a failed resume is not a conflicting success', async () => {
  const input = transportInput('failed-response-rows', basicProvider());
  const first = await phase31Request(input);
  const failed = await phase31Request({ ...input, attemptNo: 2, mode: 'resume', provider: { page: (...args) => ({ ...basicProvider().page(...args), outcome: 'PERMANENT', errorCode: 'PROVIDER_ERROR', errorMessage: 'fixture partial response' }) } });
  assert.ok(failed.envelope); assert.ok(first.envelope);
  assert.deepEqual(failed.envelope.rows, first.envelope.rows);
  assert.equal(failed.status, 'INCOMPLETE'); assert.equal(failed.complete, false);
  assert.equal(failed.resolution, 'EXECUTED'); assert.deepEqual(phase31ValidateEnvelope(failed.envelope), []);
  const bound = evidenceBinding(input); assert.equal(bound.completions, 1); assert.equal(bound.failures, 1);
});
await checkAsync('a schema failure still pays for an attempted cleanup logout without sealing a success', async () => {
  const order: string[] = [];
  const ok = () => ({ outcome: 'SUCCESS' as const, errorCode: '0', errorMessage: '' });
  const input = transportInput('handshake-cleanup', { login: () => { order.push('login'); return ok(); },
    logout: () => { order.push('logout'); return ok(); },
    page: (...args) => { order.push('page'); return { ...basicProvider().page(...args), errorCode: 'INVALID' }; } });
  await assert.rejects(phase31Request(input), contractRule('page-schema'));
  assert.deepEqual(order, ['login', 'page', 'logout']);
  assert.equal(phase31ReadBudget(input.budgetPath, 100).spent, 3);
  assert.ok(phase31ReadLedger(input.ledgerPath).records.every((row) => row.type === 'RESERVATION'));
});
await checkAsync('an interrupted reservation cannot be refunded when the wire debit was not yet written', async () => {
  let calls = 0;
  const input = transportInput('wire-interruption', { page: (...args) => { calls += 1; return basicProvider().page(...args); } });
  phase31AppendLedger(input.ledgerPath, { type: 'RESERVATION', logicalId: input.logicalId, attemptNo: 1, requestHash: input.logicalId,
    wireReservationId: phase31ReservationId(input.logicalId, 1, 0, 0), envelopeSha256: null, envelopePath: null, responseContentSha256: null,
    budgetBefore: 0, budgetAfter: 1, detail: 'wire:page:1:0' });
  const result = await phase31Request({ ...input, attemptNo: 2 });
  assert.equal(calls, 1); assert.equal(result.exchanges, 1);
  assert.equal(phase31ReadBudget(input.budgetPath, 100).spent, 2); evidenceBinding(input);
});
await checkAsync('malformed wire counters refuse before any provider call', async () => {
  let calls = 0;
  const input = transportInput('wire-malformed', { page: (...args) => { calls += 1; return basicProvider().page(...args); } });
  writeFileSync(input.budgetPath, 'reset\n');
  await assert.rejects(phase31Request(input), contractRule('wire-budget-ledger'));
  assert.equal(calls, 0);
});

await checkAsync('canonical sources follow first ledger success even when attempt numbers descend or exceed three digits', async () => {
  const base = transportInput('first-source-order', basicProvider());
  const root = base.envelopeRoot.slice(0, base.envelopeRoot.lastIndexOf('/'));
  const input = { ...base, ledgerPath: `${root}/attempt-ledger.jsonl` };
  const first = await phase31Request({ ...input, attemptNo: 1000 });
  const later = await phase31Request({ ...input, attemptNo: 1, mode: 'resume' });
  assert.equal(later.resolution, 'REUSED');
  const files = [phase31EnvelopeFileName(input.logicalId, 1), phase31EnvelopeFileName(input.logicalId, 1000)];
  assert.equal(phase31ProducerCanonicalResponse(input.envelopeRoot, files).envelope.sourceSha256, first.envelopeSha256);
  assert.equal(phase31VerifierCanonicalResponse(input.envelopeRoot, files).envelope.sourceSha256, first.envelopeSha256);
  const method = 'query_trade_dates'; const args = { start_date: '2005-11-01', end_date: '2026-10-28' };
  await phase31Request({ ...input, method, args, logicalId: phase31LogicalId(method, args), attemptNo: 1,
    provider: { page: () => ({ fields: ['calendar_date', 'is_trading_day'], rows: [['2006-11-01', '1']], morePages: false, outcome: 'SUCCESS', errorCode: '0', errorMessage: '' }) } });
  const parameters = { stageId: 'PHASE31-DATA-ADAPTER', attempt: 'CODEX_FIX', sealedAt: input.observationTime };
  const p = phase31WriteSeal(root, 'seals/physical-denominator.json', 'physical-denominator', { sourceKind: 'FIXTURE' }, parameters);
  const m = phase31WriteSeal(root, 'seals/m1-universe.json', 'M1-universe', { sourceKind: 'FIXTURE' }, parameters);
  const listing = [...phase31RebuildRawUnits({ rawRoot: input.envelopeRoot, symbols: ['000002'], window: { start: args.start_date, end: args.end_date },
    inputObservationTime: input.observationTime, physicalDenominator: { path: p.relativePath, sha256: p.fileSha256 }, universeSeal: { path: m.relativePath, sha256: m.fileSha256 } })]
    .find((entry) => entry.unit.axis === 'listing_status')!;
  assert.equal(listing.unit.sourceSha256, first.envelopeSha256);
});

const ioRule = (rule: string) => (error: unknown): boolean =>
  error instanceof Phase31IoError && error.rule === rule;
check('bounded text and line readers preserve UTF-8 across the real 64KiB read boundary', () => {
  const path = `${componentRoot}/unicode.jsonl`;
  const value = { text: 'x'.repeat(65_525) + '中文😀' };
  const bytes = phase31CanonicalBytes(value);
  writeFileSync(path, bytes);
  assert.equal(phase31ReadBoundedText(path), bytes.toString('utf8'));
  const lines = [...phase31BoundedLines(path)];
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]!.line), value);
  assert.equal(phase31PhysicalFileSha256(path), createHash('sha256').update(bytes).digest('hex'));
});
check('a file larger than its declared raw bound is refused', () => {
  const path = `${componentRoot}/raw-over-bound.json`;
  writeFileSync(path, 'x'.repeat(200));
  assert.throws(() => phase31ReadBoundedText(path, 100), ioRule('read-limit'));
  assert.throws(() => phase31PhysicalFileSha256(path, 100), ioRule('read-limit'));
});
check('line limits include LF and refuse the first excess byte', () => {
  const path = `${componentRoot}/row-exact.jsonl`;
  writeFileSync(path, 'x'.repeat(63) + '\n');
  assert.equal([...phase31BoundedLines(path, 64)].length, 1);
  writeFileSync(path, 'x'.repeat(64) + '\n');
  assert.throws(() => [...phase31BoundedLines(path, 64)], ioRule('row-limit'));
});
check('a missing newline cannot grow an unbounded pending string', () => {
  const path = `${componentRoot}/unterminated-large.jsonl`;
  writeFileSync(path, 'x'.repeat(1024 * 1024 + 8));
  assert.throws(() => [...phase31BoundedLines(path)], ioRule('row-limit'));
});
check('a short final row without LF is not silently accepted as canonical JSONL', () => {
  const path = `${componentRoot}/unterminated-short.jsonl`;
  writeFileSync(path, '{"a":1}');
  assert.throws(() => [...phase31BoundedLines(path)], ioRule('row-format'));
});
check('the actual shard generator, callback, boundary and verifier read the valid stream', () => {
  const root = `${componentRoot}/shard-readers-positive`;
  mkdirSync(root, { recursive: true });
  const writer = phase31CreateShardWriter({ root, directory: 'data-units' });
  writer.write('a', { value: 1 });
  writer.write('b', { value: 2 });
  const index = writer.finish();
  phase31WriteShardIndex(root, 'data-units', index);
  assert.deepEqual([...phase31ShardRowStream(root, 'data-units')], [{ value: 1 }, { value: 2 }]);
  const rows: unknown[] = [];
  assert.equal(phase31StreamShardRows(root, 'data-units', (row) => rows.push(row)), 2);
  assert.deepEqual(rows, [{ value: 1 }, { value: 2 }]);
  assert.deepEqual(phase31ShardBoundaryRows(root, 'data-units'), { first: { value: 1 }, last: { value: 2 } });
  assert.deepEqual(phase31VerifyShardIndex(root, index), []);
});
check('all actual shard readers refuse an oversized unterminated row', () => {
  const root = `${componentRoot}/shard-readers-negative`;
  mkdirSync(root, { recursive: true });
  const writer = phase31CreateShardWriter({ root, directory: 'data-units' });
  writer.write('a', { value: 1 });
  const index = writer.finish();
  phase31WriteShardIndex(root, 'data-units', index);
  writeFileSync(`${root}/data-units/${index.shards[0]!.relativePath}`, 'x'.repeat(1024 * 1024 + 8));
  assert.throws(() => [...phase31ShardRowStream(root, 'data-units')], ioRule('row-limit'));
  assert.throws(() => phase31StreamShardRows(root, 'data-units', () => undefined), ioRule('row-limit'));
  assert.throws(() => phase31ShardBoundaryRows(root, 'data-units'), ioRule('row-limit'));
  assert.throws(() => phase31VerifyShardIndex(root, index), ioRule('row-limit'));
});
check('a seal is fsynced, physically readable and cannot be overwritten', () => {
  const root = `${componentRoot}/seal-write`;
  mkdirSync(root, { recursive: true });
  const parameters = { stageId: 'PHASE31-DATA-ADAPTER', attempt: 'CODEX_FIX', sealedAt: '2026-11-05T00:00:00.000Z' };
  const sealed = phase31WriteSeal(root, 'seals/m0-calendar.json', 'M0-calendar', { sessions: ['2006-11-01'] }, parameters);
  const read = phase31ReadSeal(sealed.absolutePath);
  assert.equal(read.fileSha256, sealed.fileSha256);
  assert.deepEqual(read.seal.payload, { sessions: ['2006-11-01'] });
  assert.equal(digestFile(sealed.absolutePath), sealed.fileSha256);
  assert.throws(() => phase31WriteSeal(root, 'seals/m0-calendar.json', 'M0-calendar', { sessions: [] }, parameters), contractRule('seal'));
  assert.equal(digestFile(sealed.absolutePath), sealed.fileSha256);
});

check('three independent request builders agree on every frozen tuple and its order', () => {
  const symbols = Array.from({ length: 100 }, (_, index) => String(index + 1).padStart(6, '0'));
  const planned = phase31PlanUnits(symbols);
  const independentlyRebuilt = phase31VerifierRequests(symbols);
  const readback = phase31ReadbackRequests(symbols);
  assert.equal(planned.length, 2601);
  assert.deepEqual(planned.map((request) => phase31CanonicalBytes(request)), readback.map((request) => phase31CanonicalBytes(request)));
  assert.deepEqual(phase31VerifierCompareRequests(planned, independentlyRebuilt), []);
  for (const kind of ['missing-year', 'permuted', 'method', 'arguments', 'duplicated'] as const) {
    const changed = [...independentlyRebuilt];
    if (kind === 'missing-year') changed.splice(changed.findIndex((request) => request.method === 'query_dividend_data'), 1);
    if (kind === 'permuted') [changed[0], changed[1]] = [changed[1]!, changed[0]!];
    if (kind === 'method') changed[0] = { ...changed[0]!, method: 'query_stock_basic' };
    if (kind === 'arguments') changed[0] = { ...changed[0]!, args: { ...changed[0]!.args, start_date: '2006-01-01' } };
    if (kind === 'duplicated') changed[1] = changed[0]!;
    assert.notEqual(phase31VerifierCompareRequests(planned, changed).length, 0, kind);
  }
});
await checkAsync('attempt binding refuses an orphan response and a foreign external ledger anchor', async () => {
  const input = transportInput('bindings-orphan', basicProvider());
  await phase31Request(input);
  evidenceBinding(input);
  assert.throws(() => phase31InspectAttemptEvidence({ rawRoot: input.envelopeRoot, ledgerPath: input.ledgerPath,
    budgetPath: input.budgetPath, requests: [{ logicalId: input.logicalId, method: input.method, args: input.args }],
    expectedLastHash: 'f'.repeat(64) }), contractRule('attempt-binding'));
  writeFileSync(`${input.envelopeRoot}/orphan.json`, '{}\n');
  assert.throws(() => evidenceBinding(input), contractRule('attempt-binding'));
});
check('the active Codex receipt binds current checkpoint and every immutable authority input', () => {
  const relative = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/141_PHASE_3_1A_CODEX_SUPPLEMENT_ACTIVATION.json';
  const expected = 'cac898b26f213ab166a86fe8f6904023598376f1ef99da858f71a84766116d71';
  const activation = phase31VerifyR1Activation('/repo', relative, expected);
  assert.equal(activation.implementationOwner, 'Codex'); assert.equal(activation.attempt, 'CODEX_FIX');
  assert.deepEqual(phase31VerifyCheckpoint('/repo', activation.checkpoint), []);
  assert.equal(phase31FinalTargetMatches(activation.finalNativeRoot, '/work/phase31', activation), true);
  assert.equal(phase31FinalTargetMatches(activation.finalNativeRoot, '/work/other-output', activation), false);
  assert.equal(phase31FinalTargetMatches('/work/forged-native', '/work/phase31', activation), false);
  const raw = JSON.parse(readFileSync(`/repo/${relative}`, 'utf8')) as Record<string, unknown>;
  for (const kind of ['owner', 'state', 'attempt', 'permission', 'budget', 'target'] as const) {
    const changed = structuredClone(raw);
    if (kind === 'owner') changed['implementationOwner'] = 'ClaudeCode';
    if (kind === 'state') changed['state'] = 'R1_IMPLEMENTING';
    if (kind === 'attempt') changed['attempt'] = 'R1';
    if (kind === 'permission') delete (changed['permissions'] as Record<string, unknown>)['network'];
    if (kind === 'budget') (changed['budgets'] as Record<string, unknown>)['R1Remaining'] = 1;
    if (kind === 'target') changed['finalOutRoot'] = '/work/other-output';
    const path = `${componentRoot}/forged-activation-${kind}.json`;
    writeFileSync(path, phase31CanonicalBytes(changed));
    assert.throws(() => phase31VerifyR1Activation('/repo', relative, digestFile(path), path),
      (error: unknown) => error instanceof Phase31AuthorityError && error.rule === 'activation');
  }
});
check('M1 is independently bound to projection, provenance and all three physical group authorities', () => {
  const sourceRoot = '/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase31-inputs';
  const names = ['universe.json', 'authority-groups.json', 'dataset-groups.json', 'universe-lock-groups.json', 'INPUT_PROVENANCE.json'];
  const projection = JSON.parse(readFileSync(`${sourceRoot}/universe.json`, 'utf8')) as { sourceSha256: string; sourceEffectiveAsOf: string; symbols: { symbol: string; groupId: string; groupName: string }[] };
  const groups = new Map(projection.symbols.map((row) => [row.groupId, row.groupName]));
  const m1 = { sourceSha256: projection.sourceSha256, sourceEffectiveAsOf: projection.sourceEffectiveAsOf, historicalPitMembership: false,
    symbols: projection.symbols, groups: [...groups].map(([groupId, groupName]) => ({ groupId, groupName })).sort((a, b) => a.groupId < b.groupId ? -1 : a.groupId > b.groupId ? 1 : 0) };
  for (const kind of ['valid', 'm1-drift', 'authority-drift', 'missing-authority', 'historical-pit'] as const) {
    const root = `${componentRoot}/universe-${kind}`;
    mkdirSync(`${root}/phase31-inputs`, { recursive: true });
    for (const name of names) writeFileSync(`${root}/phase31-inputs/${name}`, readFileSync(`${sourceRoot}/${name}`));
    if (kind === 'authority-drift') {
      const path = `${root}/phase31-inputs/dataset-groups.json`;
      const raw = JSON.parse(readFileSync(path, 'utf8')) as { groupOf: Record<string, string> };
      raw.groupOf[Object.keys(raw.groupOf)[0]!] = 'foreign-group';
      writeFileSync(path, phase31CanonicalBytes(raw));
      const provenancePath = `${root}/phase31-inputs/INPUT_PROVENANCE.json`;
      const provenance = JSON.parse(readFileSync(provenancePath, 'utf8')) as { files: { sandboxPath: string; sha256: string }[] };
      provenance.files.find((row) => row.sandboxPath.endsWith('/dataset-groups.json'))!.sha256 = digestFile(path);
      writeFileSync(provenancePath, phase31CanonicalBytes(provenance));
    }
    const inputSeal = phase31SealInputs(names.map((name) => ({ relativePath: `phase31-inputs/${name}`,
      sha256: digestFile(`${root}/phase31-inputs/${name}`), bytes: statSync(`${root}/phase31-inputs/${name}`).size })),
      '2026-11-05T00:00:00.000Z', 'CODEX_FIX');
    writeFileSync(`${root}/input-seal.json`, phase31CanonicalBytes(inputSeal));
    if (kind === 'missing-authority') renameSync(`${root}/phase31-inputs/authority-groups.json`, `${root}/retained-authority.json`);
    const candidate = structuredClone(m1);
    if (kind === 'm1-drift') candidate.symbols[0]!.groupId = 'foreign-group';
    const inspected = { inputsRoot: root, m1: kind === 'historical-pit' ? { ...candidate, historicalPitMembership: true } : candidate,
      stageId: 'PHASE31-DATA-ADAPTER', attempt: 'CODEX_FIX' };
    if (kind === 'valid') assert.deepEqual(phase31InspectUniverseEvidence(inspected), projection.symbols.map((row) => row.symbol));
    else if (kind === 'missing-authority') assert.throws(() => phase31InspectUniverseEvidence(inspected), (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT');
    else assert.throws(() => phase31InspectUniverseEvidence(inspected), contractRule('universe-binding'));
  }
});
check('independent main-calendar gate requires every one of the 240 report months', () => {
  const dates = Array.from({ length: 240 }, (_, offset) => {
    const month = 2006 * 12 + 10 + offset;
    return `${Math.floor(month / 12)}-${String(month % 12 + 1).padStart(2, '0')}-01`;
  });
  phase31AssertReadbackCalendarCoverage(dates);
  assert.throws(() => phase31AssertReadbackCalendarCoverage(dates.filter((_, index) => index !== 137)), contractRule('calendar-coverage'));
  assert.throws(() => phase31AssertReadbackCalendarCoverage([...dates.slice(1), dates[1]!]), contractRule('calendar-coverage'));
});
check('the process write guard prepays real imported writers, copies and reports and refuses before overflow', () => {
  const source = `
    import assert from 'node:assert/strict';
    import fs, { writeFileSync } from 'node:fs';
    import { phase31InstallWriteGuard } from '/work/phase31/build/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/write-guard.js';
    const root = '/work/phase31/component-checks/guard-process';
    fs.mkdirSync(root, { recursive: true });
    const guard = phase31InstallWriteGuard(root, root + '/disk-budget.jsonl', 40000);
    writeFileSync(root + '/first.bin', Buffer.alloc(1024));
    fs.copyFileSync(root + '/first.bin', root + '/copy.bin');
    const fd = fs.openSync(root + '/fd.bin', 'wx');
    fs.writeSync(fd, Buffer.alloc(512), 0, 512, null); fs.closeSync(fd);
    assert.throws(() => fs.writeFileSync(root + '/overflow.bin', Buffer.alloc(50000)), (error) => error.rule === 'disk-budget');
    assert.equal(fs.existsSync(root + '/overflow.bin'), false);
    await assert.rejects(fs.promises.writeFile(root + '/uncovered.bin', 'no'), (error) => error.rule === 'write-guard');
    assert.equal(fs.existsSync(root + '/uncovered.bin'), false);
    const { Phase31DiskBudget } = await import('/work/phase31/build/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/budget.js');
    Phase31DiskBudget.open(root + '/disk-budget.jsonl', 40000).reserve(256, 'explicit legacy writer');
    fs.writeFileSync(root + '/report.json', '{}');
    const result = guard.snapshot();
    assert.ok(result.guardedBytes >= 1024 * 2 + 512);
    assert.ok(guard.budget.spent >= result.guardedBytes);
    assert.ok(result.calls.writeFileSync && result.calls.copyFileSync && result.calls.writeSync);
    process.stdout.write(JSON.stringify({ passed: true, spent: guard.budget.spent, ...result }));
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).passed, true);
});
check('SDK extraction has a zero-write plan and refuses missing prepayment before creating files', () => {
  const script = '/repo/backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-sdk-pagination.py';
  const wheel = '/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase31-inputs/baostock-0.9.1-py3-none-any.whl';
  const root = `${componentRoot}/sdk-plan`;
  const args = [script, '--wheel', wheel, '--work', `${root}/wheel-test`, '--report', `${root}/report.json`];
  const planned = spawnSync('python3', [...args, '--plan-only'], { encoding: 'utf8' });
  assert.equal(planned.status, 0, planned.stderr);
  const plan = JSON.parse(planned.stdout) as { prepaidBytes: number; uncompressedBytes: number };
  assert.ok(plan.prepaidBytes > plan.uncompressedBytes);
  assert.equal(existsSync(root), false);
  const refused = spawnSync('python3', args, { encoding: 'utf8' });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /exact prepaid plan/u);
  assert.equal(existsSync(root), false);
  const budget = Phase31DiskBudget.open(`${componentRoot}/sdk-plan-budget.jsonl`);
  budget.reserve(plan.prepaidBytes, 'all SDK fixture writes before the child starts');
  const result = spawnSync('python3', [...args, '--prepaid-bytes', String(plan.prepaidBytes)], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(`${root}/report.json`), true);
  assert.equal(budget.spent >= plan.prepaidBytes, true);
});
check('quota exhaustion and malformed evidence have different terminal classifications', () => {
  assert.match(new Phase31DiskBudgetError('disk-budget', 'quota').message, /^BLOCKED_RESOURCE/u);
  assert.match(new Phase31DiskBudgetError('ledger', 'corrupt').message, /^EVIDENCE_REJECTED/u);
  assert.match(new Phase31IoError('row-limit', 'quota').message, /^BLOCKED_RESOURCE/u);
  assert.match(new Phase31IoError('read-drift', 'changed').message, /^EVIDENCE_REJECTED/u);
});
check('actual compiler outputs and toolchain are bound to prepaid compilation evidence', () => {
  const reportPath = '/work/phase31/compilation-accounting.json';
  const bootstrap = '/repo/backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-budget-bootstrap.py';
  const report = JSON.parse(readFileSync(reportPath, 'utf8')) as { compilerArguments: string[]; compilerMode: string; bootstrapSourceSha256: string; files: { path: string; sha256: string; bytes: number }[] };
  const compiler = phase31CompilerFiles('/repo/backend');
  phase31VerifyCompilerAccounting('/work/phase31/build', reportPath, bootstrap, compiler, report.compilerArguments);
  const bytes = report.files.reduce((total, row) => total + row.bytes, 0);
  assert.ok(Phase31DiskBudget.open('/work/phase31/disk-budget.jsonl').spent >= bytes);
  for (const kind of ['output-hash', 'missing-output', 'arguments', 'bootstrap', 'probe'] as const) {
    const changed = structuredClone(report);
    if (kind === 'output-hash') changed.files[0]!.sha256 = '0'.repeat(64);
    if (kind === 'missing-output') changed.files.pop();
    if (kind === 'arguments') changed.compilerArguments.push('--skipLibCheck');
    if (kind === 'bootstrap') changed.bootstrapSourceSha256 = '0'.repeat(64);
    if (kind === 'probe') changed.compilerMode = 'probe';
    const path = `${componentRoot}/compiler-receipt-${kind}.json`;
    writeFileSync(path, phase31CanonicalBytes(changed));
    assert.throws(() => phase31VerifyCompilerAccounting('/work/phase31/build', path, bootstrap, compiler, report.compilerArguments),
      (error: unknown) => error instanceof Phase31AuthorityError && error.rule === 'compiler-accounting');
  }
});
check('the real compiler broker refuses before an over-quota write and preserves paid probes', () => {
  const script = '/repo/backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-budget-bootstrap.py';
  const current = Phase31DiskBudget.open('/work/phase31/disk-budget.jsonl').spent;
  const blockedRoot = `${componentRoot}/compiler-blocked`;
  const blocked = spawnSync('python3', [script, '--out', blockedRoot, '--limit', String(current + 1000), '--probe-bytes', '50000'], { encoding: 'utf8' });
  assert.equal(blocked.status, 2, blocked.stderr);
  assert.equal(existsSync(`${blockedRoot}/build/probe.js`), false);
  const root = `${componentRoot}/compiler-paid`;
  const good = spawnSync('python3', [script, '--out', root, '--probe-bytes', '128'], { encoding: 'utf8' });
  assert.equal(good.status, 0, good.stderr);
  assert.equal(statSync(`${root}/build/probe.js`).size, 128);
  const before = digestFile(`${root}/build/probe.js`);
  const repeated = spawnSync('python3', [script, '--out', root, '--probe-bytes', '128'], { encoding: 'utf8' });
  assert.equal(repeated.status, 1);
  assert.match(repeated.stderr, /already exists/u);
  assert.equal(digestFile(`${root}/build/probe.js`), before);
});
check('the actual verifier graph gate accepts its real closure and refuses a producer-parser injection', () => {
  const rows = phase31EnumerateSourceClosure('/repo', ['backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/phase.ts'])
    .map((relativePath) => ({ relativePath }));
  phase31AssertVerifierClosureIndependent(rows);
  assert.ok(rows.some((row) => row.relativePath.endsWith('/verifier/parse.ts')));
  assert.throws(() => phase31AssertVerifierClosureIndependent([...rows,
    { relativePath: 'backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/parse.ts' }]), contractRule('closure-independence'));
});
check('the frozen manifest validates every physical input rather than only its own digest', () => {
  const path = '/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/122_PHASE_3_1_PREIMPLEMENTATION_MANIFEST.json';
  const verified = phase31VerifyManifest('/repo', path, '6ec31ef7a25032b4e0c471e17d2a2018262bdaccc501ec8e78511c5948b7d38c');
  assert.equal(verified.inputs.length, 43);
  const changed = JSON.parse(readFileSync(path, 'utf8')) as { inputs: { sha256: string }[] };
  changed.inputs[0]!.sha256 = '0'.repeat(64);
  const copy = `${componentRoot}/drifted-input-manifest.json`;
  writeFileSync(copy, phase31CanonicalBytes(changed));
  assert.throws(() => phase31VerifyManifest('/repo', copy, digestFile(copy)),
    (error: unknown) => error instanceof Phase31AuthorityError && error.rule === 'input-drift');
});
await checkAsync('actual action-state controls exercise raw responses and all three collection paths', async () => {
  const results = await phase31RunActionStateControls(`${componentRoot}/actual-action-controls`);
  assert.deepEqual(results.map((entry) => entry.id), ['A09-F3', 'A09-F4', 'A09-F5']);
  assert.deepEqual(results.filter((result) => !result.ok), []);
  assert.ok(results.every((result) => result.twinAccepted === true && result.observedRule === 'UNKNOWN'));
});
check('source-context shape rejects re-signed missing permissions, wrong owner and invalid file identities', () => {
  const path = '/repo/backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/contracts.ts';
  const context = phase31BuildSourceContext({ owner: 'Codex', attempt: 'CODEX_FIX', contractSha256: '0'.repeat(64), manifestSha256: '0'.repeat(64),
    activationSha256: '0'.repeat(64), parentActivationSha256: '0'.repeat(64), amendmentSha256: '0'.repeat(64), inputSealSha256: '0'.repeat(64),
    files: [{ relativePath: 'backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/contracts.ts', sha256: digestFile(path), bytes: statSync(path).size }], toolchain: [] });
  const expected = { stageId: 'PHASE31-DATA-ADAPTER', attempt: 'CODEX_FIX', owner: 'Codex' };
  phase31AssertSourceContextShape(context, expected);
  for (const kind of ['permissions', 'owner', 'attempt', 'file-path', 'file-hash', 'empty-files'] as const) {
    const changed = JSON.parse(JSON.stringify(context));
    if (kind === 'permissions') delete changed.permissions.capital;
    if (kind === 'owner') changed.owner = 'ClaudeCode';
    if (kind === 'attempt') changed.attempt = 'R1';
    if (kind === 'file-path') changed.files[0].relativePath = '../outside.ts';
    if (kind === 'file-hash') changed.files[0].sha256 = null;
    if (kind === 'empty-files') changed.files = [];
    delete changed.contextSha256;
    changed.contextSha256 = createHash('sha256').update(phase31CanonicalBytes(changed).subarray(0, phase31CanonicalBytes(changed).length - 1)).digest('hex');
    assert.throws(() => phase31AssertSourceContextShape(changed, expected),
      (error: unknown) => error instanceof Phase31AuthorityError && error.rule === 'source-context');
  }
});
check('source allowlist rejects business, economic and barrel dependencies before they can execute', () => {
  const manifest = JSON.parse(readFileSync('/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/122_PHASE_3_1_PREIMPLEMENTATION_MANIFEST.json', 'utf8')) as { inputs: { path: string }[] };
  const closure = phase31EnumerateSourceClosure('/repo', ['backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acceptance.ts']);
  phase31AssertSourceClosureAllowed(closure, manifest.inputs);
  for (const foreign of ['backend/src/db/prisma.ts', 'backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/index.ts', 'backend/src/research/equity-leader-grid-backtest/risk-frontier/economic-runner/producer.ts']) {
    assert.throws(() => phase31AssertSourceClosureAllowed([...closure, foreign], manifest.inputs),
      (error: unknown) => error instanceof Phase31AuthorityError && error.rule === 'source-allowlist');
  }
});
check('final evidence binds the last journal and post-publication reports without a hash cycle', () => {
  const root = `${componentRoot}/final-evidence`;
  mkdirSync(root, { recursive: true });
  const budget = Phase31DiskBudget.open(`${root}/disk-budget.jsonl`);
  budget.reserve(1024, 'fixture report');
  writeFileSync(`${root}/post-report.json`, '{"ok":true}\n', { flag: 'wx' });
  const permissions = Object.fromEntries(['network', 'productionDatabase', 'productionServices', 'performance', 'api', 'frontend', 'scheduler', 'mcp', 'brokerOrder', 'capital', 'deployment'].map((name) => [name, false]));
  const result = phase31WriteFinalEvidence({ root, budget, nativeRoot: '/fixture-native', publishedPath: '/fixture-published',
    payloadTreeHash: '1'.repeat(64), contextSha256: '2'.repeat(64), reportPaths: ['post-report.json'], commands: [], permissions });
  assert.equal(phase31PhysicalFileSha256(result.path), result.sha256);
  phase31VerifyFinalEvidence(root);
  assert.throws(() => phase31WriteFinalEvidence({ root, budget, nativeRoot: '/fixture-native', publishedPath: '/fixture-published',
    payloadTreeHash: '1'.repeat(64), contextSha256: '2'.repeat(64), reportPaths: ['post-report.json'], commands: [], permissions }));
  writeFileSync(`${root}/post-report.json`, '{"ok":false}\n');
  assert.throws(() => phase31VerifyFinalEvidence(root), /post-publication report drift/u);
});
check('coordinated falsification rewrites the actual shard as bounded rows rather than materializing it', () => {
  const path = `${componentRoot}/streaming-mutation.jsonl`;
  writeFileSync(path, Array.from({ length: 5 }, (_, index) => JSON.stringify({ index, payload: { volume: index } }) + '\n').join(''), { flag: 'wx' });
  const result = phase31RewriteControlShard(path, (unit, index) => index < 4 ? { ...unit, touched: true } : null);
  const rows = [...phase31BoundedLines(path)].map(({ line }) => JSON.parse(line));
  assert.equal(result.rows, 4); assert.equal(result.bytes, statSync(path).size);
  assert.deepEqual(rows.map((row) => row.index), [0, 1, 2, 3]);
  assert.ok(rows.every((row) => row.touched === true));
});
runFactChecks(check);

mkdirSync('/work/phase31/component-checks', { recursive: true });
const failed = cases.filter((entry) => !entry.ok);
writeFileSync('/work/phase31/component-checks/results.json', phase31CanonicalBytes({
  schemaVersion: 'phase31.codex-component-checks.v1', attempt: 'CODEX_FIX',
  sourceKind: 'FIXTURE', cases, passed: cases.length - failed.length, failed: failed.length,
}));
console.log(JSON.stringify({ passed: cases.length - failed.length, failed: failed.length, failures: failed }));
if (failed.length > 0) process.exitCode = 1;
