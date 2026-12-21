// Inner entry only. Rebuild into an empty private directory and account for
// every file, without copying a previous compiled tree or running the app.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

const cwd = '/work/C/backend'
const tools = '/work/e48-tools'
assert.equal(process.cwd(), cwd)
assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1')
assert(!fs.existsSync('/work/C/test.db'))
assert.deepEqual(fs.readFileSync('/proc/net/dev', 'utf8').trim().split('\n').slice(2).map(line => line.split(':')[0].trim()), ['lo'])
const disk = fs.statfsSync('/tmp')
assert.equal(disk.type, 0x01021994)
assert(disk.bavail * disk.bsize >= 48 * 2 ** 20)
const output = fs.mkdtempSync('/tmp/k11-backend-')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
function get(file, expected) {
  assert.equal(fs.realpathSync(file), file)
  assert(fs.lstatSync(file).isFile())
  const bytes = fs.readFileSync(file)
  if (expected) assert.equal(sha(bytes), expected, path.basename(file))
  return bytes
}
const support = cwd + '/tests/retire19/frontend/'
const compiler = cwd + '/node_modules/typescript/lib/typescript.js'
get(compiler, '3ae902c92cc44dace175c0e69e13a4b0899f6983c6121d76b9ab8dd5795e7675')
get(cwd + '/tsconfig.json', 'b9877005e44d6fa0faf530975903640faa234625888ccb7144856e3051fd6226')
get(cwd + '/package.json', '429cc5a88d39e8ce116ed8bf7bc25d1e4f7f6183e89bb113bd7c3364b543f521')
get(support + 'lease-fix.mjs', '33da933f684eb3814071a3ab56d7c427fb2774ea06e1f5623354f12d3c6873a1')
get(support + 'health-fix.mjs', '9b2434b3a1904e2171cac11173d25134e96e564db673b5fc877087c08c4a8be8')
const { leaseFix } = await import(support + 'lease-fix.mjs')
const { layerDigest } = await import('./e48-layer.mjs')
const ts = createRequire(cwd + '/package.json')(compiler)
const ledger = '2be785a91a17503cfef928bff392d3f173c81e5f13af46ca3bac7e22560bc9b6'
const rows = JSON.parse(get(cwd + '/tests/retire19/rows.json', ledger))
const prefix = 'backend/dist/'
const wanted = new Map(rows.filter(r => r.C && r.path.startsWith(prefix)).map(r => [r.path.slice(prefix.length), r.C]))
assert.equal(wanted.size, 2046)
const placed = new Map()
function put(name, bytes, kind) {
  assert(!placed.has(name) && wanted.has(name), 'duplicate or unknown: ' + name)
  const out = path.resolve(output, name)
  assert.equal(out, output + '/' + name)
  assert.deepEqual({ bytes: bytes.length, sha256: sha(bytes) }, wanted.get(name), name)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, bytes, { flag: 'wx', mode: 0o400 })
  placed.set(name, kind)
}

const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile)
assert(!config.error)
const { options, fileNames, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, cwd, { noEmitOnError: true })
assert.deepEqual(errors, [])
assert(options.strict && options.noEmitOnError && options.sourceMap && options.declaration && options.declarationMap)
assert.equal(fileNames.length, 405)
const host = ts.createCompilerHost(options)
const read = host.readFile.bind(host)
const inputs = new Map()
host.readFile = file => {
  const text = read(file)
  if (text == null || !file.startsWith(cwd + '/src/')) return text
  const name = path.relative(cwd + '/src', file)
  const next = leaseFix('src', name, Buffer.from(text)).toString()
  const hashes = [sha(text), sha(next)]
  if (inputs.has(name)) assert.deepEqual(inputs.get(name), hashes)
  inputs.set(name, hashes)
  return next
}
const program = ts.createProgram(fileNames, options, host)
const diagnostics = ts.getPreEmitDiagnostics(program)
assert.equal(diagnostics.length, 0, 'compile diagnostics: ' + diagnostics.slice(0, 5).map(d => d.code))
const transformed = Object.fromEntries([...inputs].filter(([, [a, b]]) => a !== b).sort())
assert.deepEqual(Object.keys(transformed), ['normalServer.ts', 'services/review/alipayResearchWorkflowScheduler.ts',
  'services/review/alipayResearchWorkflowService.ts'])
const result = program.emit(undefined, (file, text) =>
  put(path.relative(cwd + '/dist', file), Buffer.from(text), 'compiled'))
assert(!result.emitSkipped && !result.diagnostics.length)
assert.equal(placed.size, 1704)

const retained = new Map()
for (const [name, hash] of [
  ['research', '2f66148a9f01a5fed7783edf182936bc660efd8c0d9e7f8fbcf7f5cdcc661c01'],
  ['legacy', 'a03edd17fbbf890a6d812d0f7c807fdd4760d23554d70c86910735d961ab4dc9'],
]) {
  for (const line of get(support + name + '.sha256', hash).toString().trimEnd().split('\n')) {
    const [, digest, rel] = line.match(/^([0-9a-f]{64})  dist\/(.+)$/)
    assert.equal(path.resolve('/work/inputs/N', rel), '/work/inputs/N/' + rel)
    if (retained.has(rel)) assert.equal(retained.get(rel).digest, digest)
    retained.set(rel, { digest, name })
  }
}
const kernel = 'services/investment-workflow/currentAdviceReadKernel.js'
assert(!placed.has(kernel) && retained.get(kernel).digest === 'aaa23f9d456e3f484fdf465f80038c508b127260b8b884c10af6c0cef60177c9')
for (const [rel, { digest, name }] of retained) {
  const fromN = get('/work/inputs/N/' + rel, digest)
  if (placed.has(rel) || !wanted.has(rel)) continue
  if (rel === kernel) put(rel, get(tools + '/retained-kernel.js'), 'retainedOverride')
  else put(rel, fromN, name)
}
const phase = 'phase-read-manifest.json'
assert(!placed.has(phase))
const bytes = get(tools + '/' + phase)
const { mode, artifacts, dependencies } = JSON.parse(bytes)
assert.equal(mode, 'formal')
assert.equal(artifacts.length, 8)
assert.equal(dependencies.length, 2)
const refs = [...artifacts, ...dependencies]
assert.equal(new Set(refs.map(r => r.path)).size, 10)
for (const ref of refs) {
  assert(ref.path.startsWith(prefix))
  const name = ref.path.slice(prefix.length)
  assert(placed.has(name))
  assert.equal(get(output + '/' + name, ref.sha256).length, ref.bytes)
}
put(phase, bytes, 'phase')
assert.equal(placed.size, wanted.size)
const { dir, ...image } = layerDigest(output)
assert.equal(image.links, 0)
assert.equal(image.digest, 'f02f6356da5ec4eba7704f042221c3147486be1bfdecbec0c48c4bea09fce956')
for (const [rel, pin] of wanted) get(cwd + '/dist/' + rel, pin.sha256)
assert(!fs.existsSync('/work/C/test.db'))
const groups = Object.fromEntries([...new Set(placed.values())].sort().map(kind => {
  const files = [...placed].filter(([, k]) => k === kind).map(([rel]) => rel).sort()
  return [kind, { files: files.length, sha256: sha(JSON.stringify(files)) }]
}))
console.log('E48_IMAGE ' + JSON.stringify({
  ledger, image, version: ts.version, roots: fileNames.length, read: inputs.size,
  sourceDigest: sha(JSON.stringify([...inputs].sort())), transformed, groups, phaseReferences: refs.length,
  installedMatches: wanted.size,
}))
