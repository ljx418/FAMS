// installed-probes.mjs —— P10 装后集成探针生成器（纯函数；只用内置模块，不写文件、不联网、不碰库）。
//
// withProbes({ shell, fixtures }) 返回 { shell, runner }：
//   shell 是 P9 生成的 source-rebuild.sh 接上四例装后集成；runner 由 L0 独立 stage 到
//   $stage/installed-probes.mjs，shell 只做不可覆盖检查、核对生成时摘要后 cp，不做重定向。
// 九件脱敏 TS 只把 ../src/ 改成 ../dist/；四例各自的私有目录在 chroot 外 /tmp/probe-<id>
// 用 mkdir（不能 -p）建好后 bind 到 $r/work/C，全程只有 P9 原有的那一次 tmpfs。
// 真实隔离执行与验收由 L0 负责；本文件只生成文本，不执行壳、不挂载、不跑业务。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const sha = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
const meta = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const count = (text, needle) => text.split(needle).length - 1
const SRC = '../src/'
const DIST = '../dist/'
const FREE = 24 * 1024 * 1024

// 九件名称、前像摘要、../src/ 引用计数、已存 ../dist/ 计数与变换后摘要，全部固定在模块里。
export const pinned = Object.freeze({
  pinsFile: '1128cf9fbf489b8d1e501b6ae0d16ab99efd4e0bde5caabd36807f963a9e7398',
  packageJson: '429cc5a88d39e8ce116ed8bf7bc25d1e4f7f6183e89bb113bd7c3364b543f521',
  contractFile: 'eceba89fb86a9b8ee08f428d6f5cc15848e1bbd2fd28a685e1798718fe6fed5e',
  files: Object.freeze({
    'r6boundPosition.test.ts': Object.freeze({ source: '584c87d120e88caae38e04c82522c26436c0f24cd7764b7fe22b734922a6a9e2', loads: 16, compiled: 'e154e73090c88fa4ca95e4ea48db823dadcebe8b086c931cc393fa825f4ad8ce', dist: 0 }),
    'r4positionFixture.ts': Object.freeze({ source: '49d632439fb35b46b77328af41ad8bab7233991a7323ba0c3006a129baadf9b4', loads: 4, compiled: '4fa91bf764bf2f0ac7bccaf0002c9165417164c6737528f98c888c410b9653ae', dist: 0 }),
    'r6positionProofSources.ts': Object.freeze({ source: 'c7a51511825872d35654fcccf94675f4c812188f90e145fff6a890b9f891944d', loads: 2, compiled: '91533cdddb1cfa98cdb722f2ec250484dc461d3f607fd70a0639abb28288bd90', dist: 0 }),
    'r6researchBuild.test.ts': Object.freeze({ source: '8a29caa263396a6736af55e7cda42b3be5486c25b79257d34ba56b6d673e64e2', loads: 0, compiled: '8a29caa263396a6736af55e7cda42b3be5486c25b79257d34ba56b6d673e64e2', dist: 0 }),
    'r6researchSuite.ts': Object.freeze({ source: 'f9ab7b335b7d0bf99731a7c0caa66a017cb66c4c2166df8a02de9b30b1520b92', loads: 1, compiled: '3f04b120223883f2133f1169a7ec4254683b10ef5b9390f7e493aea105036ed8', dist: 0 }),
    'r6positionDb.ts': Object.freeze({ source: '91cec3d712e79fdf7155a137f590006fd8fac7ebf62f1f9cb3fa72a4aa0452aa', loads: 2, compiled: '4f174dc79a19702d41f05867438031bb726c5f0dd83671a1038d3fa1a7ca615a', dist: 0 }),
    'r4volFixture.ts': Object.freeze({ source: '62531eebb328f0a5ea7bad330e7983c4c58ee289f4328c310636bbb3ee4afc52', loads: 6, compiled: '91da76a661400093343df834420ea42079b10c407d2b10f0ee2d076fc35a21fc', dist: 0 }),
    'r6joinedVol.test.ts': Object.freeze({ source: 'b13b8f8cd975e9a0fb29df7fea9b2c792c450be3fd90cd55967334c99e8dfb89', loads: 0, compiled: 'b13b8f8cd975e9a0fb29df7fea9b2c792c450be3fd90cd55967334c99e8dfb89', dist: 10 }),
    'r6alipayAnalysis.test.ts': Object.freeze({ source: 'cc6dee47bc9b86fcd6bfe6a0c064b281ec02f58aafc9d0f5a3f19d692e7954ac', loads: 5, compiled: '6e4608d3de6ea63db6c7affb0f8361f24726169e7056a85be2b1d1884e83056b', dist: 0 }),
  }),
  // expect 是该例 TAP 的 tests 与 pass 固定值。
  cases: Object.freeze({
    359: Object.freeze({ main: 'r6joinedVol.test.ts', fixtures: Object.freeze(['r4volFixture.ts']), expect: 1 }),
    658: Object.freeze({ main: 'r6alipayAnalysis.test.ts', fixtures: Object.freeze(['r6positionDb.ts']), expect: 1 }),
    458: Object.freeze({ main: 'r6boundPosition.test.ts', fixtures: Object.freeze(['r6positionDb.ts', 'r4positionFixture.ts', 'r6positionProofSources.ts']), expect: 1 }),
    '073': Object.freeze({ main: 'r6researchBuild.test.ts', fixtures: Object.freeze(['r6researchSuite.ts']), expect: 8 }),
  }),
  order: Object.freeze(['359', '658', '458', '073']),
})

const CHROOT = 'exec /usr/sbin/chroot "$r" bash -euo pipefail -c \''
const KEEP = [
  'exec env -i PATH=/usr/bin:/bin LANG=C timeout 314 unshare -Urnm --fork --pid --kill-child',
  'mount -t tmpfs -o size=256m tmpfs /tmp',
  'bind "$deps/node_modules" C/backend/node_modules',
  'export DATABASE_URL=file:/work/C/test.db FAMS_SQLITE_DATABASE_PATH=/work/C/test.db HOME=/tmp',
]
const P9_BUILD = 'timeout 135 node --max-old-space-size=2600 /work/assignment-build.mjs'
const P9_ASSEMBLE = 'node /work/source-assemble.mjs'
const STAGE_COPY = 'cp "$stage/installed-probes.mjs" "$r/work/installed-probes.mjs"'

const once = (text, anchor, label) => assert.equal(text.split(anchor).length, 2, '锚点: ' + label)

const runnerText = (files, cases) => [
  '// installed-probes.mjs —— 装后集成探针（由 withProbes 生成，由 L0 stage 到 /work/installed-probes.mjs）。',
  "import assert from 'node:assert/strict'",
  "import fs from 'node:fs'",
  "import os from 'node:os'",
  "import path from 'node:path'",
  "import { createHash } from 'node:crypto'",
  '',
  'const sha = bytes => createHash(\'sha256\').update(bytes).digest(\'hex\')',
  'const FILES = ' + JSON.stringify(files),
  'const CASES = ' + JSON.stringify(cases),
  '',
  'const mode = process.argv[2]',
  "assert.equal(process.argv.length, 3, 'argv')",
  "assert.equal(process.argv[1], '/work/installed-probes.mjs', 'argv')",
  '',
  "if (mode === 'verify') {",
  "  const root = '/work/kit/'",
  "  const contractBytes = fs.readFileSync('/work/scope-contract.json')",
  "  assert.equal(sha(contractBytes), '" + pinned.contractFile + "', 'scope-contract 摘要')",
  '  const slots = JSON.parse(contractBytes.toString(\'utf8\')).slots',
  '  const actual = []',
  "  for (const role of ['N', 'C', 'R']) {",
  '    const dir = root + role',
  '    const entries = []',
  '    let kib4 = 0',
  '    for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {',
  '      if (entry.isDirectory()) continue',
  '      const name = path.join(entry.parentPath, entry.name)',
  '      const stat = fs.lstatSync(name)',
  '      assert(entry.isFile() && stat.nlink === 1 && stat.dev === fs.statSync(root).dev, name)',
  '      entries.push([path.relative(dir, name), sha(fs.readFileSync(name)), stat.size])',
  '      kib4 += stat.blocks / 2',
  '    }',
  '    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))',
  '    const slot = { files: entries.length, hash: sha(JSON.stringify(entries)), kib4 }',
  "    assert.deepEqual(slot, slots[role], role + ' slot ' + JSON.stringify(slot))",
  '    actual.push({ role, ...slot })',
  '  }',
  "  console.log('E48_PROBE_VERIFY ' + JSON.stringify({ contract: sha(contractBytes), slots: actual }))",
  '} else {',
  '  const plan = CASES[mode]',
  "  assert.ok(plan, 'case: ' + mode)",
  "  assert.equal(process.cwd(), '/work/C/backend')",
  "  assert.equal(fs.existsSync('/work/C/test.db'), false)",
  "  assert.equal(fs.existsSync('/work/C/backend/src'), false)",
  "  assert.equal(fs.existsSync('/work/N/backend/src'), false)",
  "  const stat = fs.statfsSync('/work/C')",
  '  assert.equal(stat.type, 0x01021994)',
  '  const free = stat.bavail * stat.bsize',
  '  assert(free > ' + FREE + ', \'原 tmpfs 剩余不足\')',
  "  const dev = fs.statSync('/work/C').dev",
  "  assert.equal(dev, fs.statSync('/work/kit').dev, '设备不一致')",
  '  assert.deepEqual(Object.keys(os.networkInterfaces()), [])',
  '  for (const name of [plan.main, ...plan.fixtures]) {',
  "    const target = path.join('tests', name)",
  '    assert.equal(fs.existsSync(target), false, target)',
  "    fs.writeFileSync(target, Buffer.from(FILES[name], 'utf8'), { mode: 0o400, flag: 'wx' })",
  '  }',
  "  console.log('E48_PROBE_READY ' + JSON.stringify({ case: mode, main: plan.main, fixtures: plan.fixtures, dev, free }))",
  '}',
  '',
].join('\n')

const caseBlock = ([id, plan]) => [
  'probe_setup /tmp/probe-' + id,
  'echo E48_PROBE_BEGIN ' + id,
  'timeout 35 /usr/sbin/chroot "$r" bash -euo pipefail -c \'cd /work/C/backend && /usr/bin/node /work/installed-probes.mjs ' + id +
    ' && /usr/bin/node --import tsx --test tests/' + plan.main + '\' 2>&1 | tee "$r/work/C/probe-' + id + '.tap"',
  'grep -Eq \'^# fail 0$\' "$r/work/C/probe-' + id + '.tap"',
  'grep -Eq \'^# skipped 0$\' "$r/work/C/probe-' + id + '.tap"',
  'grep -Eq \'^# cancelled 0$\' "$r/work/C/probe-' + id + '.tap"',
  'grep -Eq \'^# todo 0$\' "$r/work/C/probe-' + id + '.tap"',
  'grep -Eq \'^# tests ' + plan.expect + '$\' "$r/work/C/probe-' + id + '.tap"',
  'grep -Eq \'^# pass ' + plan.expect + '$\' "$r/work/C/probe-' + id + '.tap"',
  'echo E48_PROBE_END ' + id,
].join('\n')

const shellTail = runnerSha => [
  'export FAMS_DAILY_REVIEW_LLM_ENABLED=false TSX_DISABLE_CACHE=1',
  'roots=("$r"/tmp/k11-kit-??????/restored)',
  '[[ ${#roots[@]} == 1 && -d ${roots[0]} ]]',
  'root=${roots[0]}',
  'pkg=$root/C/backend/package.json',
  '[[ $(sha256sum "$pkg" | cut -c1-64) == ' + pinned.packageJson + ' ]]',
  'mkdir -p "$r/work/N/backend"',
  '[[ ! -e "$r/work/N/backend/package.json" ]]',
  'cp "$pkg" "$r/work/N/backend/package.json"',
  'chmod 0400 "$r/work/N/backend/package.json"',
  'bind "$r/work/kit/N/backend/dist" N/backend/dist',
  'ln -s /work/C/backend/node_modules "$r/work/N/backend/node_modules"',
  '[[ -f "$stage/installed-probes.mjs" ]]',
  '[[ $(sha256sum "$stage/installed-probes.mjs" | cut -c1-64) == ' + runnerSha + ' ]]',
  '[[ ! -e "$r/work/installed-probes.mjs" ]]',
  STAGE_COPY,
  'probe_setup() {',
  '  dir=$1',
  '  mkdir "$dir"',
  '  mount --bind "$dir" "$r/work/C"',
  '  mkdir -p "$r/work/C/backend/tests"',
  '  bind "$r/work/kit/C/backend/dist" C/backend/dist',
  '  bind "$deps/node_modules" C/backend/node_modules',
  '  bind "$root/C/backend/config" C/backend/config',
  '  [[ ! -e "$r/work/C/backend/package.json" ]]',
  '  cp "$pkg" "$r/work/C/backend/package.json"',
  '  chmod 0400 "$r/work/C/backend/package.json"',
  '}',
  pinned.order.map(id => caseBlock([id, pinned.cases[id]])).join('\n'),
  'echo E48_PROBE_VERIFY_BEGIN',
  'timeout 35 /usr/sbin/chroot "$r" bash -euo pipefail -c \'cd /work && /usr/bin/node /work/installed-probes.mjs verify\'',
  'echo E48_PROBE_VERIFY_END',
  '',
].join('\n')

export function withProbes(input) {
  assert(meta(input), '输入必须是对象')
  const { shell, fixtures } = input
  assert.equal(typeof shell, 'string', 'shell 必须是字符串')
  assert(meta(fixtures), 'fixtures 必须是对象')

  const names = Object.keys(fixtures)
  assert.deepEqual([...names].sort(), Object.keys(pinned.files).sort(), '夹具名称不符')
  const transformed = {}
  for (const [name, pin] of Object.entries(pinned.files)) {
    const text = fixtures[name]
    assert.equal(typeof text, 'string', '夹具必须是字符串: ' + name)
    assert.equal(sha(text), pin.source, '夹具前像: ' + name)
    assert.equal(count(text, SRC), pin.loads, '引用计数: ' + name)
    assert.equal(count(text, DIST), pin.dist, 'dist 计数: ' + name)
    const next = text.split(SRC).join(DIST)
    assert.equal(count(next, SRC), 0, '残留 src: ' + name)
    assert.equal(sha(next), pin.compiled, '夹具后像: ' + name)
    transformed[name] = next
  }
  assert.deepEqual([...pinned.order].sort(), Object.keys(pinned.cases).sort(), '例序与用例不符')
  const used = new Set()
  for (const id of pinned.order) {
    const plan = pinned.cases[id]
    const list = [plan.main, ...plan.fixtures]
    assert.equal(new Set(list).size, list.length, '重复夹具: ' + id)
    assert.ok(Number.isSafeInteger(plan.expect) && plan.expect > 0, '固定计数: ' + id)
    for (const name of list) {
      assert.ok(pinned.files[name], '未知夹具: ' + name)
      used.add(name)
    }
  }
  assert.equal(used.size, Object.keys(pinned.files).length, '夹具未被引用')

  for (const keep of KEEP) once(shell, keep, keep.slice(0, 24))
  assert.equal(shell.includes(P9_ASSEMBLE), false, 'shell 不是 P9 生成结果')
  once(shell, P9_BUILD, 'P9 构建命令')
  assert.equal(count(shell, 'mount -t tmpfs'), 1, '原 tmpfs 数量异常')
  const parts = shell.split(CHROOT)
  assert.equal(parts.length, 2, '锚点: chroot')
  const body = parts[1]
  assert.equal(count(body, "'"), 1, 'chroot 体内出现单引号')
  assert.ok(body.endsWith("'\n"), 'chroot 未以单引号收尾')

  const cases = Object.fromEntries(pinned.order.map(id => [id, { main: pinned.cases[id].main, fixtures: [...pinned.cases[id].fixtures] }]))
  const runner = runnerText(transformed, cases)
  const runnerSha = sha(runner)
  const nextShell = parts[0] + CHROOT.replace('exec ', '') + body + shellTail(runnerSha)
  assert.equal(count(nextShell, 'mount -t tmpfs'), 1, '不得新增 tmpfs')
  assert.equal(nextShell.includes('cat >'), false, '禁止重定向写入')
  once(nextShell, STAGE_COPY, 'runner 复制')
  return { shell: nextShell, runner }
}
