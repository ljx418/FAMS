#!/usr/bin/env node
/**
 * DLV3-DATA-101 — Idempotent PIT migration applier.
 *
 * Safety rules (P1_REWORK_EXECUTION_CONTRACT §1 and
 * data-recovery-handoff/04 §6):
 *   - The target MUST live under the operating-system temp directory.
 *   - The applier REFUSES any other path unless the operator passes
 *     --allow-non-temp AND --i-have-user-approval. Both are required.
 *   - The production database is never touched by any automated path.
 *
 * Idempotency:
 *   - The migration is guarded by the existing "_FamsManualMigration"
 *     marker convention.
 *   - A second application returns status "already_applied" and leaves the
 *     schema hash and data hash unchanged.
 *
 * Exit 0 = applied or already_applied with clean integrity checks.
 * Exit 1 = refused, or the migration failed verification.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname_(fileURLToPath(import.meta.url));
const BACKEND_ROOT = resolve(HERE, '..', '..', '..');
const MIGRATION_ID = '20261015_dividend_low_vol_stock_v3_pit';
const MIGRATION_PATH = join(BACKEND_ROOT, 'prisma', 'manual-migrations', `${MIGRATION_ID}.sql`);

function dirname_(p: string): string {
  const parts = p.split(/[\\/]/);
  parts.pop();
  return parts.join('/') || '/';
}

const argv = process.argv.slice(2);
function argValue(name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}
function hasFlag(name: string): boolean {
  return argv.includes(`--${name}`);
}

const DLV3_TABLES = [
  'Dlv3IndexMembershipInterval',
  'Dlv3SecurityDailyState',
  'Dlv3PointInTimeFundamentalFact',
  'Dlv3CorporateActionFact',
  'Dlv3ResearchRunManifest',
  'Dlv3HistoricalIndustryInterval',
] as const;

/** Tables that existed before this migration; used for the invariant check. */
const PREEXISTING_TABLES = [
  'User', 'Asset', 'Position', 'Transaction', 'MarketBarRaw', 'MarketBarCanonical',
  'DividendLowVolDaily', 'SecurityStatusDaily', 'MarketTradeabilityDaily',
] as const;

function sqlite(db: string, statement: string): string {
  return execFileSync('sqlite3', [db, statement], { encoding: 'utf8' }).trim();
}

function sha256(v: string | Buffer): string {
  return createHash('sha256').update(v).digest('hex');
}

/** Build a deterministic, fully-quoted row expression for a table. */
function rowProjection(db: string, table: string): { cols: string[]; select: string; order: string } {
  const cols = sqlite(db, `SELECT name FROM pragma_table_info('${table}') ORDER BY cid;`)
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  if (cols.length === 0) {
    return { cols, select: `''`, order: `''` };
  }
  const quoted = cols.map((c) => `"${c}"`);
  const select = cols.map((c) => `quote("${c}")`).join(` || '␟' || `);
  const order = quoted.join(', ');
  return { cols, select, order };
}

/** Deterministic schema hash: table -> sorted DDL, ignoring autoindexes. */
function schemaHash(db: string): string {
  const rows = sqlite(
    db,
    `SELECT type || '|' || name || '|' || COALESCE(sql,'') FROM sqlite_master
     WHERE name NOT LIKE 'sqlite_%'
     ORDER BY type, name;`,
  );
  return sha256(rows);
}

/** Deterministic data hash over every Dlv3 table plus the marker table. */
function dataHash(db: string): string {
  const parts: string[] = [];
  for (const table of [...DLV3_TABLES, '_FamsManualMigration']) {
    const exists = sqlite(
      db,
      `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='${table}';`,
    ) === '1';
    if (!exists) {
      parts.push(`${table}|absent`);
      continue;
    }
    const proj = rowProjection(db, table);
    const count = sqlite(db, `SELECT COUNT(*) FROM "${table}";`);
    const rows = sqlite(db, `SELECT ${proj.select} FROM "${table}" ORDER BY ${proj.order};`);
    parts.push(`${table}|${proj.cols.join(',')}|count=${count}|${sha256(rows)}`);
  }
  return sha256(parts.join('\n'));
}

function preexistingSnapshot(db: string): Record<string, { count: number; hash: string }> {
  const out: Record<string, { count: number; hash: string }> = {};
  for (const t of PREEXISTING_TABLES) {
    const exists = sqlite(
      db,
      `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='${t}';`,
    ) === '1';
    if (!exists) {
      out[t] = { count: -1, hash: 'absent' };
      continue;
    }
    const proj = rowProjection(db, t);
    const count = Number(sqlite(db, `SELECT COUNT(*) FROM "${t}";`));
    const hash = sha256(sqlite(db, `SELECT ${proj.select} FROM "${t}" ORDER BY ${proj.order};`));
    out[t] = { count, hash };
  }
  return out;
}

/**
 * Refuse any target outside the OS temp directory unless the operator
 * explicitly asserts user approval.
 */
function assertTempPath(dbPath: string): void {
  const resolved = resolve(dbPath);
  const tempRoot = resolve(tmpdir());
  const insideTemp =
    resolved === tempRoot || resolved.startsWith(`${tempRoot}/`) || resolved.startsWith(`${tempRoot}\\`);
  if (insideTemp) {
    if (hasFlag('in-place')) {
      // in-place is only meaningful for temp databases.
      return;
    }
    return;
  }
  if (hasFlag('in-place')) {
    process.stderr.write(`REFUSED: --in-place is only allowed for temporary databases (${resolved}).\n`);
    process.exit(2);
  }
  if (!hasFlag('allow-non-temp') || !hasFlag('i-have-user-approval')) {
    process.stderr.write(
      `REFUSED: ${resolved} is outside the OS temp directory (${tempRoot}).\n` +
      `P1 migration validation may only target temporary databases.\n` +
      `If a non-temp target is genuinely required you must pass BOTH\n` +
      `  --allow-non-temp --i-have-user-approval\n` +
      `after obtaining explicit user approval.\n`,
    );
    process.exit(2);
  }
  process.stderr.write(
    `WARNING: applying to non-temp database ${resolved} under explicit user approval.\n`,
  );
}

/** Create a fresh minimal SQLite database with a few pre-existing tables. */
function createSeedDatabase(dbPath: string): void {
  sqlite(
    dbPath,
    `
    CREATE TABLE IF NOT EXISTS "User" ("id" TEXT NOT NULL PRIMARY KEY, "email" TEXT);
    CREATE TABLE IF NOT EXISTS "Asset" ("id" TEXT NOT NULL PRIMARY KEY, "symbol" TEXT);
    CREATE TABLE IF NOT EXISTS "Position" ("id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT, "quantity" REAL);
    CREATE TABLE IF NOT EXISTS "Transaction" ("id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT, "amount" REAL);
    CREATE TABLE IF NOT EXISTS "MarketBarRaw" ("id" TEXT NOT NULL PRIMARY KEY, "symbol" TEXT, "tradeDate" DATETIME);
    CREATE TABLE IF NOT EXISTS "MarketBarCanonical" ("id" TEXT NOT NULL PRIMARY KEY, "symbol" TEXT, "tradeDate" DATETIME);
    CREATE TABLE IF NOT EXISTS "DividendLowVolDaily" ("id" TEXT NOT NULL PRIMARY KEY, "symbol" TEXT, "tradeDate" DATETIME);
    CREATE TABLE IF NOT EXISTS "SecurityStatusDaily" ("id" TEXT NOT NULL PRIMARY KEY, "symbol" TEXT, "tradeDate" DATETIME);
    CREATE TABLE IF NOT EXISTS "MarketTradeabilityDaily" ("id" TEXT NOT NULL PRIMARY KEY, "symbol" TEXT, "tradeDate" DATETIME);
    INSERT OR IGNORE INTO "User"("id","email") VALUES ('seed-user','seed@example.invalid');
    INSERT OR IGNORE INTO "Asset"("id","symbol") VALUES ('seed-asset','000001');
    `,
  );
}

function main(): number {
  if (!existsSync(MIGRATION_PATH)) {
    process.stderr.write(`migration SQL missing: ${MIGRATION_PATH}\n`);
    return 1;
  }

  let dbPath = argValue('database');
  let tempDir: string | null = null;
  let createdSeed = false;

  if (!dbPath) {
    tempDir = mkdtempSync(join(tmpdir(), 'dlv3-pit-migration-'));
    dbPath = join(tempDir, 'dlv3-pit-test.db');
    createSeedDatabase(dbPath);
    createdSeed = true;
  } else {
    if (!isAbsolute(dbPath)) dbPath = resolve(process.cwd(), dbPath);
    if (!existsSync(dbPath)) {
      process.stderr.write(`database does not exist: ${dbPath}\n`);
      return 1;
    }
  }
  assertTempPath(dbPath);

  let inPlace = false;
  if (!createdSeed) {
    if (hasFlag('in-place')) {
      // Only allowed for temp databases (assertTempPath already ran and
      // would have exited for a non-temp target). Lets a caller own the
      // lifecycle of its temp database so the second apply is observable.
      // A backup copy is still retained for forensic comparison.
      copyFileSync(dbPath, `${dbPath}.pre-${MIGRATION_ID}-${Date.now()}.bak`);
      inPlace = true;
    } else {
      // Default: copy so we never mutate a caller-owned file.
      const copyDir = mkdtempSync(join(tmpdir(), 'dlv3-pit-copy-'));
      const copyPath = join(copyDir, basename(dbPath));
      copyFileSync(dbPath, copyPath);
      tempDir = copyDir;
      dbPath = copyPath;
      inPlace = false;
    }
  }

  const markerTableExists =
    sqlite(dbPath, `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='_FamsManualMigration';`) === '1';
  const alreadyApplied =
    markerTableExists &&
    sqlite(dbPath, `SELECT COUNT(*) FROM "_FamsManualMigration" WHERE "id"='${MIGRATION_ID}';`) === '1';

  const before = {
    schemaHash: schemaHash(dbPath),
    dataHash: dataHash(dbPath),
    preexisting: preexistingSnapshot(dbPath),
  };

  const result: Record<string, unknown> = {
    schemaVersion: 'fams.dlv3-pit-migration-result.v1',
    migrationId: MIGRATION_ID,
    database: basename(dbPath),
    databasePath: dbPath,
    databaseIsTemporary: true,
    seededFreshDatabase: createdSeed,
    inPlace,
    startedAt: new Date().toISOString(),
  };

  if (alreadyApplied) {
    const after = {
      schemaHash: schemaHash(dbPath),
      dataHash: dataHash(dbPath),
      preexisting: preexistingSnapshot(dbPath),
    };
    const integrity = sqlite(dbPath, 'PRAGMA integrity_check;');
    const fk = sqlite(dbPath, 'PRAGMA foreign_key_check;');
    result.status = 'already_applied';
    result.before = before;
    result.after = after;
    result.schemaHashStable = before.schemaHash === after.schemaHash;
    result.dataHashStable = before.dataHash === after.dataHash;
    result.integrity = integrity;
    result.foreignKeyViolations = fk ? fk.split('\n') : [];
    result.dlv3TableCount = DLV3_TABLES.filter(
      (t) => sqlite(dbPath, `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='${t}';`) === '1',
    ).length;
    result.completedAt = new Date().toISOString();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (!hasFlag('keep-temp')) {
      if (tempDir) rmSync(tempDir, { recursive: true, force: true });
    }
    const ok =
      result.schemaHashStable === true && result.dataHashStable === true && integrity === 'ok' && fk === '';
    process.stdout.write(ok ? 'PASS: already_applied, hashes stable\n' : 'FAIL: already_applied but hashes moved\n');
    return ok ? 0 : 1;
  }

  execFileSync('sqlite3', [dbPath], {
    input: readFileSync(MIGRATION_PATH, 'utf8'),
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });

  const after = {
    schemaHash: schemaHash(dbPath),
    dataHash: dataHash(dbPath),
    preexisting: preexistingSnapshot(dbPath),
  };
  const integrity = sqlite(dbPath, 'PRAGMA integrity_check;');
  const fk = sqlite(dbPath, 'PRAGMA foreign_key_check;');
  const markerCount = Number(
    sqlite(dbPath, `SELECT COUNT(*) FROM "_FamsManualMigration" WHERE "id"='${MIGRATION_ID}';`),
  );
  const dlv3TableCount = DLV3_TABLES.filter(
    (t) => sqlite(dbPath, `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='${t}';`) === '1',
  ).length;

  const preexistingIntact = Object.keys(before.preexisting).every((k) => {
    const b = before.preexisting[k]!;
    const a = after.preexisting[k]!;
    return b.count === a.count && b.hash === a.hash;
  });

  const indexCount = Object.fromEntries(
    DLV3_TABLES.map((t) => [
      t,
      Number(
        sqlite(
          dbPath,
          `SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND tbl_name='${t}' AND name NOT LIKE 'sqlite_%';`,
        ),
      ),
    ]),
  );

  result.status = 'applied';
  result.before = before;
  result.after = after;
  result.markerCount = markerCount;
  result.dlv3TableCount = dlv3TableCount;
  result.dlv3IndexCounts = indexCount;
  result.preexistingTablesIntact = preexistingIntact;
  result.integrity = integrity;
  result.foreignKeyViolations = fk ? fk.split('\n') : [];
  result.completedAt = new Date().toISOString();

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);

  const ok =
    markerCount === 1 &&
    dlv3TableCount === DLV3_TABLES.length &&
    preexistingIntact &&
    integrity === 'ok' &&
    fk === '' &&
    before.schemaHash !== after.schemaHash;

  if (!hasFlag('keep-temp')) {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  }
  process.stdout.write(
    ok
      ? 'PASS: applied, all Dlv3 tables present, pre-existing tables intact\n'
      : 'FAIL: post-migration verification failed\n',
  );
  return ok ? 0 : 1;
}

process.exit(main());
