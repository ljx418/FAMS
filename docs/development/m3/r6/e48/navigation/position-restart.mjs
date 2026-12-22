// Included only in the C84 held-tab diagnostic. Restart the unchanged code
// under the existing controller, without remounting any part of the release.
function checkedMount() {
  assert.deepEqual([fs.statSync(APP_DIST).dev, fs.statSync(APP_DIST).ino], mounted)
  const info = fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\n')
    .map(line => line.split(' ')).filter(row => row[4] === APP_DIST)
  assert.equal(info.length, 1)
  assert(info[0][5].split(',').includes('ro'))
  const got = layerDigest(APP_DIST)
  for (const key of ['files','bytes','digest']) assert.equal(got[key], EXPECTED_C[key])
  return {...got, mountOptions:info[0][5]}
}

async function restartReader(session, service, revision) {
  const before = identity()
  const priorEffects = effects()
  const version = revision()
  const pid = service.pid
  assert.equal(LIFECYCLE.observe('backend').info.pid, pid)
  drained()
  const stop = await stopVersion(session, 'C-visible')
  assert.equal(stop.previousPid, pid)
  assert.equal(stop.writerLockPresent, false)
  const next = await startVersion(session, 'C', 'C-resume')
  assert.notEqual(next.pid, pid)
  assert.notEqual(service.commandId, next.commandId)
  assert.equal(next.loaded.digest, service.loaded.digest)
  assert.equal(next.writerLock.pid, next.pid)
  assert.equal(next.gate.busy, true)
  assert.deepEqual(identity(), before)
  assert.equal(effects(), priorEffects)
  drained()
  console.log('E48_POSITION_RESTART '+JSON.stringify({
    pid, newPid:next.pid, code:next.loaded.digest, sameLedger:true, sameEffects:true,
    versionChanged:revision() !== version,
  }))
  return next
}
