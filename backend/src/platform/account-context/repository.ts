import { randomUUID } from 'node:crypto'
import { hash, fail, type Snapshot, type Policy, type Assignment, type Mutation, type MutationV2 } from './contracts.js'
import type { StrategyInstance, CandidateRecord, AccountValuation, ManagedSlice, CashCoverage } from './instances.js'
import type { RoleAllocationState } from './coreSwingContracts.js'
import type { TransitionManagement } from './accountTransition.js'
import type { TransitionReconciliation } from './transitionContracts.js'
import type {AuditWindowRow} from './operationAudit.js'

export interface SqlClient {
  $executeRawUnsafe(query: string, ...values: any[]): Promise<number>
  $queryRawUnsafe<T = unknown>(query: string, ...values: any[]): Promise<T>
}
export interface TransactionClient extends SqlClient {
  $transaction<T>(work: (tx: SqlClient) => Promise<T>, options?: { maxWait?: number; timeout?: number }): Promise<T>
}
export type AccountContext = {
  revision: number
  snapshotVersion: number
  policyVersion: number
  sliceVersion: number
  snapshot: Snapshot | null
  policy: Policy | null
  assignment: Assignment | null
  instances?: Record<string, StrategyInstance>
  candidateVersion?: number
  candidates?: Record<string, CandidateRecord>
  valuation?: AccountValuation | null
  managedSlices?: ManagedSlice[]
  instanceId?: string
  cashCoverage?: CashCoverage
  roleVersion?: number
  roleAllocationSet?: RoleAllocationState | null
  seriesVersion?: number
  activeSeriesId?: string | null
  factCoverage?: { snapshotId:string; sourceSetSha256:string; holdingsComplete:boolean; ordersComplete:boolean; sourceRef:string; confirmedAt:string }
  transitionManagement?: TransitionManagement
  transitionFactCoverage?: { snapshotId:string; sourceSetSha256:string;
    rows:TransitionReconciliation['coverage']['transitionRows']; cashProof:TransitionReconciliation['cashProof'];
    inheritedFrom?:{snapshotId:string;sourceSetSha256:string;coverageSha256:string} }
  transitionUnresolvedCashProofs?:Array<NonNullable<TransitionReconciliation['cashProof']>>
  transitionSettlementContinuations?:Array<{
    row:Extract<TransitionReconciliation['coverage']['transitionRows'][number],{kind:'included_settlement'}>
    originReconciliationId:string;originSnapshotId:string;cashMaterialSha256:string|null;bridgeSha256:string;availableAt?:string
  }>
  transitionFactWatermarks?:{observedThrough:string|null;economicAppliedThrough:string|null}
  transitionTransferCoverage?:Array<{partKey:string;snapshotId:string;sourceSetSha256:string;cashMaterialSha256:string;
    included:boolean;proofKind:'verified_legacy_delta'|'verified_source_availability'|'verified_spend_continuity';previousProofSha256:string}>
}
export const emptyContext = (): AccountContext => ({ revision: 0, snapshotVersion: 0, policyVersion: 0, sliceVersion: 0, snapshot: null, policy: null, assignment: null })
export function hasCompleteFactCoverage(ctx:AccountContext):boolean{
  return Boolean(ctx.snapshot&&ctx.factCoverage?.holdingsComplete&&ctx.factCoverage.ordersComplete
    &&ctx.factCoverage.snapshotId===ctx.snapshot.snapshotId&&ctx.factCoverage.sourceSetSha256===ctx.snapshot.sourceSetSha256)
}

// Storage is explicitly initialized before serving, never from a read handler.
export const accountStorageSql = [
  'CREATE TABLE IF NOT EXISTS PlatformCandidateMutex (id INTEGER PRIMARY KEY, value INTEGER NOT NULL)',
  'INSERT OR IGNORE INTO PlatformCandidateMutex(id,value) VALUES(1,0)',
  'CREATE TABLE IF NOT EXISTS PlatformAccountContext (principalId TEXT NOT NULL, accountId TEXT NOT NULL, revision INTEGER NOT NULL, dataJson TEXT NOT NULL, PRIMARY KEY(principalId,accountId))',
  'CREATE TABLE IF NOT EXISTS PlatformAccountCommand (principalId TEXT NOT NULL, commandKey TEXT NOT NULL, accountId TEXT NOT NULL, requestHash TEXT NOT NULL, resultJson TEXT NOT NULL, PRIMARY KEY(principalId,commandKey))',
  'CREATE TABLE IF NOT EXISTS PlatformAccountEntity (principalId TEXT NOT NULL, accountId TEXT NOT NULL, kind TEXT NOT NULL, entityId TEXT NOT NULL, dataJson TEXT NOT NULL, PRIMARY KEY(principalId,accountId,kind,entityId))',
  'CREATE TABLE IF NOT EXISTS PlatformAccountAudit (id TEXT PRIMARY KEY, principalId TEXT NOT NULL, accountId TEXT NOT NULL, action TEXT NOT NULL, payloadHash TEXT NOT NULL, beforeHash TEXT NOT NULL, afterHash TEXT NOT NULL, confirmationJson TEXT, recordedAt TEXT NOT NULL)',
]

type EntityRow = { entityId: string; dataJson: string }
const transactionTails=new WeakMap<TransactionClient,Promise<void>>()
export class AccountRepository {
  constructor(readonly db: TransactionClient, private readonly clock: () => Date = () => new Date()) {}

  async transaction<T>(work:(tx:SqlClient)=>Promise<T>,options?:{maxWait?:number;timeout?:number}):Promise<T>{
    // SQLite's connector can block an active callback while starting a competing
    // interactive transaction. Queue starts per client; database CAS stays authoritative.
    const previous=transactionTails.get(this.db)??Promise.resolve()
    let release!:()=>void
    const current=new Promise<void>(resolve=>{release=resolve})
    transactionTails.set(this.db,current)
    await previous
    try{return await this.db.$transaction(work,options)}
    finally{release();if(transactionTails.get(this.db)===current)transactionTails.delete(this.db)}
  }

  async initialize() {
    for (const sql of accountStorageSql) await this.db.$executeRawUnsafe(sql)
  }

  async operationAuditWindow(principalId:string,accountId:string,before:string|null):Promise<AuditWindowRow[]>{
    // Materialize only indexed rowids before applying domain filters. Sparse accounts
    // therefore cannot make a page scan an unbounded number of other accounts' rows.
    return this.db.$queryRawUnsafe<AuditWindowRow[]>(
      `WITH audit_window AS MATERIALIZED (
        SELECT rowid AS position FROM PlatformAccountAudit WHERE rowid ${before===null?'<=':'<'} CAST(? AS INTEGER)
        ORDER BY rowid DESC LIMIT 500
      ) SELECT CAST(w.position AS TEXT) AS position,a.id,a.action,a.payloadHash,a.beforeHash,a.afterHash,a.recordedAt,
        CASE WHEN length(a.confirmationJson)<=16384 THEN a.confirmationJson ELSE NULL END AS confirmationJson,
        CASE WHEN length(a.confirmationJson)>16384 THEN 1 ELSE 0 END AS confirmationOversize
        FROM audit_window w LEFT JOIN PlatformAccountAudit a ON a.rowid=w.position AND a.principalId=? AND a.accountId=?
        ORDER BY w.position DESC`,before??'9223372036854775807',principalId,accountId)
  }

  async read(principalId: string, accountId: string, tx: SqlClient = this.db): Promise<AccountContext> {
    const rows = await tx.$queryRawUnsafe<Array<{ dataJson: string }>>(
      'SELECT dataJson FROM PlatformAccountContext WHERE principalId=? AND accountId=?', principalId, accountId)
    return rows.length ? JSON.parse(rows[0].dataJson) : emptyContext()
  }

  async accounts(principalId: string) {
    const rows = await this.db.$queryRawUnsafe<Array<{ accountId: string; dataJson: string }>>(
      'SELECT accountId,dataJson FROM PlatformAccountContext WHERE principalId=? ORDER BY accountId', principalId)
    return rows.map(row => ({ accountId: row.accountId, context: JSON.parse(row.dataJson) as AccountContext }))
  }

  async entity<T>(principalId: string, accountId: string, kind: string, id: string, tx: SqlClient = this.db): Promise<T | null> {
    const rows = await tx.$queryRawUnsafe<EntityRow[]>(
      'SELECT entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? AND accountId=? AND kind=? AND entityId=?',
      principalId, accountId, kind, id)
    return rows.length ? JSON.parse(rows[0].dataJson) : null
  }

  async entities<T>(principalId: string, accountId: string, kind: string, tx: SqlClient = this.db): Promise<Array<T & { id: string }>> {
    const rows = await tx.$queryRawUnsafe<EntityRow[]>(
      'SELECT entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? AND accountId=? AND kind=? ORDER BY rowid DESC',
      principalId, accountId, kind)
    return rows.map(row => ({ ...JSON.parse(row.dataJson), id: row.entityId }))
  }

  async put(tx: SqlClient, principalId: string, accountId: string, kind: string, id: string, value: unknown) {
    if (['snapshot-history','managed-slice-interval','holding-archive','performance-ledger','performance-flow',
      'role-allocation-history','performance-series','coordinated-plan',
      'transition-policy','transition-plan','transition-decision','transition-transfer-link',
      'transition-event-evidence','transition-reconciliation','transition-event-alias',
      'transition-transfer-part','transition-transfer-source','transition-funding-binding','transition-funding-batch','transition-source-reconciliation'].includes(kind)) {
      const previous = await this.entity(principalId, accountId, kind, id, tx)
      if (previous !== null) {
        if (hash(previous) !== hash(value)) fail('IMMUTABLE_HISTORY_CONFLICT')
        return
      }
    }
    await tx.$executeRawUnsafe(
      'INSERT INTO PlatformAccountEntity(principalId,accountId,kind,entityId,dataJson) VALUES(?,?,?,?,?) ON CONFLICT(principalId,accountId,kind,entityId) DO UPDATE SET dataJson=excluded.dataJson',
      principalId, accountId, kind, id, JSON.stringify(value))
  }

  async hasExecutionSourceRow(principalId:string,accountId:string,evidenceRef:string,eventType:string,tx:SqlClient=this.db){
    // Older accepted facts predate the auxiliary row index. Never rewrite their
    // receipts, and never let a new broker ID turn the same source row into a new fact.
    const rows=await tx.$queryRawUnsafe<Array<{entityId:string}>>(
      "SELECT entityId FROM PlatformAccountEntity WHERE principalId=? AND accountId=? AND kind='execution-fact' AND json_extract(dataJson,'$.evidenceRef')=? AND json_extract(dataJson,'$.eventType')=? LIMIT 1",
      principalId,accountId,evidenceRef,eventType)
    return rows.length>0
  }

  async command<T>(principalId: string, input: Mutation | MutationV2, work: (tx: SqlClient, context: AccountContext) => Promise<T>): Promise<T> {
    const requestHash = hash({ ...input, principalId })
    return this.transaction(async tx => {
      // Acquire SQLite's writer reservation before reading balances or versions.
      await tx.$executeRawUnsafe('UPDATE PlatformCandidateMutex SET value=value WHERE id=1')
      const previous = await tx.$queryRawUnsafe<Array<{ accountId: string; requestHash: string; resultJson: string }>>(
        'SELECT accountId,requestHash,resultJson FROM PlatformAccountCommand WHERE principalId=? AND commandKey=?', principalId, input.idempotencyKey)
      if (previous.length) {
        if (previous[0].accountId !== input.accountId || previous[0].requestHash !== requestHash) fail('IDEMPOTENCY_CONFLICT')
        return JSON.parse(previous[0].resultJson) as T
      }
      const context = await this.read(principalId, input.accountId, tx)
      const before = hash(context)
      for (const [expected, actual] of [
        [input.expectedSnapshotVersion, context.snapshotVersion],
        ['expectedPolicyVersion' in input ? input.expectedPolicyVersion : null, context.policyVersion],
        [input.expectedSliceVersion, context.sliceVersion],
      ]) if (expected !== null && expected !== actual) fail('VERSION_CONFLICT')
      const result = await work(tx, context)
      const changed = before !== hash(context)
      if (changed) {
        const oldRevision = context.revision
        context.revision++
        if (oldRevision === 0) {
          await tx.$executeRawUnsafe('INSERT INTO PlatformAccountContext(principalId,accountId,revision,dataJson) VALUES(?,?,?,?)',
            principalId, input.accountId, context.revision, JSON.stringify(context))
        } else {
          const count = await tx.$executeRawUnsafe('UPDATE PlatformAccountContext SET revision=?,dataJson=? WHERE principalId=? AND accountId=? AND revision=?',
            context.revision, JSON.stringify(context), principalId, input.accountId, oldRevision)
          if (count !== 1) fail('VERSION_CONFLICT')
        }
      }
      await tx.$executeRawUnsafe('INSERT INTO PlatformAccountAudit(id,principalId,accountId,action,payloadHash,beforeHash,afterHash,confirmationJson,recordedAt) VALUES(?,?,?,?,?,?,?,?,?)',
        randomUUID(), principalId, input.accountId, input.action, input.payloadSha256, before, hash(context),
        input.confirmation ? JSON.stringify(input.confirmation) : null, this.clock().toISOString())
      await tx.$executeRawUnsafe('INSERT INTO PlatformAccountCommand(principalId,commandKey,accountId,requestHash,resultJson) VALUES(?,?,?,?,?)',
        principalId, input.idempotencyKey, input.accountId, requestHash, JSON.stringify(result))
      return result
    }, { maxWait: 10000, timeout: 10000 }).catch((error:unknown)=>{
      const value=error as {code?:string;message?:string}
      if(['P1008','P2034'].includes(value?.code??'')||/SQLITE_BUSY|database is locked|Unable to start a transaction in the given time/i.test(value?.message??''))
        throw new Error('ACCOUNT_WRITE_CONFLICT',{cause:error})
      throw error
    })
  }
}
