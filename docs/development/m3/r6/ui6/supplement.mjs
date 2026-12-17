import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const host = '/mnt/c/workspace/financial-asset-manager'
const adapters = {
  'feedback_revision/adapter.mjs': '47c27159c9c9e790cd5a513f9a49a91945068badefea377d0e78dc22d8a4f494',
  'deployment_v2/adapter.mjs': '40b5ce78305e004d1fe7188b556f2097bc0057e47cff20d5f8a768287006d15b',
  'app_integration/accepted-app-adapter.mjs': '33c26def90a315b1dd0d4eeeae630940a8101d8bf28e165242f3ff377d618b0c',
}
const docs = ['daily-portfolio-review-human-checklist.html', 'formal-release-human-checklist.html',
  'fams-user-guide.html', 'diagrams/fams-investment-workflow.html']

export async function supplement(work, sha) {
  const root = work + '/presentation'
  const pins = {}
  function copy(src, target, expected) {
    assert.ok(fs.lstatSync(src).isFile())
    const data = fs.readFileSync(src)
    const digest = sha(data)
    if (expected) assert.equal(digest, expected)
    const dest = root + '/' + target
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    if (!fs.existsSync(dest)) fs.writeFileSync(dest, data, { flag: 'wx' })
    assert.equal(sha(fs.readFileSync(dest)), digest)
    pins[target] = digest
    return data
  }
  for (const [file, digest] of Object.entries(adapters))
    copy(host + '/backend/scripts/research/qqq-research/' + file, file, digest)
  // Use the original, unmodified presentation input expected by the adapter; do not repin C.
  const source = 'src/qqq-six-chart/main.tsx'
  copy('R3/frontend/' + source, source, '476a1f4442c5bd981e789a1173b6b4170af5d8be0dbfc0705803df4f9f0946cc')
  const modules = path.resolve('frontend_modules')
  if (!fs.existsSync(root + '/node_modules')) fs.symlinkSync(modules, root + '/node_modules')
  assert.equal(fs.realpathSync(root + '/node_modules'), fs.realpathSync(modules))
  const { feedbackAdapter } = await import(root + '/feedback_revision/adapter.mjs')
  const { plugin } = feedbackAdapter(root, { controllerPort: '4011' })
  const virtual = plugin.resolveId('virtual:qqq-accepted-app')
  assert.equal(virtual, '\0qqq-accepted-app')
  const transformed = await plugin.transform(plugin.load(virtual), virtual)
  assert.ok(transformed.code.length)
  const outputs = docs.map(file => [file, copy(host + '/frontend/public/' + file, 'public/' + file)])
  const normal = { ...plugin, transform(code, id) {
    return id === virtual ? plugin.transform(code, id) : null
  } }
  return { normal, outputs, receipt: { pins, transformed: sha(transformed.code),
    candidateSource: sha(fs.readFileSync('C/frontend/' + source)) } }
}
