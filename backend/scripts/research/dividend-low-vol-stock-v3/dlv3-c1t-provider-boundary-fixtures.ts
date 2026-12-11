/**
 * The C1-T provider boundary L2A — the shared test fixtures (R1).
 *
 * Every database here is DISPOSABLE and carries a `testOnly` receipt: a disposable
 * authority can never initialize or impersonate the FORMAL authority, which is the single
 * checkpoint-pinned database with the exact device, inode and digest.
 *
 * The FORMAL-LIKE fixture is the R1 addition (addendum 120 §1): it reproduces the sealed
 * state of the formal authority, it appends, it closes, it reopens on the SAME device and
 * inode, and it keeps its reservation. It proves the mutable-ledger lifecycle WITHOUT
 * touching the formal database.
 */

import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  OperationalShadowStore, StoreAttemptAuthority, assertAuthorityDatabaseIdentity,
  assertStartReceipt, buildStartReceipt, canonicalJson, verifyProviderAuthorizationChain,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.js';
import {
  assertMutableAuthorityLedger, isInitialSeal, observeAuthorityFile,
  type AuthorityLedgerState, type AuthoritySeal,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/authority-lifecycle.js';
import type { AttemptAuthority, PinnedAuthorityIdentity } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/network-attempt-authority.js';
import type { VerifiedStart } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/contracts.js';
import { projectBaostockRequest } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/request-projection.js';
import type { ProviderObservation } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/provider-identity.js';

/** The verified start of the shadow, bound to the checkpoint-anchored chain. */
export function l2aStart(): VerifiedStart {
  return assertStartReceipt(buildStartReceipt());
}

/** The disposable root of the L2A tests: under the candidate root of the current attempt. */
export function disposableRoot(prefix: string): string {
  const start = l2aStart();
  const base = resolve(start.providerCandidateRoot ?? start.candidateRoot, '.l2a-test-scratch');
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}

/** Remove a disposable root. */
export function removeDisposable(root: string): void {
  rmSync(root, { recursive: true, force: true });
}

/** A disposable authority: its own database and a `testOnly` receipt. */
export interface DisposableAuthority {
  readonly root: string;
  readonly store: OperationalShadowStore;
  readonly authority: AttemptAuthority;
  readonly receiptSha256: string;
  readonly total: number;
  readonly baselineConsumed: number;
}

/**
 * Open a DISPOSABLE authority.
 *
 * The receipt is a distinct, `testOnly` one: it can never be the formal authority, and it
 * carries its own identity.
 */
export function disposableAuthority(options: {
  prefix?: string;
  total?: number;
  baselineConsumed?: number;
} = {}): DisposableAuthority {
  const root = disposableRoot(options.prefix ?? 'l2a-auth-');
  const start = l2aStart();
  const databasePath = resolve(root, 'authority.db');
  const store = new OperationalShadowStore(databasePath, start);
  const receiptSha256 = `testOnly-${root}`;
  const total = options.total ?? 3200;
  const baselineConsumed = options.baselineConsumed ?? 0;
  const authority = new StoreAttemptAuthority(store, total, baselineConsumed, receiptSha256);
  return { root, store, authority, receiptSha256, total, baselineConsumed };
}

/**
 * A FORMAL-LIKE authority: the sealed state of the formal authority, on a disposable path.
 *
 * It carries the SAME schema, the SAME lineage columns and a `testOnly` receipt, so it can
 * be appended to, closed and reopened without touching the formal database.
 */
export interface FormalLikeAuthority {
  readonly root: string;
  readonly databasePath: string;
  readonly store: OperationalShadowStore;
  readonly authority: AttemptAuthority;
  readonly pinned: PinnedAuthorityIdentity;
  readonly seal: AuthoritySeal;
  readonly receiptSha256: string;
  readonly baselineEvidenceSha256: string;
  readonly schemaVersion: string;
  readonly total: number;
  readonly baselineConsumed: number;
  /** the file that carries the pinned identity, for the two-process race */
  readonly identityFile: string;
  close(): void;
  reopen(): { store: OperationalShadowStore; authority: AttemptAuthority; ledger: AuthorityLedgerState };
}

/** Create a FORMAL-LIKE authority in its sealed state. */
export function formalLikeAuthority(options: {
  prefix?: string;
  total?: number;
  baselineConsumed?: number;
} = {}): FormalLikeAuthority {
  const root = disposableRoot(options.prefix ?? 'l2a-formal-');
  const start = l2aStart();
  const databasePath = resolve(root, 'authority.db');
  const store = new OperationalShadowStore(databasePath, start);
  const receiptSha256 = `testOnly-formal-${root}`;
  const total = options.total ?? 3200;
  const baselineConsumed = options.baselineConsumed ?? 1;
  const authority = new StoreAttemptAuthority(store, total, baselineConsumed, receiptSha256);
  // The pinned identity is READ from the row the authority actually wrote: the fixture
  // pins the truth, it does not invent it.
  const row = store.get(
    'SELECT authority_id, authorization_receipt_sha256, baseline_evidence_sha256, schema_version FROM network_attempt_authority WHERE singleton = 1',
  ) as Record<string, unknown> | undefined;
  const baselineEvidenceSha256 = String(row?.['baseline_evidence_sha256'] ?? '');
  const schemaVersion = String(row?.['schema_version'] ?? '');
  const pinned: PinnedAuthorityIdentity = {
    authorityId: String(row?.['authority_id'] ?? ''),
    authorizationReceiptSha256: String(row?.['authorization_receipt_sha256'] ?? ''),
    baselineEvidenceSha256,
    schemaVersion,
    total,
    baselineConsumed,
  };
  // The identity file for the two-process race.
  const identityFile = resolve(root, 'authority-identity.json');
  writeFileSync(identityFile, `${canonicalJson({ pinned, databasePath, total, baselineConsumed })}\n`);
  const observed = observeAuthorityFile(databasePath);
  const seal: AuthoritySeal = {
    path: databasePath,
    device: observed.device,
    inode: observed.inode,
    bytes: observed.bytes,
    sha256: observed.sha256,
    wal: observed.wal,
    shm: observed.shm,
  };
  return {
    root,
    databasePath,
    store,
    authority,
    pinned,
    seal,
    receiptSha256,
    baselineEvidenceSha256,
    schemaVersion,
    total,
    baselineConsumed,
    identityFile,
    close: () => { store.close(); },
    reopen: () => {
      const reopened = new OperationalShadowStore(databasePath, start, { createSchema: false, readOnly: true });
      const ledger = assertMutableAuthorityLedger(reopened, seal, pinned);
      const bound = new StoreAttemptAuthority(reopened, total, baselineConsumed, receiptSha256, pinned);
      return { store: reopened, authority: bound, ledger };
    },
  };
}

/** A canonical BaoStock request projection, for the reservations of the tests. */
export function baostockProjection(method: string, parameters: Record<string, unknown>, retry = 0): ReturnType<typeof projectBaostockRequest> {
  return projectBaostockRequest('baostock', method, 'tcp://public-api.baostock.com:10030', parameters, retry);
}

/** The pinned identity of the FORMAL authority, derived from the activation record. */
export function formalAuthorityPinned(): PinnedAuthorityIdentity {
  const chain = verifyProviderAuthorizationChain();
  const derivation = JSON.parse(chain.activation.derivationCanonicalJson) as {
    authorizationReceiptSha256: string; baselineEvidenceSha256: string; schemaVersion: string;
  };
  return {
    authorityId: chain.budgetAuthorityId,
    authorizationReceiptSha256: derivation.authorizationReceiptSha256,
    baselineEvidenceSha256: derivation.baselineEvidenceSha256,
    schemaVersion: derivation.schemaVersion,
    total: chain.receipt.budget.total,
    baselineConsumed: chain.receipt.budget.baselineConsumed,
  };
}

/**
 * Open the FORMAL authority.
 *
 * The identity of the database is verified BEFORE it is opened, the pinned authority
 * identity is bound to it, and the file is opened WITHOUT any DDL: the formal authority
 * gains no table, no trigger and no WAL.
 */
export function openFormalAuthority(options: { readOnly?: boolean } = {}): {
  store: OperationalShadowStore;
  authority: AttemptAuthority;
  authorityId: string;
  identity: Record<string, unknown>;
  sealed: boolean;
} {
  const chain = verifyProviderAuthorizationChain();
  const identity = assertAuthorityDatabaseIdentity(
    chain.authorityDatabasePath, chain.anchors.budgetAuthorityIdentity, chain.activation.authorityDatabase,
  );
  const store = new OperationalShadowStore(chain.authorityDatabasePath, l2aStart(), {
    createSchema: false,
    readOnly: options.readOnly ?? true,
  });
  const authority = new StoreAttemptAuthority(
    store, chain.receipt.budget.total, chain.receipt.budget.baselineConsumed,
    chain.receiptSha256, formalAuthorityPinned(),
  );
  return {
    store, authority, authorityId: chain.budgetAuthorityId,
    identity: identity as unknown as Record<string, unknown>,
    sealed: isInitialSeal(chain.authorityDatabasePath, {
      path: chain.authorityDatabasePath,
      device: chain.authorityIdentity.device,
      inode: chain.authorityIdentity.inode,
      bytes: chain.authorityIdentity.bytes,
      sha256: chain.authorityIdentity.sha256,
      wal: chain.authorityIdentity.wal,
      shm: chain.authorityIdentity.shm,
    }, Number(store.get('SELECT COUNT(*) AS n FROM network_attempt_reservations')?.n ?? 0)),
  };
}

/**
 * A DISPOSABLE copy of the installed distribution.
 *
 * The copy is the object under test: the verification must fail on it when a file is
 * mutated, and it must never touch the installed package.
 */
export interface DisposableDistribution {
  readonly root: string;
  readonly packageRoot: string;
  readonly distInfoRoot: string;
  readonly installationRoot: string;
}

/** Copy the installed distribution into a disposable root. */
export function disposableDistribution(prefix = 'l2a-dist-'): DisposableDistribution {
  const chain = verifyProviderAuthorizationChain();
  const root = disposableRoot(prefix);
  // The copy mirrors the REAL installation layout, so that the structural resolution
  // (the site-packages of the pinned interpreter's version) holds for the copy too.
  const installationRoot = resolve(root, 'lib', 'python3.12', 'site-packages');
  const packageRoot = resolve(installationRoot, 'baostock');
  const distInfoRoot = resolve(installationRoot, 'baostock-0.9.1.dist-info');
  mkdirSync(installationRoot, { recursive: true });
  cpSync(chain.observation.packageRoot, packageRoot, { recursive: true, dereference: false });
  cpSync(chain.observation.distInfoRoot, distInfoRoot, { recursive: true, dereference: false });
  return { root, packageRoot, distInfoRoot, installationRoot };
}

/**
 * The observation of a disposable distribution.
 *
 * The EXPECTED values are the PINNED ones of 115A: only the ROOTS change, because the copy
 * lives elsewhere. The expected digests are never regenerated from the tree under test.
 */
export function observationFor(distribution: DisposableDistribution): ProviderObservation {
  const chain = verifyProviderAuthorizationChain();
  return {
    ...chain.observation,
    packageRoot: distribution.packageRoot,
    distInfoRoot: distribution.distInfoRoot,
  };
}

/** Mutate one file of a disposable distribution. */
export function mutateFile(path: string, content: string): void {
  writeFileSync(path, content);
}

/** Plant a symbolic link inside a disposable distribution. */
export function plantSymlink(distribution: DisposableDistribution, relativePath: string): void {
  const target = resolve(distribution.packageRoot, relativePath);
  symlinkSync(target, `${target}.link`);
}

/** The canonical bytes of a value, for the evidence. */
export function evidenceBytes(value: unknown): string {
  return canonicalJson(value);
}
