#!/usr/bin/env node
/**
 * The C1-T operational shadow — the PREDICTION CLI.
 *
 * The arguments are MANDATORY and there is no default for any of them:
 *
 *   --decision-date=YYYY-MM-DD    the date the plan was taken at the close
 *   --effective-date=YYYY-MM-DD   the session the prediction realizes
 *   --lease-token=<token>         the identity that HOLDS the lease of the shadow
 *   --plan-input=<path>           the INPUT of the accepted C1-T plan builder
 *   --envelopes=<path>            the complete input exact-set
 *   --database=<path>             the shadow database, inside the candidate root
 *
 * There is NO `--now` argument and there is NO `--root` argument: the receipt time comes
 * from the TRUSTED CLOCK of the runner and the root comes from the VERIFIED START. A
 * prediction written at or after 09:15 Shanghai of its effective session is REFUSED and
 * never published.
 *
 * The command writes the prediction receipt and its COMPLETE input exact-set in ONE
 * transaction. It creates no order, transmits nothing and touches no production database.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  OperationalShadowStore, assertStartReceipt, buildStartReceipt, canonicalJson,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.js';
import { C1T_SHADOW_LEASE_SCOPE, recordPrediction } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/prediction.js';
import type { FactEnvelopeRecord } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/prediction.js';
import type { C1TPlanInput } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/contracts.js';

function argument(name: string): string | undefined {
  const found = process.argv.find((value) => value.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : undefined;
}

/** The trusted clock of the runner. The caller of the CLI never provides it. */
const trustedClock = { now: (): Date => new Date() };

async function main(): Promise<void> {
  // The caller may NOT supply the time: the receipt comes from the trusted clock.
  if (process.argv.some((value) => value.startsWith('--now'))) {
    process.stderr.write('REFUSED_ARGUMENTS: there is no --now: the receipt time comes from the trusted clock of the runner\n');
    process.exitCode = 2;
    return;
  }
  const decisionDate = argument('decision-date');
  const effectiveDate = argument('effective-date');
  const leaseToken = argument('lease-token');
  const database = argument('database');
  const planInputPath = argument('plan-input');
  const envelopesPath = argument('envelopes');

  if (!decisionDate || !effectiveDate || !leaseToken || !database || !planInputPath || !envelopesPath) {
    process.stderr.write(
      'REFUSED_ARGUMENTS: --decision-date, --effective-date, --lease-token, --database, --plan-input and --envelopes are all mandatory; there is no default date, no --now and no --root\n',
    );
    process.exitCode = 2;
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(decisionDate) || !/^\d{4}-\d{2}-\d{2}$/u.test(effectiveDate)) {
    process.stderr.write('REFUSED_ARGUMENTS: the dates are YYYY-MM-DD\n');
    process.exitCode = 2;
    return;
  }

  // The VERIFIED START: the artifacts are read and hashed before anything is opened.
  const start = assertStartReceipt(buildStartReceipt());

  const planInput = JSON.parse(readFileSync(resolve(planInputPath), 'utf8')) as C1TPlanInput;
  const envelopes = (JSON.parse(readFileSync(resolve(envelopesPath), 'utf8')) as { envelopes: FactEnvelopeRecord[] }).envelopes;
  const strategyVersion = String((planInput as unknown as { strategyVersion?: string }).strategyVersion ?? 'dlv3.c1t-operational-shadow.v1.1');

  // The store derives its root from the verified start: a caller cannot supply another one.
  const store = new OperationalShadowStore(resolve(database), start);
  try {
    // The lease is taken with a compare-and-swap before the write.
    const taken = store.acquireLease(C1T_SHADOW_LEASE_SCOPE, 'cli', leaseToken, '2099-01-01T00:00:00.000Z', new Date().toISOString());
    if (!taken) {
      process.stderr.write(`REFUSED: the lease of the shadow is held by another writer\n`);
      process.exitCode = 1;
      return;
    }
    const result = recordPrediction(store, {
      decisionDate,
      effectiveDate,
      strategyVersion,
      planInput,
      envelopes,
      receipt: start,
      leaseToken,
      clock: trustedClock,
    });
    process.stdout.write(`${canonicalJson({
      status: result.status,
      predictionId: result.receipt.predictionId,
      decisionDate: result.receipt.decisionDate,
      effectiveDate: result.receipt.effectiveDate,
      predictionRecordedAt: result.receipt.predictionRecordedAt,
      earliestOutcomeAvailableAt: result.receipt.earliestOutcomeAvailableAt,
      inputHash: result.receipt.inputHash,
      planHash: result.receipt.planHash,
      envelopeIds: result.receipt.envelopeIds,
      databasePath: store.databasePath,
    })}\n`);
  } finally {
    store.close();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(`REFUSED: ${String(error)}\n`);
  process.exitCode = 1;
});
