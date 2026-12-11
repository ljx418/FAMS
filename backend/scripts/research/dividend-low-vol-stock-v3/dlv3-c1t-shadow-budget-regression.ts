#!/usr/bin/env node

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

import {
  StoreAttemptAuthority, StoreTransaction, type NetworkAttempt, type OperationalShadowStore,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.js';
import { projectHttpRequest } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/request-projection.js';

type Statement = { run(...values: unknown[]): unknown; get(...values: unknown[]): Record<string, unknown> | undefined };
type Database = { exec(sql: string): void; prepare(sql: string): Statement; close(): void };
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string, options?: { timeout?: number }) => Database;
};

function main(): void {
  const root = mkdtempSync(resolve(tmpdir(), 'c1t-budget-'));
  const db = new DatabaseSync(resolve(root, 'authority.db'), { timeout: 5_000 });
  try {
    db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=5000;
      CREATE TABLE network_attempt_authority (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1), authority_id TEXT NOT NULL,
        total INTEGER NOT NULL, baseline_consumed INTEGER NOT NULL,
        authorization_receipt_sha256 TEXT NOT NULL, baseline_evidence_sha256 TEXT NOT NULL,
        schema_version TEXT NOT NULL
      );
      CREATE TABLE network_attempt_reservations (
        sequence INTEGER PRIMARY KEY, authority_id TEXT NOT NULL,
        request_hash TEXT NOT NULL, request_json TEXT NOT NULL
      );
      CREATE TABLE network_attempt_terminals (
        sequence INTEGER PRIMARY KEY, terminal_hash TEXT NOT NULL, terminal_json TEXT NOT NULL
      );
    `);
    const store = {
      transaction(): StoreTransaction { db.exec('BEGIN IMMEDIATE'); return new StoreTransaction(db as never); },
      get(sql: string, ...values: unknown[]): Record<string, unknown> | undefined {
        return db.prepare(sql).get(...values);
      },
    } as OperationalShadowStore;
    const first = new StoreAttemptAuthority(store, 4, 1, 'accepted-receipt');
    assert.equal(first.consumed, 1);
    // The reservation stores the CANONICAL REQUEST PROJECTION: the terminal evidence is
    // bound to it.
    assert.equal(first.reserve(projectHttpRequest('fixture', 'GET', 'https://fixture.invalid', {})).sequence, 2);
    const reopened = new StoreAttemptAuthority(store, 4, 1, 'accepted-receipt');
    assert.equal(reopened.consumed, 2, 'restart must not reset the durable budget');
    assert.equal(reopened.reserve(projectHttpRequest('fixture', 'GET', 'https://fixture.invalid', { attempt: 'crash-before-terminal' })).sequence, 3);
    assert.equal(new StoreAttemptAuthority(store, 4, 1, 'accepted-receipt').consumed, 3,
      'an unterminated reservation remains consumed after reopen');
    const terminal: NetworkAttempt = {
      sequence: 2, transport: 'http', provider: 'fixture', method: 'GET', url: 'https://fixture.invalid',
      query: {}, status: 200, redirectChain: [], responseHeadersSha256: null, rawBytesSha256: null,
      byteLength: 0, connections: 1, terminal: 'ok', reason: null,
    };
    reopened.recordTerminal(2, terminal);
    reopened.recordTerminal(2, terminal);
    assert.throws(() => reopened.recordTerminal(2, { ...terminal, terminal: 'failed' }), /append-only ledger/u);
    // A terminal that is NOT the reserved request is refused and writes NOTHING.
    assert.throws(
      () => reopened.recordTerminal(2, { ...terminal, url: 'https://other.invalid' }),
      /does not match the reserved request/u,
    );
    assert.equal(first.reserve(projectHttpRequest('fixture', 'GET', 'https://fixture.invalid', { attempt: 'last' })).sequence, 4);
    assert.throws(
      () => reopened.reserve(projectHttpRequest('fixture', 'GET', 'https://fixture.invalid', { attempt: 'over-budget' })),
      /BUDGET_EXHAUSTED/u,
    );
    assert.throws(() => new StoreAttemptAuthority(store, 4, 0, 'accepted-receipt'), /conflicts with the existing lineage/u);
    process.stdout.write('C1T durable attempt budget regression: 8/8 passed\n');
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
}

main();
