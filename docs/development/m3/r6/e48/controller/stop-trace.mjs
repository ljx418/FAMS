// Preserve the original K11 controller and the v2 stop policy. Report only
// bounded technical causes, never argv, paths, stack traces or log bodies.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { controllerInputs } from './prepare.mjs'
import { stageTools } from '../release/stage-tools.mjs'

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

export function stageController(work, space, batch, mode, prepare) {
  assert.match(batch, /^(controltrace|webproxy)-\d{2}$/)
  return stageTools(work, space, batch, mode, prepare, driver)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, space, batch, mode] = process.argv
  assert.match(batch, /^controltrace-\d{2}$/)
  await stageController(work, space, batch, mode, traceInputs)
}
