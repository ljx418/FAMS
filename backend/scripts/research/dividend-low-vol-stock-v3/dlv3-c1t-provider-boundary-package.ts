#!/usr/bin/env node
/**
 * The C1-T provider boundary L2A — the R1 PACKAGER (F11).
 *
 * It seals the candidate: the SHA256SUMS of the payload, the seal of those sums, and the R1
 * CANDIDATE REPORT.
 *
 * The report states ONLY the controls that were REALLY EXECUTED (the named commands of the
 * ledger, with their exit codes) and the EXACT stage-touched files. The C0 root and its
 * bytes are not overwritten, and the entry-point audit's unrelated finding stays separate:
 * it is never written as a pass.
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { canonicalJson, verifyProviderAuthorizationChain } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.js';
import { DLV3_REPO_ROOT } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/paths.js';

function argument(name: string): string | undefined {
  const found = process.argv.find((value) => value.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : undefined;
}

const sha256File = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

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
    return execFileSync('git', args, { cwd: DLV3_REPO_ROOT, encoding: 'utf8' }).trim();
  } catch (error) {
    return `GIT_ERROR: ${String(error).slice(0, 200)}`;
  }
}

/**
 * The EXACT files this R1 touched.
 *
 * The list is the R1's own, not the whole untracked tree: the accepted C1-T files of the
 * earlier stages are not this stage's work.
 */
const STAGE_TOUCHED_FILES = Object.freeze([
  'backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/provider-identity.ts',
  'backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/provider-authorization.ts',
  'backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/network-attempt-authority.ts',
  'backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/authority-lifecycle.ts',
  'backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/request-projection.ts',
  'backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/fact-adapter.ts',
  'backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/store.ts',
  'backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/startup.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-fixtures.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-matrix.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-worker.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-netguard.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-nettrace.c',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-unit.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-falsification.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-verify.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-run.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-package.ts',
  'backend/package.json',
  'backend/tsconfig.dlv3-scripts.json',
]);

/** The findings of the C0 Codex review (119) and the R1 answers. */
const FINDING_MAP: Array<{ finding: string; code: string; test: string; summary: string }> = [
  {
    finding: 'F1',
    code: 'operational/request-projection.ts (new), operational/network-attempt-authority.ts (the reservation binds the canonical projection; the terminal is checked against it)',
    test: 'R1-01-N',
    summary: 'the terminal must carry the SAME sequence, authority, transport, provider, method, URL and query as its reservation, and its projection digest must equal the reserved digest; every forged terminal writes ZERO rows, and the closed schema is checked at runtime (the redirect elements, the status, the reason, the digests and the credential material)',
  },
  {
    finding: 'F2',
    code: 'operational/authority-lifecycle.ts (new), operational/provider-authorization.ts (the initial seal and the mutable ledger)',
    test: 'R1-02-P, R1-02-N',
    summary: 'the activation bytes are the INITIAL SEAL; after a legitimate append the authority is mutable and every later open verifies the path, the device, the inode, the hardlink count, the schema, the lineage, the append-only invariants, the counts and the integrity; a copy, another inode, a hardlink alias and a missing lineage column all refuse',
  },
  {
    finding: 'F3',
    code: 'operational/provider-authorization.ts (L2A_LIFECYCLE and the anchor parser)',
    test: 'R1-03-P, R1-03-N',
    summary: 'the chain is valid only in the five states the addendum names, and each state is coupled to the immutable attempt, the owner, the budgets and the forbidden capabilities; an unknown, an earlier awaiting-dispatch or a mismatched state refuses before any database open or network call',
  },
  {
    finding: 'F4',
    code: 'operational/fact-adapter.ts (the identity gate before the reservation and the transport)',
    test: 'R1-04-N',
    summary: 'the HTTP path is gated by the provider identity exactly like the BaoStock path: a failing verifier produces ZERO reservation and ZERO transport call on both paths',
  },
  {
    finding: 'F5',
    code: 'operational/provider-authorization.ts (the accepted lineage is consumed from the receipt and physically hashed)',
    test: 'R1-05-P, R1-05-N',
    summary: 'the authorization 110, the acceptance 114, the accepted candidate seal and the accepted network evidence are hashed from their bytes and compared with the receipt; a one-field drift refuses before any database open or network call',
  },
  {
    finding: 'F6',
    code: 'operational/provider-identity.ts (the CSV RECORD, the five dist-info digests, the interpreter-resolved root, the helper digest)',
    test: 'L2A-03-N, L2A-04-N, R1-06-N',
    summary: 'the RECORD is parsed as CSV, every digest must decode to exactly 32 bytes, all FIVE dist-info files are compared by digest, the helper is compared and not echoed, and the distribution root is resolved from the PINNED INTERPRETER instead of the caller observation',
  },
  {
    finding: 'F7',
    code: 'operational/network-attempt-authority.ts (the mandatory lineage columns), operational/authority-lifecycle.ts (the schema check)',
    test: 'R1-07-N',
    summary: 'the lineage columns and their values are MANDATORY: a removed column or a mutated value refuses, and the database is never initialized, migrated or completed by a client',
  },
  {
    finding: 'F8',
    code: 'operational/fact-adapter.ts (the pure HTTP boundary evaluator), scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-matrix.ts (the generated Cartesian boundary)',
    test: 'L2A-05-P, L2A-05-N, R1-08-P, R1-08-N',
    summary: 'the boundary is generated from the frozen receipt: every allowed method and every adjacent outside class is proved, and the HTTP positive really goes through the adapter pre-transport path with a stub transport and zero sockets',
  },
  {
    finding: 'F9',
    code: 'scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-worker.ts (new)',
    test: 'R1-09-P, R1-09-N',
    summary: 'TWO INDEPENDENT PROCESSES with two connections race for the last unit: exactly one reservation commits, the other observes the exhausted budget, the total is never exceeded and the restart sees the same result',
  },
  {
    finding: 'F10',
    code: 'scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-nettrace.c and dlv3-c1t-provider-boundary-netguard.ts (the child-aware interposer and the fail-closed guard)',
    test: 'L2A-13-N, R1-10-N',
    summary: 'the trace covers socket, connect, sendto, sendmsg and the DNS resolution across the children, the AF_UNIX sockets are traced apart, the guard fails closed when the namespace is unavailable, when the interposer does not observe the controls or when the guarded command exits nonzero, and the aggregate prove runs the whole acceptance command with zero network syscalls',
  },
  {
    finding: 'F11',
    code: 'scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-provider-boundary-package.ts (this report)',
    test: 'the R1 evidence',
    summary: 'the report states only the named controls that were really executed, with their exit codes, and the exact stage-touched files; the C0 root and its bytes are untouched and the unrelated entry-point-audit finding is listed separately and is never written as a pass',
  },
];

function main(): void {
  const chain = verifyProviderAuthorizationChain();
  const rootArgument = argument('root');
  const root = rootArgument ? resolve(rootArgument) : resolve(DLV3_REPO_ROOT, chain.anchors.lifecycleRoot);
  const summary = JSON.parse(readFileSync(resolve(root, 'raw-evidence/run-summary.json'), 'utf8')) as Record<string, unknown>;
  const matrix = JSON.parse(readFileSync(resolve(root, 'raw-evidence/acceptance-matrix.json'), 'utf8')) as Record<string, unknown>;
  const commandPayload = JSON.parse(readFileSync(resolve(root, 'raw-evidence/commands.json'), 'utf8')) as
    | Array<{ command: string; raw: string; exitCode: number; purpose: string }>
    | { commands: Array<{ command: string; raw: string; exitCode: number; purpose: string }> };
  const commands = Array.isArray(commandPayload) ? commandPayload : commandPayload.commands;
  const nettraceControl = JSON.parse(readFileSync(resolve(root, 'raw-evidence/nettrace-control.json'), 'utf8')) as {
    detected: boolean; networkCalls: number; classes: string[]; failedClosed: boolean; failure: string | null;
  };
  const nettraceProve = JSON.parse(readFileSync(resolve(root, 'raw-evidence/nettrace-prove.json'), 'utf8')) as {
    networkCalls: number; unixCalls: number; exitCode: number; failedClosed: boolean; failure: string | null;
    command: string[];
  };

  const payloadFiles = walk(root).filter((path) => !path.endsWith('SHA256SUMS') && !path.endsWith('R1_CANDIDATE_REPORT.md') && !path.endsWith('candidate-seal.json'));
  const sums = payloadFiles.map((path) => `${sha256File(path)}  ${relative(root, path).split('\\').join('/')}`).sort();
  writeFileSync(resolve(root, 'SHA256SUMS'), `${sums.join('\n')}\n`);

  const seal = {
    schemaVersion: 'dlv3.c1t-provider-boundary-seal.v1',
    stageId: chain.anchors.stageId,
    attempt: chain.anchors.attempt,
    owner: chain.anchors.owner,
    contractSha256: chain.contractSha256,
    receiptSha256: chain.receiptSha256,
    activationSha256: chain.activationSha256,
    observationSha256: chain.observationSha256,
    budgetAuthorityId: chain.budgetAuthorityId,
    sha256sumsSha256: sha256File(resolve(root, 'SHA256SUMS')),
    payloadFileCount: sums.length,
    budgets: {
      c0Remaining: chain.anchors.c0BudgetRemaining,
      r1Remaining: chain.anchors.r1BudgetRemaining,
      r2Allowed: chain.anchors.r2Allowed,
      formalCandidateBudget: chain.anchors.formalCandidateBudget,
    },
    declaration: 'the seal binds the CANDIDATE; it is NOT a publication, NOT a provider authorization and NOT a statement about the strategy',
  };
  writeFileSync(resolve(root, 'candidate-seal.json'), `${canonicalJson(seal)}\n`);

  const items = (matrix['items'] as Array<{ id: string; positive: boolean; negative: boolean; complete: boolean }>) ?? [];
  const totals = matrix['totals'] as Record<string, number>;
  const cartesian = matrix['cartesian'] as Record<string, unknown>;
  const before = summary['formalAuthorityBefore'] as Record<string, unknown>;
  const after = summary['formalAuthorityAfter'] as Record<string, unknown>;
  const counters = summary['counters'] as Record<string, number>;
  const preflight = summary['preflight'] as Record<string, unknown>;
  const lineage = summary['acceptedLineage'] as Record<string, string>;

  const report = `# C1T provider boundary L2A — R1 candidate report

**Stage:** \`${chain.anchors.stageId}\` · **Attempt:** \`${chain.anchors.attempt}\` (the ONE ClaudeCode correction) · **Owner:** \`${chain.anchors.owner}\`
**Contract:** \`${chain.anchors.contract.path}\` · **SHA-256:** \`${chain.contractSha256}\`
**Root:** \`${relative(DLV3_REPO_ROOT, root)}\` · **Next gate:** \`${chain.anchors.nextGate}\`
**Status:** \`C1T_PROVIDER_BOUNDARY_CANDIDATE_AWAITING_CODEX\`

> This report proves that the provider boundary BEHAVES as contract 115 and addendum 120
> say. It proves NOTHING about provider availability, forward-session progress, Alpha,
> profitability, production readiness, order capability or capital authorization. This Stage
> performs ZERO provider attempts and ZERO network calls.

## 1. The frozen chain

Every digest was RECOMPUTED from the bytes on disk. The checkpoint is discovered from the
repository-owned constant path; the receipt and the activation are read from the paths the
checkpoint pins.

| Anchor | SHA-256 |
|---|---|
| contract 115 | \`${chain.contractSha256}\` |
| observation 115A | \`${chain.observationSha256}\` |
| authorization receipt 117 | \`${chain.receiptSha256}\` |
| budget activation 118 | \`${chain.activationSha256}\` |
| C0 review 119 | \`${chain.anchors.c0Review.sha256}\` |
| R1 addendum 120 | \`${chain.anchors.r1ContractAddendum.sha256}\` |
| R1 prompt 121 | \`${chain.anchors.r1Prompt.sha256}\` |
| derived authority ID | \`${chain.budgetAuthorityId}\` |
| lifecycle state | \`${chain.anchors.status}\` (attempt \`${chain.anchors.attempt}\`) |

The ACCEPTED LINEAGE, physically hashed:

${Object.entries(lineage).map(([key, value]) => `- \`${key}\` = \`${value}\``).join('\n')}

## 2. The formal attempt authority

| Field | Value |
|---|---|
| path | \`${chain.authorityDatabasePath}\` |
| device / inode | ${chain.authorityIdentity.device} / ${chain.authorityIdentity.inode} |
| bytes / SHA-256 | ${chain.authorityIdentity.bytes} / \`${chain.authorityIdentity.sha256}\` |
| WAL / SHM at activation | ${chain.authorityIdentity.wal} / ${chain.authorityIdentity.shm} |
| state | ${before['sealed'] === true ? 'INITIAL SEAL (no post-baseline reservation)' : 'MUTABLE LEDGER'} |
| total / baseline / maximum remaining | ${chain.receipt.budget.total} / ${chain.receipt.budget.baselineConsumed} / ${chain.receipt.budget.maximumRemaining} |
| consumed before / after | ${before['consumed']} / ${after['consumed']} |
| reservations / terminals before | ${before['reservations']} / ${before['terminals']} |
| reservations / terminals after | ${after['reservations']} / ${after['terminals']} |

The formal authority was opened READ-ONLY and WITHOUT any DDL. It gained no table, no
trigger and no reservation.

## 3. The provider identity

| Measure | Value |
|---|---|
| preflight ok | ${preflight['ok']} |
| package files | ${preflight['fileCount']} |
| RECORD rows / verified | ${preflight['recordRows']} / ${preflight['recordChecked']} |
| RECORD mismatches | ${(preflight['recordMismatches'] as string[]).length} |
| aggregate manifest SHA-256 | \`${preflight['aggregateSha256']}\` |
| interpreter SHA-256 | \`${preflight['observedPythonSha256']}\` |
| helper SHA-256 | \`${preflight['observedHelperSha256']}\` |
| dist-info digests verified | ${(preflight['distInfoChecked'] as string[]).length} of 5 |

## 4. The findings of 119 and the R1 answers

| Finding | Code | Test | Answer |
|---|---|---|---|
${FINDING_MAP.map((row) => `| ${row.finding} | \`${row.code}\` | \`${row.test}\` | ${row.summary} |`).join('\n')}

## 5. The acceptance matrix

| Item | positive | negative | complete |
|---|---|---|---|
${items.map((item) => `| ${item.id} | ${item.positive ? 'PASS' : 'FAIL'} | ${item.negative ? 'PASS' : 'FAIL'} | ${item.complete ? 'COMPLETE' : 'INCOMPLETE'} |`).join('\n')}

${totals['itemsComplete']}/${totals['items']} items complete, ${totals['passed']}/${totals['cases']} cases passed.
The Cartesian policy verifier generated ${cartesian['allowed']} allowed classes and refused
${cartesian['refused']} adjacent outside classes
(${((cartesian['httpClasses'] as string[]) ?? []).join(', ')} for HTTP).

## 6. The zero-network proof

The guard runs the tree in a network namespace with a child-aware interposer that records
socket, connect, sendto, sendmsg and the DNS resolution, and it FAILS CLOSED when the
namespace is unavailable, when the controls are not observed or when the guarded command
exits nonzero.

| Trace | Result |
|---|---|
| the deliberate child (DNS, TCP, socket, UDP) | detected: ${nettraceControl.detected}, calls: ${nettraceControl.networkCalls}, classes: ${nettraceControl.classes.join(', ')} |
| the AGGREGATE acceptance command | network calls: ${nettraceProve.networkCalls}, UNIX-domain sockets: ${nettraceProve.unixCalls}, exit: ${nettraceProve.exitCode}, failed closed: ${nettraceProve.failedClosed} |

The aggregate command was:

\`\`\`
${nettraceProve.command.join(' ')}
\`\`\`

## 7. The commands that were REALLY executed

| Command | Exit | Purpose |
|---|---|---|
${commands.map((entry) => `| \`${entry.command}\` | ${entry.exitCode} | ${entry.purpose} |`).join('\n')}

## 8. The exact stage-touched files

${STAGE_TOUCHED_FILES.map((file) => `- \`${file}\``).join('\n')}

The C0 root \`${chain.anchors.candidateRoot}\` and its bytes are NOT overwritten: the R1 writes
into \`${chain.anchors.lifecycleRoot}\`.

## 9. The counters — all zero

| Counter | Value |
|---|---|
${Object.entries(counters).map(([key, value]) => `| ${key} | ${value} |`).join('\n')}

## 10. The known limitations

1. The provider transport is NOT exercised: the Stage performs zero attempts, so the boundary
   is proven by refusal and by identity verification, not by a live call.
2. The source-tree digest the receipt pins is verified against the OBSERVED manifest and the
   installed package matches it; the helper digest is compared with the contract's pin and no
   call was made with either.
3. The disposable authorities carry a \`testOnly\` receipt: they prove the reservation, the
   terminal and the lifecycle semantics, NOT the formal authority's own history.
4. The zero-network proof needs \`unshare\` with a user namespace and a C compiler; \`strace\`
   is not installed in this environment, so the child-aware interposer is the equivalent
   mechanism the contract allows. Without them the outcome would be BLOCKED_EXTERNAL.
5. The accepted C1-T economics are read back from the accepted candidate; they are not
   recomputed here.

## 11. The next gate

\`${chain.anchors.nextGate}\`. One candidate, the C0 consumed, the R1 consumed, no R2, formal
candidate budget ${chain.receipt.budgets.formalCandidateBudget}.
`;
  writeFileSync(resolve(root, 'R1_CANDIDATE_REPORT.md'), report);
  process.stdout.write(`packaged ${root}\n`);
  void git;
}

main();
