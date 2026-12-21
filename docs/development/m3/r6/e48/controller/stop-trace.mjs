// Preserve the original K11 controller and the v2 stop policy. Report only
// bounded technical causes, never argv, paths, stack traces or log bodies.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { controllerInputs } from './prepare.mjs'
import { usedKiB, withStageLock } from '../release/stage-k11.mjs'
import { k11LimitKiB } from '../release/matrix.mjs'

const sha = b => createHash('sha256').update(b).digest('hex')
const driver = 'e48-control-k11.mjs'

export function stopTrace(error) {
  if (error == null) return { result: 'returned' }
  const e = error.originalError ?? error
  const cause = e.cause
  const message = String(cause?.message ?? '').split('\n')[0]
  const recognized = /^(owned process disappeared|UNKNOWN_GROUP_MEMBER|FRONTEND_STOP_NOT_CONFIRMED|process must own its group|PROCESS_IDENTITY_CONFLICT:(pid|uid|startTime|pgid|cwd|exe|argv))$/
  const codes = ['ERR_ASSERTION', 'ESRCH', 'EPERM', 'EACCES', 'ENOENT', 'EINVAL', 'EIO']
  return {
    result: 'threw',
    pending: e.code === 'SERVICE_STOP_PENDING',
    refused: error.code === 'STOP_CONFIRMATION_REFUSED',
    reason: /^[a-z_]{1,64}$/.test(error.reason ?? '') ? error.reason : null,
    wrapped: cause != null,
    kind: cause == null ? null : recognized.test(message) ? message : 'other',
    code: codes.includes(cause?.code) ? cause.code : null,
    syscall: ['kill', 'open', 'readlink', 'scandir', 'read'].includes(cause?.syscall) ? cause.syscall : null,
  }
}

export function observe(source) {
  const insert = (anchor, lines) => {
    assert.equal(source.split(anchor).length, 2)
    source = source.replace(anchor, () => lines + '\n' + anchor)
  }
  insert('async function stopController() {', stopTrace.toString())
  insert("      log({ phase: 'controller-stop', controller })",
    "      log({ phase: 'stop-trace', ...stopTrace(null), mode: controller.mode })")
  insert("      receipt.findings.push({ id: 'controller-stop-failed'",
    "      log({ phase: 'stop-trace', ...stopTrace(error) })")
  return source
}

export function traceInputs(work) {
  const inputs = controllerInputs(work, 'K11')
  const pins = JSON.parse(fs.readFileSync(new URL('../release/k11-inputs.json', import.meta.url))).controller
  assert.deepEqual(Object.fromEntries(Object.entries(inputs).map(([name, bytes]) => [name, sha(bytes)])), pins)
  const text = observe(inputs[driver].toString())
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: text })
  return { ...inputs, [driver]: Buffer.from(text) }
}

export async function stageController(work, space, batch, mode, prepare) {
  assert.match(batch, /^(controltrace|webproxy)-\d{2}$/)
  assert(['--check', '--stage', '--verify'].includes(mode))
  await withStageLock(work, space, (root, checkLock) => {
    const dir = root + '/' + batch
    const inputs = prepare(work)
    const files = Object.keys(inputs)
    for (const name of files) {
      assert.match(name, /^[\w-]+\.(mjs|sh)$/)
      assert(Buffer.isBuffer(inputs[name]))
    }
    const used = usedKiB(work, space)
    const size = files.reduce((total, name) => total + 4 * Math.ceil(inputs[name].length / 4096), 4)
    const info = { used, size, driver: sha(inputs[driver]),
      files: Object.fromEntries(files.map(name => [name, sha(inputs[name])])) }
    if (mode !== '--verify') {
      assert.equal(fs.lstatSync(dir, { throwIfNoEntry: false }), undefined)
      assert(used + size + 192 < k11LimitKiB, 'insufficient reserve for controller and receipts')
      if (mode === '--check') return console.log(JSON.stringify(info))
      const disk = fs.statfsSync(root)
      assert(disk.bavail * disk.bsize > 1024 ** 3)
      checkLock()
      fs.mkdirSync(dir, { mode: 0o700 })
      for (const name of files)
        fs.writeFileSync(dir + '/' + name, inputs[name], { flag: 'wx', mode: 0o400 })
      assert(usedKiB(work, space) <= used + size)
    }
    assert.equal(fs.realpathSync(dir), dir)
    assert.deepEqual(fs.readdirSync(dir).sort(), files.sort())
    for (const name of files) {
      const file = dir + '/' + name
      assert.equal(fs.realpathSync(file), file)
      assert(fs.lstatSync(file).isFile())
      assert.equal(sha(fs.readFileSync(file)), sha(inputs[name]))
    }
    console.log(JSON.stringify(info))
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, space, batch, mode] = process.argv
  assert.match(batch, /^controltrace-\d{2}$/)
  await stageController(work, space, batch, mode, traceInputs)
}
