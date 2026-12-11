import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sourceDatabase = resolve(backendDir, 'prisma/dev.db')
const verifiedBackupDirectory = resolve(backendDir, 'prisma/backups/automatic')

function run(command, args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: backendDir,
      stdio: 'inherit',
      ...options,
    })
    child.once('error', rejectPromise)
    child.once('exit', (code, signal) => {
      if (code === 0) return resolvePromise()
      rejectPromise(new Error(`${command} exited with ${code ?? signal ?? 'unknown'}`))
    })
  })
}

async function hashFile(path) {
  const digest = createHash('sha256')
  await new Promise((resolvePromise, rejectPromise) => {
    const stream = createReadStream(path)
    stream.on('data', (chunk) => digest.update(chunk))
    stream.once('error', rejectPromise)
    stream.once('end', resolvePromise)
  })
  return digest.digest('hex')
}

async function latestVerifiedBackup() {
  const candidates = []
  for (const file of await readdir(verifiedBackupDirectory)) {
    if (!file.endsWith('.manifest.json')) continue
    try {
      const manifest = JSON.parse(await readFile(join(verifiedBackupDirectory, file), 'utf8'))
      const backupPath = resolve(String(manifest.backupPath || ''))
      const info = await stat(backupPath)
      if (manifest.schemaVersion !== 'fams.sqlite-verified-backup.v1'
        || String(manifest.databasePath || '').toLowerCase() !== sourceDatabase.toLowerCase()
        || info.size !== Number(manifest.backupSizeBytes)
        || manifest.integrityCheck !== 'ok'
        || Number(manifest.foreignKeyViolationCount) !== 0
        || !/^[a-f0-9]{64}$/i.test(String(manifest.sha256 || ''))) continue
      candidates.push({ manifest, backupPath })
    } catch {
      // Ignore incomplete or legacy backup artifacts.
    }
  }
  candidates.sort((left, right) => String(right.manifest.createdAt).localeCompare(String(left.manifest.createdAt)))
  if (!candidates.length) throw new Error('no verified production database backup is available for isolated testing')
  return candidates[0]
}

async function main() {
  const sourceInfo = await stat(sourceDatabase)
  if (!sourceInfo.isFile() || sourceInfo.size === 0) throw new Error('production research database is missing')

  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'fams-portfolio-suggestion-'))
  const isolatedDatabase = join(temporaryDirectory, 'suggestion-runtime.db')
  try {
    // Start from the newest manifest-verified cold backup.  Copying a published
    // backup avoids touching the live SQLite writer and remains safe across the
    // Windows/WSL filesystem boundary where sqlite3's destination fsync can fail.
    const verifiedBackup = await latestVerifiedBackup()
    await copyFile(verifiedBackup.backupPath, isolatedDatabase)
    const isolatedInfo = await stat(isolatedDatabase)
    if (isolatedInfo.size === 0) throw new Error('isolated database snapshot is empty')
    const isolatedSha256 = await hashFile(isolatedDatabase)
    if (isolatedSha256.toLowerCase() !== String(verifiedBackup.manifest.sha256).toLowerCase()) {
      throw new Error('isolated database snapshot checksum does not match its verified manifest')
    }
    console.log(JSON.stringify({
      schemaVersion: 'fams.isolated-test-database.v1',
      sourceDatabase,
      verifiedBackupPath: verifiedBackup.backupPath,
      isolatedDatabase,
      sourceSizeBytes: sourceInfo.size,
      isolatedSizeBytes: isolatedInfo.size,
      isolatedSha256,
      writesProductionDatabase: false,
    }))
    await run(process.execPath, [
      resolve(backendDir, 'node_modules/tsx/dist/cli.mjs'),
      resolve(backendDir, 'scripts/verify-portfolio-suggestion-runtime.ts'),
    ], {
      env: {
        ...process.env,
        DATABASE_URL: `file:${isolatedDatabase}?connection_limit=1`,
        FAMS_SQLITE_BACKUP_ENABLED: 'false',
      },
    })
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
