// 包 B · b-guard-exit.mjs 加固负例（轻量、纯本地、无浏览器、无真实写入）
// 覆盖：外部路径 / 缺参数 / 符号链接 / 非空 / 真实路径不符 / 设备不符 / 环境不符 → 显式拒绝且零文件效果；
//       写入严格限量；触发守卫返回 70；未触发返回 71。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  validateGuardDir, validateEnvironment, fillBounded, runGuard,
} from './b-guard-exit.mjs'
import {
  MIB, GUARD_DIR, GUARD_ROOT, INSTALL_ROOT, SHM_ROOT,
  GUARD_MAX_WRITE_BYTES, GUARD_MAX_FILES,
  EXIT_FIRST_RISK, EXIT_GUARD_USAGE, EXIT_GUARD_REJECT, EXIT_GUARD_NOT_TRIPPED,
} from './b-partition.mjs'

const MUTATIONS = ['openSync', 'writeSync', 'closeSync', 'unlinkSync', 'mkdirSync', 'rmdirSync',
  'renameSync', 'truncateSync', 'appendFileSync', 'writeFileSync', 'copyFileSync']

// 只读 io：任何变更类调用都被记录并抛出，用于证明“拒绝时无文件效果”
function readOnlyIo(overrides = {}) {
  const calls = []
  const io = {
    lstatSync: () => ({ isSymbolicLink: () => false, isDirectory: () => true }),
    realpathSync: (p) => p,
    readdirSync: () => [],
    // 安装区与 /dev/shm 同设备（2）；profile 区与 guard 目录同设备（1），两者互相独立
    statSync: (p) => ({ dev: p === INSTALL_ROOT || p === SHM_ROOT ? 2 : 1 }),
  }
  for (const name of MUTATIONS) {
    io[name] = (...args) => { calls.push([name, ...args]); throw new Error('不允许的文件效果：' + name) }
  }
  return { io: { ...io, ...overrides }, calls }
}

const assertNoFileEffect = (calls) => {
  assert.deepEqual(calls, [], '拒绝路径不得产生任何文件效果')
}

const dirStat = (symbolic) => ({
  isSymbolicLink: () => symbolic,
  isDirectory: () => !symbolic,
})

// 可写 io（仅用于正例与限量测试；不触碰真实文件系统）
function writableIo(overrides = {}) {
  const calls = []
  const io = {
    lstatSync: () => dirStat(false),
    realpathSync: (p) => p,
    readdirSync: () => [],
    statSync: (p) => ({ dev: p === INSTALL_ROOT || p === SHM_ROOT ? 2 : 1 }),
    openSync: (...a) => { calls.push(['openSync', ...a]); return 7 },
    writeSync: (fd, buf, off, len) => { calls.push(['writeSync', len]); return len },
    closeSync: (...a) => { calls.push(['closeSync', ...a]) },
    unlinkSync: (...a) => { calls.push(['unlinkSync', ...a]) },
  }
  return { io: { ...io, ...overrides }, calls }
}

const okEnv = () => ({ install: { size: 176 * MIB }, profile: { size: 96 * MIB } })

test('缺参数：拒绝为 64，且零文件效果', () => {
  const { io, calls } = readOnlyIo()
  const r = validateGuardDir(undefined, io)
  assert.equal(r.ok, false)
  assert.equal(r.code, EXIT_GUARD_USAGE)
  assertNoFileEffect(calls)
})

test('空字符串参数：拒绝为 64，且零文件效果', () => {
  const { io, calls } = readOnlyIo()
  assert.equal(validateGuardDir('', io).code, EXIT_GUARD_USAGE)
  assertNoFileEffect(calls)
})

test('外部宿主路径：在触碰文件系统前拒绝为 65，且零文件效果', () => {
  for (const dir of ['/tmp/evil', '/home/administrator/x', '/work/profile/other', './guard-exit', GUARD_DIR + '/']) {
    const { io, calls } = readOnlyIo()
    const r = validateGuardDir(dir, io)
    assert.equal(r.ok, false, dir)
    assert.equal(r.code, EXIT_GUARD_REJECT, dir)
    assertNoFileEffect(calls)
  }
})

test('父目录是符号链接：拒绝为 65', () => {
  const { io, calls } = readOnlyIo({
    lstatSync: (p) => dirStat(p === GUARD_ROOT),
  })
  const r = validateGuardDir(GUARD_DIR, io)
  assert.equal(r.code, EXIT_GUARD_REJECT)
  assert.match(r.problems.join(';'), /符号链接/)
  assertNoFileEffect(calls)
})

test('guard 目录本身是符号链接：拒绝为 65', () => {
  const { io, calls } = readOnlyIo({
    lstatSync: (p) => dirStat(p === GUARD_DIR),
  })
  assert.equal(validateGuardDir(GUARD_DIR, io).code, EXIT_GUARD_REJECT)
  assertNoFileEffect(calls)
})

test('路径存在但不是目录：拒绝为 65', () => {
  const { io, calls } = readOnlyIo({
    lstatSync: () => ({ isSymbolicLink: () => false, isDirectory: () => false }),
  })
  assert.equal(validateGuardDir(GUARD_DIR, io).code, EXIT_GUARD_REJECT)
  assertNoFileEffect(calls)
})

test('目录缺失（不可读）：拒绝为 65，且不创建目录', () => {
  const { io, calls } = readOnlyIo({
    lstatSync: (p) => { if (p === GUARD_DIR) throw new Error('ENOENT'); return dirStat(false) },
    realpathSync: (p) => { if (p === GUARD_DIR) throw new Error('ENOENT'); return p },
    readdirSync: () => { throw new Error('ENOENT') },
    statSync: (p) => { if (p === GUARD_DIR) throw new Error('ENOENT'); return { dev: p === INSTALL_ROOT ? 2 : 1 } },
  })
  const r = validateGuardDir(GUARD_DIR, io)
  assert.equal(r.code, EXIT_GUARD_REJECT)
  assertNoFileEffect(calls)
})

test('规范真实路径不等于固定路径：拒绝为 65', () => {
  const { io, calls } = readOnlyIo({ realpathSync: (p) => (p === GUARD_DIR ? '/work/profile/elsewhere' : p) })
  const r = validateGuardDir(GUARD_DIR, io)
  assert.equal(r.code, EXIT_GUARD_REJECT)
  assert.match(r.problems.join(';'), /规范真实路径/)
  assertNoFileEffect(calls)
})

test('父目录规范路径不等于 /work/profile：拒绝为 65', () => {
  const { io, calls } = readOnlyIo({ realpathSync: (p) => (p === GUARD_ROOT ? '/mnt/other' : p) })
  assert.equal(validateGuardDir(GUARD_DIR, io).code, EXIT_GUARD_REJECT)
  assertNoFileEffect(calls)
})

test('目录非空：拒绝为 65，且不删除任何既有文件', () => {
  const { io, calls } = readOnlyIo({ readdirSync: () => ['guard-000000', 'preexisting'] })
  const r = validateGuardDir(GUARD_DIR, io)
  assert.equal(r.code, EXIT_GUARD_REJECT)
  assert.match(r.problems.join(';'), /必须为空/)
  assertNoFileEffect(calls)
})

test('与安装区同设备（未隔离）：拒绝为 65', () => {
  const { io, calls } = readOnlyIo({ statSync: () => ({ dev: 2 }) })
  const r = validateGuardDir(GUARD_DIR, io)
  assert.equal(r.code, EXIT_GUARD_REJECT)
  assert.match(r.problems.join(';'), /同一设备/)
  assertNoFileEffect(calls)
})

test('与 profile 分区不同设备：拒绝为 65', () => {
  const { io, calls } = readOnlyIo({
    statSync: (p) => ({ dev: p === GUARD_DIR ? 9 : p === INSTALL_ROOT ? 2 : 1 }),
  })
  assert.equal(validateGuardDir(GUARD_DIR, io).code, EXIT_GUARD_REJECT)
  assertNoFileEffect(calls)
})

test('环境：分区几何不满足 exact 176+96 MiB → 拒绝为 65', () => {
  const { io, calls } = readOnlyIo()
  const r = validateEnvironment(io, () => { throw new Error('分区预检失败：profile 容量与期望不符') })
  assert.equal(r.ok, false)
  assert.equal(r.code, EXIT_GUARD_REJECT)
  assertNoFileEffect(calls)
})

test('环境：/dev/shm 与安装区不同设备 → 拒绝为 65', () => {
  const { io, calls } = readOnlyIo({ statSync: (p) => ({ dev: p === SHM_ROOT ? 5 : p === INSTALL_ROOT ? 2 : 1 }) })
  const r = validateEnvironment(io, okEnv)
  assert.equal(r.code, EXIT_GUARD_REJECT)
  assert.match(r.problems.join(';'), /\/dev\/shm/)
  assertNoFileEffect(calls)
})

test('环境正例：exact 几何 + /dev/shm 同安装盘 → 通过', () => {
  const { io } = readOnlyIo()
  const r = validateEnvironment(io, okEnv)
  assert.equal(r.ok, true)
  assert.equal(r.code, 0)
})

test('runGuard：目录不合规时直接拒绝，不进入写入阶段', () => {
  const { io, calls } = readOnlyIo()
  const logs = []
  const code = runGuard('/tmp/evil', io, { log: (s) => logs.push(s) })
  assert.equal(code, EXIT_GUARD_REJECT)
  assertNoFileEffect(calls)
  assert.match(logs.join('\n'), /"guardExit":"rejected"/)
})

test('runGuard：环境不合规时拒绝，不进入写入阶段', () => {
  const { io, calls } = readOnlyIo()
  const logs = []
  const code = runGuard(GUARD_DIR, io, {
    assertPartitionFn: () => { throw new Error('分区预检失败') },
    log: (s) => logs.push(s),
  })
  assert.equal(code, EXIT_GUARD_REJECT)
  assertNoFileEffect(calls)
})

test('写入严格限量：不超过 profile 配额与文件数上限', () => {
  const { io, calls } = writableIo()
  const r = fillBounded(GUARD_DIR, io)
  assert.equal(r.firstError, null)
  assert.ok(r.written <= GUARD_MAX_WRITE_BYTES, '写入总量不得超过 profile 配额')
  assert.ok(r.files <= GUARD_MAX_FILES, '文件数不得超过上限')
  assert.equal(r.written, GUARD_MAX_WRITE_BYTES)
  assert.equal(r.files, GUARD_MAX_FILES)
  assert.equal(r.limitBytes, GUARD_MAX_WRITE_BYTES)
  assert.ok(calls.some(([name]) => name === 'openSync'))
})

test('写入遇 ENOSPC：只清理本次独占创建的文件', () => {
  const unlinked = []
  const { io } = writableIo({
    openSync: () => { const e = new Error('ENOSPC'); e.code = 'ENOSPC'; throw e },
    unlinkSync: (p) => unlinked.push(p),
  })
  const r = fillBounded(GUARD_DIR, io)
  assert.equal(r.firstError.code, 'ENOSPC')
  assert.equal(r.firstError.created, false)
  assert.deepEqual(unlinked, [], 'open 失败（同名预存物）一律不得删除')
})

test('短写按实际返回值累计并补写', () => {
  let n = 0
  const { io } = writableIo({
    writeSync: (fd, buf, off, len) => { n++; return n % 2 === 0 ? Math.floor(len / 2) : len },
  })
  const r = fillBounded(GUARD_DIR, io)
  assert.ok(r.shortWrites > 0, '应记录短写次数')
  assert.equal(r.written % MIB, 0)
})

test('正例：全部校验通过且守卫触发 → 返回 70', () => {
  const { io } = writableIo()
  const logs = []
  const code = runGuard(GUARD_DIR, io, {
    assertPartitionFn: okEnv,
    createMonitorFn: () => ({
      sample: () => ({ verdict: { ok: false, reasons: ['profile 空闲 0 低于守卫带'] } }),
      tripped: true,
    }),
    log: (s) => logs.push(s),
  })
  assert.equal(code, EXIT_FIRST_RISK)
  assert.match(logs.join('\n'), /"guardExit":"filled"/)
})

test('反例：全部校验通过但守卫未触发 → 返回 71（防假通过）', () => {
  const { io } = writableIo()
  const code = runGuard(GUARD_DIR, io, {
    assertPartitionFn: okEnv,
    createMonitorFn: () => ({ sample: () => ({ verdict: { ok: true, reasons: [] } }), tripped: false }),
    log: () => {},
  })
  assert.equal(code, EXIT_GUARD_NOT_TRIPPED)
})
