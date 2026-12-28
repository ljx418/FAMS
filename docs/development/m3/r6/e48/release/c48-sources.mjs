// Detached, read-only source review. Never run the compiler, installer or application.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
// --bundle-s1 reuses the --bundle-b107 raw materials, argument checks and summary-only output.
// --bundle-history reuses the same 126 rebuild and only adds the pinned history-guard patch.
// --export-history reuses that same pinned history tar and only hands its raw bytes to a private pipe.
const bundleHistory = process.argv[2] === '--bundle-history'
const exportHistory = process.argv[2] === '--export-history'
const bundleS1 = process.argv[2] === '--bundle-s1'
const bundle107 = bundleS1 || bundleHistory || exportHistory || process.argv[2] === '--bundle-b107'
const bundle84 = bundle107 || process.argv[2] === '--bundle-c84'
const c84 = bundle84 || process.argv[2] === '--c84'
const current = c84 || process.argv[2] === '--c60'
const targets = {
  "r4PositionProjection": "046218fb433beb3f7416da7522b1ee32a1a15ffa0035bdc8523f3c9004969d64",
  "dailyReviewWorkflowService": "e048b3c70db8c4316b644ce0561ad4cb10a49045cb7edd5ba015319e436fbb3a",
  "dailyReviewHtmlService": "d92ddfcc546cdf4e4dd6a737ef7ee3994f4b9b11e2e187a025a3517252b5fc8f"
}
const file = current ? 'c60-inputs.sha256' : 'c48-inputs.sha256'
const list = readFileSync(new URL(file, import.meta.url))
assert.equal(digest(list), current
  ? 'c03d2ad406d6c94f2ea333958d0ad17a6fc19eaf483b31ee3120c68c71b9ed09'
  : '340224e68f9261d4a824d43e8fbedab2ffdff9547423923974c538c700a9a168', 'unrecognized candidate input list')
const kit = '101367e4f664e610d911a1b1570406dd6b6db71a826736e390aa7ef0f086357e'

// 受控导出目标闸门（第一道筛）：显式拒终端，显式拒普通文件、目录、字符与块设备，
// 只放行 FIFO 或 socket。Node 不查 socket 族，权威的 AF_UNIX SOCK_STREAM 判别由
// 受信 Python 在构建前对真实目的 fd3 与本进程 fd1 各自完成；缺 fd3 即 fail closed。
// 闸门在产出任何字节之前执行。
function exportTarget() {
  assert(!process.stdout.isTTY, 'history export refused: terminal')
  const st = fstatSync(1)
  assert(!st.isFile() && !st.isDirectory() && !st.isCharacterDevice()
    && !st.isBlockDevice(), 'history export refused: file')
  assert(st.isFIFO() || st.isSocket(), 'history export refused: target')
}

function checkedInputs(root) {
  assert(isAbsolute(root) && realpathSync(root) === root, 'expected a canonical isolated root')
  const entries = list.toString('ascii').trimEnd().split('\n')
  for (const line of entries) {
    const name = line.slice(66)
    const file = join(root, name)
    assert.equal(realpathSync(file), file, 'linked input: ' + name)
    const stat = statSync(file)
    assert(stat.isFile(), name)
    if (name.startsWith('e48/')) assert(!(stat.mode & 0o222), 'unsealed: ' + name)
  }
  const options = { cwd: root, env: { PATH: '/usr/bin:/bin', LANG: 'C' }, timeout: 30000 }
  execFileSync('/usr/bin/sha256sum', ['--check', '--strict', '--quiet', '-'], { ...options, input: list })
  return { count: entries.length, options }
}

async function checkedPatch(relative, sha256) {
  const url = new URL(relative, import.meta.url)
  assert.equal(digest(readFileSync(url)), sha256, relative)
  return import(url)
}

// The sealed tar already includes the lease fix. Only the seven compiler
// substitutions change the effective C/ source tree relative to its inventory.
function effectiveScope(archive, options, changes) {
  const inventory = execFileSync('/usr/bin/tar', ['-xOf', '-', '--', 'inventory.json'],
    { ...options, input: archive })
  assert.equal(digest(inventory), '6fac3f4b537822673c5e462a781f2ac11c89354c494b04646a9a1a3261afc74b', 'source inventory')
  const { pins } = JSON.parse(inventory)
  const names = Object.keys(pins).filter(name => name.startsWith('C/')).sort()
  assert.equal(names.length, 621)
  assert.equal(changes.length, 7)
  assert.equal(new Set(changes.map(row => row.file)).size, 7)
  for (const { file, before, after, bytes } of changes) {
    assert(file.startsWith('C/'))
    assert.equal(pins[file]?.sha256, before, file)
    pins[file] = { sha256: after, bytes }
  }
  const bytes = names.reduce((sum, name) => sum + pins[name].bytes, 0)
  assert.equal(bytes, 13673122)
  const manifest = Buffer.from(names.map(name => pins[name].sha256 + '  ' + name.slice(2) + '\n').join(''))
  const sha256 = digest(manifest)
  assert.equal(sha256, 'f22766e133ecf06166828b50b68b4382702db44b9124667f3b5485c92381ddf8', 'C84 source scope')
  assert(readFileSync(new URL('c84-source-scope.sha256', import.meta.url)).equals(manifest), 'C84 published manifest')
  return { entries: names.length, bytes, sha256 }
}

async function review(root, show) {
  const { count, options } = checkedInputs(root)
  const bundle = join(root, 'd47/bundle/payload')
  const delta = join(root, 'e48/plan-a-integration')
  const stage = join(delta, current ? 'source-61' : 'source-51')
  const archive = execFileSync('/usr/bin/python3', [
    '-IS', join(stage, 'source-kit.py'), bundle, '--delta', join(delta, 'k11-source.delta.xz'), '--tar',
  ], { ...options, maxBuffer: 16 * 1024 * 1024 })
  assert.equal(digest(archive), kit, 'base source tar')

  const changes = []
  const replacements = {}
  let preview
  function compare(key, { TARGET, BEFORE, AFTER, patchSource }) {
    const before = execFileSync('/usr/bin/tar', ['-xOf', '-', '--', TARGET], { ...options, input: archive })
    assert.equal(digest(before), BEFORE, TARGET)
    const after = Buffer.from(patchSource(before.toString('utf8')))
    assert.equal(digest(after), AFTER, TARGET)
    if (bundle84) replacements[TARGET] = after.toString('base64')
    changes.push({ file: TARGET, before: BEFORE, after: AFTER, bytes: after.length })
    if (show === key) preview = after
  }
  for (const [key, file] of [['assignment', 'assignment-build.mjs'], ['position', 'analysis-conflict.mjs']]) {
    compare(key, await import(pathToFileURL(join(stage, file))))
  }
  if (current) {
    const { inputs, patchSource } = await import(pathToFileURL(join(stage, 'transition-readback.mjs')))
    assert.deepEqual(Object.keys(inputs).sort(), Object.keys(targets).sort())
    for (const [key, AFTER] of Object.entries(targets)) {
      compare(key, { TARGET: 'C/backend/src/services/review/' + key + '.ts', BEFORE: inputs[key], AFTER, patchSource })
    }
  }
  let scope
  if (c84) {
    const zero = await checkedPatch('../regression/position/stage-no-action.mjs',
      'e6a4f344bcb28bf6a34661e8212fd62505804e81a6fe4992bc0401b660c67369')
    const core = await checkedPatch('../regression/volatile/core-scope.mjs',
      'e7b0011d2b1688e493fc75e8cd7634c47ad0892449d67e2d5e857cc5c2f36ae7')
    const prefix = 'C/backend/src/platform/account-context/'
    compare('stage', { TARGET: prefix + 'ppStageEvidence.ts', BEFORE: zero.sourceBefore,
      AFTER: zero.sourceAfter, patchSource: zero.patchSource })
    compare('core', { TARGET: prefix + 'planCoordination.ts', BEFORE: core.PINNED,
      AFTER: '2b4dfe6cc94417aca7a9d6990a72d75c1d2875f326a675c592696d1ffa38567b', patchSource: core.patchSource })
    scope = effectiveScope(archive, options, changes)
    if (bundle84) {
      const py = bundle107 ? 'bplus_sources.py' : 'c84_bundle.py'
      const script = fileURLToPath(new URL('./' + py, import.meta.url))
      if (exportHistory) {
        // 受控导出：复用同一 126+历史修订复建管线，只把已钉死历史 tar 的原字节交到私有匿名
        // 管道；不压缩、不写盘、不写路径，压缩由父进程收件后独立完成。子进程任何非零退出、
        // 错误模式、额外参数或短/坏内容都只得到一句拒绝，不外吐原文，也不外吐部分数据。
        // stdio 第四项把本进程真实目的 fd1 以子进程 fd3 交给受信 Python 复检；子进程非零即拒绝。
        exportTarget()
        let tar
        try {
          tar = execFileSync('/usr/bin/python3', ['-ISB', script, '--export-history'], {
            ...options, stdio: ['pipe', 'pipe', 'pipe', 1],
            input: Buffer.concat([archive, Buffer.from(JSON.stringify(replacements))]),
            maxBuffer: 16 * 1024 * 1024,
          })
        } catch {
          throw new Error('history export refused')
        }
        assert.equal(tar.length, 15790080, 'history export refused: bytes')
        assert.equal(digest(tar), '0063dc7893b7f2bd558477f030603fd40641eb42d9f68148ced187c0671018f1',
          'history export refused: sha')
        return tar
      }
      const flag = bundleHistory ? '--bundle-history' : (bundleS1 ? '--bundle-s1' : null)
      const summary = JSON.parse(execFileSync('/usr/bin/python3',
        flag ? ['-ISB', script, flag] : ['-ISB', script], {
        ...options, input: Buffer.concat([archive, Buffer.from(JSON.stringify(replacements))]),
        maxBuffer: 131072,
      }))
      if (bundle107) {
        const sha = 'ed196c93043c011d553efd311ee68526'
          + '7f5dc7ce9f81a032cd9888484b2584b9'
        const okInt = (v) => Number.isSafeInteger(v) && v > 0
        const hex64 = (v) => typeof v === 'string' && v.length === 64
          && !/[^0-9a-f]/.test(v)
        if (bundleHistory) {
          // 历史修订包：八个键与全部字段逐项精确核对；包长、清单摘要与包摘要按总控隔离复建
          // 独验实测值补钉，不再只做结构校验，也不再用“不等于 126”的临时条件。
          assert.deepEqual(Object.keys(summary).sort(), ['archiveBytes', 'archiveSha256',
            'manifestSha256', 'schema', 'sourceBytes', 'sourceCount', 'sourceSha256',
            'supportCount'], 'history summary keys')
          assert.equal(summary.schema, 'fams.s1.history.sources.v1')
          assert.equal(summary.sourceCount, 626)
          assert.equal(summary.supportCount, 22)
          assert.equal(summary.sourceBytes, 13837370)
          assert.equal(summary.sourceSha256, '127726a3004ac7952adca5dece9017b62675344abd3db4fc4420492e103419e3')
          assert.equal(summary.archiveBytes, 15790080)
          assert.equal(summary.manifestSha256, '51ecb8c2986c7980449608df56c36fdef9842ab45153bafbb429eb2e1199fb8f')
          assert.equal(summary.archiveSha256, '0063dc7893b7f2bd558477f030603fd40641eb42d9f68148ced187c0671018f1')
          return JSON.stringify(summary) + '\n'
        }
        if (bundleS1) {
          // 摘要输出白名单：只接受 Python 实算的八个键，数值与摘要逐项精确核对。
          assert.deepEqual(Object.keys(summary).sort(), ['archiveBytes', 'archiveSha256',
            'manifestSha256', 'schema', 'sourceBytes', 'sourceCount', 'sourceSha256',
            'supportCount'], 'S1 summary keys')
          assert.equal(summary.schema, 'fams.s1.sources.v1')
          assert.equal(summary.sourceCount, 626)
          assert.equal(summary.supportCount, 22)
          assert.equal(summary.sourceBytes, 13827592)
          assert.equal(summary.archiveBytes, 15779840)
          assert.equal(summary.sourceSha256, '0d345571960a7c5ce2cc561b9c6985e7c78480c8acefec041f931478bd858a97')
          assert.equal(summary.manifestSha256, 'daf47636c7aa954d319f4abdb7f693c080820eb0c848177c5cd73df974648f8b')
          assert.equal(summary.archiveSha256, 'd9eff413a1027665dd7a5c651f78326a3ed24af282f285414eb30d1fe622948e')
          return JSON.stringify(summary) + '\n'
        }
        assert.equal(summary.schema, 'fams.b107.sources.v1')
        assert.equal(summary.sourceCount, 625)
        assert.equal(summary.supportCount, 22)
        assert.ok(okInt(summary.sourceBytes))
        assert.ok(okInt(summary.archiveBytes))
        assert.equal(summary.sourceSha256, sha)
        assert.ok(hex64(summary.manifestSha256))
        assert.ok(hex64(summary.archiveSha256))
        return JSON.stringify(summary) + '\n'
      }
      assert.equal(summary.schema, 'fams.c84.source-bundle.v1')
      assert.equal(summary.sourceCount, scope.entries)
      assert.equal(summary.supportCount, 22)
      assert.equal(summary.sourceBytes, scope.bytes)
      assert.equal(summary.replaced, changes.length)
      assert.equal(summary.sourceSha256, scope.sha256)
      assert.equal(summary.archiveBytes, 15626240)
      assert.equal(summary.manifestSha256, '339749cb8e259b79a529e20622e6aa2ed477c2ee810837ce1ac62ef4fc24d4ff')
      assert.equal(summary.archiveSha256, '05bfc9697920e511e127730e2024cefc354da54a5556aec6bd0647bb7eaca6d2')
      return JSON.stringify(summary) + '\n'
    }
  }
  return preview ?? JSON.stringify({ inputs: count, kit, changes, scope }) + '\n'
}

const args = process.argv.slice(current ? 3 : 2)
const [root, show] = args
const choices = ['assignment', 'position', ...(current ? Object.keys(targets) : [])]
assert(args.length === 1 || (!c84 && args.length === 2 && choices.includes(show)),
      'usage: node c48-sources.mjs [--c60] ABSOLUTE_PRIVATE_ROOT ['
        + choices.join('|') + '] or (--c84|--bundle-c84|--bundle-b107|--bundle-s1|--bundle-history)'
        + ' ABSOLUTE_PRIVATE_ROOT')
process.stdout.write(await review(root, show))
