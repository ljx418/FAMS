// history-profile.test.mjs —— 只测生成文本，不执行壳、不跑 TS、不碰产品。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { withHistoryProfile, pinned, layer } from './history-profile.mjs'

const here = new URL('.', import.meta.url)
const source = fs.readFileSync(new URL('r6researchSuite.ts', here), 'utf8')
const sha = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
const list = text => text.split('\n')
const tally = lines => {
  const map = new Map()
  for (const line of lines) map.set(line, (map.get(line) || 0) + 1)
  return map
}
const only = map => [...map].filter(([, n]) => n !== 0).sort()
const out = withHistoryProfile(source)
const inserted = [...layer.preamble, ...layer.rows, ...layer.reset, ...layer.capture, ...layer.emit, ...layer.tail]

test('174 的原件可还原；新输出只改中间件的类型声明', () => {
  assert.equal(sha(out), '21200e772a964fb6f254fdddfb7b1fd17973dd14d2cde784d6fc067f71b9a107')
  const recorded = out.replace('const profileMiddleware: Prisma.Middleware = async (params, next)',
    'const profileMiddleware = async (params: { model?: string; action?: string }, next: (params: unknown) => Promise<unknown>)')
  assert.equal(sha(recorded), '593c6c4dbcdf8fd53b8673eab5ea8a793da6302a63938c93bd5c0397af3b642c')
})

test('原 TS 摘要与输入变异拒绝', () => {
  assert.equal(sha(source), pinned.source)
  assert.throws(() => withHistoryProfile(), /source 必须是字符串/)
  assert.throws(() => withHistoryProfile(source + '\n'), /原 TS 摘要/)
  assert.throws(() => withHistoryProfile(source.replace('const hotReadsPerTree = 90', 'const hotReadsPerTree = 91')), /原 TS 摘要/)
  assert.throws(() => withHistoryProfile(source.replace('      compareHistory(path,observed[0],observed[1])', '')), /原 TS 摘要/)
  assert.throws(() => withHistoryProfile(out), /原 TS 摘要/)
})

test('逐行原样保留：只插入诊断语句，且全部落在热读 test 内', () => {
  const before = list(source)
  const after = list(out)
  let cursor = 0
  for (const line of before) {
    const at = after.indexOf(line, cursor)
    assert.ok(at >= cursor, '原行缺失或乱序')
    cursor = at + 1
  }
  assert.equal(after.length, before.length + inserted.length)
  const extra = tally(after)
  for (const [line, n] of tally(before)) extra.set(line, extra.get(line) - n)
  assert.deepEqual(only(extra), only(tally(inserted)))
  const start = after.indexOf(pinned.start)
  const end = after.indexOf(pinned.end, start + 1)
  const inside = tally(after.slice(start + 1, end))
  for (const [line, n] of tally(inserted)) assert.ok((inside.get(line) || 0) >= n, line)
})

test('计时边界：重置在请求前，收口紧跟 response = await get，原 samples 仍在', () => {
  const after = list(out)
  const startedAt = after.indexOf('          const started = performance.now()')
  const responseAt = after.indexOf('          const response = await get(apps[side],path)')
  assert.ok(startedAt > 0 && responseAt === startedAt + 1)
  assert.deepEqual(after.slice(startedAt - layer.reset.length, startedAt), [...layer.reset])
  assert.deepEqual(after.slice(responseAt + 1, responseAt + 1 + layer.capture.length), [...layer.capture])
  assert.equal(after[responseAt + 1], '          const profileTotal = performance.now()-started')
  assert.equal(after[responseAt + 2], '          profile.on = false')
  assert.equal(after[responseAt + 1 + layer.capture.length], '          if (i) samples[side].push(performance.now()-started)')
})

test('明示只诊断：不改判定、不增测试、恰 4 份且字段受限', t => {
  t.diagnostic('E48_PROFILE_TS ' + sha(out) + ' ' + Buffer.byteLength(out, 'utf8'))
  assert.equal(out.split('test(').length, source.split('test(').length)
  for (const kept of [
    '        assert.equal(response.statusCode,200)',
    '        assert.equal(hash(observed[side]),digest[side])',
    '      compareHistory(path,observed[0],observed[1])',
    '      t.diagnostic(JSON.stringify({ path, hotReadsPerTree, batches, nMs,cMs,ratio:cMs/nMs,',
    "        relativeGate:cMs <= 1.2*nMs ? 'WITHIN' : 'BLOCK' }))",
  ]) assert.ok(out.includes(kept), kept)
  const emitted = layer.emit.find(line => line.includes('t.diagnostic('))
  assert.ok(emitted.includes("profile: '074-v1'") && emitted.includes('side: profileSide'))
  assert.ok(emitted.includes('count: profileRows[profileIndex].length') && emitted.includes('samples: profileRows[profileIndex]'))
  assert.equal(emitted.includes('hotReadsPerTree'), false)
  assert.equal(emitted.includes('relativeGate'), false)
  for (const kept of [
    "assert.equal(profileEmitted, 4, 'profile 诊断份数')",
    "assert.equal(profileRows[profileIndex].length, 90, 'profile 条数')",
    "assert.equal(profile.ormHits, 1, 'profile orm 命中')",
    "assert.equal(profile.studyHits, 1, 'profile loadStudy 命中')",
    "assert.ok(profileServiceOther >= 0, 'profile serviceOther 非负')",
    'oldDb.$use(profileMiddleware)',
    'return await profileOriginal.apply(this, args)',
    'else delete (service as { loadStudy?: unknown }).loadStudy',
  ]) assert.ok(out.includes(kept), kept)
  assert.ok(Buffer.byteLength(out, 'utf8') < 64 * 1024)
})
