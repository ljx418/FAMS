// Only the fixture changes. Keep the candidate, product overlays and old suite immutable.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { k11LimitKiB } from '../release/matrix.mjs'
import { usedKiB, withStageLock } from '../release/stage-k11.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const pins = JSON.parse(fs.readFileSync(new URL('./detail-hooks.json', import.meta.url)))
const base = 'file:///work/C/backend/src/'
const operation = base + 'services/operation/operationService.ts'
const review = base + 'services/review/dailyReviewService.ts'

// r2route intercepts even transitive dependencies under src. Only the real
// reader's own static imports are added; no fixture provides a query result.
export function additions(file, ctx, next) {
  assert(Object.hasOwn(pins, file))
  const parents = file === 'r3auth.test.ts' ? [operation, review]
    : /^r2(operation|route)/.test(file) ? [operation] : [review]
  const allow = (urls, ids) => 'if (' + JSON.stringify(urls) + '.includes(' + ctx +
    '.parentURL ?? "") && ' + JSON.stringify(ids) + '.includes(id)) return ' + next
  const rows = [allow(parents, ['../../db/detailReads.js'])]
  if (file === 'r2route.test.ts') {
    rows.push(allow([base + 'db/detailReads.ts'], ['@prisma/client', '../startupRecovery.js', './prisma.js']))
    rows.push(allow([base + 'db/prisma.ts'], ['dotenv/config', '@prisma/client', './databaseUrl.js', './taskRecoveryMode.js']))
    rows.push(allow([base + 'db/databaseUrl.ts'], ['../../../scripts/fams-environment-boundary.mjs']))
  }
  return rows
}

export function adapt(file, source) {
  assert.equal(sha(source), pins[file], file)
  const matches = [...source.matchAll(/resolve\(id[^,\n]*,\s*(ctx|context)[^\n]*\) \{\n/g)]
  assert.equal(matches.length, 1)
  const [signature, ctx] = matches[0]
  const next = signature.includes('next)') ? 'next(id, ' + ctx + ')' : 'next(id)'
  const insert = additions(file, ctx, next).map(line => '    ' + line + '\n').join('')
  return source.replace(signature, () => signature + insert)
}

function read(file, pin) {
  assert.equal(fs.realpathSync(file), file)
  assert(fs.lstatSync(file).isFile())
  const src = fs.readFileSync(file, 'utf8')
  assert.equal(sha(src), pin, file)
  return src
}

function replaceOnce(source, before, after) {
  assert.equal(source.split(before).length, 2, before)
  return source.replace(before, () => after)
}

export function prepare(work, folder) {
  assert.match(folder, /^k11hooks-\d{2}$/)
  const root = work + '/e48/plan-a-integration'
  const inputs = JSON.parse(read(fileURLToPath(new URL('../release/k11-inputs.json', import.meta.url)),
    '6491c1b5223c0aef6438c22fcc1208bc06a3dceb1ac6a5211bde019565c6959f'))
  const files = {}
  for (const [file, pin] of Object.entries(pins)) {
    assert.match(file, /^[\w-]+\.test\.ts$/)
    files[file] = adapt(file, read(work + '/d47/final/C/backend/tests/' + file, pin))
  }
  const digests = Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha(bytes)]))
  const fixtureId = sha(JSON.stringify(digests))
  const before = read(root + '/k11-run-01/entry.sh', '85ae83956e9c7ca223ef5619c805b84677d53479093b0c64e87e0f108c704047')
  const marker = 'incled="$E48_G6/rows.json"'
  const patch = [
    'case "${!#}" in',
    ...Object.keys(pins).map(file => '  tests/' + file + ') pre=' + pins[file] + '; post=' + digests[file] + ' ;;'),
    '  *) pre=none; post=none ;;',
    'esac',
    'if [[ $pre != none ]]; then',
    '  src="${E48_G6%/*}/' + folder + '/$(basename "${!#}")"',
    '  dst="$r/work/C/backend/${!#}"',
    '  [[ -f $src && ! -L $src && -f $dst && ! -L $dst && $(stat -c %h "$dst") = 1 ]] || exit 9',
    '  [[ $(sha256sum "$dst" | cut -c 1-64) = "$pre" && $(sha256sum "$src" | cut -c 1-64) = "$post" ]] || exit 9',
    '  cp "$src" "$dst"',
    '  [[ $(sha256sum "$dst" | cut -c 1-64) = "$post" ]] || exit 9',
    'fi',
    'echo "E48_K11_HOOKS ' + fixtureId + ' $post"',
  ].join('\n')
  files['entry.sh'] = replaceOnce(before, marker, patch + '\n' + marker)
  for (const [name, pin] of Object.entries(inputs.matrix.scripts)) {
    files[name] = read(root + '/k11suite-11/' + name, pin)
  }
  let script = files['matrix.mjs']
  const edit = (key, value) => { script = replaceOnce(script, key, value) }
  edit('export const layers = {', 'const fixtures = ' + JSON.stringify(digests) +
    "\nexport const layers = {\n  hooks: '" + fixtureId + "',")
  edit('return { work, space, root, heavy, runner, variables, rows }',
    "const suite = root + '/" + folder + "'\n  verified(suite + '/entry.sh', '" + sha(files['entry.sh']) +
    "')\n  return { work, space, root, heavy, runner: suite, variables, rows }")
  const ledger = "assert.equal(one(lines, 'E48_G6_LEDGER_INSTALLED '), layers.ledger)"
  edit(ledger, ledger + "\n  assert.equal(one(lines, 'E48_K11_HOOKS '), layers.hooks + ' ' + (fixtures[test] ?? 'none'))")
  edit('function run(spec, dir, row) {', 'export function run(spec, dir, row) {')
  files['matrix.mjs'] = script
  return { files, fixtureId }
}

async function stage(work, space, folder, mode) {
  assert(['--check', '--stage', '--verify'].includes(mode))
  await withStageLock(work, space, (root, checkLock) => {
    const { files, fixtureId } = prepare(work, folder)
    const directory = root + '/' + folder
    const entries = Object.entries(files)
    const inputs = entries.reduce((kib, [, data]) => kib + 4 * Math.ceil(Buffer.byteLength(data) / 4096), 4)
    const used = usedKiB(work, space)
    const report = { fixtureId, inputs, used, files: Object.fromEntries(entries.map(([k, v]) => [k, sha(v)])) }
    if (mode !== '--verify') {
      assert.equal(fs.lstatSync(directory, { throwIfNoEntry: false }), undefined)
      // One probe of each affected case plus a full, independent 108-unit run.
      assert(used + inputs + 384 + 3072 < k11LimitKiB, 'insufficient reserve')
      if (mode === '--check') return console.log(JSON.stringify(report))
      const disk = fs.statfsSync(root)
      assert(disk.bavail * disk.bsize > 1024 ** 3)
      checkLock()
      fs.mkdirSync(directory, { mode: 0o700 })
      for (const [file, src] of entries)
        fs.writeFileSync(directory + '/' + file, src, { flag: 'wx', mode: 0o400 })
      assert(usedKiB(work, space) <= used + inputs)
    }
    assert.equal(fs.realpathSync(directory), directory)
    assert.deepEqual(fs.readdirSync(directory).sort(), Object.keys(files).sort())
    for (const [name, digest] of Object.entries(report.files)) {
      const file = directory + '/' + name
      read(file, digest)
      if (name === 'entry.sh') execFileSync('/usr/bin/bash', ['-n', file])
      else execFileSync(process.execPath, ['--experimental-strip-types', '--check', file])
    }
    console.log(JSON.stringify(report))
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 6)
  await stage(...process.argv.slice(2))
}
