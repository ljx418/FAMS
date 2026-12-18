// 第 47 批 D 闭环 47f · 本人子进程与端口确已退出核验（不得以空证据通过）。
// 判据：
//   * 127.0.0.1:<port> 必须可以重新绑定（说明后端监听套接字已释放）；
//   * /proc 下不得再有本轮启动的后端进程（cmdline 含 fams-platform-backend 或 dist/index.js）。
// 用法：node d47f-exit-check.mjs --port <端口> --out <回执，必须尚不存在>
// 退出码：0 通过；2 用法错误；4 仍有残留；9 回执已存在。
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith('--')) { console.error('REFUSE: 未知参数：' + args[i]); process.exit(2) }
  if (i + 1 >= args.length) { console.error('REFUSE: 参数缺值：' + args[i]); process.exit(2) }
  opt[args[i].slice(2)] = args[i + 1]
}
if (!opt.port || !opt.out) { console.error('REFUSE: --port --out 必填'); process.exit(2) }
if (!path.isAbsolute(opt.out)) { console.error('REFUSE: --out 必须是绝对路径'); process.exit(2) }
if (fs.existsSync(opt.out)) { console.error('REFUSE: 回执必须尚不存在：' + opt.out); process.exit(9) }
const PORT = Number(opt.port)
if (!Number.isInteger(PORT) || PORT <= 0) { console.error('REFUSE: 端口非法：' + opt.port); process.exit(2) }

const bind = () => new Promise((resolve) => {
  const srv = net.createServer()
  srv.once('error', (e) => resolve({ free: false, code: e.code || null, message: String(e.message || e) }))
  srv.listen(PORT, '127.0.0.1', () => srv.close(() => resolve({ free: true, code: null, message: null })))
})
const port = await bind()

const leftovers = []
for (const name of fs.readdirSync('/proc')) {
  if (!/^[0-9]+$/.test(name)) continue
  if (Number(name) === process.pid) continue
  let cmd = ''
  try { cmd = fs.readFileSync('/proc/' + name + '/cmdline', 'utf8').replace(/\u0000/g, ' ').trim() } catch { continue }
  if (cmd === '') continue
  if (cmd.includes('fams-platform-backend') || cmd.includes('dist/index.js')) leftovers.push({ pid: Number(name), cmdline: cmd.slice(0, 200) })
}

const doc = {
  phase: 'd47f-exit-check',
  ok: port.free && leftovers.length === 0,
  port,
  backendProcesses: leftovers,
  checkedAt: new Date().toISOString(),
}
fs.writeFileSync(opt.out, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' })
if (!doc.ok) {
  console.error('REFUSE: 端口或后端子进程仍有残留：' + JSON.stringify({ port, leftovers }))
  process.exit(4)
}
console.log(JSON.stringify({ phase: doc.phase, ok: true, portFree: port.free, backendProcesses: 0 }))
