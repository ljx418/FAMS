// Test oracle for these two frozen producers. Do not use as a runtime allowlist.
import { createHash } from 'node:crypto'

const shapes = {
  repository: {"ddl":"2d3ddc3eed567d64f78e3ea6d9dcce19aff37ddb90df7c705815681564e2b1ac","struct":"d4861d895fa44658577149d6f553f7d2afb8445f57bc61d1cbdd95c6a5ffa9a9"},
  prisma: {"ddl":"47a446687e047466a7fa91ec624d777df9b4fecc5201dd5030a6ee1ded57080a","struct":"f5cb7182be0b683082ae0a71979ba7e72aa3775edc143f1c87ecfe3478d145b9"}
}
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function inspectAccountStorage(db) {
  const rows = db.prepare("SELECT name,sql,type FROM sqlite_schema WHERE name GLOB 'Platform*' AND type IN ('table','view') ORDER BY name").all()
  const problems = []
  const keys = rows.map(row => row.name)
  const ddl = digest(rows.map(row => row.sql))
  const columns = db.prepare('SELECT name,type,"notnull",pk,dflt_value,hidden FROM pragma_table_xinfo(?) ORDER BY cid')
  const struct = digest(keys.map(key => [key, columns.all(key).map(Object.values)]))
  const layout = Object.keys(shapes).find(key => shapes[key].ddl === ddl && shapes[key].struct === struct)
  if (rows.length !== 5 || !layout || rows.some(row => row.type !== 'table')) problems.push('layout')
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND tbl_name GLOB 'Platform*'").get()) problems.push('trigger')
  const indexes = db.prepare('SELECT origin,partial FROM pragma_index_list(?) WHERE "unique"=1')
  for (const key of keys) {
    const unique = indexes.all(key)
    if (key === 'PlatformCandidateMutex' ? unique.length !== 0 :
      unique.length !== 1 || unique[0].origin !== 'pk' || unique[0].partial !== 0) problems.push('index:' + key)
  }
  let mutex = []
  try { mutex = db.prepare('SELECT id,value FROM PlatformCandidateMutex LIMIT 2').all() }
  catch { problems.push('mutex-read') }
  if (mutex.length !== 1 || mutex[0].id !== 1 || mutex[0].value !== 0) problems.push('mutex')
  return { ok: !problems.length, layout: layout ?? null, problems, tableNames: keys, ddl, struct,
    mutex: mutex.map(row => ({ id: String(row.id), value: String(row.value) })) }
}
