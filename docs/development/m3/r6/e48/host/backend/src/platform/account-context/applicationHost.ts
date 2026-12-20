import { AccountRepository, accountStorageSql, type TransactionClient } from './repository.js'
import { TwoStrategyApplicationService, type PlatformPrincipal } from '../../services/investment-workflow/twoStrategyApplicationService.js'
import { emptyPlanningSources, type PlanningSources } from './industryEtfAdapter.js'
import type { CaptureExtractor } from './capture.js'

export async function createAccountApplicationHost(options: {
  database: TransactionClient; closeDatabase: () => Promise<void>; principals: readonly PlatformPrincipal[];
  clock?: () => Date; sources?: PlanningSources; inputKind?: 'unverified' | 'synthetic_control' | 'authorized_archive';
  captureExtractor?:CaptureExtractor;
}) {
  return openAccountHost(options)
}

type CandidateOptions = Parameters<typeof createAccountApplicationHost>[0]
export async function attachExistingAccountApplicationHost(options: CandidateOptions) {
  if (!await existingAccountStorage(options.database)) return null
  return openAccountHost(options, 'attach_existing')
}

async function openAccountHost(options: CandidateOptions, storage: 'initialize_candidate' | 'attach_existing' = 'initialize_candidate') {
  if(options.inputKind==='synthetic_control'&&(process.env.FAMS_PLATFORM_CANDIDATE!=='1'
    ||process.env.FAMS_RESEARCH_SANDBOX!=='platform-candidate-v1'))throw Error('SYNTHETIC_SOURCE_REQUIRES_ISOLATION')
  const application = new TwoStrategyApplicationService(new AccountRepository(options.database, options.clock),
    options.clock, options.sources ?? emptyPlanningSources(), options.inputKind ?? 'unverified')
  const teardown=async()=>{try{await application.close()}finally{await options.closeDatabase()}}
  try{
    if(options.captureExtractor)application.configureCaptureExtractor(options.captureExtractor)
    if (storage === 'initialize_candidate') {
      await application.repository.initialize()
      for (const principal of options.principals) await application.recoverInterrupted(principal)
    }
  }catch(error){await teardown();throw error}
  let closing:Promise<void>|null=null
  return { application, close:()=>closing??=(teardown()) }
}

// Keep identifier boundaries. Removing every space also accepts "before Hash" as beforeHash.
function storageSignature(sql: string) {
  const tokens = sql.match(/"[^"]*"|`[^`]*`|[a-zA-Z_][a-zA-Z_0-9]*|\S/g) ?? []
  return tokens.map(token => {
    const quoted = /^(?:"(\w+)"|`(\w+)`)$/.exec(token)
    const name = quoted && (quoted[1] ?? quoted[2])
    return name && identifiers.has(name.toLowerCase()) ? name.toLowerCase() : token.toLowerCase()
  }).join(' ')
}

const repositoryTables = accountStorageSql.filter(sql => sql.startsWith('CREATE TABLE'))
  .map(sql => sql.replace(' IF NOT EXISTS', ''))
const names = repositoryTables.map(sql => sql.split(' ')[2])
// Only identifiers in the trusted schema may be unquoted, never types or constraints.
const identifiers = new Set(repositoryTables.flatMap(sql =>
  (sql.match(/\b(?:Platform[A-Z]\w*|[a-z]\w*)\b/g) ?? []).map(name => name.toLowerCase())))
const prismaTables = repositoryTables.map(sql => sql
  .replace('PlatformCandidateMutex (id INTEGER PRIMARY KEY,', 'PlatformCandidateMutex (id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,')
  .replace('PlatformAccountAudit (id TEXT PRIMARY KEY,', 'PlatformAccountAudit (id TEXT NOT NULL PRIMARY KEY,'))
const storageLayouts = [repositoryTables, prismaTables].map(tables => tables.map(storageSignature))

async function existingAccountStorage(database: TransactionClient) {
  try {
    const rows = await database.$queryRawUnsafe<Array<{ name: string; sql: string; type: string }>>(
      "SELECT name, sql, type FROM sqlite_schema WHERE (name GLOB 'Platform*' AND type IN ('table', 'view'))"
      + " OR (tbl_name GLOB 'Platform*' AND type = 'trigger')")
    if (rows.length !== names.length || rows.some(row => row.type !== 'table')) return false
    const actual = new Map(rows.map(row => [row.name, storageSignature(row.sql)]))
    // A database must match one complete layout, not a per-table mix of the two.
    if (!storageLayouts.some(layout => names.every((name, i) => actual.get(name) === layout[i]))) return false
    for (const name of names) {
      const indexes = await database.$queryRawUnsafe<Array<{ origin: string; unique: unknown; partial: unknown }>>(
        `PRAGMA index_list('${name}')`)
      const unique = indexes.filter(row => String(row.unique) === '1')
      if (name === 'PlatformCandidateMutex') {
        if (unique.length !== 0) return false
      } else if (unique.length !== 1 || unique[0].origin !== 'pk' || String(unique[0].partial) !== '0') return false
    }
    const mutex = await database.$queryRawUnsafe<Array<{ id: unknown; value: unknown }>>('SELECT id,value FROM PlatformCandidateMutex')
    return mutex.length === 1 && String(mutex[0].id) === '1' && String(mutex[0].value) === '0'
  } catch { return false }
}
