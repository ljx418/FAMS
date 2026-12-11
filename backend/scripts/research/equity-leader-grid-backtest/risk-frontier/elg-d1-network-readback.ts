/**
 * PHASE31B-PROVIDER-BOUNDARY — the independent read-back of the published candidate.
 *
 * The read-back is a separate process with its own mount, PID and network namespace. It
 * verifies the published candidate with the accepted physical verifier of the predecessor
 * and it rebuilds the denominator and the canonical values with its OWN implementation.
 *
 * It never imports the producer or the verifier of this stage.
 */

import { resolve } from 'node:path';

import {
  phase31bStart,
  Phase31BChecker,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/entry.js';
import { phase31bPhysicalFileSha256, phase31bReadBoundedText } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/io.js';
import { phase31bReadback } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/readback/readback.js';
import { PHASE31B_PINNED_INPUTS } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/activation.js';

import { phase31StreamVerifyPublishedAttempt } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/streaming-publication-verifier.js';

function main(): number {
  const context = phase31bStart(process.argv.slice(2));
  const checker = new Phase31BChecker();
  const facts: Record<string, unknown> = {};
  const candidate = context.arguments.candidate;
  if (candidate === null || candidate.length === 0) {
    throw new Error('the read-back needs the candidate of the attempt');
  }
  const root = resolve(candidate);
  const stageRoot = resolve(root, '..', '..');
  // The seal of the candidate carries the physical identity of every payload file and the
  // digests of the bound inputs. The read-back compares them with the PINNED digests, so a
  // candidate that was sealed with other inputs is refused.
  const seal = JSON.parse(phase31bReadBoundedText(resolve(root, 'candidate-seal.json'), 32 * 1024 * 1024)) as {
    stageId: string;
    attempt: string;
    implementationOwner: string;
    payloadTreeHash: string;
    sha256SumsSha256: string;
    payloadFileCount: number;
    boundInputHashes: Record<string, string>;
    packageBaselineSha256: string;
    hardlinkEnforced: boolean;
    hardlinkLimitation: string;
    identityRows: { relativePath: string; device: string; inode: string; nlink: number; byteLength: number }[];
  };
  facts['publication'] = {
    payloadTreeHash: seal.payloadTreeHash,
    sha256SumsSha256: seal.sha256SumsSha256,
    payloadFileCount: seal.payloadFileCount,
  };
  for (const [name, expected] of Object.entries(PHASE31B_PINNED_INPUTS)) {
    const bound = seal.boundInputHashes[name];
    checker.check(
      `the seal binds the pinned digest of ${name}`,
      bound === expected,
      `the seal carries ${String(bound)}`,
    );
  }

  // ---- the accepted physical verifier -------------------------------------------------------------
  const verification = phase31StreamVerifyPublishedAttempt({
    stageRoot,
    expectation: {
      stageId: 'PHASE31B-PROVIDER-BOUNDARY',
      attempt: context.authority.attempt,
      implementationOwner: context.authority.implementationOwner,
      boundInputHashes: seal.boundInputHashes,
      packageBaselineSha256: seal.packageBaselineSha256,
      enforceSingleLink: seal.hardlinkEnforced,
      hardlinkLimitation: seal.hardlinkLimitation,
    },
  });
  facts['verificationStatus'] = verification.status;
  facts['verificationChecks'] = verification.checks.length;
  facts['verificationFailures'] = verification.failedCheckIds;
  checker.check(
    'the accepted physical verifier accepts the candidate',
    verification.ok,
    verification.failedCheckIds.join(', '),
  );

  // ---- the independent reconstruction ----------------------------------------------------------------
  // The read-back rebuilds the request denominator with its own construction: the
  // published plan is NOT its oracle.
  const readback = phase31bReadback({
    envelopeRoot: resolve(root, 'evidence', 'envelopes'),
    transportRoot: resolve(root, 'evidence', 'transport'),
    wireRoot: resolve(root, 'evidence', 'wire'),
    ledgerPath: resolve(root, 'evidence', 'ledger', 'wire-ledger.jsonl'),
    producerRoot: resolve(root, 'roots', 'producer'),
    verifierRoot: resolve(root, 'roots', 'verifier'),
    universePath: resolve(root, 'inputs', 'phase31-inputs', 'universe.json'),
    window: { start: '2005-11-01', end: '2026-10-28' },
  });
  facts['readbackFindings'] = readback.findings;
  facts['denominatorDigest'] = readback.denominatorDigest;
  facts['derivedUnits'] = readback.derivedUnits;
  facts['envelopeCount'] = readback.envelopeCount;
  facts['wireCount'] = readback.wireCount;
  facts['ledgerRecords'] = readback.ledgerRecords;
  facts['sessionCount'] = readback.sessionCount;
  facts['producerRows'] = readback.producerRows;
  facts['verifierRows'] = readback.verifierRows;
  facts['denominatorUnits'] = readback.denominatorUnits;
  facts['observedUnitsChecked'] = readback.observedUnitsChecked;
  facts['axisCounts'] = readback.axisCounts;
  checker.check(
    'the independent reconstruction accepts the candidate',
    readback.ok,
    readback.findings.slice(0, 6).join('; '),
  );
  checker.check('the candidate carries the wire evidence', readback.wireCount > 0, String(readback.wireCount));
  checker.check('the wire ledger is a chain', readback.ledgerRecords > 0, String(readback.ledgerRecords));
  checker.check('the two roots carry the same rows', readback.producerRows === readback.verifierRows, `${readback.producerRows} against ${readback.verifierRows}`);
  checker.check('the reconstruction checked the observed values', readback.observedUnitsChecked > 0, String(readback.observedUnitsChecked));

  // ---- the physical identity of the candidate --------------------------------------------------------
  let identityFailures = 0;
  for (const row of seal.identityRows) {
    const path = resolve(root, row.relativePath);
    try {
      const digest = phase31bPhysicalFileSha256(path, 64 * 1024 * 1024);
      if (digest === '') identityFailures += 1;
    } catch {
      identityFailures += 1;
    }
  }
  facts['identityRows'] = seal.identityRows.length;
  checker.check('every sealed payload file is readable', identityFailures === 0, String(identityFailures));
  checker.check('the seal carries a payload tree hash', /^[0-9a-f]{64}$/u.test(seal.payloadTreeHash));

  const report = {
    suite: 'readback',
    candidate: root,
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
