// receipt-block.test.mjs
// 合成单测：roundtrip、确定性、错包摘要、路径限额、空与二进制、换内容仍拒。
import test from 'node:test'
import assert from 'node:assert/strict'
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'
import { createHash } from 'node:crypto'
import { packBlock, unpackBlock } from './receipt-block.mjs'

const ONE = 1024 * 1024
const QUALITY = { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }
const hex = data => createHash('sha256').update(data).digest('hex')
const hasCode = code => e => e.code === code && e.fixed === true && e.message === code
const sample = () => new Map([
  ['b.log', Buffer.from('line one\nline two\n', 'utf8')],
  ['a.receipt', Buffer.from([0, 255, 16, 32, 0, 128])],
  ['c.empty', Buffer.alloc(0)],
])

const build = (reserved, entries) => {
  const head = Buffer.alloc(8)
  head.write('RBLK', 0, 'latin1')
  head[4] = 1
  head[5] = reserved
  head.writeUInt16BE(entries.length, 6)
  const parts = [head]
  for (const item of entries) {
    const nb = Buffer.from(item[0], 'latin1')
    const nl = Buffer.alloc(2)
    nl.writeUInt16BE(nb.length, 0)
    const sz = Buffer.alloc(4)
    sz.writeUInt32BE(item[1].length, 0)
    parts.push(nl, nb, sz, item[2] || createHash('sha256').update(item[1]).digest(), item[1])
  }
  const bytes = brotliCompressSync(Buffer.concat(parts), QUALITY)
  return { bytes, sha256: hex(bytes) }
}

test('roundtrip 全等且返回全新 Map', () => {
  const files = sample()
  const packed = packBlock(files)
  assert.ok(Buffer.isBuffer(packed.bytes))
  assert.match(packed.sha256, /^[0-9a-f]{64}$/)
  const out = unpackBlock(packed.bytes, packed.sha256)
  assert.notEqual(out, files)
  assert.deepEqual(Array.from(out.keys()), ['a.receipt', 'b.log', 'c.empty'])
  for (const [name, data] of files) {
    assert.equal(out.get(name).length, data.length)
    assert.ok(out.get(name).equals(data))
  }
})

test('确定性：插入顺序无关', () => {
  const one = packBlock(sample())
  const two = packBlock(new Map(Array.from(sample()).reverse()))
  assert.ok(one.bytes.equals(two.bytes))
  assert.equal(one.sha256, two.sha256)
})

test('外摘要必传且必须匹配', () => {
  const packed = packBlock(sample())
  assert.throws(() => unpackBlock(packed.bytes, 'a'.repeat(64)), hasCode('BLOCK_DIGEST_MISMATCH'))
  for (const bad of [undefined, null, '', packed.sha256.toUpperCase(), packed.sha256.slice(0, 63), 123]) {
    assert.throws(() => unpackBlock(packed.bytes, bad), hasCode('BLOCK_DIGEST_INVALID'))
  }
  assert.throws(() => unpackBlock('x', packed.sha256), hasCode('BLOCK_INPUT_INVALID'))
})

test('错包、尾随垃圾与换内容仍拒', () => {
  const packed = packBlock(sample())
  const cut = Buffer.from(packed.bytes.subarray(0, packed.bytes.length - 3))
  assert.throws(() => unpackBlock(cut, hex(cut)), e => e.fixed === true && (e.code === 'BLOCK_DECOMPRESS_FAILED' || e.code === 'BLOCK_MALFORMED'))
  const tail = Buffer.concat([packed.bytes, Buffer.from([1, 2, 3])])
  assert.throws(() => unpackBlock(tail, hex(tail)), hasCode('BLOCK_TRAILING_DATA'))
  const raw = brotliDecompressSync(packed.bytes)
  const grown = brotliCompressSync(Buffer.concat([raw, Buffer.from([9])]), QUALITY)
  assert.throws(() => unpackBlock(grown, hex(grown)), hasCode('BLOCK_TRAILING_DATA'))
  const flipped = Buffer.from(raw)
  flipped[flipped.length - 1] ^= 0xff
  const bytes = brotliCompressSync(flipped, QUALITY)
  assert.throws(() => unpackBlock(bytes, hex(bytes)), hasCode('BLOCK_MEMBER_DIGEST_MISMATCH'))
})

test('路径与名称非法一律拒', () => {
  for (const name of ['a/b', '../a', 'a\\b', '', 'é', 'ab\n', '.hidden', '-x', 'a b', 'x'.repeat(161)]) {
    assert.throws(() => packBlock(new Map([[name, Buffer.from('x')]])), hasCode('BLOCK_NAME_INVALID'))
  }
  assert.throws(() => packBlock(new Map([['ok', Buffer.alloc(0)], [Symbol(), Buffer.alloc(0)]])), hasCode('BLOCK_NAME_INVALID'))
  assert.equal(packBlock(new Map([['x'.repeat(160), Buffer.from('x')]])).sha256.length, 64)
})

test('限额：数量、单件、合计与压缩体积', () => {
  assert.throws(() => packBlock(new Map()), hasCode('BLOCK_COUNT_INVALID'))
  const many = new Map()
  for (let i = 0; i < 65; i += 1) many.set('f' + i, Buffer.from('x'))
  assert.throws(() => packBlock(many), hasCode('BLOCK_COUNT_INVALID'))
  assert.throws(() => packBlock(new Map([['a', Buffer.alloc(ONE + 1)]])), hasCode('BLOCK_MEMBER_TOO_LARGE'))
  const big = new Map()
  for (let i = 0; i < 5; i += 1) big.set('f' + i, Buffer.alloc(ONE))
  assert.throws(() => packBlock(big), hasCode('BLOCK_TOTAL_TOO_LARGE'))
  assert.throws(() => packBlock({ a: Buffer.from('x') }), hasCode('BLOCK_INPUT_INVALID'))
  assert.throws(() => packBlock(new Map([['a', 'x']])), hasCode('BLOCK_MEMBER_INVALID'))
  const huge = Buffer.alloc(7 * ONE + 1)
  assert.throws(() => unpackBlock(huge, hex(huge)), hasCode('BLOCK_INPUT_TOO_LARGE'))
})

test('解压限额：超过 6 MiB 拒绝', () => {
  const bytes = brotliCompressSync(Buffer.alloc(6 * ONE + 1), QUALITY)
  assert.throws(() => unpackBlock(bytes, hex(bytes)), e => e.fixed === true && (e.code === 'BLOCK_DECOMPRESS_LIMIT' || e.code === 'BLOCK_DECOMPRESS_FAILED'))
})

test('零字节与任意二进制保真', () => {
  const bin = Buffer.from(Array.from({ length: 256 }, (v, i) => i))
  const packed = packBlock(new Map([['only.empty', Buffer.alloc(0)], ['bin.dat', bin]]))
  const out = unpackBlock(packed.bytes, packed.sha256)
  assert.deepEqual(Array.from(out.keys()), ['bin.dat', 'only.empty'])
  assert.equal(out.get('only.empty').length, 0)
  assert.ok(out.get('bin.dat').equals(bin))
})

test('结构：保留位、重复、乱序与成员摘要', () => {
  const d = Buffer.from('x')
  const extra = build(1, [['a', d]])
  assert.throws(() => unpackBlock(extra.bytes, extra.sha256), hasCode('BLOCK_EXTRA_FIELD'))
  const dup = build(0, [['a', d], ['a', d]])
  assert.throws(() => unpackBlock(dup.bytes, dup.sha256), hasCode('BLOCK_DUPLICATE_NAME'))
  const order = build(0, [['b', d], ['a', d]])
  assert.throws(() => unpackBlock(order.bytes, order.sha256), hasCode('BLOCK_ORDER_INVALID'))
  const wrong = build(0, [['a', d, Buffer.alloc(32)]])
  assert.throws(() => unpackBlock(wrong.bytes, wrong.sha256), hasCode('BLOCK_MEMBER_DIGEST_MISMATCH'))
})
