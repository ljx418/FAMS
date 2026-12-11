#!/usr/bin/env node
/**
 * The C1-T operational shadow — the ACCEPTANCE VERIFIER.
 *
 * It runs the whole matrix (the positive and the falsifying negative of every item
 * C1TL1-01..18), it binds the start-up receipt, it checks the production boundary, and it
 * publishes the acceptance matrix as JSON.
 *
 * The verifier NEVER declares anything about profitability, alpha, production readiness or
 * the ability to trade. A passing matrix proves that the SHADOW behaves as the contract
 * says; it proves nothing about the strategy.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { acceptanceMatrix } from './dlv3-c1t-shadow-matrix.js';
import {
  ProductionBoundaryGuard, assertStartReceipt, buildStartReceipt, canonicalJson,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.js';

interface CaseResult {
  readonly id: string;
  readonly kind: 'positive' | 'negative';
  readonly name: string;
  readonly ok: boolean;
  readonly error: string | null;
}

async function main(): Promise<void> {
  const outputArgument = process.argv.find((value) => value.startsWith('--out='));
  const receipt = buildStartReceipt();
  const start = assertStartReceipt(receipt);

  // The production boundary is checked with a STAT-ONLY guard: nothing is opened.
  const guard = new ProductionBoundaryGuard(start);
  guard.assertProductionUnchanged();
  guard.assertSidecarsAbsent();

  const cases: CaseResult[] = [];
  for (const item of acceptanceMatrix()) {
    for (const kind of ['positive', 'negative'] as const) {
      try {
        await item[kind]();
        cases.push({ id: item.id, kind, name: item.name, ok: true, error: null });
        process.stdout.write(`PASS ${item.id} ${kind === 'positive' ? 'P' : 'N'}  ${item.name}\n`);
      } catch (error) {
        cases.push({ id: item.id, kind, name: item.name, ok: false, error: String(error).split('\n')[0] ?? String(error) });
        process.stdout.write(`FAIL ${item.id} ${kind === 'positive' ? 'P' : 'N'}  ${item.name}\n     ${String(error).split('\n')[0]}\n`);
      }
    }
  }

  const failed = cases.filter((entry) => !entry.ok);
  const byItem = new Map<string, { positive: boolean; negative: boolean }>();
  for (const entry of cases) {
    const current = byItem.get(entry.id) ?? { positive: false, negative: false };
    current[entry.kind] = entry.ok;
    byItem.set(entry.id, current);
  }

  const report = {
    schemaVersion: 'dlv3.c1t-operational-shadow-acceptance.v1',
    stageId: receipt.stageId,
    attempt: receipt.attempt,
    runId: receipt.runId,
    contractVersion: receipt.contractVersion,
    initialEquityFen: receipt.initialEquityFen,
    openingStateSha256: receipt.openingStateSha256,
    observedArtifactHashes: start.observedArtifactHashes,
    observedSourceHashes: start.observedSourceHashes,
    productionBoundary: {
      canonicalRoot: receipt.productionBoundary.canonicalRoot,
      main: receipt.productionBoundary.main,
      wal: receipt.productionBoundary.wal,
      shm: receipt.productionBoundary.shm,
      openAllowed: receipt.productionBoundary.openAllowed,
      guard: 'stat_only',
    },
    items: [...byItem.entries()].map(([id, value]) => ({
      id, positive: value.positive, negative: value.negative, complete: value.positive && value.negative,
    })),
    cases,
    totals: {
      items: byItem.size,
      cases: cases.length,
      passed: cases.length - failed.length,
      failed: failed.length,
      itemsComplete: [...byItem.values()].filter((value) => value.positive && value.negative).length,
    },
    declaration: 'the matrix proves the behaviour of the operational shadow; it is NOT a statement about alpha, profitability, production readiness, tradability or capital deployment',
  };

  if (outputArgument) {
    const path = resolve(process.cwd(), outputArgument.slice('--out='.length));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${canonicalJson(report)}\n`);
    process.stdout.write(`\nacceptance matrix written to ${path}\n`);
  }
  process.stdout.write(`\nacceptance: ${report.totals.itemsComplete}/${report.totals.items} items complete (positive + falsifying negative), ${report.totals.passed}/${report.totals.cases} cases passed\n`);
  if (failed.length > 0) process.exitCode = 1;
}

void main();
