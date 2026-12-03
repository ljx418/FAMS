import { mkdirSync, realpathSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { U2ForwardError } from './contracts.js';

type Statement = { run(...values: unknown[]): unknown };
type Database = { exec(sql: string): void; prepare(sql: string): Statement; close(): void };
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: new (path: string) => Database };

export class IsolatedForwardShadowStore {
  readonly database: Database;
  constructor(databasePath: string, allowedRoot: string) {
    const root = realpathSync(allowedRoot), absolute = resolve(databasePath);
    const rel = relative(root, absolute);
    if (!rel || rel.startsWith('..') || rel.includes('..') || absolute.includes('/prisma/dev.db')) throw new U2ForwardError('U2_FORWARD_STORE_NOT_ISOLATED', absolute);
    mkdirSync(dirname(absolute), { recursive: true });
    this.database = new DatabaseSync(absolute);
    this.database.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS leases (lease_key TEXT PRIMARY KEY, owner TEXT NOT NULL, expires_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS runs (run_id TEXT PRIMARY KEY, status TEXT NOT NULL, payload_hash TEXT NOT NULL);');
  }
  acquireLease(key: string, owner: string, expiresAt: string): boolean {
    try { this.database.prepare('INSERT INTO leases(lease_key,owner,expires_at) VALUES(?,?,?)').run(key, owner, expiresAt); return true; }
    catch { return false; }
  }
  releaseLease(key: string, owner: string): void { this.database.prepare('DELETE FROM leases WHERE lease_key=? AND owner=?').run(key, owner); }
  recordRun(runId: string, status: string, payloadHash: string): void { this.database.prepare('INSERT INTO runs(run_id,status,payload_hash) VALUES(?,?,?)').run(runId, status, payloadHash); }
  close(): void { this.database.close(); }
}
