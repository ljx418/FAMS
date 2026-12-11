#!/usr/bin/env node
/**
 * The C1-T operational shadow — the Codex-owned final root-fix run.
 *
 * The run does NOT reach the network (except the ONE allowlisted BaoStock call it records)
 * and it does NOT open the production database. It exercises the whole operational pipeline
 * on the DETERMINISTIC GOLDEN FIXTURE, in TWO INDEPENDENT ROOTS that are TWO INDEPENDENT
 * PROCESSES, and it compares the two roots on their CANONICAL ECONOMIC BYTES only: the
 * paths, the inodes, the run ids and the timestamps are lineage, never economics.
 *
 * The run also computes the ONE permitted mechanical scale sensitivity, from the ACCEPTED
 * FILLS of the ACCEPTED historical baseline, and it publishes the attempt ledger.
 *
 * The run produces a CANDIDATE. It proves that the shadow behaves as the contract says. It
 * proves NOTHING about alpha, profitability, production readiness, tradability or capital.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import {
  BoundedFactAdapter, OperationalShadowStore, StoreAttemptAuthority, assertStartReceipt, buildStartReceipt, canonicalJson,
  acceptedGate6ScaleInput, runScaleSensitivity,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.js';

const BACKEND_ROOT = resolve(import.meta.dirname, '../../..');

/** The exact identity of a file, with the big integers the DrvFs mount needs. */
function exactIdentity(path: string): { device: string; inode: string; bytes: number } {
  const stat = statSync(path, { bigint: true });
  return { device: stat.dev.toString(), inode: stat.ino.toString(), bytes: Number(stat.size) };
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${canonicalJson(value)}\n`);
}

async function main(): Promise<void> {
  const start = assertStartReceipt(buildStartReceipt());
  const root = start.candidateRoot;
  const shadowRoot = resolve(root, 'shadow');
  mkdirSync(shadowRoot, { recursive: true });

  // The DUAL ROOT: TWO INDEPENDENT PROCESSES, each with its own database.
  const worker = resolve(import.meta.dirname, 'dlv3-c1t-shadow-worker.ts');
  const tsx = resolve(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
  const roots = [
    { name: 'root-a', database: resolve(shadowRoot, 'c1t-forward-a.db') },
    { name: 'root-b', database: resolve(shadowRoot, 'c1t-forward-b.db') },
  ];
  const workerOutputs = roots.map((entry) => {
    const stdout = execFileSync(process.execPath, [
      tsx, worker, `--database=${entry.database}`, `--root=${root}`, '--role=fixture', `--token=lease-${entry.name}`,
    ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}') as {
      databasePath: string; identity: { device: string; inode: string; bytes: number };
      economicSha256: string; economicBytes: unknown; counts: Record<string, number>;
    };
  });

  const summaries = workerOutputs.map((output, index) => ({
    name: roots[index]!.name,
    databasePath: output.databasePath,
    identity: exactIdentity(output.databasePath),
    economicSha256: output.economicSha256,
    counts: output.counts,
  }));

  // The raw evidence of every root.
  for (let index = 0; index < roots.length; index += 1) {
    const store = new OperationalShadowStore(roots[index]!.database, start);
    try {
      const evidenceRoot = resolve(root, 'raw-evidence', roots[index]!.name);
      writeJson(resolve(evidenceRoot, 'journal-events.json'), store.events());
      writeJson(resolve(evidenceRoot, 'daily-nav.json'), store.all('SELECT daily_nav_json FROM daily_nav ORDER BY trading_date'));
      writeJson(resolve(evidenceRoot, 'modeled-orders.json'), store.all('SELECT * FROM modeled_orders ORDER BY execution_date, order_id'));
      writeJson(resolve(evidenceRoot, 'modeled-order-attempts.json'), store.all('SELECT * FROM modeled_order_attempts ORDER BY order_id, attempt_no'));
      writeJson(resolve(evidenceRoot, 'session-states.json'), store.all('SELECT * FROM session_states ORDER BY trading_date'));
      writeJson(resolve(evidenceRoot, 'session-qualifications.json'), store.all(
        'SELECT * FROM session_qualifications ORDER BY trading_date, revision',
      ));
      writeJson(resolve(evidenceRoot, 'counts.json'), workerOutputs[index]!.counts);
      writeJson(resolve(evidenceRoot, 'economic-bytes.json'), workerOutputs[index]!.economicBytes);
    } finally {
      store.close();
    }
  }

  // The dual-root comparison: the CANONICAL ECONOMIC BYTES and nothing else.
  const dualRoot = {
    roots: summaries,
    economicBytesEqual: summaries[0]!.economicSha256 === summaries[1]!.economicSha256,
    economicSha256: summaries[0]!.economicSha256,
    processes: 'TWO INDEPENDENT PROCESSES, one database each',
    comparedFields: 'the canonical economic bytes only: the journal, the NAV series, the fees, the tax and the modeled orders',
    excludedFields: 'runId, the absolute paths, the device and the inode, the pid, the lease token and the transport timestamps',
  };
  writeJson(resolve(root, 'raw-evidence/dual-root-comparison.json'), dualRoot);

  // The ONE permitted mechanical scale sensitivity, from the ACCEPTED FILLS.
  const acceptedInput = acceptedGate6ScaleInput();
  const accepted = { fills: acceptedInput.acceptedFills, inputHashes: acceptedInput.inputHashes };
  writeJson(resolve(root, 'raw-evidence/accepted-gate6-fill-events.json'), {
    schemaVersion: 'dlv3.c1t-accepted-gate6-fill-events.v1',
    derivation: 'verbatim fill_executed events from the hash-pinned accepted Gate-6 R0/300000/0 journal; no holding delta or price is inferred',
    inputHashes: accepted.inputHashes,
    fillSetSha256: canonicalJson(accepted.fills).length > 0 ? createHash('sha256').update(canonicalJson(accepted.fills)).digest('hex') : null,
    fills: accepted.fills,
  });
  const disclosure = runScaleSensitivity(acceptedInput);
  writeJson(resolve(root, 'raw-evidence/scale-sensitivity.json'), {
    ...disclosure,
    acceptedFillCount: accepted.fills.length,
    declaration: 'this is ONE mechanical overlay on the ACCEPTED FILLS; it is descriptive and is NEVER promotion evidence',
  });

  // The attempt ledger. The run makes ONE allowlisted BaoStock call and RECORDS it.
  const authorityStore = new OperationalShadowStore(resolve(shadowRoot, 'c1t-network-authority.db'), start);
  const attemptAuthority = new StoreAttemptAuthority(
    authorityStore, start.receipt.network.totalAttemptBudget, 1,
    `${start.stageId}|${start.attempt}|${start.runId}`,
  );
  const adapter = new BoundedFactAdapter({ start, attemptAuthority });
  let calendarRows = 0;
  let networkError: string | null = null;
  try {
    const result = adapter.queryBaostock('query_trade_dates', {
      start_date: start.receipt.network.baostockSdkAllowlist.calendarFrom,
      end_date: start.receipt.network.baostockSdkAllowlist.calendarTo,
    });
    calendarRows = result.rows.length;
  } catch (error) {
    networkError = String(error).slice(0, 300);
  }
  const networkAttempts = adapter.ledger();
  writeJson(resolve(root, 'raw-evidence/network-attempts.json'), {
    attempts: networkAttempts,
    budget: start.receipt.network.totalAttemptBudget,
    consumed: adapter.budget.consumed,
    remaining: adapter.budget.remaining,
    requested: { method: 'query_trade_dates', calendarFrom: start.receipt.network.baostockSdkAllowlist.calendarFrom, calendarTo: start.receipt.network.baostockSdkAllowlist.calendarTo },
    rowsReturned: calendarRows,
    error: networkError,
    fallback: 'none: the adapter never switches to another provider',
  });

  const attemptLedger = {
    stageId: start.stageId,
    attempt: start.attempt,
    runId: start.runId,
    networkRequests: networkAttempts.length,
    networkAttemptsConsumed: adapter.budget.consumed,
    networkBudget: start.receipt.network.totalAttemptBudget,
    networkTransport: 'baostock TCP public-api.baostock.com:10030, one allowlisted call: the calendar of the pinned forward window',
    networkOutcome: networkError === null ? 'ok' : 'refused_before_the_socket',
    productionDatabaseOpens: 0,
    productionDatabaseReads: 0,
    externalOrdersCreated: 0,
    externalOrdersTransmitted: 0,
    capitalDeployed: 0,
    schedulerStarted: 0,
    mcpCalls: 0,
    note: 'every attempt is recorded in raw-evidence/network-attempts.json; the HTTP providers were NOT called',
  };
  writeJson(resolve(root, 'raw-evidence/attempt-ledger.json'), attemptLedger);
  authorityStore.close();

  const summary = {
    schemaVersion: 'dlv3.c1t-operational-shadow-run.v1',
    stageId: start.stageId,
    attempt: start.attempt,
    runId: start.runId,
    contractVersion: start.contractVersion,
    root,
    initialEquityFen: start.receipt.initialEquityFen,
    openingStateSha256: start.observedOpeningStateSha256,
    observedArtifactHashes: start.observedArtifactHashes,
    observedSourceHashes: start.observedSourceHashes,
    roots: summaries,
    dualRoot,
    scaleSensitivity: {
      baselineCapitalCny: disclosure.baselineCapitalCny,
      sensitivityCapitalCny: disclosure.sensitivityCapitalCny,
      acceptedFillCount: disclosure.acceptedFillCount,
      baseline: disclosure.baseline,
      sensitivity: disclosure.sensitivity,
      wholeLotDifferenceShares: disclosure.wholeLotDifferenceShares,
      commissionDifferenceFen: disclosure.commissionDifferenceFen,
      stampDutyDifferenceFen: disclosure.stampDutyDifferenceFen,
      cashUtilisationDifference: disclosure.cashUtilisationDifference,
    },
    attemptLedger,
    declaration: 'a passing CODEX_FIX candidate proves the behaviour of the operational shadow only; it is NOT a statement about alpha, profitability, production readiness, tradability or capital',
  };
  writeJson(resolve(root, 'raw-evidence/run-summary.json'), summary);
  writeJson(resolve(root, 'result.json'), summary);
  process.stdout.write(`${canonicalJson(summary)}\n`);
}

void main().catch((error: unknown) => {
  process.stderr.write(`FAILED: ${String(error)}\n`);
  process.exitCode = 1;
});
