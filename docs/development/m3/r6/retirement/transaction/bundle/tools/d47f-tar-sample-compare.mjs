// 第 47 批 D 闭环 47f · 小样本三方比对（归档清单 / 宿主参考解包 / 命名空间解包）。
// 断言：路径集合、类型、字节摘要、符号链接目标一致；权限位与归档逐条一致且未新增 setuid/setgid/sticky；
//       命名空间内属主一律 uid/gid 0；普通文件 nlink===1；无非常规类型；归档条目确为 uid/gid 1000；
//       不带 --no-same-owner 的负例必须非零；uid_map 仍为单一映射。
// 用法：node d47f-tar-sample-compare.mjs --archive-a <分卷> --ns-a <meta> --ref-a <meta> \
//        --archive-b <分卷> --ns-b <meta> --ref-b <meta> --members <清单> --neg <证据> --identity <回执> --out <回执>
// 退出码：0 全部断言成立；2 用法错误；4 断言不成立；9 回执已存在。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith('--')) { console.error('REFUSE: 未知参数：' + args[i]); process.exit(2) }
  if (i + 1 >= args.length) { console.error('REFUSE: 参数缺值：' + args[i]); process.exit(2) }
  opt[args[i].slice(2)] = args[i + 1]
}
const NEED = ['archive-a', 'ns-a', 'ref-a', 'archive-b', 'ns-b', 'ref-b', 'members', 'neg', 'identity', 'out']
for (const k of NEED) if (!opt[k]) { console.error('REFUSE: 缺参数：' + k); process.exit(2) }
for (const k of NEED) {
  if (!path.isAbsolute(opt[k])) { console.error('REFUSE: 路径必须是绝对路径：' + opt[k]); process.exit(2) }
  if (opt[k].split('/').includes('..')) { console.error('REFUSE: 路径含 .. 段：' + opt[k]); process.exit(2) }
}
if (fs.existsSync(opt.out)) { console.error('REFUSE: 回执必须尚不存在：' + opt.out); process.exit(9) }

const RE = /^([bcdlps-])([rwxSsTt-]{9})[.+@]?\s+(\d+)\/(\d+)\s+(\d+)\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2})?)\s+(.*)$/
const norm = (s) => s.replace(/^\.\//, '').replace(/\/$/, '')
function permToMode(p) {
  const tri = (s) => { let v = 0; if (s[0] === 'r') v |= 4; if (s[1] === 'w') v |= 2; if (s[2] === 'x' || s[2] === 's' || s[2] === 't') v |= 1; return v }
  let m = tri(p.slice(0, 3)) * 64 + tri(p.slice(3, 6)) * 8 + tri(p.slice(6, 9))
  if (p[2] === 's' || p[2] === 'S') m |= 0o4000
  if (p[5] === 's' || p[5] === 'S') m |= 0o2000
  if (p[8] === 't' || p[8] === 'T') m |= 0o1000
  return m
}
function listing(file) {
  const out = execFileSync('tar', ['--numeric-owner', '-tvJf', file], { maxBuffer: 1024 * 1024 * 1024 }).toString('utf8')
  const map = new Map()
  let count = 0
  let unparsed = 0
  for (const line of out.split('\n')) {
    if (line === '') continue
    const m = line.match(RE)
    if (!m) { unparsed += 1; continue }
    count += 1
    const [, type, perm, uid, gid, size, , , rest] = m
    let name = rest
    let target = null
    if (type === 'l') { const k = rest.indexOf(' -> '); if (k >= 0) { name = rest.slice(0, k); target = rest.slice(k + 4) } }
    if (type === 'h') { const k = rest.indexOf(' link to '); if (k >= 0) { name = rest.slice(0, k); target = rest.slice(k + 9) } }
    name = norm(name)
    if (name === '' || name === '.') continue
    map.set(name, { type, mode: permToMode(perm), uid: Number(uid), gid: Number(gid), size: Number(size), target })
  }
  return { map, count, unparsed }
}
const readMeta = (p) => {
  const j = JSON.parse(fs.readFileSync(p, 'utf8'))
  const map = new Map()
  for (const e of j.entries) {
    if (map.has(e.rel)) throw new Error('元数据存在重复路径：' + e.rel)
    map.set(e.rel, e)
  }
  return { map, count: j.entries.length }
}
const problems = []
const notes = []
const typeChar = { f: '-', d: 'd', l: 'l' }

function checkEntry(tag, rel, ns, ref, want) {
  if (ns.type === 'o') problems.push(tag + ' 命名空间出现非常规类型：' + rel)
  if (ns.uid !== 0 || ns.gid !== 0) problems.push(tag + ' 命名空间属主不是 uid/gid 0：' + rel + ' ' + ns.uid + '/' + ns.gid)
  if (ns.type === 'f' && ns.nlink !== 1) problems.push(tag + ' 命名空间普通文件存在额外硬链接：' + rel + ' nlink=' + ns.nlink)
  if ((parseInt(ns.mode, 8) & 0o6000) !== 0) problems.push(tag + ' 命名空间条目带 setuid/setgid 位：' + rel + ' mode=' + ns.mode)
  if (ref && ns.type !== ref.type) problems.push(tag + ' 类型与宿主参考不一致：' + rel)
  if (want) {
    if (typeChar[ns.type] !== want.type) problems.push(tag + ' 类型与归档不一致：' + rel + ' ns=' + ns.type + ' archive=' + want.type)
    if (ns.type === 'f') {
      if (ns.size !== want.size) problems.push(tag + ' 字节数与归档不一致：' + rel + ' ns=' + ns.size + ' archive=' + want.size)
      if (ns.mode !== want.mode.toString(8).padStart(4, '0')) problems.push(tag + ' 权限位与归档不一致：' + rel + ' ns=' + ns.mode + ' archive=' + want.mode.toString(8).padStart(4, '0'))
    }
    if (ns.type === 'd') {
      if (ns.mode !== want.mode.toString(8).padStart(4, '0')) problems.push(tag + ' 目录权限位与归档不一致：' + rel + ' ns=' + ns.mode + ' archive=' + want.mode.toString(8).padStart(4, '0'))
    }
    if (ns.type === 'l' && ns.target !== want.target) problems.push(tag + ' 链接目标与归档不一致：' + rel)
  }
  if (ns.type === 'f' && ref && ns.sha256 !== ref.sha256) problems.push(tag + ' 字节摘要与宿主参考不一致：' + rel)
  if (ns.type === 'l' && ref && ns.target !== ref.target) problems.push(tag + ' 链接目标与宿主参考不一致：' + rel)
}

// —— A：整卷 ——
const la = listing(opt['archive-a'])
const nsa = readMeta(opt['ns-a'])
const refa = readMeta(opt['ref-a'])
if (la.unparsed > 0) problems.push('A 归档清单存在无法解析的行：' + la.unparsed)
let uid1000 = 0
for (const [, v] of la.map) if (v.uid === 1000 && v.gid === 1000) uid1000 += 1
if (uid1000 !== la.map.size) problems.push('A 归档并非全部为 uid/gid 1000：' + uid1000 + '/' + la.map.size)
notes.push('A 归档条目=' + la.map.size + ' 其中 uid/gid 1000=' + uid1000)
for (const rel of la.map.keys()) {
  const ns = nsa.map.get(rel)
  const ref = refa.map.get(rel)
  if (!ns) { problems.push('A 命名空间缺条目：' + rel); continue }
  if (!ref) { problems.push('A 宿主参考缺条目：' + rel); continue }
  checkEntry('A', rel, ns, ref, la.map.get(rel))
}
for (const rel of nsa.map.keys()) if (!la.map.has(rel)) problems.push('A 命名空间多出归档外条目：' + rel)
for (const rel of refa.map.keys()) if (!la.map.has(rel)) problems.push('A 宿主参考多出归档外条目：' + rel)
notes.push('A 命名空间条目=' + nsa.count + ' 宿主参考条目=' + refa.count)

// —— B：仅符号链接成员（含隐式父目录） ——
const members = fs.readFileSync(opt.members, 'utf8').split('\n').filter((s) => s !== '').map(norm)
const lb = listing(opt['archive-b'])
const nsb = readMeta(opt['ns-b'])
const refb = readMeta(opt['ref-b'])
const expected = new Set()
for (const m of members) {
  expected.add(m)
  const parts = m.split('/')
  for (let i = 1; i < parts.length; i += 1) expected.add(parts.slice(0, i).join('/'))
}
for (const rel of expected) {
  const ns = nsb.map.get(rel)
  const ref = refb.map.get(rel)
  if (!ns) { problems.push('B 命名空间缺条目：' + rel); continue }
  if (!ref) { problems.push('B 宿主参考缺条目：' + rel); continue }
  const want = lb.map.get(rel)
  if (members.includes(rel)) {
    if (ns.type !== 'l') problems.push('B 成员不是符号链接：' + rel)
    if (!want) problems.push('B 成员不在归档清单中：' + rel)
    else if (want.type !== 'l') problems.push('B 归档中该成员不是符号链接：' + rel)
    checkEntry('B', rel, ns, ref, want || null)
    if (want && want.uid !== 1000) problems.push('B 归档成员属主不是 uid 1000：' + rel)
  } else {
    if (ns.type !== 'd') problems.push('B 隐式父路径不是目录：' + rel)
    if (ns.uid !== 0 || ns.gid !== 0) problems.push('B 隐式父目录属主不是 uid/gid 0：' + rel)
    if ((parseInt(ns.mode, 8) & 0o6000) !== 0) problems.push('B 隐式父目录带 setuid/setgid 位：' + rel)
  }
}
for (const rel of nsb.map.keys()) if (!expected.has(rel)) problems.push('B 命名空间多出预期外条目：' + rel)
notes.push('B 符号链接成员=' + members.length + ' 命名空间条目=' + nsb.count)

// —— 负例与身份 ——
const negText = fs.readFileSync(opt.neg, 'utf8')
const negRc = negText.match(/rc=(-?\d+)/)
if (!negRc) problems.push('负例证据缺 rc 行')
else if (Number(negRc[1]) === 0) problems.push('负例（不带 --no-same-owner）竟然成功')
else notes.push('负例 rc=' + negRc[1])
const ident = JSON.parse(fs.readFileSync(opt.identity, 'utf8'))
if (!/^\s*0\s+\d+\s+1\s*$/.test(ident.uid_map)) problems.push('uid_map 非单一映射：' + ident.uid_map)
if (!/^\s*0\s+\d+\s+1\s*$/.test(ident.gid_map)) problems.push('gid_map 非单一映射：' + ident.gid_map)
if (ident.idU !== '0' || ident.idG !== '0') problems.push('命名空间内身份不是 0/0')
if (ident.tmpfsCapacityBytes !== 268435456) problems.push('tmpfs 容量不是严格 256 MiB：' + ident.tmpfsCapacityBytes)
notes.push('uid_map=' + ident.uid_map.replace(/\s+/g, ' ') + ' capEff=' + ident.capEff + ' capBnd=' + ident.capBnd)

const doc = {
  phase: 'd47f-tar-sample',
  ok: problems.length === 0,
  problems,
  notes,
  archiveA: { entries: la.map.size, uid1000 },
  nsA: { entries: nsa.count },
  refA: { entries: refa.count },
  membersB: members,
  nsB: { entries: nsb.count },
  identity: ident,
}
fs.writeFileSync(opt.out, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' })
for (const p of problems) console.error('REFUSE: ' + p)
console.log(JSON.stringify({ phase: doc.phase, ok: doc.ok, problems: problems.length, notes }))
process.exit(problems.length === 0 ? 0 : 4)
