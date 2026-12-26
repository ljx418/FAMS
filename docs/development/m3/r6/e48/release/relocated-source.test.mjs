// 换根装配自测：真实生成片段 + 合成双根，并镜像真实驱动早于 copy 的审计件读取与执行。
// 每次新建私有 mkdtemp，路径只经参数传入、不拼 shell；每次运行独立输出目录，结束只清本轮 mkdtemp。
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { assemblyBindCommands, assemblyMode, relocatedRootGuards, relocatedSourceCommands, relocatedToolGuards, relocatedToolsPin } from './sealed-candidate.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const NAMES = ['candidate-99.patch', 'bplus-bundle.mjs']
const AUDIT = 'd47f-linkaudit.mjs'
const TOOL = 'bplus-verify.mjs'
const TOOLS = [AUDIT, TOOL]
const good = name => Buffer.from('relocated-' + name + '\n')
const inputs = NAMES.map(name => [name, sha(good(name)), good(name)])
const toolBytes = Buffer.from('relocated-tool\n')
const auditBytes = Buffer.from('import { appendFileSync } from "node:fs"\nappendFileSync(process.argv[2], "audit")\n')
const digests = { [AUDIT]: sha(auditBytes), [TOOL]: sha(toolBytes) }
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'b107-relocate-'))
const inputsDir = path.join(base, 'inputs')
let runs = 0

function write(file, bytes, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, bytes, { mode: mode === undefined ? 0o400 : mode })
}
function root(name) {
  const dir = path.join(base, name)
  fs.mkdirSync(path.join(dir, 'd47'), { recursive: true })
  const stage = path.join(dir, 'e48/plan-a-integration')
  const tools = path.join(stage, 'source-108')
  fs.mkdirSync(tools, { recursive: true })
  write(path.join(tools, TOOL), toolBytes)
  write(path.join(tools, AUDIT), auditBytes)
  return { dir, stage, tools, source: path.join(stage, 'source-100') }
}
function restore(r) {
  for (const [name, , bytes] of inputs) {
    const file = path.join(r.source, name)
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (stat && !stat.isFile()) fs.unlinkSync(file)
    else if (stat) fs.chmodSync(file, 0o600)
    write(file, bytes)
    fs.chmodSync(file, 0o400)
  }
}
function driver(where, bind) {
  const lines = ['#!/bin/bash', 'set -euo pipefail', 'inputs=$2', 'mkdir -p "$inputs"',
    ...(bind ? assemblyBindCommands(TOOLS) : []),
    'tools=${3:-$(dirname "$(realpath -e "$0")")}',
    ...(bind ? [relocatedToolsPin()] : []),
    'audit=$tools/' + AUDIT,
    '[[ $(sha256sum "$audit" | cut -c1-64) == ' + digests[AUDIT] + ' ]]',
    'node "$audit" "$4"',
    'cd "$inputs"', 'r=$1', 'mkdir -p "$r/work/bp"',
    ...relocatedRootGuards(),
    'cp "$tools/' + TOOL + '" "$r/work/bp/' + TOOL + '"',
    '[[ $(sha256sum "$r/work/bp/' + TOOL + '" | cut -c1-64) == ' + digests[TOOL] + ' ]]',
    ...relocatedSourceCommands(inputs), '']
  write(where, Buffer.from(lines.join('\n')), 0o700)
  return where
}
function run(file, cwd, tools, env) {
  const out = path.join(base, 'out-' + (++runs))
  const log = out + '.log'
  try {
    execFileSync('/bin/bash', [file, out, inputsDir, tools === undefined ? '' : tools, log], { cwd, stdio: 'pipe', env })
    return { status: 0, first: '', out, log }
  } catch (error) {
    return { status: error.status === undefined ? -1 : error.status, out, log,
      first: String(error.stderr === undefined ? '' : error.stderr).trim().split('\n')[0] }
  }
}
function ok(result) {
  assert.equal(result.status, 0, 'expected exit 0, got ' + result.status + ' ' + result.first)
  assert(fs.existsSync(result.log), 'early audit must have run')
}
function refused(result, first, early) {
  assert.equal(result.status, 9, 'expected exit 9, got ' + result.status + ' ' + result.first)
  assert.equal(result.first, first)
  assert.equal(fs.existsSync(result.log), early !== false, 'early audit execution mismatch')
}

const A = root('A'), B = root('B'), S = root('S'), L = root('L'), E = root('E')
restore(A); restore(B)
fs.symlinkSync(A.source, S.source)
fs.unlinkSync(path.join(L.tools, TOOL))
fs.symlinkSync(path.join(A.tools, TOOL), path.join(L.tools, TOOL))
fs.unlinkSync(path.join(E.tools, AUDIT))
fs.symlinkSync(path.join(A.tools, AUDIT), path.join(E.tools, AUDIT))
const driverA = driver(path.join(A.tools, 'bplus-check.sh'), true)
const driverB = driver(path.join(B.tools, 'bplus-check.sh'), true)
const driverS = driver(path.join(S.tools, 'bplus-check.sh'), true)
const driverL = driver(path.join(L.tools, 'bplus-check.sh'), true)
const driverE = driver(path.join(E.tools, 'bplus-check.sh'), true)

after(() => {
  fs.rmSync(base, { recursive: true, force: true })
  assert(!fs.existsSync(base), 'run directory must be removed')
})

test('分派：两位批号与旧模式不受限，只有新批次纯 --sealed-assembly 换根', () => {
  assert.equal(assemblyMode('99', '--sealed-bundle'), 'legacy')
  assert.equal(assemblyMode('99', '--bundle'), 'legacy')
  assert.equal(assemblyMode('86', '--probes'), 'legacy')
  assert.equal(assemblyMode('107', '--sealed-assembly'), 'legacy')
  assert.equal(assemblyMode('108', '--sealed-assembly'), 'relocated')
  assert.equal(assemblyMode('109', '--sealed-assembly'), 'relocated')
  assert.equal(assemblyMode('108', '--sealed-receipts'), 'legacy')
  assert.equal(assemblyMode('108', '--sealed-handoff'), 'legacy')
  assert.equal(assemblyMode('108', '--sealed-position-session'), 'legacy')
  assert.throws(() => assemblyMode('99', '--sealed-assembly'), /relocated assembly batch id/)
})

test('片段形状：无单引号、无绝对路径、不用 find', () => {
  const lines = [...assemblyBindCommands(TOOLS), relocatedToolsPin(), ...relocatedRootGuards(), ...relocatedToolGuards(TOOLS), ...relocatedSourceCommands(inputs)]
  for (const line of lines) {
    assert(!line.includes("'"), line)
    assert(!/(^|[^\w$"])\//.test(line), line)
    for (const quoted of line.match(/"[^"]*"/g) || []) assert(quoted[1] !== '/', line)
    assert(!line.includes('find '), line)
  }
  assert.throws(() => assemblyBindCommands([]), /non-empty array/)
  assert.throws(() => relocatedSourceCommands([]), /non-empty array/)
  assert.throws(() => relocatedToolGuards(['../x']), /relocated tool name/)
})

test('正确 A/B：各自根内启动成功，早期审计件先于 copy 执行，产物与工具摘要来自本根', () => {
  const b = run(driverB, B.dir)
  ok(b)
  const text = fs.readFileSync(driverB, 'utf8')
  assert(text.indexOf('audit=$tools/') < text.indexOf('cp "$tools/'), 'early audit read must precede the copy')
  for (const [name, digest] of inputs) assert.equal(sha(fs.readFileSync(path.join(b.out, 'work/bp', name))), digest)
  assert.equal(sha(fs.readFileSync(path.join(b.out, 'work/bp', TOOL))), digests[TOOL])
  ok(run(driverA, A.dir))
})

test('交叉拒绝：两边内容相同也不得混根或换位启动，且早于早期工具读取', () => {
  refused(run(driverA, B.dir), 'REFUSE: driver is not staged under the startup root', false)
  refused(run(driverB, A.dir), 'REFUSE: driver is not staged under the startup root', false)
  refused(run(driverB, B.stage), 'REFUSE: startup root does not hold the pinned inputs', false)
  refused(run(driver(path.join(base, 'stray', 'bplus-check.sh'), true), B.dir),
    'REFUSE: driver is not staged under the startup root', false)
})

test('工具来源与绑定：工具目录被改写、工具或审计件软链到另一根一律在首次读取前拒绝', () => {
  refused(run(driverB, B.dir, A.tools), 'REFUSE: driver tools do not come from the bound canonical root', false)
  refused(run(driverL, L.dir), 'REFUSE: bplus-verify.mjs is not a canonical tool file', false)
  refused(run(driverE, E.dir), 'REFUSE: d47f-linkaudit.mjs is not a canonical tool file', false)
  refused(run(driver(path.join(B.tools, 'unbound.sh'), false), B.dir),
    'REFUSE: canonical root was not bound before the first directory change')
})

test('B 缺件、被替换、符号链接、可写、多链接、空目录与目录逃逸一律拒绝', () => {
  const file = name => path.join(B.source, name)
  fs.unlinkSync(file(NAMES[1]))
  refused(run(driverB, B.dir), 'REFUSE: bplus-bundle.mjs is missing or not a canonical file')
  restore(B)
  fs.chmodSync(file(NAMES[0]), 0o600)
  fs.writeFileSync(file(NAMES[0]), Buffer.from('tampered\n'))
  fs.chmodSync(file(NAMES[0]), 0o400)
  refused(run(driverB, B.dir), 'REFUSE: candidate-99.patch digest mismatch')
  restore(B)
  fs.unlinkSync(file(NAMES[0]))
  fs.symlinkSync(path.join(A.source, NAMES[0]), file(NAMES[0]))
  refused(run(driverB, B.dir), 'REFUSE: candidate-99.patch is missing or not a canonical file')
  restore(B)
  fs.chmodSync(file(NAMES[0]), 0o600)
  refused(run(driverB, B.dir), 'REFUSE: candidate-99.patch is not a read-only single-link file')
  restore(B)
  fs.linkSync(file(NAMES[0]), path.join(base, 'alias.patch'))
  refused(run(driverB, B.dir), 'REFUSE: candidate-99.patch is not a read-only single-link file')
  fs.unlinkSync(path.join(base, 'alias.patch'))
  restore(B)
  fs.unlinkSync(file(NAMES[0]))
  fs.unlinkSync(file(NAMES[1]))
  refused(run(driverB, B.dir), 'REFUSE: candidate-99.patch is missing or not a canonical file')
  restore(B)
  refused(run(driverS, S.dir), 'REFUSE: source-100 is missing or not a canonical directory')
  ok(run(driverB, B.dir))
})

test('不认环境变量与替代来源', () => {
  fs.unlinkSync(path.join(B.source, NAMES[1]))
  const env = { ...process.env, B107_SRC: A.source, B107_ROOT: A.dir, SOURCE_ROOT: A.dir, FAMS_SOURCE_ROOT: A.dir, E48_SOURCE_100: A.source }
  refused(run(driverB, B.dir, undefined, env), 'REFUSE: bplus-bundle.mjs is missing or not a canonical file')
  restore(B)
  ok(run(driverB, B.dir))
})
