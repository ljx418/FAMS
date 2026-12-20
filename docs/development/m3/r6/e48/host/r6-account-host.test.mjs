// Isolated R6 runner only. No user-supplied DSN, tree root or database.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, statfsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { inspectAccountStorage } from './storage-observer.mjs'

const dbFile = '/work/C/test.db'
assert.equal(process.cwd(), '/work/C/backend')
assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1')
assert.equal(process.env.FAMS_PLATFORM_CANDIDATE, '1')
assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH, dbFile)
assert.equal(process.env.DATABASE_URL, 'file:' + dbFile)
assert.equal(statfsSync('/work/C').type, 0x01021994)
assert(!existsSync('/mnt') && !existsSync('/home') && !existsSync(dbFile))
const rollback = process.env.FAMS_TEST_ROLLBACK === '1'
const { PrismaClient } = createRequire(process.cwd() + '/package.json')('@prisma/client')
const hosts = {}
for (const tree of ['C', 'N']) {
  const root = '/work/' + tree + '/backend/dist/platform/account-context/'
  const { accountStorageSql } = await import(root + 'repository.js')
  const { attachExistingAccountApplicationHost: attach, createAccountApplicationHost: initialize } =
    await import(root + 'applicationHost.js')
  hosts[tree === 'N' && rollback ? 'R' : tree] = { accountStorageSql, attach, initialize }
}
const names = ['PlatformAccountAudit', 'PlatformAccountCommand', 'PlatformAccountContext',
  'PlatformAccountEntity', 'PlatformCandidateMutex']
const tables = db => db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='table' AND name GLOB 'Platform*' ORDER BY name").all()
function snapshot(db) {
  return {
    version: db.prepare('PRAGMA data_version').get(),
    schema: db.prepare('PRAGMA schema_version').get(),
    definitions: tables(db),
    rows: names.map(name => db.prepare('SELECT * FROM ' + name + ' ORDER BY rowid').all())
  }
}
async function useHost(open, database, allowed, label, closeFailure = false) {
  let closed = 0
  const host = await open({ database, principals: [], inputKind: 'unverified',
    closeDatabase: async () => { closed++; if (closeFailure) throw Error('close-probe') } })
  try {
    assert.equal(host !== null, allowed, label)
    if (host) assert(host.application)
  } finally {
    if (host) {
      const one = host.close()
      assert.equal(host.close(), one)
      if (closeFailure) await assert.rejects(one, /close-probe/)
      else await one
    }
    assert.equal(closed, host ? 1 : 0)
  }
}

test('Prisma push, normal initialization, then C / ' + (rollback ? 'R' : 'N') + ' / C without writes', async () => {
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate'],
    { timeout: 20000, stdio: 'pipe' })
  const prisma = new PrismaClient()
  const observer = new DatabaseSync(dbFile, { readOnly: true })
  try {
    const empty = snapshot(observer)
    const cold = inspectAccountStorage(observer)
    assert.equal(cold.layout, 'prisma', JSON.stringify(cold))
    assert.deepEqual(cold.problems, ['mutex'])
    assert.deepEqual(empty.definitions.map(row => row.name), names)
    assert.deepEqual(empty.rows.at(-1), [])
    assert.match(empty.definitions[4].sql, /"id"\s+INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT/)
    assert.match(empty.definitions[0].sql, /"id"\s+TEXT NOT NULL PRIMARY KEY/)
    for (const { attach } of Object.values(hosts)) await useHost(attach, prisma, false, 'uninitialized')
    assert.deepEqual(snapshot(observer), empty)
    await useHost(hosts.C.initialize, prisma, true, 'repository.initialize')
    const initialized = snapshot(observer)
    assert.deepEqual(inspectAccountStorage(observer).problems, [])
    assert.deepEqual(initialized.definitions, empty.definitions)
    assert.deepEqual(initialized.rows[4].map(row => [row.id, row.value]), [[1, 0]])
    for (const tree of ['C', rollback ? 'R' : 'N', 'C']) {
      await useHost(hosts[tree].attach, prisma, tree !== 'N', tree + ' Prisma layout after initialize')
      assert.deepEqual(snapshot(observer), initialized)
    }
    await useHost(hosts.C.attach, prisma, true, 'teardown', true)
    assert.deepEqual(snapshot(observer), initialized)
  } finally {
    observer.close()
    await prisma.$disconnect()
  }
})

for (const [tree, { accountStorageSql, attach, initialize }] of Object.entries(hosts)) {
  const legacy = accountStorageSql.filter(sql => sql.startsWith('CREATE TABLE'))
  assert.equal(legacy.length, 5)
  const mutex = 'INSERT INTO PlatformCandidateMutex(id,value) VALUES(1,0)'
  async function probe(schema, accept, label, setup = [mutex]) {
    const db = new DatabaseSync(':memory:')
    const client = { $queryRawUnsafe: async sql => db.prepare(sql).all() }
    try {
      for (const sql of [...schema, ...setup]) db.exec(sql)
      db.exec('PRAGMA query_only=ON')
      assert.equal(inspectAccountStorage(db).ok, accept, 'independent: ' + label)
      await useHost(attach, client, accept, tree + ': ' + label)
    } finally { db.close() }
  }

  test(tree + ' repository layout (including teardown)', async () => {
    const db = new DatabaseSync(':memory:')
    const client = { $executeRawUnsafe: async sql => db.exec(sql), $queryRawUnsafe: async sql => db.prepare(sql).all() }
    try {
      await useHost(attach, client, false, 'empty')
      await useHost(initialize, client, true, 'legacy')
      const before = snapshot(db)
      assert.equal(inspectAccountStorage(db).layout, 'repository')
      assert.deepEqual(inspectAccountStorage(db).problems, [])
      db.exec('PRAGMA query_only=ON')
      for (let i = 0; i < 3; i++) await useHost(attach, client, true, 'legacy attach')
      assert.deepEqual(snapshot(db), before)
    } finally { db.close() }
  })

  if (tree === 'N') continue
  test(tree + ' must reject structural drift, hybrid layouts and invalid mutex', async () => {
    const replace = (before, after) => {
      const changed = legacy.map(sql => sql.replace(before, after))
      assert.notDeepEqual(changed, legacy)
      return changed
    }
    const cases = [
      ['partial mutex upgrade', 'id INTEGER PRIMARY KEY', 'id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT'],
      ['partial audit upgrade', 'id TEXT PRIMARY KEY', 'id TEXT NOT NULL PRIMARY KEY'],
      ['split identifier', 'beforeHash TEXT', '"before Hash" TEXT'],
      ['extra column', 'value INTEGER NOT NULL', 'value INTEGER NOT NULL, spare TEXT'],
      ['wrong pk', 'PRIMARY KEY(principalId,accountId)', 'PRIMARY KEY(accountId,principalId)'],
      ['missing pk', 'id TEXT PRIMARY KEY', 'id TEXT'],
      ['nullability', 'action TEXT NOT NULL', 'action TEXT'],
      ['wrong type', 'revision INTEGER', 'revision TEXT'],
      ['constraint', 'action TEXT NOT NULL', 'action TEXT NOT NULL UNIQUE'],
      ['wrong table', 'PlatformAccountAudit', 'PlatformAccountAuditX']
    ]
    for (const [name, from, to] of cases) await probe(replace(from, to), false, name)
    await probe(legacy.filter(sql => !sql.includes('PlatformAccountAudit')), false, 'missing table')
    await probe([...legacy, 'CREATE VIEW PlatformGhost AS SELECT 1'], false, 'extra view')
    await probe([...legacy, 'CREATE TABLE PlatformShadow(x TEXT)'], false, 'extra table')
    await probe([...legacy, 'CREATE UNIQUE INDEX extra ON PlatformAccountContext(accountId)'], false, 'unique index')
    await probe([...legacy, 'CREATE TRIGGER shadow AFTER UPDATE ON PlatformCandidateMutex BEGIN SELECT 1; END'], false, 'trigger')
    await probe(legacy, false, 'missing mutex', [])
    await probe(legacy, false, 'wrong id', [mutex.replace('(1,0)', '(2,0)')])
    await probe(legacy, false, 'wrong value', [mutex.replace('(1,0)', '(1,1)')])
    await probe(legacy, false, 'extra mutex', [mutex, mutex.replace('(1,0)', '(2,0)')])
    await useHost(attach, { $queryRawUnsafe: async () => { throw Error('query-probe') } }, false, 'query failure')
  })
}
