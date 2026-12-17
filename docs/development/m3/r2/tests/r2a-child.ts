import { registerHooks } from 'node:module'
import { existsSync, readFileSync, renameSync, writeSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { getStartupReadiness, trackRecoveryWork } from '../src/startupRecovery.js'
import { acquireSqliteWriterLock } from '../src/db/sqliteWriterLock.js'

const mode = process.env.R2A_CASE!
if (dirname(process.cwd()) !== '/work/C/backend/tests' ||
    dirname(process.cwd()) !== dirname(fileURLToPath(import.meta.url)) ||
    !/\/r2a-fixture-[a-zA-Z0-9]{6}$/.test(process.cwd())) throw Error('EXPECTED_PRIVATE_FIXTURE')
const path = join(process.cwd(), 'synthetic.db')
const record = path + '.writer.lock'
const events: string[] = []
const note = (event: string) => { events.push(event) }
const client = new PrismaClient({ datasources: { db: { url: 'file:' + path } } })
const disconnect = client.$disconnect.bind(client)
if (mode !== 'missing') {
  await client.$executeRawUnsafe('CREATE TABLE synthetic (n INTEGER)')
  await disconnect()
}
client.$disconnect = async () => {
  note('disconnect')
  if (mode === 'disconnect') throw Error('TEST_DISCONNECT')
  await disconnect()
}
const stop = () => {
  process.emit('SIGTERM')
  process.emit('SIGINT')
}
let health: (() => Promise<unknown>) | undefined
let ready: (() => boolean) | undefined
const app = {
  log: { info() {}, warn() {} },
  addHook() {}, setErrorHandler() {}, register() {},
  get(route: string, handler: () => Promise<unknown>) {
    if (route === '/health') health = handler
  },
  async listen() {
    note('listen')
    if (mode === 'listen') throw Error('TEST_BIND')
  },
  async close() {
    note('close')
    if (mode === 'close') throw Error('TEST_CLOSE')
  },
}
async function scan(name: string) {
  note(name)
  if (mode === name || mode === 'all') throw Object.assign(Error('not public'), { code: 'P2028' })
  if (name === 'operations' && mode === 'interrupt') {
    stop()
    await delay(10)
    note('scan-end')
  }
  if (name === 'operations' && mode === 'drain') {
    void trackRecoveryWork((async () => {
      await delay(100)
      await client.$executeRawUnsafe('INSERT INTO synthetic VALUES (1)')
      note('commit')
    })())
  }
  if (name === 'operations' && mode === 'transaction') {
    void client.$transaction(async tx => {
      await tx.$executeRawUnsafe('INSERT INTO synthetic VALUES (1)')
      await delay(70)
      await tx.$executeRawUnsafe('INSERT INTO synthetic VALUES (2)')
    }).then(() => note('commit'))
  }
  return { recoveredCount: 0 }
}
async function exercise() {
  note(ready?.() ? 'accepting' : 'not-ready')
  if (mode === 'ok') {
    try {
      await acquireSqliteWriterLock(path, { allowStaleRecovery: false })
      note('second-writer')
    } catch (error) {
      if (String(error).includes('already active')) note('second-refused')
    }
  }
  if (mode === 'drift') {
    writeFileSync(record, 'changed')
    try {
      await client.$executeRawUnsafe('INSERT INTO synthetic VALUES (2)')
      note('unsafe-write')
    } catch { note('write-refused') }
  }
  if (mode === 'database') {
    renameSync(path, path + '.original')
    writeFileSync(path, readFileSync(path + '.original'))
    try {
      await client.$executeRawUnsafe('INSERT INTO synthetic VALUES (3)')
      note('unsafe-write')
    } catch (error) { note((error as Error).message) }
    renameSync(path + '.original', path)
    try {
      await client.$transaction(async tx => tx.$executeRawUnsafe('INSERT INTO synthetic VALUES (4)'))
      note('unsafe-write')
    } catch (error) { note((error as Error).message) }
  }
  const state = getStartupReadiness()
  const report = await health?.() as typeof state
  if (report.writerLockValid === state.writerLockValid &&
      JSON.stringify(report.startupRecovery) === JSON.stringify(state.startupRecovery)) note('health-matched')
  note(state.writerLockValid ? 'owned' : 'lost')
  for (const [lane, value] of Object.entries(state.startupRecovery)) note(lane + ':' + value.status)
  stop()
}
const services: Record<string, unknown> = {
  databaseConfig: { kind: 'sqlite', sqlitePath: path }, prisma: client,
  async initializePrisma() {
    note('init')
    if (mode === 'init') throw Error('TEST_INIT')
    await client.$queryRawUnsafe('SELECT 1')
    if (mode === 'init-swap') {
      renameSync(path, path + '.original')
      writeFileSync(path, readFileSync(path + '.original'))
    }
  },
  async installAdmission(_app: unknown, _lock: unknown, accepting: () => boolean) {
    await delay(1)
    ready = accepting
    note('admission')
  },
  operationService: { recoverInterruptedOperations: () => scan('operations') },
  dailyReviewService: { recoverInterruptedReviews: () => scan('dailyReviews') },
  portfolioWorkflowFacade: { recoverInterruptedReviews: () => scan('portfolioMcpReviews') },
  sqliteBackupService: {
    getStatus() { return null },
    start() { note('backup'); setImmediate(() => { void exercise() }) },
    stop() { note('stop-backup') },
  },
}
const server = new URL('../src/normalServer.ts', import.meta.url)
const index = new URL('../src/index.ts', import.meta.url)
const source = readFileSync(server, 'utf8')
const imports = new Map(Array.from(source.matchAll(/import\s*\{([^}]+)\}\s*from '([^']+)'/g),
  ([, names, spec]) => [spec, names.split(',').map(s => s.trim())] as const))
Object.assign(globalThis, { r2a: { app, services, empty: Object.assign(async () => {}, {
  start() {}, stop() {}, getStatus: async () => null,
}) } })
function fixture(source: string) {
  return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) }
}
// Keep real entry, gate, marker, lifecycle and Prisma. No socket, provider,
// business route, scheduler or production configuration is loaded.
registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL !== index.href && ctx.parentURL !== server.href) return next(spec, ctx)
    if (spec === 'fastify') return fixture('export default () => globalThis.r2a.app')
    if (spec.startsWith('@fastify/') || spec === 'dotenv/config') return fixture('export default {}')
    if (spec === './db/prisma.js' || (ctx.parentURL === server.href && !spec.startsWith('./db/')
        && spec !== './startupRecovery.js')) {
      const names = imports.get(spec)!
      return fixture(names.map(name => 'export const ' + name + ' = globalThis.r2a.services.' + name +
        ' ?? globalThis.r2a.empty').join(';'))
    }
    return next(spec, ctx)
  },
})
if (mode === 'occupied') writeFileSync(record, 'unowned')
process.on('exit', () => {
  if (mode === 'missing' && existsSync(path)) note('unexpected-create')
  note(existsSync(record) ? 'record-present' : 'record-absent')
  writeSync(1, JSON.stringify(events) + '\n')
})
await import(index.href)
