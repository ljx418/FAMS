// 第 47 批 D 闭环 47f · 层与脚本身份独立复核（装配后、启动前在单元内执行）。
// 不复用装配器的内部结果：直接对实际字节重算层摘要，并逐项复核旧脚本清单、外层脚本三版、
// phase-read 合同与封存配置合同。任一不符即非零退出。
// 用法：node d47f-verify-trees.mjs --root <新根> --assembled <装配目录> --out <回执文件，必须尚不存在>
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { layerDigest } from './d47f-layer.mjs'
import * as C from './d47f-contract.mjs'

const sha = (b) => createHash('sha256').update(b).digest('hex')
const fail = (code, m) => { console.error('REFUSE: ' + m); process.exit(code) }
const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith('--')) fail(2, '未知参数：' + args[i])
  if (i + 1 >= args.length) fail(2, '参数缺值：' + args[i])
  opt[args[i].slice(2)] = args[i + 1]
}
for (const k of ['root', 'assembled', 'out']) if (!opt[k]) fail(2, '用法：--root --assembled --out 必填')
for (const k of ['root', 'assembled', 'out']) {
  if (!path.isAbsolute(opt[k])) fail(4, '路径必须是绝对路径：' + opt[k])
  if (opt[k].split('/').includes('..')) fail(4, '路径含 .. 段：' + opt[k])
}
if (fs.existsSync(opt.out)) fail(9, '回执必须尚不存在：' + opt.out)
const ROOT = opt.root, ASM = opt.assembled

const checks = []
const layer = (label, dir, want) => {
  const g = layerDigest(dir)
  if (g.digest !== want) fail(4, label + ' 层摘要不符：' + g.digest)
  checks.push({ label, digest: g.digest, files: g.files, bytes: g.bytes })
}
layer('root/N/backend/dist', path.join(ROOT, 'N/backend/dist'), C.LAYERS.nDist)
layer('root/build.ready', path.join(ROOT, 'build.ready'), C.LAYERS.cFrozen)
layer('root/check13/rollback/N/backend/dist', path.join(ROOT, 'check13/rollback/N/backend/dist'), C.LAYERS.rInput)
layer('root/C/backend/config', path.join(ROOT, 'C/backend/config'), C.LAYERS.configLayer)
layer('asm/C/build.ready', path.join(ASM, 'C/build.ready'), C.LAYERS.cFrozen)
layer('asm/R/rollback/N/backend/dist', path.join(ASM, 'R/rollback/N/backend/dist'), C.LAYERS.rFrozen)
layer('asm/C/frontend/dist', path.join(ASM, 'C/frontend/dist'), C.LAYERS.cguardFrontend)
layer('asm/N/frontend/dist', path.join(ASM, 'N/frontend/dist'), C.LAYERS.nbaselineFrontend)
layer('asm/R/frontend/dist', path.join(ASM, 'R/frontend/dist'), C.LAYERS.nbaselineFrontend)
layer('asm/C/backend/config', path.join(ASM, 'C/backend/config'), C.LAYERS.configLayer)
layer('asm/C/scripts', path.join(ASM, 'C/scripts'), C.LAYERS.cScriptsAssembled)
layer('asm/N/scripts', path.join(ASM, 'N/scripts'), C.LAYERS.nScriptsAssembled)
layer('asm/R/scripts', path.join(ASM, 'R/scripts'), C.LAYERS.rScriptsAssembled)

// —— 旧脚本清单 + 三版外层脚本身份 ——
const scriptIdentity = {}
for (const v of ['C', 'N', 'R']) {
  const dir = path.join(ASM, v, 'scripts')
  const names = fs.readdirSync(dir).sort()
  const wantNames = [...C.BASE_SCRIPTS.map((r) => r[0]), path.basename(C.LIFECYCLE.path)].sort()
  if (JSON.stringify(names) !== JSON.stringify(wantNames)) fail(4, v + ' 脚本树条目集合不符')
  for (const [name, digest, size] of C.BASE_SCRIPTS) {
    const b = fs.readFileSync(path.join(dir, name))
    if (sha(b) !== digest || b.length !== size) fail(4, v + ' 基础脚本被改动：' + name)
  }
  const lc = fs.readFileSync(path.join(dir, path.basename(C.LIFECYCLE.path)))
  if (sha(lc) !== C.LIFECYCLE.sha256[v] || lc.length !== C.LIFECYCLE.bytes) fail(4, v + ' 外层脚本身份不符')
  scriptIdentity[v] = { sha256: sha(lc), bytes: lc.length }
}

// —— phase-read 与封存配置合同 ——
{
  const b = fs.readFileSync(path.join(ASM, 'C/build.ready', C.PHASE_READ.rRel))
  if (sha(b) !== C.PHASE_READ.cSha256) fail(4, 'C phase-read 合同不符')
  const r = fs.readFileSync(path.join(ASM, 'R/rollback/N/backend/dist', C.PHASE_READ.rRel))
  if (sha(r) !== C.PHASE_READ.rSha256) fail(4, 'R phase-read 合同不符')
}
for (const [rel, digest] of Object.entries(C.SEAL_CONFIG)) {
  const b = fs.readFileSync(path.join(ASM, 'C/backend/config', rel))
  if (sha(b) !== digest) fail(4, '封存配置合同不符：' + rel)
}

// —— 账本与源 ——
{
  const rows = fs.readFileSync(path.join(ROOT, C.LEDGER.path))
  if (sha(rows) !== C.LEDGER.after.sha256 || rows.length !== C.LEDGER.after.bytes) fail(4, '账本摘要不符')
  const src = fs.readFileSync(path.join(ROOT, C.SOURCE.path))
  if (sha(src) !== C.SOURCE.after.sha256) fail(4, '源摘要不符')
}
// —— 根顶层条目集 ——
{
  const top = fs.readdirSync(ROOT).sort()
  if (JSON.stringify(top) !== JSON.stringify(C.INSTALLED_ROOT.topLevel)) fail(4, '根顶层条目集不符')
}

const doc = { phase: 'd47f-verify-trees', ok: true, layers: checks, lifecycleScript: scriptIdentity }
fs.writeFileSync(opt.out, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify({ phase: doc.phase, ok: true, layers: checks.length }))
