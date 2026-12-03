import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { resolveDatabaseUrl, resolveSqliteJournalMode } from './databaseUrl.js'

export const databaseConfig = resolveDatabaseUrl()

export const prisma = new PrismaClient({
  datasources: {
    db: { url: databaseConfig.url },
  },
})

let initialization: Promise<void> | null = null

export function initializePrisma() {
  if (!initialization) {
    initialization = (async () => {
      await prisma.$connect()
      if (databaseConfig.kind === 'sqlite' && databaseConfig.sqlitePath) {
        // journal_mode is persistent. DrvFS defaults to DELETE because WAL/SHM durability on
        // a Windows-mounted path is not a supported storage contract for this database.
        const desiredJournalMode = resolveSqliteJournalMode(databaseConfig.sqlitePath)
        const rows = await prisma.$queryRawUnsafe<Array<{ journal_mode?: string }>>('PRAGMA journal_mode')
        const journalMode = String(rows[0]?.journal_mode || '').toUpperCase()
        if (journalMode !== desiredJournalMode) {
          await prisma.$queryRawUnsafe(`PRAGMA journal_mode = ${desiredJournalMode}`)
        }
        await prisma.$queryRawUnsafe('PRAGMA synchronous = FULL')
        await prisma.$queryRawUnsafe('PRAGMA busy_timeout = 30000')
      }
      await prisma.$queryRawUnsafe('SELECT 1')
    })().catch((error) => {
      initialization = null
      throw error
    })
  }
  return initialization
}
