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

async function existingAccountStorage(database: TransactionClient) {
  const expected = accountStorageSql.filter(sql => sql.startsWith('CREATE TABLE')).map(sql => sql.replace(' IF NOT EXISTS', ''))
  const names = expected.map(sql => sql.split(' ')[2])
  const normalize = (sql: string) => sql.replace(/["`]/g, '').replace(/\s+/g, '').toLowerCase()
  try {
    const rows = await database.$queryRawUnsafe<Array<{ name: string; sql: string; type: string }>>(
      "SELECT name, sql, type FROM sqlite_schema WHERE name GLOB 'Platform*' AND type IN ('table', 'view')")
    if (rows.length !== names.length || rows.some(row => row.type !== 'table' || !names.includes(row.name)
      || normalize(row.sql) !== normalize(expected[names.indexOf(row.name)]))) return false
    for (const name of names.filter(name => name !== 'PlatformCandidateMutex')) {
      const indexes = await database.$queryRawUnsafe<Array<{ origin: string; unique: unknown; partial: unknown }>>(
        `PRAGMA index_list('${name}')`)
      if (indexes.filter(row => row.origin === 'pk' && String(row.unique) === '1' && String(row.partial) === '0').length !== 1)
        return false
    }
    const mutex = await database.$queryRawUnsafe<Array<{ id: unknown; value: unknown }>>('SELECT id,value FROM PlatformCandidateMutex')
    return mutex.length === 1 && String(mutex[0].id) === '1' && String(mutex[0].value) === '0'
  } catch { return false }
}
