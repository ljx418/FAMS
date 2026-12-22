// install84.test.mjs —— P23 验收测试（node:test ESM）。
// 用法：总控在真实输入下调用一次 registerTests({ build, assemble, shell, contract })，再跑 node --test。
// 本模块顶层不读任何外部文件、不调用 registerTests、不 eval、不执行生成的脚本；
// 生成文本只做字符串断言，真实底账写入与三段实跑由总控完成，不用伪成功代替安装。
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { sha } from '../integration/plan.mjs'
import { coreBuildTools } from './core-tools.mjs'
import { contract84 } from './candidate60.mjs'
import assert from 'node:assert/strict'
import { installation84 } from './install48.mjs'

const SCOPE = 'K11L-R + C84'
const OLD_LEDGER = 'fa5d3fee62e592750c0f06afe4b346a96f45854e6cf047334c6e8fac1c18480d'
const NEW_LEDGER = 'c59e6567386945f61072dbaa8b20c1a85b815142d664af2e247d78e8a7f15966'
const CONTRACT_FILE = 'e3f8f49ddb1ea9d9a05a4005384df305e5c502e69de3cfe5985111c07e164042'
const BEFORE_BYTES = 1114787
const LEDGER_BYTES = 1114804
const LEDGER_ROWS = 3127
const CHANGE_COUNT = 21

const BUILD_IMPORT_ANCHOR = "import * as conflict from './analysis-conflict.mjs'\n"
const BUILD_IMPORT_ADDED = "import { install } from './source-assemble.mjs'\n"
const BUILD_TAIL_ANCHOR = '    diskUntouched: true,\n  }))\n}'
const BUILD_TAIL_NEXT = '    diskUntouched: true,\n  }))\n  install(outputs, changed.concat(added))\n}'
const BUILD_MAIN = 'if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()'

const ASSEMBLE_IMPORT_ANCHOR = "import {createHash} from 'node:crypto'\n"
const ASSEMBLE_WRAP = '\nexport function install(outputs, changed) {\n'
const ASSEMBLE_SLOTS_ANCHOR = "const slots=JSON.parse(read('/work/scope-contract.json','5c9f8e6d7e7498df0e695394872dfc6f0619bd32750d8ca540f2b3d1993ceb1d'))\nconst rows=JSON.parse(read(root+'ledger.json',slots.contract.rows.sha256))"
const ASSEMBLE_BRANCH_ANCHOR = [
  "      if (role==='C') {",
  '        if (C) {',
  "          const source=name.startsWith('frontend/')?built+'/web/ui6/Cguard':built+'/C'",
  "          if (name.startsWith('frontend/')) {",
  "            const target=dir+'/frontend'",
  "            copy(source,target,name.slice('frontend/'.length),C)",
  "          } else copy(source,dir,name,C)",
  "        } else if (asset && N) copy(root+'N',dir,name,N)",
].join('\n')
const ASSEMBLE_TAIL = [
  '',
  "assert.equal(writes,pinned.size,'候选写入数')",
  "console.log('E48_CANDIDATE_INSTALLED '+JSON.stringify({scope:'" + SCOPE + "',ledger:'" + NEW_LEDGER + "',files:[...pinned.keys()].sort(),writes}))",
  '}',
  '',
].join('\n')

const SHELL_ASSEMBLE_ANCHOR = 'node /work/source-assemble.mjs\n'
const SHELL_BUILD_ANCHOR = 'timeout 135 node --max-old-space-size=2600 /work/assignment-build.mjs'
const SHELL_COPY_84 = 'cp "$stage"/{source-assemble.mjs,scope-contract.json,assignment-build.mjs,analysis-conflict.mjs,transition-readback.mjs,stage-no-action.mjs,core-scope.mjs} "$r/work/"'

const count = (text, anchor) => text.split(anchor).length - 1
const rejected = (fn, label) => assert.throws(fn, { name: 'AssertionError' }, '应拒绝: ' + label)

export function registerTests(input) {
  assert.ok(input && typeof input === 'object' && !Array.isArray(input), 'registerTests 需要 { build, assemble, shell, contract }')
  const { build, assemble, shell, contract } = input
  for (const [name, value] of [['build', build], ['assemble', assemble], ['shell', shell]]) {
    assert.equal(typeof value, 'string', 'registerTests 需要真实文本: ' + name)
  }
  assert.ok(contract && typeof contract === 'object' && !Array.isArray(contract), 'registerTests 需要真实合同对象')
  assert.ok(Array.isArray(contract.changes), 'registerTests 需要合同里的 changes')

  const good = { build, assemble, shell, contract }
  const contractCopy = JSON.parse(JSON.stringify(contract))

  const assembleSegments = () => {
    const s1 = assemble.split(ASSEMBLE_IMPORT_ANCHOR)
    assert.equal(s1.length, 2, '装配导入锚点应恰好一次')
    const s2 = s1[1].split(ASSEMBLE_SLOTS_ANCHOR)
    assert.equal(s2.length, 2, '合同与底账读取锚点应恰好一次')
    const s3 = s2[1].split(ASSEMBLE_BRANCH_ANCHOR)
    assert.equal(s3.length, 2, 'C 分支锚点应恰好一次')
    return [s1[0], s2[0], s3[0], s3[1]]
  }

  const titles = []
  const add = (title, fn) => {
    titles.push(title)
    test(title, fn)
  }

  add('P23 正常生成：三段产出且 C84 口径钉死', () => {
    const out = installation84(good)
    assert.deepEqual(Object.keys(out).sort(), ['assemble', 'build', 'shell'])
    for (const key of ['build', 'assemble', 'shell']) {
      assert.equal(typeof out[key], 'string', key + ' 应为字符串')
    }

    const text = out.assemble
    assert.ok(text.includes('export function install(outputs, changed) {'), '装配脚本包成同步导出')
    assert.ok(text.includes("const slots=JSON.parse(read('/work/scope-contract.json','" + CONTRACT_FILE + "'))"), '合同按钉死的封存摘要读取')
    assert.ok(text.includes("assert.equal(slots.scope,'" + SCOPE + "')"), 'scope 钉死')
    assert.ok(text.includes("assert.equal(slots.ledgerBefore,'" + OLD_LEDGER + "')"), '旧底账摘要钉死')
    assert.ok(text.includes("assert.equal(slots.contract.rows.sha256,'" + NEW_LEDGER + "')"), '新底账摘要钉死')
    assert.ok(text.includes('const pinned=new Map(' + JSON.stringify(contract.changes) + ".map(change=>['backend/dist/'+change.name,change]))"), '21 项候选前后像原样嵌入')
    assert.ok(text.includes('assert.equal(pinned.size,' + CHANGE_COUNT + ')'), '候选行数钉死')
    assert.ok(text.includes('assert(Array.isArray(changed)&&changed.length===pinned.size)'), 'changed 数量守卫保留')
    assert.ok(text.includes("assert(!seen.has(row.name),'重复: '+row.name)"), '重复行守卫保留')
    assert.ok(text.includes("assert.deepEqual(row.before,change.before,'变更前像: '+row.name)"), '变更前像守卫保留')
    assert.ok(text.includes("assert.deepEqual(row.after,change.after,'变更后像: '+row.name)"), '变更后像守卫保留')
    assert.ok(text.includes("assert.deepEqual(row.C,change.before,'底账前像: '+row.path)"), '底账前像守卫保留')
    assert.ok(text.includes('assert.equal(ledgerBytes.length,' + BEFORE_BYTES + ')'), '旧底账字节数守卫')
    assert.ok(text.includes('assert.equal(rows.length,' + LEDGER_ROWS + ')'), '底账行数守卫')
    assert.ok(text.includes("assert.equal(rewritten,pinned.size,'候选差分行数')"), '候选差分行数守卫')
    assert.ok(text.includes("assert.equal(sha(nextLedger),'" + NEW_LEDGER + "')"), '新底账摘要终验')
    assert.ok(text.includes('assert.equal(nextLedger.length,' + LEDGER_BYTES + ')'), '新底账字节数终验')
    assert.ok(text.includes("assert.ok(bytes,'缺少实际输出: '+hit.name)"), '实际输出守卫保留')
    assert.ok(text.includes("assert.equal(sha(bytes),hit.after.sha256,'实际输出与 after 不符: '+hit.name)"), '实际输出摘要守卫保留')
    assert.ok(text.includes("fs.writeFileSync(dir+'/'+name,bytes,{mode:0o400,flag:'wx'})"), '只写空位守卫保留')
    assert.ok(text.includes("assert(!fs.existsSync('/work/C/test.db'))"), '隔离守卫保留')
    assert.ok(text.endsWith(ASSEMBLE_TAIL), '收尾块完整且在末尾')

    assert.equal(count(text, '\nreplaceHtmlMaps(rows)\n'), 1, 'C60 映射翻转保留')
    assert.equal(count(text, '\nreplacePlanCoordinationMaps(rows)\n'), 1, 'C84 映射翻转调用恰一次')
    assert.ok(text.indexOf('\nreplaceHtmlMaps(rows)\n') < text.indexOf('\nreplacePlanCoordinationMaps(rows)\n'), 'C84 翻转排在 C60 翻转之后')
    assert.ok(text.includes('function replacePlanCoordinationMaps(rows) {'), '翻转函数源码随生成文本写出')
    assert.ok(text.includes("for (const ext of ['.js.map', '.d.ts.map']) {"), '只处理 .js.map 与 .d.ts.map')
    assert.ok(text.includes("const name = 'backend/dist/platform/account-context/planCoordination' + ext"), '只处理 planCoordination 的两张映射')
    assert.ok(text.includes('assert.equal(hits.length, 1)'), '路径必须唯一')
    assert.ok(text.includes("assert.deepEqual([row.forward, row.rollback], ['equal', 'equal'])"), '改前动作必须是 equal/equal')
    assert.ok(text.includes('assert.deepEqual(row.N, row.R)'), 'N 与 R 必须相等')
    assert.ok(text.includes('assert(row.C && row.N && row.C.sha256 !== row.N.sha256)'), 'C 与 N 摘要必须不同')
    assert.ok(text.includes("row.forward = row.rollback = 'replace'"), '改后动作写成 replace')

    assert.equal(count(out.build, BUILD_IMPORT_ADDED), 1, '构建导入只加一次')
    assert.ok(out.build.includes('  install(outputs, changed.concat(added))\n}'), '构建在断言之后调用安装')
    assert.equal(count(out.build, 'const outputs = new Map()'), 1, 'outputs 声明唯一')
    assert.equal(count(out.build, 'const changed = [], added = []'), 1, 'changed/added 声明唯一')
    assert.equal(count(out.build, BUILD_MAIN), 1, '主程序身份唯一')

    assert.ok(!out.shell.includes('node /work/source-assemble.mjs'), '独立装配命令已移除')
    assert.equal(count(out.shell, SHELL_BUILD_ANCHOR), 1, '构建命令保留')
    assert.equal(count(out.shell, SHELL_COPY_84), 1, '脚本拷贝行保留')
    assert.ok(out.shell.includes('stage-no-action.mjs') && out.shell.includes('core-scope.mjs'), '两件工具仍在拷贝列表')
  })

  add('P23 非目标不变：入参不被改写，三段只动目标处', () => {
    const snapshot = JSON.stringify({ build, assemble, shell, contract })
    const out = installation84(good)
    assert.equal(JSON.stringify({ build, assemble, shell, contract }), snapshot, '调用不得改写入参')
    assert.deepEqual(contract, contractCopy, '合同对象不得被改写')

    const shellParts = shell.split(SHELL_ASSEMBLE_ANCHOR)
    assert.equal(shellParts.length, 2, '独立装配命令锚点唯一')
    assert.equal(out.shell, shellParts[0] + shellParts[1], 'shell 只移除独立装配命令')

    const b1 = build.split(BUILD_IMPORT_ANCHOR)
    assert.equal(b1.length, 2, '构建导入锚点唯一')
    const withImport = b1[0] + BUILD_IMPORT_ANCHOR + BUILD_IMPORT_ADDED + b1[1]
    const b2 = withImport.split(BUILD_TAIL_ANCHOR)
    assert.equal(b2.length, 2, '构建收尾锚点唯一')
    assert.equal(out.build, b2[0] + BUILD_TAIL_NEXT + b2[1], 'build 只改导入与收尾两处')

    const [p0, p1, p2, p3] = assembleSegments()
    const prefix = p0 + ASSEMBLE_IMPORT_ANCHOR + ASSEMBLE_WRAP + p1
    assert.ok(out.assemble.startsWith(prefix), '装配前缀与包函数头逐字保留')
    const rest = out.assemble.slice(prefix.length)
    const at2 = rest.indexOf(p2)
    assert.ok(at2 >= 0, '锚点之间的原文保留')
    assert.equal(count(rest, p2), 1, '中段原文只出现一次')
    const at3 = rest.indexOf(p3)
    assert.ok(at3 > at2, '分支之后的原文仍在后面')
    assert.equal(count(rest, p3), 1, '尾段原文只出现一次')
    assert.ok(rest.endsWith(p3 + ASSEMBLE_TAIL), '原文结尾之后只追加收尾块')
    assert.ok(rest.slice(0, at2).includes('const pinned=new Map('), '第一处替换是底账块')
    assert.ok(rest.slice(at2 + p2.length, at3).includes("if (role==='C') {"), '第二处替换是 C 分支')
  })

  add('P23 变体拒绝：改动输入或合同一律拒绝', () => {
    const reordered = {}
    for (const key of Object.keys(contract).reverse()) reordered[key] = contract[key]
    const tampered = contract.changes.map((change, index) => index === 0
      ? { ...change, after: { ...change.after, sha256: '0'.repeat(64) } }
      : change)
    const variants = [
      ['build 多一个换行', { ...good, build: build + '\n' }],
      ['assemble 多一个换行', { ...good, assemble: assemble + '\n' }],
      ['shell 多一个换行', { ...good, shell: shell + '\n' }],
      ['build 缺导入锚点', { ...good, build: build.replace(BUILD_IMPORT_ANCHOR, '') }],
      ['build 缺收尾锚点', { ...good, build: build.replace(BUILD_TAIL_ANCHOR, '') }],
      ['build 重复 outputs', { ...good, build: build + '\nconst outputs = new Map()\n' }],
      ['build 重复主程序身份', { ...good, build: build + '\n' + BUILD_MAIN + '\n' }],
      ['assemble 缺底账锚点', { ...good, assemble: assemble.replace(ASSEMBLE_SLOTS_ANCHOR, '') }],
      ['assemble 已含导出', { ...good, assemble: assemble + '\nexport const extra = 1\n' }],
      ['assemble 已含安装记录', { ...good, assemble: assemble + "\nconsole.log('E48_CANDIDATE_INSTALLED')\n" }],
      ['shell 缺独立装配命令', { ...good, shell: shell.replace(SHELL_ASSEMBLE_ANCHOR, '') }],
      ['shell 缺构建命令', { ...good, shell: shell.replace(SHELL_BUILD_ANCHOR, '') }],
      ['shell 拷贝行被改', { ...good, shell: shell.replace(SHELL_COPY_84, SHELL_COPY_84.replace('core-scope.mjs', 'core-scope.mjs.bak')) }],
      ['shell 拷贝列表缺两件工具', { ...good, shell: shell.replace(SHELL_COPY_84, SHELL_COPY_84.replace(',stage-no-action.mjs,core-scope.mjs', '')) }],
      ['合同少一项候选', { ...good, contract: { ...contract, changes: contract.changes.slice(1) } }],
      ['合同多一项候选', { ...good, contract: { ...contract, changes: contract.changes.concat([contract.changes[0]]) } }],
      ['合同候选内容被改', { ...good, contract: { ...contract, changes: tampered } }],
      ['合同 scope 被改', { ...good, contract: { ...contract, scope: 'K11L-R + C48' } }],
      ['合同 ledgerBefore 被改', { ...good, contract: { ...contract, ledgerBefore: '0' + OLD_LEDGER.slice(1) } }],
      ['合同 rows.sha256 被改', { ...good, contract: { ...contract, contract: { ...contract.contract, rows: { ...contract.contract.rows, sha256: '0' + NEW_LEDGER.slice(1) } } } }],
      ['合同 rows.bytes 被改', { ...good, contract: { ...contract, contract: { ...contract.contract, rows: { ...contract.contract.rows, bytes: LEDGER_BYTES + 1 } } } }],
      ['合同 count 被改', { ...good, contract: { ...contract, contract: { ...contract.contract, count: LEDGER_ROWS + 1 } } }],
      ['合同缺 N 层', { ...good, contract: { ...contract, N: undefined } }],
      ['合同 budget.moves 少一项', { ...good, contract: { ...contract, budget: { ...contract.budget, moves: contract.budget.moves.slice(1) } } }],
      ['合同 legs 少一项', { ...good, contract: { ...contract, contract: { ...contract.contract, legs: contract.contract.legs.slice(1) } } }],
      ['合同键序被重排', { ...good, contract: reordered }],
      ['合同为空', { ...good, contract: null }],
      ['缺合同', { build, assemble, shell }],
    ]
    for (const [label, bad] of variants) {
      rejected(() => installation84(bad), label)
    }
    rejected(() => installation84(null), '入参为空')
    rejected(() => installation84('文本'), '入参为字符串')
  })

  add('P23 二次变换拒绝：已生成的文本不能再当输入', () => {
    const once = installation84(good)
    const again = [
      ['三段全部二次变换', { build: once.build, assemble: once.assemble, shell: once.shell, contract }],
      ['只二次变换装配', { ...good, assemble: once.assemble }],
      ['只二次变换构建', { ...good, build: once.build }],
      ['只二次变换脚本', { ...good, shell: once.shell }],
    ]
    for (const [label, bad] of again) {
      rejected(() => installation84(bad), label)
    }
  })

  return titles
}

const tools = await coreBuildTools()
const input = {
  build: tools['assignment-build.mjs'].toString(),
  assemble: tools['source-assemble.mjs'].toString(),
  shell: tools['source-rebuild.sh'].toString(),
  contract: JSON.parse(contract84()),
}
registerTests(input)

test('P23 integrated installer matches the independently checked three outputs', () => {
  const out = installation84(input)
  for (const key of ['build', 'assemble'])
    execFileSync(process.execPath, ['--check', '--input-type=module'], { input: out[key] })
  execFileSync('/bin/bash', ['-n'], { input: out.shell })
  assert.deepEqual(['build', 'assemble', 'shell'].map(key => sha(Buffer.from(out[key]))), [
    '1e245de2b76d370ff917062c8c160d7b8b33ee65c14be156bc0e23ccbc5e6303',
    '75ac26b513b9219fb1fe2728e8e98b9e1cd6c8d19e52af0bf1aab29a9b7b8898',
    'ce9e82722fe235bbd4071ab01a6906c663dfcaa702340cac4ad47322bb462746',
  ])
})
