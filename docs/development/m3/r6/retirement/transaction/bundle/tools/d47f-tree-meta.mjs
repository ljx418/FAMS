// 第 47 批 D 闭环 47f · 目录树元数据（路径/类型/权限位/属主/硬链接数/字节摘要/链接目标）。
// 用法：node d47f-tree-meta.mjs <目录> <输出文件，必须尚不存在>
// 退出码：0 成功；2 用法错误；4 目录非法；9 输出已存在。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

const [dir, out] = process.argv.slice(2)
if (!dir || !out) { console.error('用法：d47f-tree-meta.mjs <目录> <输出文件>'); process.exit(2) }
if (!path.isAbsolute(dir) || !path.isAbsolute(out)) { console.error('REFUSE: 路径必须是绝对路径'); process.exit(2) }
if (fs.existsSync(out)) { console.error('REFUSE: 输出必须尚不存在：' + out); process.exit(9) }
const st0 = fs.lstatSync(dir)
if (!st0.isDirectory() || st0.isSymbolicLink()) { console.error('REFUSE: 不是普通目录：' + dir); process.exit(4) }
const entries = []
const walk = (d, rel) => {
  for (const ent of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const p = path.join(d, ent.name)
    const r = rel ? rel + '/' + ent.name : ent.name
    const st = fs.lstatSync(p)
    const type = st.isSymbolicLink() ? 'l' : st.isDirectory() ? 'd' : st.isFile() ? 'f' : 'o'
    const row = { rel: r, type, mode: (st.mode & 0o7777).toString(8).padStart(4, '0'), uid: st.uid, gid: st.gid, nlink: st.nlink, size: st.size }
    if (type === 'f') row.sha256 = createHash('sha256').update(fs.readFileSync(p)).digest('hex')
    if (type === 'l') row.target = fs.readlinkSync(p)
    entries.push(row)
    if (type === 'd') walk(p, r)
  }
}
walk(dir, '')
fs.writeFileSync(out, JSON.stringify({ phase: 'd47f-tree-meta', root: dir, count: entries.length, entries }, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify({ phase: 'd47f-tree-meta', count: entries.length }))
