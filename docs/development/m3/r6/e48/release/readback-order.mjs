import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { sha } from '../integration/plan.mjs'
import { stageTools } from './stage-tools.mjs'
import { readbackTools } from './readback-build.mjs'

const reordered = {
  "r4PositionProjection": "6e203cb883254e6986add320ad613ebcdcea3385c91eb4a0682935de7519a71a",
  "dailyReviewWorkflowService": "c6f7fef7a413c9a812a16992f83898818dea9c9c01991b1b2e74e81a46f1d721",
  "dailyReviewHtmlService": "fce0dd72871f27ca583d7639a85bc6001c24e9d17c7d5998103010ed143ca239"
}
const original = 'd7ef17e925be647b311294f4e3d4b30151cc58b1b0d4e287ca2b10c9fc6ae651'

function once(source, anchor, next) {
  assert.equal(source.split(anchor).length, 2, anchor)
  return source.replace(anchor, () => next)
}

// Do not introduce the dependency before imports already present in the consumer.
export function appendImport(source) {
  const line = "import { transitionReadback } from './r4PositionProjection.js'\n"
  assert(source.startsWith(line))
  const body = source.slice(line.length)
  const end = body.indexOf('\n\n')
  assert(end > 0 && body.slice(0, end).split('\n').every(row => row.startsWith('import ')))
  return body.slice(0, end + 1) + line + body.slice(end + 1)
}

const observe = `  const moved = changed.filter(row => row.name.endsWith('.d.ts'))
  for (const {name, before, after} of moved) {
    const a = read(path.join(distDir, name)).toString().split('\\n')
    const b = outputs.get(name).toString().split('\\n')
    const differences = []
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] === b[i]) continue
      const parts = (line = '') => line.trim().split(': ').slice(1).join(': ').replace(/;$/, '').split(' | ')
      const unionOnly = a[i]?.split(': ')[0] === b[i]?.split(': ')[0]
        && parts(a[i]).length > 1 && JSON.stringify(parts(a[i]).sort()) === JSON.stringify(parts(b[i]).sort())
      differences.push({line: i + 1, unionOnly})
    }
    console.log('E48_DECLARATION_DIFF ' + JSON.stringify({name, before, after, compare, count: differences.length,
      unions: differences.filter(d => d.unionOnly).length, first: differences[0]?.line}))
  }
  if (compare) {
    assert.deepEqual(moved.map(row => row.name).sort(), [
      'services/investment-workflow/investmentStrategyResultContract.d.ts',
      'workflow/decision.d.ts',
    ])
    assert.equal(changed.length, 7)
    console.log('E48_IMPORT_ORDER_CONTROL_ONLY')
    return
  }
`

export function orderedBuild(bytes, diagnose = true) {
  assert.equal(sha(bytes), original)
  const mode = diagnose ? "process.argv[2] === '--order-diagnostic'" : 'false'
  let source = appendImport.toString() + '\n' + bytes.toString()
  source = once(source, '  const revised = ', '  const compare = ' + mode +
    '\n  const revised = !compare ? ' + JSON.stringify(reordered) + ' : ')
  source = once(source, '    const updated = pub.patchSource(read(file).toString())',
    `    const patchedSource = pub.patchSource(read(file).toString())
    const updated = compare || name === 'r4PositionProjection' ? patchedSource : appendImport(patchedSource)`)
  const strict = '  assert.equal(unchanged + added.length, 1699)'
  if (diagnose) source = once(source, strict, observe + strict)
  return Buffer.from(source)
}

export async function orderedTools() {
  const tools = await readbackTools()
  tools['assignment-build.mjs'] = orderedBuild(tools['assignment-build.mjs'])
  const command = 'timeout 135 node --max-old-space-size=2600 /work/assignment-build.mjs'
  tools['source-rebuild.sh'] = Buffer.from(once(tools['source-rebuild.sh'].toString(), command,
    command + ' --order-diagnostic\n' + command))
  execFileSync(process.execPath, ['--check', '--input-type=module'], {input:tools['assignment-build.mjs']})
  execFileSync('/bin/bash', ['-n'], {input:tools['source-rebuild.sh']})
  return tools
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [,, work, space, mode] = process.argv
  assert.equal(process.argv.length, 5)
  const tools = await orderedTools()
  await stageTools(work, space, 'source-57', mode, () => tools, 'source-rebuild.sh')
}
