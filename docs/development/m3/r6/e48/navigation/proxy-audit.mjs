// A byte-for-byte preview is not a browser session or a volume swap.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { buildPhases, controlManifest, decode, isCandidate, verify } from '../controller/verify.mjs'
import { amended } from '../controller/group-stop.mjs'

const indexN = '95f53d55e753ef205ad6ecccdd39e43b9d92ea785394c33afdf59f1d78a21f1d'
const indexC = 'e68f56e615510a9874cb37e8b526104f19d710a97387a7235a58fa668c5b12b5'
const checkedC = [200, 200, 200, 200, 403, 404, 403, 200]
const expected = ({ indexC: entry = indexC, C = 9372225, R = 8412382 } = {}) => [
  ['N', 54, 5061126, indexN, 0, 0, [200, 200]],
  ['C', 101, C, entry, 39, 53, checkedC],
  ['R', 97, R, indexN, 43, 96, [200, 200, 200]],
  ['C', 101, C, entry, 39, 96, checkedC],
]

export function audit(bytes, layout = 'copy', target = 'K11L') {
  assert(target === 'K11L' || ((target === 'K11LR' || isCandidate(target)) && layout === 'compact'))
  assert(['copy', 'slots', 'compact'].includes(layout))
  assert.equal(bytes.toString().split(/\r?\n/).some(l => l.startsWith('E48_SLOT ')), layout === 'slots')
  assert.equal(bytes.toString().split(/\r?\n/).some(l => l.startsWith('E48_COMPACT ')), layout === 'compact')
  const { receipt, raw, peak } = decode(bytes, target)
  const control = verify(receipt, target)
  const { reviewId, operationId } = receipt.projectionExpectation
  const continuation = sha(JSON.stringify([reviewId, operationId]))
  const events = []
  const phases = []
  for (const line of bytes.toString().split(/\r?\n/)) {
    if (line.startsWith('E48_PROXY ')) {
      const entry = JSON.parse(line.slice('E48_PROXY '.length))
      events.push(entry)
      phases.push(entry.state)
    } else if (line.startsWith('{"version":')) {
      events.push(JSON.parse(line))
      phases.push('files')
    } else if (line.startsWith('{"phase":')) phases.push(JSON.parse(line).phase)
  }
  assert.deepEqual(phases, [
    ...buildPhases(target),
    'boot', 'files', 'online', 'offline',
    'start-C', 'h2-ths', 'after-C-write', 'files', 'online', 'stop-C', 'offline',
    'start-R', 'readback-R', 'continuation-R', 'files', 'online', 'offline',
    'stop-R-start-C', 'readback-C-same-id', 'projections-C', 'h2-alipay',
    'files', 'online', 'stop-final', 'offline', 'closed',
    'stop-trace', 'controller-stop', 'e48-cgroup-probe',
  ])
  const pid = events[0].pid
  assert(Number.isSafeInteger(pid) && pid > 1 && pid !== receipt.controller.pid)
  assert(!receipt.lifecycle.some(l => l.pid === pid))
  const web = target === 'B107' ? controlManifest(target).web : undefined
  const spans = expected(web).map(([role, files, size, index, retained, reused, requests], seq) => {
    const [served, online, offline] = events.slice(3 * seq, 3 * seq + 3)
    assert.deepEqual(served, { version: role, pid, proxy: true, files, bytes: size, index })
    const overlap = layout === 'copy' ? {reused} : {matchingBytes:reused}
    assert.deepEqual(online, { seq, role, state: 'online', pid, index, files, retained, ...overlap,
      requests, unchanged: true, continuation: seq ? continuation : null })
    assert([500, 502, 503].includes(offline.status))
    assert.deepEqual(offline, { seq, state: 'offline', pid, index, status: offline.status })
    return { role, files, bytes: size, retained, ...overlap, responses: requests, offlineStatus: offline.status }
  })
  assert.equal(events.length, 13)
  assert.deepEqual(events.at(-1), { state: 'closed', pid, portFree: true, exited: true })
  return {
    profile: target, raw, peak, maintenance: amended, checks: control.checks,
    commands: control.commands, stop: receipt.controller.mode,
    processes: { preview: 1, backend: control.uniqueBackendPids },
    spans, continuedReadbacks: 3, versionStableWindows: 4,
    browser: false, fullSwitchDrills: control.fullSwitchDrills, alipayPositive: control.alipay.positiveVerified,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(audit(read(process.argv[2])), null, 2))
