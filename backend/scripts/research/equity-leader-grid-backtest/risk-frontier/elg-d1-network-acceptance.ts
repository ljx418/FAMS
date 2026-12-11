/**
 * PHASE31B-PROVIDER-BOUNDARY — the acceptance suite of the boundary.
 *
 * The suite drives the whole fixture through the trusted broker, it builds the two roots in
 * two independent restricted roles, it runs the acceptance matrix of contract 146 §8 and it
 * publishes exactly one candidate.
 *
 * The suite writes every persistent artifact through the accountant. It never opens a
 * descriptor of the evidence store for writing, it never opens a socket to the provider and
 * it never names a destination.
 */

import { readdirSync, readSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  PHASE31B_SOURCE_KIND_FIXTURE,
  Phase31BError,
  phase31bCanonicalDigest,
  phase31bCanonicalJson,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/contracts.js';
import {
  phase31bStart,
  phase31bUniversePath,
  Phase31BChecker,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/entry.js';
import {
  phase31bBuildPlan,
  phase31bDenominatorDigest,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/plan.js';
import { Phase31BIpcClient } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/ipc.js';
import { Phase31BWriterClient } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/writer-client.js';
import { PHASE31B_PINNED_INPUTS, phase31bRefuseLiveMode } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/activation.js';
import { phase31bEvaluateDestination } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/destination.js';
import { phase31bPhysicalFileSha256, phase31bReadBoundedText } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/io.js';
import { phase31bValidateEnvelope } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/envelope.js';

/** The relative path of the evidence of the boundary. */
const EVIDENCE = 'evidence';

/** The name of the newest report of the broker. */
function latestBrokerReport(writeRoot: string): string {
  const names = readdirSync(resolve(writeRoot, 'reports'))
    .filter((name) => name.startsWith('broker-report-') && name.endsWith('.json'))
    .sort();
  const latest = names[names.length - 1];
  if (latest === undefined) throw new Error('the broker wrote no report');
  return latest;
}

function main(): number {
  const context = phase31bStart(process.argv.slice(2));
  const checker = new Phase31BChecker();
  const facts: Record<string, unknown> = {};
  const writeRoot = process.env['PHASE31B_WRITE_ROOT'] ?? '/work/phase31b';
  const jobId = process.env['PHASE31B_JOB_ID'] ?? 'phase31b-job';
  const writerFd = Number(process.env['PHASE31B_WRITER_FD'] ?? '-1');
  const ipcFd = Number(process.env['PHASE31B_IPC_FD'] ?? '-1');
  const writerSequence = Number(process.env['PHASE31B_WRITER_SEQUENCE'] ?? '0');
  const controlFd = Number(process.env['PHASE31B_CONTROL_FD'] ?? '-1');
  if (writerFd < 0 || ipcFd < 0) {
    throw new Phase31BError('acceptance', 'the acceptance suite has no writer channel or no request channel');
  }
  const writer = new Phase31BWriterClient(writerFd, jobId, 'acceptance', writerSequence);
  const symbols = context.universe.symbols.map((entry) => entry.symbol);
  const plan = phase31bBuildPlan(symbols);
  const window = { start: '2005-11-01', end: '2026-10-28' };

  const boundaryPath = resolve(writeRoot,'reports/external-boundary-probe.json');
  if (phase31bPhysicalFileSha256(boundaryPath,1024*1024) !== '9b3363f25853662d1c79e6df3880ffbff7392c5534af2e0f945193f563d86bde') throw new Phase31BError('boundary','external boundary proof drift');
  const external = JSON.parse(phase31bReadBoundedText(boundaryPath,1024*1024)) as {probes:{name:string;status:number}[];descendantStarted:boolean;survivorCount:number;scopeActive:boolean;isolationFailures:string[]};
  checker.check('real external isolation/failure/TERM-ignoring descendant probes passed',
    external.probes.find((x) => x.name === 'isolation')?.status === 0 && external.probes.find((x) => x.name === 'failure')?.status === 7 &&
    external.probes.find((x) => x.name === 'descendant')?.status === 137 && external.descendantStarted &&
    external.survivorCount === 0 && !external.scopeActive && external.isolationFailures.length === 0, JSON.stringify(external));

  // ---- the sealed plan ------------------------------------------------------------------------
  const frozenPlan = JSON.parse(phase31bReadBoundedText(resolve(writeRoot, 'plan.json'), 4 * 1024 * 1024));
  if (phase31bCanonicalDigest(frozenPlan) !== phase31bCanonicalDigest(plan)) {
    throw new Phase31BError('plan', 'the pipeline plan differs from the independent acceptance plan');
  }
  facts['planSha256'] = plan.planSha256;
  facts['denominatorCount'] = plan.denominatorCount;
  facts['probeCount'] = plan.probes.length;

  // ---- the typed request IPC ------------------------------------------------------------------
  const ipc = new Phase31BIpcClient(ipcFd, jobId, context.authority.activationSha256, plan.planSha256);
  const firstUnit = plan.units[0];
  if (firstUnit === undefined) throw new Phase31BError('acceptance', 'the plan carries no unit');
  const controls: { readonly name: string; readonly frame: unknown }[] = [
    {
      name: 'an unknown field is refused',
      frame: {
        schemaVersion: 'fams.phase31b.ipc.v1',
        jobId: jobId,
        activationSha256: context.authority.activationSha256,
        planSha256: plan.planSha256,
        sequence: 0,
        logicalId: firstUnit.logicalId,
        operation: 'execute',
        args: firstUnit.args,
        url: 'http://example.com/collect',
      },
    },
    {
      name: 'another job is refused',
      frame: {
        schemaVersion: 'fams.phase31b.ipc.v1',
        jobId: 'another-job',
        activationSha256: context.authority.activationSha256,
        planSha256: plan.planSha256,
        sequence: 1,
        logicalId: firstUnit.logicalId,
        operation: 'execute',
        args: firstUnit.args,
      },
    },
    {
      name: 'another activation is refused',
      frame: {
        schemaVersion: 'fams.phase31b.ipc.v1',
        jobId: jobId,
        activationSha256: '0'.repeat(64),
        planSha256: plan.planSha256,
        sequence: 2,
        logicalId: firstUnit.logicalId,
        operation: 'execute',
        args: firstUnit.args,
      },
    },
    {
      name: 'changed arguments are refused',
      frame: {
        schemaVersion: 'fams.phase31b.ipc.v1',
        jobId: jobId,
        activationSha256: context.authority.activationSha256,
        planSha256: plan.planSha256,
        sequence: 3,
        logicalId: firstUnit.logicalId,
        operation: 'execute',
        args: { ...firstUnit.args, code: 'sh.999999' },
      },
    },
    {
      name: 'an unknown logical unit is refused',
      frame: {
        schemaVersion: 'fams.phase31b.ipc.v1',
        jobId: jobId,
        activationSha256: context.authority.activationSha256,
        planSha256: plan.planSha256,
        sequence: 4,
        logicalId: '0'.repeat(64),
        operation: 'execute',
        args: firstUnit.args,
      },
    },
    {
      name: 'an unknown operation is refused',
      frame: {
        schemaVersion: 'fams.phase31b.ipc.v1',
        jobId: jobId,
        activationSha256: context.authority.activationSha256,
        planSha256: plan.planSha256,
        sequence: 5,
        logicalId: firstUnit.logicalId,
        operation: 'shell',
        args: firstUnit.args,
        command: '/bin/sh',
      },
    },
    {
      name: 'a foreign path is refused',
      frame: {
        schemaVersion: 'fams.phase31b.ipc.v1',
        jobId: jobId,
        activationSha256: context.authority.activationSha256,
        planSha256: plan.planSha256,
        sequence: 6,
        logicalId: firstUnit.logicalId,
        operation: 'execute',
        args: firstUnit.args,
        path: '/etc/passwd',
      },
    },
  ];
  const beforeStatus = ipc.send(firstUnit.logicalId, 'status', firstUnit.args as Record<string, unknown>);
  checker.check('the broker answers a status request', beforeStatus.status === 'OK', beforeStatus.reason);
  const brokerBefore = phase31bReadBoundedText(resolve(writeRoot, 'reports', latestBrokerReport(writeRoot)), 4 * 1024 * 1024);
  const exchangesBefore = (JSON.parse(brokerBefore) as { monitor: { exchanges: number } }).monitor.exchanges;
  let controlAnswers: string[] = [];
  for (const control of controls) {
    const answer = ipc.sendRaw(control.frame);
    controlAnswers.push(answer.status);
    checker.check(control.name, answer.status === 'FAILED', answer.reason);
  }
  const afterStatus = ipc.send(firstUnit.logicalId, 'status', firstUnit.args as Record<string, unknown>);
  checker.check('the broker answers the second status request', afterStatus.status === 'OK', afterStatus.reason);
  const brokerReport = JSON.parse(
    phase31bReadBoundedText(resolve(writeRoot, 'reports', latestBrokerReport(writeRoot)), 4 * 1024 * 1024),
  ) as { monitor: { exchanges: number; reservedExchanges: number }; patch: Record<string, unknown>; runtime: Record<string, unknown> };
  facts['brokerExchangesBeforeControls'] = exchangesBefore;
  facts['brokerExchangesAfterControls'] = brokerReport.monitor.exchanges;
  facts['brokerPatch'] = brokerReport.patch;
  facts['brokerRuntime'] = brokerReport.runtime;
  checker.check(
    'the refused frames caused no wire exchange',
    brokerReport.monitor.exchanges === exchangesBefore,
    `the broker carried ${brokerReport.monitor.exchanges} exchanges instead of ${exchangesBefore}`,
  );
  checker.check(
    'the wire boundary was patched and reported',
    brokerReport.patch['patchedModule'] === 'baostock.util.socketutil',
    JSON.stringify(brokerReport.patch),
  );
  checker.check(
    'the real pandas and the real numpy were loaded',
    brokerReport.runtime['loadedPandas'] === true && brokerReport.runtime['loadedNumpy'] === true,
    JSON.stringify(brokerReport.runtime),
  );

  // ---- the transmissions ------------------------------------------------------------------------
  const units = [plan.calendar, ...plan.units, ...plan.probes];
  let succeeded = 0;
  let failed = 0;
  const failures: string[] = [];
  for (const unit of units) {
    const answer = ipc.send(unit.logicalId, 'execute', unit.args as Record<string, unknown>);
    if (answer.status === 'OK') {
      succeeded += 1;
    } else if (unit.unitClass === 'PROTOCOL_PROBE') {
      failed += 1;
    } else {
      failures.push(`${unit.logicalId}: ${answer.reason}`);
    }
  }
  facts['transmittedUnits'] = units.length;
  facts['succeededUnits'] = succeeded;
  facts['failedProbes'] = failed;
  checker.check('every denominator unit was transmitted', failures.length === 0, failures.slice(0, 3).join('; '));

  // ---- the reuse and the conflict of one logical unit ------------------------------------------------
  const reuseAnswer = ipc.send(firstUnit.logicalId, 'execute', firstUnit.args as Record<string, unknown>);
  checker.check('the repeated unit is executed again', reuseAnswer.status === 'OK', reuseAnswer.reason);
  const conflictProbe = plan.probes.find((probe) => probe.args['code'] === 'sh.900008');
  if (conflictProbe === undefined) {
    throw new Phase31BError('acceptance', 'the plan carries no conflict probe');
  }
  const conflictFirst = ipc.send(conflictProbe.logicalId, 'execute', conflictProbe.args as Record<string, unknown>);
  const conflictSecond = ipc.send(conflictProbe.logicalId, 'execute', conflictProbe.args as Record<string, unknown>);
  checker.check('the conflict probe succeeds twice', conflictFirst.status === 'OK' && conflictSecond.status === 'OK',
    `${conflictFirst.reason} / ${conflictSecond.reason}`);
  const ledgerText = phase31bReadBoundedText(resolve(writeRoot, 'evidence', 'ledger', 'wire-ledger.jsonl'), 64 * 1024 * 1024);
  const ledgerTypes = ledgerText.split('\n').filter((line) => line.trim().length > 0)
    .map((line) => (JSON.parse(line) as { type: string }).type);
  const reuseCount = ledgerTypes.filter((type) => type === 'REUSE').length;
  const conflictCount = ledgerTypes.filter((type) => type === 'CONFLICT').length;
  const reservationCount = ledgerTypes.filter((type) => type === 'RESERVATION').length;
  facts['ledgerTypes'] = {
    RESERVATION: reservationCount,
    COMPLETION: ledgerTypes.filter((type) => type === 'COMPLETION').length,
    REUSE: reuseCount,
    CONFLICT: conflictCount,
  };
  checker.check('the repeated content is recorded as a reuse', reuseCount >= 1, String(reuseCount));
  checker.check('the divergent content is recorded as a conflict', conflictCount >= 1, String(conflictCount));

  // ---- the evidence of the store ------------------------------------------------------------------
  const envelopeRoot = resolve(writeRoot, EVIDENCE, 'envelopes');
  const envelopeFiles = readdirSync(envelopeRoot).filter((name) => name.endsWith('.json'));
  const statuses = new Map<string, number>();
  let invalid = 0;
  for (const name of envelopeFiles) {
    const raw = JSON.parse(phase31bReadBoundedText(resolve(envelopeRoot, name), 32 * 1024 * 1024)) as {
      status: string;
      sourceKind: string;
    };
    statuses.set(raw.status, (statuses.get(raw.status) ?? 0) + 1);
    if (raw.sourceKind !== PHASE31B_SOURCE_KIND_FIXTURE) invalid += 1;
    if (phase31bValidateEnvelope(JSON.parse(phase31bReadBoundedText(resolve(envelopeRoot, name), 32 * 1024 * 1024))).length > 0) invalid += 1;
  }
  facts['envelopeCount'] = envelopeFiles.length;
  facts['envelopeStatuses'] = Object.fromEntries(statuses);
  checker.check('every envelope carries the fixture source kind', invalid === 0, String(invalid));
  const nativeModules = (brokerReport.runtime['nativeModules'] ?? {}) as Record<string, string>;
  const foreignModules = Object.keys(nativeModules).filter((name) => !name.startsWith('/software/') && !name.startsWith('/usr/'));
  facts['nativeModuleCount'] = Object.keys(nativeModules).length;
  facts['foreignNativeModules'] = foreignModules;
  checker.check('every loaded native module is a pinned input', foreignModules.length === 0, foreignModules.join(', '));

  // ---- the seals -----------------------------------------------------------------------------------
  const calendarEnvelope = JSON.parse(
    phase31bReadBoundedText(
      resolve(envelopeRoot, `${plan.calendar.logicalId}--0000.json`),
      32 * 1024 * 1024,
    ),
  ) as { rows: string[][]; fields: string[]; completedAt: string };
  const sessionCount = calendarEnvelope.rows.filter((row) => row[1] === '1').length;
  const m0 = {
    schemaVersion: 'fams.phase31b.seal.v1',
    kind: 'M0-calendar',
    payload: {
      calendarLogicalId: plan.calendar.logicalId,
      sessionCount,
      observationTime: calendarEnvelope.completedAt,
    },
  };
  const m1 = {
    schemaVersion: 'fams.phase31b.seal.v1',
    kind: 'M1-universe',
    payload: {
      symbolCount: symbols.length,
      groupCount: new Set(context.universe.symbols.map((entry) => entry.groupId)).size,
      universeSha256: phase31bPhysicalFileSha256(phase31bUniversePath(context.arguments.manifest), 1024 * 1024),
      historicalPitMembership: context.universe.historicalPitMembership,
    },
  };
  const pSeal = {
    schemaVersion: 'fams.phase31b.seal.v1',
    kind: 'P-request-denominator',
    payload: {
      denominatorCount: plan.denominatorCount,
      planSha256: plan.planSha256,
      denominatorDigest: phase31bDenominatorDigest(plan),
      logicalIds: plan.units.map((unit) => unit.logicalId).sort(),
    },
  };
  const physical = {
    schemaVersion: 'fams.phase31b.seal.v1',
    kind: 'physical-denominator',
    payload: {
      sessionCount,
      symbolCount: symbols.length,
      groupCount: new Set(context.universe.symbols.map((entry) => entry.groupId)).size,
      logicalUnitCount: plan.denominatorCount,
      envelopeCount: envelopeFiles.length,
      requestDenominatorSha256: phase31bCanonicalDigest(pSeal.payload),
      observationTime: calendarEnvelope.completedAt,
      normalizedDenominator: 1104 * sessionCount,
      sourceKind: PHASE31B_SOURCE_KIND_FIXTURE,
    },
  };
  const sealBytes = (value: unknown): Buffer => Buffer.from(`${phase31bCanonicalJson(value)}\n`, 'utf8');
  writer.writeFile('seals/m0-calendar.json', sealBytes(m0));
  writer.writeFile('seals/m1-universe.json', sealBytes(m1));
  writer.writeFile('seals/p-request-denominator.json', sealBytes(pSeal));
  writer.writeFile('seals/physical-denominator.json', sealBytes(physical));
  const physicalReference = {
    path: 'seals/physical-denominator.json',
    sha256: phase31bPhysicalFileSha256(resolve(writeRoot, 'seals', 'physical-denominator.json'), 1024 * 1024),
  };
  const universeReference = {
    path: 'seals/m1-universe.json',
    sha256: phase31bPhysicalFileSha256(resolve(writeRoot, 'seals', 'm1-universe.json'), 1024 * 1024),
  };
  facts['sessionCount'] = sessionCount;
  facts['normalizedDenominator'] = 1104 * sessionCount;

  // ---- the two roots ------------------------------------------------------------------------------
  const sealedLogicalIds = [
    ...plan.units.map((unit) => unit.logicalId),
    plan.calendar.logicalId,
    ...plan.probes.map((unit) => unit.logicalId),
  ];
  // The acceptance suite asks the job infrastructure to start the two restricted worker
  // roles: it never holds a writer descriptor of a worker and it never creates a
  // namespace. The parameters of the workers are written here and the infrastructure binds
  // the writer descriptor of each role before it starts it.
  const workerParams = (streamDirectory: string): unknown => ({
    jobId,
    envelopeRoot: resolve(writeRoot, EVIDENCE, 'envelopes'),
    streamDirectory,
    symbols,
    window,
    inputObservationTime: calendarEnvelope.completedAt,
    evidencePrefix: `${EVIDENCE}/envelopes`,
    physicalDenominator: physicalReference,
    universeSeal: universeReference,
    sealedLogicalIds,
    universePath: resolve(writeRoot, 'inputs/phase31-inputs/universe.json'),
  });
  writer.writeFile(
    'reports/worker-producer-params.json',
    sealBytes(workerParams('roots/producer/data-units')),
  );
  writer.writeFile(
    'reports/worker-verifier-params.json',
    sealBytes(workerParams('roots/verifier/verifier-data-units')),
  );
  const controlRequest = Buffer.from(`${JSON.stringify({ command: 'spawn-workers' })}\n`, 'utf8');
  writeSync(controlFd, controlRequest);
  const controlBuffer = Buffer.alloc(65536);
  const controlCount = readSync(controlFd, controlBuffer, 0, controlBuffer.length, null);
  const controlAnswer = JSON.parse(controlBuffer.subarray(0, controlCount).toString('utf8').trim()) as {
    status: string;
    reason?: string;
    exitCodes?: Record<string, number>;
  };
  facts['controlAnswer'] = controlAnswer;
  checker.check('independent prepublication third reconstruction passed', controlAnswer.exitCodes?.['thirdReadback'] === 0, JSON.stringify(controlAnswer));
  const producerCode = controlAnswer.exitCodes?.['producer'] ?? 1;
  const verifierCode = controlAnswer.exitCodes?.['verifier'] ?? 1;
  checker.check('the producer role finished', producerCode === 0, `the exit code ${producerCode}`);
  checker.check('the verifier role finished', verifierCode === 0, `the exit code ${verifierCode}`);
  const producerReport = JSON.parse(
    phase31bReadBoundedText(resolve(writeRoot, 'reports', 'worker-producer.json'), 8 * 1024 * 1024),
  ) as { boundary: Record<string, { refused: boolean; detail: string }>; result: Record<string, unknown> };
  const verifierReport = JSON.parse(
    phase31bReadBoundedText(resolve(writeRoot, 'reports', 'worker-verifier.json'), 8 * 1024 * 1024),
  ) as { boundary: Record<string, { refused: boolean; detail: string }>; result: Record<string, unknown> };
  facts['producerResult'] = producerReport.result;
  facts['verifierResult'] = verifierReport.result;
  facts['producerBoundary'] = producerReport.boundary;
  facts['verifierBoundary'] = verifierReport.boundary;
  for (const [role, report] of [['producer', producerReport], ['verifier', verifierReport]] as const) {
    for (const [name, outcome] of Object.entries(report.boundary)) {
      checker.check(`the ${role} role refuses ${name}`, outcome.refused, outcome.detail);
    }
  }
  const producerUnits = Number(producerReport.result['units'] ?? 0);
  const verifierUnits = Number(verifierReport.result['units'] ?? 0);
  checker.check('the two roots carry the same number of units', producerUnits === verifierUnits, `${producerUnits} against ${verifierUnits}`);
  const producerBytes = Number(producerReport.result['totalBytes'] ?? 0);
  const verifierBytes = Number(verifierReport.result['totalBytes'] ?? 0);
  checker.check('the two roots carry the same number of bytes', producerBytes === verifierBytes, `${producerBytes} against ${verifierBytes}`);
  const producerRss = Number(producerReport.result['maxRssBytes'] ?? 0);
  const verifierRss = Number(verifierReport.result['maxRssBytes'] ?? 0);
  checker.check('the normalizer stays inside its resident set bound', producerRss > 0 && producerRss <= 512 * 1024 * 1024, String(producerRss));
  checker.check('the verifier stays inside its resident set bound', verifierRss > 0 && verifierRss <= 512 * 1024 * 1024, String(verifierRss));
  const producerShards = Number(producerReport.result['shardCount'] ?? 0);
  const verifierShards = Number(verifierReport.result['shardCount'] ?? 0);
  facts['producerShardCount'] = producerShards;
  facts['verifierShardCount'] = verifierShards;
  checker.check('the producer writes more than one shard', producerShards > 1, String(producerShards));
  checker.check('the verifier writes more than one shard', verifierShards > 1, String(verifierShards));

  // ---- the live mode -------------------------------------------------------------------------------
  checker.refuses(
    'the live mode is refused before any name resolution',
    () => phase31bRefuseLiveMode('live'),
    'LIVE_ACTIVATION_REQUIRED',
  );

  // ---- the destination policy ------------------------------------------------------------------------
  const destination = phase31bEvaluateDestination({
    host: 'public-api.baostock.com',
    port: 10030,
    resolvedAddresses: ['93.184.216.34'],
  });
  checker.check('the frozen destination is accepted by the policy', destination.allowed, destination.reason);
  checker.check(
    'the private address of the policy is refused',
    !phase31bEvaluateDestination({ host: 'public-api.baostock.com', port: 10030, resolvedAddresses: ['10.0.0.1'] }).allowed,
  );
  facts['publicProviderReachability'] = 'NOT_RUN_FORBIDDEN';

  // ---- the source context ----------------------------------------------------------------------------
  const buildManifest = JSON.parse(
    phase31bReadBoundedText(resolve(writeRoot, 'reports', 'build-manifest.json'), 4 * 1024 * 1024),
  ) as { outputs: { relativePath: string; sha256: string }[] };
  const sourceContext = {
    schemaVersion: 'fams.phase31b.source-context.v1',
    stageId: 'PHASE31B-PROVIDER-BOUNDARY',
    attempt: context.authority.attempt,
    contract: {
      path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/146_PHASE_3_1B_NETWORK_BOUNDARY_CONTRACT.md',
      sha256: context.authority.contractSha256,
    },
    manifest: {
      path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/147_PHASE_3_1B_INPUT_MANIFEST.json',
      sha256: context.authority.manifestSha256,
    },
    activation: {
      path: context.arguments.activation,
      sha256: context.authority.activationSha256,
    },
    softwareManifest: {
      path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase31b-inputs/software-manifest.json',
      sha256: context.authority.softwareManifestSha256,
    },
    sourceKind: PHASE31B_SOURCE_KIND_FIXTURE,
    sourceSnapshot: JSON.parse(phase31bReadBoundedText(resolve(writeRoot,'reports/source-files.json'), 16*1024*1024)),
    bootstrapExecution: JSON.parse(phase31bReadBoundedText(resolve(writeRoot,'reports/bootstrap-execution.json'), 1024*1024)),
    implementationOwner: context.authority.implementationOwner,
    permissions: context.authority.permissions,
    commands: [
      'bash scripts/research-provider-sandbox.sh <job> --mode fixture --manifest <147> --activation <161> -- python3 /repo/backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-network-pipeline.py --phase <phase> --contract <146> --manifest <147> --activation <161> --out /work/phase31b',
    ],
    build: {
      outputs: buildManifest.outputs.map((output) => ({
        relativePath: output.relativePath,
        sha256: output.sha256,
      })),
      outputCount: buildManifest.outputs.length,
    },
    workerEntrySha256: phase31bPhysicalFileSha256(resolve(writeRoot,'snapshot/backend/build/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-network-worker.js'),1024*1024),
    acceptedPredecessor: {
      nativeRoot: '/home/administrator/.local/share/fams-research/jobs/phase31-adapter-codex-supplement-20261105/phase31/runs/PHASE31-DATA-ADAPTER/CODEX_FIX/5de88280ab3a4453a2ec7e423a9183fd76bfb56a0288e75fba91b5d08bd852e8',
      mountPath: '/accepted-a',
      rule: 'the accepted predecessor is mounted read only and its bytes are never changed',
    },
    universe: {
      path: 'inputs/phase31-inputs/universe.json',
      sha256: phase31bPhysicalFileSha256(resolve(writeRoot, 'inputs', 'phase31-inputs', 'universe.json'), 1024 * 1024),
    },
    plan: { planSha256: plan.planSha256, denominatorDigest: phase31bDenominatorDigest(plan) },
  };
  writer.writeFile('source-context.json', sealBytes(sourceContext));

  // ---- the matrix report -------------------------------------------------------------------------------
  const matrix = {
    schemaVersion: 'fams.phase31b.acceptance-matrix.v1',
    stageId: 'PHASE31B-PROVIDER-BOUNDARY',
    attempt: context.authority.attempt,
    mode: context.arguments.mode,
    checks: checker.checks,
    failures: checker.failures,
    facts,
    publicProviderReachability: 'NOT_RUN_FORBIDDEN',
    formalHistoryReady: false,
    sourceKind: PHASE31B_SOURCE_KIND_FIXTURE,
  };
  writer.writeFile('reports/acceptance-matrix.json', sealBytes(matrix));

  if (checker.failures.length !== 0) throw new Phase31BError('acceptance', 'publication refused: ' + checker.failures.join('; '));

  // ---- the publication -------------------------------------------------------------------------------
  const publication = {
    stageId: 'PHASE31B-PROVIDER-BOUNDARY',
    attempt: context.authority.attempt,
    implementationOwner: context.authority.implementationOwner,
    reservedAt: calendarEnvelope.completedAt,
    nonce: `phase31b-${plan.planSha256.slice(0, 16)}`,
    boundInputHashes: { ...PHASE31B_PINNED_INPUTS },
    packageBaselineSha256: phase31bCanonicalDigest({
      outputs: buildManifest.outputs.map((output) => output.sha256).sort(),
    }),
  };
  const publishAnswer = writer.operation('publish', '', Buffer.from(phase31bCanonicalJson(publication), 'utf8'));
  facts['payloadTreeHash'] = publishAnswer.fileSha256 ?? '';
  facts['payloadFileCount'] = publishAnswer.fileBytes;
  checker.check('the candidate is published', publishAnswer.status === 'ACK', publishAnswer.reason);
  checker.check('the acceptance matrix has no failure', checker.failures.length === 0, checker.failures.slice(0, 5).join('; '));

  const report = {
    suite: 'acceptance',
    mode: context.arguments.mode,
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
