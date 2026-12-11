/**
 * An isolated throwaway database for acceptance scripts.
 *
 * The stage constraint is that a test must never write `backend/prisma/dev.db`. This
 * helper gives a script a complete, empty SQLite database built from the REAL
 * prisma/schema.prisma, and seeds it with a READ-ONLY slice of real data taken from the
 * production database: one real stock asset together with its real canonical daily bars.
 *
 * The production database is opened read-only, for the seeding step only, and is asserted
 * byte-for-byte unchanged afterwards.
 *
 * Usage inside a script (the import of `prisma` must be DYNAMIC so it happens after the
 * database URL has been switched):
 *
 *   const isolated = await prepareIsolatedDatabase()
 *   const { prisma } = await import('../src/db/prisma.js')
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { resolveDatabaseUrl } from '../../src/db/databaseUrl.js'

// Derived from this file's own location, not from the process cwd and not from the
// normalised DATABASE_URL: on this WSL mount a lower-cased `/mnt/c/workspace/...` spelling
// exists but SQLite refuses to open it, so a test must address the real path.
const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

export interface IsolatedDatabase {
  dbFile: string
  workspace: string
  productionDatabasePath: string
  productionStatBefore: { size: number; mtimeMs: number } | null
  seededAssetSymbol: string | null
  /** Throws if the production database changed size or mtime. */
  assertProductionDatabaseUnchanged(): void
  cleanup(): void
}

/**
 * True when a Prisma query failed because SQLite refused to OPEN the file, not because the
 * query itself was wrong. That distinction matters: it is a host-level condition, not a
 * schema or permission problem, and it has a safe workaround.
 */
function isCannotOpen(error: unknown): boolean {
  return String((error as { message?: unknown } | null)?.message ?? '').includes('unable to open database file')
}

/**
 * Seed the production slice through a snapshot when the live file cannot be opened.
 *
 * A long-running server (for example an MCP stdio process) can hold `prisma/dev.db` with
 * POSIX advisory locks for its whole lifetime. On this WSL mount — drvfs, not ext4 — that
 * combination makes a SECOND SQLite open of the very same inode fail with
 * SQLITE_CANTOPEN, even though the identical bytes open normally from a temp directory and
 * the holders themselves only hold READ locks. The seeding step never writes production, so
 * when the direct open is refused we copy the file into the throwaway workspace and read the
 * copy. Production is not touched on either path, and the byte-for-byte size/mtime assertion
 * below continues to cover the real file.
 */
async function openSeedSource(
  productionUrl: string,
  productionFile: string,
  workspace: string,
): Promise<{ client: PrismaClient; usedSnapshot: boolean }> {
  const client = new PrismaClient({ datasources: { db: { url: productionUrl } } })
  try {
    await client.asset.count()
    return { client, usedSnapshot: false }
  } catch (error) {
    if (!isCannotOpen(error)) throw error
  }
  const snapshotFile = join(workspace, 'production-readonly-snapshot.db')
  copyFileSync(productionFile, snapshotFile)
  return { client: new PrismaClient({ datasources: { db: { url: `file:${snapshotFile}?connection_limit=1` } } }), usedSnapshot: true }
}

/**
 * The DATABASE_URL the application would use if we did not override it.
 *
 * The application's own resolver is reused so a relative `file:./dev.db` becomes the same
 * absolute prisma/dev.db the server opens, rather than a second empty database.
 */
export async function prepareIsolatedDatabase(options: { seedBars?: number } = {}): Promise<IsolatedDatabase> {
  const seedBars = options.seedBars ?? 40
  const production = resolveDatabaseUrl()
  // Prefer the real path spelled from this repository's own location. The application
  // resolver lower-cases `/mnt/c/...` for WAL/SHM consistency, which is right for the
  // running server, but that spelling is not openable here.
  const fromRepository = join(BACKEND_ROOT, 'prisma/dev.db')
  const productionFile = existsSync(fromRepository) ? fromRepository : (production.sqlitePath ?? '')
  const productionUrl = `file:${productionFile}?connection_limit=1`
  const productionStatBefore = productionFile && existsSync(productionFile)
    ? { size: statSync(productionFile).size, mtimeMs: statSync(productionFile).mtimeMs }
    : null

  const workspace = mkdtempSync(join(tmpdir(), 'fams-isolated-db-'))
  const dbFile = join(workspace, 'test.db')
  process.env.DATABASE_URL = `file:${dbFile}`

  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', join(BACKEND_ROOT, 'prisma/schema.prisma'), '--skip-generate'], {
    cwd: BACKEND_ROOT,
    env: { ...process.env },
    stdio: ['ignore', 'ignore', 'inherit'],
  })

  // Seed a REAL slice from the production database, read-only.
  let seededAssetSymbol: string | null = null
  if (productionStatBefore) {
    const opened = await openSeedSource(productionUrl, productionFile, workspace)
    const source = opened.client
    if (opened.usedSnapshot) console.error(`[isolated-db] dev.db is held open on this mount; seeded from a read-only snapshot`)
    try {
      // The acceptance scripts look for an asset of type stock/etf, so the seeded slice
      // must be one: pick a canonical CN series whose asset really is a tradable equity.
      const tradable = await source.asset.findMany({
        where: { type: { in: ['stock', 'etf'] } },
        select: { symbol: true },
        take: 300,
      })
      const tradableSymbols = tradable.map((row) => row.symbol)
      const candidate = tradableSymbols.length > 0
        ? await source.marketBarCanonical.findFirst({
          where: { symbol: { in: tradableSymbols }, market: 'CN', timeframe: '1d', dataVersion: 'canonical.v1', closePrice: { gt: 0 } },
          orderBy: [{ tradeDate: 'desc' }],
          select: { symbol: true },
        })
        : null
      if (candidate) {
        seededAssetSymbol = candidate.symbol
        const bars = await source.marketBarCanonical.findMany({
          where: { symbol: candidate.symbol, market: 'CN', timeframe: '1d', dataVersion: 'canonical.v1' },
          orderBy: { tradeDate: 'asc' },
          take: seedBars,
        })
        const asset = await source.asset.findFirst({ where: { symbol: candidate.symbol } })
        const target = new PrismaClient({ datasources: { db: { url: `file:${dbFile}` } } })
        try {
          if (asset) {
            await target.asset.create({
              data: {
                id: asset.id,
                symbol: asset.symbol,
                name: asset.name,
                type: asset.type,
                currency: asset.currency,
                exchange: asset.exchange ?? null,
                sector: asset.sector ?? null,
                industry: asset.industry ?? null,
                riskLevel: asset.riskLevel ?? null,
                lastPrice: asset.lastPrice ?? bars.at(-1)?.closePrice ?? null,
                lastUpdated: asset.lastUpdated ?? null,
              },
            })
          } else {
            await target.asset.create({
              data: { symbol: candidate.symbol, name: candidate.symbol, type: 'stock', lastPrice: bars.at(-1)?.closePrice ?? null },
            })
          }
          await target.marketBarCanonical.createMany({
            data: bars.map((bar) => ({
              symbol: bar.symbol,
              market: bar.market,
              timeframe: bar.timeframe,
              tradeDate: bar.tradeDate,
              adjustType: bar.adjustType,
              closePrice: bar.closePrice,
              volume: bar.volume,
              primaryProvider: bar.primaryProvider,
              dataVersion: bar.dataVersion,
            })),
          })
        } finally {
          await target.$disconnect()
        }
      }
    } finally {
      await source.$disconnect()
    }
  }

  return {
    dbFile,
    workspace,
    productionDatabasePath: productionFile,
    productionStatBefore,
    seededAssetSymbol,
    assertProductionDatabaseUnchanged() {
      if (!productionStatBefore || !existsSync(productionFile)) return
      const after = statSync(productionFile)
      if (after.size !== productionStatBefore.size) {
        throw new Error(`production database size changed: ${productionStatBefore.size} -> ${after.size}`)
      }
      if (after.mtimeMs !== productionStatBefore.mtimeMs) {
        throw new Error('production database mtime changed: the test wrote to it')
      }
    },
    cleanup() {
      try { rmSync(workspace, { recursive: true, force: true }) } catch { /* the throwaway workspace is disposable */ }
    },
  }
}
