// Injected by the coordinator into the sealed chroot after source-rebuild.sh finished.
// Nothing is written: the patched source and every emit result stay in memory.
// Only the two arguments of the two assignment planning calls change.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const TARGET = 'C/backend/src/services/investment-workflow/twoStrategyApplicationService.ts'
export const BEFORE = '1e24e1bc1a6aa707431d8903982f2559bf68573867be90e6d7fb8c2942fa9088'
export const AFTER = '4c6e611aa9e24ad5ad2adbb9cc776cc8c13376ca8ca183dad3c52b5fe239b993'
export const OLD_CALL = 'instanceView(projection, selected), this.sources, this.clock()'
export const NEW_CALL = 'instanceView(projection, selected), {...this.sources,currentAccount:projection}, this.clock()'
// Pure: exactly two call sites, nothing else in the file moves.
export function patchSource(text) {
  assert.equal(typeof text, 'string')
  const parts = text.split(OLD_CALL)
  assert.equal(parts.length, 3, 'expected exactly two call sites, found ' + (parts.length - 1))
  return parts.join(NEW_CALL)
}

// The pinned ES2022 compiler must emit exactly this change. No extra field or other delta is allowed.
export function onlyArgumentChanged(before, after) {
  const emitted = '{ ...this.sources, currentAccount: projection }'
  const parts = before.split(OLD_CALL)
  assert.equal(parts.length, 3)
  assert(after === parts.join(OLD_CALL.replace('this.sources', emitted)), 'unapproved JS change')
  return emitted
}

const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function main() {
  const root = process.cwd()
  assert.match(root, /^\/tmp\/k11-kit-\w{6}\/restored$/)
  assert.equal(fileURLToPath(import.meta.url), '/work/assignment-build.mjs')
  assert.equal(path.resolve(process.argv[1] ?? ''), '/work/assignment-build.mjs')
  assert.deepEqual(Object.keys(os.networkInterfaces()), [])
  assert.equal(fs.statfsSync(root).type, 0x01021994)
  for (const absent of ['/mnt', '/root', '/home', '/work/C/test.db', root + '/C/test.db']) {
    assert.equal(fs.existsSync(absent), false, absent)
  }
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1')

  // source-build pre-checks, kept as they were.
  const read = file => fs.readFileSync(file)
  const { pins, ledger } = JSON.parse(read('inventory.json'))
  for (const [key, pin] of Object.entries(pins)) assert.equal(sha(read(key)), pin.sha256, key)
  const data = read('build/rows.json')
  assert.equal(sha(data), ledger)
  const rows = JSON.parse(data)
  const prefix = 'backend/dist/'
  const files = new Map(rows.filter(r => r.C && r.path.startsWith(prefix)).map(r => [r.path.slice(prefix.length), r]))

  const target = path.resolve(TARGET)
  const original = read(target)
  assert.equal(sha(original), BEFORE)
  assert.equal(pins[TARGET].sha256, BEFORE)
  const patched = patchSource(original.toString('utf8'))
  const patchedBytes = Buffer.from(patched, 'utf8')
  assert.equal(sha(patchedBytes), AFTER)
  assert.equal(read(target).equals(original), true)

  const base = path.resolve('C/backend')
  const req = createRequire(base + '/package.json')
  assert.equal(sha(read(req.resolve('typescript'))), '3ae902c92cc44dace175c0e69e13a4b0899f6983c6121d76b9ab8dd5795e7675')
  const ts = req('typescript')
  const config = ts.readConfigFile(base + '/tsconfig.json', ts.sys.readFile)
  assert(!config.error)
  const { options, fileNames, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, base,
    { noEmitOnError: true }, base + '/tsconfig.json')
  assert.deepEqual(errors, [])
  assert(options.strict && options.noEmitOnError && options.declaration && options.sourceMap && options.declarationMap)
  const types = ts.getAutomaticTypeDirectiveNames(options, ts.sys)
  assert.equal(types.length, 21)
  assert(types.includes('node'))
  assert.equal(fileNames.length, 405)

  // Only this one file is overridden, in memory. No file is written at any point.
  const host = ts.createCompilerHost(options)
  const originalReadFile = host.readFile
  let overrides = 0
  host.readFile = fileName => {
    if (path.resolve(fileName) !== target) return originalReadFile(fileName)
    overrides++
    return patched
  }
  const program = ts.createProgram(fileNames, options, host)
  const source = program.getSourceFiles().map(s => s.fileName).filter(f => f.startsWith(base + '/src/'))
  assert.deepEqual(source.map(f => path.relative(root, f)).sort(),
    Object.keys(pins).filter(name => name.startsWith('C/backend/src/') &&
      !name.startsWith('C/backend/src/research/equity-leader-grid-backtest/results-product/')).sort())
  assert.ok(overrides > 0)
  const seen = program.getSourceFiles().find(file => path.resolve(file.fileName) === target)
  assert.ok(seen)
  assert.equal(sha(Buffer.from(seen.text, 'utf8')), AFTER)
  const diagnostics = ts.getPreEmitDiagnostics(program)
  assert.equal(diagnostics.length, 0, 'TypeScript ' + diagnostics.slice(0, 6).map(d => d.code))

  const distDir = base + '/dist'
  const outputs = new Map()
  const result = program.emit(undefined, (file, text) => {
    const name = path.relative(distDir, file)
    assert(!outputs.has(name), 'duplicate output: ' + name)
    outputs.set(name, Buffer.from(text))
  })
  assert(!result.emitSkipped && !result.diagnostics.length)
  assert.equal(outputs.size, 1704)

  let unchanged = 0
  const changed = []
  for (const [name, bytes] of outputs) {
    const row = files.get(name)
    assert.ok(row && row.C, name)
    const disk = read(path.join(distDir, name))
    assert.deepEqual({ sha256: sha(disk), bytes: disk.length }, row.C, name)
    if (disk.equals(bytes)) unchanged++
    else changed.push({ name, before: { sha256: sha(disk), bytes: disk.length }, after: { sha256: sha(bytes), bytes: bytes.length } })
  }
  assert.equal(unchanged, 1702)
  assert.deepEqual(changed.map(row => row.name).sort(), [
    'services/investment-workflow/twoStrategyApplicationService.js',
    'services/investment-workflow/twoStrategyApplicationService.js.map',
  ])
  const jsName = 'services/investment-workflow/twoStrategyApplicationService.js'
  const jsArgument = onlyArgumentChanged(read(path.join(distDir, jsName)).toString('utf8'), outputs.get(jsName).toString('utf8'))

  // The disk source is still the pre-image and no emit reached the filesystem.
  assert.equal(sha(read(target)), BEFORE)
  assert.equal(read(target).equals(original), true)

  console.log('E48_ASSIGNMENT_BUILD ' + JSON.stringify({
    file: TARGET,
    before: { sha256: BEFORE, bytes: original.length },
    after: { sha256: AFTER, bytes: patchedBytes.length },
    roots: fileNames.length,
    automatic: types.length,
    strictErrors: diagnostics.length,
    emitted: outputs.size,
    unchanged,
    changed,
    jsArgument,
    overrides,
    diskUntouched: true,
  }))
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
