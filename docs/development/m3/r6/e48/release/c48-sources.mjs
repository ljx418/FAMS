// Detached, read-only source review. Never run the compiler, installer or application.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const current = process.argv[2] === '--c60'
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
  let preview
  function compare(key, { TARGET, BEFORE, AFTER, patchSource }) {
    const before = execFileSync('/usr/bin/tar', ['-xOf', '-', '--', TARGET], { ...options, input: archive })
    assert.equal(digest(before), BEFORE, TARGET)
    const after = Buffer.from(patchSource(before.toString('utf8')))
    assert.equal(digest(after), AFTER, TARGET)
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
  return preview ?? JSON.stringify({ inputs: count, kit, changes }) + '\n'
}

const args = process.argv.slice(current ? 3 : 2)
const [root, show] = args
const choices = ['assignment', 'position', ...(current ? Object.keys(targets) : [])]
assert(args.length === 1 || (args.length === 2 && choices.includes(show)),
  'usage: node c48-sources.mjs [--c60] ABSOLUTE_PRIVATE_ROOT [' + choices.join('|') + ']')
process.stdout.write(await review(root, show))
