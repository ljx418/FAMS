/**
 * FSI-6A: SQLite index-integrity evidence, classification and repair planning.
 *
 * Three rules govern everything in this module:
 *
 *   1. A conclusion about integrity is only ever drawn from a STABLE COPY. A main database
 *      file that a writer is changing cannot be inspected directly, because the answer would
 *      describe a file state that never existed.
 *   2. A repair is eligible ONLY for an index-only defect. A table-tree problem, a second
 *      unrelated index, an unreadable row or any output this module does not understand
 *      blocks. Unknown is never "probably fine".
 *   3. The repair plan is DATA, not SQL. The plan names an index; the executor derives the
 *      `REINDEX` statement itself from an allowlisted identifier. No SQL text is ever read
 *      from a plan file and executed.
 *
 * Economic data is immutable. Rebuilding an index changes no row of any table.
 */
import { createHash } from 'node:crypto'

export type IntegrityClassification =
  | 'integrity_ok'
  | 'index_only_defect'
  | 'table_defect'
  | 'multiple_index_defects'
  | 'unclassified'

/** The ONLY output that means "this database is healthy". */
export const INTEGRITY_OK_MARKER = 'ok'

export type IntegrityFindingKind =
  | 'index_missing_entry'
  | 'index_wrong_entry_count'
  | 'page_fragmentation'
  | 'page_btree_error'
  | 'page_never_used'
  | 'unique_constraint_failed'
  | 'null_value_in_row'
  | 'row_missing_from_table'
  | 'unclassified'

export interface IntegrityFinding {
  kind: IntegrityFindingKind
  /** The index a finding belongs to, when the output names one. */
  indexName: string | null
  /** The table a finding belongs to, when the output names one. */
  tableName: string | null
  raw: string
}

export interface IntegrityClassificationResult {
  classification: IntegrityClassification
  /** True only for exactly one index-only defect on a declared index. */
  repairEligible: boolean
  indexNames: string[]
  tableNames: string[]
  findings: IntegrityFinding[]
  /** Human-readable reasons, one per decision the classifier made. */
  reasons: string[]
  messageCount: number
}

/** Findings that describe a TABLE's own tree or rows. These always block. */
const TABLE_FINDING_KINDS: IntegrityFindingKind[] = [
  'page_btree_error', 'page_never_used', 'unique_constraint_failed',
  'null_value_in_row', 'row_missing_from_table',
]

/**
 * Classify one `PRAGMA integrity_check` line.
 *
 * The section header (`*** in database main ***`) is structure, not a finding.
 */
export function classifyIntegrityLine(raw: string): IntegrityFinding | null {
  const line = raw.trim()
  if (!line) return null
  // SQLite's success marker. It is not a finding.
  if (line === 'ok') return null
  if (/^\*\*\* in database .* \*\*\*$/.test(line)) return null

  // "row 12 missing from index MarketDataCoverage_symbol_market_status_idx"
  const missingEntry = /^row \d+ missing from index (.+)$/.exec(line)
  if (missingEntry) return { kind: 'index_missing_entry', indexName: missingEntry[1]!.trim(), tableName: null, raw: line }

  // "wrong # of entries in index MarketDataCoverage_symbol_market_status_idx"
  const wrongCount = /^wrong # of entries in index (.+)$/.exec(line)
  if (wrongCount) return { kind: 'index_wrong_entry_count', indexName: wrongCount[1]!.trim(), tableName: null, raw: line }

  // "Fragmentation of 29 bytes reported as 0 on page 3" — free-space accounting, not a
  // missing row. It is recorded, and the post-repair integrity check still has to be clean.
  const fragmentation = /^Fragmentation of \d+ bytes reported as \d+ on page \d+$/.exec(line)
  if (fragmentation) return { kind: 'page_fragmentation', indexName: null, tableName: null, raw: line }

  // "Page 123: btreeInitPage() returns error code 11"
  const btreeError = /^Page \d+: /.exec(line)
  if (btreeError) return { kind: 'page_btree_error', indexName: null, tableName: null, raw: line }

  // "Page 45 is never used" / "Page 2: never used"
  const neverUsed = /^Page \d+(?::| is) never used$/.exec(line)
  if (neverUsed) return { kind: 'page_never_used', indexName: null, tableName: null, raw: line }

  // "2nd reference to page 3" — a page is claimed twice, which is a page-level defect.
  const secondReference = /^\d+(?:st|nd|rd|th) reference to page \d+$/.exec(line)
  if (secondReference) return { kind: 'page_btree_error', indexName: null, tableName: null, raw: line }

  // "UNIQUE constraint failed: MarketBarCanonical.symbol, MarketBarCanonical.market"
  const unique = /^UNIQUE constraint failed: (.+)$/.exec(line)
  if (unique) {
    const table = unique[1]!.split(',')[0]!.trim().split('.')[0]!
    return { kind: 'unique_constraint_failed', indexName: null, tableName: table || null, raw: line }
  }

  // "NULL value in MarketBarCanonical.closePrice column in row 12"
  const nullValue = /^NULL value in ([^ ]+) column in row \d+$/.exec(line)
  if (nullValue) {
    const table = nullValue[1]!.split('.')[0]!
    return { kind: 'null_value_in_row', indexName: null, tableName: table || null, raw: line }
  }

  // "row 12 missing from table MarketBarCanonical"
  const missingRow = /^row \d+ missing from table (.+)$/.exec(line)
  if (missingRow) return { kind: 'row_missing_from_table', indexName: null, tableName: missingRow[1]!.trim(), raw: line }

  return { kind: 'unclassified', indexName: null, tableName: null, raw: line }
}

/**
 * Classify the COMPLETE output of an integrity check.
 *
 * Health is EXACT: the output must be the single success marker `ok`. Every other line is
 * a finding, and every finding other than a strictly understood index-entry problem blocks
 * a repair. In particular a page-accounting line ("Fragmentation of N bytes reported as M
 * on page P") is NOT a benign note: it is a defect this module does not understand, and a
 * database that reports it is not healthy.
 *
 * `declaredIndexes` is the set of index names that exist in the inspected database. A
 * finding that names an index outside that set is not understood, and blocks.
 */
export function classifyIntegrityOutput(
  output: string[],
  declaredIndexes: string[] = [],
): IntegrityClassificationResult {
  const findings: IntegrityFinding[] = []
  const lines: string[] = []
  for (const entry of output) {
    // One `integrity_check` row may carry several lines: the section header and the
    // message below it arrive together.
    for (const line of String(entry).split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      lines.push(trimmed)
      const finding = classifyIntegrityLine(trimmed)
      if (finding) findings.push(finding)
    }
  }

  const indexNames = [...new Set(findings.map((finding) => finding.indexName).filter((name): name is string => Boolean(name)))]
  const tableNames = [...new Set(findings.map((finding) => finding.tableName).filter((name): name is string => Boolean(name)))]
  const reasons: string[] = []

  // Health is exact: the whole output must be the single success marker.
  if (lines.length === 1 && lines[0] === INTEGRITY_OK_MARKER) {
    return {
      classification: 'integrity_ok',
      repairEligible: false,
      indexNames: [], tableNames: [], findings: [], reasons: ['integrity_check_reported_ok'],
      messageCount: 0,
    }
  }
  if (lines.length === 0) {
    return {
      classification: 'unclassified',
      repairEligible: false,
      indexNames: [], tableNames: [], findings: [],
      reasons: ['integrity_check_returned_no_output'],
      messageCount: 0,
    }
  }

  const tableFindings = findings.filter((finding) => TABLE_FINDING_KINDS.includes(finding.kind))
  const unclassified = findings.filter((finding) => finding.kind === 'unclassified')
  const unknownIndex = indexNames.filter((name) => declaredIndexes.length > 0 && !declaredIndexes.includes(name))
  const fragmentation = findings.filter((finding) => finding.kind === 'page_fragmentation')

  if (unclassified.length > 0) {
    reasons.push(`unclassified_output:${unclassified.length}`)
  }
  if (tableFindings.length > 0) {
    reasons.push(`table_level_defect:${tableFindings.length}`)
  }
  if (unknownIndex.length > 0) {
    reasons.push(`index_not_declared_in_schema:${unknownIndex.join(',')}`)
  }
  if (fragmentation.length > 0) {
    // Page accounting is a defect this module does not understand. It is NOT a note, and it
    // is NOT repair eligible, on its own or mixed with index findings.
    reasons.push(`page_accounting_defect:${fragmentation.length}`)
  }

  const blocking = unclassified.length > 0 || tableFindings.length > 0 || unknownIndex.length > 0 || fragmentation.length > 0
  if (blocking) {
    const classification: IntegrityClassification = unclassified.length > 0 && tableFindings.length === 0 && fragmentation.length === 0
      ? 'unclassified'
      : 'table_defect'
    return { classification, repairEligible: false, indexNames, tableNames, findings, reasons, messageCount: findings.length }
  }

  if (indexNames.length === 0) {
    // Findings that are not index-entry problems: nothing may be repaired.
    return {
      classification: 'unclassified',
      repairEligible: false,
      indexNames, tableNames, findings,
      reasons: [...reasons, 'no_index_entry_defect_present'],
      messageCount: findings.length,
    }
  }
  if (indexNames.length > 1) {
    reasons.push(`multiple_indexes_affected:${indexNames.sort().join(',')}`)
    return {
      classification: 'multiple_index_defects',
      repairEligible: false, indexNames, tableNames, findings, reasons,
      messageCount: findings.length,
    }
  }
  reasons.push(`single_index_defect:${indexNames[0]}`)
  return {
    classification: 'index_only_defect',
    repairEligible: true,
    indexNames, tableNames, findings, reasons,
    messageCount: findings.length,
  }
}

/** A strict SQLite identifier. Nothing else may ever reach a statement. */
export const SQLITE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/

/** The statement the executor may run. It is DERIVED, never read from a plan. */
export function reindexStatementFor(indexName: string): string {
  if (!SQLITE_IDENTIFIER.test(indexName)) throw new Error(`fsi6a_index_name_not_allowlisted:${indexName}`)
  return `REINDEX "${indexName}"`
}

export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')

/** A canonical JSON form: object keys sorted, so a digest never depends on key order. */
export function canonicalJson(value: unknown): string {
  const canonical = (input: unknown): unknown => Array.isArray(input)
    ? input.map(canonical)
    : input && typeof input === 'object'
      ? Object.fromEntries(Object.entries(input as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right)).map(([key, entry]) => [key, canonical(entry)]))
      : input
  return JSON.stringify(canonical(value))
}

export const digestOf = (value: unknown): string => sha256(canonicalJson(value))

/** The tables whose content must never change because of an index rebuild. */
export const PROTECTED_TABLES = [
  'MarketDataCoverage',
  'MarketBarCanonical',
  'MarketTradeabilityDaily',
  'ForwardShadowRun',
  'ForwardShadowObservation',
  'ForwardShadowNavSnapshot',
  'ForwardShadowVirtualExecution',
  'ForwardShadowPortfolio',
  'Position',
  'Transaction',
  'AdviceExecution',
  'Operation',
] as const

export interface TableDigest {
  table: string
  rowCount: number
  digest: string
}

/**
 * The digest of one table's rows. Every column, ordered by rowid: value, not shape.
 *
 * The rows are hashed INCREMENTALLY and streamed when the driver can stream them. A
 * production table has millions of rows, and materialising them as one JSON string is not
 * possible: the string would exceed the engine's maximum length.
 */
export function tableDigest(db: {
  prepare: (sql: string) => {
    all: (...params: unknown[]) => unknown[]
    iterate?: (...params: unknown[]) => IterableIterator<unknown>
  }
}, table: string): TableDigest {
  const statement = db.prepare(`SELECT * FROM "${table}" ORDER BY rowid`)
  const hash = createHash('sha256')
  let rowCount = 0
  const rows = typeof statement.iterate === 'function' ? statement.iterate() : statement.all()
  for (const row of rows) {
    hash.update(canonicalJson(row))
    hash.update('\n')
    rowCount += 1
  }
  return { table, rowCount, digest: hash.digest('hex') }
}

/** The digest of every declared schema object. */
export function schemaDigest(db: {
  prepare: (sql: string) => { all: (...params: unknown[]) => unknown[] }
}): string {
  const objects = db.prepare(
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
  ).all()
  return digestOf(objects)
}

export interface IndexIdentity {
  name: string
  tableName: string
  sql: string | null
  rootPage: number
}

/** The identity of one declared index. */
export function indexIdentity(db: {
  prepare: (sql: string) => { get: (...params: unknown[]) => Record<string, unknown> | undefined }
}, indexName: string): IndexIdentity | null {
  const row = db.prepare(
    "SELECT name, tbl_name, sql, rootpage FROM sqlite_master WHERE type='index' AND name = ?",
  ).get(indexName) as { name: string; tbl_name: string; sql: string | null; rootpage: number } | undefined
  if (!row) return null
  return { name: row.name, tableName: row.tbl_name, sql: row.sql, rootPage: row.rootpage }
}

/**
 * The identity of every declared index: name, owning table and DDL.
 *
 * This is the fingerprint the readiness view compares against the persisted evidence. A new
 * unrelated TABLE does not invalidate the index evidence; a changed, dropped or added INDEX
 * does, because that is exactly what the evidence speaks about.
 */
export function indexSchema(db: {
  prepare: (sql: string) => { all: (...params: unknown[]) => unknown[] }
}): Array<{ name: string; tableName: string; ddl: string | null }> {
  const rows = db.prepare(
    "SELECT name, tbl_name, sql FROM sqlite_master WHERE type='index' ORDER BY name",
  ).all() as Array<{ name: string; tbl_name: string; sql: string | null }>
  return rows.map((row) => ({ name: row.name, tableName: row.tbl_name, ddl: row.sql }))
}

/** Every index name declared in the database. */
export function declaredIndexNames(db: {
  prepare: (sql: string) => { all: (...params: unknown[]) => unknown[] }
}): string[] {
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all() as Array<{ name: string }>
  return rows.map((row) => row.name).sort()
}

/** What is known about the writer lock of a database. */
export interface WriterLockInspection {
  present: boolean
  path: string
  pid: number | null
  acquiredAt: string | null
  nonce: string | null
  /** Whether the PID can be seen from inside the current OS namespace. */
  pidVisible: boolean
  /**
   * Why the lock is what it is.
   *
   * `ownership_unknown` is the important one: a PID that WSL cannot see may be a Windows-side
   * process. Such a lock is NEVER stale and is NEVER auto-cleared.
   */
  ownership: 'no_lock_present' | 'owner_visible_alive' | 'ownership_unknown' | 'lock_owner_not_visible' | 'lock_owner_dead'
}

/** Is a PID visible from inside this process namespace? */
export function processVisible(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (error: any) { return error?.code === 'EPERM' }
}

/**
 * Inspect the writer lock of a database. The lock is READ, never modified: this function
 * never renames, deletes or recovers it.
 */
export function inspectWriterLock(databasePath: string, readFile: (path: string) => string, exists: (path: string) => boolean): WriterLockInspection {
  const lockPath = `${databasePath}.writer.lock`
  const base: WriterLockInspection = {
    present: false, path: lockPath, pid: null, acquiredAt: null, nonce: null,
    pidVisible: false, ownership: 'no_lock_present',
  }
  if (!exists(lockPath)) return base
  let metadata: { pid?: number; acquiredAt?: string; nonce?: string }
  try {
    metadata = JSON.parse(readFile(lockPath)) as { pid?: number; acquiredAt?: string; nonce?: string }
  } catch {
    return { ...base, present: true, ownership: 'lock_owner_not_visible' }
  }
  const pid = metadata.pid ?? null
  if (pid === null) return { ...base, present: true, ownership: 'lock_owner_not_visible' }
  const visible = processVisible(pid)
  const shared = {
    ...base, present: true, pid,
    acquiredAt: metadata.acquiredAt ?? null, nonce: metadata.nonce ?? null,
    pidVisible: visible,
  }
  if (visible) return { ...shared, ownership: 'owner_visible_alive' }
  // The PID cannot be seen from here. It may be a Windows-side writer: ownership is UNKNOWN.
  return { ...shared, ownership: 'ownership_unknown' }
}
