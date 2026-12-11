/**
 * FSI-4D C4 signal backfill executor.
 *
 * Default mode is read-only verification. --apply writes only the supplied database. A
 * production inode additionally requires an explicit approval token, a pinned current hash,
 * and a separate byte-identical backup. This script never runs FSI-1/2 or the scheduler.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { resolveDatabaseUrl } from '../src/db/databaseUrl.js'
import { applyC4SignalBackfill, C4_SIGNAL_VERSION, inspectC4SignalBackfillState, loadC4SignalBackfillPlan } from '../src/services/investment-workflow/c4SignalBackfill.js'

const BACKEND = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = resolve(BACKEND, '..')
const LOCK_PATH = join(BACKEND, 'config/asset-strategies/c4-signal-backfill-lock.json')
const APPROVAL_TOKEN = 'APPLY_FSI4D_C4_SIGNAL_BACKFILL_ONLY'

function option(name: string) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const apply = process.argv.includes('--apply')
const lock = JSON.parse(readFileSync(LOCK_PATH, 'utf8')) as any
if (lock.signalDataVersion !== C4_SIGNAL_VERSION) throw new Error('backfill lock dataVersion does not match code')

const artifactDir = resolve(REPO, option('--artifact') ?? lock.artifactRelativePath)
const acceptedPackageDir = resolve(REPO, lock.acceptedPackageRelativePath)
const requestedTargetPath = resolve(option('--database') ?? join(BACKEND, 'prisma/dev.db'))
if (!existsSync(requestedTargetPath)) throw new Error(`database does not exist: ${requestedTargetPath}`)
// DrvFS can resolve a lower-cased alias while SQLite refuses to open that spelling. Always
// bind Prisma to the filesystem's real casing, without mutating any path segment ourselves.
const targetPath = realpathSync(requestedTargetPath)

const plan = loadC4SignalBackfillPlan({
  artifactDir,
  acceptedPackageDir,
  expectedManifestFileSha256: lock.manifestFileSha256,
  expectedManifestAggregateSha256: lock.manifestAggregateSha256,
  expectedRowCount: lock.manifestRowCount,
  expectedSnapshotId: lock.reconciledSnapshotId,
})

const configuredProduction = resolveDatabaseUrl(`file:${join(BACKEND, 'prisma/dev.db')}?connection_limit=1`).sqlitePath!
const sameInode = (left: string, right: string) => {
  if (!existsSync(left) || !existsSync(right)) return false
  const a = statSync(realpathSync(left)); const b = statSync(realpathSync(right))
  return a.dev === b.dev && a.ino === b.ino
}
const isProduction = sameInode(targetPath, configuredProduction)
const sha256File = (path: string) => execFileSync('/usr/bin/sha256sum', [path], { encoding: 'utf8' }).split(/\s+/)[0]!

if (apply && isProduction) {
  if (option('--production-approval') !== APPROVAL_TOKEN) throw new Error('production apply requires the exact production approval token')
  const expected = option('--expected-production-sha256')
  if (!expected || sha256File(targetPath) !== expected) throw new Error('production database hash is not explicitly pinned or has drifted')
  const backup = option('--backup')
  if (!backup || !existsSync(backup) || sameInode(targetPath, resolve(backup))) throw new Error('production apply requires a distinct existing backup')
  if (sha256File(resolve(backup)) !== expected) throw new Error('backup is not byte-identical to the pinned production database')
}

const client = new PrismaClient({ datasources: { db: { url: `file:${targetPath}?connection_limit=1` } } })
try {
  const targetState = await inspectC4SignalBackfillState(client, plan)
  if (!apply) {
    console.log(JSON.stringify({
      status: 'verified_read_only', targetPath, isProduction, targetState: targetState.status,
      existingTargetRows: targetState.rowCount,
      rowCount: plan.rowCount, manifestFileSha256: plan.manifestFileSha256,
      manifestAggregateSha256: plan.manifestAggregateSha256, snapshotId: plan.snapshotId,
      applyRequired: targetState.status === 'empty',
    }, null, 2))
  } else {
    const result = await applyC4SignalBackfill(client, plan)
    console.log(JSON.stringify({ ...result, targetPath, isProduction }, null, 2))
  }
} finally {
  await client.$disconnect()
}
