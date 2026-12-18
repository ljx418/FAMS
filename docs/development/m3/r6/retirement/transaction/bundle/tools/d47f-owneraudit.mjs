// 第 47 批 D 闭环 47f · 安装根属主/权限/类型审计（「不给新能力」与「保留合同权限」核验）。
// 背景：封版 23 卷全部条目属主为 uid/gid 1000，解包必须 --no-same-owner；
//       本审计确认解包结果在当前隔离安装者身份下满足：
//         * 全部条目 uid/gid 均为 0（无残留宿主属主、无越权属主）；
//         * 无 setuid/setgid、无 sticky 位（归档中本来就没有，不得因解包而新增）；
//         * 无设备/管道/套接字等非常规条目；
//         * 普通文件 nlink 均为 1（归档中本来就没有硬链接）。
// 用法：node d47f-owneraudit.mjs --root <安装根> --out <回执，必须尚不存在>
// 退出码：0 通过；2 用法错误；4 存在违规条目；9 回执已存在。
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith('--')) { console.error('REFUSE: 未知参数：' + args[i]); process.exit(2) }
  if (i + 1 >= args.length) { console.error('REFUSE: 参数缺值：' + args[i]); process.exit(2) }
  opt[args[i].slice(2)] = args[i + 1]
}
for (const k of ['root', 'out']) if (!opt[k]) { console.error('REFUSE: --root --out 必填'); process.exit(2) }
for (const k of ['root', 'out']) {
  if (!path.isAbsolute(opt[k])) { console.error('REFUSE: 路径必须是绝对路径：' + opt[k]); process.exit(2) }
  if (opt[k].split('/').includes('..')) { console.error('REFUSE: 路径含 .. 段：' + opt[k]); process.exit(2) }
}
if (fs.existsSync(opt.out)) { console.error('REFUSE: 回执必须尚不存在：' + opt.out); process.exit(9) }
const ROOT = opt.root
const rst = fs.lstatSync(ROOT)
if (rst.isSymbolicLink() || !rst.isDirectory()) { console.error('REFUSE: 安装根不是普通目录：' + ROOT); process.exit(2) }

const counts = { entries: 0, files: 0, dirs: 0, links: 0, odd: 0, nonZeroOwner: 0, setuidSetgid: 0, sticky: 0, multiLink: 0, bytes: 0 }
const offenders = []
const add = (rel, why) => { if (offenders.length < 40) offenders.push(rel + ' :: ' + why) }
const visit = (rel, st) => {
  counts.entries += 1
  const type = st.isSymbolicLink() ? 'l' : st.isDirectory() ? 'd' : st.isFile() ? 'f' : 'o'
  if (type === 'o') { counts.odd += 1; add(rel, '非常规条目类型') }
  if (type === 'f') { counts.files += 1; counts.bytes += st.size; if (st.nlink !== 1) { counts.multiLink += 1; add(rel, 'nlink=' + st.nlink) } }
  if (type === 'd') counts.dirs += 1
  if (type === 'l') counts.links += 1
  if (st.uid !== 0 || st.gid !== 0) { counts.nonZeroOwner += 1; add(rel, '属主 ' + st.uid + '/' + st.gid) }
  if ((st.mode & 0o6000) !== 0) { counts.setuidSetgid += 1; add(rel, 'setuid/setgid mode=' + (st.mode & 0o7777).toString(8)) }
  if ((st.mode & 0o1000) !== 0) { counts.sticky += 1; add(rel, 'sticky mode=' + (st.mode & 0o7777).toString(8)) }
}
visit('.', rst)
const walk = (d, rel) => {
  for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, ent.name)
    const r = rel ? rel + '/' + ent.name : ent.name
    const st = fs.lstatSync(p)
    visit(r, st)
    if (st.isDirectory()) walk(p, r)
  }
}
walk(ROOT, '')

const bad = counts.odd + counts.nonZeroOwner + counts.setuidSetgid + counts.sticky + counts.multiLink
const doc = { phase: 'd47f-owner-audit', ok: bad === 0, root: ROOT, counts, offenders }
fs.writeFileSync(opt.out, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' })
if (bad !== 0) {
  for (const o of offenders) console.error('REFUSE: ' + o)
  console.error('REFUSE: 属主/权限/类型审计发现违规条目：' + bad)
  process.exit(4)
}
console.log(JSON.stringify({ phase: doc.phase, ok: true, entries: counts.entries, files: counts.files, dirs: counts.dirs, links: counts.links, bytes: counts.bytes }))
