// install48.mjs —— P9 隔离安装接线生成器（纯函数；复用已核对的五件变更，不写文件、不联网、不碰库）。
//
// installation({ build, assemble, shell, contract }) 返回接线后的 { build, assemble, shell }：
//   assemble 包成同步导出 install(outputs, changed)；build 在全部断言之后调用它；
//   shell 去掉原独立装配命令，只留 timeout 135 跑 build。
// 五件 C 后像由真实 outputs 直接 wx 写入原本为空的 /work/kit/C，其余逐件仍走原产物；
// 底账先验旧摘要、恰改五行、验整个新摘要，不改原 ledger，不落第二份大文件。
// 真实 prior、真实装配与三段验收由 L0 执行；本文件只生成文本，不放宽任何守卫。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { changes as CHANGES } from './candidate48.mjs'
import { contract60, contract84, digest, digest84, replaceHtmlMaps } from './candidate60.mjs'

const sha = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
const meta = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const size = value => Number.isSafeInteger(value) && value >= 0
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

// 预批准的前/后哈希与三件输入前像，全部固定在生成器里，不取 caller。
export const pinned = Object.freeze({
  scope: 'K11L-R + C48',
  oldLedger: 'fa5d3fee62e592750c0f06afe4b346a96f45854e6cf047334c6e8fac1c18480d',
  newLedger: 'd1100bdb3a3caec5b9b3bc2b33d5b8d1b7abc611dfbf0968ac1cb1100e564fe4',
  ledgerBytes: 1114787,
  ledgerRows: 3127,
  contractFile: 'eceba89fb86a9b8ee08f428d6f5cc15848e1bbd2fd28a685e1798718fe6fed5e',
  changes: CHANGES,
  inputs: Object.freeze({
    build: '10622b516ff825eacbac651903a86a9a864a736c5e8c198c5b222fab236f8502',
    assemble: '2b1e3260137f8bc22dd8cca6d97162fc456de88e5ba6a50b551f4a833c9573e3',
    shell: '4152552729e8c0766e493fa989d2a6236c80f68c3c1dda71b2cb851c1013e0a6',
  }),
})

export const anchors = Object.freeze({
  buildImport: "import * as conflict from './analysis-conflict.mjs'\n",
  buildTail: '    diskUntouched: true,\n  }))\n}',
  buildMain: 'if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()',
  assembleImport: "import {createHash} from 'node:crypto'\n",
  assembleSlotsRows: "const slots=JSON.parse(read('/work/scope-contract.json','5c9f8e6d7e7498df0e695394872dfc6f0619bd32750d8ca540f2b3d1993ceb1d'))\nconst rows=JSON.parse(read(root+'ledger.json',slots.contract.rows.sha256))",
  assembleBranch: [
    "      if (role==='C') {",
    '        if (C) {',
    "          const source=name.startsWith('frontend/')?built+'/web/ui6/Cguard':built+'/C'",
    "          if (name.startsWith('frontend/')) {",
    "            const target=dir+'/frontend'",
    "            copy(source,target,name.slice('frontend/'.length),C)",
    '          } else copy(source,dir,name,C)',
    "        } else if (asset && N) copy(root+'N',dir,name,N)",
  ].join('\n'),
  shellAssemble: 'node /work/source-assemble.mjs\n',
  shellBuild: 'timeout 135 node --max-old-space-size=2600 /work/assignment-build.mjs',
  shellCopy: 'cp "$stage"/{source-assemble.mjs,scope-contract.json,assignment-build.mjs,analysis-conflict.mjs} "$r/work/"',
})

const WRAP = '\nexport function install(outputs, changed) {\n'
const BUILD_IMPORT = "import { install } from './source-assemble.mjs'\n"
const BUILD_CALL = '    diskUntouched: true,\n  }))\n  install(outputs, changed)\n}'

const ledgerBlock = (pinned, typed, flips = []) => [
  "const slots=JSON.parse(read('/work/scope-contract.json','" + pinned.contractFile + "'))",
  "assert.equal(slots.scope,'" + pinned.scope + "')",
  "assert.equal(slots.ledgerBefore,'" + pinned.oldLedger + "')",
  "assert.equal(slots.contract.rows.sha256,'" + pinned.newLedger + "')",
  'const pinned=new Map(' + JSON.stringify(pinned.changes) + ".map(change=>['backend/dist/'+change.name,change]))",
  'assert.equal(pinned.size,' + pinned.changes.length + ')',
  'assert(Array.isArray(changed)&&changed.length===pinned.size)',
  'const seen=new Set()',
  'for (const row of changed) {',
  "  const change=pinned.get('backend/dist/'+row.name)",
  "  assert.ok(change,'错行: '+row.name)",
  "  assert(!seen.has(row.name),'重复: '+row.name)",
  '  seen.add(row.name)',
  "  assert.deepEqual(row.before,change.before,'变更前像: '+row.name)",
  "  assert.deepEqual(row.after,change.after,'变更后像: '+row.name)",
  '}',
  "const ledgerBytes=read(root+'ledger.json','" + pinned.oldLedger + "')",
  'assert.equal(ledgerBytes.length,' + (pinned.beforeBytes ?? pinned.ledgerBytes) + ')',
  'const rows=JSON.parse(ledgerBytes)',
  'assert.equal(rows.length,' + pinned.ledgerRows + ')',
  'let rewritten=0',
  'for (const row of rows) {',
  '  const change=pinned.get(row.path)',
  '  if (!change) continue',
  "  assert.deepEqual(row.C,change.before,'底账前像: '+row.path)",
  "  row.C=Object.fromEntries(Object.keys(row.C).map(key=>[key,key==='sha256'?change.after.sha256:key==='bytes'?change.after.bytes:row.C[key]]))",
  '  rewritten+=1',
  '}',
  ...(typed ? ["assert.equal(rewritten,pinned.size,'候选差分行数')", replaceHtmlMaps.toString(), 'replaceHtmlMaps(rows)']
    : ["assert.equal(rewritten,pinned.size,'恰改五行')"]),
  ...flips.flatMap(fn => [fn.toString(), fn.name + '(rows)']),
  'const nextLedger=Buffer.from(JSON.stringify(rows))',
  "assert.equal(sha(nextLedger),'" + pinned.newLedger + "')",
  'assert.equal(nextLedger.length,' + pinned.ledgerBytes + ')',
  'let writes=0',
].join('\n')

const BRANCH_NEXT = [
  "      if (role==='C') {",
  '        if (C) {',
  '          const hit=pinned.get(name)',
  '          if (hit) {',
  '            const bytes=outputs.get(hit.name)',
  "            assert.ok(bytes,'缺少实际输出: '+hit.name)",
  "            assert.equal(sha(bytes),hit.after.sha256,'实际输出与 after 不符: '+hit.name)",
  "            assert.equal(bytes.length,hit.after.bytes,'实际输出尺寸不符: '+hit.name)",
  "            fs.mkdirSync(path.dirname(dir+'/'+name),{recursive:true})",
  "            fs.writeFileSync(dir+'/'+name,bytes,{mode:0o400,flag:'wx'})",
  '            writes+=1',
  "          } else if (name.startsWith('frontend/')) {",
  "            const source=built+'/web/ui6/Cguard'",
  "            const target=dir+'/frontend'",
  "            copy(source,target,name.slice('frontend/'.length),C)",
  "          } else copy(built+'/C',dir,name,C)",
  "        } else if (asset && N) copy(root+'N',dir,name,N)",
].join('\n')

const tail = pinned => [
  '',
  "assert.equal(writes,pinned.size,'候选写入数')",
  "console.log('E48_CANDIDATE_INSTALLED '+JSON.stringify({scope:'" + pinned.scope + "',ledger:'" + pinned.newLedger + "',files:[...pinned.keys()].sort(),writes}))",
  '}',
  '',
].join('\n')

function checkContract(contract, pinned) {
  assert(meta(contract), '坏合同')
  assert.equal(contract.scope, pinned.scope, '坏合同')
  assert.equal(contract.ledgerBefore, pinned.oldLedger, '坏合同')
  const inner = contract.contract
  assert(meta(inner) && meta(inner.rows), '坏合同')
  assert.equal(inner.rows.sha256, pinned.newLedger, '坏合同')
  assert.equal(inner.rows.bytes, pinned.ledgerBytes, '坏合同')
  assert.equal(inner.count, pinned.ledgerRows, '坏合同')
  assert.deepEqual(contract.changes, pinned.changes, '坏合同')
  for (const role of ['N', 'C', 'R']) {
    const layer = contract[role]
    assert(meta(layer) && size(layer.files) && size(layer.bytes) && hex(layer.digest), '坏合同: ' + role)
  }
  for (const role of ['N', 'C', 'R', 'add', 'save']) {
    const slot = meta(contract.slots) && contract.slots[role]
    assert(meta(slot) && size(slot.files) && hex(slot.hash) && size(slot.kib4), '坏合同: ' + role)
  }
  const budget = contract.budget
  assert(meta(budget) && size(budget.kib) && size(budget.consolidated) && size(budget.retained), '坏合同')
  assert(Array.isArray(budget.moves) && budget.moves.length === 3 && budget.moves.every(size), '坏合同')
  assert(meta(inner.trees) && ['N', 'C', 'R'].every(role => size(inner.trees[role])), '坏合同')
  assert(Array.isArray(inner.legs) && inner.legs.length === 3, '坏合同')
  for (const leg of inner.legs) {
    assert(meta(leg) && hex(leg.digest) && typeof leg.last === 'string', '坏合同')
    for (const key of ['actions', 'create', 'replace', 'remove', 'reuse', 'retain']) {
      assert(size(leg[key]), '坏合同: ' + key)
    }
  }
  // 整个合同必须匹配指定的封存清单原字节（2 空格缩进 + 结尾换行）。
  assert.equal(sha(JSON.stringify(contract, null, 2) + '\n'), pinned.contractFile, '坏合同')
}

const swap = (text, anchor, replacement, label) => {
  const parts = text.split(anchor)
  assert.equal(parts.length, 2, '锚点: ' + label)
  return parts[0] + replacement + parts[1]
}

const once = (text, anchor, label) => assert.equal(text.split(anchor).length, 2, '锚点: ' + label)

export function installation(input) {
  return install(input, pinned, false)
}

export function installation60(input) {
  const next = JSON.parse(contract60())
  return install(input, {
    ...pinned,
    scope: next.scope,
    newLedger: next.contract.rows.sha256,
    beforeBytes: pinned.ledgerBytes,
    ledgerBytes: next.contract.rows.bytes,
    contractFile: digest,
    changes: next.changes,
    inputs: {
      build: 'd6c78b9019e27bdd2396959f981bf43b0710fae2f6e61557364c6c923aac20c5',
      assemble: pinned.inputs.assemble,
      shell: '97830e9bd2c8b8db571666c0aae751a1ea81dfa24e19046e856ec4f1db1dfc4e',
    },
  }, true)
}

// C84 追加的一对映射翻转：与 C60 的 replaceHtmlMaps 同形，只处理 planCoordination 的 .js.map 与 .d.ts.map。
function replacePlanCoordinationMaps(rows) {
  for (const ext of ['.js.map', '.d.ts.map']) {
    const name = 'backend/dist/platform/account-context/planCoordination' + ext
    const hits = rows.filter(row => row.path === name)
    assert.equal(hits.length, 1)
    const [row] = hits
    assert.deepEqual([row.forward, row.rollback], ['equal', 'equal'])
    assert.deepEqual(row.N, row.R)
    assert(row.C && row.N && row.C.sha256 !== row.N.sha256)
    row.forward = row.rollback = 'replace'
  }
}

export function installation84(input) {
  const next = JSON.parse(contract84())
  assert.equal(next.changes.length, 21)
  return install(input, {
    ...pinned,
    scope: next.scope,
    newLedger: next.contract.rows.sha256,
    beforeBytes: pinned.ledgerBytes,
    ledgerBytes: next.contract.rows.bytes,
    contractFile: digest84,
    changes: next.changes,
    inputs: {
      build: '7f11a73ceb252cf7f3f9c64a003d25e905afd84f496cc3b5a9a35d86ffb720a8',
      assemble: pinned.inputs.assemble,
      shell: '144ed3ed98fb0b46153eda4976913348cd8d5f59d548d7c01284c07d2ca83d1d',
    },
  }, true, {
    copyAnchor: anchors.shellCopy.replace('analysis-conflict.mjs}',
      'analysis-conflict.mjs,transition-readback.mjs,stage-no-action.mjs,core-scope.mjs}'),
    flips: [replacePlanCoordinationMaps],
  })
}

function install(input, pinned, typed, options = {}) {
  const { copyAnchor, flips = [] } = options
  assert(meta(input), '输入必须是对象')
  const { build, assemble, shell, contract } = input
  for (const [name, value] of [['build', build], ['assemble', assemble], ['shell', shell]]) {
    assert.equal(typeof value, 'string', name + ' 必须是字符串')
  }
  checkContract(contract, pinned)

  assert(!/^\s*export\s/m.test(assemble), '装配脚本已含导出')
  assert(!assemble.includes('E48_CANDIDATE_INSTALLED'), '装配脚本已含候选安装记录')
  let nextAssemble = swap(assemble, anchors.assembleImport, anchors.assembleImport + WRAP, '装配导入')
  nextAssemble = swap(nextAssemble, anchors.assembleSlotsRows, ledgerBlock(pinned, typed, flips), '合同与底账读取')
  nextAssemble = swap(nextAssemble, anchors.assembleBranch, BRANCH_NEXT, 'C 逐件安装分支')
  nextAssemble += tail(pinned)

  let nextBuild = swap(build, anchors.buildImport, anchors.buildImport + BUILD_IMPORT, '构建导入')
  const call = typed ? BUILD_CALL.replace('outputs, changed)', 'outputs, changed.concat(added))') : BUILD_CALL
  nextBuild = swap(nextBuild, anchors.buildTail, call, '构建收尾')
  once(nextBuild, 'const outputs = new Map()', 'outputs')
  once(nextBuild, typed ? 'const changed = [], added = []' : 'const changed = []', 'changed')
  once(nextBuild, anchors.buildMain, '主程序身份')

  const nextShell = swap(shell, anchors.shellAssemble, '', '独立装配命令')
  once(nextShell, anchors.shellBuild, '构建命令')
  const copy = copyAnchor ?? (typed ? anchors.shellCopy.replace('analysis-conflict.mjs}', 'analysis-conflict.mjs,transition-readback.mjs}') : anchors.shellCopy)
  once(nextShell, copy, '脚本拷贝')

  for (const [name, text] of [['build', build], ['assemble', assemble], ['shell', shell]]) {
    assert.equal(sha(text), pinned.inputs[name], '输入前像: ' + name)
  }
  return { build: nextBuild, assemble: nextAssemble, shell: nextShell }
}
