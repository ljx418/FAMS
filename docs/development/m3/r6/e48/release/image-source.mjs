// Reconstruct the file recipe from the frozen installation rows, not the compiler report.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { read, pin, sha } from '../integration/plan.mjs'
import { amended, original, patchGroupStop, script, verifySet } from '../controller/group-stop.mjs'
import { k11Identity } from './identity.mjs'

function names(root, prefix = '') {
  const dir = root + '/' + prefix
  assert.equal(fs.realpathSync(dir) + '/', dir)
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const name = prefix + entry.name
    if (entry.isDirectory()) return names(root, name + '/')
    assert(entry.isFile(), name)
    return name
  }).sort()
}

export function classify(rows, sets) {
  const groups = { compiled: [], legacy: [], phase: [], research: [], retainedOverride: [] }
  const prefix = 'backend/dist/'
  for (const row of rows) {
    if (!row.C || !row.path.startsWith(prefix)) continue
    const name = row.path.slice(prefix.length)
    const old = sets.get(name)
    if (old) assert.equal(row.N?.sha256, old.hash, name)
    if (name === 'phase-read-manifest.json') groups.phase.push(name)
    else if (name === 'services/investment-workflow/currentAdviceReadKernel.js') {
      assert(old && old.hash !== row.C.sha256)
      groups.retainedOverride.push(name)
    } else if (old && old.hash === row.C.sha256) groups[old.kind].push(name)
    else groups.compiled.push(name)
  }
  const byFile = new Map()
  const summary = {}
  for (const [kind, files] of Object.entries(groups)) {
    for (const file of files) {
      assert(!byFile.has(file), file)
      byFile.set(file, kind)
    }
    summary[kind] = { files: files.length, sha256: sha(JSON.stringify(files.sort())) }
  }
  assert.equal(byFile.size, k11Identity().files)
  const units = groups.compiled.filter(n => n.endsWith('.js')).map(n => n.slice(0, -3))
  assert.deepEqual(units.flatMap(n => ['.js', '.js.map', '.d.ts', '.d.ts.map'].map(s => n + s)).sort(),
    groups.compiled)
  return { byFile, summary, units }
}

export async function sourceLedger(work) {
  const d = work + '/d47/final/C/'
  const g = work + '/e48/plan-a-integration/'
  const run = g + 'k11-run-01/'
  const support = d + 'backend/tests/retire19/frontend/'
  const inputs = new Map()
  function take(name, source, hash) {
    assert(!inputs.has(name) && source.startsWith(work + '/'), name)
    const data = read(source, hash)
    inputs.set(name, { source: source.slice(work.length + 1), ...pin(data) })
    return data
  }
  const sets = new Map()
  for (const kind of ['research', 'legacy']) {
    const list = take('build/' + kind + '.sha256', support + kind + '.sha256')
    for (const line of list.toString().trimEnd().split('\n')) {
      const [, hash, file] = line.match(/^([a-f0-9]{64})  dist\/(.+)$/)
      if (sets.has(file)) assert.equal(sets.get(file).hash, hash)
      sets.set(file, { hash, kind })
    }
  }
  const rows = JSON.parse(read(run + 'rows.json', k11Identity().ledger))
  const { byFile, summary, units } = classify(rows, sets)
  const contract = JSON.parse(read(g + 'k11pack-11/contract.json',
    '508100dfb3b219dd23a097700aa471c79a84a16c5de2bf59659d0369a412ffc0'))
  const changes = new Map(Object.entries(contract.source))
  const increment = 'backend/src/services/trade-ledger/planExecutionService.ts'
  changes.set(increment, ['8397eccfcb43658ef9d0820b3c5deba84270970775d7f1a00a8cea3541280dbe',
    '77e38df3dbc257f3533d0f76d7126a196da312865bf302616aba03fafe6b950c'])
  function source(name) {
    if (!changes.has(name)) return take(name, d + name)
    const [before, after] = changes.get(name)
    // The two review preimages are the accepted v4 increment, not the older D47 sources.
    const previous = name.startsWith('backend/src/services/review/')
      ? work + '/e48/v4-increment/payload/root/C/' : d
    if (before) read(previous + name, before)
    else assert.equal(fs.lstatSync(d + name, { throwIfNoEntry: false }), undefined)
    const root = name === increment ? work + '/d47/release-tools/increment/payload/root/C/'
      : name.startsWith('frontend/') ? g + 'stage-01/' : run + 'payload/root/C/'
    changes.delete(name)
    return take(name, root + name, after)
  }

  take('build/lease-fix.mjs', support + 'lease-fix.mjs', '33da933f684eb3814071a3ab56d7c427fb2774ea06e1f5623354f12d3c6873a1')
  take('build/health-fix.mjs', support + 'health-fix.mjs', '9b2434b3a1904e2171cac11173d25134e96e564db673b5fc877087c08c4a8be8')
  const { leaseFix } = await import(pathToFileURL(support + 'lease-fix.mjs'))
  const declarations = names(d + 'backend/src').filter(name => name.endsWith('.d.ts'))
  const compilerInputs = [...units.map(name => name + '.ts'), ...declarations].map(name => {
    const key = 'backend/src/' + name
    const data = source(key)
    const next = leaseFix('src', name, data)
    const hashes = [sha(data), sha(next)]
    if (hashes[0] !== hashes[1]) inputs.get(key).effective = pin(next)
    return [name, hashes]
  }).sort()
  for (const name of ['package.json', 'package-lock.json', 'prisma/schema.prisma', 'tsconfig.json',
    ...names(d + 'backend/config').map(file => 'config/' + file)]) source('backend/' + name)

  const web = new Set(names(d + 'frontend/src').map(name => 'frontend/src/' + name))
  for (const file of changes.keys()) if (file.startsWith('frontend/src/')) web.add(file)
  for (const name of [...web, 'frontend/package.json', 'frontend/tsconfig.json', 'frontend/tsconfig.node.json']) source(name)
  assert.equal(changes.size, 0)
  for (const name of ['run.mjs', 'manualChunks.mjs', 'supplement.mjs', 'templates/index.html',
    'templates/postcss.config.js', 'templates/tailwind.config.js']) take('ui6/' + name, work + '/ui6/' + name)
  const mounted = read(support + 'inputs.sha256').toString().trimEnd().split('\n')
  for (const line of mounted) {
    const [, hash, name] = line.match(/^([a-f0-9]{64})  (.+)$/)
    if (name === 'frontend/src/qqq-six-chart/main.tsx' || name.startsWith('backend/scripts/research/qqq-research/'))
      take('presentation/' + name, support + 'inputs/' + name, hash)
  }
  for (const name of ['daily-portfolio-review-human-checklist.html', 'formal-release-human-checklist.html',
    'fams-user-guide.html', 'diagrams/fams-investment-workflow.html'])
    take('frontend/public/' + name, work + '/d47/final/ui6/Cguard/dist/' + name)

  const scripts = work + '/d47/verification/assembled/C/scripts'
  const old = {}, updated = {}
  for (const file of names(scripts).filter(name => name.endsWith('.mjs'))) {
    const key = 'scripts/' + file
    const bytes = take(key, scripts + '/' + file)
    old[file] = sha(bytes)
    if (file === script) inputs.get(key).maintenanceOnly = pin(patchGroupStop(bytes))
    updated[file] = inputs.get(key).maintenanceOnly?.sha256 ?? old[file]

  }
  verifySet(old, original)
  verifySet(updated, amended)
  const files = Object.fromEntries([...inputs].sort())
  return {
    files, output: Object.fromEntries([...byFile].sort()),
    summary: {
      entries: inputs.size, sha256: sha(JSON.stringify(files)), groups: summary,
      read: compilerInputs.length, sourceDigest: sha(JSON.stringify(compilerInputs)),
      transformed: Object.fromEntries(compilerInputs.filter(([, [a, b]]) => a !== b)),
      frontendSources: web.size, controller: { original, amended },
    },
  }
}
