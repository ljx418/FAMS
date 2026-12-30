// Build operator-only modules in a private copy of the 242 maintenance
// package. Never regenerate or patch a running installation.
import { createHash } from 'node:crypto'
import { repairWriterGate } from './writer-admission-fix.mjs'

// The command line can disappear between exe and cmdline during SIGTERM.
// Bracket the snapshot with the kernel generation, not a sleep or retry.
export function maintenanceSafety(source) {
  if (typeof source !== 'string' || createHash('sha256').update(source).digest('hex') !==
      '11a6b61da958f50fce83e82bccd081899246b5fd0026d1b65fe2c262628c5356')
    throw Error('SAFETY_PREIMAGE')
  const lines=source.split('\n')
  const start=lines.indexOf('export function processIdentity(pid) {')
  const ret=lines.indexOf('    return {',start)
  const cmd=lines.findIndex((line,i)=>i>ret && line.startsWith('      command: fs.readFileSync('))
  if (start<0 || ret!==start+5 || cmd!==ret+4 || lines[cmd+1]!=='    };')
    throw Error('SAFETY_ANCHOR')
  const command=lines[cmd].trim().slice('command: '.length,-1)
  lines.splice(cmd,2,'      command,','    };',
    '    const observed = '+command+';',
    "    const end = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');",
    "    const final = end.slice(end.lastIndexOf(') ') + 2).trim().split(/\\s+/);",
    "    assert.equal(final[19], fields[19], 'PROCESS_IDENTITY_CONFLICT:startTime');",
    "    assert.equal(final[2], fields[2], 'PROCESS_IDENTITY_CONFLICT:pgid');",
    "    if (final[0] === 'Z') return null;",
    "    assert.deepEqual(observed, command, 'PROCESS_IDENTITY_CONFLICT:argv');",
    "    return current;")
  lines.splice(ret,1,'    const command = '+command+';','    const current = {')
  return lines.join('\n')
}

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
  once("from './mainline-publication-safety.mjs'", "from './fams-maintenance-safety.mjs'")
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
    ['fams-maintenance-safety.mjs', maintenanceSafety(read('mainline-publication-safety.mjs'))],
    ['fams-maintenance-backend.mjs', maintenanceLauncher(read('fams-platform-backend.mjs'))],
    ['fams-maintenance-gate.mjs', repairWriterGate(read('fams-writer-admission-gate.mjs'))],
    ['fams-maintenance-lifecycle.mjs', maintenanceLifecycle(read('fams-lifecycle-coordination.mjs'))],
  ])
}
