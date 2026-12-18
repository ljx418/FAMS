// 第 47 批 D 闭环 47f · 核清后续步骤的既有假设：安装根中 rbind 目标与关键目录是否由封版卷提供。
// 用法：node archive-paths-probe.mjs --bundle <封版目录> --out <回执，必须尚不存在>
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith('--')) { console.error('REFUSE: 未知参数'); process.exit(2) }
  opt[args[i].slice(2)] = args[i + 1]
}
for (const k of ['bundle', 'out']) if (!opt[k]) { console.error('REFUSE: --bundle --out 必填'); process.exit(2) }
if (fs.existsSync(opt.out)) { console.error('REFUSE: 回执必须尚不存在'); process.exit(9) }
const manifest = JSON.parse(fs.readFileSync(path.join(opt.bundle, 'manifest', 'bundle.json'), 'utf8'))
const PREFIXES = ['build.ready/', 'C/backend/dist/', 'C/backend/', 'C/scripts/', 'C/backend/config/', 'N/backend/dist/', 'check13/rollback/N/backend/dist/', 'ui6/Cguard/dist/', 'ui6/Nbaseline/dist/']
const EXACT = ['C/backend/dist', 'C/backend', 'C/scripts', 'C/backend/config', 'build.ready', 'N/backend/dist', 'check13/rollback/N/backend/dist', 'ui6/Cguard/dist', 'ui6/Nbaseline/dist']
const out = []
for (const comp of manifest.components) {
  if (comp.dest !== '.') continue
  const file = path.join(opt.bundle, comp.archive)
  const listing = execFileSync('tar', ['--numeric-owner', '-tvJf', file], { maxBuffer: 1024 * 1024 * 1024 }).toString('utf8')
  const row = { archive: comp.archive, dest: comp.dest, prefix: {}, exact: {} }
  const names = []
  for (const line of listing.split('\n')) {
    if (line === '') continue
    const m = line.match(/^\S+\s+\d+\/\d+\s+\d+\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?\s+(.*)$/)
    if (!m) continue
    let name = m[1]
    const k = name.indexOf(' -> ')
    if (k >= 0) name = name.slice(0, k)
    names.push(name.replace(/^\.\//, '').replace(/\/$/, ''))
  }
  for (const p of PREFIXES) row.prefix[p] = names.filter((n) => n.startsWith(p)).length
  for (const e of EXACT) row.exact[e] = names.includes(e)
  out.push(row)
  console.log('PATHS ' + comp.archive + ' ' + JSON.stringify(row.prefix) + ' exact=' + JSON.stringify(row.exact))
}
const doc = { phase: 'd47f-archive-paths', ok: true, archives: out }
fs.writeFileSync(opt.out, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify({ phase: doc.phase, ok: true, archives: out.length }))
