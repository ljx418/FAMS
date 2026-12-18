// 第 47 批 D 闭环 47f · 启动前已验证 SQLite 备份（与 tests/r6switchEvidence.ts 的 seed() 同口径）。
// 直接调用已安装 C 的 dist 备份服务，不重写其逻辑；备份目录位于本单元 tmpfs。
// 用法：node d47f-boot-backup.mjs <sqliteBackupService.js 绝对路径> <数据库路径> <备份目录>
import { pathToFileURL } from 'node:url'

const [mod, databasePath, backupDir] = process.argv.slice(2)
if (!mod || !databasePath || !backupDir) { console.error('用法：<模块> <数据库> <备份目录>'); process.exit(2) }
const { runVerifiedSqliteBackup } = await import(pathToFileURL(mod).href)
const { manifest } = await runVerifiedSqliteBackup({ databasePath, backupDir, reason: 'd47f-empty-root' })
console.log(JSON.stringify({
  phase: 'd47f-boot-backup',
  backupPath: manifest.backupPath,
  sha256: manifest.sha256,
  integrityCheck: manifest.integrityCheck,
  foreignKeyViolationCount: manifest.foreignKeyViolationCount,
  createdAt: manifest.createdAt,
}))
