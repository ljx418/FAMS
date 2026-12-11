#!/usr/bin/env node
/**
 * The C1-T operational shadow — the Codex-owned root-fix packager.
 *
 * It seals the candidate: it writes the SHA256SUMS of the payload, the seal of those sums,
 * and the final candidate report.
 *
 * The report maps every finding of the C0 Codex review (111, F1..F10) to the code and the
 * test that answers it, states what was built, what was measured, what was NOT touched and
 * what the next gate is. It states NO claim about alpha, profitability, production
 * readiness, tradability or capital deployment: the code passing is not the 20-session gate.
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { assertStartReceipt, buildStartReceipt, canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.js';

const BACKEND_ROOT = resolve(import.meta.dirname, '../../..');
const REPO_ROOT = resolve(BACKEND_ROOT, '..');

function argument(name: string): string | undefined {
  const found = process.argv.find((value) => value.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : undefined;
}

const sha256File = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Every file of a directory tree, in the canonical order. */
function walk(directory: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(directory).sort()) {
    const path = resolve(directory, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

function git(...args: string[]): string {
  try {
    return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  } catch (error) {
    return `GIT_ERROR: ${String(error).slice(0, 200)}`;
  }
}

/** The mapping of the C0 Codex findings to the R1 code and tests. */
const FINDING_MAP: Array<{ finding: string; code: string; test: string; summary: string }> = [
  {
    finding: 'F1',
    code: 'operational/startup.ts (verifyAuthoritativeArtifacts, assertExactField, assertVerifiedStart), operational/contracts.ts (C1T_SHADOW_AUTHORITATIVE_ARTIFACTS)',
    test: 'C1TL1-01-N',
    summary: 'the binding READS the 108/110/111/112 documents, the readiness seal, the accepted C1 result, the accepted replay and the Gate 5/6 seals, and compares every receipt field with the frozen pins; the six forged receipts of the C0 are refused and the capability cannot be forged',
  },
  {
    finding: 'F2',
    code: 'operational/store.ts (the constructor), operational/production-guard.ts (assertShadowDatabasePath)',
    test: 'C1TL1-14-N',
    summary: 'the store derives its root from the VERIFIED START and runs every path, link, identity and sidecar check BEFORE the SQLite client exists; the production root cannot be reached with a forged root',
  },
  {
    finding: 'F3',
    code: 'operational/prediction.ts (the builder input, the byte-exact exact-set)',
    test: 'C1TL1-03-N, C1TL1-07-N',
    summary: 'the prediction BUILDS the plan with the accepted builder and bounds-verifies it, so no arbitrary target, cap or symbol can be published; the same envelope id with different bytes fails the whole transaction',
  },
  {
    finding: 'F4',
    code: 'operational/store.ts (acquireLease, requireLease), operational/prediction.ts and operational/realization.ts (the lease fence inside the transaction)',
    test: 'C1TL1-08-N, C1TL1-09-N',
    summary: 'the lease is a real compare-and-swap and the write fence is inside the transaction; TWO INDEPENDENT PROCESSES race for both prediction and realization, exactly one owner wins, the loser is fenced and observes the winner identity, and no duplicate realization/NAV/qualification row is written',
  },
  {
    finding: 'F5',
    code: 'operational/execution.ts (the modeled execution)',
    test: 'C1TL1-16-P, C1TL1-16-N',
    summary: 'the execution reuses the frozen order, fill, cost and scheduler primitives: the sells go first, the buys are cash-constrained, a buy is a whole lot, a liquidation carries the odd remainder, T+1 is enforced, the halt and the limits fail closed, the order waits five trading days and expires on the sixth, and no cost or tax algorithm is copied into the operational module',
  },
  {
    finding: 'F6',
    code: 'operational/realization.ts (the identity, the revision namespace), operational/store.ts (the revision-scoped journal)',
    test: 'C1TL1-05-P, C1TL1-10-N',
    summary: 'the identity covers the trade state, every consumed fact, the prediction and the as-of prior-state hash; realization facts are byte-bound to a persisted session_facts envelope; predecessor journal/pending/receivable state is strictly before the target date; a matching drift revision is idempotently reused instead of creating a third revision',
  },
  {
    finding: 'F7',
    code: 'operational/replay-verifier.ts, operational/qualification.ts',
    test: 'C1TL1-11-N, C1TL1-13-N',
    summary: 'the verifier independently recomputes full order fields, retry state, complete company-action/receivable fields and economics from the persisted raw fact envelope; deletion or same-id field mutation is detected; prediction effective dates supply the missing-snapshot denominator and qualification provenance is explicit',
  },
  {
    finding: 'F8',
    code: 'operational/scale-sensitivity.ts',
    test: 'C1TL1-18-P, C1TL1-18-N',
    summary: 'the sensitivity reads verbatim fill_executed events from the hash-pinned accepted Gate-6 R0/300000/0 journal, scales that exact set mechanically and charges only simulated fills; no holding delta or price is inferred and the baseline is not mutated',
  },
  {
    finding: 'F9',
    code: 'operational/fact-adapter.ts (the pre-flight, the reservation, the parameter domains), scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-baostock.py (--preflight)',
    test: 'C1TL1-17-N',
    summary: 'the interpreter realpath/device/inode/bytes/SHA/version, helper bytes, method, parameter domain, budget, package source, endpoint and response limit are pinned before the child/socket; every retry is accounted and there is no fallback',
  },
  {
    finding: 'F10',
    code: 'scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-matrix.ts',
    test: 'the whole matrix',
    summary: 'every item carries one positive and one falsifying negative; the negatives are the decisive controls of the C0 review, the concurrency is two independent processes and the breaker control is a computed series',
  },
];

function main(): void {
  const rootArgument = argument('root');
  const start = assertStartReceipt(buildStartReceipt());
  const root = rootArgument ? resolve(rootArgument) : start.candidateRoot;
  const receipt = start.receipt;
  const summary = JSON.parse(readFileSync(resolve(root, 'raw-evidence/run-summary.json'), 'utf8')) as Record<string, unknown>;
  const matrix = JSON.parse(readFileSync(resolve(root, 'raw-evidence/acceptance-matrix.json'), 'utf8')) as Record<string, unknown>;
  const commands = JSON.parse(readFileSync(resolve(root, 'raw-evidence/commands.json'), 'utf8')) as { commands: Array<{ command: string; raw: string; exitCode: number; purpose: string }> };

  const changed = git('status', '--porcelain', '--untracked-files=all', '--',
    'backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-baostock.py',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-fixtures.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-matrix.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-worker.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-unit.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-falsification.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-verify.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-run.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-package.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-record-prediction.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-record-realization.ts',
    'backend/package.json',
    'backend/tsconfig.dlv3-scripts.json',
  ).split('\n').map((line) => line.trim()).filter((line) => line.length > 0);

  const payloadFiles = walk(root).filter((path) => !path.endsWith('SHA256SUMS') && !path.endsWith('CODEX_FIX_CANDIDATE_REPORT.md') && !path.endsWith('candidate-seal.json'));
  const sums = payloadFiles.map((path) => `${sha256File(path)}  ${relative(root, path).split('\\').join('/')}`).sort();
  writeFileSync(resolve(root, 'SHA256SUMS'), `${sums.join('\n')}\n`);

  const seal = {
    schemaVersion: 'dlv3.c1t-operational-shadow-seal.v1',
    stageId: receipt.stageId,
    attempt: receipt.attempt,
    runId: receipt.runId,
    contractVersion: receipt.contractVersion,
    sha256sumsSha256: sha256File(resolve(root, 'SHA256SUMS')),
    payloadFileCount: sums.length,
    economicSha256: (summary['dualRoot'] as { economicSha256: string }).economicSha256,
    initialEquityFen: receipt.initialEquityFen,
    openingStateSha256: start.observedOpeningStateSha256,
    observedArtifactHashes: start.observedArtifactHashes,
    budgets: receipt.budgets,
    declaration: 'the seal binds the CANDIDATE; it is NOT a promotion, NOT a production authorisation and NOT a statement about the strategy',
  };
  writeFileSync(resolve(root, 'candidate-seal.json'), `${canonicalJson(seal)}\n`);

  const items = (matrix['items'] as Array<{ id: string; positive: boolean; negative: boolean; complete: boolean }>) ?? [];
  const roots = (summary['roots'] as Array<Record<string, unknown>>) ?? [];
  const dualRoot = summary['dualRoot'] as Record<string, unknown>;
  const scale = summary['scaleSensitivity'] as Record<string, unknown>;
  const attemptLedger = summary['attemptLedger'] as Record<string, unknown>;
  const baseline = scale['baseline'] as Record<string, number>;
  const sensitivity = scale['sensitivity'] as Record<string, number>;

  const report = `# DLV3 C1-T operational shadow — Codex-fix candidate report

**Stage:** \`${receipt.stageId}\` · **Attempt:** \`${receipt.attempt}\` (Codex-owned root fix after the consumed R1) · **Run:** \`${receipt.runId}\`
**Contract:** \`${receipt.contractVersion}\` · **Root:** \`${relative(REPO_ROOT, root)}\`
**Status:** \`C1T_OPERATIONAL_SHADOW_CODEX_FIX_CANDIDATE_AWAITING_FINAL_ACCEPTANCE\`

> This report proves that the operational shadow BEHAVES as contract 108 says.
> It proves nothing about alpha, profitability, production readiness, tradability or
> capital deployment. The 20-session forward gate is NOT reached: the sessions below are
> the deterministic golden fixture, not forward market evidence.

## 1. The start binding

The binding READS the authoritative artifacts and hashes their bytes. It is not a
self-comparison of a receipt with a copy of itself.

| Artifact | The bytes that were read | SHA-256 |
|---|---|---|
${Object.entries(start.observedArtifactHashes).map(([key, value]) => `| \`${key}\` | the accepted artifact | \`${value}\` |`).join('\n')}

Every receipt field is compared with the frozen pins: the clock, the whole network
allowlist with its timeout (${receipt.network.timeoutSeconds} s) and its response limit
(${receipt.network.maximumResponseBytesPerAttempt} bytes), the capital
(\`${receipt.initialEquityFen}\` fen, verbatim), the opening state
(\`${start.observedOpeningStateSha256}\`), the policies, the allowed components, the
forbidden actions, the budgets (C0 ${receipt.budgets.c0Remaining}, R1 ${receipt.budgets.r1Remaining},
R2 ${receipt.budgets.r2Allowed}, formal ${receipt.budgets.formalCandidateBudget}) and the production
main/WAL/SHM paths and identities.

## 2. The consolidated findings and their final answers

| Finding | The code | The test | What changed |
|---|---|---|---|
${FINDING_MAP.map((row) => `| ${row.finding} | \`${row.code}\` | \`${row.test}\` | ${row.summary} |`).join('\n')}

## 3. The acceptance matrix

${items.map((item) => `| ${item.id} | ${item.positive ? 'PASS' : 'FAIL'} | ${item.negative ? 'PASS' : 'FAIL'} | ${item.complete ? 'COMPLETE' : 'INCOMPLETE'} |`).join('\n')}

Every item carries ONE positive case and ONE falsifying negative case. The concurrency is
TWO INDEPENDENT PROCESSES; the breaker control is a COMPUTED series; the production control
is the CONSTRUCTOR of the store, not a helper.

## 4. The dual root

The two roots are TWO INDEPENDENT PROCESSES with TWO INDEPENDENT DATABASES. They are
compared on their CANONICAL ECONOMIC BYTES only.

| Root | Path | device | inode | economic SHA-256 |
|---|---|---|---|---|
${roots.map((root) => `| ${root['name']} | \`${root['databasePath']}\` | ${(root['identity'] as { device: string }).device} | ${(root['identity'] as { inode: string }).inode} | \`${root['economicSha256']}\` |`).join('\n')}

The two economic hashes are ${dualRoot['economicBytesEqual'] === true ? 'EQUAL' : 'DIFFERENT'}.

## 5. The ONE mechanical scale sensitivity

The accepted 300,000 CNY historical baseline is IMMUTABLE. This is ONE mechanical overlay
on the ACCEPTED FILLS (${scale['acceptedFillCount']} of them), at the SAME signals, dates,
prices and fee rules. It is DESCRIPTIVE and it is NEVER promotion evidence.

The LEFT column is NOT the accepted baseline's own result: it is the SAME accepted fills,
replayed at 300,000 CNY under the exchange lot rule and the accepted Gate 5 cost model, so
that the two columns are comparable. The accepted baseline's own published numbers are
untouched and are NOT reproduced here.

| Measure | 300,000 CNY baseline | 100,000 CNY sensitivity |
|---|---|---|
| accepted orders considered | ${baseline['consideredOrders']} | ${sensitivity['consideredOrders']} |
| orders that produced a fill | ${baseline['filledOrders']} | ${sensitivity['filledOrders']} |
| orders the whole lot rounded to zero | ${baseline['roundedToZeroOrders']} | ${sensitivity['roundedToZeroOrders']} |
| commission (fen) | ${baseline['commissionFen']} | ${sensitivity['commissionFen']} |
| seller stamp duty (fen) | ${baseline['stampDutyFen']} | ${sensitivity['stampDutyFen']} |
| whole-lot residue (shares) | ${baseline['lotResidualShares']} | ${sensitivity['lotResidualShares']} |
| cash utilisation (deployed / target) | ${(baseline['cashUtilisation'] * 100).toFixed(4)} % | ${(sensitivity['cashUtilisation'] * 100).toFixed(4)} % |

Only an ACTUAL simulated fill is charged: a day without a trade costs nothing, and 0 trades
means 0 commission.

## 6. The attempt ledger

| Ledger | Value |
|---|---|
| C0 consumed | yes (1 of 1) |
| R1 consumed | yes (1 of 1) |
| R2 | 0 (there is no R2) |
| formal candidate budget | ${receipt.budgets.formalCandidateBudget} |
| network requests | ${attemptLedger['networkRequests']} (budget ${attemptLedger['networkBudget']}) |
| network outcome | ${attemptLedger['networkOutcome']} |
| production database opens / reads | ${attemptLedger['productionDatabaseOpens']} / ${attemptLedger['productionDatabaseReads']} |
| external orders created / transmitted | ${attemptLedger['externalOrdersCreated']} / ${attemptLedger['externalOrdersTransmitted']} |
| capital deployed | ${attemptLedger['capitalDeployed']} |
| scheduler / MCP | ${attemptLedger['schedulerStarted']} / ${attemptLedger['mcpCalls']} |

## 7. The commands

| Command | Exit | Purpose |
|---|---|---|
${commands.commands.map((entry) => `| \`${entry.command}\` | ${entry.exitCode} | ${entry.purpose} |`).join('\n')}

## 8. The changed files

${changed.map((line) => `- \`${line}\``).join('\n')}

## 9. What was NOT touched

- the production database: 0 opens, 0 reads, 0 writes; only a stat-only identity guard;
- the production service and the scheduler: not started;
- MCP: not called;
- a broker: not connected; 0 external orders created, 0 transmitted;
- capital: 0 deployed;
- the frontend: not touched;
- the accepted artifacts: not rewritten;
- the C0 candidate and its bytes: not touched;
- the hold-out: not reused;
- the network: ${attemptLedger['networkRequests']} recorded attempt(s), inside the pinned budget; every attempt is in \`raw-evidence/network-attempts.json\`.

## 10. The known limitations

1. The sessions of this candidate are the DETERMINISTIC GOLDEN FIXTURE. They are NOT forward
   market evidence: the 20-session gate (40 preferred) is NOT reached and NOT claimed.
2. The forward session count of the candidate is 0. The \`forwardGate\` is implemented and
   proven with 19 / 20 / 40 sessions, but the real forward sessions begin with the first
   real forward snapshot (2026-10-30) and the first effective session (2026-11-02).
3. The BaoStock transport is REFUSED in this environment: the installed package tree does
   not hash to the source-tree digest the receipt pins, and the candidate refuses the drift BEFORE
   the socket. The deterministic regression proves the refusal; the real call is BLOCKED,
   not passed. The recorded attempt is in \`raw-evidence/network-attempts.json\`.
4. The scale sensitivity is an OVERLAY on the accepted fills, not a re-execution of the
   accepted engine, whose starting capital is pinned at 30,000,000 fen in an immutable
   accepted artifact. The three disclosed effects are exact; the return of a full
   re-execution at 100,000 CNY is NOT computed.
5. The dividend tax is not recomputed inside the scale sensitivity: it needs the accepted lot
   lineage, which the overlay does not rebuild.
6. The verifier's cost and tax arithmetic uses the FROZEN cost model and the FROZEN tax
   policy as RULES; the rest of its arithmetic is its own.
7. A stock-dividend event spanning multiple acquisition lots fails closed. The accepted frozen
   Gate-6 reducer cannot assign bonus shares to their originating lots, and silently assigning
   them to one lot would corrupt holding-period lineage. Cash dividends are accrued per lot.

## 11. The next gate

\`CODEX_C1T_OPERATIONAL_SHADOW_FINAL_ACCEPTANCE\`. One C0 and one R1 are consumed;
this Codex-owned root-cause candidate creates no additional correction budget and no R2.
`;
  writeFileSync(resolve(root, 'CODEX_FIX_CANDIDATE_REPORT.md'), report);
  process.stdout.write(`packaged ${root}\n`);
}

main();
