// 第 47 批 D 闭环 47f · vendor 链接核验与根内物化。
// 契约内嵌在本文件（代码即信任根），不从任何自带清单读取期望值；
// 原值与根内实体都对照不可变封版卷 / 新安装根的实际字节核对。
//   stream-check <封版目录>  流式核对不可变分卷里三条链接的真实原值（不解包、不落第二份整树）
//   apply <新安装根>        核对根内实体 → 把三条链接安全物化为根内相对引用 → 全量无逃逸审计
//   audit <新安装根>        只做全量无逃逸审计（无任何路径白名单）
// 退出码：0 通过；3 契约/原值/实体不符；4 物化后仍有逃逸或悬空链接；2 用法错误。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const CONTRACT = [
  {
    rel: 'node_modules/@earendil-works/pi-ai',
    archive: 'payload/deps-backend-0.tar.xz',
    entry: '@earendil-works/pi-ai',
    original: '../../../../interview_service/vendor/earendil_pi_source/packages/ai',
    materialized: '../../interview_service/vendor/earendil_pi_source/packages/ai',
    entity: 'interview_service/vendor/earendil_pi_source/packages/ai/package.json',
    entitySha256: 'e7a977ee27e381e4a5e3000fef4377a9f2cc6ae5f7a6d00f87736c6adc20e803',
  },
  {
    rel: 'node_modules/@earendil-works/pi-agent-core',
    archive: 'payload/deps-backend-0.tar.xz',
    entry: '@earendil-works/pi-agent-core',
    original: '../../../../interview_service/vendor/earendil_pi_source/packages/agent',
    materialized: '../../interview_service/vendor/earendil_pi_source/packages/agent',
    entity: 'interview_service/vendor/earendil_pi_source/packages/agent/package.json',
    entitySha256: '4ff6e109fa5fe4c824ae2898dc98b17429eac9a5668c06ad45bdea157ea8048f',
  },
  {
    rel: 'node_modules/.bin/pi-ai',
    archive: 'payload/deps-backend-0.tar.xz',
    entry: '.bin/pi-ai',
    original: '../@earendil-works/pi-ai/dist/cli.js',
    materialized: '../@earendil-works/pi-ai/dist/cli.js',
    entity: 'interview_service/vendor/earendil_pi_source/packages/ai/dist/cli.js',
    entitySha256: 'b8c98e35e341f9564e43a2ddbe185af6b8f7553dfadc02660715dc7c7f6bad61',
  },
]

const sha = (b) => createHash('sha256').update(b).digest('hex')
const fail = (code, message) => { console.error('REFUSE: ' + message); process.exit(code) }

function assertSafeRel(rel) {
  if (typeof rel !== 'string' || rel === '' || rel.startsWith('/') || rel.includes('\\')) fail(3, '契约路径非法：' + rel)
  if (rel.split('/').some((s) => s === '' || s === '.' || s === '..')) fail(3, '契约路径含空段或点段：' + rel)
}
for (const item of CONTRACT) { assertSafeRel(item.rel); assertSafeRel(item.entity); assertSafeRel(item.entry) }

function streamCheck(bundleDir) {
  const byArchive = new Map()
  for (const item of CONTRACT) {
    if (!byArchive.has(item.archive)) byArchive.set(item.archive, [])
    byArchive.get(item.archive).push(item)
  }
  const receipt = []
  for (const [archive, items] of byArchive) {
    const file = path.join(bundleDir, archive)
    if (!fs.existsSync(file) || fs.lstatSync(file).isSymbolicLink()) fail(3, '分卷缺失或为符号链接：' + archive)
    let listing
    try { listing = execFileSync('tar', ['-tvJf', file], { maxBuffer: 512 * 1024 * 1024 }) }
    catch (error) { fail(3, '分卷不可读：' + archive + ' ' + String(error && error.message || error)) }
    const lines = listing.toString('utf8').split('\n')
    for (const item of items) {
      const line = lines.find((l) => l.startsWith('l') && l.includes(' ' + item.entry + ' -> '))
      if (!line) fail(3, '不可变分卷中未找到声明的链接条目：' + archive + ' :: ' + item.entry)
      const value = line.slice(line.indexOf(' -> ') + 4).trim()
      if (value !== item.original) {
        fail(3, '链接真实原值与契约不符：' + item.entry + ' got=' + value + ' want=' + item.original)
      }
      receipt.push({ archive, entry: item.entry, original: value })
    }
  }
  console.log(JSON.stringify({ phase: 'stream-check', ok: true, links: receipt }))
}

function walkLinks(root, visit) {
  const stack = [root]
  while (stack.length) {
    const dir = stack.pop()
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name)
      if (ent.isSymbolicLink()) visit(p)
      else if (ent.isDirectory()) stack.push(p)
    }
  }
}

function fullAudit(root) {
  const base = fs.realpathSync(root)
  const problems = []
  let total = 0
  walkLinks(base, (p) => {
    total += 1
    const rel = path.relative(base, p)
    let resolved
    try { resolved = fs.realpathSync(p) } catch { problems.push(rel + ' -> DANGLING'); return }
    if (resolved !== base && !resolved.startsWith(base + path.sep)) problems.push(rel + ' -> ' + resolved)
  })
  return { total, problems }
}

function auditOnly(root) {
  if (!fs.existsSync(root) || !fs.lstatSync(root).isDirectory() || fs.lstatSync(root).isSymbolicLink()) fail(2, '根不是普通目录：' + root)
  const { total, problems } = fullAudit(root)
  if (problems.length) fail(4, '存在跳出根或悬空的链接（无白名单）：' + problems.join('; '))
  console.log(JSON.stringify({ phase: 'audit', ok: true, links: total, escaping: 0 }))
}

function apply(root) {
  if (!fs.existsSync(root) || !fs.lstatSync(root).isDirectory() || fs.lstatSync(root).isSymbolicLink()) fail(2, '根不是普通目录：' + root)
  const base = fs.realpathSync(root)
  for (const item of CONTRACT) {
    const entityPath = path.join(base, item.entity)
    if (!fs.existsSync(entityPath) || fs.lstatSync(entityPath).isSymbolicLink()) fail(3, '根内实体缺失或为符号链接：' + item.entity)
    const got = sha(fs.readFileSync(entityPath))
    if (got !== item.entitySha256) fail(3, '根内实体字节与契约不符：' + item.entity + ' got=' + got)
  }
  const applied = []
  for (const item of CONTRACT) {
    const linkPath = path.join(base, item.rel)
    if (!fs.existsSync(linkPath) && !fs.lstatSync(linkPath, { throwIfNoEntry: false })) fail(3, '声明链接不存在：' + item.rel)
    const stat = fs.lstatSync(linkPath)
    if (!stat.isSymbolicLink()) fail(3, '声明链接不是符号链接：' + item.rel)
    const current = fs.readlinkSync(linkPath)
    if (current !== item.original && current !== item.materialized) {
      fail(3, '声明链接当前值既非真实原值也非已物化值：' + item.rel + ' got=' + current)
    }
    if (current !== item.materialized) {
      fs.unlinkSync(linkPath)
      fs.symlinkSync(item.materialized, linkPath)
    }
    const after = fs.readlinkSync(linkPath)
    if (after !== item.materialized) fail(3, '物化后链接值不符：' + item.rel + ' got=' + after)
    let resolved
    try { resolved = fs.realpathSync(linkPath) } catch { fail(4, '物化后链接悬空：' + item.rel) }
    if (!resolved.startsWith(base + path.sep)) fail(4, '物化后链接仍跳出根：' + item.rel + ' -> ' + resolved)
    const entityPath = path.join(base, item.entity)
    if (resolved !== entityPath && resolved !== path.dirname(entityPath)) {
      fail(4, '物化后链接未指向声明的根内实体：' + item.rel + ' -> ' + resolved)
    }
    applied.push({ rel: item.rel, original: item.original, materialized: after, resolved: path.relative(base, resolved) })
  }
  const { total, problems } = fullAudit(base)
  if (problems.length) fail(4, '物化后仍存在跳出根或悬空的链接（无白名单）：' + problems.join('; '))
  console.log(JSON.stringify({ phase: 'apply', ok: true, applied, links: total, escaping: 0 }))
}

const [mode, target] = process.argv.slice(2)
if (!mode || !target) { console.error('用法：d47f-linkaudit.mjs <stream-check|apply|audit> <目标>'); process.exit(2) }
if (mode === 'stream-check') streamCheck(target)
else if (mode === 'apply') apply(target)
else if (mode === 'audit') auditOnly(target)
else { console.error('未知模式：' + mode); process.exit(2) }
