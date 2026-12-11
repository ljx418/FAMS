import assert from 'node:assert/strict'
import { resolveSqliteJournalMode } from '../src/db/databaseUrl.js'

assert.equal(resolveSqliteJournalMode('/mnt/c/workspace/fams/backend/prisma/dev.db', undefined), 'DELETE')
assert.equal(resolveSqliteJournalMode('/var/lib/fams/dev.db', undefined), 'WAL')
assert.equal(resolveSqliteJournalMode('/mnt/c/workspace/fams/backend/prisma/dev.db', 'wal'), 'WAL')
assert.equal(resolveSqliteJournalMode('/var/lib/fams/dev.db', 'delete'), 'DELETE')
assert.throws(
  () => resolveSqliteJournalMode('/var/lib/fams/dev.db', 'memory'),
  /Unsupported FAMS_SQLITE_JOURNAL_MODE/,
)

console.log(JSON.stringify({
  ok: true,
  drvfsDefault: 'DELETE',
  nativeFilesystemDefault: 'WAL',
  supportedOverrides: ['WAL', 'DELETE'],
}, null, 2))
