// history-hot.mjs —— 073/074 研究历史定向纠偏：只解析已封存管道里的热读计时诊断。
// 不执行任何产品/研究代码、不反推缺失样本、不改写原回执；任何不合规一律拒绝且不回显原文。
// 三条 path 与顺序取自 r6researchSuite 的 legacyDigests 插入顺序（classic、v3、v4）。
const PATHS = ['/runs/classic', '/alipay-comparison/runs/v3', '/alipay-comparison/runs/v4']
const HOT = 90
const KEYS = ['hotReadsPerTree', 'relativeGate']
const fail = code => { throw new Error('history-hot: ' + code) }
const pos = value => typeof value === 'number' && Number.isFinite(value) && value > 0
const pair = item => Array.isArray(item) && item.length === 2 && item.every(pos)

// historyHot(bytes)：bytes 为 Node Buffer（完整管道或调用方选好的 073 片段）。
// 返回 { within, routes }：routes 是三条原始计时诊断（按 r6researchSuite 顺序），within 仅全部 WITHIN 为真。
export function historyHot(bytes) {
  if (!Buffer.isBuffer(bytes)) fail('输入必须是 Buffer')
  const routes = []
  for (const raw of bytes.toString('utf8').split('\n')) {
    const comment = /^[ \t]*#([^\r\n]*)/.exec(raw)
    if (!comment) continue
    const text = comment[1].trim()
    if (!text.startsWith('{')) continue
    let value
    try {
      value = JSON.parse(text)
    } catch {
      if (KEYS.some(key => text.includes(key))) fail('计时诊断畸形')
      continue
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
    if (!KEYS.some(key => Object.hasOwn(value, key))) continue
    routes.push(value)
  }
  if (routes.length !== PATHS.length) fail('计时诊断数量不符')
  routes.forEach((route, index) => {
    if (route.path !== PATHS[index]) fail('路径或顺序不符')
    if (route.hotReadsPerTree !== HOT) fail('热读次数不符')
    if (!Array.isArray(route.batches) || route.batches.length !== 3 || !route.batches.every(pair)) fail('batches 结构不符')
    if (!pos(route.nMs) || !pos(route.cMs) || !pos(route.ratio)) fail('计时值非法')
    if (route.ratio !== route.cMs / route.nMs) fail('ratio 不等于 cMs/nMs')
    if (route.relativeGate !== (route.cMs <= 1.2 * route.nMs ? 'WITHIN' : 'BLOCK')) fail('relativeGate 与原式冲突')
  })
  return { within: routes.every(route => route.relativeGate === 'WITHIN'), routes }
}
