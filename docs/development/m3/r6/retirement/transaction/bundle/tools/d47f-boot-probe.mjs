// 第 47 批 D 闭环 47f · 离线启动探针：只探本地回环，验证后端进程真实起来并能读业务端点。
// 与 tests/r6switchServer.ts 的探活口径一致：调度器端点 + 回测模板端点（含 SQLite 健康）+ C 启动恢复回执。
// 用法：node d47f-boot-probe.mjs --base http://127.0.0.1:<port> --pid <pid> [--log <日志>] [--timeout 45000]
// 退出码：0 探活通过；6 探活失败；2 用法错误。
import fs from 'node:fs'

const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith('--')) { console.error('REFUSE: 未知参数：' + args[i]); process.exit(2) }
  if (i + 1 >= args.length) { console.error('REFUSE: 参数缺值：' + args[i]); process.exit(2) }
  opt[args[i].slice(2)] = args[i + 1]
}
if (!opt.base || !opt.pid) { console.error('用法：--base --pid 必填'); process.exit(2) }
const timeout = Number(opt.timeout || 45000)
const pid = Number(opt.pid)
const alive = () => {
  try { process.kill(pid, 0) } catch { return false }
  // 僵尸进程 kill -0 仍然成功；按 /proc/<pid>/stat 状态位判定，避免把已退出未回收的进程当成存活
  try {
    const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8')
    const idx = stat.lastIndexOf(')')
    if (idx >= 0 && stat.slice(idx + 2, idx + 3) === 'Z') return false
  } catch { /* 读不到时按存活处理 */ }
  return true
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function api(p) {
  const res = await fetch(opt.base + p, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { connection: 'close', 'content-type': 'application/json' },
  })
  const text = await res.text()
  if (res.status !== 200) throw new Error(p + ' status=' + res.status + ' ' + text.slice(0, 300))
  return JSON.parse(text)
}

const deadline = Date.now() + timeout
let attempts = 0
let last = ''
for (;;) {
  attempts += 1
  if (!alive()) { console.error('REFUSE: 后端进程已退出：' + last); process.exit(6) }
  if (Date.now() > deadline) { console.error('REFUSE: 探活超时：' + last); process.exit(6) }
  try {
    const scheduler = await api('/api/v1/operations/schedulers/factset-refresh')
    if (scheduler.name !== 'factset_refresh') throw new Error('scheduler.name=' + scheduler.name)
    if (scheduler.config?.enabled !== false) throw new Error('scheduler.config.enabled=' + scheduler.config?.enabled)
    const templates = await api('/api/v1/portfolio-backtest/templates')
    if (templates.schemaVersion !== 'portfolio.strategy_backtest.templates.v1') throw new Error('schemaVersion=' + templates.schemaVersion)
    if (templates.runtimeHealth?.sqliteHealthy !== true) throw new Error('sqliteHealthy=' + templates.runtimeHealth?.sqliteHealthy)
    if (templates.runtimeHealth?.status !== 'healthy') throw new Error('runtimeHealth.status=' + templates.runtimeHealth?.status)
    let recovery = null
    if (opt.log && fs.existsSync(opt.log)) {
      const text = fs.readFileSync(opt.log, 'utf8')
      for (const line of text.split('\n')) {
        if (!line.includes('Startup recovery ')) continue
        try {
          const rec = JSON.parse(line)
          if (rec?.msg === 'Startup recovery scans completed') recovery = rec
        } catch { /* 非 JSON 行忽略 */ }
      }
    }
    if (opt.log) {
      if (!recovery) throw new Error('缺少 C 启动恢复回执')
      if (recovery.pid !== pid) throw new Error('恢复回执 pid 不符：' + recovery.pid)
      if (recovery.msg !== 'Startup recovery scans completed') throw new Error('恢复回执 msg=' + recovery.msg)
      for (const lane of ['operations', 'dailyReviews', 'portfolioMcpReviews']) {
        const got = recovery.scans?.[lane]
        if (JSON.stringify(got) !== JSON.stringify({ status: 'completed', recoveredCount: 0, expiredCount: 0 })) {
          throw new Error('恢复扫描 ' + lane + ' = ' + JSON.stringify(got))
        }
      }
    }
    console.log(JSON.stringify({
      phase: 'd47f-boot-probe', ok: true, attempts,
      scheduler: { name: scheduler.name, enabled: scheduler.config.enabled },
      templates: { schemaVersion: templates.schemaVersion, runtimeHealth: templates.runtimeHealth },
      recovery: recovery ? { msg: recovery.msg, pid: recovery.pid, scans: recovery.scans } : null,
    }))
    process.exit(0)
  } catch (e) {
    last = String(e && e.message || e)
    if (e?.cause?.code && e.cause.code !== 'ECONNREFUSED') { console.error('REFUSE: 探活异常：' + last); process.exit(6) }
    await sleep(100)
  }
}
