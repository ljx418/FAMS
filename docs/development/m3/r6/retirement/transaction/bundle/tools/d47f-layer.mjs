// 第 47 批 D 闭环 47f · 层摘要：目录内逐文件 sha256+字节的确定性摘要。
// 与 ui47c/d47c-layer.mjs、ui47d/d47d-layer.mjs、ui47e/d47e-layer.mjs 逐字节等价实现。
// 用法：node d47f-layer.mjs <目录> [期望摘要]   退出码 3 表示与期望不符
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"

export function layerDigest(dir) {
  const rows = []
  let files = 0, bytes = 0, links = 0
  const walk = (d, rel) => {
    const entries = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const ent of entries) {
      const p = path.join(d, ent.name)
      const r = rel ? rel + "/" + ent.name : ent.name
      if (ent.isSymbolicLink()) { rows.push("L\t" + r + "\t" + fs.readlinkSync(p)); links += 1 }
      else if (ent.isDirectory()) walk(p, r)
      else if (ent.isFile()) {
        const b = fs.readFileSync(p)
        rows.push("F\t" + r + "\t" + createHash("sha256").update(b).digest("hex") + "\t" + b.length)
        files += 1; bytes += b.length
      }
    }
  }
  walk(dir, "")
  const digest = createHash("sha256").update(rows.join("\n") + "\n").digest("hex")
  return { dir, files, links, bytes, digest }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, expected] = process.argv.slice(2)
  if (!dir) { console.error("用法：d47f-layer.mjs <目录> [期望摘要]"); process.exit(2) }
  const r = layerDigest(dir)
  const ok = expected ? r.digest === expected : null
  console.log(JSON.stringify({ ...r, expected: expected ?? null, ok }))
  process.exit(expected && !ok ? 3 : 0)
}
