// 第 47 批 D 闭环 47f · 回环探针小样本（复现 r3 首错 + 验证修正）。
// 用法：node d47f-loopback-check.mjs --phase down|up --out <回执，必须尚不存在>
//   down：回环未启用时，绑定与 fetch 都必须失败，并如实记录 fetch 的 cause.code（r3 首错为非 ECONNREFUSED）。
//   up  ：回环启用后，绑定与 fetch 必须成功；关闭端口必须是 ECONNREFUSED（保证探针重试语义）；
//         外部地址必须不可达（无外联）。
// 退出码：0 断言成立；2 用法错误；4 断言不成立；9 回执已存在。
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith('--')) { console.error('REFUSE: 未知参数：' + args[i]); process.exit(2) }
  if (i + 1 >= args.length) { console.error('REFUSE: 参数缺值：' + args[i]); process.exit(2) }
  opt[args[i].slice(2)] = args[i + 1]
}
if (opt.phase !== 'down' && opt.phase !== 'up') { console.error('REFUSE: --phase 必须是 down 或 up'); process.exit(2) }
if (!opt.out || !path.isAbsolute(opt.out)) { console.error('REFUSE: --out 必须是绝对路径'); process.exit(2) }
if (fs.existsSync(opt.out)) { console.error('REFUSE: 回执必须尚不存在：' + opt.out); process.exit(9) }

const PORT = 18099
const CLOSED = 18098
const listen = () => new Promise((resolve) => {
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ probe: 'loopback', path: req.url })) })
  srv.once('error', (e) => resolve({ ok: false, code: e.code || null, message: String(e.message || e) }))
  srv.listen(PORT, '127.0.0.1', () => resolve({ ok: true, srv }))
})
const tryFetch = async (url) => {
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(5000), headers: { connection: 'close' } })
    const text = await res.text()
    return { ok: true, status: res.status, body: text.slice(0, 200) }
  } catch (e) {
    return { ok: false, message: String(e && e.message || e), causeCode: (e && e.cause && e.cause.code) ? String(e.cause.code) : null }
  }
}

const doc = { phase: 'd47f-loopback-' + opt.phase, ok: false }
if (opt.phase === 'down') {
  // 回环 DOWN 时内核仍允许绑定 127.0.0.1，失败的是连接；因此判据是「服务已在监听但 fetch 仍失败」，
  // 这与 r3 的首错（探活 fetch failed 且 cause.code 非 ECONNREFUSED）完全同形。
  const l = await listen()
  if (!l.ok) { console.error('REFUSE: 回环未启用时无法绑定，无法复现 r3 场景：' + l.code); process.exit(4) }
  const f = await tryFetch('http://127.0.0.1:' + PORT + '/api/v1/operations/schedulers/factset-refresh')
  l.srv.close()
  doc.listen = { ok: true, port: PORT }
  doc.fetch = f
  if (f.ok) { console.error('REFUSE: 回环未启用时竟然可以访问 127.0.0.1'); process.exit(4) }
  doc.ok = true
  doc.note = '服务已在 127.0.0.1 监听，但回环未启用时 fetch 仍失败（cause.code=' + String(f.causeCode) + '），与 r3 首错同形'
} else {
  const l = await listen()
  if (!l.ok) { console.error('REFUSE: 回环启用后仍无法绑定：' + l.code); process.exit(4) }
  const f = await tryFetch('http://127.0.0.1:' + PORT + '/api/v1/operations/schedulers/factset-refresh')
  const closed = await tryFetch('http://127.0.0.1:' + CLOSED + '/x')
  const external = await tryFetch('http://8.8.8.8/')
  l.srv.close()
  doc.listen = { ok: true, port: PORT }
  doc.fetch = f
  doc.closedPort = closed
  doc.external = external
  const problems = []
  if (!f.ok || f.status !== 200) problems.push('回环 fetch 未成功：' + JSON.stringify(f))
  if (closed.ok) problems.push('关闭端口竟然可访问')
  if (closed.causeCode !== 'ECONNREFUSED') problems.push('关闭端口 cause.code 不是 ECONNREFUSED：' + closed.causeCode)
  if (external.ok) problems.push('外部地址竟然可达（未禁网）')
  doc.problems = problems
  doc.ok = problems.length === 0
  if (problems.length) { for (const p of problems) console.error('REFUSE: ' + p); fs.writeFileSync(opt.out, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' }); process.exit(4) }
}
fs.writeFileSync(opt.out, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify({ phase: doc.phase, ok: doc.ok, listen: doc.listen, fetch: doc.fetch, closedPort: doc.closedPort || null, external: doc.external || null }))
