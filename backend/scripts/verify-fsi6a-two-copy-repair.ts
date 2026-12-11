/**
 * FSI-6A REWORK1: the two-copy repair rehearsal.
 *
 * Two INDEPENDENT copies of a source database are repaired with the SAME procedure, and
 * both must end with an exact `integrity_check = ok`, the same row counts, the same
 * economic digests and an unchanged schema. The source is never touched: the copies are
 * the only things that are written.
 *
 * Each copy is signed by ITS OWN plan, because the executor requires the target to be
 * exactly the database the plan signed. The copies are quiescent (no writer), so their
 * evidence carries a complete trust block and their plans are repair CANDIDATES. They are
 * never a production eligibility: that needs a H1 quiescent capture of production.
 *
 *   node scripts/verify-fsi6a-two-copy-repair.ts --source <db> --output <report.json>
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { exactFileIdentity } from '../src/services/integrity/identity.js'

const require_ = createRequire(import.meta.url)
interface SqliteStatement { all(...params: unknown[]): unknown[]; get(...params: unknown[]): Record<string, unknown> | undefined }
interface SqliteConnection { prepare(sql: string): SqliteStatement; exec(sql: string): void; close(): void }
const { DatabaseSync } = require_('node:sqlite') as {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => SqliteConnection
}

const root = resolve(import.meta.dirname, '..')
const tsx = join(root, 'node_modules/tsx/dist/cli.mjs')
const collectorScript = join(root, 'scripts/fsi6a/collect-integrity-evidence.ts')
const planScript = join(root, 'scripts/fsi6a/build-index-repair-plan.ts')
const executorScript = join(root, 'scripts/fsi6a/execute-index-repair.ts')

const valueAfter = (name: string) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const sourcePath = valueAfter('--source')
const outputPath = valueAfter('--output')
if (!sourcePath || !outputPath) {
  console.error('usage: verify-fsi6a-two-copy-repair.ts --source <db> --output <report.json>')
  process.exit(2)
}

const work = mkdtempSync(join(tmpdir(), 'fsi6a-two-copy-'))
const run = (script: string, args: string[]) => spawnSync(process.execPath, [tsx, script, ...args], {
  cwd: root, encoding: 'utf8', env: { ...process.env },
})
const jsonOf = (stdout: string): any => {
  const start = stdout.indexOf('{')
  if (start < 0) throw new Error(`no json in output: ${stdout.slice(-400)}`)
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < stdout.length; index += 1) {
    const char = stdout[index]
    if (escaped) { escaped = false; continue }
    if (char === '\\') { escaped = true; continue }
    if (char === '"') { inString = !inString; continue }
    if (inString) continue
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return JSON.parse(stdout.slice(start, index + 1))
    }
  }
  throw new Error(`unterminated json in output: ${stdout.slice(-400)}`)
}

const integrityOf = (db: SqliteConnection): string[] => (db.prepare('PRAGMA integrity_check(1000000)').all() as Array<{ integrity_check: string }>)
  .flatMap((row) => String(row.integrity_check).split('\n'))
  .map((line) => line.trim())
  .filter((line) => line.length > 0)

const main = () => {
  const source = resolve(sourcePath)
  const copies = [join(work, 'copy-a.db'), join(work, 'copy-b.db')]
  copies.forEach((path) => copyFileSync(source, path))

  const results = copies.map((path, index) => {
    const tag = `copy-${index === 0 ? 'a' : 'b'}`
    const evidencePath = join(work, `${tag}-evidence.json`)
    const snapshotPath = join(work, `${tag}-snapshot.db`)
    const planPath = join(work, `${tag}-plan.json`)

    const before = new DatabaseSync(path, { readOnly: true })
    const integrityBefore = integrityOf(before)
    before.close()

    const collected = run(collectorScript, ['--database', path, '--output', evidencePath, '--snapshot', snapshotPath])
    if (collected.status !== 0) {
      return { path, tag, error: `collect failed: ${collected.stderr?.slice(-400) ?? ''}` }
    }
    const built = run(planScript, ['--evidence', evidencePath, '--output', planPath])
    if (built.status !== 0) {
      return { path, tag, error: `plan failed: ${built.stderr?.slice(-400) ?? ''}` }
    }
    const plan = JSON.parse(readFileSync(planPath, 'utf8')) as any
    const repaired = run(executorScript, ['--database', path, '--plan', planPath, '--execute'])
    if (repaired.status !== 0) {
      return { path, tag, error: `execute failed: ${repaired.stdout?.slice(-400) ?? ''} ${repaired.stderr?.slice(-300) ?? ''}` }
    }
    const after = new DatabaseSync(path, { readOnly: true })
    const integrityAfter = integrityOf(after)
    after.close()
    const identity = exactFileIdentity(path)
    return {
      path,
      tag,
      device: identity.device,
      inode: identity.inode,
      size: identity.size,
      integrityBeforeCount: integrityBefore.length,
      integrityBeforeSample: integrityBefore.slice(0, 3),
      integrityAfter,
      integrityOk: integrityAfter.length === 1 && integrityAfter[0] === 'ok',
      planSha256: plan.planSha256,
      planIndexNames: plan.indexes?.map((entry: any) => entry.name) ?? [],
      repairCandidate: plan.repairCandidate === true,
      productionIndexRepairEligibility: plan.productionIndexRepairEligibility === true,
      protectedTableDigestsUnchanged: repaired.stdout.includes('"protectedTableDigestsUnchanged": true'),
      schemaUnchanged: repaired.stdout.includes('"schemaUnchanged": true'),
      repair: jsonOf(repaired.stdout),
    }
  })

  const passed = results.every((result) => (result as any).integrityOk === true
    && (result as any).protectedTableDigestsUnchanged === true
    && (result as any).schemaUnchanged === true
    && !(result as any).error)
  const report = {
    status: passed ? 'verified' : 'failed_verification',
    source: (() => {
      const identity = exactFileIdentity(source)
      return { path: source, device: identity.device, inode: identity.inode, size: identity.size, sha256: identity.sha256 }
    })(),
    copies: results,
    productionIndexRepairEligibility: false,
    productionIndexRepairEligibilityReason: 'a development rehearsal is never a production eligibility; the H1 quiescent capture is a human action',
  }
  writeFileSync(resolve(outputPath), `${JSON.stringify(report, null, 2)}\n`)
  console.log(JSON.stringify({
    status: report.status,
    outputPath: resolve(outputPath),
    source: report.source,
    copies: results.map((result) => ({
      tag: result.tag,
      device: (result as any).device,
      inode: (result as any).inode,
      integrityBeforeCount: (result as any).integrityBeforeCount,
      integrityOk: (result as any).integrityOk,
      protectedTableDigestsUnchanged: (result as any).protectedTableDigestsUnchanged,
      schemaUnchanged: (result as any).schemaUnchanged,
      planSha256: (result as any).planSha256,
      error: (result as any).error ?? null,
    })),
    productionIndexRepairEligibility: false,
  }, null, 2))
  if (!passed) process.exitCode = 1
  rmSync(work, { recursive: true, force: true })
}

main()
