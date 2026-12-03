import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export type ResolvedDatabaseUrl = {
  kind: 'sqlite' | 'postgresql' | 'unknown'
  raw: string
  url: string
  sqlitePath: string | null
}

export type SqliteJournalMode = 'WAL' | 'DELETE'

const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const PRISMA_ROOT = resolve(BACKEND_ROOT, 'prisma')

/**
 * WAL depends on reliable shared-memory and file-lock semantics. WSL's Windows-mounted
 * DrvFS paths do not provide the same guarantees as a native Linux filesystem, and a
 * multi-gigabyte database previously ended up with a header page count larger than the
 * physical file after running there in WAL mode. Default those paths to rollback-journal
 * mode. An operator may still choose an explicit supported mode when the storage contract
 * has been independently verified.
 */
export function resolveSqliteJournalMode(
  sqlitePath: string,
  override = process.env.FAMS_SQLITE_JOURNAL_MODE,
): SqliteJournalMode {
  const configured = override?.trim().toUpperCase()
  if (configured) {
    if (configured === 'WAL' || configured === 'DELETE') return configured
    throw new Error(`Unsupported FAMS_SQLITE_JOURNAL_MODE: ${override}. Expected WAL or DELETE.`)
  }
  const isWindowsMountedPath = process.platform === 'linux' && /^\/mnt\/[a-z]\//i.test(sqlitePath)
  return isWindowsMountedPath ? 'DELETE' : 'WAL'
}

/**
 * Resolve the database file to the exact spelling that works.
 *
 * The previous implementation lower-cased every `/mnt/<drive>/` path on Linux. That made a
 * repository checked out as `/mnt/c/workSpace` be addressed as `/mnt/c/workspace`, and the
 * SQLite engine then refuses to open it — the application could not read its own database
 * under WSL. DrvFS accepts both spellings and `realpath` preserves the alias, so `realpath`
 * alone cannot repair this. Mounted Windows paths are therefore resolved segment by segment
 * against their actual directory entries; no preferred casing is guessed or hard-coded.
 *
 * A path whose parent does not exist keeps the caller's remaining spelling so the resulting
 * create/error still points at the path they supplied.
 */
function restoreDrvFsEntryCasing(path: string) {
  if (process.platform !== 'linux' || !/^\/mnt\/[a-z](?:\/|$)/i.test(path)) return path

  const parts = path.split('/').filter(Boolean)
  if (parts.length < 2) return path
  let current = `/${parts[0]}/${parts[1]}`

  for (const suppliedPart of parts.slice(2)) {
    try {
      // DrvFS accepts a case-insensitive alias, while SQLite/Prisma can treat differently
      // cased aliases as different WAL/SHM identities. Read the parent directory and use the
      // spelling of the actual Windows directory entry instead of guessing upper or lower case.
      const entries = readdirSync(current)
      const exact = entries.find((entry) => entry === suppliedPart)
      const insensitive = entries.find((entry) => entry.toLocaleLowerCase('en-US') === suppliedPart.toLocaleLowerCase('en-US'))
      current = join(current, exact ?? insensitive ?? suppliedPart)
    } catch {
      // Once a parent does not exist there is no on-disk casing to recover. Preserve every
      // remaining caller-supplied segment so a future create/error still names their path.
      current = join(current, suppliedPart)
    }
  }
  return current
}

function canonicalizeExistingPath(path: string) {
  const configuredPath = process.env.FAMS_SQLITE_DATABASE_PATH?.trim()
  const selectedPath = configuredPath || path
  const correctlyCasedPath = restoreDrvFsEntryCasing(selectedPath)
  try {
    return existsSync(correctlyCasedPath) ? realpathSync.native(correctlyCasedPath) : correctlyCasedPath
  } catch {
    return correctlyCasedPath
  }
}

function defaultSqliteConnectionLimit(sqlitePath: string) {
  // SQLite WAL/SHM files on WSL DrvFS are not reliable when Prisma opens several
  // connections concurrently through the Windows mount. A single connection also
  // makes the connection-scoped busy_timeout pragma apply to every request.
  const isWindowsMountedPath = process.platform === 'linux' && /^\/mnt\/[a-z]\//i.test(sqlitePath)
  return isWindowsMountedPath ? 1 : 4
}

function withSqliteConnectionLimit(query: string, sqlitePath: string) {
  const params = new URLSearchParams(query)
  if (!params.has('connection_limit')) {
    const fallback = defaultSqliteConnectionLimit(sqlitePath)
    const configured = Number(process.env.FAMS_SQLITE_CONNECTION_LIMIT || fallback)
    params.set('connection_limit', String(Number.isInteger(configured) && configured > 0 ? configured : fallback))
  }
  return params.toString()
}

export function resolveDatabaseUrl(rawValue = process.env.DATABASE_URL || 'file:./dev.db'): ResolvedDatabaseUrl {
  if (!rawValue.startsWith('file:')) {
    return {
      kind: rawValue.startsWith('postgres') ? 'postgresql' : 'unknown',
      raw: rawValue,
      url: rawValue,
      sqlitePath: null,
    }
  }

  const value = rawValue.slice('file:'.length)
  const queryIndex = value.indexOf('?')
  const filePart = queryIndex >= 0 ? value.slice(0, queryIndex) : value
  const query = queryIndex >= 0 ? value.slice(queryIndex + 1) : ''
  const decoded = decodeURIComponent(filePart)
  const absolute = isAbsolute(decoded)
    ? decoded
    : decoded === './prisma/dev.db' || decoded === 'prisma/dev.db'
      ? resolve(BACKEND_ROOT, 'prisma/dev.db')
      : resolve(PRISMA_ROOT, decoded)
  const sqlitePath = canonicalizeExistingPath(absolute)
  const resolvedQuery = withSqliteConnectionLimit(query, sqlitePath)

  return {
    kind: 'sqlite',
    raw: rawValue,
    url: `file:${sqlitePath}${resolvedQuery ? `?${resolvedQuery}` : ''}`,
    sqlitePath,
  }
}

export function getBackendRoot() {
  return BACKEND_ROOT
}
