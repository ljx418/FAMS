// 私有发行输入离线核验入口。只读，不启动外部进程、不写文件；失败只输出固定码与行号。
import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const MANIFEST = 'c84-inputs.sha256'
export const MANIFEST_BYTES = 2358
const WHOLE = '617b2920707b2198077e31bddd8ecd998320b3dd4480a9356dd9f99ffcbded12'
const FIRST20 = '1d8749a88cb1c8c3d3b74b0c558b8f3f5383200819f38465034f6c559eaaeba3'
const LINES = 22
const HEAD_LINES = 20
const CHUNK = 65536
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)
const LINE_RE = /^([0-9a-f]{64})  ([A-Za-z0-9._/-]+)$/
const REL_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/

const sha256 = text => createHash('sha256').update(text).digest('hex')

const fail = (code, line) => {
  const error = new Error(code)
  error.code = code
  error.line = line
  error.fixed = true
  return error
}

// 任何 IO 异常都折成固定码与行号，不带原始值、路径或堆栈。
export function safeError(error, code, line) {
  return error && error.fixed === true ? error : fail(code, line)
}

const guard = (line, code, fn) => {
  try {
    return fn()
  } catch (error) {
    throw safeError(error, code, line)
  }
}

// 每行：小写 64 位 hash、两个空格、受控 ASCII 相对路径；LF 结尾且含末行。
export function parseManifest(text) {
  if (typeof text !== 'string' || text.length === 0) throw fail('C84_MANIFEST_EMPTY', 0)
  if (text.slice(-1) !== '\n') throw fail('C84_MANIFEST_NO_FINAL_LF', 0)
  const lines = text.slice(0, -1).split('\n')
  const seen = new Set()
  const entries = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = i + 1
    const hit = LINE_RE.exec(lines[i])
    if (hit === null) throw fail('C84_MANIFEST_LINE_INVALID', line)
    const rel = hit[2]
    const parts = rel.split('/')
    if (rel.slice(0, 1) === '/' || !REL_RE.test(rel) || parts.indexOf('..') !== -1 || parts.indexOf('.') !== -1) throw fail('C84_MANIFEST_PATH_INVALID', line)
    if (seen.has(rel)) throw fail('C84_MANIFEST_DUPLICATE', line)
    seen.add(rel)
    entries.push({ line, hash: hit[1], path: rel })
  }
  return entries
}

// 核 22 行与前 20 行两处固定摘要；清单摘要是权威，不用总字节替代。
export function checkDigests(text) {
  const entries = parseManifest(text)
  if (entries.length !== LINES) throw fail('C84_MANIFEST_COUNT_INVALID', entries.length)
  if (sha256(text) !== WHOLE) throw fail('C84_MANIFEST_DIGEST_MISMATCH', 0)
  const head = text.split('\n').slice(0, HEAD_LINES).join('\n') + '\n'
  if (sha256(head) !== FIRST20) throw fail('C84_MANIFEST_HEAD_DIGEST_MISMATCH', 0)
  return entries
}

// 绝对根：规范、非链接、目录、当前用户、权限 0700。
export function checkRoot(info) {
  if (!info.absolute) throw fail('C84_ROOT_NOT_ABSOLUTE', 0)
  if (info.isSymbolicLink) throw fail('C84_ROOT_SYMLINK', 0)
  if (info.real !== info.path) throw fail('C84_ROOT_NOT_CANONICAL', 0)
  if (!info.isDirectory) throw fail('C84_ROOT_NOT_DIRECTORY', 0)
  if (info.uid !== info.selfUid) throw fail('C84_ROOT_NOT_OWNER', 0)
  if ((info.mode & 0o7777) !== 0o700) throw fail('C84_ROOT_MODE_INVALID', 0)
  return true
}

// 实际路径须等于 realpath，且不得是符号链接。
export function checkPath(info, kind = 'C84_FILE') {
  if (info.isSymbolicLink) throw fail(kind + '_SYMLINK', info.line)
  if (info.real !== info.expected) throw fail(kind + '_PATH_DRIFT', info.line)
  return true
}

// 须为常规文件；e48/ 开头的禁止任何可写位。
export function checkFile(info) {
  if (!info.isFile) throw fail('C84_FILE_NOT_REGULAR', info.line)
  if (info.path.indexOf('e48/') === 0 && (info.mode & 0o222) !== 0) throw fail('C84_FILE_WRITABLE', info.line)
  return true
}

// 打开前、句柄打开后与结尾三处比对：真实身份、权限、尺寸、mtime 与 ctime 均不得漂移。
export function checkDrift(before, after, line) {
  if (before.dev !== after.dev || before.ino !== after.ino) throw fail('C84_FILE_IDENTITY_DRIFT', line)
  if (before.mode !== after.mode) throw fail('C84_FILE_MODE_DRIFT', line)
  if (before.size !== after.size) throw fail('C84_FILE_SIZE_DRIFT', line)
  if (before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw fail('C84_FILE_TIME_DRIFT', line)
  return true
}

const statOf = st => ({ dev: st.dev, ino: st.ino, mode: st.mode & 0o7777, size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs })

// 小块有界读取并流式 hash；轮次与累计字节都受限，不全量读大文件。
const readBounded = (fd, limit, line, sink) => {
  const hash = createHash('sha256')
  const buf = Buffer.allocUnsafe(CHUNK)
  const maxRounds = Math.floor(limit / CHUNK) + 2
  let bytes = 0
  let rounds = 0
  for (;;) {
    rounds += 1
    if (rounds > maxRounds) throw fail('C84_READ_UNBOUNDED', line)
    const n = readSync(fd, buf, 0, CHUNK, null)
    if (n <= 0) break
    bytes += n
    if (bytes > limit) throw fail('C84_READ_OVERRUN', line)
    hash.update(buf.subarray(0, n))
    if (sink !== null) sink.push(Buffer.from(buf.subarray(0, n)))
  }
  return { bytes, sha256: hash.digest('hex') }
}

// 先 lstat 常规文件再 open；打开前、句柄打开后与结尾三处核漂移；句柄必关。
const readVerified = (expected, line, kind, size, sink, rel = null) => {
  const inspect = () => guard(line, kind + '_IO_ERROR', () => {
    const st = lstatSync(expected)
    const isSymbolicLink = st.isSymbolicLink()
    checkPath({ line, expected, isSymbolicLink, real: isSymbolicLink ? null : realpathSync(expected) }, kind)
    if (rel !== null) checkFile({ line, path: rel, isFile: st.isFile(), mode: st.mode })
    else if (!st.isFile()) throw fail(kind + '_NOT_REGULAR', line)
    return statOf(st)
  })
  const before = inspect()
  if (size !== null && before.size !== size) throw fail(kind + '_SIZE_INVALID', line)
  const fd = guard(line, kind + '_IO_ERROR', () => openSync(expected, OPEN_FLAGS))
  try {
    const fst = guard(line, kind + '_IO_ERROR', () => fstatSync(fd))
    if (!fst.isFile()) throw fail(kind + '_NOT_REGULAR', line)
    checkDrift(before, statOf(fst), line)
    const out = guard(line, kind + '_IO_ERROR', () => readBounded(fd, fst.size, line, sink))
    if (out.bytes !== fst.size) throw fail(kind + '_SIZE_MISMATCH', line)
    checkDrift(before, statOf(guard(line, kind + '_IO_ERROR', () => fstatSync(fd))), line)
    checkDrift(before, inspect(), line)
    return out
  } finally {
    guard(line, kind + '_IO_ERROR', () => closeSync(fd))
  }
}

const verifyEntry = (root, entry) => {
  const out = readVerified(join(root, entry.path), entry.line, 'C84_FILE', null, null, entry.path)
  if (out.sha256 !== entry.hash) throw fail('C84_FILE_HASH_MISMATCH', entry.line)
  return out.bytes
}

const main = () => {
  if (process.argv.length !== 3) throw fail('C84_ARGUMENT_INVALID', 0)
  const root = process.argv[2]
  if (!isAbsolute(root)) throw fail('C84_ROOT_NOT_ABSOLUTE', 0)
  const st = guard(0, 'C84_ROOT_IO_ERROR', () => lstatSync(root))
  checkRoot({
    path: root,
    absolute: true,
    isSymbolicLink: st.isSymbolicLink(),
    isDirectory: st.isDirectory(),
    real: guard(0, 'C84_ROOT_IO_ERROR', () => realpathSync(root)),
    uid: st.uid,
    mode: st.mode,
    selfUid: process.getuid(),
  })
  const sink = []
  readVerified(fileURLToPath(new URL('./' + MANIFEST, import.meta.url)), 0, 'C84_MANIFEST', MANIFEST_BYTES, sink)
  const entries = checkDigests(Buffer.concat(sink).toString('utf8'))
  let bytes = 0
  for (const entry of entries) bytes += verifyEntry(root, entry)
  process.stdout.write(JSON.stringify({ files: entries.length, bytes, sha256: WHOLE }) + '\n')
}

// 仅在直接执行时运行主函数与捕错，导入本模块不产生副作用。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main()
  } catch (error) {
    const safe = safeError(error, 'C84_IO_ERROR', 0)
    process.stdout.write(JSON.stringify({ error: safe.code, line: safe.line }) + '\n')
    process.exitCode = 1
  }
}
