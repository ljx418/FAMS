// Runs only in the disposable D47f control root. The parent bind-mounts
// individual postimages read-only; no write goes through an input mount.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { leaseFix } from './lease-fix.mjs'
import * as assignment from './assignment-build.mjs'
import * as conflict from './analysis-conflict.mjs'
import { manifest, source, wire } from './control-inputs.mjs'

const backend = '/work/C/backend'
const out = '/tmp/control-overlay'
const sha = b => createHash('sha256').update(b).digest('hex')
const pin = b => ({ sha256:sha(b), bytes:b.length })
const read = name => fs.readFileSync(backend + '/' + name)
const put = (name, bytes) => {
  assert.match(name, /^(?:src|dist)\/[\w./-]+$|^(?:rows\.json|drain\.ts)$/)
  assert(!name.includes('..'))
  fs.mkdirSync(path.dirname(out + '/' + name), {recursive:true, mode:0o700})
  fs.writeFileSync(out + '/' + name, bytes, {flag:'wx', mode:0o400})
}

assert.equal(fileURLToPath(import.meta.url), '/work/e48-tools/control-overlay.mjs')
assert.equal(process.cwd(), backend)
assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1')
assert.equal(process.getuid(), 0)
assert.equal(fs.statfsSync('/').type, 0x01021994)
assert.equal(fs.statSync('/tmp').dev, fs.statSync('/').dev)
assert.deepEqual(fs.readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(s=>s.split(':')[0].trim()), ['lo'])
assert(!fs.readFileSync('/proc/net/route','utf8').split('\n').some(line=>line.trim().split(/\s+/)[1]==='00000000'))
for (const name of ['/mnt','/root','/home','/work/C/test.db','/work/C/app']) assert(!fs.existsSync(name))

function sources() {
  fs.mkdirSync(out, {mode:0o700})
  let changed = 0
  for (const [name, pair] of Object.entries(source)) {
    const original = read(name)
    assert.equal(sha(original), pair[0], name)
    let next = leaseFix('src', name.slice('src/'.length), original)
    for (const fix of [assignment, conflict]) {
      if ('C/backend/' + name === fix.TARGET) {
        assert.equal(sha(next), fix.BEFORE)
        next = Buffer.from(fix.patchSource(next.toString()))
      }
    }
    assert.equal(sha(next), pair[1], name)
    if (!next.equals(original)) {
      put(name, next)
      changed++
    }
  }
  assert.equal(changed, 5)
  assert.equal(sha(read('tests/r6transactionDrain.ts')), wire.before)
  put('drain.ts', Buffer.from(wire.next))
}

function build() {
  assert.equal(fs.realpathSync(out), out)
  assert.equal(fs.statSync(out).dev, fs.statSync('/').dev)
  for (const [name, pair] of Object.entries(source)) assert.equal(sha(read(name)), pair[1], name)
  const require = createRequire(backend + '/package.json')
  assert.equal(sha(fs.readFileSync(require.resolve('typescript'))),
    '3ae902c92cc44dace175c0e69e13a4b0899f6983c6121d76b9ab8dd5795e7675')
  const ts = require('typescript')
  const config = backend + '/tsconfig.json'
  const parsed = ts.readConfigFile(config, ts.sys.readFile)
  assert(!parsed.error)
  const {fileNames, options, errors} = ts.parseJsonConfigFileContent(parsed.config, ts.sys, backend,
    {noEmitOnError:true}, config)
  assert.deepEqual(errors, [])
  assert(options.strict && options.noEmitOnError && options.declaration && options.sourceMap && options.declarationMap)
  assert.equal(fileNames.length, 405)
  const program = ts.createProgram(fileNames, options)
  const files = program.getSourceFiles().map(f=>path.relative(backend, f.fileName)).filter(f=>f.startsWith('src/'))
  assert.deepEqual(files.sort(), Object.keys(source).sort())
  const errorsBeforeEmit = ts.getPreEmitDiagnostics(program)
  assert.equal(errorsBeforeEmit.length, 0, 'TS: ' + errorsBeforeEmit.slice(0,6).map(d=>d.code))
  const bytes = read('tests/retire19/rows.json')
  assert.equal(sha(bytes), manifest.ledgerBefore)
  const ledger = JSON.parse(bytes)
  const rows = new Map(ledger.map(row=>[row.path, row]))
  const outputs = new Set()
  const changes = []
  const result = program.emit(undefined, (file, text) => {
    const rel = path.relative(backend, file)
    assert(rel.startsWith('dist/') && !outputs.has(rel), rel)
    outputs.add(rel)
    const row = rows.get('backend/' + rel)
    const old = read(rel)
    assert.deepEqual(pin(old), row.C, rel)
    const next = Buffer.from(text)
    if (old.equals(next)) return
    const name = rel.slice('dist/'.length)
    const change = manifest.changes.find(x=>x.name === name)
    assert.deepEqual(change, {name, before:row.C, after:pin(next)}, rel)
    changes.push(name)
    Object.assign(row.C, change.after)
    put(rel, next)
  })
  assert(!result.emitSkipped && !result.diagnostics.length)
  assert.equal(outputs.size, 1704)
  assert.deepEqual(changes.sort(), manifest.changes.map(c=>c.name).sort())
  const post = Buffer.from(JSON.stringify(ledger))
  assert.deepEqual(pin(post), manifest.contract.rows)
  put('rows.json', post)
  console.log('E48_C48_COMPILED ' + JSON.stringify({
    files:files.length, emitted:outputs.size, changes, ledger:sha(post),
  }))
}

assert.equal(process.argv.length, 3)
if (process.argv[2] === 'sources') sources()
else {
  assert.equal(process.argv[2], 'build')
  build()
}
