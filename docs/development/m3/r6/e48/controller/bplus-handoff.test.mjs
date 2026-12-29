import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { rehearsalRoot } from './volume-admission.mjs'
import { read, sha } from '../integration/plan.mjs'
import { absentAdvice, assertKernelFlags, assertMountedPin, controlRuntime, historyContext, historyReturnNMode,
  HISTORY_RETURN_N_OPTION, joinHistoryHandoff, joinHistoryMountedHandoff, joinHistoryReturnNHandoff,
  joinCaptureMountedHandoff, joinCaptureRowMountedHandoff, joinCaptureReturnNHandoff, joinHistoryVolumeHandoff,
  joinChannelMountedHandoff, joinSleeveMountedHandoff, joinReanchorMountedHandoff, joinTransitionMountedHandoff,
  mountedHandoffUpdates, mountedVolumeController, mountedVolumeFragment,
  returnDriverKind, volumeHandoffUpdates } from './bplus-handoff.mjs'
import { HISTORY_ASSEMBLY_RECEIPT, HISTORY_ASSEMBLY_RECEIPT_SHA, HISTORY_CONTROL_TARGET,
  HISTORY_HANDOFF_OPTION, HISTORY_RECEIPTS_OPTION, captureReceipt, captureHandoffProfile } from './history-target.mjs'
import { HISTORY_GUARD_MARK } from './observe.mjs'
import { verifyReceiptHistory } from './bplus-receipts.mjs'
import { verifyContinuation } from './continuation-audit.mjs'
import { controlManifest, decode, isCandidate } from './verify.mjs'

test('mounted rehearsal binds a fresh batch and a private RAM name only', () => {
  const name = 'fams-r6-e48-199-Q4s2Af'
  assert.equal(rehearsalRoot('199', name), '/dev/shm/' + name)
  for (const id of ['198', '200', '0199', '199 ', 199]) {
    assert.throws(() => rehearsalRoot(id, name))
  }
  for (const other of [name + '/', name + '\n', '../' + name, '/dev/shm/' + name,
    name.slice(0,-1), 'fams-r6-e48-199-..test', name + ';', undefined]) {
    assert.throws(() => rehearsalRoot('199', other))
  }
})

const target = 'B107'
const current = controlManifest(target)
const old = controlManifest('C84')

test('same N, separately pinned C and R, active and rollback allocations agree', () => {
  assert(isCandidate(target))
  assert.equal(isCandidate('B108'),false)
  assert.equal(current.N.digest,old.N.digest)
  assert.deepEqual(current.slots.N,old.slots.N)
  assert.equal(current.ledgerBefore,old.ledgerBefore)
  for (const role of ['C','R']) {
    assert.notEqual(current[role].digest,old[role].digest)
    assert.notEqual(current.slots[role].hash,old.slots[role].hash)
  }
  assert.deepEqual(current.rollback.map(item=>item.path),[
    'backend/dist/services/review/alipayOneClickReviewService.js',
    'backend/dist/routes/dailyReview.js',
  ])
  assert.deepEqual(current.contract.legs.map(v=>v.actions),[1989,1946,1946])
  const { N, C, R, add, save } = current.slots
  assert.equal(N.kib4+C.kib4+add.kib4,81076)
  assert.equal(R.kib4+C.kib4+save.kib4,81076)
})

test('select the K11 matrix before dispatch, not the generic G6 runner', {
  skip: process.env.E48_WORK && process.env.E48_SPACE ? false : 'no isolated matrix provided',
},async()=>{
  const {root,variables} = await controlRuntime(process.env.E48_WORK,process.env.E48_SPACE)
  for (const key of ['G5','G6']) assert.equal(variables[key],root+'/k11-run-01')
  assert.equal(sha(read(variables.G6+'/rows.json')),'2be785a91a17503cfef928bff392d3f173c81e5f13af46ca3bac7e22560bc9b6')
  assert.equal(variables.G5_FILES,2046)
  assert.equal(variables.EXP_C,variables.G5_DIGEST)
})

test('unconfigured explanation is optional; reject false reasons, extra blockers and missing facts',()=>{
  const llm = { configured:false, enabled:false, required:false, failureCode:'llm_not_configured' }
  const absent = ['CURRENT_ADVICE_CONSUMER_NOT_READY']
  assert(absentAdvice(llm,absent))
  for (const patch of [{required:true},{required:undefined},{enabled:true},{configured:true},
    {failureCode:'llm_not_configured_or_disabled'}]) {
    assert(!absentAdvice({...llm,...patch},absent))
  }
  for (const blockers of [null,[],absent[0],['strict_llm_unavailable'],[...absent,'strict_llm_unavailable']]) {
    assert(!absentAdvice(llm,blockers))
  }
})

test('a renamed C84 run cannot evidence B107', {
  skip: process.env.E48_CONTROL_PIPE_C84 ? false : 'C84 evidence not supplied',
},()=>{
  const bytes=read(process.env.E48_CONTROL_PIPE_C84)
  verifyContinuation(bytes,'C84')
  assert.throws(()=>decode(Buffer.from(bytes.toString().replaceAll('C84',target)
    .replaceAll('c84',target.toLowerCase())),target))
})

test('read the same service run; reject stale ledger, missing rollback, and a changed risk reason', {
  skip: process.env.E48_CONTROL_PIPE_B107 ? false : 'B107 evidence not supplied',
},()=>{
  const bytes = read(process.env.E48_CONTROL_PIPE_B107)
  const summary = verifyContinuation(bytes,target)
  assert.equal(summary.positiveWorkflowAcceptance,false)
  assert.equal(summary.observed.samples,38)
  assert.equal(summary.checks.length,4)
  assert.throws(()=>decode(bytes,'C84'))
  const bad = (oldValue,changed) => {
    const text = bytes.toString()
    assert(text.includes(oldValue))
    assert.throws(()=>verifyContinuation(Buffer.from(text.replace(oldValue,changed)),target))
  }
  bad('E48_G6_LEDGER_INSTALLED '+current.contract.rows.sha256,'E48_G6_LEDGER_INSTALLED '+old.contract.rows.sha256)
  bad('"label":"b107-rollback-runtime"','"label":"b107-rollback-missing"')
  bad('E48_BPLUS_ASSEMBLED ','E48_OLD_ASSEMBLY ')
  bad('{"phase":"audit","ok":true,"links":5,"escaping":0}',
    '{"phase":"audit","ok":true,"links":5,"escaping":1}')
  bad('{"phase":"stream-check","ok":true', '{"phase":"stream-check","ok":false')
  const marker = 'E48_B107_CONTROL '
  const row = bytes.toString().split(/\r?\n/).find(s=>s.startsWith(marker))
  const record = JSON.parse(row.slice(marker.length))
  record.alipay.riskRefusal.blockers = JSON.stringify(['strict_llm_unavailable'])
  bad(row,marker + JSON.stringify(record))
})

test('HTTP historical receipts require both endpoints, same effects, conflicts, order and matching live PIDs', {
  skip: process.env.E48_RECEIPT_PIPE ? false : 'no isolated history HTTP run',
},()=>{
  const bytes = read(process.env.E48_RECEIPT_PIPE)
  assert.equal(verifyContinuation(bytes,target).positiveWorkflowAcceptance,false)
  const { lifecycle } = decode(bytes,target).receipt
  const verify = data=>verifyReceiptHistory(data,lifecycle)
  const legs = verify(bytes)
  assert.deepEqual(legs.map(x=>x.same),[[200,200,200,200],[200,409,200,409],[200,200,200,200]])
  const prefix = 'E48_BPLUS_RECEIPTS '
  const raw = bytes.toString()
  const row = raw.split(/\r?\n/).filter(l=>l.startsWith(prefix))[1]
  const reject = altered=>assert.throws(()=>verify(Buffer.from(raw.replace(row,altered))))
  reject('')
  reject(row+'\n'+row)
  for (const change of [
    x=>{x.pid++}, x=>{x.after=x.before.split('').reverse().join('')}, x=>{x.leg='C2'},
    x=>x.rows.pop(), x=>{x.rows[1].status=200}, x=>{x.rows[3].operation='other'},
    x=>{x.rows[2].conflict=200}, x=>{x.rows[0].reused=false}, x=>{x.rows[0].code='CONFLICT'},
    x=>{x.rows[1].envelope='CONFLICT'}, x=>{x.rows[1].cause='generic'},
  ]) {
    const value = JSON.parse(row.slice(prefix.length))
    change(value)
    reject(prefix+JSON.stringify(value))
  }
})
test('HIST context factory keeps one copy of target, receipt, plan and checks; wide switches stay off by default', () => {
  const ordinary = historyContext()
  assert.equal(ordinary.identity, HISTORY_CONTROL_TARGET)
  assert.equal(ordinary.receiptPath, HISTORY_ASSEMBLY_RECEIPT)
  assert.equal(ordinary.receiptSha, HISTORY_ASSEMBLY_RECEIPT_SHA)
  assert.equal(ordinary.shareToolsDir, null)
  assert.equal(ordinary.allowPrestart, false)
  assert.equal(ordinary.allowReturnN, false)
  assert.notEqual(ordinary.historyReturn, true)
  assert.equal(typeof ordinary.plan, 'function')
  assert.equal(typeof ordinary.verifyReceipt, 'function')
  assert.equal(typeof ordinary.checkController, 'function')
  const wide = historyContext(true)
  assert.equal(wide.identity, ordinary.identity)
  assert.deepEqual(wide.target, ordinary.target)
  assert.notEqual(wide.target, ordinary.target)
  assert.equal(wide.receiptPath, ordinary.receiptPath)
  assert.equal(wide.receiptSha, ordinary.receiptSha)
  assert.equal(wide.shareToolsDir, null)
  assert.equal(wide.allowPrestart, true)
  assert.equal(wide.allowReturnN, true)
  assert.equal(wide.historyReturn, true)
  // 覆盖对象与非布尔值一律拒绝：plan、identity、verifyReceipt 不能被替换，普通路径仍为假。
  const injected = { identity: 'X', plan: () => ({ manifest: {}, priorBytes: Buffer.alloc(0) }),
    verifyReceipt: () => {}, allowPrestart: true, allowReturnN: true, historyReturn: true }
  for (const bad of [injected, { plan: () => ({}) }, { identity: 'X' }, { verifyReceipt: () => {} },
    1, 0, 'true', null, []]) {
    assert.throws(() => historyContext(bad))
  }
  const plain = historyContext(false)
  assert.equal(plain.allowPrestart, false)
  assert.equal(plain.allowReturnN, false)
  assert.notEqual(plain.historyReturn, true)
  assert.equal(plain.identity, HISTORY_CONTROL_TARGET)
  assert.equal(typeof plain.plan, 'function')
  assert.equal(typeof plain.verifyReceipt, 'function')
  assert.notEqual(plain.plan, injected.plan)
  assert.notEqual(plain.verifyReceipt, injected.verifyReceipt)
})

test('kernel flags refuse the wide switch on ordinary HIST and S1 targets', () => {
  const ordinary = historyContext()
  const wide = historyContext(true)
  assertKernelFlags(wide, true, true, true)
  assertKernelFlags(ordinary, false, false, false)
  assertKernelFlags(wide, false, false, false)
  for (const flags of [[true, true, true], [false, true, true], [true, false, false], [false, false, true]]) {
    assert.throws(() => assertKernelFlags(ordinary, ...flags))
  }
  assert.throws(() => assertKernelFlags(wide, true, false, true))
  assert.throws(() => assertKernelFlags({ allowPrestart: true, allowReturnN: false }, true, true, true))
  assert.throws(() => assertKernelFlags({ allowPrestart: false, allowReturnN: true }, true, true, true))
})

test('return-n driver kind: HIST takes the history driver and the original N path is unchanged', () => {
  const ordinary = historyContext()
  const wide = historyContext(true)
  assert.equal(returnDriverKind(wide, true), 'history')
  assert.equal(returnDriverKind(ordinary, true), 'original')
  assert.equal(returnDriverKind(wide, false), null)
  assert.equal(returnDriverKind(ordinary, false), null)
  for (const context of [{ historyReturn: 'true' }, { historyReturn: 1 }, { historyReturn: false }, {}]) {
    assert.equal(returnDriverKind(context, true), 'original')
  }
})

test('history return-n batch id: three digits, 134..999, no leading zero; every other option stays legacy', () => {
  const option = HISTORY_RETURN_N_OPTION
  assert.notEqual(HISTORY_HANDOFF_OPTION, option)
  assert.notEqual(HISTORY_RECEIPTS_OPTION, option)
  for (const id of ['134', '135', '500', '999']) {
    assert.equal(historyReturnNMode(id, option), 'relocated')
  }
  for (const id of ['133', '127', '100', '13', '012', '0134', '1000', '1340', 'abc', '', '13a', ' 134',
    134, 999, ['134'], null, undefined]) {
    assert.throws(() => historyReturnNMode(id, option))
  }
  for (const other of ['--sealed-history-assembly', HISTORY_HANDOFF_OPTION, HISTORY_RECEIPTS_OPTION,
    '--sealed-return-n', '--sealed-prestart', '--sealed-start-fault', undefined]) {
    assert.equal(historyReturnNMode('134', other), 'legacy')
  }
})

test('custody batch id: only a string id may reach the HIST return-n kernel; anything else is refused before any read', async () => {
  for (const bad of [136, 0, true, {}, [], ['136'], () => '136', NaN]) {
    await assert.rejects(() => joinHistoryReturnNHandoff('/nonexistent-work', '/nonexistent-space', {}, bad),
      (e) => String(e && e.message) === 'CUSTODY_ID')
  }
  // 省略或显式 null 仍是旧路径：交锁批号不带，第四参不参与。
  assert.equal(joinHistoryReturnNHandoff.length, 3)
})

test('capture return always requires a revised batch, with no option to disable custody', async () => {
  assert.equal(returnDriverKind({ identity: 'CAP137' }, true), 'capture')
  assert.equal(returnDriverKind({ identity: 'CAP137' }, false), null)
  for (const id of [undefined, null, 139, '0139', '136', '138', '1000', ['139']]) {
    await assert.rejects(joinCaptureReturnNHandoff('', '', {}, id), /CAPTURE_CUSTODY_ID/)
  }
  await assert.rejects(joinCaptureReturnNHandoff('', '', {}, '139', false), /CAPTURE_CUSTODY_ID/)
})
// ---- 同卷文件号精度（device-127）：只在两种受限装配下变换 updates 里三件 ----

const VOLUME_SLOTS_FIXTURE = [
  'function id(dir) {',
  '  const stat = fs.lstatSync(dir, {throwIfNoEntry:false})',
  '  if (!stat) return null',
  "  assert(stat.isDirectory() && fs.realpathSync(dir) === dir && stat.dev === fs.statSync('/tmp').dev)",
  "  return stat.dev + ':' + stat.ino",
  '}',
  'function read(file, meta) {',
  '  const st = fs.lstatSync(file)',
  '  assert(st.isFile() && st.size === meta.bytes)',
  '  return st.size',
  '}',
  'function inspect(dir, files) {',
  '  assert(id(dir))',
  '  const paths = []',
  '  let kib = 0',
  '  for (const f of fs.readdirSync(dir, {withFileTypes:true,recursive:true})) {',
  '    if (f.isDirectory()) continue',
  '    assert(f.isFile())',
  '    const file = path.join(f.parentPath,f.name)',
  '    const p = path.relative(dir,file)',
  '    assert(files[p],p)',
  '    const st = fs.lstatSync(file)',
  '    assert(st.nlink === 1 && st.dev === fs.statSync(dir).dev)',
  '    paths.push(p)',
  '    kib += st.blocks / 2',
  '  }',
  '  return kib',
  '}',
  ''
].join('\n')

const VOLUME_COMPACT_FIXTURE = [
  "const volume = '/work/C/app'",
  "const root = '/tmp/k11-slots'",
  "const sha = bytes => 'sha-' + bytes.length",
  'function usage() {',
  '  const seen = new Set()',
  '  const by = {database:0,backup:0,control:0,logs:0,config:0,journal:0}',
  '  function visit(p) {',
  '    const st = fs.lstatSync(p,{throwIfNoEntry:false})',
  "    if(!st || p===volume+'/backend/dist') return",
  '    if(st.isSymbolicLink()) return',
  '    if(st.isDirectory()) return',
  '    assert(st.isFile())',
  '    assert.equal(st.dev,fs.statSync(root).dev)',
  '    if(seen.has(st.ino)) return',
  '    seen.add(st.ino)',
  "    const group = 'control'",
  '    by[group]+=st.blocks/2',
  '  }',
  '  visit(volume)',
  "  visit('/work/C/backups')",
  '  return by',
  '}',
  'function scan(stage,pins) {',
  '  const files = new Map()',
  '  const inodes = new Set()',
  '  const dev = fs.statSync(root).dev',
  '  let kib = 0',
  '  for (const [tag,dir] of Object.entries({base:root})) {',
  '    for(const f of fs.readdirSync(dir,{recursive:true,withFileTypes:true})) {',
  '      const p = path.join(f.parentPath,f.name)',
  '      const st = fs.lstatSync(p)',
  '      assert.equal(st.dev,dev)',
  '      if(f.isDirectory()) continue',
  '      assert(f.isFile() && st.isFile() && st.nlink===1 && st.uid===process.getuid())',
  '      assert(!inodes.has(st.ino))',
  '      inodes.add(st.ino)',
  "      const key = tag+'/'+path.relative(dir,p)",
  '      files.set(key,{ino:st.ino,mode:st.mode,bytes:st.size,sha:sha(fs.readFileSync(p))})',
  '      kib+=st.blocks/2',
  '    }',
  '  }',
  '  return {state:null,files,kib}',
  '}',
  'function pinCheck(src, m, files) {',
  '    const st = fs.lstatSync(src)',
  '    const pin = files.get(m.from)',
  '    assert(st.isFile() && st.nlink===1 && st.ino===pin.ino && m.sha===pin.sha)',
  '    return true',
  '}',
  ''
].join('\n')

const VOLUME_CONTROL_FIXTURE = [
  '  const owner = p => [fs.statSync(p).dev, fs.statSync(p).ino]',
  ''
].join('\n')

// 十三行锚点按 source-136 的实物缩进；外层函数只是最小脚手架，不是原件。
const VOLUME_CONTROL_RETURN_FIXTURE = [
  'function scanWorld(world, dir, tag, inodes, files) {',
  '  const owner = p => [fs.statSync(p).dev, fs.statSync(p).ino]',
  '  const dev = fs.statSync(world.root).dev',
  '  let kib = 0',
  '  for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {',
  '          const owner = [fs.statSync(APP_DIST).dev, fs.statSync(APP_DIST).ino]',
  '    const file = path.join(dir, entry.name)',
  '      const st = fs.lstatSync(file)',
  "      assert.equal(st.dev, dev, 'DEVICE_DRIFT')",
  '      if (entry.isDirectory()) continue',
  '      const single = entry.isFile() && st.isFile() && st.nlink === 1',
  "      assert(single && st.uid === process.getuid(), 'IDENTITY_DRIFT')",
  "      assert(!inodes.has(st.ino), 'DUPLICATE_INODE')",
  '      inodes.add(st.ino)',
  "      const key = tag + '/' + path.relative(dir, file)",
  '      const bytes = fs.readFileSync(file)',
  '      files.set(key, { ino: st.ino, mode: st.mode, bytes: st.size,',
  '        sha: world.sha(bytes) })',
  '      kib += st.blocks / 2',
  '  }',
  '  return { files, kib }',
  '}',
  'function moveOne(from, move, files) {',
  '    const st = fs.lstatSync(from)',
  '    const pin = files.get(move.from)',
  '    assert(st.isFile() && st.nlink === 1 && st.ino === pin.ino',
  "      && move.sha === pin.sha, 'IDENTITY_DRIFT')",
  '}',
  ''
].join('\n')

const VOLUME_BASE = () => ({ 'slots.mjs': VOLUME_SLOTS_FIXTURE,
  'compact-live.mjs': VOLUME_COMPACT_FIXTURE, 'e48-control-k11.mjs': VOLUME_CONTROL_FIXTURE })

const volumeStat = (dev, ino, extra) => Object.assign({
  dev, ino, nlink: 1n, uid: 0n, mode: 0o100644n, size: 4096n, blocks: 8n,
  isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false }, extra || {})

const volumeFs = (table, entries, dev) => ({
  lstatSync: (p, options) => {
    if (table[p] === undefined) {
      if (options && options.throwIfNoEntry === false) return undefined
      throw new Error('ENOENT ' + p)
    }
    return table[p]
  },
  statSync: p => (table[p] === undefined ? { dev } : table[p]),
  realpathSync: p => p,
  readdirSync: dir => (entries && entries[dir]) || [],
  readFileSync: p => Buffer.from('bytes:' + p),
})

const runVolume = (text, names, fsImpl) => new Function('fs', 'assert', 'path', 'process',
  text + '\nreturn { ' + names.join(', ') + ' }')(fsImpl, assert, path, { getuid: () => 0 })

test('volume handoff mode: only normal and return; anything else is refused before any read', async () => {
  assert.equal(joinHistoryVolumeHandoff.length, 4)
  assert.equal(joinHistoryHandoff.length, 3)
  assert.equal(joinHistoryReturnNHandoff.length, 3)
  for (const bad of [undefined, null, '', 'NORMAL', 'Normal', 'normal ', ' return', 'return-n',
    'device', 128, 136, true, ['normal'], { mode: 'normal' }]) {
    await assert.rejects(() => joinHistoryVolumeHandoff('/nonexistent-work', '/nonexistent-space', {}, bad),
      (e) => String(e && e.message) === 'VOLUME_MODE')
  }
})

test('volume handoff transform: three items only, exact anchors, no global replace', () => {
  const out = volumeHandoffUpdates(VOLUME_BASE(), 'normal')
  assert.deepEqual(Object.keys(out).sort(), ['compact-live.mjs', 'e48-control-k11.mjs', 'slots.mjs'])
  const slots = out['slots.mjs'].toString()
  assert(slots.includes('const stat = fs.lstatSync(dir, {throwIfNoEntry:false, bigint:true})'))
  assert(slots.includes("return stat.dev.toString() + ':' + stat.ino.toString()"))
  assert(slots.includes('assert(st.nlink === 1n && st.dev === fs.statSync(dir, {bigint:true}).dev)'))
  assert(slots.includes("'E48_BLOCKS_UNSAFE'"))
  // read() 的两空格同名行不动：只改锚点，不做全局替换
  assert(slots.includes('\n  const st = fs.lstatSync(file)\n'))
  assert(!slots.includes('\n  const st = fs.lstatSync(file, {bigint:true})\n'))
  const compact = out['compact-live.mjs'].toString()
  assert(compact.includes('if(seen.has(st.ino.toString())) return'))
  assert(compact.includes('files.set(key,{ino:st.ino.toString(),mode:('))
  assert(compact.includes('assert(st.isFile() && st.nlink===1n && st.ino.toString()===pin.ino && m.sha===pin.sha)'))
  const control = out['e48-control-k11.mjs'].toString()
  assert(control.includes('const owner = p => { const st = fs.statSync(p, {bigint:true}); return [st.dev.toString(), st.ino.toString()] }'))
})

test('volume handoff transform: adjacent file numbers at 2^53 stay distinct, unsafe Number is refused', () => {
  const out = volumeHandoffUpdates(VOLUME_BASE(), 'normal')
  const slots = out['slots.mjs'].toString()
  const dirStat = ino => volumeStat(2049n, ino, { isDirectory: () => true, isFile: () => false })
  const idApi = runVolume(slots, ['id'], volumeFs({ '/a': dirStat(9007199254740993n), '/b': dirStat(9007199254740992n) }, {}, 2049n))
  assert.equal(idApi.id('/a'), '2049:9007199254740993')
  assert.equal(idApi.id('/b'), '2049:9007199254740992')
  assert.notEqual(idApi.id('/a'), idApi.id('/b'))
  assert(/^\d+:\d+$/.test(idApi.id('/a')))
  // 同一夹具未变换时，相邻文件号被压成同一个 pin
  const legacy = runVolume(VOLUME_SLOTS_FIXTURE, ['id'],
    volumeFs({ '/a': volumeStat(2049, Number(9007199254740993n), { isDirectory: () => true, isFile: () => false }),
      '/b': volumeStat(2049, Number(9007199254740992n), { isDirectory: () => true, isFile: () => false }) }, {}, 2049))
  assert.equal(legacy.id('/a'), legacy.id('/b'))
  const entries = { '/dir': [{ parentPath: '/dir', name: 'a.txt', isDirectory: () => false, isFile: () => true }] }
  const safe = runVolume(slots, ['inspect'], volumeFs({ '/dir': dirStat(1n),
    '/dir/a.txt': volumeStat(2049n, 2n, { blocks: 8n }) }, entries, 2049n))
  assert.equal(safe.inspect('/dir', { 'a.txt': { bytes: 1 } }), 4)
  const unsafe = runVolume(slots, ['inspect'], volumeFs({ '/dir': dirStat(1n),
    '/dir/a.txt': volumeStat(2049n, 2n, { blocks: 9007199254740993n }) }, entries, 2049n))
  assert.throws(() => unsafe.inspect('/dir', { 'a.txt': { bytes: 1 } }), /E48_BLOCKS_UNSAFE/)
})

test('volume handoff transform: scan keeps ino as a JSON-safe decimal string and both scans agree', () => {
  const out = volumeHandoffUpdates(VOLUME_BASE(), 'normal')
  const compact = out['compact-live.mjs'].toString()
  const fileStat = ino => volumeStat(2049n, ino, { blocks: 8n })
  const root = '/tmp/k11-slots'
  const entries = { [root]: [
    { parentPath: root, name: 'x', isDirectory: () => false, isFile: () => true },
    { parentPath: root, name: 'y', isDirectory: () => false, isFile: () => true } ] }
  const api = runVolume(compact, ['scan', 'usage'], volumeFs({
    [root]: volumeStat(2049n, 7n, { isDirectory: () => true, isFile: () => false }),
    [root + '/x']: fileStat(9007199254740993n), [root + '/y']: fileStat(9007199254740992n) }, entries, 2049n))
  const { files, kib } = api.scan(1, {})
  assert.equal(files.get('base/x').ino, '9007199254740993')
  assert.equal(files.get('base/y').ino, '9007199254740992')
  assert.notEqual(files.get('base/x').ino, files.get('base/y').ino)
  assert.equal(typeof files.get('base/x').mode, 'number')
  assert.equal(typeof files.get('base/x').bytes, 'number')
  assert.doesNotThrow(() => JSON.stringify([...files]))
  assert.equal(kib, 8)
  const dedupe = runVolume(compact, ['usage'], volumeFs({
    '/work/C/app': fileStat(9007199254740993n), '/work/C/backups': fileStat(9007199254740993n) }, {}, 2049n))
  assert.deepEqual(dedupe.usage(), { database:0, backup:0, control:4, logs:0, config:0, journal:0 })
})

test('volume handoff transform: drifted, missing, duplicated and wrong-branch anchors are refused', () => {
  const base = VOLUME_BASE()
  const drifted = { ...base, 'slots.mjs': VOLUME_SLOTS_FIXTURE.replace('st.nlink === 1 &&', 'st.nlink === 2 &&') }
  assert.throws(() => volumeHandoffUpdates(drifted, 'normal'), /VOLUME_ANCHOR/)
  const doubled = { ...base, 'slots.mjs': VOLUME_SLOTS_FIXTURE + VOLUME_SLOTS_FIXTURE }
  assert.throws(() => volumeHandoffUpdates(doubled, 'normal'), /VOLUME_ANCHOR/)
  // return 分支要求控制器十八行齐全：只有 normal 形状的控制器必须被拒绝
  assert.throws(() => volumeHandoffUpdates(base, 'return'), /VOLUME_ANCHOR/)
  assert.throws(() => volumeHandoffUpdates({ 'slots.mjs': VOLUME_SLOTS_FIXTURE }, 'normal'), /VOLUME_ITEM/)
  assert.throws(() => volumeHandoffUpdates(base, 'both'), /VOLUME_MODE/)
  assert.throws(() => volumeHandoffUpdates(base, undefined), /VOLUME_MODE/)
})
test('volume handoff return branch: real indentation, blocks accounting, decimal pin and re-entry', () => {
  const base = { 'slots.mjs': VOLUME_SLOTS_FIXTURE, 'compact-live.mjs': VOLUME_COMPACT_FIXTURE,
    'e48-control-k11.mjs': VOLUME_CONTROL_RETURN_FIXTURE }
  const out = volumeHandoffUpdates(base, 'return')
  const text = out['e48-control-k11.mjs'].toString()
  assert(text.includes('      kib += (assert(st.blocks >= 0n && st.blocks <= 9007199254740991n'))
  assert(text.includes("      assert.equal(st.dev.toString(), dev, 'DEVICE_DRIFT')"))
  assert(text.includes('      const single = entry.isFile() && st.isFile() && st.nlink === 1n'))
  assert(text.includes("      assert(!inodes.has(st.ino.toString()), 'DUPLICATE_INODE')"))
  assert(text.includes('    assert(st.isFile() && st.nlink === 1n && st.ino.toString() === pin.ino'))
  // 重入：变换后的文本再变换一次必须被拒绝
  assert.throws(() => volumeHandoffUpdates({ ...base, 'e48-control-k11.mjs': text }, 'return'), /VOLUME_ANCHOR/)
  const dir = '/app'
  const world = { root: dir, sha: bytes => 'sha-' + bytes.length }
  const run = new Function('fs', 'assert', 'path', 'process', 'APP_DIST',
    text + '\nreturn { scanWorld, moveOne }')
  const entries = { [dir]: [
    { name: 'x', isDirectory: () => false, isFile: () => true },
    { name: 'y', isDirectory: () => false, isFile: () => true } ] }
  const fsImpl = volumeFs({
    [dir]: volumeStat(2049n, 7n, { isDirectory: () => true, isFile: () => false }),
    [dir + '/x']: volumeStat(2049n, 9007199254740993n, { blocks: 8n }),
    [dir + '/y']: volumeStat(2049n, 9007199254740992n, { blocks: 8n }) }, entries, 2049n)
  const api = run(fsImpl, assert, path, { getuid: () => 0 }, dir)
  const files = new Map()
  const { kib } = api.scanWorld(world, dir, 'base', new Set(), files)
  assert.equal(kib, 8)
  assert.equal(files.get('base/x').ino, '9007199254740993')
  assert.equal(files.get('base/y').ino, '9007199254740992')
  assert.notEqual(files.get('base/x').ino, files.get('base/y').ino)
  assert.doesNotThrow(() => JSON.stringify([...files]))
  api.moveOne(dir + '/x', { from: 'base/x', sha: files.get('base/x').sha }, files)
  assert.throws(() => api.moveOne(dir + '/x', { from: 'base/x', sha: 'wrong' }, files))
  const badFs = volumeFs({
    [dir]: volumeStat(2049n, 7n, { isDirectory: () => true, isFile: () => false }),
    [dir + '/x']: volumeStat(2049n, 1n, { blocks: 9007199254740993n }) },
    { [dir]: [{ name: 'x', isDirectory: () => false, isFile: () => true }] }, 2049n)
  const badApi = run(badFs, assert, path, { getuid: () => 0 }, dir)
  assert.throws(() => badApi.scanWorld(world, dir, 'base', new Set(), new Map()), /E48_BLOCKS_UNSAFE/)
})
// 单一父挂载：真实 release 两件先经 volumeHandoffUpdates 再经 mountedHandoffUpdates 串联；
// 控制器用已有原件片段加两行真实控制器行，runtime 只把那一行放进函数体。不另造夹具。
const MOUNTED_RUNTIME_ITEM = [
  'function distOf(base,cwd) {',
  "  const dist=base?'/tmp/target/frontend/dist':cwd+'/dist'",
  '  return dist',
  '}',
  ''
].join('\n')
const MOUNTED_CONTROL_ITEM = [
  VOLUME_CONTROL_RETURN_FIXTURE,
  "const backend = '/tmp/target/backend/dist'",
  'const cfg = {',
  "    tmp: '/tmp' }",
  ''
].join('\n')
const MOUNTED_PIN = ['45', '123456']
const MOUNTED_HEX = table => Object.fromEntries(Object.entries(table)
  .map(([k, v]) => [k, Buffer.from(v).toString('hex')]))
const mountedChain = async () => {
  const fs = await import('node:fs')
  const base = {
    'slots.mjs': fs.readFileSync(new URL('../release/slots.mjs', import.meta.url)),
    'compact-live.mjs': fs.readFileSync(new URL('../release/compact-live.mjs', import.meta.url)),
    'runtime-k11.mjs': MOUNTED_RUNTIME_ITEM,
    'e48-control-k11.mjs': MOUNTED_CONTROL_ITEM,
  }
  const volume = volumeHandoffUpdates(base, 'return')
  return { base, volume: { ...volume, 'runtime-k11.mjs': base['runtime-k11.mjs'] } }
}
// 只取注入块做行为探针：其余是原模块的 import 与 import.meta，不能放进 Function。
const mountedInjection = text => {
  const from = text.indexOf("const volumeRoot = '")
  const to = text.indexOf('\n}\n', text.indexOf('function assertVolume()')) + 3
  return text.slice(from, to).split('export ').join('')
}
const mountedRow = (fstype, extra) =>
  '45 33 0:45 / /work/e48-volume rw,nosuid,nodev ' + (extra || '') + ' - ' + fstype + ' e48 rw'
const mountedApi = (text, mountinfo, stat) => new Function('fs', 'assert', 'path',
  mountedInjection(text) + '\nreturn { volumeKib, volumeRealLedger, volumeReal, volumeWithin, assertVolume }')({
  readFileSync: p => p === '/proc/self/mountinfo' ? mountinfo : '',
  lstatSync: () => stat || { isDirectory: () => true, isSymbolicLink: () => false, dev: 45n, ino: 123456n },
  realpathSync: p => p,
  constants: { O_DIRECTORY: 0o200000, O_RDONLY: 0, O_NOFOLLOW: 0o400000 },
}, assert, path)
const mountedStat = (size, blocks, extra) => Object.assign({
  size: BigInt(size), blocks: BigInt(blocks), nlink: 1n,
  isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false }, extra || {})

test('mounted handoff: only normal and return, and the pin is two exact decimal strings', async () => {
  assert.equal(joinHistoryMountedHandoff.length, 5)
  assert.equal(joinCaptureMountedHandoff.length, 5)
  assert.equal(joinCaptureRowMountedHandoff.length, 5)
  await assert.rejects(joinCaptureRowMountedHandoff('', '', {}, 'return', MOUNTED_PIN, '139'), /MOUNTED_ARGS/)
  assert.equal(joinSleeveMountedHandoff.length, 5)
  await assert.rejects(joinSleeveMountedHandoff('', '', {}, 'return', MOUNTED_PIN, '153'), /MOUNTED_ARGS/)
  assert.equal(joinChannelMountedHandoff.length, 5)
  await assert.rejects(joinChannelMountedHandoff('', '', {}, 'return', MOUNTED_PIN, '146'), /MOUNTED_ARGS/)
  for (const bad of [undefined, null, '', 'NORMAL', 'normal ', ' return', 'return-n', 128, true]) {
    await assert.rejects(() => joinHistoryMountedHandoff('/nonexistent-work', '/nonexistent-space', {}, bad, MOUNTED_PIN),
      (e) => String(e && e.message) === 'MOUNTED_MODE')
    await assert.rejects(joinCaptureMountedHandoff('', '', {}, bad, MOUNTED_PIN), /MOUNTED_MODE/)
    await assert.rejects(joinCaptureRowMountedHandoff('', '', {}, bad, MOUNTED_PIN), /MOUNTED_MODE/)
    await assert.rejects(joinChannelMountedHandoff('', '', {}, bad, MOUNTED_PIN), /MOUNTED_MODE/)
  }
  for (const bad of [undefined, null, '45', ['45'], ['45', '1', '7'], [45, 123456], ['0', '1'], ['01', '1'],
    ['', '1'], ['4.5', '1'], ['-45', '1'], ['45', '18446744073709551616'], [' 45', '1'], ['45 ', '1'], ['4e2', '1']]) {
    assert.throws(() => assertMountedPin(bad), /MOUNTED_PIN/)
    await assert.rejects(() => joinHistoryMountedHandoff('/nonexistent-work', '/nonexistent-space', {}, 'normal', bad), /MOUNTED_PIN/)
    await assert.rejects(joinCaptureMountedHandoff('', '', {}, 'return', bad), /MOUNTED_PIN/)
    await assert.rejects(joinCaptureRowMountedHandoff('', '', {}, 'return', bad), /MOUNTED_PIN/)
    await assert.rejects(joinChannelMountedHandoff('', '', {}, 'return', bad), /MOUNTED_PIN/)
  }
  const pin = ['45', '18446744073709551615']
  const got = assertMountedPin(pin)
  assert.deepEqual(got, pin)
  assert.notEqual(got, pin)
})

for (const [target, join, other] of [
  ['CAP151', joinChannelMountedHandoff, 'CAP175'],
  ['CAP175', joinSleeveMountedHandoff, 'CAP151'],
  ['CAP185', joinReanchorMountedHandoff, 'CAP175'],
  ['CAP242', joinTransitionMountedHandoff, 'CAP185'],
]) {
  test(target + ' mounted handoff keeps both history guards, the volume identity and the return boundary', {
    skip: process.env.E48_WORK && process.env.E48_SPACE ? false : 'no isolated assembly provided',
  }, async () => {
    const { E48_WORK: work, E48_SPACE: space } = process.env
    const profile = captureHandoffProfile(target)
    const load = ({ batch, tools }) => {
      const dir = path.join(work, 'e48/plan-a-integration/source-' + batch)
      return Object.fromEntries(Object.entries(tools)
        .map(([key, digest]) => [key, read(path.join(dir, key), digest)]))
    }
    const handoff = JSON.parse(read(fileURLToPath(new URL(profile.receiptPath, import.meta.url)), profile.receiptSha))
    const pin = ['887', '18446744073709551615']
    if (target === 'CAP242') {
      assert.equal(handoff.batch, 243)
      await assert.rejects(join(work, space, load(captureReceipt(target)), 'normal', pin),
        /history tool digest: bplus-check\.sh/)
    }
    for (const mode of ['normal', 'return']) {
      const files = load(handoff)
      await join(work, space, files, mode, pin)
      const script = files['handoff.sh']
      assert(script.includes('e48_mv_pin=' + pin.join(':')))
      assert(files['bplus-check.sh'].includes(sha(script)))
      assert(files['slots.mjs'].includes(pin[1]))
      const control = files['e48-control-k11.mjs'].toString()
      assert(control.includes(target))
      assert(!control.includes(other))
      assert.doesNotMatch(control, /CAP(?:137|144)/)
      assert(control.includes(HISTORY_GUARD_MARK))
      assert.deepEqual([...control.matchAll(/await e48HistoryGuard\('([^']+)'/g)].map(m => m[1]), [mode])
      assert.equal(control.includes('E48_HIST_CUSTODY'), mode === 'return')
      assert.equal(Object.hasOwn(files, 'proxy-scope.mjs'), mode === 'return')
      const hasProxy = ['CAP185', 'CAP242'].includes(target)
      assert.equal(Object.hasOwn(files, 'proxy-assets.mjs'), hasProxy)
      if (hasProxy) {
        for (const key of ['runtime-k11.mjs','proxy-assets.mjs']) {
          assert(files[key].includes('/work/e48-volume/target/frontend/dist'), key)
          assert(!files[key].includes('/tmp/target/frontend/dist'), key)
        }
        assert(script.includes(sha(files['proxy-assets.mjs'])))
        assert(script.includes('cp "$E48_PROBE/proxy-assets.mjs" "$tools/proxy-assets.mjs"'))
        assert(!script.includes('$prev/proxy-assets.mjs'))
      }
    }
  })
}

test('mounted handoff chained: real release items through volume then mounted, billing at three scans', async () => {
  const { base, volume } = await mountedChain()
  const before = MOUNTED_HEX(base)
  const out = mountedHandoffUpdates(volume, 'return', MOUNTED_PIN)
  assert.deepEqual(Object.keys(out).sort(), ['compact-live.mjs', 'e48-control-k11.mjs', 'runtime-k11.mjs', 'slots.mjs'])
  const slots = out['slots.mjs'].toString()
  assert(slots.includes("const active = '/work/e48-volume/target'"))
  assert(slots.includes("const root = '/work/e48-volume/k11-slots'"))
  assert(slots.includes("const volumePin = ['45', '123456']"))
  assert(slots.includes('export const volumeReal = []'))
  assert(slots.includes('export function assertVolume()'))
  assert(slots.includes('function guard() {\n  assertVolume()'))
  assert(slots.includes("const real = volumeRealLedger('slots.inspect')"))
  assert(slots.includes('    kib += volumeKib(st, real)'))
  assert(slots.includes("assert(volumeWithin(from) && volumeWithin(to), 'MOVE_RANGE')"))
  assert(slots.includes("assert.equal(volumeMntId(from), volumeMoveRoot, 'MOVE_MNT_ID')"))
  assert(slots.includes("fs.statSync('/work/e48-volume', {bigint:true}).dev"))
  assert(!slots.includes("const active = '/tmp/target'"))
  const compact = out['compact-live.mjs'].toString()
  assert(compact.includes("assert.equal(st.dev,fs.statSync('/tmp',{bigint:true}).dev)"))
  assert.equal(compact.split("sync('/work/e48-volume')").length - 1, 2)
  assert.equal(compact.split("sync('/tmp')").length - 1, 0)
  assert(compact.includes("const real = shared.volumeRealLedger('compact-live.scan')"))
  assert(compact.includes('      kib+=shared.volumeKib(st, real)'))
  assert(compact.includes('  shared.assertVolume()'))
  assert(compact.includes("assert.deepEqual(fs.readdirSync('/work/e48-volume'),[])"))
  const runtime = out['runtime-k11.mjs'].toString()
  assert.equal(runtime.split("base?'/work/e48-volume/target/frontend/dist':cwd+'/dist'").length - 1, 1)
  const control = out['e48-control-k11.mjs'].toString()
  assert(control.includes("const backend = '/work/e48-volume/target/backend/dist'"))
  assert(control.includes("    tmp: '/work/e48-volume' }"))
  assert(control.includes("const real = shared.volumeRealLedger('return.scanWorld')"))
  assert(control.includes('      kib += shared.volumeKib(st, real)'))
  assert.deepEqual(MOUNTED_HEX(base), before)
  const normal = mountedHandoffUpdates(volume, 'normal', MOUNTED_PIN)
  assert.equal(normal['e48-control-k11.mjs'].toString(), volume['e48-control-k11.mjs'].toString())
  assert.throws(() => mountedHandoffUpdates(volume, 'both', MOUNTED_PIN), /MOUNTED_MODE/)
  assert.throws(() => mountedHandoffUpdates(volume, 'normal', ['45']), /MOUNTED_PIN/)
  assert.throws(() => mountedHandoffUpdates({ 'slots.mjs': volume['slots.mjs'] }, 'normal', MOUNTED_PIN), /MOUNTED_ITEM/)
  assert.throws(() => mountedHandoffUpdates({ ...volume, 'slots.mjs': slots }, 'return', MOUNTED_PIN), /MOUNTED_ANCHOR/)
  assert.deepEqual(MOUNTED_HEX(base), before)
})

test('mounted handoff billing: logical 4K occupancy, real blocks validated, only 9p small files may report zero', async () => {
  const { volume } = await mountedChain()
  const out = mountedHandoffUpdates(volume, 'return', MOUNTED_PIN)
  const slots = out['slots.mjs'].toString()
  const nine = mountedApi(slots, mountedRow('9p'))
  const ledger = nine.volumeRealLedger('t')
  assert.equal(nine.volumeKib(mountedStat(4096, 8), ledger), 4)
  assert.equal(nine.volumeKib(mountedStat(100, 0), ledger), 4)
  assert.deepEqual([ledger.files, ledger.logicalKib, ledger.realKib, ledger.zeroed], [2, 8, 4, 1])
  assert.equal(nine.volumeReal.length, 1)
  assert.throws(() => nine.volumeKib(mountedStat(8192, 8), ledger), /VOLUME_KIB_SPARSE/)
  assert.throws(() => nine.volumeKib(mountedStat(4096, 16), ledger), /VOLUME_KIB_OVER/)
  assert.throws(() => nine.volumeKib(mountedStat(4096, -8), ledger), /VOLUME_KIB_BLOCKS/)
  assert.throws(() => nine.volumeKib(mountedStat(4096, 9), ledger), /VOLUME_KIB_ODD/)
  assert.throws(() => nine.volumeKib(mountedStat(4096, 9007199254740993n), ledger), /VOLUME_KIB_BLOCKS/)
  assert.throws(() => nine.volumeKib(mountedStat(4096, 8, { nlink: 2n }), ledger), /VOLUME_KIB_IDENTITY/)
  assert.throws(() => nine.volumeKib(mountedStat(4096, 8, { isFile: () => false }), ledger), /VOLUME_KIB_IDENTITY/)
  const tmp = mountedApi(slots, mountedRow('tmpfs'))
  assert.equal(tmp.volumeKib(mountedStat(4096, 8), tmp.volumeRealLedger('t')), 4)
  assert.throws(() => tmp.volumeKib(mountedStat(100, 0), tmp.volumeRealLedger('t')), /VOLUME_KIB_FS/)
  assert.equal(nine.volumeWithin('/work/e48-volume/target'), true)
  assert.equal(nine.volumeWithin('/work/e48-volume'), false)
  assert.equal(nine.volumeWithin('/work/e48-volume/../etc'), false)
  assert.equal(nine.volumeWithin('/tmp/target'), false)
})

test('mounted handoff guard: stacked, shared, master, unbindable, submount, foreign fs and drifted pin are refused', async () => {
  const { volume } = await mountedChain()
  const slots = mountedHandoffUpdates(volume, 'return', MOUNTED_PIN)['slots.mjs'].toString()
  assert.deepEqual(mountedApi(slots, mountedRow('9p')).assertVolume(), ['45', '123456'])
  assert.deepEqual(mountedApi(slots, mountedRow('tmpfs')).assertVolume(), ['45', '123456'])
  assert.throws(() => mountedApi(slots, mountedRow('9p') + '\n' + mountedRow('9p')).assertVolume(), /VOLUME_MOUNT/)
  assert.throws(() => mountedApi(slots, mountedRow('9p', 'shared:1')).assertVolume(), /VOLUME_PROPAGATION/)
  assert.throws(() => mountedApi(slots, mountedRow('9p', 'master:2')).assertVolume(), /VOLUME_PROPAGATION/)
  assert.throws(() => mountedApi(slots, mountedRow('9p', 'unbindable')).assertVolume(), /VOLUME_PROPAGATION/)
  assert.throws(() => mountedApi(slots, mountedRow('9p') + '\n' +
    '46 34 0:46 / /work/e48-volume/x rw,nosuid,nodev - tmpfs e48 rw').assertVolume(), /VOLUME_SUBMOUNT/)
  assert.throws(() => mountedApi(slots, mountedRow('ext4')).assertVolume(), /VOLUME_FSTYPE/)
  assert.throws(() => mountedApi(slots,
    '45 33 0:45 / /work/e48-volume rw,nosuid - 9p e48 rw').assertVolume(), /VOLUME_OPTS/)
  assert.throws(() => mountedApi(slots, mountedRow('9p'), { isDirectory: () => true,
    isSymbolicLink: () => false, dev: 46n, ino: 123456n }).assertVolume(), /VOLUME_DEV/)
  assert.throws(() => mountedApi(slots, mountedRow('9p'), { isDirectory: () => true,
    isSymbolicLink: () => true, dev: 45n, ino: 123456n }).assertVolume(), /VOLUME_NOT_DIR/)
})

test('mounted handoff: generated slots.mjs exports the three helpers under real ESM', async () => {
  const { volume } = await mountedChain()
  const slots = mountedHandoffUpdates(volume, 'return', MOUNTED_PIN)['slots.mjs'].toString()
  assert(slots.includes('export function volumeRealLedger('))
  assert(slots.includes('export function volumeKib('))
  assert(slots.includes('export function assertVolume()'))
  const fs = await import('node:fs')
  const os = await import('node:os')
  const { pathToFileURL } = await import('node:url')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e48-mounted-'))
  const file = path.join(dir, 'slots.mjs')
  try {
    fs.writeFileSync(file, slots, { flag: 'wx' })
    const mod = await import(pathToFileURL(file).href)
    assert.equal(typeof mod.volumeRealLedger, 'function')
    assert.equal(typeof mod.volumeKib, 'function')
    assert.equal(typeof mod.assertVolume, 'function')
    assert.equal(Array.isArray(mod.volumeReal), true)
    assert.equal(mod.volumeReal.length, 0)
    const ledger = mod.volumeRealLedger('probe')
    assert.equal(ledger.files, 0)
    assert.equal(mod.volumeReal.length, 1)
  } finally {
    fs.rmSync(file, { force: true })
    fs.rmdirSync(dir)
  }
})

test('mounted outer wiring: single-quote free fragment, safe quoting, anchor inserted exactly once', () => {
  const text = mountedVolumeFragment('45', '123456')
  assert.equal(text.includes(String.fromCharCode(39)), false)
  assert(text.includes('# BEGIN E48 MOUNTED VOLUME'))
  assert(text.includes('# END E48 MOUNTED VOLUME'))
  assert(text.includes('e48_mv_src=/run/fams-e48-volume'))
  assert(text.includes('e48_mv_dst=$r/work/e48-volume'))
  assert(text.includes('e48_mv_pin=45:123456'))
  assert(text.includes('[[ "$r" == /tmp/root ]]'))
  assert(text.includes('stat -c "%d:%i"'))
  assert(text.includes('find "$e48_mv_p" -mindepth 1 -maxdepth 1 -print'))
  assert.equal(text.split('mkdir "$e48_mv_dst"').length - 1, 1)
  assert.equal(text.split('mount --bind ').length - 1, 1)
  assert.equal(text.split('mount --make-private ').length - 1, 1)
  assert.equal(text.split('remount,bind,rw,nosuid,nodev,noexec').length - 1, 1)
  assert(text.indexOf('e48_mv_mount "$e48_mv_src" SOURCE_MOUNT') < text.indexOf('mkdir "$e48_mv_dst"'))
  assert(text.indexOf('e48_mv_mount "$e48_mv_dst" TARGET_MOUNT') > text.indexOf('remount,bind,rw,nosuid,nodev,noexec'))
  const base = ['r=/tmp/root', 'mount -t proc proc "$r/proc"', 'chroot "$r" /bin/bash', ''].join('\n')
  const out = mountedVolumeController(Buffer.from(base), ['45', '123456']).toString()
  assert(out.includes('mount -t proc proc "$r/proc"' + '\n' + '# BEGIN E48 MOUNTED VOLUME'))
  assert(out.includes('# END E48 MOUNTED VOLUME' + '\n' + 'chroot "$r" /bin/bash'))
  assert.equal(out.split('# BEGIN E48 MOUNTED VOLUME').length - 1, 1)
  assert.throws(() => mountedVolumeController(Buffer.from(base + base), ['45', '123456']), /unexpected controller anchor/)
  assert.throws(() => mountedVolumeController(Buffer.from('r=/tmp/root\n'), ['45', '123456']), /unexpected controller anchor/)
  assert.throws(() => mountedVolumeController(Buffer.from(base), ['45']), /MOUNTED_PIN/)
  // helper 入口自行校验 pin
  for (const bad of [['0', '1'], ['45', '18446744073709551616'], [45, 123456], ['45'], ['01', '2']]) {
    assert.throws(() => mountedVolumeFragment(bad[0], bad[1]), /MOUNTED_PIN/)
  }
  // 注释里的同形行不是锚点
  const commented = ['r=/tmp/root', '# mount -t proc proc "$r/proc"', 'chroot "$r" /bin/bash', ''].join('\n')
  assert.throws(() => mountedVolumeController(Buffer.from(commented), ['45', '123456']), /unexpected controller anchor/)
  const both = ['r=/tmp/root', '# mount -t proc proc "$r/proc"', 'mount -t proc proc "$r/proc"', 'chroot "$r" /bin/bash', ''].join('\n')
  const wired = mountedVolumeController(Buffer.from(both), ['45', '123456']).toString()
  assert.equal(wired.split('# BEGIN E48 MOUNTED VOLUME').length - 1, 1)
  // 已接线文本再接线必须拒绝
  assert.throws(() => mountedVolumeController(Buffer.from(wired), ['45', '123456']), /MOUNTED_ALREADY_WIRED/)
  // 预检与 flags 精确匹配
  assert(text.includes('[[ "$(cd "$r/work" && pwd -P)" == "$r/work" ]] || e48_mv_stop WORK_CANON'))
  assert(text.indexOf('e48_mv_stop WORK_CANON') < text.indexOf('mkdir "$e48_mv_dst"'))
  assert(text.includes('-print -quit'))
  assert(text.includes('",${e48_mv_f[5]:-}," == *,rw,*'))
  assert.equal(text.split('*rw*').length - 1, 0)
})
