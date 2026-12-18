// 第 47 批 D 闭环 47f · 封版归档元数据审计（只读、流式、不解包）。
// 目的：在任何解包之前核清既有假设——每个分卷的条目类型、属主 uid/gid、
//       setuid/setgid/sticky 位、绝对或含 .. 的符号链接、硬链接、条目数与清单是否一致。
// 用法：node d47f-archive-meta.mjs --bundle <封版目录> --out <回执文件，必须尚不存在>
// 退出码：0 审计完成（结论写在 findings）；2 用法错误；4 清单或分卷不可读；9 回执已存在。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'

const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith('--')) { console.error('REFUSE: 未知参数：' + args[i]); process.exit(2) }
  if (i + 1 >= args.length) { console.error('REFUSE: 参数缺值：' + args[i]); process.exit(2) }
  opt[args[i].slice(2)] = args[i + 1]
}
for (const k of ['bundle', 'out']) if (!opt[k]) { console.error('REFUSE: --bundle --out 必填'); process.exit(2) }
for (const k of ['bundle', 'out']) {
  if (!path.isAbsolute(opt[k])) { console.error('REFUSE: 路径必须是绝对路径：' + opt[k]); process.exit(2) }
  if (opt[k].split('/').includes('..')) { console.error('REFUSE: 路径含 .. 段：' + opt[k]); process.exit(2) }
}
if (fs.existsSync(opt.out)) { console.error('REFUSE: 回执必须尚不存在：' + opt.out); process.exit(9) }
const mf = path.join(opt.bundle, 'manifest', 'bundle.json')
let manifest
try { manifest = JSON.parse(fs.readFileSync(mf, 'utf8')) } catch { console.error('REFUSE: 封版清单不可读：' + mf); process.exit(4) }
if (!Array.isArray(manifest.components)) { console.error('REFUSE: 封版清单缺 components'); process.exit(4) }
const bundleDigest = createHash('sha256').update(Buffer.from(JSON.stringify(manifest.components))).digest('hex')

const RE = /^([bcdlps-])([rwxSsTt-]{9})[.+@]?\s+(\d+)\/(\d+)\s+(\d+)\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2})?)\s+(.*)$/
const archives = []
const findings = []
const totals = { entries: 0, extractedBytes: 0, uid1000Entries: 0, nonZeroUidEntries: 0, setuid: 0, setgid: 0, sticky: 0, symlinkAbs: 0, symlinkDotDot: 0, hardlinks: 0, oddTypes: 0, nameEscape: 0 }

for (const [idx, comp] of manifest.components.entries()) {
  const file = path.join(opt.bundle, comp.archive)
  if (!fs.existsSync(file) || fs.lstatSync(file).isSymbolicLink()) { console.error('REFUSE: 分卷缺失或为符号链接：' + comp.archive); process.exit(4) }
  let listing
  try { listing = execFileSync('tar', ['--numeric-owner', '-tvJf', file], { maxBuffer: 1024 * 1024 * 1024 }).toString('utf8') }
  catch (error) { console.error('REFUSE: 分卷不可读：' + comp.archive + ' ' + String(error && error.message || error)); process.exit(4) }
  const a = {
    order: idx, archive: comp.archive, tag: comp.tag, dest: comp.dest,
    declaredEntries: comp.entries, entries: 0, extractedBytes: 0,
    types: {}, uids: {}, gids: {}, nonZeroUidEntries: 0, uid1000Entries: 0,
    setuid: 0, setgid: 0, sticky: 0, symlinkAbs: 0, symlinkDotDot: 0, hardlinks: 0, oddTypes: 0, nameEscape: 0,
    samples: [],
  }
  for (const line of listing.split('\n')) {
    if (line === '') continue
    const m = line.match(RE)
    if (!m) { a.samples.push({ kind: 'UNPARSED', line: line.slice(0, 200) }); continue }
    const [, type, perm, uid, gid, size, , , rest] = m
    a.entries += 1
    a.types[type] = (a.types[type] || 0) + 1
    a.uids[uid] = (a.uids[uid] || 0) + 1
    a.gids[gid] = (a.gids[gid] || 0) + 1
    if (uid !== '0' || gid !== '0') a.nonZeroUidEntries += 1
    if (uid === '1000' || gid === '1000') a.uid1000Entries += 1
    if (perm[2] === 's' || perm[2] === 'S') a.setuid += 1
    if (perm[5] === 's' || perm[5] === 'S') a.setgid += 1
    if (perm[8] === 't' || perm[8] === 'T') a.sticky += 1
    if (type === '-') a.extractedBytes += Number(size)
    let name = rest
    let target = null
    if (type === 'l') { const k = rest.indexOf(' -> '); if (k >= 0) { name = rest.slice(0, k); target = rest.slice(k + 4) } }
    if (type === 'h') { const k = rest.indexOf(' link to '); if (k >= 0) { name = rest.slice(0, k); target = rest.slice(k + 9) } a.hardlinks += 1 }
    if (type !== '-' && type !== 'd' && type !== 'l' && type !== 'h') { a.oddTypes += 1; if (a.samples.length < 12) a.samples.push({ kind: 'ODD_TYPE', type, name }) }
    if (target !== null && type === 'l') {
      if (target.startsWith('/')) { a.symlinkAbs += 1; if (a.samples.length < 12) a.samples.push({ kind: 'SYMLINK_ABS', name, target }) }
      if (target.split('/').includes('..')) { a.symlinkDotDot += 1 }
    }
    if (name.startsWith('/') || name.split('/').includes('..')) { a.nameEscape += 1; if (a.samples.length < 12) a.samples.push({ kind: 'NAME_ESCAPE', name }) }
  }
  if (a.entries !== comp.entries) findings.push('条目数与清单不符：' + comp.archive + ' got=' + a.entries + ' want=' + comp.entries)
  if (a.oddTypes > 0) findings.push('存在非常规条目类型：' + comp.archive + ' count=' + a.oddTypes)
  if (a.setuid > 0 || a.setgid > 0) findings.push('存在 setuid/setgid 条目：' + comp.archive + ' setuid=' + a.setuid + ' setgid=' + a.setgid)
  if (a.symlinkAbs > 0) findings.push('存在绝对符号链接：' + comp.archive + ' count=' + a.symlinkAbs)
  if (a.nameEscape > 0) findings.push('存在越界条目名：' + comp.archive + ' count=' + a.nameEscape)
  totals.entries += a.entries; totals.extractedBytes += a.extractedBytes
  totals.uid1000Entries += a.uid1000Entries; totals.nonZeroUidEntries += a.nonZeroUidEntries
  totals.setuid += a.setuid; totals.setgid += a.setgid; totals.sticky += a.sticky
  totals.symlinkAbs += a.symlinkAbs; totals.symlinkDotDot += a.symlinkDotDot
  totals.hardlinks += a.hardlinks; totals.oddTypes += a.oddTypes; totals.nameEscape += a.nameEscape
  archives.push(a)
  console.log('META order=' + idx + ' ' + comp.archive + ' entries=' + a.entries + ' extractedBytes=' + a.extractedBytes + ' uid1000=' + a.uid1000Entries + ' nonZeroUid=' + a.nonZeroUidEntries + ' types=' + JSON.stringify(a.types) + ' hardlinks=' + a.hardlinks + ' symlinkDotDot=' + a.symlinkDotDot + ' setuid=' + a.setuid + ' setgid=' + a.setgid + ' sticky=' + a.sticky)
}

if (totals.nonZeroUidEntries === 0) findings.push('全部条目属主均为 0（无 chown 需求）')
else findings.push('存在非 0 属主条目：count=' + totals.nonZeroUidEntries + '（解包必须 --no-same-owner）')

const doc = { phase: 'd47f-archive-meta', ok: true, bundleDigest, components: manifest.components.length, totals, findings, archives }
fs.writeFileSync(opt.out, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify({ phase: doc.phase, ok: true, components: doc.components, totals, findings }))
