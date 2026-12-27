// E48 旧 N 实退回窗观察器：起点在真正旧 N 停止回执确认后、web.offline 与 C 挂载前；
// 收口在真正 202 同 ID settle 失败、comparePrestart 通过之后。
// beginReturnWindow 必须自包含：全部逻辑、观察者源码与常量都在函数体内，
// 只引用内联作用域里保证存在的标识符，可直接 .toString() 嵌入私有闭包。
// 不接收任何限额或开关参数；未知一律拒绝；不返回任何授信 API。
export async function beginReturnWindow(nStart, nStop, controllerPid) {
  const NL = String.fromCharCode(10)
  const NUL = String.fromCharCode(0)
  const MAX_EVENTS = 4096
  const refuse = (what) => { throw new Error('E48_RETURN_WINDOW_REFUSED: ' + what) }
  const isStr = (v) => typeof v === 'string' && v.length > 0
  const isPid = (v) => Number.isSafeInteger(v) && v > 0
  const hex64 = (v) => typeof v === 'string' && v.length === 64 &&
    !v.split('').some((c) => !'0123456789abcdef'.includes(c)) &&
    v.split('0').join('').length > 0
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const kill = (child) => { try { child.kill('SIGKILL') } catch (e) { return false } return true }

  const snap = (p) => {
    let st
    try { st = fs.lstatSync(p, { bigint: true }) } catch (e) {
      if (e && e.code === 'ENOENT') return ['absent']
      refuse('stat failed')
    }
    return [st.dev.toString(), st.ino.toString(), st.size.toString(),
      st.mtimeNs.toString(), st.ctimeNs.toString(), st.nlink.toString(),
      st.isFile(), st.isDirectory(), st.isSymbolicLink()]
  }
  // 只放过进程已不存在；其它读错误一律拒绝。
  const procText = (p, what) => {
    let v
    try { v = fs.readFileSync(p, 'utf8') } catch (e) {
      if (e && (e.code === 'ENOENT' || e.code === 'ESRCH')) return null
      refuse(what)
    }
    return v
  }
  const statFields = (text, what, min) => {
    const cut = text.lastIndexOf(')')
    if (cut < 0) refuse(what + ' shape')
    const f = text.slice(cut + 2).split(' ')
    if (f.length < min) refuse(what + ' fields')
    return f
  }

  // 1. 本批真实回执形状：未知立即停止。
  if (!nStart || typeof nStart !== 'object' || !nStop || typeof nStop !== 'object') refuse('receipts')
  const s = nStart
  const t = nStop
  if (s.version !== 'N' || s.status !== 'succeeded' || !isStr(s.commandId)) refuse('nStart receipt')
  if (!s.gate || s.gate.busy !== true) refuse('nStart gate')
  if (!s.writerLock || s.writerLock.present !== true || !isStr(s.writerLock.nonce) ||
    s.writerLock.nonce.trim().length === 0) refuse('nStart writer lock')
  if (!isPid(s.pid) || s.writerLock.pid !== s.pid) refuse('nStart pid')
  if (!s.loaded || s.loaded.version !== 'N' || !hex64(s.loaded.digest)) refuse('nStart loaded')
  if (t.label !== 'N-before-C' || t.status !== 'succeeded' || !isStr(t.commandId)) refuse('nStop receipt')
  if (t.writerLockPresent !== false || t.gateBusy !== false) refuse('nStop quiet flags')
  if (!Array.isArray(t.backendPort) || t.backendPort.length !== 0) refuse('nStop backend port')
  if (t.previousPid !== s.pid) refuse('nStop previous pid')
  if (s.commandId === t.commandId) refuse('command ids')

  // 2. 账本与准入门路径。
  if (APP !== '/work/C/app' || APP_DB !== '/work/C/app/backend/prisma/dev.db' ||
    db !== '/work/C/test.db') refuse('ledger paths')
  if (!isStr(APP_SCRIPTS)) refuse('scripts root')
  if (!databaseMount || !isStr(databaseMount.dev) || !isStr(databaseMount.ino)) refuse('database mount')
  const gate = gatePath(APP_DB)
  if (!isStr(gate)) refuse('gate path')
  const bases = [APP_DB, db]
  const tails = ['', '-wal', '-shm', '-journal']
  const tracked = bases.flatMap((b) => tails.map((x) => b + x))
  if (tracked.includes(gate)) refuse('gate overlaps ledger')
  const dirs = [APP_DB.slice(0, APP_DB.lastIndexOf('/')), db.slice(0, db.lastIndexOf('/'))]
  if (dirs[0] === dirs[1]) refuse('ledger dirs')
  for (const d of dirs) { if (fs.realpathSync(d) !== d) refuse('ledger dir realpath') }
  const gateSnap = snap(gate)
  if (gateSnap[0] === 'absent' || gateSnap[8] !== false) refuse('gate file shape')

  // 3. 实际旧 N 写者已退、整组进程已退。
  if (processIdentity(s.pid) !== null) refuse('old N writer alive')
  const groupAlive = (pgid) => {
    let names
    try { names = fs.readdirSync('/proc') } catch (e) { refuse('proc unreadable') }
    for (const name of names) {
      if (!/^[1-9]\d*$/.test(name)) continue
      const text = procText('/proc/' + name + '/stat', 'proc stat')
      if (text === null) continue
      const f = statFields(text, 'proc stat', 3)
      const pgrp = Number(f[2])
      if (!Number.isSafeInteger(pgrp) || pgrp < 0) refuse('proc pgrp')
      if (pgrp === pgid && f[0] !== 'Z') return true
    }
    return false
  }
  if (groupAlive(s.pid)) refuse('old N process group alive')

  // 4. 起点静默：无写者、门不忙、无后端进程与端口、无生命周期残留。
  const wr = writerRecord()
  if (!wr || wr.present !== false) refuse('writer record at begin')
  const gs = gateState()
  if (!gs || !gs.probe || gs.probe.busy !== false) refuse('gate state at begin')
  if (LIFECYCLE.observe('backend') !== null) refuse('lifecycle at begin')
  for (const v of [backendProcesses(), backendPort()]) {
    if (!Array.isArray(v) || v.length !== 0) refuse('backend at begin')
  }

  // 5. 账本形状与观察集合（按 inode 去重：同一 inode 只订一次）。
  const seenIno = new Set()
  const watchSpecs = []
  const addWatch = (p, k, st) => {
    const key = k + ':' + st[0] + ':' + st[1]
    if (seenIno.has(key)) return
    seenIno.add(key)
    watchSpecs.push({ p: p, k: k })
  }
  for (const d of dirs) {
    const st = snap(d)
    if (st[0] === 'absent' || st[7] !== true || st[8] !== false) refuse('ledger dir shape')
    addWatch(d, 'd', st)
  }
  for (const b of bases) {
    const st = snap(b)
    if (st[0] === 'absent' || st[6] !== true || st[8] !== false) refuse('ledger base shape')
    if (st[5] !== '1') refuse('ledger base nlink')
    if (Number(st[2]) <= 0) refuse('ledger base size')
    if (st[0] !== databaseMount.dev || st[1] !== databaseMount.ino) refuse('ledger base mount')
  }
  for (const p of tracked) {
    const st = snap(p)
    if (st[0] === 'absent') continue
    if (st[6] !== true || st[8] !== false || st[5] !== '1') refuse('ledger entry shape')
    addWatch(p, 'f', st)
  }

  // 6. 脚本钉子与真实控制器（起止各核一次）。
  const PINS = ['fams-lifecycle-coordination.mjs', 'fams-service-controller.mjs']
  const CTRL_SCRIPT = 'fams-service-controller.mjs'
  const pinsOk = () => {
    for (const name of PINS) {
      if (!hex64(scriptDigests[name])) refuse('script pin shape')
      if (createDigest(APP_SCRIPTS + '/' + name) !== scriptDigests[name]) refuse('script digest')
    }
  }
  const controllerState = () => {
    if (!isPid(controllerPid)) refuse('controller pid')
    if (processIdentity(controllerPid) === null) return null
    const cstat = procText('/proc/' + controllerPid + '/stat', 'controller stat')
    if (cstat === null) refuse('controller stat')
    const cf = statFields(cstat, 'controller stat', 20)
    if (cf[0] === 'Z' || cf[0] === 'X' || cf[0] === 'x') refuse('controller state')
    if (!/^[1-9]\d*$/.test(cf[19])) refuse('controller generation')
    const cmd = procText('/proc/' + controllerPid + '/cmdline', 'controller cmdline')
    if (cmd === null) refuse('controller cmdline')
    const argv = cmd.split(NUL).filter((x) => x.length > 0)
    const hit = argv.find((x) => x === CTRL_SCRIPT || x.endsWith('/' + CTRL_SCRIPT))
    if (!hit) refuse('controller script')
    let cwd
    try { cwd = fs.readlinkSync('/proc/' + controllerPid + '/cwd') } catch (e) { refuse('controller cwd') }
    if (cwd !== APP) refuse('controller cwd')
    const scriptPath = hit.startsWith('/') ? hit : cwd + '/' + hit
    if (scriptPath !== APP_SCRIPTS + '/' + CTRL_SCRIPT) refuse('controller script path')
    if (createDigest(scriptPath) !== scriptDigests[CTRL_SCRIPT]) refuse('controller script digest')
    return cf[19]
  }

  // 7. 隔离环境与配置探针：起止各核一次，只判等不记录取值。
  const environment = () => {
    const SBX = 'platform-candidate-v1'
    if (!isolation || typeof isolation !== 'object') refuse('isolation')
    if (!isolation.environment || isolation.environment.sandbox !== SBX) refuse('sandbox')
    if (!isolation.chroot || isolation.chroot.hostPathsAbsent !== true) refuse('chroot')
    if (!isolation.network || isolation.network.defaultRoutes !== 0) refuse('routes')
    if (!Array.isArray(isolation.network.devices) || isolation.network.devices.length !== 1 ||
      isolation.network.devices[0] !== 'lo') refuse('devices')
    if (!isolation.syntheticDb || isolation.syntheticDb.absent !== true ||
      isolation.syntheticDb.layoutAbsent !== true) refuse('synthetic db')
    let mountText
    try { mountText = fs.readFileSync('/proc/self/mountinfo', 'utf8') } catch (e) { refuse('mountinfo') }
    const mounts = mountText.split(NL).filter((l) => l.includes(' - ')).map((l) => {
      const a = l.split(' - ')[0].split(' ')
      if (a.length < 6) refuse('mountinfo shape')
      return { mp: a[4], opt: a[5], extra: a.slice(6) }
    })
    const covering = (p) => mounts.filter((e) => e.mp === '/'
      ? p.startsWith('/') : (p === e.mp || p.startsWith(e.mp + '/')))
    const deepest = (p) => {
      let best = null
      for (const e of covering(p)) if (!best || e.mp.length > best.mp.length) best = e
      return best
    }
    for (const p of ['/usr/bin/python3', '/proc/self', dirs[0], dirs[1]]) {
      const c = covering(p)
      if (c.length === 0) refuse('mount cover')
      for (const e of c) {
        if (e.extra.some((f) => f.startsWith('shared:') || f.startsWith('master:'))) refuse('mount propagation')
      }
    }
    const usr = deepest('/usr/bin/python3')
    if (!usr) refuse('usr mount')
    const uopt = usr.opt.split(',')
    if (!uopt.includes('ro') || uopt.includes('rw')) refuse('usr not read-only')
    let py
    try { py = fs.statSync('/usr/bin/python3') } catch (e) { refuse('python3 missing') }
    if (!py.isFile()) refuse('python3 not a file')
    try { fs.accessSync('/usr/bin/python3', fs.constants.X_OK) } catch (e) { refuse('python3 not executable') }
    let selfNs
    let initNs
    try {
      selfNs = fs.readlinkSync('/proc/self/ns/pid')
      initNs = fs.readlinkSync('/proc/1/ns/pid')
    } catch (e) { refuse('proc namespace') }
    if (selfNs !== initNs) refuse('proc namespace mismatch')
    const env = serviceEnv()
    if (!env || typeof env !== 'object') refuse('service env')
    if (env.FAMS_BIND_HOST !== '127.0.0.1') refuse('bind host probe')
    for (const k of ['FAMS_SQLITE_BACKUP_ENABLED', 'FAMS_DAILY_REVIEW_LLM_ENABLED',
      'FAMS_MCP_HTTP_ENABLED']) {
      if (env[k] !== 'false') refuse('feature probe')
    }
  }

  pinsOk()
  const generation0 = controllerState()
  if (generation0 === null) refuse('controller absent')
  environment()

  // 8. 起点账本锚（必须在旧 N 退出后立即采样）与前后元数据基线、本批 nonce。
  const probes0 = { backend: backendProcesses().length, ports: backendPort().length,
    lifecycle: LIFECYCLE.observe('backend') === null ? 0 : 1,
    writers: writerRecord().present ? 1 : 0 }
  const beginLedger = stoppedLedger()
  if (!beginLedger || !isStr(beginLedger.dev) || !isStr(beginLedger.ino) ||
    !hex64(beginLedger.digest)) refuse('begin ledger')
  const metaPaths = [...dirs, ...tracked, gate]
  const beforeRows = metaPaths.map((p) => [p, snap(p)])
  const beforeDigest = createHash('sha256').update(JSON.stringify(beforeRows)).digest('hex')
  const nonce = createHash('sha256').update(JSON.stringify([
    s.commandId, t.commandId, controllerPid, beforeDigest, Date.now()])).digest('hex')

  // 9. 独立观察者：/usr/bin/python3 -I -B -c，标准库 ctypes inotify，只订本批账本。
  const SRC = [
    'import ctypes, json, os, select, stat, struct, sys, time',
    'MAX_EVENTS = 4096',
    'MAX_BYTES = 1048576',
    'LIMIT = 240',
    'def emit(obj):',
    '    sys.stdout.write(json.dumps(obj) + chr(10))',
    '    sys.stdout.flush()',
    'def die(tag):',
    '    emit({"phase": tag})',
    '    os._exit(3)',
    'try:',
    '    nonce = sys.argv[1]',
    '    watches = json.loads(sys.argv[2])',
    '    tracked = json.loads(sys.argv[3])',
    'except Exception:',
    '    die("argv")',
    'lib = ctypes.CDLL(None, use_errno=True)',
    'lib.inotify_init1.restype = ctypes.c_int',
    'lib.inotify_add_watch.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_uint32]',
    'lib.inotify_add_watch.restype = ctypes.c_int',
    'fd = lib.inotify_init1(0o4000 | 0o2000000)',
    'if fd < 0:',
    '    die("init")',
    'DMASK = 0xFCE',
    'FMASK = 0x80E',
    'wds = {}',
    'for w in watches:',
    '    wd = lib.inotify_add_watch(fd, w["p"].encode(), DMASK if w["k"] == "d" else FMASK)',
    '    if wd < 0:',
    '        die("watch")',
    '    if wd in wds:',
    '        die("dupwd")',
    '    wds[wd] = w["p"]',
    'def snap(p):',
    '    try:',
    '        st = os.lstat(p)',
    '    except FileNotFoundError:',
    '        return ["absent"]',
    '    except OSError:',
    '        return ["error"]',
    '    return [str(st.st_dev), str(st.st_ino), str(st.st_size), str(st.st_mtime_ns),',
    '            str(st.st_ctime_ns), str(st.st_nlink), stat.S_ISREG(st.st_mode),',
    '            stat.S_ISDIR(st.st_mode), stat.S_ISLNK(st.st_mode)]',
    'def rows():',
    '    return [[p, snap(p)] for p in tracked]',
    'emit({"phase": "ready", "nonce": nonce, "wds": wds, "rows": rows()})',
    'events = []',
    'overflow = False',
    'lost = False',
    'total = 0',
    'def parse(chunk):',
    '    global overflow, lost',
    '    off = 0',
    '    while off + 16 <= len(chunk):',
    '        wd, mask, cookie, ln = struct.unpack_from("iIII", chunk, off)',
    '        off += 16',
    '        nm = chunk[off:off + ln].split(bytes([0]))[0].decode("utf-8", "replace")',
    '        off += ln',
    '        if mask & 0x4000:',
    '            overflow = True',
    '        if mask & 0x8000:',
    '            lost = True',
    '        events.append([wd, mask, cookie, nm])',
    '    if off != len(chunk):',
    '        lost = True',
    'def drain():',
    '    global lost, total',
    '    while True:',
    '        try:',
    '            chunk = os.read(fd, 65536)',
    '        except BlockingIOError:',
    '            return',
    '        except OSError:',
    '            lost = True',
    '            return',
    '        if chunk == b"":',
    '            return',
    '        total += len(chunk)',
    '        if total > MAX_BYTES or len(events) > MAX_EVENTS:',
    '            lost = True',
    '            return',
    '        parse(chunk)',
    'deadline = time.monotonic() + LIMIT',
    'buf = b""',
    'stop = False',
    'while not stop:',
    '    left = deadline - time.monotonic()',
    '    if left <= 0:',
    '        die("timeout")',
    '    try:',
    '        rfd, _, _ = select.select([fd, 0], [], [], left)',
    '    except OSError:',
    '        lost = True',
    '        break',
    '    if fd in rfd:',
    '        drain()',
    '    if 0 in rfd:',
    '        try:',
    '            chunk = os.read(0, 4096)',
    '        except OSError:',
    '            chunk = b""',
    '        if chunk == b"":',
    '            lost = True',
    '            break',
    '        buf += chunk',
    '        if b"STOP" in buf:',
    '            stop = True',
    'drain()',
    'emit({"phase": "stop", "nonce": nonce, "wds": wds, "events": events,',
    '      "overflow": overflow, "lost": lost, "rows": rows()})',
    'os._exit(0)',
  ].join(NL)

  const { spawn } = await import('node:child_process')
  let child
  try {
    child = spawn('/usr/bin/python3', ['-I', '-B', '-c', SRC, nonce,
      JSON.stringify(watchSpecs), JSON.stringify(metaPaths)],
    { stdio: ['pipe', 'pipe', 'pipe'] })
  } catch (e) { refuse('observer spawn') }
  if (!child || !isPid(child.pid)) { if (child) kill(child); refuse('observer pid') }

  let broken = null
  let finished = false
  if (child.on) child.on('error', () => { broken = 'observer error' })
  let acc = ''
  const lines = []
  const waiters = []
  const pump = () => {
    let i = acc.indexOf(NL)
    while (i >= 0) { lines.push(acc.slice(0, i)); acc = acc.slice(i + 1); i = acc.indexOf(NL) }
    while (waiters.length > 0 && lines.length > 0) waiters.shift()()
  }
  if (child.stdout && child.stdout.setEncoding) child.stdout.setEncoding('utf8')
  if (child.stdout && child.stdout.on) {
    child.stdout.on('data', (d) => { acc += d; pump() })
    child.stdout.on('error', () => { broken = 'observer stream' })
  }
  if (child.stderr && child.stderr.on) child.stderr.on('data', () => {})
  if (child.stdin && child.stdin.on) child.stdin.on('error', () => { broken = 'observer stdin' })
  const closed = new Promise((resolve) => {
    if (child.on) child.on('close', (code, signal) => resolve({ code: code, signal: signal }))
    else resolve({ code: null, signal: null })
  })
  const nextOrExit = (ms, what) => new Promise((resolve, reject) => {
    let done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      reject(new Error('E48_RETURN_WINDOW_REFUSED: ' + what + ' timeout'))
    }, ms)
    const finish = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v) }
    const tryLine = () => { if (!done && lines.length > 0) finish(lines.shift()) }
    tryLine()
    if (done) return
    waiters.push(tryLine)
    closed.then(() => { tryLine(); if (!done) finish(null) })
  })

  let first
  try { first = await nextOrExit(20000, 'observer ready') } catch (e) { kill(child); throw e }
  if (first === null || broken) { kill(child); refuse(broken || 'observer exited before ready') }
  let ready
  try { ready = JSON.parse(first) } catch (e) { kill(child); refuse('observer ready json') }
  if (!ready || ready.phase !== 'ready' || ready.nonce !== nonce) { kill(child); refuse('observer handshake') }
  if (!same(ready.rows, beforeRows)) { kill(child); refuse('observer before rows') }
  const wdMap = new Map()
  for (const k of Object.keys(ready.wds)) wdMap.set(Number(k), ready.wds[k])
  const watched = [...wdMap.values()]
  for (const w of watchSpecs) {
    if (!watched.includes(w.p)) { kill(child); refuse('observer watch set') }
  }
  if (wdMap.size !== watchSpecs.length) { kill(child); refuse('observer watch count') }

  const close = async function close(prior, loaded, command, doneBody) {
    if (finished) refuse('window already finished')
    try { child.stdin.write('STOP' + NL) } catch (e) { kill(child); refuse('observer stop write') }
    let last
    try { last = await nextOrExit(30000, 'observer stop') } catch (e) { kill(child); throw e }
    const exit = await new Promise((resolve) => {
      let settled = false
      const timer = setTimeout(() => { if (!settled) { settled = true; resolve(null) } }, 10000)
      closed.then((v) => { if (settled) return; settled = true; clearTimeout(timer); resolve(v) })
    })
    if (last === null || exit === null || broken) { kill(child); refuse(broken || 'observer stop timeout') }
    if (exit.code !== 0) { kill(child); refuse('observer exit code') }
    let stop
    try { stop = JSON.parse(last) } catch (e) { refuse('observer stop json') }
    if (!stop || stop.phase !== 'stop' || stop.nonce !== nonce) refuse('observer report')
    if (stop.overflow !== false || stop.lost !== false) refuse('observer lost observation')
    if (!same(stop.wds, ready.wds)) refuse('observer watch drift')
    if (!Array.isArray(stop.events) || stop.events.length > MAX_EVENTS) refuse('observer events')
    const dirOf = new Map()
    for (const k of Object.keys(stop.wds)) dirOf.set(Number(k), stop.wds[k])
    let gateEvents = 0
    let ledgerEvents = 0
    for (const ev of stop.events) {
      if (!Array.isArray(ev) || ev.length !== 4) refuse('observer event shape')
      const base = dirOf.get(Number(ev[0]))
      if (base === undefined) refuse('observer event wd')
      const full = ev[3] === '' ? base : base + '/' + ev[3]
      if (full !== gate) { ledgerEvents += 1; continue }
      if ((ev[1] & 0x8) === 0) refuse('gate file replaced')
      gateEvents += 1
    }
    if (ledgerEvents !== 0) refuse('ledger event')
    const afterRows = metaPaths.map((p) => [p, snap(p)])
    if (!same(afterRows, beforeRows)) refuse('ledger metadata changed')
    if (!same(stop.rows, afterRows)) refuse('observer after rows')
    pinsOk()
    const generation1 = controllerState()
    if (generation1 === null || generation1 !== generation0) refuse('controller generation drift')
    environment()
    if (!prior || typeof prior !== 'object' || !same(beginLedger, prior.ledger)) refuse('ledger anchor')
    const probes1 = { backend: backendProcesses().length, ports: backendPort().length,
      lifecycle: LIFECYCLE.observe('backend') === null ? 0 : 1,
      writers: writerRecord().present ? 1 : 0 }
    const post = stoppedLedger()
    const report = comparePrestart(prior, loaded, command, doneBody, post)
    finished = true
    return {
      schema: 'e48.return-window.evidence.v1',
      nonce: nonce,
      controllerPid: controllerPid,
      nCommandIds: [s.commandId, t.commandId],
      observer: {
        watches: watchSpecs.length,
        gateEvents: gateEvents,
        ledgerEvents: ledgerEvents,
        beforeDigest: beforeDigest,
        afterDigest: createHash('sha256').update(JSON.stringify(afterRows)).digest('hex'),
      },
      ledger: { dev: post.dev, ino: post.ino, digest: post.digest },
      ledger0: { dev: beginLedger.dev, ino: beginLedger.ino, digest: beginLedger.digest },
      probes: { backend: probes0.backend + probes1.backend,
        ports: probes0.ports + probes1.ports, lifecycle: probes0.lifecycle + probes1.lifecycle,
        writers: probes0.writers + probes1.writers },
      report: report,
    }
  }
  close.cancel = async () => {
    if (finished) return false
    finished = true
    try { child.stdin.write('STOP' + NL) } catch (e) { kill(child) }
    await new Promise((resolve) => {
      let settled = false
      const timer = setTimeout(() => { if (!settled) { settled = true; resolve(null) } }, 10000)
      closed.then(() => { if (settled) return; settled = true; clearTimeout(timer); resolve(null) })
    })
    kill(child)
    return true
  }
  return close
}
