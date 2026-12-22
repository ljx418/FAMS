// receipt-block.mjs
// P43：回执与日志小块的无损内存封存。仅 node: 内置；不读写、不删任何原件。
// 格式：RBLK + 版本 1 + 保留 0 + 数量；每件为 名长 + 名 + 长度 + SHA256 + 字节，整体 Brotli 质量 4。
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'
import { createHash } from 'node:crypto'

const ONE_MIB = 1024 * 1024
const FOUR_MIB = 4 * ONE_MIB
const SIX_MIB = 6 * ONE_MIB
const SEVEN_MIB = 7 * ONE_MIB
const MAX_FILES = 64
const NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/
const DIGEST_RE = /^[0-9a-f]{64}$/
const QUALITY = { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }

const fixed = code => {
  const error = new Error(code)
  error.code = code
  error.fixed = true
  return error
}

const sha = data => createHash('sha256').update(data).digest()
const hex = data => createHash('sha256').update(data).digest('hex')
const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

export function packBlock(files) {
  if (!(files instanceof Map)) throw fixed('BLOCK_INPUT_INVALID')
  const count = files.size
  if (count < 1 || count > MAX_FILES) throw fixed('BLOCK_COUNT_INVALID')
  const names = Array.from(files.keys())
  for (const name of names) {
    if (typeof name !== 'string' || !NAME_RE.test(name)) throw fixed('BLOCK_NAME_INVALID')
  }
  names.sort(byCodePoint)
  const head = Buffer.alloc(8)
  head.write('RBLK', 0, 'latin1')
  head[4] = 1
  head[5] = 0
  head.writeUInt16BE(count, 6)
  const chunks = [head]
  let total = 0
  for (const name of names) {
    const data = files.get(name)
    if (!Buffer.isBuffer(data)) throw fixed('BLOCK_MEMBER_INVALID')
    if (data.length > ONE_MIB) throw fixed('BLOCK_MEMBER_TOO_LARGE')
    total += data.length
    if (total > FOUR_MIB) throw fixed('BLOCK_TOTAL_TOO_LARGE')
    const nameBuf = Buffer.from(name, 'latin1')
    const nameLen = Buffer.alloc(2)
    nameLen.writeUInt16BE(nameBuf.length, 0)
    const size = Buffer.alloc(4)
    size.writeUInt32BE(data.length, 0)
    chunks.push(nameLen, nameBuf, size, sha(data), data)
  }
  const bytes = brotliCompressSync(Buffer.concat(chunks), QUALITY)
  const sha256 = hex(bytes)
  // 打包后解开逐项比对再返回；不靠重新压缩验证，保证跨版本可读。
  const back = unpackBlock(bytes, sha256)
  if (back.size !== count) throw fixed('BLOCK_SELF_CHECK_FAILED')
  for (const name of names) {
    const data = files.get(name)
    const got = back.get(name)
    if (!got || got.length !== data.length || !got.equals(data)) throw fixed('BLOCK_SELF_CHECK_FAILED')
  }
  return { bytes, sha256 }
}

export function unpackBlock(bytes, sha256) {
  if (!Buffer.isBuffer(bytes)) throw fixed('BLOCK_INPUT_INVALID')
  if (bytes.length > SEVEN_MIB) throw fixed('BLOCK_INPUT_TOO_LARGE')
  if (typeof sha256 !== 'string' || !DIGEST_RE.test(sha256)) throw fixed('BLOCK_DIGEST_INVALID')
  if (hex(bytes) !== sha256) throw fixed('BLOCK_DIGEST_MISMATCH')
  let out
  try {
    out = brotliDecompressSync(bytes, { maxOutputLength: SIX_MIB, info: true })
  } catch (error) {
    throw fixed(error && error.code === 'ERR_BUFFER_TOO_LARGE' ? 'BLOCK_DECOMPRESS_LIMIT' : 'BLOCK_DECOMPRESS_FAILED')
  }
  // engine.bytesWritten 核读完：压缩流后仍有尾随垃圾即拒。
  if (!out.engine || out.engine.bytesWritten !== bytes.length) throw fixed('BLOCK_TRAILING_DATA')
  const raw = out.buffer
  if (raw.length < 8 || raw.toString('latin1', 0, 4) !== 'RBLK') throw fixed('BLOCK_MALFORMED')
  if (raw[4] !== 1) throw fixed('BLOCK_VERSION_INVALID')
  if (raw[5] !== 0) throw fixed('BLOCK_EXTRA_FIELD')
  const count = raw.readUInt16BE(6)
  if (count < 1 || count > MAX_FILES) throw fixed('BLOCK_COUNT_INVALID')
  const files = new Map()
  let pos = 8
  let total = 0
  let prev = null
  for (let i = 0; i < count; i += 1) {
    if (pos + 2 > raw.length) throw fixed('BLOCK_MALFORMED')
    const nameLen = raw.readUInt16BE(pos)
    pos += 2
    if (pos + nameLen + 36 > raw.length) throw fixed('BLOCK_MALFORMED')
    const name = raw.toString('latin1', pos, pos + nameLen)
    pos += nameLen
    if (!NAME_RE.test(name)) throw fixed('BLOCK_NAME_INVALID')
    if (files.has(name)) throw fixed('BLOCK_DUPLICATE_NAME')
    if (prev !== null && byCodePoint(prev, name) >= 0) throw fixed('BLOCK_ORDER_INVALID')
    prev = name
    const size = raw.readUInt32BE(pos)
    pos += 4
    const digest = raw.subarray(pos, pos + 32)
    pos += 32
    if (size > ONE_MIB) throw fixed('BLOCK_MEMBER_TOO_LARGE')
    if (pos + size > raw.length) throw fixed('BLOCK_MEMBER_LENGTH_MISMATCH')
    const data = Buffer.from(raw.subarray(pos, pos + size))
    pos += size
    total += size
    if (total > FOUR_MIB) throw fixed('BLOCK_TOTAL_TOO_LARGE')
    if (!sha(data).equals(digest)) throw fixed('BLOCK_MEMBER_DIGEST_MISMATCH')
    files.set(name, data)
  }
  if (pos !== raw.length) throw fixed('BLOCK_TRAILING_DATA')
  return files
}
