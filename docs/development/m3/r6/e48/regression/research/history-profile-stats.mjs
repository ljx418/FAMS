// history-profile-stats.mjs —— P15：只读解析 P14 的 074-v1 计时诊断并给可复用统计；不改原数据、不做性能判决。
// orm 是中间件包裹的 findFirst 耗时，不等于 SQL 本身；serviceOther 含解码与校验。
// first/second 按轮次配对：样本下标 j 即第 i=j+1 轮，奇数轮先 C 后 N、偶数轮先 N 后 C，
// 故 C 的 first 取 j 为偶数、N 的 first 取 j 为奇数，second 取另一半，各 45 条。
const PATHS = new Map([['/alipay-comparison/runs/v3', 'v3'], ['/alipay-comparison/runs/v4', 'v4']])
const KEYS = ['v3N', 'v3C', 'v4N', 'v4C']
const COUNT = 90
const HALF = 45
const EPS = 1e-6
const fail = code => { throw new Error('history-profile-stats: ' + code) }
const finite = value => typeof value === 'number' && Number.isFinite(value)
const ordered = rows => rows.map((row, index) => ({ row, index })).sort((a, b) => a.row[0] - b.row[0] || a.index - b.index)
const mean = rows => [0, 1, 2, 3].map(column => rows.reduce((sum, row) => sum + row[column], 0) / rows.length)
const p95 = rows => ordered(rows)[Math.ceil(rows.length * 0.95) - 1].row
const half = (rows, parity) => {
  const part = rows.filter((row, j) => j % 2 === parity)
  if (part.length !== HALF) fail('半段条数不符')
  return part
}

// profileStats(bytes)：只读解析 TAP Buffer 里 profile 为 074-v1 的诊断行（允许前置空白与 CRLF，忽略无关行）。
// 必须且仅有 v3N、v3C、v4N、v4C 四组，各 90 条；返回每组 { at, top, mean, first, second } 四列原精度数值。
export function profileStats(bytes) {
  if (!Buffer.isBuffer(bytes)) fail('输入必须是 Buffer')
  const found = new Map()
  for (const raw of bytes.toString('utf8').split('\n')) {
    const comment = /^[ \t]*#([^\r\n]*)/.exec(raw)
    if (!comment) continue
    const text = comment[1].trim()
    if (!text.startsWith('{')) continue
    let value
    try {
      value = JSON.parse(text)
    } catch {
      if (text.includes('074-v1')) fail('诊断畸形')
      continue
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
    if (value.profile !== '074-v1') continue
    const key = (PATHS.get(value.path) || '') + (value.side === 'N' || value.side === 'C' ? value.side : '')
    if (!KEYS.includes(key)) fail('路径或端不符')
    if (found.has(key)) fail('诊断重复')
    if (value.count !== COUNT || !Array.isArray(value.samples) || value.samples.length !== COUNT) fail('条数不符')
    for (const row of value.samples) {
      if (!Array.isArray(row) || row.length !== 4 || !row.every(finite)) fail('样本畸形')
      if (!(row[0] > 0) || !(row[1] > 0)) fail('total 与 orm 必须为正')
      if (row[2] < 0 || row[3] < 0) fail('其余两列必须非负')
      if (Math.abs(row[0] - (row[1] + row[2] + row[3])) > EPS) fail('逐条相加与 total 不符')
    }
    found.set(key, value.samples)
  }
  if (found.size !== KEYS.length) fail('诊断缺失')
  const out = {}
  for (const key of KEYS) {
    const rows = found.get(key)
    const asc = ordered(rows)
    const parity = key.endsWith('C') ? 0 : 1
    out[key] = {
      at: asc[COUNT - 5].row,
      top: mean(asc.slice(COUNT - 5).map(item => item.row)),
      mean: mean(rows),
      first: p95(half(rows, parity)),
      second: p95(half(rows, 1 - parity)),
    }
  }
  return out
}
