export function stageStartFault() {
  const LOG = 'fams-backend.log'
  const RO = 'remount,bind,ro,nodev,noexec,nosuid'
  const SBX = 'platform-candidate-v1'
  const logPath = APP_LOGS + '/' + LOG
  const same = (p) => fs.realpathSync(p) === p
  const snap = (p) => {
    const s = fs.lstatSync(p, { bigint: true })
    return { dev: s.dev.toString(), ino: s.ino.toString(),
      size: s.size.toString(), mtimeNs: s.mtimeNs.toString(),
      ctimeNs: s.ctimeNs.toString(), nlink: s.nlink.toString(),
      file: s.isFile(), dir: s.isDirectory() }
  }
  const table = () => fs.readFileSync('/proc/self/mountinfo', 'utf8')
    .split(String.fromCharCode(10)).filter((l) => l.includes(' - '))
    .map((l) => {
      const a = l.split(' - ')[0].split(' ')
      return { id: a[0], mp: a[4], opt: a[5], extra: a.slice(6) }
    })
  const at = (t, mp) => t.filter((e) => e.mp === mp)
  const under = (t, mp) => t.filter((e) => e.mp.startsWith(mp + '/'))
  assert.ok(APP === '/work/C/app' && APP_LOGS === APP + '/logs' &&
    same(APP) && same(APP_LOGS))
  assert.ok(isolation.environment.sandbox === SBX &&
    process.env.FAMS_RESEARCH_SANDBOX === SBX &&
    isolation.chroot.hostPathsAbsent === true &&
    isolation.network.defaultRoutes === 0 &&
    isolation.syntheticDb.absent === true &&
    isolation.syntheticDb.layoutAbsent === true)
  assert.deepEqual(isolation.network.devices, ['lo'])
  assert.ok(fs.statfsSync(APP).type === TMPFS &&
    fs.statfsSync(APP_LOGS).type === TMPFS)
  const pre = table()
  assert.equal(at(pre, APP_LOGS).length, 0)
  assert.equal(under(pre, APP_LOGS).length, 0)
  const cov = pre.filter((e) => e.mp === '/' ||
    APP_LOGS.startsWith(e.mp + '/'))
  assert.ok(cov.length > 0 && cov.every((e) => !e.extra.some((f) =>
    f.startsWith('shared:') || f.startsWith('master:'))))
  const dir0 = snap(APP_LOGS)
  const log0 = snap(logPath)
  assert.ok(dir0.dir && log0.file && log0.nlink === '1')
  const dig0 = createDigest(logPath)
  assert.ok(typeof dig0 === 'string' && dig0.length === 64 &&
    !dig0.split('').some((c) => !'0123456789abcdef'.includes(c)) &&
    dig0.split('0').join('').length > 0)
  const tmp = fs.mkdtempSync(APP + '/start-fault-')
  const inner = tmp + '/' + LOG
  fs.mkdirSync(inner)
  assert.ok(same(tmp) && same(inner) &&
    fs.realpathSync(tmp + '/..') === APP)
  const tmp0 = snap(tmp)
  const in0 = snap(inner)
  assert.ok(tmp0.dir && in0.dir && fs.readdirSync(inner).length === 0)
  assert.equal(fs.readdirSync(tmp).length, 1)
  mount(['--bind', tmp, APP_LOGS])
  mount(['-o', RO, APP_LOGS])
  const check = (t, want) => {
    const mine = at(t, APP_LOGS)
    assert.ok(mine.length === 1 && mine[0].id === want)
    const o = mine[0].opt.split(',')
    assert.ok(o.includes('ro') && o.includes('nodev') &&
      o.includes('noexec') && o.includes('nosuid'))
    assert.equal(under(t, APP_LOGS).length, 0)
    const live = snap(APP_LOGS)
    assert.ok(live.dir && live.dev === tmp0.dev && live.ino === tmp0.ino)
    assert.ok(snap(logPath).dir && snap(logPath).ino === in0.ino)
  }
  const t1 = table()
  assert.equal(at(t1, APP_LOGS).length, 1)
  const id = at(t1, APP_LOGS)[0].id
  check(t1, id)
  let done = false
  return () => {
    assert.equal(done, false)
    done = true
    const t2 = table()
    check(t2, id)
    assert.deepEqual(snap(inner), in0)
    assert.ok(fs.readdirSync(inner).length === 0 &&
      fs.readdirSync(tmp).length === 1)
    umount(APP_LOGS)
    assert.equal(table().filter((e) => e.id === id).length, 0)
    assert.deepEqual([snap(APP_LOGS), snap(logPath), snap(tmp),
      snap(inner), createDigest(logPath)],
      [dir0, log0, tmp0, in0, dig0])
    fs.rmdirSync(inner)
    assert.equal(fs.readdirSync(tmp).length, 0)
    fs.rmdirSync(tmp)
  }
}
