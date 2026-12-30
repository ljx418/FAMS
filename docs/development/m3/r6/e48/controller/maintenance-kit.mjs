// Build two operator-only modules in a private copy of the 242 maintenance
// package. Never regenerate or patch a running installation.
import { createHash } from 'node:crypto'
import { repairWriterGate } from './writer-admission-fix.mjs'

export function maintenanceLauncher(source) {
  if (typeof source !== 'string' || createHash('sha256').update(source).digest('hex') !==
      '6ee1fb858a884e2a7842eb6304b3a1a0dcad8a650f5e09123ed3a069d8944dc6')
    throw Error('PLATFORM_WRAPPER_PREIMAGE')
  // Both original execve branches keep their profile, mount, operator and
  // environment checks. The sidecar lives outside the N/C/R slot.
  return source
    .replace('const root=path.dirname(path.dirname(script))', 'const root=path.dirname(process.cwd())')
    .replace("entry='dist/index.js'", "entry=fileURLToPath(new URL('../controller/maintenance-start.mjs',import.meta.url))")
    .replace('const args=process.argv.slice(2)', `if (process.argv.length !== 3 || process.argv[2] !== '--maintenance-read' ||
    process.cwd() !== path.join(root, 'backend') || fs.realpathSync(root) !== root ||
    process.env.FAMS_TASK_RECOVERY_QUARANTINE !== undefined || process.env.FAMS_TASK_RECOVERY_MODE !== undefined)
  throw Error('MAINTENANCE_INVOCATION_REFUSED')
const args=[entry]`)
    .replace('const production=enforceEnvironment(root)', `const production=enforceEnvironment(root)
    if (production && (production.placement !== 'retained' ||
        !fs.existsSync('/etc/fams/paused-batch1-approved.d/legacy-task-exit.json')))
      throw Error('RETAINED_PROFILE_REQUIRED')`)
}

// Operator-only hooks on the exact retained lifecycle. Custody also protects
// cleanup, but a spent admission window must not prevent safe cleanup.
export function maintenanceLifecycle(source) {
  const original = "if (side === 'backend' && listeners.length) {"
  if (typeof source !== 'string' || createHash('sha256').update(source).digest('hex') !==
      '24f2fe7ca0916c3c72f97dbbf8d79a3d47ff1b5d4bf443fad377024e8398d32d' ||
      source.split(original).length !== 2) throw Error('LIFECYCLE_PREIMAGE')
  const once = (from, to) => {
    if (source.split(from).length !== 2) throw Error('LIFECYCLE_ANCHOR')
    source = source.replace(from, to)
  }
  once(original, `if (side === 'backend') {
          requireThat(listeners.length > 0, 'SERVICE_STOP_PENDING',
            'Backend startup not observable; retain custody without TERM');`)
  once('beforeSignal = async () => {}) {', 'beforeSignal = async () => {}, admission) {')
  once('writeCas(files.stopping, saved.stopping, record, () => {',
    `if (admission) {
      requireThat(!saved.stopping, 'PID_CAS_CONFLICT', 'Existing stop record');
      admission();
    }
    writeCas(files.stopping, saved.stopping, record, () => {
      admission?.();`)
  once('try { await beforeSignal(); }', `try {
      await beforeSignal();
      fence();
      requireThat(same(records(side), recorded), 'PID_CAS_CONFLICT', 'PID records changed before SIGTERM');
      assert.deepEqual(observe(side, { ignoreStopping: true }), expected);
      if (admission) timeout = Math.min(timeout, admission());
    }`)
  once(`    fence();
    requireThat(same(records(side), recorded), 'PID_CAS_CONFLICT', 'PID records changed before SIGTERM');
    assert.deepEqual(observe(side, { ignoreStopping: true }), expected);
    try {`, '    try {')
  once('return { boot: initialBoot, checkBoot, observe, records, launch, stop, resumeFrontend };',
    `const stopReviewed = (expected, custody, admission) =>
    stop('backend', expected, custody, admission(), undefined, admission);
  return { boot: initialBoot, checkBoot, observe, records, launch, stop, stopReviewed, resumeFrontend };`)
  once('async function launch(side, { env, fence, checkReady,',
    'async function launch(side, { env, fence, checkWindow, checkReady,')
  once('stopTimeout = 20_000 }) {\n    fence();\n    const previous = records(side);',
    `stopTimeout = 20_000 }) {
    const active = () => { fence(); checkWindow?.(); };
    active();
    const previous = records(side);`)
  once('child = spawn(service.executable, service.args, {',
    'active();\n        child = spawn(service.executable, service.args, {')
  once('await registered(initial);', 'active();\n        await registered(initial);')
  once('const deadline = Date.now() + timeout;\n      while (Date.now() < deadline) {\n        fence();',
    'const deadline = performance.now() + timeout;\n      while (performance.now() < deadline) {\n        active();')
  once('          publish(side, ready, previous, fence, effect);',
    '          active();\n          publish(side, ready, previous, active, effect);')
  return source
}

export function supplement(read) {
  return new Map([
    ['fams-maintenance-backend.mjs', maintenanceLauncher(read('fams-platform-backend.mjs'))],
    ['fams-maintenance-gate.mjs', repairWriterGate(read('fams-writer-admission-gate.mjs'))],
    ['fams-maintenance-lifecycle.mjs', maintenanceLifecycle(read('fams-lifecycle-coordination.mjs'))],
  ])
}
