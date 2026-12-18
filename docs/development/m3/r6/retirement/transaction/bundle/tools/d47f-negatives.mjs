// 第 47 批 D 闭环 47f · 负例电池（写前拒绝覆盖样本 + 全部失败证据留存）。
//   --mode pre  ：入口全部失败路径 + 安装器拒绝路径 + 包侧伪造/越界/缺项/混版/类型替换（无需真实根）
//   --mode post ：已停用——原先在「已冻结根」上运行，会被 PRE_LAYER / PRE_BYTES 平凡拦截（无布置也命中），
//                 不能证明逐项写前拒绝真的生效；根侧负例改由 d47f-negatives-post.mjs 在
//                 「增补前基线 + 未布置对照」口径下执行。
// 任何一例未按预期拒绝，或任何一例之后根不再等于冻结状态，本脚本即失败。
// 不含递归删除；只精确删除本轮自建的单个临时小文件。
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { layerDigest } from './d47f-layer.mjs'
import * as C from './d47f-contract.mjs'

const sha = (b) => createHash('sha256').update(b).digest('hex')
const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith('--')) { console.error('REFUSE: 未知参数：' + args[i]); process.exit(2) }
  if (i + 1 >= args.length) { console.error('REFUSE: 参数缺值：' + args[i]); process.exit(2) }
  opt[args[i].slice(2)] = args[i + 1]
}
const MODE = opt.mode
if (MODE !== 'pre') { console.error('REFUSE: 本文件仅保留 --mode pre；根侧负例已迁至 d47f-negatives-post.mjs（--mode post 在本文件停用）'); process.exit(2) }
for (const k of ['tools', 'increment', 'work', 'out']) if (!opt[k]) { console.error('REFUSE: --tools --increment --work --out 必填'); process.exit(2) }
for (const k of Object.keys(opt)) {
  if (k === 'mode') continue
  if (!path.isAbsolute(opt[k])) { console.error('REFUSE: 路径必须是绝对路径：' + opt[k]); process.exit(2) }
  if (opt[k].split('/').includes('..')) { console.error('REFUSE: 路径含 .. 段：' + opt[k]); process.exit(2) }
}
const TOOLS = opt.tools, PKG = opt.increment, WORK = opt.work, OUTFILE = opt.out
if (fs.existsSync(WORK)) {
  const st = fs.lstatSync(WORK)
  if (!st.isDirectory() || st.isSymbolicLink()) { console.error('REFUSE: --work 必须是真实目录'); process.exit(2) }
  if (fs.readdirSync(WORK).length !== 0) { console.error('REFUSE: --work 必须为空：' + WORK); process.exit(2) }
} else {
  fs.mkdirSync(WORK, { recursive: true })
}
if (fs.existsSync(OUTFILE)) { console.error('REFUSE: --out 必须尚不存在：' + OUTFILE); process.exit(2) }

const run = (argv, cwd) => {
  const r = spawnSync(argv[0], argv.slice(1), { cwd: cwd || WORK, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return { code: r.status === null ? -1 : r.status, out: String(r.stdout || '') + String(r.stderr || '') }
}
const results = []
let failed = 0
const record = (id, desc, expect, got, extra) => {
  const ok = got.code !== 0 && (expect.code === null || got.code === expect.code) && (expect.markers || []).every((m) => got.out.includes(m))
  if (!ok) failed += 1
  results.push({ id, desc, ok, expectCode: expect.code, gotCode: got.code, markers: expect.markers || [], tail: got.out.split('\n').slice(-6).join('\n'), ...(extra || {}) })
  console.log((ok ? 'NEG_OK   ' : 'NEG_FAIL ') + id + ' code=' + got.code + ' :: ' + desc)
  if (!ok) console.log(got.out.split('\n').slice(-12).join('\n'))
}
const write = (p, body) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, { flag: 'wx' }) }
const copyPkg = (name) => {
  const dst = path.join(WORK, name)
  fs.cpSync(PKG, dst, { recursive: true })
  return dst
}

const entry = path.join(TOOLS, 'd47f-install-empty-root.sh')
const i23 = path.join(TOOLS, 'd47f-install23.sh')
const linkaudit = path.join(TOOLS, 'd47f-linkaudit.mjs')
const applier = path.join(TOOLS, 'd47f-increment-apply.mjs')
const assembler = path.join(TOOLS, 'd47f-assemble.mjs')
const emptyOut = (name) => { const d = path.join(WORK, name); fs.mkdirSync(d, { recursive: true }); return d }

if (MODE === 'pre') {
  if (!opt.bundle) { console.error('REFUSE: --mode pre 需要 --bundle'); process.exit(2) }
  const BUNDLE = opt.bundle
  const realInc = PKG

  // —— 缺陷 A 证据：47e 入口在同样形状的调用下以 0 退出 ——
  {
    const e47 = opt['legacy-entry']
    if (e47) {
      const got = run(['bash', e47, '--bundle', BUNDLE, '--increment', realInc, '--dest', 'intentionally-relative-invalid'])
      results.push({ id: 'E0_LEGACY_DEFECT', desc: '47e 入口同形状调用（应复现退出 0 的缺陷）', ok: got.code === 0, expectCode: 0, gotCode: got.code, markers: ['EMPTY_ROOT_INSTALL_FAILED'], tail: got.out.split('\n').slice(-6).join('\n') })
      console.log((got.code === 0 ? 'EVIDENCE ' : 'UNEXPECTED ') + 'E0_LEGACY_DEFECT code=' + got.code + ' :: 47e 入口退出码（缺陷复现）')
      if (got.code !== 0) failed += 1
    }
  }

  // —— 入口（47f）全部失败路径必须非零且保留首因 ——
  record('E1_NO_ARGS', '入口缺全部参数', { code: 2, markers: ['用法'] }, run(['bash', entry]))
  record('E2_UNKNOWN_ARG', '入口未知参数', { code: 2, markers: ['未知参数'] }, run(['bash', entry, '--nope', 'x', '--bundle', BUNDLE, '--increment', realInc, '--dest', '/nonexistent-x', '--out', emptyOut('e2')]))
  record('E3_RELATIVE_DEST', '入口相对目的地', { code: 5, markers: ['绝对路径'] }, run(['bash', entry, '--bundle', BUNDLE, '--increment', realInc, '--dest', 'intentionally-relative-invalid', '--out', emptyOut('e3')]))
  record('E4_DOTDOT_DEST', '入口目的地含 .. 段', { code: 5, markers: ['.. 段'] }, run(['bash', entry, '--bundle', BUNDLE, '--increment', realInc, '--dest', WORK + '/a/../b', '--out', emptyOut('e4')]))
  record('E5_MISSING_BUNDLE', '入口封版目录不存在', { code: 5, markers: ['真实目录'] }, run(['bash', entry, '--bundle', WORK + '/no-such-bundle-read-only-control', '--increment', realInc, '--dest', WORK + '/r5', '--out', emptyOut('e5')]))
  {
    const link = path.join(WORK, 'bundle-link')
    fs.symlinkSync(BUNDLE, link)
    record('E6_BUNDLE_SYMLINK', '入口封版目录为符号链接', { code: 5, markers: ['真实目录'] }, run(['bash', entry, '--bundle', link, '--increment', realInc, '--dest', WORK + '/r6', '--out', emptyOut('e6')]))
  }
  {
    const bad = path.join(WORK, 'inc-incomplete')
    fs.mkdirSync(bad, { recursive: true })
    fs.writeFileSync(path.join(bad, 'files.txt'), 'x\n')
    record('E7_INC_INCOMPLETE', '入口增补包不完整', { code: 4, markers: ['增补包不完整'] }, run(['bash', entry, '--bundle', BUNDLE, '--increment', bad, '--dest', WORK + '/r7', '--out', emptyOut('e7')]))
  }
  {
    const o = emptyOut('e8')
    fs.writeFileSync(path.join(o, 'old-receipt.json'), '{}\n')
    record('E8_OUT_NOT_EMPTY', '入口输出目录非空（拒绝覆盖旧回执）', { code: 9, markers: ['拒绝覆盖旧回执'] }, run(['bash', entry, '--bundle', BUNDLE, '--increment', realInc, '--dest', WORK + '/r8', '--out', o]))
  }
  record('E9_OUT_MISSING', '入口输出目录不存在', { code: 5, markers: ['输出目录'] }, run(['bash', entry, '--bundle', BUNDLE, '--increment', realInc, '--dest', WORK + '/r9', '--out', WORK + '/no-such-out']))
  {
    const t = path.join(WORK, 'tools-incomplete')
    fs.mkdirSync(t, { recursive: true })
    for (const f of ['d47f-install-empty-root.sh', 'd47f-install23.sh', 'd47f-increment-apply.mjs']) fs.copyFileSync(path.join(TOOLS, f), path.join(t, f))
    record('E10_MISSING_COMPONENT', '入口缺少同目录组件', { code: 2, markers: ['缺少同目录组件'] }, run(['bash', path.join(t, 'd47f-install-empty-root.sh'), '--bundle', BUNDLE, '--increment', realInc, '--dest', WORK + '/r10', '--out', emptyOut('e10')]))
  }
  {
    const d = emptyOut('e11-dest')
    record('E11_DEST_EXISTS', '入口目的地已存在（install23 首因 9 必须被保留）', { code: 9, markers: ['EMPTY_ROOT_INSTALL_FAILED stage=install23', '目标必须尚不存在'] }, run(['bash', entry, '--bundle', BUNDLE, '--increment', realInc, '--dest', d, '--out', emptyOut('e11')]))
  }
  {
    const a = path.join(WORK, 'anc')
    fs.mkdirSync(a, { recursive: true })
    const l = path.join(WORK, 'anc-link')
    fs.symlinkSync(a, l)
    record('E12_DEST_ANCESTOR_SYMLINK', '入口目的地祖先为符号链接', { code: 5, markers: ['祖先为符号链接'] }, run(['bash', entry, '--bundle', BUNDLE, '--increment', realInc, '--dest', l + '/root', '--out', emptyOut('e12')]))
  }
  record('E13_DEST_IN_BUNDLE', '入口目的地位于闭包内', { code: 5, markers: ['不得位于闭包内'] }, run(['bash', entry, '--bundle', BUNDLE, '--increment', realInc, '--dest', BUNDLE + '/inner-root', '--out', emptyOut('e13')]))
  record('E14_L0_SHAPE', 'L0 同形状调用（三参数，缺 --out）必须非零', { code: 2, markers: ['用法'] }, run(['bash', entry, '--bundle', './no-such-bundle-read-only-control', '--increment', './increment', '--dest', 'intentionally-relative-invalid']))

  // —— 安装器直接拒绝路径 ——
  record('I1_NO_ARGS', '安装器缺参数', { code: 2, markers: ['用法'] }, run(['bash', i23]))
  record('I2_UNKNOWN_ARG', '安装器未知参数', { code: 2, markers: ['未知参数'] }, run(['bash', i23, '--x', '1']))
  record('I3_RELATIVE', '安装器相对路径', { code: 5, markers: ['绝对路径'] }, run(['bash', i23, '--bundle', 'b', '--dest', 'd', '--receipt', 'r']))
  {
    const d = emptyOut('i4-dest')
    record('I4_DEST_EXISTS', '安装器目标已存在', { code: 9, markers: ['目标必须尚不存在'] }, run(['bash', i23, '--bundle', BUNDLE, '--dest', d, '--receipt', WORK + '/i4.json']))
  }
  {
    const r = path.join(WORK, 'i5-receipt.json')
    fs.writeFileSync(r, '{}\n')
    record('I5_RECEIPT_EXISTS', '安装器回执已存在（拒绝覆盖）', { code: 9, markers: ['拒绝覆盖旧回执'] }, run(['bash', i23, '--bundle', BUNDLE, '--dest', WORK + '/i5-root', '--receipt', r]))
  }
  {
    const b = path.join(WORK, 'fake-bundle-nopayload')
    fs.mkdirSync(b, { recursive: true })
    record('I6_PAYLOAD_MISSING', '安装器载荷目录缺失', { code: 6, markers: ['载荷目录缺失'] }, run(['bash', i23, '--bundle', b, '--dest', WORK + '/i6-root', '--receipt', WORK + '/i6.json']))
  }
  {
    const b = path.join(WORK, 'fake-bundle-symlink-manifest')
    fs.mkdirSync(path.join(b, 'payload'), { recursive: true })
    fs.mkdirSync(path.join(b, 'manifest'), { recursive: true })
    fs.writeFileSync(path.join(b, 'manifest', 'real.json'), '{}\n')
    fs.symlinkSync(path.join(b, 'manifest', 'real.json'), path.join(b, 'manifest', 'bundle.json'))
    record('I7_MANIFEST_SYMLINK', '安装器清单为符号链接', { code: 6, markers: ['清单缺失或为符号链接'] }, run(['bash', i23, '--bundle', b, '--dest', WORK + '/i7-root', '--receipt', WORK + '/i7.json']))
  }
  {
    const b = path.join(WORK, 'fake-bundle-baddigest')
    fs.mkdirSync(path.join(b, 'payload'), { recursive: true })
    fs.mkdirSync(path.join(b, 'manifest'), { recursive: true })
    const comps = []
    for (let i = 0; i < 23; i += 1) comps.push({ tag: 'v' + i, archive: 'payload/v' + i + '.tar.xz', dest: '.', sha256: 'a'.repeat(64), bytes: 10, entries: 1 })
    const selfDigest = sha(Buffer.from(JSON.stringify(comps), 'utf8'))
    fs.writeFileSync(path.join(b, 'manifest', 'bundle.json'), JSON.stringify({ components: comps, totalBytes: 230, totalEntries: 23, bundleDigest: selfDigest }))
    record('I8_BUNDLE_DIGEST', '安装器整包摘要与固定值不符', { code: 4, markers: ['整包摘要与代码内固定值不符'] }, run(['bash', i23, '--bundle', b, '--dest', WORK + '/i8-root', '--receipt', WORK + '/i8.json']))
  }
  {
    const b = path.join(WORK, 'fake-bundle-count')
    fs.mkdirSync(path.join(b, 'payload'), { recursive: true })
    fs.mkdirSync(path.join(b, 'manifest'), { recursive: true })
    const comps = []
    for (let i = 0; i < 22; i += 1) comps.push({ tag: 'v' + i, archive: 'payload/v' + i + '.tar.xz', dest: '.', sha256: 'a'.repeat(64), bytes: 10, entries: 1 })
    fs.writeFileSync(path.join(b, 'manifest', 'bundle.json'), JSON.stringify({ components: comps, totalBytes: 220, totalEntries: 22, bundleDigest: 'b'.repeat(64) }))
    record('I9_COMPONENT_COUNT', '安装器卷数不符', { code: 4, markers: ['卷数不符'] }, run(['bash', i23, '--bundle', b, '--dest', WORK + '/i9-root', '--receipt', WORK + '/i9.json']))
  }
  {
    const b = path.join(WORK, 'fake-bundle-empty')
    fs.mkdirSync(path.join(b, 'payload'), { recursive: true })
    fs.mkdirSync(path.join(b, 'manifest'), { recursive: true })
    fs.writeFileSync(path.join(b, 'manifest', 'bundle.json'), JSON.stringify({ components: [], totalBytes: 0, totalEntries: 0, bundleDigest: 'b'.repeat(64) }))
    record('I10_EMPTY_MANIFEST', '安装器自洽空清单', { code: 4, markers: ['卷数不符'] }, run(['bash', i23, '--bundle', b, '--dest', WORK + '/i10-root', '--receipt', WORK + '/i10.json']))
  }
  {
    const l = path.join(WORK, 'bundle-symlink2')
    fs.symlinkSync(BUNDLE, l)
    record('I11_BUNDLE_SYMLINK', '安装器封版目录为符号链接', { code: 5, markers: ['真实目录'] }, run(['bash', i23, '--bundle', l, '--dest', WORK + '/i11-root', '--receipt', WORK + '/i11.json']))
  }

  // —— 链接核验组件 ——
  record('L1_UNKNOWN_MODE', '链接核验未知模式', { code: 2, markers: ['未知模式'] }, run(['node', linkaudit, 'nope', WORK]))
  record('L2_AUDIT_MISSING', '链接核验目标不存在', { code: 2, markers: ['根不是普通目录'] }, run(['node', linkaudit, 'audit', WORK + '/no-such-root']))
  {
    const f = path.join(WORK, 'plain-file')
    fs.writeFileSync(f, 'x\n')
    record('L3_AUDIT_FILE', '链接核验目标是普通文件', { code: 2, markers: ['根不是普通目录'] }, run(['node', linkaudit, 'audit', f]))
  }

  // —— 应用器：包侧伪造 / 越界 / 缺项 / 混版 / 类型替换 ——
  const fakeRoot = path.join(WORK, 'fake-root')
  fs.mkdirSync(fakeRoot, { recursive: true })
  for (const name of C.INSTALLED_ROOT.topLevel) fs.mkdirSync(path.join(fakeRoot, name), { recursive: true })
  const emptyRoot = path.join(WORK, 'empty-root')
  fs.mkdirSync(emptyRoot, { recursive: true })
  const fakeReceipt = path.join(WORK, 'fake-receipt.json')
  fs.writeFileSync(fakeReceipt, JSON.stringify({ phase: 'd47f-install23', rootRealpath: fakeRoot, bundleDigest: C.BUNDLE.digest, archives: 23, payloadBytes: C.BUNDLE.totalBytes, entries: C.BUNDLE.totalEntries, links: 5, escaping: 0, buildReadyDigest: C.INSTALLED_ROOT.buildReadyLayer, topLevel: C.INSTALLED_ROOT.topLevel }, null, 2) + '\n')
  const apply = (pkg, root, receipt) => run(['node', applier, '--root', root || fakeRoot, '--increment', pkg, '--receipt', receipt || fakeReceipt])
  const mutateManifest = (name, fn) => {
    const d = copyPkg(name)
    const p = path.join(d, 'manifest.json')
    const j = JSON.parse(fs.readFileSync(p, 'utf8'))
    fn(j)
    fs.writeFileSync(p, JSON.stringify(j, null, 2) + '\n')
    return d
  }
  record('A1_PIN_MANIFEST', '来件 manifest 摘要与外置固定值不符', { code: 4, markers: ['PIN_MANIFEST_DIGEST'] }, apply(mutateManifest('a1', (j) => { j.pins.rowsAfter = 'c'.repeat(64) })))
  record('A2_MIXED_VERSION', '来件 pins 混版', { code: 4, markers: ['PIN_MANIFEST_DIGEST', 'MIXED_VERSION'] }, apply(mutateManifest('a2', (j) => { j.pins.frozenCLayer = 'c'.repeat(64) })))
  record('A3_SCHEMA', '来件 schema 不符', { code: 4, markers: ['PIN_MANIFEST_DIGEST', 'SCHEMA'] }, apply(mutateManifest('a3', (j) => { j.schemaVersion = 'fams.d47e.increment.v1' })))
  record('A4_ROLE_COUNTS', '来件角色计数不符', { code: 4, markers: ['PIN_MANIFEST_DIGEST', 'ROLE_COUNTS'] }, apply(mutateManifest('a4', (j) => { j.roleCounts = { source: 1, ledger: 1, baseline: 12, 'phase-read': 1, plan: 3 } })))
  record('A5_OUT_OF_SCOPE', '来件含合同外条目（越界/扩范围）', { code: 4, markers: ['PIN_MANIFEST_DIGEST', 'OUT_OF_SCOPE'] }, apply(mutateManifest('a5', (j) => { j.entries[2] = { scope: 'root', role: 'baseline', path: 'N/backend/dist/index.js', sha256: 'd'.repeat(64), bytes: 1, before: null }; })))
  record('A6_MISSING_ENTRY', '来件缺项', { code: 4, markers: ['PIN_MANIFEST_DIGEST', 'MISSING_ENTRY'] }, apply(mutateManifest('a6', (j) => { j.entries = j.entries.filter((e) => e.path !== 'build.ready/normalServer.js') })))
  record('A7_UNIQUE_KEY', '来件唯一键重复', { code: 4, markers: ['PIN_MANIFEST_DIGEST', 'UNIQUE_KEY'] }, apply(mutateManifest('a7', (j) => { j.entries[2] = { ...j.entries[3] } })))
  record('A8_PATH_DOTDOT', '来件路径含点段', { code: 4, markers: ['PIN_MANIFEST_DIGEST', 'PATH_CANONICAL'] }, apply(mutateManifest('a8', (j) => { j.entries[2].path = 'build.ready/../normalServer.js' })))
  record('A9_ROLE_MISMATCH', '来件角色与合同不符', { code: 4, markers: ['PIN_MANIFEST_DIGEST', 'ENTRY_MISMATCH'] }, apply(mutateManifest('a9', (j) => { j.entries[2].role = 'plan' })))
  record('A10_ENTRY_COUNT', '来件条目数不符', { code: 4, markers: ['PIN_MANIFEST_DIGEST', 'ENTRY_COUNT'] }, apply(mutateManifest('a10', (j) => { j.entries.pop() })))
  {
    const d = copyPkg('a11')
    const p = path.join(d, 'files.txt')
    const lines = fs.readFileSync(p, 'utf8').split('\n')
    lines[1] = lines[1].replace(/^[0-9a-f]{64}/, 'e'.repeat(64))
    fs.writeFileSync(p, lines.join('\n'))
    record('A11_PIN_FILES', '来件 files.txt 摘要与外置固定值不符', { code: 4, markers: ['PIN_FILES_DIGEST', 'FILES_TXT'] }, apply(d))
  }
  {
    const d = copyPkg('a12')
    const p = path.join(d, 'payload', 'root', 'build.ready', 'normalServer.js')
    const b = fs.readFileSync(p)
    fs.writeFileSync(p, Buffer.concat([b, Buffer.from('\n// tampered\n')]))
    record('A12_PAYLOAD_BYTES', '增补文件字节被篡改', { code: 4, markers: ['PAYLOAD_BYTES'] }, apply(d))
  }
  {
    const d = copyPkg('a13')
    fs.unlinkSync(path.join(d, 'payload', 'root', 'build.ready', 'normalServer.js'))
    record('A13_PAYLOAD_MISSING', '增补文件缺失（缺项）', { code: 4, markers: ['PAYLOAD_MISSING', 'PAYLOAD_COUNT'] }, apply(d))
  }
  {
    const d = copyPkg('a14')
    fs.writeFileSync(path.join(d, 'payload', 'root', 'build.ready', 'extra.js'), 'x\n')
    record('A14_PAYLOAD_EXTRA', 'payload 含合同外文件（越界）', { code: 4, markers: ['PAYLOAD_EXTRA', 'PAYLOAD_COUNT'] }, apply(d))
  }
  {
    const d = copyPkg('a15')
    const p = path.join(d, 'payload', 'root', 'build.ready', 'normalServer.js')
    const b = fs.readFileSync(p)
    fs.unlinkSync(p)
    fs.symlinkSync(path.join(d, 'payload', 'root', 'build.ready', 'normalServer.js.map'), p)
    record('A15_PAYLOAD_SYMLINK', 'payload 含符号链接', { code: 4, markers: ['PAYLOAD_SYMLINK'] }, apply(d))
    fs.unlinkSync(p)
    fs.writeFileSync(p, b)
  }
  {
    const d = copyPkg('a16')
    const p = path.join(d, 'payload', 'root', 'build.ready', 'normalServer.js')
    fs.linkSync(p, path.join(d, 'payload', 'root', 'build.ready', 'normalServer.js.hl'))
    record('A16_PAYLOAD_HARDLINK', 'payload 含额外硬链接', { code: 4, markers: ['PAYLOAD_HARDLINK'] }, apply(d))
  }
  {
    const d = copyPkg('a17')
    const p = path.join(d, 'manifest.json')
    const b = fs.readFileSync(p)
    fs.unlinkSync(p)
    fs.symlinkSync(path.join(d, 'files.txt'), p)
    record('A17_MANIFEST_SYMLINK', '来件 manifest 为符号链接', { code: 4, markers: ['不是普通文件'] }, apply(d))
    fs.unlinkSync(p)
    fs.writeFileSync(p, b)
  }
  record('A18_ROOT_NOT_DIR', '应用器根不是目录', { code: 4, markers: ['不是普通目录'] }, apply(PKG, path.join(WORK, 'plain-file')));
  record('A19_RECEIPT_MISSING', '应用器安装回执缺失', { code: 9, markers: ['安装回执缺失'] }, apply(PKG, fakeRoot, path.join(WORK, 'no-such-receipt.json')));
  {
    const r = path.join(WORK, 'bad-receipt.json')
    fs.writeFileSync(r, JSON.stringify({ phase: 'd47f-install23', rootRealpath: '/nonexistent-elsewhere', bundleDigest: C.BUNDLE.digest, archives: 23, payloadBytes: C.BUNDLE.totalBytes, entries: C.BUNDLE.totalEntries, links: 5, escaping: 0, buildReadyDigest: C.INSTALLED_ROOT.buildReadyLayer, topLevel: C.INSTALLED_ROOT.topLevel }, null, 2) + '\n')
    record('A20_RECEIPT_ROOT', '应用器回执绑定的根与 --root 不符', { code: 9, markers: ['RECEIPT_ROOT'] }, apply(PKG, fakeRoot, r))
  }
  record('A21_RELATIVE_ROOT', '应用器根为相对路径', { code: 4, markers: ['绝对路径'] }, run(['node', applier, '--root', 'rel', '--increment', PKG, '--receipt', fakeReceipt]));
  record('A22_DOTDOT_ROOT', '应用器根含 .. 段', { code: 4, markers: ['.. 段'] }, run(['node', applier, '--root', WORK + '/a/../b', '--increment', PKG, '--receipt', fakeReceipt]));

  // —— 装配器：用法与目的地 ——
  record('S1_NO_ARGS', '装配器缺参数', { code: 2, markers: ['用法'] }, run(['node', assembler]));
  record('S2_RELATIVE', '装配器相对路径', { code: 4, markers: ['绝对路径'] }, run(['node', assembler, '--root', 'r', '--increment', PKG, '--out', 'o']));
  {
    const o = emptyOut('s3-out')
    fs.writeFileSync(path.join(o, 'old.json'), '{}\n')
    record('S3_OUT_NOT_EMPTY', '装配器目的地非空', { code: 9, markers: ['拒绝覆盖'] }, run(['node', assembler, '--root', fakeRoot, '--increment', PKG, '--out', o]))
  }
  record('S4_ROOT_MISSING', '装配器根不存在', { code: 4, markers: ['不存在'] }, run(['node', assembler, '--root', WORK + '/no-such-root', '--increment', PKG, '--out', emptyOut('s4')]));
  record('S5_ROOT_TOPLEVEL', '装配器根顶层条目集不符', { code: 4, markers: ['根顶层条目集'] }, run(['node', assembler, '--root', emptyRoot, '--increment', PKG, '--out', emptyOut('s5')]));
} else {
  if (!opt.root || !opt.receipt) { console.error('REFUSE: --mode post 需要 --root 与 --receipt'); process.exit(2) }
  const ROOT = opt.root, RECEIPT = opt.receipt
  const apply = () => run(['node', applier, '--root', ROOT, '--increment', PKG, '--receipt', RECEIPT])
  const payloadOf = (rel) => fs.readFileSync(path.join(PKG, 'payload', 'root', rel))
  const abs = (rel) => path.join(ROOT, rel)
  const verify = () => {
    const g = layerDigest(path.join(ROOT, 'build.ready'))
    const src = sha(fs.readFileSync(abs(C.SOURCE.path)))
    const rows = sha(fs.readFileSync(abs(C.LEDGER.path)))
    const top = fs.readdirSync(ROOT).sort()
    return g.digest === C.LAYERS.cFrozen && src === C.SOURCE.after.sha256 && rows === C.LEDGER.after.sha256 && JSON.stringify(top) === JSON.stringify(C.INSTALLED_ROOT.topLevel)
  }
  if (!verify()) { console.error('REFUSE: 负例开始前根不处于冻结状态'); process.exit(9) }

  const T1 = 'build.ready/normalServer.js'
  const T2 = 'build.ready/phase-read-manifest.json'
  const ANC = 'build.ready/services/review'

  // 1) 软链替换
  {
    const p = abs(T1), bak = p + '.d47f-bak'
    fs.renameSync(p, bak)
    fs.symlinkSync(abs('build.ready/normalServer.js.map'), p)
    record('R1_TARGET_SYMLINK', '前置目标被替换为符号链接', { code: 4, markers: ['PRE_TARGET_SYMLINK'] }, apply())
    fs.unlinkSync(p); fs.renameSync(bak, p)
  }
  // 2) 目录/文件替换
  {
    const p = abs(T1), bak = p + '.d47f-bak'
    fs.renameSync(p, bak)
    fs.mkdirSync(p)
    record('R2_TARGET_DIR', '前置目标被替换为目录', { code: 4, markers: ['PRE_TARGET_NOT_FILE'] }, apply())
    fs.rmdirSync(p); fs.renameSync(bak, p)
  }
  // 3) 硬链替换
  {
    const p = abs(T1), hl = p + '.d47f-hl'
    fs.linkSync(p, hl)
    record('R3_TARGET_HARDLINK', '前置目标存在额外硬链接', { code: 4, markers: ['PRE_TARGET_HARDLINK'] }, apply())
    fs.unlinkSync(hl)
  }
  // 4) 混版（旧字节不符）
  {
    const p = abs(T1), orig = fs.readFileSync(p)
    fs.writeFileSync(p, Buffer.concat([orig, Buffer.from('\n')]))
    record('R4_PRE_BYTES', '前置旧字节与合同不符（混版）', { code: 4, markers: ['PRE_BYTES'] }, apply())
    fs.writeFileSync(p, orig)
  }
  // 5) 新增目标已被占用
  {
    const p = abs(T2)
    fs.writeFileSync(p, 'occupied\n')
    record('R5_NEW_TARGET_EXISTS', '声明为新增的目标已存在', { code: 4, markers: ['NEW_TARGET_EXISTS'] }, apply())
    fs.unlinkSync(p)
  }
  // 6) 遗留临时文件
  {
    const p = path.join(abs('build.ready'), '.d47f-apply-0')
    fs.writeFileSync(p, 'leftover\n')
    record('R6_LEFTOVER_TEMP', '目标目录存在上一轮遗留临时文件', { code: 4, markers: ['LEFTOVER_TEMP'] }, apply())
    fs.unlinkSync(p)
  }
  // 7) 祖先为符号链接
  {
    const p = abs(ANC), bak = p + '.d47f-bak'
    fs.renameSync(p, bak)
    fs.symlinkSync(bak, p)
    record('R7_ANCESTOR_SYMLINK', '目标祖先被替换为符号链接', { code: 4, markers: ['ANCESTOR_SYMLINK'] }, apply())
    fs.unlinkSync(p); fs.renameSync(bak, p)
  }
  // 8) 祖先为普通文件
  {
    const p = abs(ANC), bak = p + '.d47f-bak'
    fs.renameSync(p, bak)
    fs.writeFileSync(p, 'not-a-dir\n')
    record('R8_ANCESTOR_NOT_DIR', '目标祖先被替换为普通文件', { code: 4, markers: ['ANCESTOR_NOT_DIR'] }, apply())
    fs.unlinkSync(p); fs.renameSync(bak, p)
  }
  // 9) 整层前置摘要
  {
    const p = path.join(abs('build.ready'), 'd47f-extra-probe.js')
    fs.writeFileSync(p, 'extra\n')
    record('R9_PRE_LAYER', '整层前置摘要与合同不符', { code: 4, markers: ['PRE_LAYER'] }, apply())
    fs.unlinkSync(p)
  }
  // 10) 顶层条目集
  {
    const p = path.join(ROOT, 'd47f-extra-top')
    fs.writeFileSync(p, 'extra\n')
    record('R10_ROOT_TOPLEVEL', '根顶层条目集与合同不符', { code: 4, markers: ['ROOT_TOPLEVEL'] }, apply())
    fs.unlinkSync(p)
  }
  // 11) 回执绑定
  {
    const r = path.join(WORK, 'post-bad-receipt.json')
    const doc = JSON.parse(fs.readFileSync(RECEIPT, 'utf8'))
    doc.buildReadyDigest = 'f'.repeat(64)
    fs.writeFileSync(r, JSON.stringify(doc, null, 2) + '\n')
    record('R11_RECEIPT_LAYER', '回执 build.ready 层摘要不符', { code: 9, markers: ['RECEIPT_LAYER'] }, run(['node', applier, '--root', ROOT, '--increment', PKG, '--receipt', r]))
  }
  // 12) 全部前置通过后仍不得写：正例复核（此时根必须已是冻结态，写入不应发生）
  {
    const before = sha(fs.readFileSync(abs(T1)))
    const got = apply()
    const after = sha(fs.readFileSync(abs(T1)))
    record('R12_NOOP_ON_FROZEN', '根已处于冻结态时应用器必须拒绝（前置旧字节不符）', { code: 4, markers: ['PRE_BYTES'] }, got)
    if (before !== after) { failed += 1; console.log('NEG_FAIL R12 目标字节被改动') }
  }

  if (!verify()) {
    failed += 1
    console.log('NEG_FAIL POST_RESTORE 负例结束后根未回到冻结状态')
    results.push({ id: 'POST_RESTORE', desc: '负例结束后根必须回到冻结状态', ok: false })
  } else {
    results.push({ id: 'POST_RESTORE', desc: '负例结束后根回到冻结状态', ok: true })
    console.log('NEG_OK   POST_RESTORE :: 根完整复原')
  }
}

const doc = { phase: 'd47f-negatives', mode: MODE, ok: failed === 0, cases: results.length, failed, results }
fs.writeFileSync(OUTFILE, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify({ phase: doc.phase, mode: MODE, ok: doc.ok, cases: doc.cases, failed }))
process.exit(failed === 0 ? 0 : 1)
