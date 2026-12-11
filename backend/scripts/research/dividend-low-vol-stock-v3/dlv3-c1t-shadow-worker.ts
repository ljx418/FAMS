#!/usr/bin/env node
/**
 * The C1-T operational shadow — the CONCURRENCY WORKER.
 *
 * It is the second PROCESS of the decisive concurrency control of F4. It takes the lease of
 * the shadow with a compare-and-swap, writes ONE prediction and prints the identity it
 * obtained. The process that loses the lease waits for the winner and prints the WINNER's
 * identity: there is exactly one owner and exactly one economic row.
 *
 * The usage:
 *
 *   --database=<path> --root=<root> --role=winner|loser --token=<lease token>
 */

import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { OperationalShadowStore } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/store.js';
import { C1T_SHADOW_LEASE_SCOPE, readPrediction, recordPrediction } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/prediction.js';
import { recordRealization } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/realization.js';
import { assertStartReceipt, buildStartReceipt } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/startup.js';
import { FixedClock, goldenEnvelope, goldenOpeningState, goldenPlanInput, goldenSessionFacts, realizationEnvelopeForFacts, runGoldenFixture, verifiedStart } from './dlv3-c1t-shadow-fixtures.js';
import { economicHash } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/identity.js';
import { replayP4Ledger } from '../../../src/research/dividend-low-vol-stock-v3/ledger/p4-ledger.js';
import { statSync } from 'node:fs';

function argument(name: string): string | undefined {
  const found = process.argv.find((value) => value.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : undefined;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve_) => setTimeout(resolve_, ms));

/** The exact identity of a file, with the big integers the DrvFs mount needs. */
function exactIdentity(path: string): { device: string; inode: string; bytes: number } {
  const stat = statSync(path, { bigint: true });
  return { device: stat.dev.toString(), inode: stat.ino.toString(), bytes: Number(stat.size) };
}

async function main(): Promise<void> {
  const database = argument('database');
  const root = argument('root');
  const role = argument('role') ?? 'winner';
  const token = argument('token') ?? `lease-${role}`;
  if (!database || !root) {
    process.stderr.write('REFUSED_ARGUMENTS: --database and --root are mandatory\n');
    process.exitCode = 2;
    return;
  }
  const start = verifiedStart();
  assertStartReceipt(buildStartReceipt());
  mkdirSync(dirname(resolve(database)), { recursive: true });
  const store = new OperationalShadowStore(resolve(database), start);

  const input = {
    decisionDate: '2026-10-30',
    effectiveDate: '2026-11-02',
    strategyVersion: 'dlv3.c1t-operational-shadow.v1.1',
    planInput: goldenPlanInput({ decisionAt: '2026-10-30' }),
    envelopes: [goldenEnvelope({ date: '2026-10-30', session: { date: '2026-10-30', isTradingDay: true, tradeState: 'normal' }, opensFen: {}, closesFen: {}, benchmarkB0Bps: 0, benchmarkB1Bps: 0, corporateActions: [] })],
    receipt: start,
    leaseToken: token,
    clock: new FixedClock(new Date('2026-11-02T01:14:00.000Z')),
  };

  try {
    if (role === 'fixture') {
      // The DUAL ROOT worker: the whole golden fixture runs in ITS OWN PROCESS and its own
      // database, and it publishes the canonical economic bytes.
      store.acquireLease(C1T_SHADOW_LEASE_SCOPE, role, token, '2099-01-01T00:00:00.000Z', new Date().toISOString());
      const results = runGoldenFixture(store, start, 'dlv3.c1t-operational-shadow.v1.1', undefined, undefined, token);
      const replay = replayP4Ledger(store.canonicalJournal());
      const qualifications = store.all(
        'SELECT qualification_json FROM session_qualifications ORDER BY trading_date, revision',
      ).map((row) => JSON.parse(String((row as { qualification_json: string }).qualification_json)));
      const economicBytes = {
        journal: replay.rows,
        feeBreakdown: replay.feeBreakdown,
        finalEquityFen: replay.final.totalEquityFen,
        dividendCashFen: replay.final.dividendCashFen,
        chargedDividendTaxFen: replay.chargedDividendTaxFen,
        qualifications,
        sessions: results.map((result) => ({
          date: result.date, navFen: result.navFen, cashFen: result.cashFen,
          receivableFen: result.receivableFen, marketValueFen: result.marketValueFen,
          conservationErrorFen: result.conservationErrorFen, deferredActions: result.deferredActions,
        })),
      };
      const identity = exactIdentity(store.databasePath);
      const counts = {
        predictions: Number(store.get('SELECT COUNT(*) AS n FROM predictions')?.n ?? 0),
        factEnvelopes: Number(store.get('SELECT COUNT(*) AS n FROM fact_envelopes')?.n ?? 0),
        targetPositions: Number(store.get('SELECT COUNT(*) AS n FROM target_positions')?.n ?? 0),
        realizations: Number(store.get('SELECT COUNT(*) AS n FROM realizations')?.n ?? 0),
        dailyNav: Number(store.get('SELECT COUNT(*) AS n FROM daily_nav')?.n ?? 0),
        journalEvents: Number(store.get('SELECT COUNT(*) AS n FROM journal_events')?.n ?? 0),
        modeledOrders: Number(store.get('SELECT COUNT(*) AS n FROM modeled_orders')?.n ?? 0),
        modeledOrderAttempts: Number(store.get('SELECT COUNT(*) AS n FROM modeled_order_attempts')?.n ?? 0),
        receivables: Number(store.get('SELECT COUNT(*) AS n FROM receivables')?.n ?? 0),
        sessionQualifications: Number(store.get('SELECT COUNT(*) AS n FROM session_qualifications')?.n ?? 0),
      };
      process.stdout.write(`${JSON.stringify({
        role, databasePath: store.databasePath, identity,
        economicSha256: economicHash(economicBytes), economicBytes, counts,
      })}\n`);
      return;
    }
    if (role === 'realization-winner' || role === 'realization-loser') {
      const predictionRow = store.get('SELECT receipt_json FROM predictions ORDER BY prediction_id LIMIT 1');
      if (!predictionRow) throw new Error('REALIZATION_CONCURRENCY_PREDICTION_MISSING');
      const prediction = readPrediction(store, JSON.parse(String(predictionRow.receipt_json)).predictionId);
      if (!prediction) throw new Error('REALIZATION_CONCURRENCY_PREDICTION_UNREADABLE');
      const session = {
        date: prediction.effectiveDate,
        session: { date: prediction.effectiveDate, isTradingDay: true, tradeState: 'normal' as const },
        opensFen: { '600000': 1010, '600036': 2000 },
        closesFen: { '600000': 1020, '600036': 2010 },
        benchmarkB0Bps: 0, benchmarkB1Bps: 3, corporateActions: [],
      };
      try {
        const facts = goldenSessionFacts(session);
        const result = recordRealization(store, {
          prediction, facts, factEnvelope: realizationEnvelopeForFacts(facts, prediction.strategyVersion), opening: goldenOpeningState(),
          strategyVersion: prediction.strategyVersion, provenance: 'bootstrap', start,
          leaseToken: token, clock: new FixedClock(new Date(`${prediction.effectiveDate}T10:00:00.000Z`)),
        });
        process.stdout.write(`${JSON.stringify({ role, status: result.status, realizationId: result.realizationId })}\n`);
        return;
      } catch (error) {
        if (role !== 'realization-loser' || !/C1T_SHADOW_LEASE_/u.test(String(error))) throw error;
        for (let attempt = 0; attempt < 400; attempt += 1) {
          const row = store.get('SELECT realization_id FROM realizations ORDER BY realization_id LIMIT 1');
          if (row) {
            process.stdout.write(`${JSON.stringify({ role, status: 'lease_lost', realizationId: String(row.realization_id) })}\n`);
            return;
          }
          await sleep(10);
        }
        throw new Error('REALIZATION_CONCURRENCY_WINNER_NOT_OBSERVED');
      }
    }
    // The lease is taken with a compare-and-swap: exactly ONE owner wins.
    let owner = false;
    for (let attempt = 0; attempt < 200 && !owner; attempt += 1) {
      owner = store.acquireLease(C1T_SHADOW_LEASE_SCOPE, role, token, '2099-01-01T00:00:00.000Z', new Date().toISOString());
      if (!owner) await sleep(10);
    }
    if (!owner) {
      // The lease is HELD by the winner: the loser reads the identity the winner
      // committed. It never writes a second row.
      for (let attempt = 0; attempt < 400; attempt += 1) {
        const row = store.get('SELECT receipt_json FROM predictions ORDER BY prediction_id LIMIT 1');
        if (row) {
          const receipt = JSON.parse(String(row.receipt_json)) as { predictionId: string };
          process.stdout.write(`${JSON.stringify({ role, status: 'already_recorded', predictionId: receipt.predictionId })}\n`);
          return;
        }
        await sleep(10);
      }
      process.stdout.write(`${JSON.stringify({ role, status: 'lease_lost', predictionId: null })}\n`);
      return;
    }
    const result = recordPrediction(store, input);
    process.stdout.write(`${JSON.stringify({ role, status: result.status, predictionId: result.receipt.predictionId })}\n`);
  } finally {
    store.close();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(`REFUSED: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
