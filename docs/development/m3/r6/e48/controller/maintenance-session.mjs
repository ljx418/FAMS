// Called only from the single maintenance owner while its durable hold and
// launcher lock are both live. Never release custody on an unknown outcome.
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ticks } from './maintenance-start.mjs'
import { dbSnapshot, fileIdentity, verifyGate } from './maintenance-reader.mjs'
import { probe, target } from './maintenance-probe.mjs'

const sha = b => createHash('sha256').update(b).digest('hex')
const requireIt = (value, code) => { if (!value) throw Error(code) }
const cap = 2048

async function whileClosed({root, env, lease, fence, input:source, database, digest, expectedWatermark}, advance) {
  const deadline = performance.now() + 45000
  const input = { role:source.role, mode:source.mode, pins:structuredClone(source.pins),
    loaded:structuredClone(source.loaded), ledger:Buffer.from(source.ledger) }
  const { probeGate } = await import('../scripts/fams-maintenance-gate.mjs')
  const { bootIdentity, portRows } = await import('../scripts/fams-lifecycle-coordination.mjs')
  const { launchEnvironment } = await import('../scripts/fams-environment-boundary.mjs')
  const serviceEnv = launchEnvironment(root, env)
  const { role, pins, loaded, mode } = input
  target(input)
  const boot = bootIdentity()
  const file = lease + '/owner.json'
  const leaseHash = sha(fs.readFileSync(file)), leaseIdentity = fileIdentity(file)
  const parent = { pid:process.pid, startTicks:ticks(process.pid) }
  function custody() {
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
  const late = performance.now() > deadline
  if (ioError || exit.code !== 0 || exit.signal || err.length || out.length >= cap) {
    const reason = failure ? failure[1] : 'NO_VERIFIED_RECEIPT'
    throw Error(late ? reason + ':MAINTENANCE_TIMEOUT' : reason)
  }
  requireIt(!late, 'MAINTENANCE_TIMEOUT')
  const result = JSON.parse(out)
  requireIt(Array.isArray(result.scanMs) && result.scanMs.length === 2 &&
    [...result.scanMs, result.httpMs].every(ms => Number.isSafeInteger(ms) && ms >= 0 && ms <= 45000) &&
    result.httpMs <= 30000, 'READBACK_TIMING')
  const expected = mode === 'strict' ? 'STRICT_HISTORY' : role === 'C' ?
    'LEGACY_CHANNEL_CONFLICT_READ_ONLY' : 'RETAINED_VIEWS_READ_ONLY'
  requireIt(result.role === role && result.mode === mode && result.verdict === expected &&
    result.pid === child.pid && result.released === true && result.service === 'maintenance' &&
    result.requests === (role === 'C' ? 16 : 14) && /^[a-f0-9]{64}$/.test(result.watermark) &&
    (expectedWatermark === undefined || result.watermark === expectedWatermark), 'MAINTENANCE_RESULT')
  return advance ? advance(result, input, verify, custody) : result
}

// The receipt is consumed inside the same locked call, not a reusable launch
// token. The owner keeps the lease through normal readiness and history checks.
export function checkClosed(options) {
  return whileClosed(options)
}

export async function openAfterReadback({ effect, timeout, backup, ...options }) {
  const start = performance.now()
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
    effect({ readback:receipt.verdict, role:receipt.role, watermark:receipt.watermark })
    let started
    const launchFence = () => started ? custody() : verify()
    const ready = await runtime.launch('backend', {
      expectation, timeout,
      // The publisher owns this exact lease. Once the launcher has spawned,
      // vacancy no longer applies; keep custody through registration.
      fence:launchFence,
      effect:value => {
        if (value.spawnPid) started = value.spawnPid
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
    let scheduled
    const normal = await probe({ ...input, loaded }, undefined, {
      guard, backup:confirmed, quiet:body => {
        quiet(body)
        scheduled ??= performance.now()
      },
    })
    guard()
    requireIt(scheduled !== undefined && normal.verdict === receipt.verdict && normal.service === 'normal' &&
      runtime.observe('backend')?.info.startTime === ready.info.startTime, 'NORMAL_READBACK')
    const timing = { closedMs:closed-start, launchMs:listening-closed,
      schedulerMs:scheduled-listening, historyMs:performance.now()-scheduled }
    return { receipt, normal, ready, timing }
  })
}
