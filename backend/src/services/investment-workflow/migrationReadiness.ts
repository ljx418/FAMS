/**
 * Read-only detection of whether the FSI-1 tables exist yet.
 *
 * A missing table is a NORMAL, REPORTED state:
 * `readiness` says `migrationReady: false` with the exact statement to run, and the
 * endpoints that would need the tables answer with a structured MIGRATION_REQUIRED error
 * instead of an unhandled Prisma P2021.
 *
 * Detection is a single read-only query against sqlite_master. It never creates, alters or
 * migrates anything.
 */
import { prisma } from '../../db/prisma.js'

export const FSI1_TABLES = ['AssetStrategyAssignment', 'ForwardShadowRun', 'ForwardShadowObservation'] as const

export const MIGRATION_SQL_PATH = 'backend/prisma/manual-migrations/20261018_fsi1_c4_forward_shadow.sql'

export const MIGRATION_GUIDE = {
  sqlPath: MIGRATION_SQL_PATH,
  backup: 'sqlite3 backend/prisma/dev.db ".timeout 120000" ".backup \'backend/prisma/dev.db.bak-fsi1\'"',
  dryRun: 'fsi1_tmp_db=$(mktemp --suffix=.db /tmp/fams-fsi1-migration-XXXXXX); sqlite3 backend/prisma/dev.db ".timeout 120000" ".backup \'$fsi1_tmp_db\'"; sqlite3 "$fsi1_tmp_db" ".bail on" ".read backend/prisma/manual-migrations/20261018_fsi1_c4_forward_shadow.sql"; sqlite3 "$fsi1_tmp_db" "SELECT name FROM sqlite_master WHERE type=\'table\' AND name IN (\'AssetStrategyAssignment\',\'ForwardShadowRun\',\'ForwardShadowObservation\') ORDER BY name;"; rm -f "$fsi1_tmp_db"',
  apply: 'sqlite3 backend/prisma/dev.db ".bail on" ".timeout 60000" "PRAGMA foreign_keys=ON;" "BEGIN IMMEDIATE;" ".read backend/prisma/manual-migrations/20261018_fsi1_c4_forward_shadow.sql" "COMMIT;"',
  verify: 'sqlite3 backend/prisma/dev.db "SELECT name FROM sqlite_master WHERE type=\'table\' AND name IN (\'AssetStrategyAssignment\',\'ForwardShadowRun\',\'ForwardShadowObservation\') ORDER BY name;"',
  rollback: 'sqlite3 backend/prisma/dev.db "DROP TABLE IF EXISTS ForwardShadowObservation; DROP TABLE IF EXISTS ForwardShadowRun; DROP TABLE IF EXISTS AssetStrategyAssignment;"',
  note: '迁移是纯新增（CREATE TABLE IF NOT EXISTS + CREATE INDEX）。WAL 模式下必须用 SQLite .backup 生成一致性备份，不能裸复制正在使用的 dev.db。',
}

export interface SchemaReadiness {
  migrationReady: boolean
  presentTables: string[]
  missingTables: string[]
  guide: typeof MIGRATION_GUIDE
}

/**
 * Which of the FSI-1 tables exist. Cached only after a successful detection so a table
 * created by the operator later is picked up without a restart.
 */
export async function detectSchemaReadiness(): Promise<SchemaReadiness> {
  let present: string[] = []
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('AssetStrategyAssignment', 'ForwardShadowRun', 'ForwardShadowObservation')",
    )
    present = rows.map((row) => row.name)
  } catch {
    // A non-sqlite datasource, or a database that cannot be read at all.
    present = []
  }
  const missingTables = FSI1_TABLES.filter((table) => !present.includes(table))
  return {
    migrationReady: missingTables.length === 0,
    presentTables: present,
    missingTables,
    guide: MIGRATION_GUIDE,
  }
}

export class MigrationRequiredError extends Error {
  constructor(public readonly readiness: SchemaReadiness) {
    super('MIGRATION_REQUIRED')
    this.name = 'MigrationRequiredError'
  }
}

export const MIGRATION_REQUIRED_BODY = (readiness: SchemaReadiness) => ({
  schemaVersion: 'fams.api-error.v1',
  error: {
    code: 'MIGRATION_REQUIRED',
    message: '数据库迁移尚未执行：C4 影子相关的数据表不存在。策略目录与研究就绪度仍可读取。',
    details: {
      missingTables: readiness.missingTables,
      presentTables: readiness.presentTables,
      sqlPath: MIGRATION_GUIDE.sqlPath,
      applyCommand: MIGRATION_GUIDE.apply,
      backupCommand: MIGRATION_GUIDE.backup,
      note: MIGRATION_GUIDE.note,
    },
  },
})

/** Throws a typed error when the tables are missing, so routes can answer 503 uniformly. */
export async function assertSchemaReady(): Promise<void> {
  const readiness = await detectSchemaReadiness()
  if (!readiness.migrationReady) throw new MigrationRequiredError(readiness)
}
