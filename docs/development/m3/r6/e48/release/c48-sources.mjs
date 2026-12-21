// Detached, read-only source review. Never run the compiler, installer or application.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const list = readFileSync(new URL('c48-inputs.sha256', import.meta.url))
assert.equal(digest(list), '340224e68f9261d4a824d43e8fbedab2ffdff9547423923974c538c700a9a168', 'unrecognized C48 input list')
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
  const stage = join(delta, 'source-51')
  const archive = execFileSync('/usr/bin/python3', [
    '-IS', join(stage, 'source-kit.py'), bundle, '--delta', join(delta, 'k11-source.delta.xz'), '--tar',
  ], { ...options, maxBuffer: 16 * 1024 * 1024 })
  assert.equal(digest(archive), kit, 'base source tar')

  // These are the two transformations used by the sealed compiler, not replacement patches.
  const changes = []
  let preview
  for (const [key, file] of [['assignment', 'assignment-build.mjs'], ['position', 'analysis-conflict.mjs']]) {
    const { TARGET, BEFORE, AFTER, patchSource } = await import(pathToFileURL(join(stage, file)))
    const before = execFileSync('/usr/bin/tar', ['-xOf', '-', '--', TARGET], { ...options, input: archive })
    assert.equal(digest(before), BEFORE, TARGET)
    const after = Buffer.from(patchSource(before.toString('utf8')))
    assert.equal(digest(after), AFTER, TARGET)
    changes.push({ file: TARGET, before: BEFORE, after: AFTER, bytes: after.length })
    if (show === key) preview = after
  }
  return preview ?? JSON.stringify({ inputs: count, kit, changes }) + '\n'
}

const [,, root, show] = process.argv
assert(process.argv.length === 3 || (process.argv.length === 4 && ['assignment', 'position'].includes(show)),
  'usage: node c48-sources.mjs ABSOLUTE_PRIVATE_ROOT [assignment|position]')
process.stdout.write(await review(root, show))
