// Private one-shot child of the locked lifecycle controller. No normal server
// import, no arbitrary HTTP target, and no escalation from maintenance to serve.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { verifyGate, fileIdentity, withReader } from './maintenance-reader.mjs'
import { probe, target } from './maintenance-probe.mjs'

export const ticks = pid => {
  const row = fs.readFileSync('/proc/' + pid + '/stat', 'utf8')
  return row.slice(row.lastIndexOf(') ') + 2).split(' ')[19]
}
const sha = b => createHash('sha256').update(b).digest('hex')

export function held({ lease, leaseIdentity, leaseHash, parent, bootId, network }, root) {
  const file = lease + '/owner.json'
  if (parent.pid !== process.ppid || ticks(parent.pid) !== parent.startTicks ||
      fs.readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim() !== bootId ||
      fs.readlinkSync('/proc/self/ns/net') !== network ||
      fs.readlinkSync('/proc/' + parent.pid + '/ns/net') !== network ||
      fileIdentity(file) !== leaseIdentity || sha(fs.readFileSync(file)) !== leaseHash ||
      fs.readdirSync(lease).length !== 1 ||
      fs.lstatSync(root + '/.runtime/fams-code-recovery-pending.json',{throwIfNoEntry:false})) return false
  verifyGate(root + '/.runtime/fams-launcher.lock', parent.pid)
  return ticks(parent.pid) === parent.startTicks
}

async function main() {
  if (process.argv.length !== 2 || process.stdin.isTTY) throw Error('PRIVATE_PIPE_REQUIRED')
  let raw = ''
  process.stdin.setEncoding('utf8')
  for await (const bytes of process.stdin) {
    raw += bytes
    if (Buffer.byteLength(raw) > 16384) throw Error('REQUEST_LIMIT')
  }
  const req = JSON.parse(raw)
  const backend = process.cwd(), root = path.dirname(backend)
  const { maintenanceLease } = await import('../scripts/fams-lifecycle-coordination.mjs')
  const { enforceEnvironment } = await import('../scripts/fams-environment-boundary.mjs')
  const production = enforceEnvironment(root)
  if (backend !== root + '/backend' || req.lease !== (production ? maintenanceLease : root + '/.maintenance-lease') ||
      req.loaded.bootId !== req.bootId || req.parent.pid <= 1 || !held(req, root)) throw Error('NOT_MAINTENANCE_OWNER')
  const authority = JSON.parse(fs.readFileSync(req.lease + '/owner.json', 'utf8'))
  if (authority.schemaVersion !== 'fams.readback-custody.v1' || authority.pid !== process.ppid ||
      authority.startTicks !== req.parent.startTicks || authority.bootId !== req.bootId ||
      authority.network !== req.network || authority.root !== root || authority.mode !== req.mode ||
      authority.authorizedPins !== sha(JSON.stringify({alipay:req.pins.alipay, tonghuashun:req.pins.tonghuashun})))
    throw Error('UNBOUND_SCOPE')
  const input = { role:req.role, mode:req.mode, pins:req.pins,
    loaded:{ ...req.loaded, api:{ pid:process.pid, startTicks:ticks(process.pid) } },
    ledger:fs.readFileSync(new URL('../ledger.json', import.meta.url)) }
  target(input)
  let watermark
  const result = await withReader({ backend, role:req.role, pins:req.pins, databaseIdentity:req.databaseIdentity,
    fence:() => held(req, root) }, async auth => {
    watermark = auth.watermark
    return probe(input, auth)
  })
  process.stdout.write(JSON.stringify({ ...result, pid:process.pid, watermark, released:true }) + '\n')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    // Never print input, account identities, HTTP bodies or raw Prisma errors.
    const code = error.code === 'ABORT_ERR' || error.name === 'TimeoutError' ? 'READBACK_HTTP_TIMEOUT' :
      /^[A-Z][A-Z0-9_]{1,68}$/.test(error.message) ? error.message : 'CHECK_FAILED'
    process.stderr.write('MAINTENANCE_REFUSED ' + code + '\n')
    process.exitCode = 1
  })
}
