// Operator-only readback. The input role and archive come from the sealed
// deployment plan, never from a response or a retry after strict rejection.
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { owner, health, localGet } from '../release/served-readback.mjs'
import { inspectLegacyHistory, inspectRetainedHistory, originalArchive } from '../release/legacy-history.mjs'
import { inspectOriginalHistory, originalTarget } from '../release/readback.mjs'
import { historyPaths } from './maintenance-reader.mjs'

const sha = b => createHash('sha256').update(b).digest('hex')
const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const check = (value, code) => { if (!value) throw Error(code) }
const decode = bytes => new TextDecoder('utf-8', { fatal:true }).decode(bytes)
const mib = 1024 * 1024

export function target({ role, mode, pins, loaded, ledger }) {
  const bytes = fs.readFileSync(new URL('../release/bplus/assembly-242.json', import.meta.url))
  check(sha(bytes) === 'ef08cbe9ac3d0081a0ea7354ea2442ce782d2240da99c8a11305a3e70083c1dc', 'ASSEMBLY')
  const { plan } = JSON.parse(decode(bytes))
  check(['N','R','C'].includes(role) && loaded.slot === plan.slots[role].hash &&
    loaded.backend === plan[role].digest && pins.backend === loaded.backend &&
    loaded.ledger === plan.contract.rows.sha256 && pins.ledger === loaded.ledger &&
    Buffer.isBuffer(ledger) && ledger.length === plan.contract.rows.bytes && sha(ledger) === loaded.ledger, 'ROLE')
  const paths = historyPaths(pins)
  if (mode === 'archive') {
    const a = pins.alipay, b = pins.tonghuashun
    const synthetic = process.env.FAMS_ENVIRONMENT === 'development' && process.cwd().startsWith('/work/') &&
      b.reviewId === 'synthetic-conflict-review' && b.operationId === 'synthetic-conflict-op' &&
      process.env.FAMS_SQLITE_DATABASE_PATH?.startsWith('/work/')
    check(synthetic || originalArchive(pins), 'ARCHIVE_BINDING')
    check(a.sessionType === 'alipay_transition_analysis' && a.stageId === 'S1_CONSERVATIVE_REBUILD' &&
      digest(a.ledgerDigest) && a.ledgerDigest !== pins.ledger && digest(a.reportSha256) &&
      b.sessionType === 'manual' && b.legacyScope === 'archived-channel-conflict-only' &&
      digest(b.reportSha256) && !('continuity' in b), 'ARCHIVE_ONLY')
  } else {
    check(mode === 'strict' && role === 'C' && !('legacyScope' in pins.tonghuashun) &&
      originalTarget(pins, loaded, 242), 'STRICT_ONLY')
  }
  const rows = JSON.parse(decode(ledger))
  const bundle = role === 'C'
    ? ['index-eEcMSO0H.js','DailyReviews-B_ayxxy5.js','SbAccountWorkspace-CcRda2mu.js']
    : ['index-CavDOFAX.js','DailyReviews--XKmppcv.js','SbAccountWorkspace-DYUL1GfS.js']
  const files = ['index.html', ...bundle.map(file => 'assets/' + file)].map(file => {
    const item = rows.find(row => row.path === 'frontend/dist/' + file)?.[role]
    check(item?.bytes > 0 && item.bytes < mib && digest(item.sha256), 'WEB_FILES')
    return { ...item, path:file === 'index.html' ? '/' : '/' + file }
  })
  return { files, paths }
}

function frozen(response, auth, loaded) {
  const h = JSON.parse(decode(response.bytes)), at = Date.parse(h.generatedAt)
  check(response.contentType.split(';')[0].trim() === 'application/json' &&
    h.schemaVersion === 'fams.maintenance.v1' && h.status === 'maintenance' &&
    h.pid === loaded.api.pid && digest(h.watermark) && h.watermark === auth.watermark &&
    Math.abs(at - Date.now()) <= 10000, 'HEALTH')
  return at
}

// A listener can be healthy before the scheduler has finished re-hashing
// its backups. Only initialization is transient; never retry a bad identity.
export function backupReady(status, expected, now = Date.now()) {
  check(status?.schemaVersion === 'fams.sqlite-backup-scheduler.v1' &&
    status.enabled === true && status.databasePath === expected.databasePath, 'BACKUP_SCHEDULER')
  if (status.status === 'initializing') return false
  check(status.status === 'scheduled' && status.lastBackupSha256 === expected.sha256 &&
    status.lastBackupPath === expected.backupPath && status.lastCompletedAt === expected.createdAt &&
    Date.parse(status.nextRunAt) > now, 'BACKUP_MISMATCH')
  return true
}

export async function probe(input, auth, startup) {
  const { role, mode, pins, loaded } = input
  const { paths, files } = target(input)
  check(auth ? digest(auth.secret) && digest(auth.watermark) : auth === undefined, 'CREDENTIAL')
  const api = owner(loaded, 4000), web = owner(loaded, 3000)
  const timeout = startup?.timeout ?? 30000
  check(Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 30000, 'PROBE_WINDOW')
  let budget = AbortSignal.timeout(timeout)
  let remaining = 32 * mib, requests = 0
  const get = async (port, path, limit = 8 * mib) => {
    check(owner(loaded, port) === (port === 4000 ? api : web), 'OWNER')
    const signal = AbortSignal.any([budget, AbortSignal.timeout(3500)])
    const r = await localGet(port, path, signal, Math.min(remaining, limit), port === 4000 ? auth?.secret : undefined)
    remaining -= r.bytes.length
    requests++
    return r
  }
  let backupPolls = 0
  const observe = async (first = false) => {
    startup?.guard()
    const res = await get(4000, '/health', mib)
    if (auth) return frozen(res, auth, loaded)
    const uptime = health(res)
    if (startup) {
      startup.guard()
      const body = JSON.parse(decode(res.bytes))
      if (!backupReady(body.schedulers?.sqliteBackup, startup.backup)) {
        check(first, 'BACKUP_REGRESSED')
        return null
      }
      startup.quiet(body)
    }
    return uptime
  }
  let start = await observe(true)
  if (start === null) {
    budget.throwIfAborted()
    // Switch deadlines once, only on the expected enabled scheduler.
    // A later initializing response cannot renew the deadline.
    budget = AbortSignal.timeout(startup.initializing())
  }
  while (start === null) {
    await delay(1000, undefined, { signal:budget })
    backupPolls++
    start = await observe(true)
  }
  if (backupPolls) {
    budget.throwIfAborted()
    budget = AbortSignal.timeout(startup.resumeReadback())
  }
  for (const [i, file] of files.entries()) {
    const res = await get(3000, file.path, file.bytes)
    const type = res.contentType.split(';')[0].trim().toLowerCase()
    check((i === 0 ? type === 'text/html' : ['application/javascript','text/javascript'].includes(type)) &&
      res.bytes.length === file.bytes && sha(res.bytes) === file.sha256, 'STATIC_DRIFT')
  }
  const capabilities = {}
  if (role === 'C') for (const channel of ['alipay','tonghuashun']) {
    const r = await get(4000, '/health/capabilities/' + channel, mib)
    const row = JSON.parse(decode(r.bytes))
    check(row.schemaVersion === 'fams.runtime_capabilities.v1' && row.channel === channel &&
      row.technicalOnly === true && row.history?.ready === true && row.account?.ready === true &&
      Math.abs(Date.now() - row.checkedAt) <= 10000, 'CHANNEL_CAPABILITY')
    const blocked = row.write?.blockers
    check(Array.isArray(blocked) && row.write.ready === !auth && (auth ?
      blocked.includes('admission:BLOCKED') && blocked.every(key =>
        key === 'admission:BLOCKED' || key === 'channel:BLOCKED') : blocked.length === 0), 'CHANNEL_ADMISSION')
    capabilities[channel] = { history:true, account:true, technicalWrite:row.write.ready,
      research:row.research.ready, checkedAt:row.checkedAt }
  }
  const record = { ledger:loaded.ledger, backend:loaded.backend, alipay:{}, tonghuashun:{} }
  for (const [path, { account, key }] of paths) {
    const { bytes, contentType } = await get(4000, path)
    record[account][key] = { method:'GET', path, redirected:false, status:200, contentType, body:decode(bytes) }
  }
  let verdict
  if (mode === 'strict') {
    check(inspectOriginalHistory(pins, record, 242).matched, 'STRICT_AUDIT')
    verdict = 'STRICT_HISTORY'
  } else if (role === 'C') {
    verdict = inspectLegacyHistory(pins, record)
    check(verdict === 'LEGACY_CHANNEL_CONFLICT_READ_ONLY', verdict)
  } else {
    verdict = inspectRetainedHistory(pins, record)
    check(verdict === 'RETAINED_VIEWS_READ_ONLY', verdict)
  }
  check(await observe() >= start && requests === (role === 'C' ? 16 : 14) + backupPolls, 'HEALTH_DRIFT')
  check(owner(loaded, 4000) === api && owner(loaded, 3000) === web, 'OWNER_DRIFT')
  budget.throwIfAborted()
  return { role, mode, verdict, service:auth ? 'maintenance' : 'normal', requests, capabilities,
    ...(startup ? { backupPolls } : {}) }
}
