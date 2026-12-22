import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { sourceTools } from './source-delta.mjs'
import { typedReadback } from '../regression/position/transition-shape.mjs'
import { stageTools } from './stage-tools.mjs'

const toolDigest = 'cf602b699827478e8680f78d692349f10047827401896212de0e1a03c5c6099a'
const revised = {
  r4PositionProjection: '6e203cb883254e6986add320ad613ebcdcea3385c91eb4a0682935de7519a71a',
  dailyReviewWorkflowService: 'e048b3c70db8c4316b644ce0561ad4cb10a49045cb7edd5ba015319e436fbb3a',
  dailyReviewHtmlService: 'd92ddfcc546cdf4e4dd6a737ef7ee3994f4b9b11e2e187a025a3517252b5fc8f',
}

function edit(text, anchor, replacement) {
  assert.equal(text.split(anchor).length, 2, anchor)
  return text.replace(anchor, () => replacement)
}

// The C48 input, old five output checks and all strict compiler options stay pinned.
export function withReadback(original) {
  assert.equal(sha(original), '10622b516ff825eacbac651903a86a9a864a736c5e8c198c5b222fab236f8502')
  let text = "import * as pub from './transition-readback.mjs'\n" + original.toString()
  text = edit(text, '  // Only these two files are overridden, in memory. No file is written at any point.', `  const revised = ${JSON.stringify(revised)}
  const publication = new Map()
  const allowed = new Set()
  assert.deepEqual(Object.keys(revised).sort(), Object.keys(pub.inputs).sort())
  for (const [name, after] of Object.entries(revised)) {
    const stem = 'services/review/' + name
    const file = 'C/backend/src/' + stem + '.ts'
    assert.equal(pins[file].sha256, pub.inputs[name])
    const updated = pub.patchSource(read(file).toString())
    assert.equal(sha(Buffer.from(updated)), after)
    publication.set(path.resolve(file), updated)
    for (const ext of ['.js', '.js.map', '.d.ts', '.d.ts.map']) allowed.add(stem + ext)
  }`)
  text = edit(text, '    return originalReadFile(fileName)', `    if (publication.has(resolved)) return publication.get(resolved)
    return originalReadFile(fileName)`)
  text = edit(text, '  const diagnostics = ts.getPreEmitDiagnostics(program)', `  for (const [file, source] of publication) {
    assert.equal(sha(Buffer.from(program.getSourceFile(file).text)), sha(Buffer.from(source)))
  }
  const diagnostics = ts.getPreEmitDiagnostics(program)
  if (diagnostics.length) console.log('E48_DIAGNOSTICS', JSON.stringify(diagnostics.slice(0,10).map(d => ({
    code: d.code, file: d.file && path.relative(base, d.file.fileName), offset: d.start,
    line: d.file && d.start != null ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : null,
  }))))`)
  text = edit(text, '  const changed = []', '  const changed = [], added = []')
  text = edit(text, '    else changed.push({ name,', '    else (allowed.has(name) ? added : changed).push({ name,')
  text = edit(text, '  assert.equal(unchanged, 1699)', `  console.log('E48_READBACK_EMIT ' + JSON.stringify({ unchanged, added, revised }))
  for (const name of Object.keys(revised)) {
    for (const ext of ['.js', '.js.map'])
      assert(added.some(row => row.name === 'services/review/' + name + ext), name + ext)
    const file = 'C/backend/src/services/review/' + name + '.ts'
    assert.equal(sha(read(file)), pub.inputs[name])
  }
  assert.equal(unchanged + added.length, 1699)
  assert.equal(unchanged + added.length + changed.length, outputs.size)`)
  return edit(text, '    unchanged,\n    changed,', '    unchanged,\n    changed, added,')
}

export async function readbackTools({ typed = false } = {}) {
  const tools = await sourceTools('source-48')
  const name = '../regression/position/transition-readback.mjs'
  tools['transition-readback.mjs'] = read(fileURLToPath(new URL(name, import.meta.url)), toolDigest)
  tools['assignment-build.mjs'] = Buffer.from(withReadback(tools['assignment-build.mjs']))
  if (typed) {
    const patch = Buffer.from(typedReadback(tools['transition-readback.mjs'].toString()))
    assert.equal(sha(patch), '8cce63c1eea927994ee8c08fe102378eee61a492202b73339c090b52d84ba0bd')
    tools['transition-readback.mjs'] = patch
    const build = tools['assignment-build.mjs'].toString()
    tools['assignment-build.mjs'] = Buffer.from(edit(build, revised.r4PositionProjection,
      '046218fb433beb3f7416da7522b1ee32a1a15ffa0035bdc8523f3c9004969d64'))
  }
  const copy = 'assignment-build.mjs,analysis-conflict.mjs}'
  tools['source-rebuild.sh'] = Buffer.from(edit(tools['source-rebuild.sh'].toString(), copy,
    'assignment-build.mjs,analysis-conflict.mjs,transition-readback.mjs}'))
  for (const file of ['assignment-build.mjs', 'transition-readback.mjs'])
    execFileSync(process.execPath, ['--check', '--input-type=module'], { input: tools[file] })
  execFileSync('/bin/bash', ['-n'], { input: tools['source-rebuild.sh'] })
  return tools
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [,, work, space, mode] = process.argv
  assert.equal(process.argv.length, 5)
  const typed = mode.startsWith('--typed-')
  const tools = await readbackTools({ typed })
  await stageTools(work, space, typed ? 'source-60' : 'source-56',
    typed ? mode.replace('--typed-', '--') : mode, () => tools, 'source-rebuild.sh')
}
