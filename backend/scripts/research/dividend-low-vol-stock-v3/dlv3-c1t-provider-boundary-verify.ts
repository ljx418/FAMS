#!/usr/bin/env node
/**
 * The C1-T provider boundary L2A — the ACCEPTANCE VERIFIER.
 *
 * It runs the whole matrix (the positive and the falsifying negative of every item
 * L2A-01..16), it verifies the checkpoint-anchored chain, it reads the formal authority
 * WITHOUT writing to it, and it publishes the acceptance matrix as JSON.
 *
 * The verifier NEVER declares provider availability, forward-session progress, Alpha,
 * profitability, production readiness, order capability or capital authorization.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { L2A_ITEMS, cartesianBoundary } from './dlv3-c1t-provider-boundary-matrix.js';
import {
  assertStartReceipt, buildStartReceipt, canonicalJson, verifyProviderAuthorizationChain,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.js';

function argument(name: string): string | undefined {
  const found = process.argv.find((value) => value.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : undefined;
}

async function main(): Promise<void> {
  const outArgument = argument('out');
  const start = assertStartReceipt(buildStartReceipt());
  const chain = verifyProviderAuthorizationChain();

  const cases: Array<{ id: string; kind: string; invariant: string; ok: boolean; error: string | null }> = [];
  for (const item of L2A_ITEMS) {
    for (const kind of ['positive', 'negative'] as const) {
      try {
        await item[kind]();
        cases.push({ id: item.id, kind, invariant: item.invariant, ok: true, error: null });
        process.stdout.write(`PASS ${item.id} ${kind === 'positive' ? 'P' : 'N'}  ${item.invariant}\n`);
      } catch (error) {
        cases.push({ id: item.id, kind, invariant: item.invariant, ok: false, error: String(error).split('\n')[0] ?? String(error) });
        process.stdout.write(`FAIL ${item.id} ${kind === 'positive' ? 'P' : 'N'}  ${item.invariant}\n     ${String(error).split('\n')[0]}\n`);
      }
    }
  }

  const boundary = cartesianBoundary();
  const byItem = new Map<string, { positive: boolean; negative: boolean }>();
  for (const entry of cases) {
    const current = byItem.get(entry.id) ?? { positive: false, negative: false };
    if (entry.kind === 'positive') current.positive = entry.ok;
    else current.negative = entry.ok;
    byItem.set(entry.id, current);
  }

  const report = {
    schemaVersion: 'dlv3.c1t-provider-boundary-acceptance.v1',
    stageId: chain.anchors.stageId,
    attempt: chain.anchors.attempt,
    owner: chain.anchors.owner,
    runId: chain.anchors.stageId,
    contract: { path: chain.anchors.contract.path, sha256: chain.contractSha256 },
    receipt: { path: chain.anchors.providerAuthorizationReceipt.path, sha256: chain.receiptSha256 },
    activation: { path: chain.anchors.budgetActivationRecord.path, sha256: chain.activationSha256 },
    observation: { path: chain.anchors.providerObservation.path, sha256: chain.observationSha256 },
    budgetAuthorityId: chain.budgetAuthorityId,
    budgetAuthorityDatabase: chain.authorityDatabasePath,
    budgetAuthorityIdentity: chain.authorityIdentity,
    budget: chain.receipt.budget,
    cartesian: boundary,
    items: [...byItem.entries()].map(([id, value]) => ({
      id, positive: value.positive, negative: value.negative, complete: value.positive && value.negative,
    })),
    cases,
    totals: {
      items: byItem.size,
      cases: cases.length,
      passed: cases.filter((entry) => entry.ok).length,
      failed: cases.filter((entry) => !entry.ok).length,
      itemsComplete: [...byItem.values()].filter((value) => value.positive && value.negative).length,
    },
    providerAttempts: 0,
    networkCalls: 0,
    productionOpens: 0,
    declaration: 'the matrix proves the behaviour of the provider boundary only; it is NOT a statement about provider availability, forward-session progress, Alpha, profitability, production readiness, order capability or capital',
    verifiedStartObservedSources: start.observedSourceHashes,
  };

  if (outArgument) {
    const path = resolve(outArgument);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${canonicalJson(report)}\n`);
    process.stdout.write(`\nacceptance matrix written to ${path}\n`);
  }
  process.stdout.write(`\nl2a acceptance: ${report.totals.itemsComplete}/${report.totals.items} items complete, ${report.totals.passed}/${report.totals.cases} cases passed\n`);
  if (report.totals.failed > 0) process.exitCode = 1;
}

void main();
