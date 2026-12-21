// Bind the two-slot experiment to the previously verified K11L controller.
// Compare every materialized target to the independent source resolver first.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { isolatedInputs } from '../navigation/proxy-prepare.mjs'
import { amended, original as preimage, patchGroupStop } from '../controller/group-stop.mjs'
import { prestage } from './prestage.mjs'
import { stageTools } from './stage-tools.mjs'
import { layout } from './slots.mjs'

const driver = 'e48-control-k11.mjs'
const origin = '/work/C/backend/tests/retire19/frontend/steps.mjs'

export async function reconcile(work) {
  const {manifest,ledger} = await prestage(work)
  const module = work + '/d47/final' + origin.slice('/work'.length)
  read(module, '186a75a8e5b1f3f34fe2c228ed7336ad649c5e0a7e2ca107ad9c3b2f33e64086')
  const rows = JSON.parse(read(work + '/e48/plan-a-integration/k11-run-01/rows.json',ledger))
  const plan = layout(rows,(await import(pathToFileURL(module))).steps)
  for (const role of ['N','C','R']) {
    const strip = tree => Object.fromEntries(Object.entries(tree)
      .map(([p,{sha256,bytes}])=>[p,{sha256,bytes}]))
    assert.deepEqual(strip(plan[role]),strip(manifest[role]))
  }
  return plan.summary
}

function edit(source, from, to) {
  const parts = source.split(from)
  assert.equal(parts.length,2,from)
  return parts.join(to)
}

export function slotInputs(work) {
  const inputs = isolatedInputs(work)
  assert.equal(sha(inputs[driver]),'019e0b5f3a7249192318f43523c4653812006ac67a147b1f874fab0c98b0a310')
  let source = inputs[driver].toString()
  // Reuse the exact transformer, not a second persistent 12 KiB copy.
  assert.equal(sha(inputs['maintenance-safety.mjs']), amended)
  delete inputs['maintenance-safety.mjs']
  source = edit(source,'fs.copyFileSync("/work/e48-tools/maintenance-safety.mjs", stagedSafety, fs.constants.COPYFILE_EXCL)',[
    '{',
    '  const original = ' + JSON.stringify(preimage),
    '  const amended = ' + JSON.stringify(amended),
    patchGroupStop.toString(),
    '  fs.writeFileSync(stagedSafety,patchGroupStop(fs.readFileSync(safetyPath)),{flag:"wx",mode:0o400})',
    '}',
  ].join('\n'))
  source = edit(source,'const isolation = verifyIsolation()',[
    'import { steps as slotSteps } from ' + JSON.stringify(origin),
    'import { prepareSlots } from "./slots.mjs"',
    'const isolation = verifyIsolation()',
    'const attachSlot = prepareSlots(slotSteps)',
    'let wrote = false, mounted = null',
  ].join('\n'))
  source = edit(source,"    log({ phase: 'after-C-write', effects: afterCWrite, evidence: cEvidence })",[
    '    assert.deepEqual(receipt.findings, [])',
    '    wrote = true',
    "    log({ phase: 'after-C-write', effects: afterCWrite, evidence: cEvidence })",
  ].join('\n'))
  const first = source.indexOf('  try { umount(APP_DIST)')
  const last = source.indexOf("  mount(['-o', 'remount,bind,ro', APP_DIST])")
  assert(first > 0 && last > first)
  source = edit(source,source.slice(first,last),[
    '  const owner = p => [fs.statSync(p).dev, fs.statSync(p).ino]',
    '  if (mounted) {',
    '    assert.deepEqual(owner(APP_DIST), mounted)',
    '    umount(APP_DIST)',
    '  }',
    '  assert.equal(fs.readFileSync("/proc/self/mountinfo", "utf8").split("\\n").some(l => l.split(" ")[4] === APP_DIST), false)',
    '  const dir = attachSlot(version, wrote)',
    '  mounted = owner(dir)',
    '  mount(["--bind", dir, APP_DIST])',
    '  assert.deepEqual(owner(APP_DIST), mounted)',
    '',
  ].join('\n'))
  inputs[driver] = Buffer.from(source)
  // No second copy path or hidden replacement of bytes behind the preview.
  const assets = 'proxy-assets.mjs'
  const original = inputs[assets].toString().split('export function switchWeb(')
  assert.equal(original.length,2)
  inputs[assets] = Buffer.from(original[0] + [
    'let prior = new Map()',
    'export function switchWeb(files, sequence) {',
    '  assert.equal(process.cwd(), "/work/C/backend")',
    '  assert.equal(fs.realpathSync(dist),dist)',
    '  let matched = 0',
    '  for (const file of files) {',
    '    const raw = fs.readFileSync(dist + "/" + file.name)',
    '    assert.equal(raw.length,file.bytes)',
    '    assert.equal(sha(raw),file.sha256)',
    '    if (prior.get(file.name) === file.sha256) matched++',
    '    else assert(!file.retained)',
    '  }',
    '  prior = new Map(files.map(file => [file.name, file.sha256]))',
    '  return matched',
    '}',
  ].join('\n'))
  const scope = 'proxy-scope.mjs'
  inputs[scope] = Buffer.from(edit(inputs[scope].toString(),'reused, requests','matchingBytes: reused, requests'))
  inputs['slots.mjs'] = read(fileURLToPath(new URL('slots.mjs',import.meta.url)))
  for (const name of [driver,assets,scope,'slots.mjs'])
    execFileSync(process.execPath,['--input-type=module','--check'],{input:inputs[name]})
  return inputs
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [,,work,space,batch,mode] = process.argv
  assert.match(batch,/^slots-\d{2}$/)
  const summary = await reconcile(work)
  console.log(JSON.stringify(summary))
  await stageTools(work,space,batch,mode,slotInputs,driver)
}
