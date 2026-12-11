/**
 * The C1-T provider boundary L2A — the acceptance matrix (R1).
 *
 * Sixteen items of contract 115, each with ONE positive case and ONE falsifying negative
 * case, plus the eight R1 items that answer the findings of the C0 Codex review (119).
 *
 * The R1 items are the DECISIVE controls of 119:
 *
 *   R1-01  the terminal evidence is bound to its reservation (F1);
 *   R1-02  the authority lifecycle: the initial seal and the mutable ledger (F2);
 *   R1-03  the finite checkpoint lifecycle (F3);
 *   R1-04  the HTTP identity gate (F4);
 *   R1-05  the accepted lineage is physically hashed (F5);
 *   R1-06  the exact provider identity (F6);
 *   R1-07  the formal lineage fails closed (F7);
 *   R1-08  the policy boundary is generated, not sampled (F8);
 *   R1-09  the last unit is process-safe (F9);
 *   R1-10  the zero-network proof fails closed and detects the controls (F10);
 *
 * Nothing here reaches the network, nothing here opens the production database and nothing
 * here writes into the FORMAL authority.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  BoundedFactAdapter, C1T_SHADOW_AUTHORITATIVE_ARTIFACTS, OperationalShadowStore,
  ProductionBoundaryGuard, StoreAttemptAuthority, assertAuthorityDatabaseIdentity,
  assertNoGlobalPrisma, baostockParametersAllowed, decodeRecordDigest, economicHash,
  evaluateHttpBoundary, parseCsvLine, parseRecordCsv, sha256, verifyDistributionTree,
  verifyProviderAuthorizationChain, verifyProviderIdentity,
  type NetworkAttempt,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.js';
import { readL2ACheckpointAnchors } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/provider-authorization.js';
import { assertPinnedPythonIdentity } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/fact-adapter.js';
import { DLV3_REPO_ROOT } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/paths.js';
import {
  assertMutableAuthorityLedger, isInitialSeal, observeAuthorityFile,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/authority-lifecycle.js';
import {
  baostockProjection, disposableAuthority, disposableDistribution, formalAuthorityPinned,
  formalLikeAuthority, l2aStart, mutateFile, observationFor, openFormalAuthority, plantSymlink,
  removeDisposable,
} from './dlv3-c1t-provider-boundary-fixtures.js';

export interface L2AItem {
  readonly id: string;
  readonly invariant: string;
  readonly positive: () => void | Promise<void>;
  readonly negative: () => void | Promise<void>;
}

/**
 * Run the netguard and READ ITS REPORT, even when the guard itself exits nonzero.
 *
 * The guard fails closed by exiting nonzero: that is the expected behaviour of the
 * negative controls, not a test failure.
 */
function runNetguard(args: string[]): { exitCode: number; report: Record<string, unknown> } {
  const script = resolve(import.meta.dirname, 'dlv3-c1t-provider-boundary-netguard.ts');
  try {
    const stdout = execFileSync(process.execPath, [
      resolve(import.meta.dirname, '../../../node_modules/tsx/dist/cli.mjs'), script, ...args,
    ], { encoding: 'utf8' });
    return { exitCode: 0, report: JSON.parse(stdout.trim()) as Record<string, unknown> };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string };
    const stdout = String(failure.stdout ?? '').trim();
    try {
      return { exitCode: failure.status ?? 1, report: JSON.parse(stdout) as Record<string, unknown> };
    } catch {
      return { exitCode: failure.status ?? 1, report: { error: stdout.slice(0, 400) } };
    }
  }
}

/** The interpreter identity, as the contract pins it. */
function interpreterIdentity(): { path: string; realpath: string; sha256: string; bytes: number } {
  const identity = assertPinnedPythonIdentity();
  return { path: identity.path, realpath: identity.realpath, sha256: identity.sha256, bytes: identity.bytes };
}

/** The digest of a file. */
const digestOf = (path: string): string => sha256(readFileSync(path, 'utf8'));

/** A terminal with the exact closed schema. */
function closedTerminal(sequence: number, overrides: Partial<NetworkAttempt> = {}): NetworkAttempt {
  return {
    sequence,
    transport: 'baostock',
    provider: 'baostock',
    method: 'query_trade_dates',
    url: 'tcp://public-api.baostock.com:10030',
    query: { parameters: { start_date: '2026-10-01', end_date: '2026-11-02' }, retry: 0 },
    status: 200,
    redirectChain: [],
    responseHeadersSha256: null,
    rawBytesSha256: 'a'.repeat(64),
    byteLength: 0,
    connections: 1,
    terminal: 'ok',
    reason: null,
    ...overrides,
  };
}

/** The HTTP positive class of the frozen receipt. */
const HTTP_INSIDE_QUERY = { indexCode: ['H00300'], startDate: '20261001', endDate: '20261030' };

export const L2A_ITEMS: L2AItem[] = [
  {
    id: 'L2A-01',
    invariant: 'the checkpoint pins the contract, the receipt, the activation, the owner and the attempt',
    positive: () => {
      const chain = verifyProviderAuthorizationChain();
      assert.equal(chain.anchors.stageId, 'C1T-PROVIDER-BOUNDARY-L2A');
      assert.equal(chain.anchors.attempt, 'R1');
      assert.equal(chain.anchors.owner, 'ClaudeCode');
      assert.equal(chain.anchors.implementationAuthorized, true);
      assert.equal(chain.receiptSha256, chain.anchors.providerAuthorizationReceipt.sha256);
      assert.equal(chain.activationSha256, chain.anchors.budgetActivationRecord.sha256);
      assert.equal(chain.observationSha256, chain.anchors.providerObservation.sha256);
      assert.equal(chain.contractSha256, chain.anchors.contract.sha256);
      const derivation = JSON.parse(chain.activation.derivationCanonicalJson) as Record<string, unknown>;
      assert.equal(sha256(chain.activation.derivationCanonicalJson), chain.budgetAuthorityId);
      assert.equal(derivation['authorizationReceiptSha256'], chain.receiptSha256);
    },
    negative: () => {
      const chain = verifyProviderAuthorizationChain();
      // A CALLER-SELECTED receipt path is not authority: the chain reads the checkpoint's
      // path, and a forged receipt beside it is never consulted.
      const forged = resolve(DLV3_REPO_ROOT, chain.anchors.candidateRoot, 'l2a-forged-receipt.json');
      writeFileSync(forged, JSON.stringify({ ...chain.receipt, authorizedBy: 'someone-else' }));
      const again = verifyProviderAuthorizationChain();
      assert.equal(again.receiptSha256, chain.receiptSha256);
      // A SELF-SIGNED receipt does not match the checkpoint's pin.
      writeFileSync(forged, JSON.stringify({ ...chain.receipt, budget: { ...chain.receipt.budget, total: 999999 } }));
      assert.notEqual(digestOf(forged), chain.anchors.providerAuthorizationReceipt.sha256);
      rmSync(forged, { force: true });
    },
  },
  {
    id: 'L2A-02',
    invariant: 'the artifacts 108 to 121 and the accepted candidate remain byte-identical',
    positive: () => {
      const chain = verifyProviderAuthorizationChain();
      for (const [key, artifact] of Object.entries(C1T_SHADOW_AUTHORITATIVE_ARTIFACTS)) {
        if (key === 'currentCheckpoint') continue;
        assert.ok(artifact.sha256.length === 64, `the artifact ${key} carries no pinned digest`);
      }
      // The accepted lineage is physically hashed, item by item.
      assert.equal(chain.acceptedLineage['originalAuthorization110Sha256'], chain.receipt.acceptedLineage.originalAuthorization110Sha256);
      assert.equal(chain.acceptedLineage['acceptance114Sha256'], chain.receipt.acceptedLineage.acceptance114Sha256);
      assert.equal(chain.acceptedLineage['acceptedCandidateSealSha256'], chain.receipt.acceptedLineage.acceptedCandidateSealSha256);
      assert.equal(chain.acceptedLineage['acceptedNetworkAttemptEvidenceSha256'], chain.receipt.acceptedLineage.acceptedNetworkAttemptEvidenceSha256);
    },
    negative: () => {
      // A drifted OBSERVATION fails the byte audit: the expectation is never regenerated
      // from the tree under test.
      const chain = verifyProviderAuthorizationChain();
      const distribution = disposableDistribution('l2a-drift-');
      try {
        const files = chain.observation.files.map((file) => ({ ...file }));
        files[0] = { ...files[0]!, sha256: 'f'.repeat(64) };
        const report = verifyDistributionTree(
          { packageRoot: distribution.packageRoot, distInfoRoot: distribution.distInfoRoot, installationRoot: distribution.installationRoot },
          { ...chain.observation, files }, chain.providerIdentityExpectation,
        );
        assert.equal(report.ok, false);
        assert.ok(report.recordMismatches.length > 0);
      } finally { removeDisposable(distribution.root); }
    },
  },
  {
    id: 'L2A-03',
    invariant: 'the RECORD algorithm and the exact 53-file set verify mechanically',
    positive: () => {
      const chain = verifyProviderAuthorizationChain();
      const helperPath = resolve(DLV3_REPO_ROOT, 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-baostock.py');
      const report = verifyProviderIdentity(
        chain.observation, chain.providerIdentityExpectation, interpreterIdentity(), digestOf(helperPath),
      );
      assert.equal(report.ok, true, JSON.stringify(report.failures) + JSON.stringify(report.recordMismatches.slice(0, 5)));
      assert.equal(report.fileCount, 53);
      assert.equal(report.aggregateSha256, chain.providerIdentityExpectation.sourceTreeSha256);
      assert.ok(report.recordRows >= 53);
      // The CSV decoder accepts a quoted field and refuses a malformed digest.
      assert.deepEqual(parseCsvLine('a,"b,c",d'), ['a', 'b,c', 'd']);
      assert.deepEqual(parseCsvLine('a,"b""c",d'), ['a', 'b"c', 'd']);
      assert.equal(decodeRecordDigest(`sha256=${'A'.repeat(43)}`).length, 32);
    },
    negative: () => {
      const chain = verifyProviderAuthorizationChain();
      // 1. a BAD BASE64 digest is refused by the decoder itself.
      assert.throws(() => decodeRecordDigest('sha256=not-base64!!'), /C1T_SHADOW_NETWORK_IDENTITY_DRIFT/u);
      assert.throws(() => decodeRecordDigest('sha256=QUJD'), /C1T_SHADOW_NETWORK_IDENTITY_DRIFT/u);
      assert.throws(() => decodeRecordDigest('md5=QUJD'), /C1T_SHADOW_NETWORK_IDENTITY_DRIFT/u);
      // 2. a MUTATED file.
      const distribution = disposableDistribution('l2a-mutate-');
      try {
        const target = resolve(distribution.packageRoot, chain.observation.files[0]!.path);
        mutateFile(target, `${readFileSync(target, 'utf8')}\n# mutated\n`);
        const report = verifyDistributionTree(
          { packageRoot: distribution.packageRoot, distInfoRoot: distribution.distInfoRoot, installationRoot: distribution.installationRoot },
          observationFor(distribution), chain.providerIdentityExpectation,
        );
        assert.equal(report.ok, false);
      } finally { removeDisposable(distribution.root); }
      // 3. an EXTRA file.
      const extra = disposableDistribution('l2a-extra-');
      try {
        writeFileSync(resolve(extra.packageRoot, 'unexpected.py'), 'x = 1\n');
        const report = verifyDistributionTree(
          { packageRoot: extra.packageRoot, distInfoRoot: extra.distInfoRoot, installationRoot: extra.installationRoot },
          observationFor(extra), chain.providerIdentityExpectation,
        );
        assert.equal(report.ok, false);
        assert.ok(report.recordMismatches.some((entry) => entry.includes('extra_package_file')));
      } finally { removeDisposable(extra.root); }
      // 4. a MISSING file.
      const missing = disposableDistribution('l2a-missing-');
      try {
        rmSync(resolve(missing.packageRoot, chain.observation.files[1]!.path));
        const report = verifyDistributionTree(
          { packageRoot: missing.packageRoot, distInfoRoot: missing.distInfoRoot, installationRoot: missing.installationRoot },
          observationFor(missing), chain.providerIdentityExpectation,
        );
        assert.equal(report.ok, false);
        assert.ok(report.recordMismatches.some((entry) => entry.includes('missing_package_file')));
      } finally { removeDisposable(missing.root); }
      // 5. a SYMLINK.
      const linked = disposableDistribution('l2a-symlink-');
      try {
        plantSymlink(linked, chain.observation.files[0]!.path);
        const report = verifyDistributionTree(
          { packageRoot: linked.packageRoot, distInfoRoot: linked.distInfoRoot, installationRoot: linked.installationRoot },
          observationFor(linked), chain.providerIdentityExpectation,
        );
        assert.equal(report.ok, false);
        assert.ok(report.recordMismatches.some((entry) => entry.includes('symlink')));
      } finally { removeDisposable(linked.root); }
    },
  },
  {
    id: 'L2A-04',
    invariant: 'the metadata, the interpreter, the helper, the host and the port are exact',
    positive: () => {
      const chain = verifyProviderAuthorizationChain();
      const helperPath = resolve(DLV3_REPO_ROOT, 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-baostock.py');
      const report = verifyProviderIdentity(
        chain.observation, chain.providerIdentityExpectation, interpreterIdentity(), digestOf(helperPath),
      );
      assert.equal(report.ok, true);
      assert.equal(report.observedPythonSha256, chain.providerIdentityExpectation.pythonExecutableSha256);
      assert.equal(report.observedHelperSha256, chain.providerIdentityExpectation.helperSha256);
      // ALL FIVE dist-info digests are compared.
      assert.equal(report.distInfoChecked.length, 5);
    },
    negative: () => {
      const chain = verifyProviderAuthorizationChain();
      // The HOST drifts.
      const host = verifyProviderIdentity(
        { ...chain.observation, host: 'evil.example' }, chain.providerIdentityExpectation, interpreterIdentity(), null,
      );
      assert.equal(host.ok, false);
      assert.ok(host.failures.includes('host'));
      // The PORT drifts.
      const port = verifyProviderIdentity(
        { ...chain.observation, port: 443 }, chain.providerIdentityExpectation, interpreterIdentity(), null,
      );
      assert.equal(port.ok, false);
      assert.ok(port.failures.includes('port'));
      // The INTERPRETER drifts.
      const interpreter = verifyProviderIdentity(
        chain.observation, chain.providerIdentityExpectation,
        { ...interpreterIdentity(), sha256: 'e'.repeat(64) }, null,
      );
      assert.equal(interpreter.ok, false);
      assert.ok(interpreter.failures.includes('pythonExecutableSha256'));
      // The HELPER drifts: the digest is compared, never echoed.
      const helper = verifyProviderIdentity(
        chain.observation, chain.providerIdentityExpectation, interpreterIdentity(), 'd'.repeat(64),
      );
      assert.equal(helper.ok, false);
      assert.ok(helper.failures.includes('helperSha256'));
      // The METADATA digest drifts.
      const metadata = verifyProviderIdentity(
        chain.observation, { ...chain.providerIdentityExpectation, metadataSha256: 'd'.repeat(64) },
        interpreterIdentity(), null,
      );
      assert.equal(metadata.ok, false);
    },
  },
  {
    id: 'L2A-05',
    invariant: 'the policy surface is unchanged and the Cartesian boundary is complete',
    positive: async () => {
      const boundary = cartesianBoundary();
      assert.ok(boundary.allowed >= 8);
      assert.ok(boundary.refused >= 18);
      // The HTTP INSIDE class really goes through the adapter's PRE-TRANSPORT path, with a
      // stub transport and zero sockets.
      const disposable = disposableAuthority({ prefix: 'l2a-http-' });
      try {
        const adapter = new BoundedFactAdapter({
          start: l2aStart(),
          attemptAuthority: disposable.authority,
          providerIdentityVerifier: () => identityReport(true),
          fetchImpl: (async () => new Response('{"rows":[]}', { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch,
        });
        const response = await adapter.fetchFact('csindex_official_public', HTTP_INSIDE_QUERY);
        assert.equal(response.status, 200);
        assert.equal(adapter.attempts.length, 1);
        assert.equal(adapter.attempts[0]!.terminal, 'ok');
        // The reservation carries the canonical projection.
        const reservation = disposable.store.get('SELECT request_json FROM network_attempt_reservations WHERE sequence = 1') as { request_json: string } | undefined;
        assert.ok(reservation);
        assert.equal(JSON.parse(String(reservation.request_json)).transport, 'http');
        assert.equal(JSON.parse(String(reservation.request_json)).method, 'GET');
      } finally { disposable.store.close(); removeDisposable(disposable.root); }
    },
    negative: async () => {
      const boundary = cartesianBoundary();
      assert.ok(boundary.classes.includes('unknown method'));
      assert.ok(boundary.classes.includes('extra parameter'));
      assert.ok(boundary.classes.includes('missing parameter'));
      assert.ok(boundary.classes.includes('date before the window'));
      assert.ok(boundary.classes.includes('malformed symbol'));
      assert.ok(boundary.classes.includes('wrong field list'));
      const disposable = disposableAuthority({ prefix: 'l2a-http-n-' });
      try {
        const adapter = new BoundedFactAdapter({
          start: l2aStart(),
          attemptAuthority: disposable.authority,
          providerIdentityVerifier: () => identityReport(true),
          fetchImpl: (async () => new Response('{"rows":[]}', { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch,
        });
        await assert.rejects(
          () => adapter.fetchFact('csindex_official_public', { ...HTTP_INSIDE_QUERY, extra: 'x' }),
          /C1T_SHADOW_NETWORK_PATH_REFUSED/u,
        );
        await assert.rejects(
          () => adapter.fetchFact('csindex_official_public', { indexCode: ['H00300'], startDate: '20261001' }),
          /C1T_SHADOW_NETWORK_PATH_REFUSED/u,
        );
        await assert.rejects(
          () => adapter.fetchFact('csindex_official_public', { ...HTTP_INSIDE_QUERY, indexCode: ['NOT_PINNED'] }),
          /C1T_SHADOW_NETWORK_PATH_REFUSED/u,
        );
        await assert.rejects(
          () => adapter.fetchFact('not_a_provider', HTTP_INSIDE_QUERY),
          /C1T_SHADOW_NETWORK_NOT_ALLOWED/u,
        );
        const redirected = new BoundedFactAdapter({
          start: l2aStart(),
          attemptAuthority: disposable.authority,
          providerIdentityVerifier: () => identityReport(true),
          fetchImpl: (async () => new Response('', { status: 302, headers: { location: 'https://elsewhere.example/x' } })) as unknown as typeof fetch,
        });
        await assert.rejects(
          () => redirected.fetchFact('csindex_official_public', HTTP_INSIDE_QUERY),
          /C1T_SHADOW_NETWORK_REDIRECT_REFUSED/u,
        );
        // The PURE evaluator classifies the redirect as its own class.
        const endpoint = { provider: 'csindex_official_public', scheme: 'https' as const, host: 'www.csindex.com.cn', path: '/csindex-home/perf/index-perf', method: 'GET' as const, query: { indexCode: ['H00300'], startDate: '20261001', endDate: '20261030' } };
        assert.equal(evaluateHttpBoundary(endpoint, HTTP_INSIDE_QUERY).allowed, true);
        assert.equal(evaluateHttpBoundary(endpoint, HTTP_INSIDE_QUERY, { redirectLocation: 'https://x' }).code, 'redirect');
        assert.equal(evaluateHttpBoundary(endpoint, { ...HTTP_INSIDE_QUERY, extra: 'x' }).code, 'query_extra_key');
      } finally { disposable.store.close(); removeDisposable(disposable.root); }
    },
  },
  {
    id: 'L2A-06',
    invariant: 'the formal authority path, id and inode are unique',
    positive: () => {
      const chain = verifyProviderAuthorizationChain();
      const formal = openFormalAuthority();
      try {
        assert.equal(formal.authorityId, chain.budgetAuthorityId);
        assert.equal(formal.authority.consumed, chain.receipt.budget.baselineConsumed);
        assert.equal(formal.authority.remaining, chain.receipt.budget.maximumRemaining);
        assert.equal(formal.identity['inode'], chain.authorityIdentity.inode);
        assert.equal(formal.sealed, true);
      } finally { formal.store.close(); }
    },
    negative: () => {
      const chain = verifyProviderAuthorizationChain();
      // A COPIED database has another inode: it is not the pinned authority.
      const copied = resolve(DLV3_REPO_ROOT, chain.anchors.lifecycleRoot, 'l2a-copied-authority.db');
      copyFileSync(chain.authorityDatabasePath, copied);
      try {
        const observed = observeAuthorityFile(copied);
        assert.notEqual(observed.inode, chain.authorityIdentity.inode);
        assert.throws(
          () => assertAuthorityDatabaseIdentity(
            copied, chain.anchors.budgetAuthorityIdentity, chain.activation.authorityDatabase,
          ),
          /C1T_SHADOW_START_NOT_VERIFIED/u,
        );
        // A SECOND database may not initialize itself as the formal authority.
        const second = resolve(DLV3_REPO_ROOT, chain.anchors.lifecycleRoot, 'l2a-second-authority.db');
        const secondStore = new OperationalShadowStore(second, l2aStart());
        try {
          assert.throws(
            () => new StoreAttemptAuthority(
              secondStore, chain.receipt.budget.total, chain.receipt.budget.baselineConsumed,
              chain.receiptSha256, formalAuthorityPinned(),
            ),
            /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
          );
        } finally { secondStore.close(); rmSync(second, { force: true }); }
      } finally { rmSync(copied, { force: true }); }
    },
  },
  {
    id: 'L2A-07',
    invariant: 'the baseline is imported once and the restart is durable',
    positive: () => {
      const first = openFormalAuthority();
      let consumed = 0;
      try { consumed = first.authority.consumed; } finally { first.store.close(); }
      const second = openFormalAuthority();
      try {
        assert.equal(second.authority.consumed, consumed);
        assert.equal(second.authority.consumed, 1);
      } finally { second.store.close(); }
    },
    negative: () => {
      const chain = verifyProviderAuthorizationChain();
      const pinned = formalAuthorityPinned();
      const store = new OperationalShadowStore(chain.authorityDatabasePath, l2aStart(), { createSchema: false, readOnly: true });
      try {
        assert.throws(
          () => new StoreAttemptAuthority(store, chain.receipt.budget.total, 2, chain.receiptSha256, pinned),
          /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
        );
        assert.throws(
          () => new StoreAttemptAuthority(store, 9999, chain.receipt.budget.baselineConsumed, chain.receiptSha256, pinned),
          /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
        );
      } finally { store.close(); }
    },
  },
  {
    id: 'L2A-08',
    invariant: 'the reservation is committed before the child or the socket',
    positive: () => {
      const disposable = disposableAuthority({ prefix: 'l2a-reserve-' });
      try {
        const reservation = disposable.authority.reserve(baostockProjection('query_trade_dates', { start_date: '2026-10-01', end_date: '2026-11-02' }));
        assert.ok(reservation.sequence > 0);
        assert.equal(disposable.authority.consumed, disposable.baselineConsumed + 1);
        const rows = disposable.store.get('SELECT COUNT(*) AS n FROM network_attempt_reservations') as { n: number };
        assert.equal(Number(rows.n), 1);
      } finally { disposable.store.close(); removeDisposable(disposable.root); }
    },
    negative: () => {
      const disposable = disposableAuthority({ prefix: 'l2a-reserve-n-' });
      try {
        assert.throws(
          () => disposable.authority.recordTerminal(99, closedTerminal(99)),
          /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
        );
        assert.equal(disposable.authority.consumed, disposable.baselineConsumed);
      } finally { disposable.store.close(); removeDisposable(disposable.root); }
    },
  },
  {
    id: 'L2A-09',
    invariant: 'the total never exceeds the authorized total',
    positive: () => {
      const disposable = disposableAuthority({ prefix: 'l2a-total-', total: 3 });
      try {
        const first = disposable.authority.reserve(baostockProjection('query_trade_dates', {}, 0));
        const second = disposable.authority.reserve(baostockProjection('query_trade_dates', {}, 1));
        const third = disposable.authority.reserve(baostockProjection('query_trade_dates', {}, 2));
        assert.deepEqual([first.sequence, second.sequence, third.sequence], [1, 2, 3]);
        assert.equal(disposable.authority.remaining, 0);
      } finally { disposable.store.close(); removeDisposable(disposable.root); }
    },
    negative: () => {
      const disposable = disposableAuthority({ prefix: 'l2a-total-n-', total: 2 });
      try {
        disposable.authority.reserve(baostockProjection('query_trade_dates', {}, 0));
        disposable.authority.reserve(baostockProjection('query_trade_dates', {}, 1));
        assert.throws(
          () => disposable.authority.reserve(baostockProjection('query_trade_dates', {}, 2)),
          /C1T_SHADOW_NETWORK_BUDGET_EXHAUSTED/u,
        );
        const rows = disposable.store.get('SELECT COUNT(*) AS n FROM network_attempt_reservations') as { n: number };
        assert.equal(Number(rows.n), 2);
      } finally { disposable.store.close(); removeDisposable(disposable.root); }
    },
  },
  {
    id: 'L2A-10',
    invariant: 'the production aliases and the global Prisma client stay closed',
    positive: () => {
      const start = l2aStart();
      const guard = new ProductionBoundaryGuard(start);
      guard.assertProductionUnchanged();
      guard.assertSidecarsAbsent();
      assertNoGlobalPrisma([]);
    },
    negative: () => {
      const start = l2aStart();
      const guard = new ProductionBoundaryGuard(start);
      assert.throws(() => guard.assertPathAllowed('prisma/dev.db'), /C1T_SHADOW_PATH_ALIAS/u);
      assert.throws(
        () => guard.assertPathAllowed('/MNT/C/WORKSPACE/FINANCIAL-ASSET-MANAGER/BACKEND/PRISMA/DEV.DB'),
        /C1T_SHADOW_PRODUCTION_BOUNDARY/u,
      );
      assert.throws(
        () => new OperationalShadowStore('/mnt/c/workspace/financial-asset-manager/backend/prisma/dev.db', start),
        /C1T_SHADOW_PRODUCTION_BOUNDARY/u,
      );
      assert.throws(
        () => assertNoGlobalPrisma([{ path: 'fake.ts', text: "import { prisma } from '../../../db/prisma.js';" }]),
        /C1T_SHADOW_GLOBAL_PRISMA_REFUSED/u,
      );
    },
  },
  {
    id: 'L2A-11',
    invariant: 'the accepted economics are unchanged',
    positive: () => {
      const accepted = JSON.parse(readFileSync(resolve(
        DLV3_REPO_ROOT,
        'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/C1T-SHADOW-L1-CODEX-FIX-20261101T032914Z/result.json',
      ), 'utf8')) as { dualRoot: { economicSha256: string; economicBytesEqual: boolean } };
      assert.equal(accepted.dualRoot.economicSha256, ACCEPTED_ECONOMIC_SHA256);
      assert.equal(accepted.dualRoot.economicBytesEqual, true);
    },
    negative: () => {
      const base = { navFen: 10_000_000, cashFen: 9_000_000, receivableFen: 0, marketValueFen: 1_000_000 };
      assert.notEqual(economicHash(base), economicHash({ ...base, navFen: 10_000_001 }));
    },
  },
  {
    id: 'L2A-12',
    invariant: 'the forbidden capabilities stay false',
    positive: () => {
      const chain = verifyProviderAuthorizationChain();
      const capabilities = chain.receipt.capabilities;
      assert.equal(capabilities.networkAllowed, false);
      assert.equal(capabilities.productionDatabaseAllowed, false);
      assert.equal(capabilities.productionServiceAllowed, false);
      assert.equal(capabilities.schedulerAllowed, false);
      assert.equal(capabilities.mcpAllowed, false);
      assert.equal(capabilities.brokerOrderAllowed, false);
      assert.equal(capabilities.capitalAllowed, false);
      assert.equal(capabilities.holdoutReuseAllowed, false);
      assert.equal(chain.anchors.realNetworkAllowed, false);
      assert.equal(chain.anchors.productionDatabaseAllowed, false);
    },
    negative: () => {
      const chain = verifyProviderAuthorizationChain();
      assert.equal(chain.anchors.r2Allowed, false);
      assert.equal(chain.anchors.formalCandidateBudget, 0);
      assert.equal(chain.receipt.budgets.r2Allowed, false);
      assert.equal(chain.receipt.budgets.formalCandidateBudget, 0);
    },
  },
  {
    id: 'L2A-13',
    invariant: 'the whole process tree makes zero network calls',
    positive: () => {
      const { report } = runNetguard(['--mode=prove', '--cmd=node', '--cmd=-e', '--cmd=process.exit(0)']);
      assert.equal(report['networkCalls'], 0);
      assert.equal(report['namespace'], true);
    },
    negative: () => {
      const { report } = runNetguard(['--mode=control']);
      assert.equal(report['detected'], true);
      assert.ok(Number(report['networkCalls']) > 0);
      // The DNS, the TCP, the socket and the UDP classes are all detected. The datagram may
      // travel through `sendmsg` or through `sendto`, depending on the runtime.
      const classes = report['classes'] as string[];
      assert.ok(classes.includes('getaddrinfo'));
      assert.ok(classes.includes('connect'));
      assert.ok(classes.includes('socket'));
      assert.ok(classes.includes('sendto') || classes.includes('sendmsg'));
    },
  },
  {
    id: 'L2A-14',
    invariant: 'the identity of the installed distribution is resolved from the pinned interpreter',
    positive: () => {
      const chain = verifyProviderAuthorizationChain();
      const helperSha256 = digestOf(resolve(DLV3_REPO_ROOT, 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-baostock.py'));
      const report = verifyProviderIdentity(
        chain.observation, chain.providerIdentityExpectation, interpreterIdentity(), helperSha256,
      );
      assert.equal(report.ok, true);
      // The resolved root is the REAL installation, not the observation's path.
      assert.equal(report.packageRoot, chain.observation.packageRoot);
      assert.equal(report.distInfoRoot, chain.observation.distInfoRoot);
    },
    negative: () => {
      const chain = verifyProviderAuthorizationChain();
      const helperSha256 = digestOf(resolve(DLV3_REPO_ROOT, 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-baostock.py'));
      // A CALLER observation with another root is IGNORED: the root comes from the
      // interpreter, not from the caller.
      const report = verifyProviderIdentity(
        { ...chain.observation, packageRoot: '/tmp/not-the-installation', distInfoRoot: '/tmp/not-the-installation' },
        chain.providerIdentityExpectation, interpreterIdentity(), helperSha256,
      );
      assert.equal(report.ok, true, 'the observation root is ignored, so the verification still passes');
      assert.notEqual(report.packageRoot, '/tmp/not-the-installation');
    },
  },
  {
    id: 'L2A-15',
    invariant: 'the candidate root and the authority database are the ones the checkpoint pins',
    positive: () => {
      const chain = verifyProviderAuthorizationChain();
      assert.equal(chain.anchors.candidateRoot, chain.receipt.candidateRoot);
      assert.equal(chain.anchors.budgetAuthorityDatabase, chain.receipt.budgetAuthorityDatabase);
      assert.equal(chain.anchors.lifecycleRoot, chain.anchors.r1CandidateRoot);
    },
    negative: () => {
      const chain = verifyProviderAuthorizationChain();
      // The additive reseal may deliberately make the current candidate and lifecycle
      // roots equal.  The invariant is that it is a NEW root and therefore cannot
      // overwrite the historical C0 candidate.
      assert.notEqual(chain.anchors.candidateRoot, chain.anchors.c0CandidateRoot);
      assert.notEqual(chain.anchors.r1CandidateRoot, chain.anchors.c0CandidateRoot);
    },
  },
  {
    id: 'L2A-16',
    invariant: 'the durable-budget regression of the accepted semantics still passes',
    positive: () => {
      const disposable = disposableAuthority({ prefix: 'l2a-budget-' });
      try {
        const reservation = disposable.authority.reserve(baostockProjection('query_trade_dates', { start_date: '2026-10-01', end_date: '2026-11-02' }, 0));
        disposable.authority.recordTerminal(reservation.sequence, closedTerminal(reservation.sequence));
        const rows = disposable.store.get('SELECT COUNT(*) AS n FROM network_attempt_terminals') as { n: number };
        assert.equal(Number(rows.n), 1);
      } finally { disposable.store.close(); removeDisposable(disposable.root); }
    },
    negative: () => {
      const disposable = disposableAuthority({ prefix: 'l2a-budget-n-' });
      try {
        const reservation = disposable.authority.reserve(baostockProjection('query_trade_dates', {}, 0));
        // A terminal that is NOT the reserved request is refused and writes NOTHING.
        assert.throws(
          () => disposable.authority.recordTerminal(reservation.sequence, closedTerminal(reservation.sequence, { method: 'query_not_pinned' })),
          /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
        );
        const rows = disposable.store.get('SELECT COUNT(*) AS n FROM network_attempt_terminals') as { n: number };
        assert.equal(Number(rows.n), 0);
      } finally { disposable.store.close(); removeDisposable(disposable.root); }
    },
  },

  // ---- the R1 items: the decisive controls of the C0 Codex review (119)
  {
    id: 'R1-01',
    invariant: 'the terminal evidence is bound to its reservation (F1)',
    positive: () => {
      const disposable = disposableAuthority({ prefix: 'r1-01-' });
      try {
        const reservation = disposable.authority.reserve(baostockProjection('query_trade_dates', { start_date: '2026-10-01', end_date: '2026-11-02' }, 0));
        disposable.authority.recordTerminal(reservation.sequence, closedTerminal(reservation.sequence));
        // The byte-identical replay is accepted.
        disposable.authority.recordTerminal(reservation.sequence, closedTerminal(reservation.sequence));
        const rows = disposable.store.get('SELECT COUNT(*) AS n FROM network_attempt_terminals') as { n: number };
        assert.equal(Number(rows.n), 1);
      } finally { disposable.store.close(); removeDisposable(disposable.root); }
    },
    negative: () => {
      const disposable = disposableAuthority({ prefix: 'r1-01n-' });
      try {
        const reservation = disposable.authority.reserve(baostockProjection('query_trade_dates', { start_date: '2026-10-01' }, 0));
        // Codex's control: a terminal for ANOTHER sequence, provider, method, URL and query
        // must be refused, and it must write NOTHING.
        for (const forged of [
          closedTerminal(999, { sequence: 999 }),
          closedTerminal(reservation.sequence, { provider: 'other-provider' }),
          closedTerminal(reservation.sequence, { method: 'query_other' }),
          closedTerminal(reservation.sequence, { url: 'tcp://evil.example:10030' }),
          closedTerminal(reservation.sequence, { query: { parameters: { start_date: '2020-01-01' }, retry: 0 } }),
          closedTerminal(reservation.sequence, { transport: 'http' }),
        ]) {
          assert.throws(
            () => disposable.authority.recordTerminal(reservation.sequence, forged),
            /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
          );
        }
        const rows = disposable.store.get('SELECT COUNT(*) AS n FROM network_attempt_terminals') as { n: number };
        assert.equal(Number(rows.n), 0, 'a forged terminal must write NOTHING');
        // The closed schema: the runtime types of every field.
        assert.throws(
          () => disposable.authority.recordTerminal(reservation.sequence, { ...closedTerminal(reservation.sequence), redirectChain: [1] } as never),
          /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
        );
        assert.throws(
          () => disposable.authority.recordTerminal(reservation.sequence, { ...closedTerminal(reservation.sequence), status: 'ok' } as never),
          /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
        );
        assert.throws(
          () => disposable.authority.recordTerminal(reservation.sequence, { ...closedTerminal(reservation.sequence), reason: 42 } as never),
          /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
        );
        assert.throws(
          () => disposable.authority.recordTerminal(reservation.sequence, { ...closedTerminal(reservation.sequence), query: { authorization: 'Bearer x' } } as never),
          /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
        );
        assert.throws(
          () => disposable.authority.recordTerminal(reservation.sequence, { ...closedTerminal(reservation.sequence), rawBytesSha256: 'NOTHEX' } as never),
          /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
        );
      } finally { disposable.store.close(); removeDisposable(disposable.root); }
    },
  },
  {
    id: 'R1-02',
    invariant: 'the authority lifecycle follows addendum 120 §1 (F2)',
    positive: () => {
      const formal = formalLikeAuthority({ prefix: 'r1-02-', total: 3200, baselineConsumed: 1 });
      try {
        // The activation-time seal holds.
        assert.equal(isInitialSeal(formal.databasePath, formal.seal), true);
        const before = observeAuthorityFile(formal.databasePath);
        // The first append mutates the authority: the write lands in the WAL and the SEALED
        // state is gone. The MAIN digest is never promoted to the mutable one.
        const reservation = formal.authority.reserve(baostockProjection('query_trade_dates', {}, 0));
        assert.ok(reservation.sequence > formal.baselineConsumed);
        const after = observeAuthorityFile(formal.databasePath);
        assert.equal(after.wal, 'present', 'the authority writes through its WAL');
        // The seal no longer holds: the authority has APPENDED, so it is MUTABLE now.
        assert.equal(isInitialSeal(formal.databasePath, formal.seal, 1), false);
        // The sealed digest is still the sealed one: it was never rewritten.
        assert.equal(formal.seal.sha256, before.sha256);
        formal.close();
        // The close/reopen on the SAME device and inode retains the reservation.
        const reopened = formal.reopen();
        try {
          assert.equal(reopened.ledger.mode, 'mutable');
          assert.equal(reopened.ledger.device, formal.seal.device);
          assert.equal(reopened.ledger.inode, formal.seal.inode);
          assert.equal(reopened.ledger.reservations, 1);
          assert.equal(reopened.ledger.consumed, formal.baselineConsumed + 1);
          assert.equal(reopened.ledger.remaining, formal.total - formal.baselineConsumed - 1);
          assert.equal(reopened.ledger.integrityOk, true);
          assert.equal(reopened.ledger.appendOnlyOk, true);
        } finally { reopened.store.close(); }
      } finally { removeDisposable(formal.root); }
    },
    negative: () => {
      const formal = formalLikeAuthority({ prefix: 'r1-02n-', total: 3200, baselineConsumed: 1 });
      try {
        // A HARDLINK alias of the same inode is not the formal authority.
        const alias = resolve(formal.root, 'authority-alias.db');
        copyFileSync(formal.databasePath, alias);
        const linked = resolve(formal.root, 'authority-hardlink.db');
        try {
          linkSync(formal.databasePath, linked);
          const observed = observeAuthorityFile(linked);
          assert.equal(observed.inode, formal.seal.inode, 'a hardlink shares the inode');
          assert.ok(observed.nlink > 1);
          const reopened = new OperationalShadowStore(linked, l2aStart(), { createSchema: false, readOnly: true });
          try {
            assert.throws(
              () => assertMutableAuthorityLedger(reopened, formal.seal, formal.pinned),
              /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
            );
          } finally { reopened.close(); }
        } finally { rmSync(linked, { force: true }); rmSync(alias, { force: true }); }

        // A MISSING lineage column refuses, and the database is never completed.
        const broken = formalLikeAuthority({ prefix: 'r1-02m-', total: 3200, baselineConsumed: 1 });
        try {
          broken.store.run('ALTER TABLE network_attempt_authority DROP COLUMN authorization_receipt_sha256');
          broken.close();
          const reopened = new OperationalShadowStore(broken.databasePath, l2aStart(), { createSchema: false, readOnly: true });
          try {
            assert.throws(
              () => assertMutableAuthorityLedger(reopened, broken.seal, broken.pinned),
              /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
            );
            // The database was NOT completed: the column is still absent.
            const columns = (reopened.all('PRAGMA table_info(network_attempt_authority)') as unknown as Array<{ name: string }>)
              .map((column) => column.name);
            assert.ok(!columns.includes('authorization_receipt_sha256'));
          } finally { reopened.close(); }
        } finally { removeDisposable(broken.root); }
      } finally { removeDisposable(formal.root); }
    },
  },
  {
    id: 'R1-03',
    invariant: 'the checkpoint lifecycle is finite and coupled to the attempt and the budgets (F3)',
    positive: () => {
      const text = readFileSync(resolve(DLV3_REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/CURRENT_STAGE_CHECKPOINT.md'), 'utf8');
      // Every state the addendum names is accepted.
      for (const status of [
        'C1T_PROVIDER_BOUNDARY_L2A_C0_IMPLEMENTING',
        'C1T_PROVIDER_BOUNDARY_L2A_C0_REVIEW',
        'C1T_PROVIDER_BOUNDARY_L2A_R1_IMPLEMENTING',
        'C1T_PROVIDER_BOUNDARY_L2A_R1_FINAL_REVIEW',
      ]) {
        const attempt = status.includes('_R1_') ? 'R1' : 'C0';
        const r1Remaining = attempt === 'C0' ? 1 : 0;
        const mutated = text
          .replace(/^status:\s*\S+$/mu, `status: ${status}`)
          .replace(/^  attempt: \S+$/mu, `  attempt: ${attempt}`)
          .replace(/^  r1BudgetRemaining: \S+$/mu, `  r1BudgetRemaining: ${r1Remaining}`)
          .replace(/^  c0BudgetRemaining: \S+$/mu, '  c0BudgetRemaining: 0');
        const anchors = readL2ACheckpointAnchorsFor({ text: mutated });
        assert.equal(anchors.status, status);
        assert.equal(anchors.attempt, attempt);
        assert.equal(anchors.r1BudgetRemaining, r1Remaining);
      }
      // The accepted state is valid only with the physically present, hash-pinned final
      // acceptance artifact required by addendum 120.
      const acceptance = resolve(DLV3_REPO_ROOT, readL2ACheckpointAnchorsFor({ text }).r1CandidateRoot, 'accepted-state-fixture.md');
      writeFileSync(acceptance, 'accepted-state-fixture\n');
      try {
        const relativeAcceptance = acceptance.slice(DLV3_REPO_ROOT.length + 1);
        const accepted = text
          .replace(/^status:\s*\S+$/mu, 'status: C1T_PROVIDER_BOUNDARY_L2A_DEVELOPMENT_ACCEPTED')
          .replace(/^  attempt: \S+$/mu, '  attempt: R1')
          .replace(/^  r1BudgetRemaining: \S+$/mu, '  r1BudgetRemaining: 0')
          .replace(/^  c0BudgetRemaining: \S+$/mu, '  c0BudgetRemaining: 0')
          .replace(
            /^  r1CandidateReportSha256: .*$/mu,
            (line) => `${line}\n  c1tProviderBoundaryL2AAcceptanceArtifact: ${relativeAcceptance}\n  c1tProviderBoundaryL2AAcceptanceSha256: ${digestOf(acceptance)}`,
          );
        const chain = verifyProviderAuthorizationChain({ text: accepted });
        assert.equal(chain.anchors.status, 'C1T_PROVIDER_BOUNDARY_L2A_DEVELOPMENT_ACCEPTED');
      } finally { rmSync(acceptance, { force: true }); }
    },
    negative: () => {
      const text = readFileSync(resolve(DLV3_REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/CURRENT_STAGE_CHECKPOINT.md'), 'utf8');
      // An UNKNOWN state refuses.
      assert.throws(
        () => readL2ACheckpointAnchorsFor({ text: text.replace(/^status:\s*\S+$/mu, 'status: C1T_PROVIDER_BOUNDARY_L2A_SOMETHING_ELSE') }),
        /C1T_SHADOW_START_NOT_VERIFIED/u,
      );
      // An EARLIER awaiting-dispatch state refuses.
      assert.throws(
        () => readL2ACheckpointAnchorsFor({ text: text.replace(/^status:\s*\S+$/mu, 'status: C1T_PROVIDER_BOUNDARY_L2A_C0_AUTHORIZED_AWAITING_CLAUDECODE') }),
        /C1T_SHADOW_START_NOT_VERIFIED/u,
      );
      // A MISMATCHED attempt refuses.
      assert.throws(
        () => readL2ACheckpointAnchorsFor({ text: text.replace(/^  attempt: R1$/mu, '  attempt: C0') }),
        /C1T_SHADOW_START_NOT_VERIFIED/u,
      );
      // A MISMATCHED owner refuses.
      assert.throws(
        () => readL2ACheckpointAnchorsFor({ text: text.replace(/^  owner: ClaudeCode$/mu, '  owner: Codex') }),
        /C1T_SHADOW_START_NOT_VERIFIED/u,
      );
      // A CAPABILITY-BEARING state refuses.
      assert.throws(
        () => readL2ACheckpointAnchorsFor({ text: text.replace(/^  realNetworkAllowed: false$/mu, '  realNetworkAllowed: true') }),
        /C1T_SHADOW_START_NOT_VERIFIED/u,
      );
    },
  },
  {
    id: 'R1-04',
    invariant: 'the HTTP path is gated by the provider identity (F4)',
    positive: async () => {
      const disposable = disposableAuthority({ prefix: 'r1-04-' });
      try {
        let fetchCalls = 0;
        const adapter = new BoundedFactAdapter({
          start: l2aStart(),
          attemptAuthority: disposable.authority,
          providerIdentityVerifier: () => identityReport(true),
          fetchImpl: (async () => { fetchCalls += 1; return new Response('{}', { status: 200 }); }) as unknown as typeof fetch,
        });
        await adapter.fetchFact('csindex_official_public', HTTP_INSIDE_QUERY);
        assert.equal(fetchCalls, 1);
        assert.equal(disposable.authority.consumed, disposable.baselineConsumed + 1);
      } finally { disposable.store.close(); removeDisposable(disposable.root); }
    },
    negative: async () => {
      const disposable = disposableAuthority({ prefix: 'r1-04n-' });
      try {
        let fetchCalls = 0;
        const adapter = new BoundedFactAdapter({
          start: l2aStart(),
          attemptAuthority: disposable.authority,
          providerIdentityVerifier: () => identityReport(false),
          fetchImpl: (async () => { fetchCalls += 1; return new Response('{}', { status: 200 }); }) as unknown as typeof fetch,
        });
        await assert.rejects(
          () => adapter.fetchFact('csindex_official_public', HTTP_INSIDE_QUERY),
          /C1T_SHADOW_NETWORK_IDENTITY_DRIFT/u,
        );
        assert.equal(fetchCalls, 0, 'the transport must not be reached');
        assert.equal(disposable.authority.consumed, disposable.baselineConsumed, 'no reservation may be consumed');
        const rows = disposable.store.get('SELECT COUNT(*) AS n FROM network_attempt_reservations') as { n: number };
        assert.equal(Number(rows.n), 0);
        // The BaoStock path is gated the same way.
        assert.throws(
          () => adapter.queryBaostock('query_trade_dates', { start_date: '2026-10-01', end_date: '2026-11-02' }),
          /C1T_SHADOW_NETWORK_IDENTITY_DRIFT/u,
        );
        assert.equal(disposable.authority.consumed, disposable.baselineConsumed);
      } finally { disposable.store.close(); removeDisposable(disposable.root); }
    },
  },
  {
    id: 'R1-05',
    invariant: 'the accepted lineage is physically hashed (F5)',
    positive: () => {
      const chain = verifyProviderAuthorizationChain();
      for (const [key, digest] of Object.entries(chain.acceptedLineage)) {
        assert.ok(key.length > 0);
        assert.match(digest, /^[0-9a-f]{64}$/u);
      }
      assert.equal(Object.keys(chain.acceptedLineage).length, 4);
    },
    negative: () => {
      // A one-field drift in the receipt refuses BEFORE any database open or network call.
      const chain = verifyProviderAuthorizationChain();
      const drifted = {
        ...chain.receipt,
        acceptedLineage: { ...chain.receipt.acceptedLineage, acceptance114Sha256: 'd'.repeat(64) },
      };
      const forged = resolve(DLV3_REPO_ROOT, chain.anchors.candidateRoot, 'l2a-drifted-receipt.json');
      writeFileSync(forged, JSON.stringify(drifted));
      try {
        // The chain never reads the caller's receipt: it reads the checkpoint's path, so the
        // drift is only observable when the CHECKPOINT pins a different receipt.
        const text = readFileSync(resolve(DLV3_REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/CURRENT_STAGE_CHECKPOINT.md'), 'utf8');
        const relativeForged = forged.slice(DLV3_REPO_ROOT.length + 1);
        const mutated = text
          .replace(/^  providerAuthorizationReceipt: .*$/mu, `  providerAuthorizationReceipt: ${relativeForged}`)
          .replace(/^  providerAuthorizationReceiptSha256: .*$/mu, `  providerAuthorizationReceiptSha256: ${digestOf(forged)}`);
        assert.throws(
          () => verifyProviderAuthorizationChain({ text: mutated }),
          /C1T_SHADOW_START_NOT_VERIFIED/u,
        );
      } finally { rmSync(forged, { force: true }); }
    },
  },
  {
    id: 'R1-06',
    invariant: 'the exact provider identity binds every dist-info digest and the helper (F6)',
    positive: () => {
      const chain = verifyProviderAuthorizationChain();
      assert.equal(Object.keys(chain.providerIdentityExpectation.distInfoHashes).length, 5);
      assert.match(chain.providerIdentityExpectation.helperSha256, /^[0-9a-f]{64}$/u);
      const report = verifyProviderIdentity(
        chain.observation, chain.providerIdentityExpectation, interpreterIdentity(),
        chain.providerIdentityExpectation.helperSha256,
      );
      assert.equal(report.ok, true);
      assert.equal(report.distInfoChecked.length, 5);
    },
    negative: () => {
      const chain = verifyProviderAuthorizationChain();
      // The INSTALLER digest drifts.
      const installer = verifyProviderIdentity(
        chain.observation,
        { ...chain.providerIdentityExpectation, distInfoHashes: { ...chain.providerIdentityExpectation.distInfoHashes, INSTALLER: '0'.repeat(64) } },
        interpreterIdentity(), null,
      );
      assert.equal(installer.ok, false);
      assert.ok(installer.failures.some((entry) => entry.startsWith('dist_info_digest')));
      // The top_level.txt digest drifts.
      const topLevel = verifyProviderIdentity(
        chain.observation,
        { ...chain.providerIdentityExpectation, distInfoHashes: { ...chain.providerIdentityExpectation.distInfoHashes, 'top_level.txt': '0'.repeat(64) } },
        interpreterIdentity(), null,
      );
      assert.equal(topLevel.ok, false);
      const missingHelper = verifyProviderIdentity(
        chain.observation, chain.providerIdentityExpectation, interpreterIdentity(), null,
      );
      assert.equal(missingHelper.ok, false);
      assert.ok(missingHelper.failures.includes('helperSha256'));
      // The RECORD is parsed as CSV: a quoted path with a separator is one field.
      const rows = parseRecordCsv('a.py,sha256=AAAA,1\n"b,c.py",sha256=BBBB,2\n');
      assert.equal(rows.length, 2);
      assert.deepEqual(rows[1], ['b,c.py', 'sha256=BBBB', '2']);
    },
  },
  {
    id: 'R1-07',
    invariant: 'the formal lineage fails closed (F7)',
    positive: () => {
      const chain = verifyProviderAuthorizationChain();
      const store = new OperationalShadowStore(chain.authorityDatabasePath, l2aStart(), { createSchema: false, readOnly: true });
      try {
        // The lineage columns are MANDATORY and exact: the authority binds.
        const authority = new StoreAttemptAuthority(
          store, chain.receipt.budget.total, chain.receipt.budget.baselineConsumed, chain.receiptSha256, formalAuthorityPinned(),
        );
        assert.equal(authority.authorityId, chain.budgetAuthorityId);
      } finally { store.close(); }
    },
    negative: () => {
      // A lineage column that is REMOVED refuses: the check is not "only if it exists".
      const missing = formalLikeAuthority({ prefix: 'r1-07-' });
      try {
        missing.store.run('ALTER TABLE network_attempt_authority DROP COLUMN baseline_evidence_sha256');
        missing.close();
        const reopened = new OperationalShadowStore(missing.databasePath, l2aStart(), { createSchema: false, readOnly: true });
        try {
          assert.throws(
            () => new StoreAttemptAuthority(
              reopened, missing.total, missing.baselineConsumed, missing.receiptSha256, missing.pinned,
            ),
            /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
          );
        } finally { reopened.close(); }
      } finally { removeDisposable(missing.root); }
      // A MUTATED lineage value refuses.
      const mutated = formalLikeAuthority({ prefix: 'r1-07m-' });
      try {
        mutated.store.run('UPDATE network_attempt_authority SET baseline_evidence_sha256 = ? WHERE singleton = 1', 'tampered');
        mutated.close();
        const reopened = new OperationalShadowStore(mutated.databasePath, l2aStart(), { createSchema: false, readOnly: true });
        try {
          assert.throws(
            () => new StoreAttemptAuthority(
              reopened, mutated.total, mutated.baselineConsumed, mutated.receiptSha256, mutated.pinned,
            ),
            /C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED/u,
          );
        } finally { reopened.close(); }
      } finally { removeDisposable(mutated.root); }
    },
  },
  {
    id: 'R1-08',
    invariant: 'the policy boundary is generated, not sampled (F8)',
    positive: () => {
      const boundary = cartesianBoundary();
      // The generation is exhaustive over the pinned receipt: every method appears.
      assert.ok(boundary.methods.includes('query_history_k_data_plus'));
      assert.ok(boundary.methods.includes('query_hs300_stocks'));
      assert.ok(boundary.methods.includes('query_trade_dates'));
      assert.ok(boundary.methods.includes('query_stock_basic'));
      assert.ok(boundary.methods.includes('query_stock_industry'));
      assert.ok(boundary.methods.includes('login'));
      assert.ok(boundary.methods.includes('logout'));
      // Every HTTP class of the pinned endpoint is covered.
      for (const code of ['scheme', 'host', 'path', 'method', 'query_extra_key', 'query_missing_key', 'query_unknown_value', 'redirect']) {
        assert.ok(boundary.httpClasses.includes(code), `the HTTP class ${code} is not covered`);
      }
    },
    negative: () => {
      const boundary = cartesianBoundary();
      assert.ok(boundary.httpClasses.includes('scheme'));
      assert.ok(boundary.httpClasses.includes('host'));
      assert.ok(boundary.httpClasses.includes('path'));
      assert.ok(boundary.httpClasses.includes('method'));
      assert.ok(boundary.httpClasses.includes('redirect'));
      assert.ok(boundary.classes.length >= 18);
    },
  },
  {
    id: 'R1-09',
    invariant: 'the last unit is process-safe (F9)',
    positive: async () => {
      const formal = formalLikeAuthority({ prefix: 'r1-09-', total: 1, baselineConsumed: 0 });
      try {
        const results = await raceForTheLastUnit(formal.identityFile);
        const reserved = results.filter((entry) => entry.status === 'reserved');
        const exhausted = results.filter((entry) => entry.status === 'exhausted');
        assert.equal(reserved.length, 1, 'exactly ONE process may commit the last unit');
        assert.equal(exhausted.length, 1, 'the other process must observe the exhausted budget');
        assert.notEqual(reserved[0]!.pid, exhausted[0]!.pid, 'the two racers must be two PROCESSES');
        // The total is never exceeded.
        const rows = formal.store.get('SELECT COUNT(*) AS n FROM network_attempt_reservations') as { n: number };
        assert.equal(Number(rows.n), 1);
        // The restart sees the same result.
        formal.close();
        const reopened = formal.reopen();
        try {
          assert.equal(reopened.ledger.reservations, 1);
          assert.equal(reopened.ledger.consumed, 1);
          assert.equal(reopened.ledger.remaining, 0);
        } finally { reopened.store.close(); }
      } finally { removeDisposable(formal.root); }
    },
    negative: async () => {
      const formal = formalLikeAuthority({ prefix: 'r1-09n-', total: 1, baselineConsumed: 0 });
      try {
        const results = await raceForTheLastUnit(formal.identityFile);
        assert.equal(results.filter((entry) => entry.status === 'reserved').length, 1);
        assert.equal(results.filter((entry) => entry.status === 'exhausted').length, 1);
        // A THIRD attempt is refused: the unit is gone.
        const worker = resolve(import.meta.dirname, 'dlv3-c1t-provider-boundary-worker.ts');
        const stdout = execFileSync(process.execPath, [
          resolve(import.meta.dirname, '../../../node_modules/tsx/dist/cli.mjs'), worker,
          `--identity=${formal.identityFile}`, '--role=race',
        ], { encoding: 'utf8' });
        const third = JSON.parse(stdout.trim()) as { status: string };
        assert.equal(third.status, 'exhausted');
      } finally { removeDisposable(formal.root); }
    },
  },
  {
    id: 'R1-10',
    invariant: 'the zero-network proof fails closed and detects the controls (F10)',
    positive: () => {
      const { report } = runNetguard(['--mode=prove', '--cmd=node', '--cmd=-e', '--cmd=process.exit(0)']);
      assert.equal(report['networkCalls'], 0);
      assert.equal(report['failedClosed'], false);
      assert.equal(report['namespace'], true);
    },
    negative: () => {
      // A GUARDED COMMAND THAT EXITS NONZERO fails the guard closed.
      const { exitCode, report } = runNetguard(['--mode=prove', '--cmd=node', '--cmd=-e', '--cmd=process.exit(3)']);
      assert.equal(report['failedClosed'], true);
      assert.equal(report['exitCode'], 3);
      assert.match(String(report['failure']), /exited 3/u);
      assert.notEqual(exitCode, 0, 'the guard must fail closed with a nonzero exit');
    },
  },
];

/** The accepted C1T candidate: its economic hash must not move. */
const ACCEPTED_ECONOMIC_SHA256 = '28f18b1e34cd97a83070497a7dc43956009a15a1b0fac60e7bc9373d7c46de5d';

/** A provider identity report, for the injected verifiers. */
function identityReport(ok: boolean): ReturnType<typeof verifyProviderIdentity> {
  return {
    ok,
    distribution: 'baostock',
    packageRoot: '',
    distInfoRoot: '',
    fileCount: 0,
    recordRows: 0,
    recordChecked: 0,
    recordMismatches: [],
    aggregateSha256: '',
    observedPythonSha256: '',
    observedHelperSha256: null,
    distInfoChecked: [],
    failures: ok ? [] : ['identity'],
  };
}

/** The checkpoint anchors of a synthetic checkpoint text. */
function readL2ACheckpointAnchorsFor(options: { text: string }): ReturnType<typeof verifyProviderAuthorizationChain>['anchors'] {
  return readL2ACheckpointAnchors({ text: options.text });
}

/**
 * The COMPLETE Cartesian policy boundary, generated from the frozen receipt.
 *
 * Every allowed class is generated and must be allowed; every adjacent outside class must
 * be refused. The HTTP classes are decided by the PURE evaluator.
 */
export function cartesianBoundary(): {
  allowed: number; refused: number; classes: string[]; methods: string[]; httpClasses: string[];
} {
  const chain = verifyProviderAuthorizationChain();
  const network = l2aStart().receipt.network.baostockSdkAllowlist;
  const classes: string[] = [];
  const methods: string[] = [];
  const httpClasses: string[] = [];
  let allowed = 0;
  let refused = 0;

  const allowedCombinations: Array<{ method: string; parameters: Record<string, unknown> }> = [
    { method: 'login', parameters: {} },
    { method: 'logout', parameters: {} },
    { method: 'query_hs300_stocks', parameters: { date: network.membershipDate } },
    { method: 'query_trade_dates', parameters: { start_date: network.calendarFrom, end_date: network.calendarTo } },
    { method: 'query_trade_dates', parameters: { start_date: network.calendarFrom, end_date: '2026-10-15' } },
    { method: 'query_stock_basic', parameters: { code: 'sh.600000' } },
    { method: 'query_stock_industry', parameters: { code: 'sz.000001', date: network.membershipDate } },
    {
      method: 'query_history_k_data_plus',
      parameters: {
        code: 'sh.600000', fields: network.priceFields, start_date: network.priceFrom,
        end_date: network.priceTo, frequency: network.frequency, adjustflag: network.adjustflag,
      },
    },
  ];
  for (const combination of allowedCombinations) {
    const verdict = baostockParametersAllowed(network, combination.method, combination.parameters);
    assert.equal(verdict.allowed, true, `the allowed class ${combination.method} was refused: ${verdict.reason}`);
    methods.push(combination.method);
    allowed += 1;
  }

  const outsideClasses: Array<{ label: string; method: string; parameters: Record<string, unknown> }> = [
    { label: 'unknown method', method: 'query_not_pinned', parameters: {} },
    { label: 'method outside the list', method: 'query_history_k_data', parameters: {} },
    { label: 'extra parameter', method: 'query_trade_dates', parameters: { start_date: network.calendarFrom, end_date: network.calendarTo, extra: 'x' } },
    { label: 'missing parameter', method: 'query_trade_dates', parameters: { start_date: network.calendarFrom } },
    { label: 'date before the window', method: 'query_trade_dates', parameters: { start_date: '2000-01-01', end_date: network.calendarTo } },
    { label: 'date after the window', method: 'query_trade_dates', parameters: { start_date: network.calendarFrom, end_date: '2099-01-01' } },
    { label: 'malformed date', method: 'query_trade_dates', parameters: { start_date: '2026-10', end_date: network.calendarTo } },
    { label: 'parameter on a no-argument method', method: 'login', parameters: { date: network.membershipDate } },
    { label: 'membership date outside the domain', method: 'query_hs300_stocks', parameters: { date: '2020-01-01' } },
    { label: 'missing membership date', method: 'query_hs300_stocks', parameters: {} },
    { label: 'malformed symbol', method: 'query_stock_basic', parameters: { code: '60000' } },
    { label: 'symbol without the exchange prefix', method: 'query_stock_basic', parameters: { code: '600000' } },
    { label: 'industry without the membership date', method: 'query_stock_industry', parameters: { code: 'sh.600000' } },
    { label: 'wrong field list', method: 'query_history_k_data_plus', parameters: { code: 'sh.600000', fields: 'date,close', start_date: network.priceFrom, end_date: network.priceTo, frequency: network.frequency, adjustflag: network.adjustflag } },
    { label: 'wrong frequency', method: 'query_history_k_data_plus', parameters: { code: 'sh.600000', fields: network.priceFields, start_date: network.priceFrom, end_date: network.priceTo, frequency: 'w', adjustflag: network.adjustflag } },
    { label: 'wrong adjustflag', method: 'query_history_k_data_plus', parameters: { code: 'sh.600000', fields: network.priceFields, start_date: network.priceFrom, end_date: network.priceTo, frequency: network.frequency, adjustflag: '1' } },
    { label: 'price date before the window', method: 'query_history_k_data_plus', parameters: { code: 'sh.600000', fields: network.priceFields, start_date: '1990-01-01', end_date: network.priceTo, frequency: network.frequency, adjustflag: network.adjustflag } },
    { label: 'price date after the window', method: 'query_history_k_data_plus', parameters: { code: 'sh.600000', fields: network.priceFields, start_date: network.priceFrom, end_date: '2099-01-01', frequency: network.frequency, adjustflag: network.adjustflag } },
  ];
  for (const outside of outsideClasses) {
    const verdict = baostockParametersAllowed(network, outside.method, outside.parameters);
    assert.equal(verdict.allowed, false, `the outside class "${outside.label}" was ALLOWED`);
    classes.push(outside.label);
    refused += 1;
  }

  // ---- the HTTP classes, decided by the PURE evaluator
  const endpoint = {
    provider: 'csindex_official_public',
    scheme: 'https' as const,
    host: 'www.csindex.com.cn',
    path: '/csindex-home/perf/index-perf',
    method: 'GET' as const,
    query: { indexCode: ['H00300', 'H20269'], startDate: '20261001', endDate: '20261030' },
  };
  const inside = evaluateHttpBoundary(endpoint, { indexCode: ['H00300'], startDate: '20261001', endDate: '20261030' });
  assert.equal(inside.allowed, true);
  allowed += 1;
  const httpOutside: Array<{ code: string; decision: ReturnType<typeof evaluateHttpBoundary> }> = [
    { code: 'scheme', decision: evaluateHttpBoundary({ ...endpoint, scheme: 'http' as never }, { indexCode: ['H00300'], startDate: '20261001', endDate: '20261030' }) },
    { code: 'host', decision: evaluateHttpBoundary({ ...endpoint, host: '' }, { indexCode: ['H00300'], startDate: '20261001', endDate: '20261030' }) },
    { code: 'path', decision: evaluateHttpBoundary({ ...endpoint, path: 'relative' }, { indexCode: ['H00300'], startDate: '20261001', endDate: '20261030' }) },
    { code: 'method', decision: evaluateHttpBoundary({ ...endpoint, method: 'POST' as never }, { indexCode: ['H00300'], startDate: '20261001', endDate: '20261030' }) },
    { code: 'query_extra_key', decision: evaluateHttpBoundary(endpoint, { indexCode: ['H00300'], startDate: '20261001', endDate: '20261030', extra: 'x' }) },
    { code: 'query_missing_key', decision: evaluateHttpBoundary(endpoint, { indexCode: ['H00300'], startDate: '20261001' }) },
    { code: 'query_unknown_value', decision: evaluateHttpBoundary(endpoint, { indexCode: ['NOT_PINNED'], startDate: '20261001', endDate: '20261030' }) },
    { code: 'redirect', decision: evaluateHttpBoundary(endpoint, { indexCode: ['H00300'], startDate: '20261001', endDate: '20261030' }, { redirectLocation: 'https://elsewhere.example/x' }) },
  ];
  for (const entry of httpOutside) {
    assert.equal(entry.decision.allowed, false, `the HTTP class ${entry.code} was ALLOWED`);
    assert.equal(entry.decision.code, entry.code);
    httpClasses.push(entry.code);
    refused += 1;
  }
  void chain;
  return { allowed, refused, classes, methods, httpClasses };
}

/**
 * Race TWO INDEPENDENT PROCESSES for the last unit.
 *
 * The two workers are separate processes with separate connections: this is a race, not two
 * sequential calls.
 */
export async function raceForTheLastUnit(identityFile: string): Promise<Array<{ role: string; pid: number; status: string; sequence: number | null }>> {
  const worker = resolve(import.meta.dirname, 'dlv3-c1t-provider-boundary-worker.ts');
  const tsx = resolve(import.meta.dirname, '../../../node_modules/tsx/dist/cli.mjs');
  const goPath = resolve(identityFile, '..', 'race-go');
  rmSync(goPath, { force: true });
  const readyPaths = [resolve(identityFile, '..', 'race-ready-a'), resolve(identityFile, '..', 'race-ready-b')];
  readyPaths.forEach((path) => rmSync(path, { force: true }));
  const spawnWorker = (readyPath: string): Promise<{ role: string; pid: number; status: string; sequence: number | null }> => new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [
      tsx, worker, `--identity=${identityFile}`, '--role=race', `--ready=${readyPath}`, `--go=${goPath}`,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.on('close', () => {
      try {
        resolvePromise(JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}') as { role: string; pid: number; status: string; sequence: number | null });
      } catch {
        resolvePromise({ role: 'unknown', pid: 0, status: 'error', sequence: null });
      }
    });
  });
  const promises = readyPaths.map((path) => spawnWorker(path));
  // Each worker verifies the complete hash-pinned start chain before publishing READY.
  // On a busy WSL/DrvFS host that deterministic verification can legitimately take more
  // than ten seconds; the barrier is not an economic or network timeout.  Keep it bounded,
  // but leave enough time for both independent processes to finish the same mandatory
  // preflight instead of turning host I/O pressure into a false concurrency failure.
  const deadline = Date.now() + 120_000;
  while (!readyPaths.every((path) => existsSync(path))) {
    if (Date.now() >= deadline) throw new Error('two-process race readiness barrier timed out');
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
  }
  writeFileSync(goPath, 'go\n', { flag: 'wx' });
  try {
    return await Promise.all(promises);
  } finally {
    rmSync(goPath, { force: true });
    readyPaths.forEach((path) => rmSync(path, { force: true }));
  }
}

