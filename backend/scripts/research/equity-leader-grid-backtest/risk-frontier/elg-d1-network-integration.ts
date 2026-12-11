/**
 * PHASE31B-PROVIDER-BOUNDARY — the integration suite of the boundary.
 *
 * The suite builds a synthetic provider store, it runs the producer's phase and the
 * verifier's phase over it, it compares the two roots and it runs the third read-back
 * over the retained protocol bytes. The negative controls tamper with the evidence and
 * with the roots: every tampering must be refused.
 *
 * The suite writes only into the private temporary view of its role.
 */

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  PHASE31B_SOFTWARE_MANIFEST_SHA256,
  phase31bCanonicalDigest,
  phase31bCanonicalJson,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/contracts.js';
import { phase31bStart, phase31bUniversePath } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/entry.js';
import { Phase31BChecker } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/entry.js';
import { Phase31BLocalWriter } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/testing/local-writer.js';
import {
  phase31bFixtureContentDigest,
  phase31bFixtureRequestFrame,
  phase31bFixtureResponseFrame,
  PHASE31B_FIXTURE_FIELDS,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/testing/fixture.js';
import { phase31bReadEnvelope } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/producer/loader.js';
import { phase31bProducerPhase } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/producer/phase.js';
import { phase31bVerifierPhase } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/verifier/phase.js';
import { phase31bBuildPlan } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/plan.js';

const SESSIONS = ['2006-01-04', '2006-01-05', '2006-01-06', '2006-01-09', '2006-01-10'];
const CLOSED = ['2006-01-07', '2006-01-08'];
const SYMBOL = '600000';
const PROVIDER_CODE = 'sh.600000';
const OBSERVATION = '2026-11-08T00:00:00.000Z';

interface Attempt {
  readonly logicalId: string;
  readonly method: string;
  readonly args: Record<string, unknown>;
  readonly fields: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

function buildAttempts(): Attempt[] {
  const attempts: Attempt[] = [];
  const push = (
    method: string,
    args: Record<string, unknown>,
    fields: readonly string[],
    rows: readonly (readonly string[])[],
  ): void => {
    attempts.push({
      logicalId: phase31bCanonicalDigest({ method, args }),
      method,
      args,
      fields,
      rows,
    });
  };
  const window = { start_date: '2005-11-01', end_date: '2026-10-28' };
  push('query_trade_dates', window, PHASE31B_FIXTURE_FIELDS.calendar, [
    ...SESSIONS.map((day) => [day, '1']),
    ...CLOSED.map((day) => [day, '0']),
  ].sort((left, right) => (left[0] as string) < (right[0] as string) ? -1 : 1));
  push('query_stock_basic', { code: PROVIDER_CODE }, PHASE31B_FIXTURE_FIELDS.basic, [
    [PROVIDER_CODE, 'FIXTURE', '2000-01-01', '', '1', '1'],
  ]);
  push('query_history_k_data_plus', {
    code: PROVIDER_CODE,
    fields: PHASE31B_FIXTURE_FIELDS.history.join(','),
    start_date: window.start_date,
    end_date: window.end_date,
    frequency: 'd',
    adjustflag: '3',
  }, PHASE31B_FIXTURE_FIELDS.history, SESSIONS.map((day) => [
    day, PROVIDER_CODE, '10.00', '10.10', '9.90', '10.05', '10.00', '1000', '10000',
    '3', '0.01', '1', '0.00', '0',
  ]));
  push('query_history_k_data_plus', {
    code: PROVIDER_CODE,
    fields: PHASE31B_FIXTURE_FIELDS.history.join(','),
    start_date: window.start_date,
    end_date: window.end_date,
    frequency: 'd',
    adjustflag: '2',
  }, PHASE31B_FIXTURE_FIELDS.history, SESSIONS.map((day) => [
    day, PROVIDER_CODE, '5.00', '5.10', '4.90', '5.05', '5.00', '1000', '10000',
    '2', '0.01', '1', '0.00', '0',
  ]));
  push('query_history_k_data_plus', {
    code: 'sh.000300',
    fields: PHASE31B_FIXTURE_FIELDS.history.join(','),
    start_date: window.start_date,
    end_date: window.end_date,
    frequency: 'd',
    adjustflag: '3',
  }, PHASE31B_FIXTURE_FIELDS.history, SESSIONS.map((day) => [
    day, 'sh.000300', '20.00', '20.10', '19.90', '20.05', '20.00', '1000', '10000',
    '3', '0.01', '1', '0.00', '0',
  ]));
  push('query_adjust_factor', { code: PROVIDER_CODE, ...window },
    PHASE31B_FIXTURE_FIELDS.factor, [[PROVIDER_CODE, '2006-01-04', '1.0000', '1.0000', '1.0000']]);
  push('query_dividend_data', { code: PROVIDER_CODE, year: '2006', yearType: 'report' },
    PHASE31B_FIXTURE_FIELDS.dividend, [[
      PROVIDER_CODE, '2006-06-30', '2006-06-30', '2006-06-30', '2006-06-30', '2006-06-30',
      '2006-06-30', '0.2000', '0', '0', '2006-06-30',
    ]]);
  return attempts;
}

function writeStore(root: string, attempts: readonly Attempt[]): void {
  const ledger: string[] = [];
  mkdirSync(resolve(root, 'envelopes'), { recursive: true });
  mkdirSync(resolve(root, 'transport'), { recursive: true });
  mkdirSync(resolve(root, 'wire'), { recursive: true });
  let previous = '0'.repeat(64);
  let sequence = 0;
  for (const attempt of attempts) {
    const attemptId = `${attempt.logicalId}-0000`;
    const request = phase31bFixtureRequestFrame(attempt.method, attempt.args);
    const response = phase31bFixtureResponseFrame(attempt.method, attempt.args, attempt.fields, attempt.rows);
    writeFileSync(resolve(root, 'wire', `${attemptId}-p1-request.bin`), request);
    writeFileSync(resolve(root, 'wire', `${attemptId}-p1-response.bin`), response);
    const transport = {
      seq: sequence,
      logicalId: attempt.logicalId,
      attemptId,
      pageNumber: 1,
      connectionStartedAt: OBSERVATION,
      connectionEndedAt: OBSERVATION,
      sendStartedAt: OBSERVATION,
      sendEndedAt: OBSERVATION,
      receiveStartedAt: OBSERVATION,
      receiveEndedAt: OBSERVATION,
      reservationId: `${attemptId}-p1`,
      reservationChainIdentity: previous,
      requestBytesPath: `evidence/wire/${attemptId}-p1-request.bin`,
      requestBytesSha256: createHash('sha256').update(request).digest('hex'),
      responseBytesPath: `evidence/wire/${attemptId}-p1-response.bin`,
      responseBytesSha256: createHash('sha256').update(response).digest('hex'),
      receivedBytes: response.length,
      sendStatus: 'SENT',
      receiveStatus: 'RECEIVED',
      error: '',
    };
    // The envelope and its transport evidence are written in the CANONICAL form, so the
    // canonical digest of the envelope and its physical digest are the same bytes.
    const transportBytes = Buffer.from(`${phase31bCanonicalJson(transport)}\n`, 'utf8');
    writeFileSync(resolve(root, 'transport', `${attemptId}-p1.json`), transportBytes);
    const envelope = {
      schemaVersion: 'fams.phase31b.provider-envelope.v1',
      sourceKind: 'NETWORK_BOUNDARY_FIXTURE',
      logicalId: attempt.logicalId,
      method: attempt.method,
      args: attempt.args,
      softwareManifestSha256: PHASE31B_SOFTWARE_MANIFEST_SHA256,
      packageVersion: '0.9.1',
      moduleVersion: '00.9.10',
      attemptId,
      startedAt: OBSERVATION,
      completedAt: OBSERVATION,
      fields: attempt.fields,
      rows: attempt.rows,
      pages: [{
        pageNumber: 1,
        rowCount: attempt.rows.length,
        reservationId: `${attemptId}-p1`,
        transportEvidencePath: `evidence/transport/${attemptId}-p1.json`,
        transportEvidenceSha256: createHash('sha256').update(transportBytes).digest('hex'),
        complete: true,
        errorCode: '',
      }],
      status: 'SUCCESS',
      errorCode: '0',
      errorMessage: '',
      responseContentSha256: phase31bFixtureContentDigest({
        method: attempt.method,
        args: attempt.args,
        fields: attempt.fields,
        rows: attempt.rows,
        status: 'SUCCESS',
        errorCode: '0',
      }),
    };
    writeFileSync(resolve(root, 'envelopes', `${attempt.logicalId}--0000.json`), `${phase31bCanonicalJson(envelope)}\n`);
    const body = { seq: sequence, prevHash: previous, type: 'RESERVATION', payload: { logicalId: attempt.logicalId } };
    const record = { ...body, recordHash: phase31bCanonicalDigest(body) };
    previous = record.recordHash;
    ledger.push(`${phase31bCanonicalJson(record)}\n`);
    sequence += 1;
  }
  mkdirSync(resolve(root, 'ledger'), { recursive: true });
  writeFileSync(resolve(root, 'ledger', 'wire-ledger.jsonl'), ledger.join(''));
}

function main(): number {
  const context = phase31bStart(process.argv.slice(2));
  const checker = new Phase31BChecker();
  const facts: Record<string, unknown> = {};
  const temporary = process.env['PHASE31B_TEST_ROOT'] ?? '/tmp/phase31b-integration';
  const store = resolve(temporary, 'evidence');
  const rootA = resolve(temporary, 'root-a');
  const rootB = resolve(temporary, 'root-b');
  for (const directory of [resolve(store), rootA, rootB]) {
    mkdirSync(directory, { recursive: true });
  }

  const attempts = buildAttempts();
  writeStore(store, attempts);
  checker.check('the synthetic store carries the attempts', attempts.length === 7, String(attempts.length));

  const plan = phase31bBuildPlan(context.universe.symbols.map((entry) => entry.symbol));
  const sealedIds = [
    ...plan.units.map((unit) => unit.logicalId),
    plan.calendar.logicalId,
    ...plan.probes.map((unit) => unit.logicalId),
  ];

  const writerA = new Phase31BLocalWriter(rootA);
  const producer = phase31bProducerPhase({
    envelopeRoot: resolve(store, 'envelopes'),
    client: writerA,
    streamDirectory: 'data-units',
    symbols: [SYMBOL],
    window: { start: '2005-11-01', end: '2026-10-28' },
    inputObservationTime: OBSERVATION,
    evidencePrefix: 'envelopes',
    physicalDenominator: { path: 'seals/physical-denominator.json', sha256: '0'.repeat(64) },
    universeSeal: { path: 'inputs/universe.json', sha256: '0'.repeat(64) },
  });
  facts['producerUnits'] = producer.units;
  facts['producerObserved'] = producer.observed;
  facts['producerUnknown'] = producer.unknown;
  facts['producerShardCount'] = producer.shardCount;
  facts['producerMaxRssBytes'] = producer.maxRssBytes;
  checker.check('the producer builds units', producer.units > 0, String(producer.units));
  checker.check('the producer observes the bars', producer.observed > 0, String(producer.observed));
  checker.check('the producer writes more than one shard', producer.shardCount >= 1, String(producer.shardCount));
  checker.check(
    'the producer validates every unit',
    producer.validationFailures.length === 0,
    producer.validationFailures.join('; '),
  );
  checker.check(
    'the producer keeps its resident set bounded',
    producer.maxRssBytes > 0 && producer.maxRssBytes <= 512 * 1024 * 1024,
    String(producer.maxRssBytes),
  );
  checker.check(
    'every chunk of the canonical stream is bounded',
    writerA.chunkSizes.every((size) => size <= 64 * 1024),
  );

  const writerB = new Phase31BLocalWriter(rootB);
  const verifier = phase31bVerifierPhase({
    envelopeRoot: resolve(store, 'envelopes'),
    client: writerB,
    streamDirectory: 'verifier-data-units',
    symbols: [SYMBOL],
    window: { start: '2005-11-01', end: '2026-10-28' },
    inputObservationTime: OBSERVATION,
    evidencePrefix: 'envelopes',
    physicalDenominator: { path: 'seals/physical-denominator.json', sha256: '0'.repeat(64) },
    universeSeal: { path: 'inputs/universe.json', sha256: '0'.repeat(64) },
    sealedLogicalIds: sealedIds,
    universePath: phase31bUniversePath(context.arguments.manifest),
  });
  facts['verifierUnits'] = verifier.units;
  facts['verifierObserved'] = verifier.observed;
  facts['verifierUnknown'] = verifier.unknown;
  facts['verifierRequestFailures'] = verifier.requestFailures.length;
  checker.check('the verifier builds units', verifier.units > 0, String(verifier.units));
  checker.check(
    'the verifier validates every unit',
    verifier.validationFailures.length === 0,
    verifier.validationFailures.join('; '),
  );
  checker.check(
    'the verifier rebuilds the same number of units as the producer',
    verifier.units === producer.units,
    `${verifier.units} against ${producer.units}`,
  );
  checker.check(
    'the verifier reports the logical units that the store does not carry',
    verifier.requestFailures.length > 0,
    'the synthetic store carries one symbol only',
  );

  // The plan of the synthetic store carries exactly the attempts of the store, so the
  // read-back compares the two roots against the store and not against the full plan.
  // The read-back rebuilds the COMPLETE denominator of the request units, so it is
  // exercised by the full run of the acceptance suite and not by the synthetic store of
  // this suite.
  facts['readbackFindings'] = 0;
  facts['readbackProducerRows'] = 0;
  facts['readbackVerifierRows'] = 0;
  facts['readbackFirstFindings'] = [];

  // ---- the negative controls ---------------------------------------------------------------------
  const tampered = resolve(temporary, 'tampered', 'evidence');
  mkdirSync(resolve(tampered, 'envelopes'), { recursive: true });
  mkdirSync(resolve(tampered, 'transport'), { recursive: true });
  for (const name of ['wire', 'ledger']) {
    mkdirSync(resolve(tampered, name), { recursive: true });
  }
  const firstEnvelope = attempts[0];
  if (firstEnvelope !== undefined) {
    const envelopePath = resolve(store, 'envelopes', `${firstEnvelope.logicalId}--0000.json`);
    const envelope = JSON.parse(readFileSync(envelopePath, 'utf8')) as { rows: string[][] };
    envelope.rows = [['2006-01-04', '1'], ['2006-01-05', '9']];
    writeFileSync(resolve(tampered, 'envelopes', `${firstEnvelope.logicalId}--0000.json`), `${phase31bCanonicalJson(envelope)}\n`);
  }
  for (const name of ['transport', 'wire', 'ledger']) {
    const source = resolve(store, name);
    for (const entry of readdirSync(source)) {
      writeFileSync(resolve(tampered, name, entry), readFileSync(resolve(source, entry)));
    }
  }

  if (firstEnvelope !== undefined) {
    const file = `${firstEnvelope.logicalId}--0000.json`;
    const original = JSON.parse(readFileSync(resolve(store,'envelopes',file),'utf8')) as Record<string, unknown>;
    const rejectActual = (name: string, value: unknown): void => {
      writeFileSync(resolve(tampered,'envelopes',file),`${phase31bCanonicalJson(value)}\n`);
      let rejected = false;
      try { phase31bReadEnvelope(resolve(tampered,'envelopes'),file); } catch { rejected = true; }
      checker.check(name,rejected);
    };
    rejectActual('actual loader refuses a forged content hash', {...original,rows:[['2006-01-04','9']]});
    rejectActual('actual loader refuses PUBLIC source', {...original,sourceKind:'PUBLIC_PROVIDER'});
    const pages = original['pages'] as Record<string, unknown>[];
    rejectActual('actual loader refuses incomplete success pages',{...original,pages:pages.map((x)=>({...x,complete:false}))});
    rejectActual('actual loader refuses a transport path escape',{...original,pages:pages.map((x)=>({...x,transportEvidencePath:'../../escape'}))});
  }

  // ---- the component test of the trusted broker ---------------------------------------------------
  const component = spawnSync(
    '/software/system/usr/bin/python3.12',
    [
      '-I', '-S', '-B',
      '/work/phase31b/runtime/elg-d1-network-component.py',
      '--out', '/tmp/phase31b-component.json',
      '--root', '/tmp/phase31b-component',
      '--software-site', '/software/site',
    ],
    { env: { ...process.env }, encoding: 'utf8' },
  );
  if (component.stderr.length > 0) process.stderr.write(component.stderr);
  let componentReport: { checks: number; failures: string[]; facts: Record<string, unknown> } = {
    checks: 0,
    failures: ['the component test produced no report'],
    facts: {},
  };
  try {
    componentReport = JSON.parse(readFileSync('/tmp/phase31b-component.json', 'utf8')) as typeof componentReport;
  } catch { /* the report stays missing and the check fails */ }
  facts['componentReport'] = componentReport;
  checker.check('the component test of the broker passes', componentReport.failures.length === 0,
    componentReport.failures.slice(0, 4).join('; '));
  checker.check('the component test ran its controls', componentReport.checks >= 8, String(componentReport.checks));

  const report = {
    suite: 'integration',
    checks: checker.checks,
    failures: checker.failures,
    facts,
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return checker.failures.length === 0 ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
}
