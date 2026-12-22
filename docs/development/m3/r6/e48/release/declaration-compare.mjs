import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { stageTools } from './stage-tools.mjs'
import { readbackTools } from './readback-build.mjs'

const declarations = [
  [
    "services/investment-workflow/investmentStrategyResultContract.ts",
    "7b18b0a087014bcd6b352b8cfda6619d22190d4645f7c3473440327c1655ca07",
    "3d88804c67d32768a520c538aa5234e7de796fecdae005c39188b05725128826"
  ],
  [
    "workflow/decision.ts",
    "fe014a8fe76de6167b9c5b01cd869181b401b3b089062fd83707e9797042b6d0",
    "dca32ccd4448f8e446245c7401a57dec793ed12e64de223e6cbc807b3abd755a"
  ]
]
const variants = ['prior', 'full', 'projection', 'dependency', 'workflow', 'html']

// A display-only diagnostic. Compile the same inputs, emit only the two drifted
// declarations and never write compiler output. Compare names, not account data.
function observeDeclarations(ts, program, base, sha, variants, declarations) {
  const mode = process.argv[2]
  assert(variants.includes(mode))
  for (const [file, prior, moved] of declarations) {
    const source = program.getSourceFile(base + '/src/' + file)
    assert(source)
    const out = []
    const result = program.emit(source, (name, text) => {
      if (name.endsWith('.d.ts')) out.push(text)
    }, undefined, true)
    assert(!result.emitSkipped && !result.diagnostics.length)
    assert.equal(out.length, 1)
    const digest = sha(Buffer.from(out[0]))
    const state = digest === prior ? 'prior' : digest === moved ? 'moved' : 'other'
    const fields = []
    function visit(node) {
      if (ts.isTypeLiteralNode(node)) {
        const keys = node.members.map(m => m.name?.getText() ?? '')
        if (keys.includes('blockedReasons') || (keys.includes('reviewId') && keys.includes('digest'))) fields.push(keys)
      }
      ts.forEachChild(node, visit)
    }
    const parsed = ts.createSourceFile('probe.d.ts', out[0], ts.ScriptTarget.Latest, true)
    visit(parsed)
    console.log('E48_DECLARATION_PROBE ' + JSON.stringify({ mode, file, state, digest, fields: fields.slice(0, 1) }))
    if (mode === 'prior' || mode === 'full') assert.equal(state, mode === 'prior' ? 'prior' : 'moved')
  }
}

export async function diagnosticTools(shapes = false) {
  const modes = shapes ? ['typed', 'reviewId', 'manualOrderDrafts'] : variants
  const tools = await readbackTools()
  const build = tools['assignment-build.mjs']
  assert.equal(sha(build), 'd7ef17e925be647b311294f4e3d4b30151cc58b1b0d4e287ca2b10c9fc6ae651')
  const [source, remainder, ...unexpected] = build.toString().split('  const distDir = ')
  assert(remainder && unexpected.length === 0)
  const choose = `    const mode = process.argv[2]
    const projection = name === 'r4PositionProjection'
    const consumer = name === 'dailyReviewWorkflowService' ? 'workflow' : 'html'
    if (mode === 'full' || (projection && ['projection','workflow','html'].includes(mode)) || (!projection && mode === consumer)) {
      publication.set(path.resolve(file), updated)
    } else if (mode === 'dependency' && !projection) {
      publication.set(path.resolve(file), "import './r4PositionProjection.js'\\n" + read(file).toString())
    }`
  const point = '    publication.set(path.resolve(file), updated)'
  let main = source.replace(point, choose)
  assert.notEqual(main, source)
  if (shapes) {
    const file = fileURLToPath(new URL('../regression/position/transition-shape.mjs', import.meta.url))
    const shape = read(file, '0d43480436936a0cac0ed5e6a90b4991dfd7c08db9c747093ada1154b31255d3').toString()
    const helpers = shape.slice(shape.indexOf('const storedReport'))
    main = helpers + '\n' + source.replace(point, `    const mode = process.argv[2]
    let text = updated
    if (name === 'r4PositionProjection') {
      text = typedReadback(text)
      assert.equal(sha(Buffer.from(text)), '046218fb433beb3f7416da7522b1ee32a1a15ffa0035bdc8523f3c9004969d64')
      if (mode !== 'typed') {
        const key = 'data.' + mode
        assert.equal(text.split(key).length, mode === 'reviewId' ? 2 : 3)
        text = text.replaceAll(key, '(data as Record<string, any>).' + mode)
      }
    }
    publication.set(path.resolve(file), text)`)
    assert.notEqual(main, source)
  }
  tools['assignment-build.mjs'] = Buffer.from(main +
    '  observeDeclarations(ts,program,base,sha,' + JSON.stringify(modes) + ',' + JSON.stringify(declarations) + ')\n}\n' +
    observeDeclarations.toString() + '\nmain()\n')
  const shell = tools['source-rebuild.sh']
  assert.equal(sha(shell), '97830e9bd2c8b8db571666c0aae751a1ea81dfa24e19046e856ec4f1db1dfc4e')
  const head = shell.toString().split('for side in frontend backend; do')
  assert.equal(head.length, 2)
  tools['source-rebuild.sh'] = Buffer.from(head[0] +
    'for variant in ' + modes.join(' ') + '; do\n' +
    '  timeout 45 node --max-old-space-size=2600 /work/assignment-build.mjs "$variant"\ndone\n\'\n')
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: tools['assignment-build.mjs'] })
  execFileSync('/bin/bash', ['-n'], { input: tools['source-rebuild.sh'] })
  return tools
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [,, work, space, mode] = process.argv
  assert.equal(process.argv.length, 5)
  const shape = process.argv[4].startsWith('--shape-')
  const tools = await diagnosticTools(shape)
  await stageTools(work, space, shape ? 'source-59' : 'source-58', shape ? mode.replace('--shape-', '--') : mode, () => tools, 'source-rebuild.sh')
}
