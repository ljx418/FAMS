import 'dotenv/config'
import { resolve } from 'node:path'
import { resolveDatabaseUrl } from '../src/db/databaseUrl.js'
import { inspectSqliteRestore, restoreVerifiedSqliteBackup } from '../src/services/runtime/sqliteRestoreService.js'

const valueAfter = (name: string) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

const backupPath = valueAfter('--backup')
const configured = resolveDatabaseUrl()
const databasePath = valueAfter('--database') || configured.sqlitePath || undefined
const manifestPath = valueAfter('--manifest')
const execute = process.argv.includes('--execute')

if (!backupPath || !databasePath) {
  throw new Error('Usage: run:sqlite-restore -- --backup <path> [--database <path>] [--manifest <path>] [--execute]')
}

const input = {
  backupPath: resolve(backupPath),
  databasePath: resolve(databasePath),
  manifestPath: manifestPath ? resolve(manifestPath) : undefined,
}

const result = execute
  ? await restoreVerifiedSqliteBackup(input)
  : {
    ...(await inspectSqliteRestore(input)),
    status: 'dry_run_validated',
    nextStep: 'Repeat with --execute while the FAMS backend is stopped.',
  }

console.log(JSON.stringify(result, null, 2))
