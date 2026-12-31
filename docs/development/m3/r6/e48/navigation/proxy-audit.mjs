// A byte-for-byte preview is not a browser session or a volume swap.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { buildPhases, controlManifest, decode, isCandidate, verify } from '../controller/verify.mjs'
import { amended } from '../controller/group-stop.mjs'
import { S1_CONTROL_TARGET } from '../controller/s1-target.mjs'
import { CAPTURE_ORDER, HISTORY_CONTROL_TARGET } from '../controller/history-target.mjs'

const indexN = '95f53d55e753ef205ad6ecccdd39e43b9d92ea785394c33afdf59f1d78a21f1d'
const indexC = 'e68f56e615510a9874cb37e8b526104f19d710a97387a7235a58fa668c5b12b5'
const checkedC = [200, 200, 200, 200, 403, 404, 403, 200]
const expected = ({ indexC: entry = indexC, C = 9372225, R = 8412382 } = {}, split = false) => [
  ['N', 54, 5061126, indexN, 0, 0, [200, 200]],
  ['C', split ? 102 : 101, C, entry, split ? 40 : 39, 53, checkedC],
  ['R', split ? 98 : 97, R, indexN, split ? 44 : 43, split ? 97 : 96, [200, 200, 200]],
  ['C', split ? 102 : 101, C, entry, split ? 40 : 39, split ? 97 : 96, checkedC],
]

// Match the web payload from each sealed manifest, never the K11 fallback.
export function sealedWebTargets() {
  return new Set(['B107', S1_CONTROL_TARGET, HISTORY_CONTROL_TARGET, ...CAPTURE_ORDER])
}

// 严格取本版 web 字段：必须是非数组对象，indexC 为 sha256 摘要，C 与 R 为正安全整数。
// 缺字段、坏字段与非对象一律拒绝，不得回落到 expected() 的 K11 缺省值（降级即误签）。
export function sealedWebFields(target, manifest) {
  assert(['CAP323','CAP328','CAP331','CAP340'].includes(target) || sealedWebTargets().has(target), 'not a sealed web target: ' + target)
  assert(manifest !== null && typeof manifest === 'object' && !Array.isArray(manifest),
    'sealed web target must carry a manifest object: ' + target)
  const web = manifest.web
  assert(web !== null && typeof web === 'object' && !Array.isArray(web),
    'sealed web target must carry web fields: ' + target)
  assert(typeof web.indexC === 'string' && /^[0-9a-f]{64}$/.test(web.indexC),
    'sealed web indexC must be a sha256 digest: ' + target)
  assert(Number.isSafeInteger(web.C) && web.C > 0,
    'sealed web C bytes must be a positive integer: ' + target)
  assert(Number.isSafeInteger(web.R) && web.R > 0,
    'sealed web R bytes must be a positive integer: ' + target)
  return web
}

export function audit(bytes, layout = 'copy', target = 'K11L', native = false) {
  if (native) assert(['CAP185','CAP242'].includes(target) && layout === 'compact')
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
    'start-C', 'h2-ths', ...(native ? ['files','online','after-C-write'] : ['after-C-write','files','online']),
    'stop-C', 'offline',
    'start-R', 'readback-R', 'continuation-R', 'files', 'online', 'offline',
    'stop-R-start-C', 'readback-C-same-id', 'projections-C', 'h2-alipay',
    'files', 'online', 'stop-final', 'offline', 'closed',
    'stop-trace', 'controller-stop', 'e48-cgroup-probe',
  ])
  const pid = events[0].pid
  assert(Number.isSafeInteger(pid) && pid > 1 && pid !== receipt.controller.pid)
  assert(!receipt.lifecycle.some(l => l.pid === pid))
  // 只有本版已核 web 目标按各自目标表严格比对；缺字段或坏字段一律拒绝，不得降级到 K11 缺省。
  const web = ['CAP323','CAP328','CAP331','CAP340'].includes(target) || sealedWebTargets().has(target) ? sealedWebFields(target, controlManifest(target)) : undefined
  const spans = expected(web, target === 'CAP340').map(([role, files, size, index, retained, reused, requests], seq) => {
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
