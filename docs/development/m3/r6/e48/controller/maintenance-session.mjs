// Called only from the single maintenance owner while its durable hold and
// launcher lock are both live. Never release custody on an unknown outcome.
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { ticks } from './maintenance-start.mjs'
import { dbSnapshot, fileIdentity, scanSteps, verifyGate } from './maintenance-reader.mjs'
import { probe, target } from './maintenance-probe.mjs'
import { backupStartupMs, beginFieldHandoff, checkOpening, readbackMs } from './windows.mjs'

const sha = b => createHash('sha256').update(b).digest('hex')
const requireIt = (value, code) => { if (!value) throw Error(code) }
const cap = 2048

// Small, synchronous final comparison with the separately verified file set.
// The full backup readback belongs to preflight, before admission is restricted.
function backupInventory(database, backupDir) {
  const dir = fs.lstatSync(backupDir, { bigint:true })
  requireIt(dir.isDirectory() && fs.realpathSync(backupDir) === backupDir &&
    dir.dev === fs.lstatSync(database, { bigint:true }).dev, 'FIELD_VOLUME')
  const names = fs.readdirSync(backupDir).sort()
  const copies = names.filter(n => n.endsWith('.db'))
  requireIt(copies.length > 0 && names.length === 2 * copies.length, 'FIELD_BACKUP_SET')
  let backupBytes = 0
  const pairs = copies.map(name => {
    const file = backupDir + '/' + name, manifest = file + '.manifest.json'
    const copy = fileIdentity(file), receipt = fileIdentity(manifest)
    const bytes = fs.lstatSync(file).size
    requireIt(fs.lstatSync(manifest).size <= 65536, 'FIELD_MANIFEST_SIZE')
    const raw = fs.readFileSync(manifest)
    const row = JSON.parse(raw)
    requireIt(row.schemaVersion === 'fams.sqlite-verified-backup.v1' &&
      row.databasePath === database && row.backupPath === file && row.backupSizeBytes === bytes &&
      row.integrityCheck === 'ok' && row.foreignKeyViolationCount === 0 &&
      /^[a-f0-9]{64}$/.test(row.sha256) && fileIdentity(file) === copy &&
      fileIdentity(manifest) === receipt, 'FIELD_MANIFEST')
    backupBytes += bytes
    return [name, copy, receipt, sha(raw)]
  })
  const end = fs.lstatSync(backupDir, { bigint:true })
  requireIt(dir.dev === end.dev && dir.ino === end.ino && dir.ctimeNs === end.ctimeNs &&
    dir.mtimeNs === end.mtimeNs && Number.isSafeInteger(backupBytes) &&
    JSON.stringify(names) === JSON.stringify(fs.readdirSync(backupDir).sort()), 'FIELD_FILES_CHANGED')
  return { backupBytes, pairs, inode:String(dir.ino),
    identity:[dir.dev, dir.ino, dir.birthtimeNs, dir.ctimeNs, dir.mtimeNs].join(':') }
}

// A commit can change size and timestamps, but not the backing file.
function ledgerId(database) {
  const st = fs.lstatSync(database, { bigint:true })
  requireIt(st.isFile() && st.nlink === 1n && fs.realpathSync(database) === database,
    'FIELD_LEDGER_REPLACED')
  return [st.dev, st.ino, st.birthtimeNs].join(':')
}

function inspectFiles({ database, backupDir }) {
  const ledger = fileIdentity(database)
  const identity = ledgerId(database)
  const inventory = backupInventory(database, backupDir)
  const ledgerBytes = fs.lstatSync(database).size
  requireIt(fileIdentity(database) === ledger, 'FIELD_FILES_CHANGED')
  const { backupBytes, pairs, inode } = inventory
  const files = sha(JSON.stringify([database, ledger, backupDir, inode, pairs]))
  return { inventory, identity, summary:{ ledgerBytes, backupCount:pairs.length, backupBytes, files } }
}

export function fieldFiles(paths) {
  return inspectFiles(paths).summary
}

const sessions = new WeakMap()

// The publisher owns one private, non-reusable journal per approved batch.
// Even an interrupted claim remains occupied: never retry an unknown effect.
function claimStop(journal, summary) {
  const dir = fs.openSync(journal, fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW)
  try {
    const slot = '/proc/self/fd/' + dir + '/field-stop.json'
    const data = JSON.stringify(summary) + '\n'
    fs.writeFileSync(slot, data, { flag:'wx', mode:0o600, flush:true })
    fs.fsyncSync(dir)
    requireIt(fs.readFileSync(slot,'utf8') === data, 'FIELD_JOURNAL')
    return fileIdentity(journal + '/field-stop.json')
  } finally { fs.closeSync(dir) }
}

export function stopForHandoff({ review, approved, lease, database, backupDir, runtime, expected,
  fence, liveBinding }) {
  const { sealed, files, owner, binding, journal } = structuredClone(approved)
  requireIt(typeof runtime.stopReviewed === 'function' && typeof journal === 'string' &&
    fs.realpathSync(journal) === journal && fs.lstatSync(journal).isDirectory(), 'FIELD_EXECUTOR')
  const claim = journal + '/field-stop.json'
  requireIt(!fs.lstatSync(claim, { throwIfNoEntry:false }), 'FIELD_ALREADY_DISPATCHED')
  let claimed, pinned, original
  const file = lease + '/owner.json'
  const custody = () => {
    requireIt(fence() === true && fileIdentity(file) === owner &&
      fs.readdirSync(lease).length === 1, 'FIELD_LEASE_DRIFT')
    if (claimed) requireIt(fileIdentity(claim) === claimed, 'FIELD_JOURNAL_DRIFT')
    return true
  }
  const observe = () => {
    const { inventory, identity, summary:{ files:current, ...load } } = inspectFiles({ database, backupDir })
    requireIt(current === files, 'FIELD_FILES_DRIFT')
    original ??= identity
    requireIt(identity === original, 'FIELD_LEDGER_REPLACED')
    pinned ??= inventory
    requireIt(isDeepStrictEqual(inventory, pinned), 'FIELD_BACKUPS_DRIFT')
    const actual = liveBinding()
    requireIt(isDeepStrictEqual(actual, binding), 'FIELD_BINDING_DRIFT')
    return { binding:actual, sealed, ...load, held:custody() }
  }
  // C can commit to the ledger before a return to R. All backup pairs, not
  // only the one reported by the scheduler, must survive that operation.
  const stableFiles = () => {
    requireIt(ledgerId(database) === original, 'FIELD_LEDGER_REPLACED')
    requireIt(isDeepStrictEqual(backupInventory(database, backupDir), pinned), 'FIELD_BACKUPS_DRIFT')
  }
  return beginFieldHandoff(review, observe, async window => {
    claimed = claimStop(journal, { sealed, files, owner:sha(owner), pid:process.pid, ...window })
    let recovery, finished = false, verified
    let source = 'N', first, drained, busy = false
    const idle = () => requireIt(!busy, 'FIELD_IN_PROGRESS')
    const release = () => { busy = false }
    const openings = new Set()
    const remaining = limit => {
      requireIt(!finished, 'FIELD_FINISHED')
      custody()
      const ms = Math.floor((recovery ? window.recoverBy : window.decideBy) - performance.now())
      requireIt(ms > 0, recovery ? 'FIELD_RECOVERY_TIMEOUT' : 'FIELD_DECISION_TIMEOUT')
      return Math.min(ms, limit)
    }
    await runtime.stopReviewed(expected, custody, () => {
      observe()
      return remaining(20000)
    })
    const clock = Object.freeze({
      ...window, remaining, custody,
      recover(evidence) {
        idle()
        requireIt(!finished && !recovery, 'FIELD_ALREADY_DECIDED')
        finished = true
        custody()
        const { outcome, externalEffects, proof } = evidence ?? {}
        requireIt(externalEffects === 0 && typeof proof === 'string' && /^[a-f0-9]{64}$/.test(proof) &&
          (outcome === 'no-write' || outcome === 'committed'), 'FIELD_UNKNOWN_EFFECT')
        stableFiles()
        const decisionAt = performance.now()
        requireIt(decisionAt < window.recoverBy, 'FIELD_RECOVERY_TIMEOUT')
        recovery = Object.freeze({ role:outcome === 'no-write' ? 'N' : 'R', decisionAt, proof })
        first = undefined
        if (outcome === 'committed') {
          source = 'C'
          drained = undefined
        }
        finished = false
        return recovery
      },
      finish(role) {
        idle()
        remaining(1)
        stableFiles()
        remaining(1)
        requireIt(role === (recovery?.role ?? 'C') && verified === role, 'FIELD_WRONG_TARGET')
        finished = true
        requireIt(!recovery || recovery.decisionAt <= window.decideBy, 'FIELD_MISSED_CUTOFF')
      },
    })
    sessions.set(clock, (options, opening) => {
      idle()
      remaining(1)
      requireIt(options.database === database && options.lease === lease, 'FIELD_SCOPE')
      stableFiles()
      remaining(1)
      const { digest, expectedWatermark, input } = options
      const role = input?.role
      if (!opening) {
        requireIt(role === source && !drained, 'FIELD_DRAIN_SOURCE')
        const prior = first
        requireIt(expectedWatermark === prior?.watermark &&
          (!prior || (digest === prior.digest && input.mode === prior.mode)), 'FIELD_DRAIN_DRIFT')
        first = undefined
        busy = true
        return { role, stableFiles, release, record({ pid, watermark, mode }) {
          if (!prior) first = { pid, watermark, mode, digest }
          else {
            requireIt(pid !== prior.pid && watermark === prior.watermark && mode === prior.mode,
              'FIELD_DRAIN_DRIFT')
            drained = { digest, watermark }
          }
        } }
      }
      requireIt(role === (recovery?.role ?? 'C'), 'FIELD_WRONG_TARGET')
      requireIt(!openings.has(role), 'FIELD_ALREADY_OPENED')
      requireIt(drained && digest === drained.digest && expectedWatermark === drained.watermark,
        'FIELD_DRAIN_PAIR')
      openings.add(role)
      busy = true
      return { role, stableFiles, release, confirm() { verified = role }, spawned() {
        // Only a failure before C spawns can leave the original N pair intact.
        drained = undefined
        source = role
      } }
    })
    return clock
  })
}

function bindClock(options, opening = false) {
  if (options.clock === undefined) return
  const bind = sessions.get(options.clock)
  requireIt(bind, 'FIELD_SESSION')
  return bind(options, opening)
}

const allowance = (clock, limit) => clock === undefined ? limit : clock.remaining(limit)

// Synchronous checks (including custody) spend the same window as the I/O.
function phaseRemaining(clock, start, limit, code) {
  const shared = allowance(clock, limit)
  const local = Math.floor(start + limit - performance.now())
  requireIt(local > 0, code)
  return Math.min(shared, local)
}

function matchesReader(result, { role, mode, pid, expectedWatermark }) {
  const expected = mode === 'strict' ? 'STRICT_HISTORY' : role === 'C' ?
    'LEGACY_CHANNEL_CONFLICT_READ_ONLY' : 'RETAINED_VIEWS_READ_ONLY'
  return result?.role === role && result.mode === mode && result.verdict === expected &&
    result.pid === pid && result.released === true && result.service === 'maintenance' &&
    result.requests === (role === 'C' ? 16 : 14) && typeof result.watermark === 'string' &&
    /^[a-f0-9]{64}$/.test(result.watermark) &&
    (expectedWatermark === undefined || result.watermark === expectedWatermark)
}

function boundedTimes(result, limit) {
  if (!Array.isArray(result?.scanMs) || result.scanMs.length !== 2 ||
    ![...result.scanMs, result.httpMs].every(ms => Number.isSafeInteger(ms) && ms >= 0 && ms <= limit) ||
    result.httpMs > readbackMs) return false
  // Older receipts only have totals. Never forward arbitrary child fields.
  const parts = result.scanPartsUs
  return parts === undefined || (Array.isArray(parts) && parts.length === 2 &&
    parts.every((row,i) => row && Object.keys(row).length === scanSteps.length &&
      scanSteps.every(k => Number.isSafeInteger(row[k]) && row[k] >= 0) &&
      scanSteps.reduce((total,k) => total + row[k],0) <= result.scanMs[i] * 1000))
}

// A late, clean exit can explain the delay, never authorize a handoff.
export function closedTimeout(out, reader, elapsed) {
  const error = Error('MAINTENANCE_TIMEOUT')
  const totalMs = Math.ceil(elapsed)
  if (!Number.isSafeInteger(totalMs) || totalMs <= 0 || out.length >= cap) return error
  let result
  try { result = JSON.parse(out) } catch { return error }
  if (!matchesReader(result, reader) || !boundedTimes(result, totalMs)) return error
  const [beforeMs, afterMs] = result.scanMs
  // Three independently rounded-up durations can exceed their total by 2 ms.
  if (beforeMs + afterMs + result.httpMs <= totalMs + 2) {
    error.closedReadTiming = { totalMs, beforeMs, httpMs:result.httpMs, afterMs }
    if (result.scanPartsUs) error.closedReadTiming.scanPartsUs = result.scanPartsUs
  }
  return error
}

async function whileClosed({root, env, lease, fence, input:source, database, digest, expectedWatermark, clock},
  advance, start, binding) {
  const deadline = Math.min(start + 45000, performance.now() + allowance(clock, 45000))
  const input = { role:source.role, mode:source.mode, pins:structuredClone(source.pins),
    loaded:structuredClone(source.loaded), ledger:Buffer.from(source.ledger) }
  const { probeGate } = await import('../scripts/fams-maintenance-gate.mjs')
  const { bootIdentity, portRows } = await import('../scripts/fams-lifecycle-coordination.mjs')
  const { launchEnvironment } = await import('../scripts/fams-environment-boundary.mjs')
  const serviceEnv = launchEnvironment(root, env)
  const { role, pins, loaded, mode } = input
  requireIt(!binding || role === binding.role, 'FIELD_ROLE_DRIFT')
  target(input)
  const boot = bootIdentity()
  const file = lease + '/owner.json'
  const leaseHash = sha(fs.readFileSync(file)), leaseIdentity = fileIdentity(file)
  const parent = { pid:process.pid, startTicks:ticks(process.pid) }
  function custody() {
    clock?.custody()
    requireIt(fence() === true && leaseIdentity === fileIdentity(file) &&
      leaseHash === sha(fs.readFileSync(file)) && boot.bootId === loaded.bootId &&
      fs.readdirSync(lease).length === 1 && !fs.lstatSync(root + '/.runtime/fams-code-recovery-pending.json',
        { throwIfNoEntry:false }), 'FENCE_DRIFT')
    verifyGate(root + '/.runtime/fams-launcher.lock')
  }
  function verifyClosed() {
    custody()
    requireIt(portRows(4000).length === 0 && !fs.lstatSync(database + '.writer.lock', { throwIfNoEntry:false }),
      'WRITER_PRESENT')
    const gate = probeGate(database)
    requireIt(gate?.known === true && gate.busy === false, 'ADMISSION_NOT_CLEAR')
    requireIt(dbSnapshot(database) === digest, 'LEDGER_DRIFT')
  }
  function verify() {
    verifyClosed()
    allowance(clock, 1)
    requireIt(performance.now() <= deadline, 'MAINTENANCE_TIMEOUT')
  }
  verify()
  const bytes = JSON.stringify({ role, pins, loaded, mode, ...boot, parent, lease, leaseHash, leaseIdentity,
    databaseIdentity:fileIdentity(database) })
  requireIt(Buffer.byteLength(bytes) <= 16384, 'REQUEST_LIMIT')
  const launcher = fileURLToPath(new URL('../scripts/fams-maintenance-backend.mjs', import.meta.url))
  const child = spawn('/usr/bin/node', [launcher, '--maintenance-read'], {
    cwd:root + '/backend', env:serviceEnv, stdio:['pipe','pipe','pipe'],
  })
  let out = '', err = '', ioError = false
  child.once('error', () => { ioError = true })
  for (const stream of [child.stdout, child.stderr, child.stdin]) {
    stream.on('error', () => { ioError = true })
  }
  child.stdout.on('data', b => { if (out.length < cap) out += b })
  child.stderr.on('data', b => { if (err.length < cap) err += b })
  const done = new Promise(resolve => child.once('close', (code,signal) => resolve({ code,signal })))
  child.stdin.end(bytes)
  // A timeout is not writer release. Never kill a child and then assume vacancy.
  const exit = await done
  verifyClosed()
  const failure = err.match(/^(?:FAMS_PLATFORM_LAUNCH|MAINTENANCE)_REFUSED ([A-Z0-9_]{1,68})\n$/)
  // Do not let an overrun conceal the child's bounded refusal reason.
  const end = performance.now()
  const late = end > deadline
  if (ioError || exit.code !== 0 || exit.signal || err.length || out.length >= cap) {
    const reason = failure ? failure[1] : 'NO_VERIFIED_RECEIPT'
    throw Error(late ? reason + ':MAINTENANCE_TIMEOUT' : reason)
  }
  const reader = { role, mode, pid:child.pid, expectedWatermark }
  if (late) throw closedTimeout(out, reader, end - start)
  binding?.stableFiles()
  allowance(clock, 1)
  requireIt(performance.now() <= deadline, 'MAINTENANCE_TIMEOUT')
  const result = JSON.parse(out)
  requireIt(boundedTimes(result, 45000), 'READBACK_TIMING')
  requireIt(matchesReader(result, reader), 'MAINTENANCE_RESULT')
  return advance ? advance(result, input, verify, custody) : result
}

// The receipt is consumed inside the same locked call, not a reusable launch
// token. The owner keeps the lease through normal readiness and history checks.
export function checkClosed(options) {
  const start = performance.now()
  const binding = bindClock(options)
  return whileClosed(options, undefined, start, binding).then(result => {
    binding?.record(result)
    return result
  }).finally(() => binding?.release())
}

export async function openAfterReadback(options) {
  const start = performance.now()
  const opening = bindClock(options, true)
  try { return await openBound(options, start, opening) }
  finally { opening?.release() }
}

async function openBound({ effect, timeout, backup, ...options }, start, opening) {
  const { clock } = options
  requireIt(typeof effect === 'function' && Number.isSafeInteger(timeout) &&
    timeout > 0 && timeout <= 120000, 'LAUNCH_CONTRACT')
  const confirmed = structuredClone(backup)
  requireIt(confirmed?.schemaVersion === 'fams.sqlite-verified-backup.v1' &&
    confirmed.databasePath === options.database && confirmed.integrityCheck === 'ok' &&
    confirmed.foreignKeyViolationCount === 0 && Number.isFinite(Date.parse(confirmed.createdAt)) &&
    typeof confirmed.backupPath === 'string' && confirmed.backupPath.startsWith('/') &&
    /^[a-f0-9]{64}$/.test(confirmed.sha256) && options.env.FAMS_SQLITE_BACKUP_ENABLED !== 'false',
    'VERIFIED_BACKUP_REQUIRED')
  const { normalRuntime, takeLogEvidence, normalizeHealth } = await import('../scripts/fams-maintenance-lifecycle.mjs')
  requireIt(typeof takeLogEvidence === 'function', 'MAINTENANCE_IMAGE_REQUIRED')
  const { root, lease, database } = options
  const env = { ...options.env }
  const runtime = normalRuntime(root, { env, lease, admissionDatabase:database })
  const expectation = await runtime.bindDatabase()
  requireIt(expectation.database === database, 'DATABASE_MISMATCH')
  runtime.verifyNormalStartup(expectation)
  return whileClosed({ ...options, env }, async (receipt, input, verify, custody) => {
    const closed = performance.now()
    requireIt(closed - start <= 45000, 'MAINTENANCE_TIMEOUT')
    effect({ readback:receipt.verdict, role:receipt.role, watermark:receipt.watermark })
    let started
    const launchFence = () => started ? custody() : verify()
    const launchRemaining = () => phaseRemaining(clock, closed, timeout, 'LAUNCH_TIMEOUT')
    const ready = await runtime.launch('backend', {
      expectation, timeout:launchRemaining(), checkWindow:launchRemaining,
      // The publisher owns this exact lease. Once the launcher has spawned,
      // vacancy no longer applies; keep custody through registration.
      fence:launchFence,
      effect:value => {
        if (value.spawnPid) {
          started = value.spawnPid
          opening?.spawned()
        }
        effect(value)
      },
    }).catch(error => {
      // Only the final 242 coordinator can attest to this exact pre-spawn failure.
      // Keep the error: the operator still has to prove no ledger effect.
      const preStart = takeLogEvidence(error, launchFence)
      if (preStart && !started && !error.secondary?.length) {
        verify()
        effect({ preStart })
      }
      throw error
    })
    const listening = performance.now()
    requireIt(listening - closed <= timeout, 'LAUNCH_TIMEOUT')
    const gate = database.slice(0, database.lastIndexOf('/')) + '/.fams-writer-admission.gate'
    function guard() {
      custody()
      requireIt(ready.info.pid === started && ticks(started) === ready.info.startTime, 'NORMAL_IDENTITY')
      verifyGate(gate, started)
    }
    guard()
    const loaded = { ...input.loaded, api:{ pid:started, startTicks:ready.info.startTime } }
    const quiet = body => {
      const status = normalizeHealth(body, database)
      requireIt(!status.busy && !status.missingBackup &&
        body.runtimeHealth.recoveryReadiness.backupPath === confirmed.backupPath, 'NORMAL_NOT_QUIET')
    }
    let scheduled, pending
    const httpRemaining = start => phaseRemaining(clock, start, readbackMs, 'NORMAL_READBACK_TIMEOUT')
    const normal = await probe({ ...input, loaded }, undefined, {
      guard, backup:confirmed, timeout:httpRemaining(listening),
      initializing() {
        httpRemaining(listening)
        pending = performance.now()
        return phaseRemaining(clock, listening, backupStartupMs, 'BACKUP_STARTUP_TIMEOUT')
      },
      resumeReadback() {
        phaseRemaining(clock, listening, backupStartupMs, 'BACKUP_STARTUP_TIMEOUT')
        return httpRemaining(listening + (scheduled - pending))
      },
      quiet:body => {
        const observed = performance.now()
        quiet(body)
        scheduled ??= observed
      },
    })
    guard()
    requireIt(scheduled !== undefined && normal.verdict === receipt.verdict && normal.service === 'normal' &&
      runtime.observe('backend')?.info.startTime === ready.info.startTime, 'NORMAL_READBACK')
    opening?.stableFiles()
    allowance(clock, 1)
    const timing = { closedMs:closed-start, launchMs:listening-closed,
      schedulerMs:scheduled-listening, historyMs:performance.now()-scheduled,
      ...(normal.backupPolls ? { backupPolls:normal.backupPolls, initializingMs:scheduled-pending } : {}) }
    checkOpening(timing, timeout)
    opening?.confirm()
    return { receipt, normal, ready, timing }
  }, start, opening)
}
