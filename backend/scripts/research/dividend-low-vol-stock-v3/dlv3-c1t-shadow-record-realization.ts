#!/usr/bin/env node
/**
 * The C1-T operational shadow — the REALIZATION CLI.
 *
 * The arguments are MANDATORY and there is no default for any of them:
 *
 *   --trade-date=YYYY-MM-DD     the session that is realized. There is NO "today".
 *   --prediction-id=<id>        the prediction receipt the session realizes
 *   --lease-token=<token>       the identity that HOLDS the lease of the shadow
 *   --facts=<path>              the raw facts of the session
 *   --database=<path>           the shadow database, inside the candidate root
 *   --provenance=<kind>         forward|historical|bootstrap|unknown (explicit, never inferred)
 *
 * There is NO `--now` argument and there is NO `--root` argument: the realization time
 * comes from the TRUSTED CLOCK of the runner and the root comes from the VERIFIED START.
 *
 * The realization is APPENDED after the session closed. It never overwrites a published
 * row: a changed fact produces a NEW REVISION and the day is marked as DRIFT.
 *
 * The command creates no external order, transmits nothing, deploys no capital and touches
 * no production database.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  OperationalShadowStore, assertStartReceipt, buildStartReceipt, canonicalJson, readPrediction,
  recordRealization,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.js';
import { C1T_SHADOW_LEASE_SCOPE } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/prediction.js';
import type { SessionFacts } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/realization.js';
import type { FactEnvelopeRecord } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/prediction.js';
import type { C1TProvenance } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/contracts.js';

function argument(name: string): string | undefined {
  const found = process.argv.find((value) => value.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : undefined;
}

/** The trusted clock of the runner. The caller of the CLI never provides it. */
const trustedClock = { now: (): Date => new Date() };

async function main(): Promise<void> {
  // The caller may NOT supply the time: the receipt comes from the trusted clock.
  if (process.argv.some((value) => value.startsWith('--now'))) {
    process.stderr.write('REFUSED_ARGUMENTS: there is no --now: the realization time comes from the trusted clock of the runner\n');
    process.exitCode = 2;
    return;
  }
  const tradeDate = argument('trade-date');
  const predictionId = argument('prediction-id');
  const leaseToken = argument('lease-token');
  const database = argument('database');
  const factsPath = argument('facts');
  const provenance = argument('provenance');

  if (!tradeDate || !predictionId || !leaseToken || !database || !factsPath || !provenance) {
    process.stderr.write(
      'REFUSED_ARGUMENTS: --trade-date, --prediction-id, --lease-token, --database, --facts and --provenance are all mandatory; there is no default trade date, no --now and no --root\n',
    );
    process.exitCode = 2;
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(tradeDate)) {
    process.stderr.write('REFUSED_ARGUMENTS: the trade date is YYYY-MM-DD\n');
    process.exitCode = 2;
    return;
  }
  if (!['forward', 'historical', 'bootstrap', 'unknown'].includes(provenance)) {
    process.stderr.write('REFUSED_ARGUMENTS: provenance must be forward, historical, bootstrap or unknown\n');
    process.exitCode = 2;
    return;
  }

  // The VERIFIED START: the artifacts are read and hashed before anything is opened.
  const start = assertStartReceipt(buildStartReceipt());

  const factInput = JSON.parse(readFileSync(resolve(factsPath), 'utf8')) as { facts: SessionFacts; factEnvelope: FactEnvelopeRecord };
  const facts = factInput.facts;
  if (!facts || !factInput.factEnvelope) {
    process.stderr.write('REFUSED_ARGUMENTS: --facts must contain {facts, factEnvelope}; caller facts without raw-source evidence are refused\n');
    process.exitCode = 2;
    return;
  }
  if (facts.tradingDate !== tradeDate) {
    process.stderr.write(`REFUSED_ARGUMENTS: the facts carry ${facts.tradingDate}, not ${tradeDate}\n`);
    process.exitCode = 2;
    return;
  }

  const store = new OperationalShadowStore(resolve(database), start);
  try {
    const taken = store.acquireLease(C1T_SHADOW_LEASE_SCOPE, 'cli', leaseToken, '2099-01-01T00:00:00.000Z', new Date().toISOString());
    if (!taken) {
      process.stderr.write(`REFUSED: the lease of the shadow is held by another writer\n`);
      process.exitCode = 1;
      return;
    }
    const prediction = readPrediction(store, predictionId);
    if (!prediction) {
      process.stderr.write(`REFUSED: the prediction ${predictionId} is not in the shadow\n`);
      process.exitCode = 1;
      return;
    }
    const result = recordRealization(store, {
      prediction,
      facts,
      factEnvelope: factInput.factEnvelope,
      // The opening state of the operational shadow is ALWAYS empty: the state of every
      // later session is the REPLAY of the journal.
      opening: { cashFen: start.receipt.initialEquityFen, positions: [], lots: [], receivables: [], unsettledCashFen: 0 },
      strategyVersion: prediction.strategyVersion,
      provenance: provenance as C1TProvenance,
      start,
      leaseToken,
      clock: trustedClock,
    });
    process.stdout.write(`${canonicalJson({
      status: result.status,
      realizationId: result.realizationId,
      revisionId: result.revisionId,
      revision: result.revision,
      tradingDate: tradeDate,
      journalHash: result.journalHash,
      eventCount: result.eventCount,
      conservationErrorFen: result.conservationErrorFen,
      inputHash: result.inputHash,
      priorStateHash: result.priorStateHash,
      modeledOrders: result.modeledOrders.map((order) => ({
        orderId: order.orderId, symbol: order.symbol, side: order.side,
        quantity: order.quantity, state: order.state, reason: order.reason,
      })),
      deferredActions: result.deferredActions,
      dailyNav: result.dailyNav,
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
