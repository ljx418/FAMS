// history-profile.mjs —— P14：只在 074 热读 test 内插入计时分解诊断，不改原行、原判定、调用次数与顺序。
// 纯函数，只用内置模块；真实执行由 L0 负责。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const sha = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')

export const pinned = Object.freeze({
  source: 'f9ab7b335b7d0bf99731a7c0caa66a017cb66c4c2166df8a02de9b30b1520b92',
  start: "  test('post-seal old links stay pinned; local Fastify hot-read matrix only', async t => {",
  end: '  })',
  limit: 64 * 1024,
})

const preamble = Object.freeze([
  '    const profile = { on: false, ormHits: 0, ormMs: 0, studyHits: 0, studyMs: 0 }',
  '    const profilePaths: string[] = []',
  '    let profileEmitted = 0',
  '    const profileMiddleware: Prisma.Middleware = async (params, next) => {',
  "      if (!profile.on || params.model !== 'Operation' || params.action !== 'findFirst') return next(params)",
  '      const profileStarted = performance.now()',
  '      const profileResult = await next(params)',
  '      profile.ormMs = performance.now() - profileStarted',
  '      profile.ormHits += 1',
  '      return profileResult',
  '    }',
  '    oldDb.$use(profileMiddleware)',
  '    db.$use(profileMiddleware)',
  '    const profileWrap = (service: { loadStudy: (...args: unknown[]) => Promise<unknown> }) => {',
  "      const profileOwn = Object.hasOwn(service, 'loadStudy')",
  '      const profileOriginal = service.loadStudy',
  '      service.loadStudy = async function (this: unknown, ...args: unknown[]) {',
  '        const profileStarted = performance.now()',
  '        try {',
  '          return await profileOriginal.apply(this, args)',
  '        } finally {',
  '          if (profile.on) {',
  '            profile.studyMs = performance.now() - profileStarted',
  '            profile.studyHits += 1',
  '          }',
  '        }',
  '      }',
  '      return () => {',
  '        if (profileOwn) service.loadStudy = profileOriginal',
  '        else delete (service as { loadStudy?: unknown }).loadStudy',
  '      }',
  '    }',
  '    const profileRestore = [',
  "      profileWrap((await load('N', 'services/review/alipayResearchWorkflowService')).alipayResearchWorkflowService),",
  "      profileWrap((await load('C', 'services/review/alipayResearchWorkflowService')).alipayResearchWorkflowService),",
  '    ]',
  '    t.after(() => {',
  '      profile.on = false',
  '      for (const profileUndo of profileRestore) profileUndo()',
  '    })',
])

const rows = Object.freeze([
  '      const profileRows: number[][][] = [[], []]',
  '      const profilePath = path',
])

const reset = Object.freeze([
  "          const profileLive = i > 0 && (path === '/alipay-comparison/runs/v3' || path === '/alipay-comparison/runs/v4')",
  '          profile.on = profileLive',
  '          profile.ormHits = 0',
  '          profile.ormMs = 0',
  '          profile.studyHits = 0',
  '          profile.studyMs = 0',
])

const capture = Object.freeze([
  '          const profileTotal = performance.now()-started',
  '          profile.on = false',
  '          if (profileLive) {',
  "            assert.equal(profile.ormHits, 1, 'profile orm 命中')",
  "            assert.equal(profile.studyHits, 1, 'profile loadStudy 命中')",
  "            assert.ok(profileTotal > 0, 'profile total 正数')",
  "            assert.ok(profile.ormMs > 0, 'profile orm 正数')",
  '            const profileServiceOther = profile.studyMs - profile.ormMs',
  '            const profileHttpOther = profileTotal - profile.studyMs',
  "            assert.ok(profileServiceOther >= 0, 'profile serviceOther 非负')",
  "            assert.ok(profileHttpOther >= 0, 'profile httpOther 非负')",
  "            assert.equal(profilePath, path, 'profile 唯一路径')",
  '            profileRows[side].push([profileTotal, profile.ormMs, profileServiceOther, profileHttpOther])',
  '          }',
])

const emit = Object.freeze([
  "      if (profilePath === '/alipay-comparison/runs/v3' || profilePath === '/alipay-comparison/runs/v4') {",
  "        assert.equal(profilePaths.filter(item => item === profilePath).length, 0, 'profile 路径重复')",
  '        profilePaths.push(profilePath)',
  '        for (const profileIndex of [0, 1]) {',
  "          const profileSide = profileIndex ? 'C' : 'N'",
  "          assert.equal(profileRows[profileIndex].length, 90, 'profile 条数')",
  '          profileEmitted += 1',
  "          t.diagnostic(JSON.stringify({ profile: '074-v1', path: profilePath, side: profileSide, count: profileRows[profileIndex].length, samples: profileRows[profileIndex] }))",
  '        }',
  '      } else {',
  "        assert.equal(profileRows[0].length + profileRows[1].length, 0, 'profile 非 v3/v4 不得采样')",
  '      }',
])

const tail = Object.freeze([
  "    assert.deepEqual([...profilePaths].sort(), ['/alipay-comparison/runs/v3', '/alipay-comparison/runs/v4'], 'profile 路径')",
  "    assert.equal(profileEmitted, 4, 'profile 诊断份数')",
])

export const layer = Object.freeze({ preamble, rows, reset, capture, emit, tail })

export function withHistoryProfile(source) {
  assert.equal(typeof source, 'string', 'source 必须是字符串')
  assert.equal(sha(source), pinned.source, '原 TS 摘要')
  const lines = source.split('\n')
  const starts = lines.map((line, index) => (line === pinned.start ? index : -1)).filter(index => index >= 0)
  assert.equal(starts.length, 1, '热读 test 锚点')
  const start = starts[0]
  const end = lines.indexOf(pinned.end, start + 1)
  assert.ok(end > start, 'test 结束锚点')
  const find = text => {
    const hits = []
    for (let index = start + 1; index < end; index += 1) if (lines[index] === text) hits.push(index)
    assert.equal(hits.length, 1, '锚点: ' + text)
    return hits[0]
  }
  const rowsAt = find('      const samples = [[],[]] as number[][]')
  const resetAt = find('          const started = performance.now()')
  const captureAt = find('          const response = await get(apps[side],path)')
  const emitAt = find("        relativeGate:cMs <= 1.2*nMs ? 'WITHIN' : 'BLOCK' }))")
  assert.ok(rowsAt < resetAt && resetAt < captureAt && captureAt < emitAt, '锚点次序')
  const points = [start + 1, rowsAt + 1, resetAt, captureAt + 1, emitAt + 1, end]
  assert.equal(new Set(points).size, 6, '插入点唯一')
  const plan = new Map([[points[0], preamble], [points[1], rows], [points[2], reset],
    [points[3], capture], [points[4], emit], [points[5], tail]])
  const out = []
  const skip = new Set()
  lines.forEach((line, index) => {
    const block = plan.get(index)
    if (block) for (const extra of block) { skip.add(out.length); out.push(extra) }
    out.push(line)
  })
  const next = out.join('\n')
  assert.deepEqual(out.filter((line, index) => !skip.has(index)), lines, '原行必须原样保留')
  assert.ok(Buffer.byteLength(next, 'utf8') < pinned.limit, '输出超过 64KiB')
  assert.equal(next.split('test(').length, source.split('test(').length, '不增加测试数')
  return next
}
