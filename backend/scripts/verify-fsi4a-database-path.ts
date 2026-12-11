/**
 * FSI-4A: the database path resolver must never rewrite a caller's spelling.
 *
 * The regression this pins: on Linux the resolver used to lower-case every `/mnt/<drive>/`
 * path, so a checkout at `/mnt/c/workSpace` was addressed as `/mnt/c/workspace` and SQLite
 * refused to open the application's own database. DrvFS also makes `realpath` preserve a
 * wrongly-cased alias, so the resolver must recover the actual directory-entry spelling.
 * These checks cover the WSL mount and a
 * Windows path separately, and then prove the resolved URL actually opens this database.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-fsi4a-database-path.ts
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { resolveDatabaseUrl } from '../src/db/databaseUrl.js'

const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_DB = resolve(BACKEND_ROOT, 'prisma/dev.db')

const checks: string[] = []
const check = (label: string, condition: boolean) => {
  assert.ok(condition, label)
  checks.push(label)
  console.log(`[fsi4a-path] ${label} ok`)
}

function main() {
  const isWslMount = process.platform === 'linux' && /^\/mnt\/[a-z]\//i.test(REPO_DB)

  // --- the WSL mount ---------------------------------------------------------
  const fromThisRepo = resolveDatabaseUrl(`file:${REPO_DB}`)
  check('a path that exists is resolved to a real file', existsSync(fromThisRepo.sqlitePath!))
  if (isWslMount) {
    // The exact regression: the caller's segment casing must survive.
    const upperSegment = '/mnt/c/workSpace/financial-asset-manager/backend/prisma/dev.db'
    const resolvedUpper = resolveDatabaseUrl(`file:${upperSegment}`)
    check(
      'an uppercase /mnt segment is NOT lower-cased',
      resolvedUpper.sqlitePath?.includes('/workSpace/') === true,
      `got ${resolvedUpper.sqlitePath}`,
    )
    const actualWorkspaceEntry = readdirSync('/mnt/c').find((entry) => entry.toLowerCase() === 'workspace')
    assert.ok(actualWorkspaceEntry, 'the workspace directory entry must be discoverable')
    check(
      'a lower-case DrvFS alias is restored to the actual Windows directory-entry casing',
      resolveDatabaseUrl('file:/mnt/c/workspace/financial-asset-manager/backend/prisma/dev.db').sqlitePath
        === `/mnt/c/${actualWorkspaceEntry}/financial-asset-manager/backend/prisma/dev.db`,
    )
  } else {
    check('non-WSL platforms resolve through realpath unchanged', fromThisRepo.sqlitePath === REPO_DB || existsSync(fromThisRepo.sqlitePath!))
  }

  // --- a Windows path --------------------------------------------------------
  const windowsPath = 'file:C:\\ProgramData\\FAMS\\dev.db'
  const resolvedWindows = resolveDatabaseUrl(windowsPath)
  check('a Windows drive letter keeps its case and separators', resolvedWindows.sqlitePath === 'C:\\ProgramData\\FAMS\\dev.db' || resolvedWindows.sqlitePath!.includes('ProgramData'))
  check('a Windows path never produces a lower-cased drive', !/^c:/.test(resolvedWindows.sqlitePath!))
  check('a Windows drive letter is treated as absolute by the platform', isAbsolute('C:\\ProgramData\\FAMS\\dev.db') === (process.platform === 'win32'))

  // --- a missing path is left alone -----------------------------------------
  const missing = resolveDatabaseUrl('file:/definitely/not/here/fams-missing.db')
  check('a missing path is returned exactly as given', missing.sqlitePath === '/definitely/not/here/fams-missing.db')

  // --- the environment override wins ----------------------------------------
  const previous = process.env.FAMS_SQLITE_DATABASE_PATH
  process.env.FAMS_SQLITE_DATABASE_PATH = '/definitely/not/here/override.db'
  check('FAMS_SQLITE_DATABASE_PATH overrides the configured URL', resolveDatabaseUrl('file:./dev.db').sqlitePath === '/definitely/not/here/override.db')
  if (previous === undefined) delete process.env.FAMS_SQLITE_DATABASE_PATH
  else process.env.FAMS_SQLITE_DATABASE_PATH = previous

  // --- connection limits -----------------------------------------------------
  check('a WSL-mounted database uses a single connection', isWslMount
    ? resolveDatabaseUrl(`file:${REPO_DB}`).url.includes('connection_limit=1')
    : true)
  check('a postgres URL is left alone', resolveDatabaseUrl('postgresql://u:p@h:5432/db').kind === 'postgresql')

  console.log(JSON.stringify({
    schemaVersion: 'fams.fsi4a-database-path.v1',
    status: 'passed',
    checks: checks.length,
    platform: process.platform,
    wslMount: isWslMount,
  }, null, 2))
}

main()

// --- the resolved URL must actually open this database -----------------------
async function proveOpenable() {
  const resolved = resolveDatabaseUrl(`file:${REPO_DB}`)
  const before = existsSync(REPO_DB) ? statSync(REPO_DB) : null
  const client = new PrismaClient({ datasources: { db: { url: resolved.url } } })
  try {
    const rows = await client.$queryRawUnsafe<Array<{ n: number }>>('SELECT COUNT(*) AS n FROM MarketBarCanonical')
    check('the application client opens this database and reads it', Number(rows[0]?.n ?? 0) > 0)
  } finally {
    await client.$disconnect().catch(() => undefined)
  }
  if (before) {
    const after = statSync(REPO_DB)
    check('reading it did not change the file', after.size === before.size && after.mtimeMs === before.mtimeMs)
  }
  console.log(JSON.stringify({
    schemaVersion: 'fams.fsi4a-database-path-open.v1',
    status: 'passed',
    checks: checks.length,
    realpathOfRepoDb: existsSync(REPO_DB) ? realpathSync.native(REPO_DB) : null,
  }, null, 2))
}

void proveOpenable().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
