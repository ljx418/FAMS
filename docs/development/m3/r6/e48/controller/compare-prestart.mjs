export function comparePrestart(prior, loaded, ack, result, post) {
  const HEXC = '0123456789abcdef'
  const DECC = '0123456789'
  const UUID = new RegExp('^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-' +
    '[89ab][0-9a-f]{3}-[0-9a-f]{12}')
  const all = (v, cs) => typeof v === 'string' && v.length > 0 &&
    !v.split('').some((c) => !cs.includes(c))
  const hex64 = (v) => {
    assert.ok(all(v, HEXC) && v.length === 64 &&
      v.split('0').join('').length > 0)
    return v
  }
  const uuid = (v) => {
    assert.ok(all(v, HEXC + '-') && v.length === 36 && UUID.test(v))
    return v
  }
  for (const k of ['nStart.version', 'nStart.commandId', 'nStart.status',
    'nStart.pid', 'nStart.writerLock.present', 'nStart.writerLock.pid',
    'nStart.writerLock.nonce', 'nStart.gate.busy', 'nStart.loaded.version',
    'nStart.loaded.digest', 'nStop.label', 'nStop.previousPid',
    'nStop.commandId', 'nStop.status', 'nStop.writerLockPresent',
    'nStop.gateBusy', 'nStop.backendPort', 'key', 'busyId', 'ledger']) {
    const v = k.split('.').reduce((x, p) => (x ? x[p] : x), prior)
    assert.ok(v !== null && v !== undefined && v !== '')
  }
  const { nStart, nStop, key, busyId } = prior
  const ids = [uuid(nStart.commandId), uuid(nStop.commandId), uuid(busyId),
    uuid(key)]
  assert.equal(new Set(ids).size, 4)
  assert.deepEqual([nStart.version, nStart.status, nStart.gate.busy,
    nStart.writerLock.present, nStart.loaded.version],
    ['N', 'succeeded', true, true, 'N'])
  assert.ok(typeof nStart.writerLock.nonce === 'string' &&
    nStart.writerLock.nonce.trim().length > 0)
  assert.equal(nStart.loaded.digest, hex64(DIST.N.digest))
  assert.deepEqual([nStop.label, nStop.status, nStop.writerLockPresent,
    nStop.gateBusy, nStop.backendPort], ['N-before-C', 'succeeded', false,
    false, []])
  const pid = nStart.pid
  assert.ok(Number.isSafeInteger(pid) && pid > 0)
  assert.deepEqual([nStart.writerLock.pid, nStop.previousPid], [pid, pid])
  assert.equal(processIdentity(pid), null)
  assert.ok(loaded.version === 'C' && typeof loaded.mountOptions ===
    'string' && loaded.mountOptions.split(',').includes('ro') &&
    !loaded.mountOptions.split(',').includes('rw'))
  assert.equal(loaded.digest, hex64(EXPECTED_C.digest))
  assert.deepEqual(Object.keys(post).sort(), ['dev', 'digest', 'ino'])
  assert.deepEqual(post, prior.ledger)
  assert.ok(all(post.dev, DECC) && all(post.ino, DECC) &&
    hex64(post.digest))
  assert.ok(ack && ack.status === 202)
  const a = ack.body, r = result
  const ID = ['action', 'target', 'requestId', 'commandId', 'retryable']
  assert.deepEqual(ID.map((k) => a[k]), ID.map((k) => r[k]))
  for (const o of [a, r]) {
    assert.ok(o.action === 'restart' && o.target === 'backend' &&
      o.retryable === false && !('effects' in o) &&
      !('cleanupPending' in o))
  }
  assert.deepEqual([a.status, r.status, r.error], ['queued', 'failed',
    'service_operation_failed'])
  assert.deepEqual([a.requestId, a.commandId], [key, busyId])
  assert.deepEqual(r.preStart, { stage: 'pre-spawn-log-open',
    code: 'EISDIR', requestId: key, commandId: busyId })
  return { allowRollback: false, rollback: 'not-adjudicated',
    externalEffects: 'not-asserted', requestId: key, commandId: busyId,
    ledgerDigest: post.digest, loadedDigest: loaded.digest,
    nCommandIds: [nStart.commandId, nStop.commandId] }
}
