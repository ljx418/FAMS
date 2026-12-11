/**
 * C1-T provider authority reseal verification.
 *
 * The formal authority is opened read-only and must remain at its activation seal.  All
 * mutation happens on disposable, byte-identical copies below the reseal scratch root.
 */

import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import {
  assertMutableAuthorityLedger, observeAuthorityFile, type AuthoritySeal,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/authority-lifecycle.js';
import { StoreAttemptAuthority } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/network-attempt-authority.js';
import { verifyProviderAuthorizationChain } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/provider-authorization.js';
import { buildStartReceipt, assertStartReceipt } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/startup.js';
import { OperationalShadowStore } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/store.js';

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function failureName(action: () => void): string {
  try {
    action();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('the negative control unexpectedly succeeded');
}

const chain = verifyProviderAuthorizationChain();
const start = assertStartReceipt(buildStartReceipt());
const formalPath = resolve(chain.authorityDatabasePath);
// `lifecycleRoot` is repository-relative, while this script normally runs with backend/
// as cwd.  The verified capability already carries the canonical absolute provider root.
const root = resolve(start.providerCandidateRoot!);
const testRoot = join(root, 'reseal-verification');
const reportPath = join(root, 'raw-evidence', 'authority-reseal-verification.json');
const formalBefore = observeAuthorityFile(formalPath);

assert(formalBefore.sha256 === chain.authorityIdentity.sha256, 'formal authority is not at the activation seal');
assert(formalBefore.wal === 'absent' && formalBefore.shm === 'absent', 'formal authority has a sidecar');

const formalStore = new OperationalShadowStore(formalPath, start, { createSchema: false, readOnly: true });
const integrity = String(formalStore.get('PRAGMA integrity_check')?.integrity_check ?? '');
const foreignKeys = formalStore.all('PRAGMA foreign_key_check').length;
const formalCounts = {
  reservations: Number(formalStore.get('SELECT COUNT(*) AS n FROM network_attempt_reservations')?.n ?? -1),
  terminals: Number(formalStore.get('SELECT COUNT(*) AS n FROM network_attempt_terminals')?.n ?? -1),
};
const tables = formalStore.all(
  "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
).map((row) => String((row as Record<string, unknown>).name));
const triggers = formalStore.all(
  "SELECT name FROM sqlite_master WHERE type='trigger' ORDER BY name",
).map((row) => String((row as Record<string, unknown>).name));
formalStore.close();

assert(integrity === 'ok', 'formal authority integrity_check is not ok');
assert(foreignKeys === 0, 'formal authority foreign_key_check is not empty');
assert(formalCounts.reservations === 0 && formalCounts.terminals === 0, 'formal authority has been consumed');
assert(tables.length === 3 && triggers.length === 4, 'formal authority schema is not exact');

rmSync(testRoot, { recursive: true, force: true });
mkdirSync(testRoot, { recursive: true });

const pinned = {
  authorityId: chain.budgetAuthorityId,
  authorizationReceiptSha256: chain.receiptSha256,
  baselineEvidenceSha256: chain.activation.budget.baselineEvidenceSha256,
  schemaVersion: chain.activation.authoritySchemaVersion,
  total: chain.receipt.budget.total,
  baselineConsumed: chain.receipt.budget.baselineConsumed,
};

function copiedSeal(name: string): { path: string; seal: AuthoritySeal } {
  const path = join(testRoot, name);
  copyFileSync(formalPath, path);
  const identity = observeAuthorityFile(path);
  return { path, seal: identity };
}

const appendCopy = copiedSeal('append-close-reopen.db');
let store = new OperationalShadowStore(appendCopy.path, start, { createSchema: false });
const authority = new StoreAttemptAuthority(
  store, pinned.total, pinned.baselineConsumed, pinned.authorizationReceiptSha256, pinned,
);
const reservation = authority.reserve({
  method: 'GET', provider: 'csindex_official_public', query: { indexCode: 'H00300' },
  transport: 'http', url: 'https://www.csindex.com.cn/csindex-home/perf/index-perf',
});
assert(reservation.sequence === 2, 'the first post-baseline sequence is not 2');
store.close();

store = new OperationalShadowStore(appendCopy.path, start, { createSchema: false, readOnly: true });
const mutable = assertMutableAuthorityLedger(store, appendCopy.seal, pinned);
store.close();
assert(mutable.reservations === 1 && mutable.terminals === 0 && mutable.consumed === 2, 'mutable reopen disagrees');

const triggerCopy = copiedSeal('trigger-drift.db');
store = new OperationalShadowStore(triggerCopy.path, start, { createSchema: false });
new StoreAttemptAuthority(store, pinned.total, pinned.baselineConsumed, pinned.authorizationReceiptSha256, pinned)
  .reserve({ method: 'GET', provider: 'csindex_official_public', query: {}, transport: 'http', url: 'https://www.csindex.com.cn/csindex-home/perf/index-perf' });
store.run('DROP TRIGGER network_attempt_reservations_no_delete');
store.run("CREATE TRIGGER network_attempt_reservations_no_delete BEFORE DELETE ON network_attempt_reservations BEGIN SELECT RAISE(ABORT, 'WRONG'); END");
store.close();
store = new OperationalShadowStore(triggerCopy.path, start, { createSchema: false, readOnly: true });
const triggerDriftRefusal = failureName(() => assertMutableAuthorityLedger(store, triggerCopy.seal, pinned));
store.close();

const hardlinkCopy = copiedSeal('hardlink-drift.db');
store = new OperationalShadowStore(hardlinkCopy.path, start, { createSchema: false });
new StoreAttemptAuthority(store, pinned.total, pinned.baselineConsumed, pinned.authorizationReceiptSha256, pinned)
  .reserve({ method: 'GET', provider: 'csindex_official_public', query: {}, transport: 'http', url: 'https://www.csindex.com.cn/csindex-home/perf/index-perf' });
store.close();
linkSync(hardlinkCopy.path, `${hardlinkCopy.path}.alias`);
store = new OperationalShadowStore(hardlinkCopy.path, start, { createSchema: false, readOnly: true });
const hardlinkRefusal = failureName(() => assertMutableAuthorityLedger(store, hardlinkCopy.seal, pinned));
store.close();

const formalAfter = observeAuthorityFile(formalPath);
assert(JSON.stringify(formalAfter) === JSON.stringify(formalBefore), 'formal authority changed during disposable verification');
assert(!existsSync(`${formalPath}-wal`) && !existsSync(`${formalPath}-shm`), 'formal authority gained a sidecar');

const report = {
  schemaVersion: 'dlv3.c1t-provider-authority-reseal-verification.v1',
  result: 'passed',
  receiptSha256: chain.receiptSha256,
  activationSha256: chain.activationSha256,
  authorityId: chain.budgetAuthorityId,
  formal: { before: formalBefore, after: formalAfter, counts: formalCounts, integrity, foreignKeys, tables, triggers },
  disposable: {
    sourceSha256: sha256(formalPath),
    appendCloseReopen: { sequence: reservation.sequence, state: mutable },
    triggerDriftRefusal,
    hardlinkRefusal,
  },
  forbidden: { formalReservations: 0, formalTerminals: 0, networkAttempts: 0, productionTouches: 0 },
};
mkdirSync(dirname(reportPath), { recursive: true });
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'w' });
rmSync(testRoot, { recursive: true, force: true });

process.stdout.write(`${JSON.stringify({ ...report, reportPath, reportSha256: sha256(reportPath) }, null, 2)}\n`);
