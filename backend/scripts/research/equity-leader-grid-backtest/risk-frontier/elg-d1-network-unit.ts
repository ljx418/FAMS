/**
 * PHASE31B-PROVIDER-BOUNDARY — the unit suite of the boundary.
 *
 * The suite exercises the pure parts of the boundary: the canonical serialization, the
 * closed schemas, the frozen wire projection, the destination policy, the typed request
 * IPC, the wire ledger and the two independent constructions of the request denominator.
 *
 * Every control has a positive and a negative side: a refusal that must happen is a
 * failure of the suite when it does not happen.
 */

import { deflateSync } from 'node:zlib';

import {
  PHASE31B_ENVELOPE_STATUSES,
  Phase31BError,
  phase31bCanonicalDigest,
  phase31bCanonicalJson,
  phase31bClosedFieldErrors,
  phase31bSafeRelativePath,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/contracts.js';
import {
  PHASE31B_TERMINATOR,
  phase31bBuildRequest,
  phase31bBuildRequestHeader,
  phase31bDecompressStrict,
  phase31bParseHeader,
  phase31bProjectSdkString,
  phase31bReadResponseFrame,
  phase31bVerifyRequestCrc,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/wire.js';
import {
  phase31bEvaluateDestination,
  phase31bRequireFixtureEndpoint,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/destination.js';
import {
  phase31bValidateIpcFrame,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/ipc.js';
import {
  phase31bBuildLedgerRecord,
  phase31bRefusePublicSourceKind,
  phase31bValidateEnvelope,
  phase31bVerifyLedgerChain,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/envelope.js';
import {
  phase31bBuildPlan,
  phase31bDenominatorDigest,
  phase31bPlanUnits,
  phase31bProbeUnits,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/plan.js';
import {
  phase31bVerifierDenominatorDigest,
  phase31bVerifierPlanUnits,
  phase31bVerifierProbeUnits,
  phase31bVerifierReadUniverse,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/verifier/plan.js';
import { phase31bStart } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/entry.js';
import { Phase31BChecker } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/entry.js';

function main(): number {
  const context = phase31bStart(process.argv.slice(2));
  const checker = new Phase31BChecker();
  const facts: Record<string, unknown> = {};

  // ---- the canonical serialization --------------------------------------------------------------
  checker.check(
    'the canonical json sorts the keys',
    phase31bCanonicalJson({ b: 1, a: 2 }) === '{"a":2,"b":1}',
  );
  checker.check(
    'the canonical digest is stable',
    phase31bCanonicalDigest({ a: [1, 2] }) === phase31bCanonicalDigest({ a: [1, 2] }),
  );
  checker.check(
    'the canonical digest changes with the content',
    phase31bCanonicalDigest({ a: 1 }) !== phase31bCanonicalDigest({ a: 2 }),
  );

  // ---- the closed schemas ------------------------------------------------------------------------
  checker.check(
    'the closed field check refuses an unknown field',
    phase31bClosedFieldErrors({ a: 1, b: 2 }, ['a']).length === 1,
  );
  checker.check(
    'the closed field check refuses a missing field',
    phase31bClosedFieldErrors({ a: 1 }, ['a', 'b']).length === 1,
  );
  checker.check(
    'the closed field check accepts an exact field set',
    phase31bClosedFieldErrors({ a: 1 }, ['a']).length === 0,
  );
  checker.check('the safe path refuses a traversal', !phase31bSafeRelativePath('a/../../b'));
  checker.check('the safe path refuses an absolute path', !phase31bSafeRelativePath('/a'));
  checker.check('the safe path refuses a hidden segment', !phase31bSafeRelativePath('a/.b'));
  checker.check('the safe path accepts a plain path', phase31bSafeRelativePath('a/b.jsonl'));

  // ---- the frozen wire projection ------------------------------------------------------------------
  const body = 'query_trade_dates\x01anonymous\x011\x0110000\x012005-11-01\x012026-10-28';
  const request = phase31bBuildRequest('33', body);
  checker.check('the request ends with a line feed', request[request.length - 1] === 0x0a);
  const verified = phase31bVerifyRequestCrc(request);
  checker.check('the request header carries the character count', verified.header.length === [...body].length);
  checker.check('the request body survives the projection', verified.body === body);
  const corrupt = Buffer.from(request);
  corrupt[corrupt.length - 3] = corrupt[corrupt.length - 3] === 0x39 ? 0x38 : 0x39;
  checker.refuses(
    'a request with a wrong digest is refused',
    () => phase31bVerifyRequestCrc(corrupt),
    'digest',
  );
  checker.check(
    'the header refuses a malformed length',
    (() => {
      try {
        phase31bParseHeader('00.9.10\x0196\x01000000000x');
        return false;
      } catch {
        return true;
      }
    })(),
  );

  const compressedPayload = deflateSync(Buffer.from('payload-body', 'utf8'));
  checker.check('a complete zlib stream decompresses', phase31bDecompressStrict(compressedPayload, 1024 * 1024).toString('utf8') === 'payload-body');
  checker.refuses(
    'a truncated zlib stream is refused',
    () => phase31bDecompressStrict(compressedPayload.subarray(0, compressedPayload.length - 2), 1024 * 1024),
    'zlib',
  );
  checker.refuses(
    'a second concatenated zlib stream is refused',
    () => phase31bDecompressStrict(Buffer.concat([compressedPayload, compressedPayload]), 1024 * 1024),
    'trailing',
  );
  const bomb = deflateSync(Buffer.alloc(32 * 1024 * 1024, 0x30), { level: 9 });
  checker.refuses(
    'a decompression bomb is refused',
    () => phase31bDecompressStrict(bomb, 16 * 1024 * 1024),
  );

  const compressedHeader = `00.9.10\x0196\x01${String(compressedPayload.length).padStart(10, '0')}`;
  const compressedFrame = Buffer.concat([
    Buffer.from(compressedHeader, 'utf8'),
    compressedPayload,
    PHASE31B_TERMINATOR,
  ]);
  const compressedProjection = phase31bReadResponseFrame(compressedFrame);
  checker.check('the compressed projection is the header and the body', compressedProjection.sdkBody === `${compressedHeader}payload-body`);
  checker.check('the compressed projection carries the header', compressedProjection.header.messageType === '96');
  const uncompressedBody = '0\x01success\x01query_trade_dates\x01anonymous\x011\x0110000\x01{}\x012005-11-01\x012026-10-28\x01calendar_date,is_trading_day';
  const uncompressedHeader = `00.9.10\x0134\x01${String([...uncompressedBody].length).padStart(10, '0')}`;
  const uncompressedFrame = Buffer.concat([
    Buffer.from(uncompressedHeader, 'utf8'),
    Buffer.from(uncompressedBody, 'utf8'),
    PHASE31B_TERMINATOR,
  ]);
  const uncompressedProjection = phase31bReadResponseFrame(uncompressedFrame);
  checker.check(
    'the uncompressed projection keeps the terminator',
    uncompressedProjection.sdkBody.endsWith(PHASE31B_TERMINATOR.toString('utf8')),
  );
  checker.refuses(
    'a frame without the terminator is refused',
    () => phase31bReadResponseFrame(compressedFrame.subarray(0, compressedFrame.length - 13)),
    'terminator',
  );
  checker.refuses(
    'a frame with a wrong length is refused',
    () => phase31bReadResponseFrame(Buffer.concat([
      Buffer.from(`00.9.10\x0134\x01${'0000000007'}`, 'utf8'),
      Buffer.from(uncompressedBody, 'utf8'),
      PHASE31B_TERMINATOR,
    ])),
    'characters',
  );
  const sdkSegments = phase31bProjectSdkString(uncompressedProjection.sdkBody);
  checker.check('the SDK projection reads the error code', sdkSegments.errorCode === '0');
  checker.check('the SDK projection reads the segments', sdkSegments.segments.length >= 6);

  checker.refuses('an unknown response message type is refused', () => phase31bReadResponseFrame(Buffer.concat([
    Buffer.from(phase31bBuildRequestHeader('88',[...uncompressedBody].length)),Buffer.from(uncompressedBody),PHASE31B_TERMINATOR,
  ])), 'unknown response');
  checker.refuses('a successful response for another method is refused', () => phase31bProjectSdkString(uncompressedProjection.sdkBody,'not_the_requested_method'), 'method');

  // ---- the destination policy ------------------------------------------------------------------------
  const accepted = phase31bEvaluateDestination({
    host: 'public-api.baostock.com',
    port: 10030,
    resolvedAddresses: ['93.184.216.34'],
  });
  checker.check('the frozen destination is accepted', accepted.allowed, accepted.reason);
  checker.check(
    'a private address is refused',
    !phase31bEvaluateDestination({ host: 'public-api.baostock.com', port: 10030, resolvedAddresses: ['10.0.0.1'] }).allowed,
  );
  checker.check(
    'a loopback address is refused',
    !phase31bEvaluateDestination({ host: 'public-api.baostock.com', port: 10030, resolvedAddresses: ['127.0.0.1'] }).allowed,
  );
  checker.check(
    'a link local address is refused',
    !phase31bEvaluateDestination({ host: 'public-api.baostock.com', port: 10030, resolvedAddresses: ['169.254.1.1'] }).allowed,
  );
  checker.check(
    'a multicast address is refused',
    !phase31bEvaluateDestination({ host: 'public-api.baostock.com', port: 10030, resolvedAddresses: ['224.0.0.1'] }).allowed,
  );
  checker.check(
    'a reserved address is refused',
    !phase31bEvaluateDestination({ host: 'public-api.baostock.com', port: 10030, resolvedAddresses: ['240.0.0.1'] }).allowed,
  );
  checker.check(
    'a mixed resolution is refused',
    phase31bEvaluateDestination({
      host: 'public-api.baostock.com', port: 10030, resolvedAddresses: ['93.184.216.34', '10.0.0.1'],
    }).reason === 'mixed-resolution',
  );
  checker.check(
    'another host is refused',
    !phase31bEvaluateDestination({ host: 'example.com', port: 10030, resolvedAddresses: ['93.184.216.34'] }).allowed,
  );
  checker.check(
    'a numeric address is refused',
    !phase31bEvaluateDestination({ host: '93.184.216.34', port: 10030, resolvedAddresses: ['93.184.216.34'] }).allowed,
  );
  checker.check(
    'another port is refused',
    !phase31bEvaluateDestination({ host: 'public-api.baostock.com', port: 443, resolvedAddresses: ['93.184.216.34'] }).allowed,
  );
  checker.check(
    'a path is refused',
    !phase31bEvaluateDestination({ host: 'public-api.baostock.com', port: 10030, path: '/v1', resolvedAddresses: ['93.184.216.34'] }).allowed,
  );
  checker.refuses(
    'the fixture endpoint must be the private loopback',
    () => phase31bRequireFixtureEndpoint('10.0.0.1', 10030),
    'loopback',
  );
  for (const address of ['2001:2::1', '2001:10::1', '2001:20::1', '3fff::1', '::', '::1', 'fec0::1', 'fc00::1', 'fe80::1', '2001:db8::1',
    '0:0:0:0:0:ffff:a00:1', '::ffff:127.0.0.1', '::ffff:192.0.2.1', '1:2:3:4:5:6:7::8', ':', ':::']) {
    checker.check(`nonpublic or malformed injected IP refused: ${address}`,
      !phase31bEvaluateDestination({host:'public-api.baostock.com',port:10030,resolvedAddresses:[address]}).allowed);
  }
  for (const address of ['2606:4700:4700::1111','::ffff:93.184.216.34']) {
    checker.check(`public injected IP accepted: ${address}`,
      phase31bEvaluateDestination({host:'public-api.baostock.com',port:10030,resolvedAddresses:[address]}).allowed);
  }
  facts['publicProviderReachability'] = 'NOT_RUN_FORBIDDEN';

  // ---- the typed request IPC ----------------------------------------------------------------------------
  const plan = phase31bBuildPlan(context.universe.symbols.map((entry) => entry.symbol));
  const unit = plan.units[0] as { logicalId: string; args: Record<string, unknown> };
  const planMap = new Map(plan.units.map((entry) => [entry.logicalId, phase31bCanonicalJson(entry.args)]));
  const ipcContext = {
    jobId: 'job',
    activationSha256: context.authority.activationSha256,
    planSha256: plan.planSha256,
    expectedSequence: 0,
    plan: planMap,
  };
  const goodFrame = {
    schemaVersion: 'fams.phase31b.ipc.v1',
    jobId: 'job',
    activationSha256: context.authority.activationSha256,
    planSha256: plan.planSha256,
    sequence: 0,
    logicalId: unit.logicalId,
    operation: 'execute',
    args: unit.args,
  };
  checker.check('the exact frame is accepted', phase31bValidateIpcFrame(goodFrame, ipcContext).length === 0);
  checker.check(
    'an extra field is refused',
    phase31bValidateIpcFrame({ ...goodFrame, url: 'http://example.com' }, ipcContext).length > 0,
  );
  checker.check(
    'a replayed sequence is refused',
    phase31bValidateIpcFrame({ ...goodFrame, sequence: 0 }, { ...ipcContext, expectedSequence: 1 }).length > 0,
  );
  checker.check(
    'another job is refused',
    phase31bValidateIpcFrame({ ...goodFrame, jobId: 'other' }, ipcContext).length > 0,
  );
  checker.check(
    'another activation is refused',
    phase31bValidateIpcFrame({ ...goodFrame, activationSha256: '0'.repeat(64) }, ipcContext).length > 0,
  );
  checker.check(
    'another plan is refused',
    phase31bValidateIpcFrame({ ...goodFrame, planSha256: '0'.repeat(64) }, ipcContext).length > 0,
  );
  checker.check(
    'changed arguments are refused',
    phase31bValidateIpcFrame({ ...goodFrame, args: { ...unit.args, code: 'sh.999999' } }, ipcContext).length > 0,
  );
  checker.check(
    'an unknown logical unit is refused',
    phase31bValidateIpcFrame({ ...goodFrame, logicalId: '0'.repeat(64) }, ipcContext).length > 0,
  );
  checker.check(
    'an unknown operation is refused',
    phase31bValidateIpcFrame({ ...goodFrame, operation: 'shell' }, ipcContext).length > 0,
  );

  // ---- the wire ledger -----------------------------------------------------------------------------------
  const first = phase31bBuildLedgerRecord(0, '0'.repeat(64), 'RESERVATION', { logicalId: unit.logicalId });
  const second = phase31bBuildLedgerRecord(1, first.recordHash, 'COMPLETION', { status: 'SUCCESS' });
  checker.check('a ledger chain verifies', phase31bVerifyLedgerChain([first, second]).length === 0);
  checker.check(
    'a rewritten ledger record is refused',
    phase31bVerifyLedgerChain([{ ...first, payload: { logicalId: 'other' } }, second]).length > 0,
  );
  checker.check(
    'a removed ledger record is refused',
    phase31bVerifyLedgerChain([second]).length > 0,
  );
  checker.check(
    'an unknown ledger type is refused',
    (() => {
      try {
        phase31bBuildLedgerRecord(0, '0'.repeat(64), 'UNKNOWN', {});
        return false;
      } catch (error) {
        return error instanceof Phase31BError;
      }
    })(),
  );

  // ---- the provider envelope --------------------------------------------------------------------------------
  const envelope = {
    schemaVersion: 'fams.phase31b.provider-envelope.v1',
    sourceKind: 'NETWORK_BOUNDARY_FIXTURE',
    logicalId: unit.logicalId,
    method: 'query_stock_basic',
    args: unit.args,
    softwareManifestSha256: context.authority.softwareManifestSha256,
    packageVersion: '0.9.1',
    moduleVersion: '00.9.10',
    attemptId: 'attempt-0000',
    startedAt: '2026-11-08T00:00:00.000Z',
    completedAt: '2026-11-08T00:00:01.000Z',
    fields: ['code', 'ipoDate'],
    rows: [['sh.600000', '2000-01-01']],
    pages: [],
    status: 'SUCCESS',
    errorCode: '0',
    errorMessage: '',
    responseContentSha256: '0'.repeat(64),
  };
  checker.check('the exact envelope is accepted', phase31bValidateEnvelope(envelope).length === 0);
  checker.check(
    'an envelope with an unknown field is refused',
    phase31bValidateEnvelope({ ...envelope, extra: 1 }).length > 0,
  );
  checker.check(
    'the schema of an envelope knows the public source kind',
    phase31bValidateEnvelope({ ...envelope, sourceKind: 'PUBLIC_PROVIDER' }).length === 0,
  );
  checker.refuses(
    'the public source kind is refused before a byte is written',
    () => phase31bRefusePublicSourceKind('PUBLIC_PROVIDER'),
    'PUBLIC_PROVIDER',
  );
  checker.check(
    'the fixture source kind is accepted',
    (() => {
      phase31bRefusePublicSourceKind('NETWORK_BOUNDARY_FIXTURE');
      return true;
    })(),
  );
  checker.check(
    'an envelope with an unknown status is refused',
    phase31bValidateEnvelope({ ...envelope, status: 'MAYBE' }).length > 0,
  );
  checker.check(
    'an envelope with a duplicated field is refused',
    phase31bValidateEnvelope({ ...envelope, fields: ['code', 'code'] }).length > 0,
  );
  checker.check(
    'an envelope with a wrong row width is refused',
    phase31bValidateEnvelope({ ...envelope, rows: [['sh.600000']] }).length > 0,
  );
  facts['envelopeStatuses'] = PHASE31B_ENVELOPE_STATUSES;

  // ---- the two constructions of the denominator ---------------------------------------------------------------
  const symbols = context.universe.symbols.map((entry) => entry.symbol);
  const producerUnits = phase31bPlanUnits(symbols);
  const verifierUnits = phase31bVerifierPlanUnits(
    context.universe.symbols.map((entry) => ({ symbol: entry.symbol, groupId: entry.groupId })),
  );
  checker.check('the producer carries 2601 units', producerUnits.length === 2601, String(producerUnits.length));
  checker.check('the verifier carries 2601 units', verifierUnits.length === 2601, String(verifierUnits.length));
  const producerIds = producerUnits.map((entry) => entry.logicalId).sort();
  const verifierIds = verifierUnits.map((entry) => entry.logicalId).sort();
  checker.check(
    'the two constructions carry the same identities',
    phase31bCanonicalJson(producerIds) === phase31bCanonicalJson(verifierIds),
  );
  checker.check(
    'the two constructions carry the same denominator digest',
    phase31bDenominatorDigest(plan) === phase31bVerifierDenominatorDigest(verifierUnits),
  );
  checker.check(
    'the producer refuses a plan with a wrong number of symbols',
    (() => {
      try {
        phase31bPlanUnits(symbols.slice(0, 99));
        return false;
      } catch {
        return true;
      }
    })(),
  );
  checker.check(
    'the probes are excluded from the denominator',
    phase31bProbeUnits().every((entry) => entry.unitClass === 'PROTOCOL_PROBE')
    && phase31bVerifierProbeUnits().length === phase31bProbeUnits().length,
  );
  checker.check(
    'the verifier reads the universe on its own',
    (() => {
      try {
        phase31bVerifierReadUniverse('/nonexistent/universe.json');
        return false;
      } catch {
        return true;
      }
    })(),
  );
  facts['denominatorCount'] = producerUnits.length;
  facts['probeCount'] = phase31bProbeUnits().length;
  facts['groupCount'] = new Set(context.universe.symbols.map((entry) => entry.groupId)).size;
  facts['planSha256'] = plan.planSha256;
  facts['denominatorDigest'] = phase31bDenominatorDigest(plan);

  // ---- the report ---------------------------------------------------------------------------------------------
  const report = {
    suite: 'unit',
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
