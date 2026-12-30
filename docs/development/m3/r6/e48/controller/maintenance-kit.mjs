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

export function supplement(read) {
  return new Map([
    ['fams-maintenance-backend.mjs', maintenanceLauncher(read('fams-platform-backend.mjs'))],
    ['fams-maintenance-gate.mjs', repairWriterGate(read('fams-writer-admission-gate.mjs'))],
  ])
}
