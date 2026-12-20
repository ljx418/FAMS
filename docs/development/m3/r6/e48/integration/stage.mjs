// Stage only the isolated tools. Inputs are read-only; the target must be new.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, sha } from './plan.mjs'

const [tools, host, frontend, dest] = process.argv.slice(2)
assert.equal(process.argv.length, 6, 'expected: E48-tools H5-increment UI6-frontend new-tools')
const here = fileURLToPath(new URL('.', import.meta.url))
const old = read(path.join(tools, 'e48-v4-ledger-isolate.sh'),
  '5a09d4f4d5f5c11543107e040165bca92da1065513832d2f21677bbadfa416d6').toString()
read(path.join(tools, 'e48-v4-ledger-entry.sh'), '9400bbb69711d7baf4098b9a77d721c2e07bacc059ad7608797d02ae8ed9925f')
read(path.join(host, 'files.txt'), 'e2c512980cd08d7059c2c999585ec0388d7bf8ba5f14b763215d5dc6a75d20a0')
const projection = JSON.parse(read(path.join(here, '../ui6-projection.json'),
  'b8617e665afab254a237acf944a282c4fa79040838025a1f0e64a93769ef9d11'))
const marker = 'step linkaudit node /tmp/d47f/d47f-linkaudit.mjs audit /tmp/root'
assert.equal(old.split(marker).length, 2)
const steps = [
  marker,
  'step assemble node /tmp/v4tools/e48-v4-assemble.mjs --root /tmp/root --increment /tmp/inc47 --out /tmp/assembled',
  'step verify-layers node /tmp/v4tools/e48-v4-verify-trees.mjs --root /tmp/root --assembled /tmp/assembled --out /tmp/out/v4-layers.json',
  'step owneraudit node /tmp/d47f/d47f-owneraudit.mjs --root /tmp/root --out /tmp/out/owner-audit.json',
  'step g6-install node /tmp/e48tools/install.mjs'
]
const stage = old.replace(marker, steps.join('\n'))
const files = new Map()
function add(rel, data) {
  assert(!files.has(rel) && rel === path.normalize(rel) && !path.isAbsolute(rel) && !rel.startsWith('..'))
  files.set(rel, data)
}
add('e48-v4-ledger-isolate.sh', Buffer.from(stage))
add('e48-v4-install-proof.mjs', read(path.join(tools, 'e48-v4-install-proof.mjs'),
  '32f23ca5f8bf2a36a1f74613765b5006cec07dabdb7377154cac9605fbcf48b3'))
add('plan.mjs', read(path.join(here, 'plan.mjs')))
add('install.mjs', read(path.join(here, 'install.mjs')))
const spec = read(path.join(here, 'contract.json'), 'f0c894ce0722918fe38534311ce19cfeaa97620fd5e30af7f00404e79f803e77')
add('contract.json', spec)
for (const [file, [, hash]] of Object.entries(JSON.parse(spec).source)) {
  const src = file.startsWith('frontend/') ? path.join(frontend, file.slice(9)) : path.join(host, 'payload/root/C', file)
  add(file, read(src, hash))
}
for (const [key, expected] of Object.entries(projection.frontend.hashesAndBytes)) {
  const data = read(path.join(frontend, 'dist', key), expected.sha256)
  assert.equal(data.length, expected.bytes)
  add('frontend/dist/' + key, data)
}
const ledger = read(path.join(host, 'payload/root/C/backend/tests/retire19/rows.json'),
  'b98537efc7e36c0a9dfc985162091bbc392ba25923a4a1871acbfc7d1928911e')
add('host-rows.json', ledger)
for (const role of ['C', 'R']) {
  for (const ext of ['js', 'js.map']) {
    const rel = 'platform/account-context/applicationHost.' + ext
    const digest = JSON.parse(ledger).find(row => row.path === 'backend/dist/' + rel)[role].sha256
    add(role + '/backend/dist/' + rel, read(path.join(host, 'payload', role === 'C' ? 'root/build.ready' : 'assembled-R', rel), digest))
  }
}
assert.equal(files.size, 76)
fs.mkdirSync(dest, { mode: 0o700 })
const hashes = {}
for (const [rel, data] of files) {
  const file = path.join(dest, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data, { flag: 'wx', mode: 0o600 })
  hashes[rel] = sha(read(file, sha(data)))
}
console.log(JSON.stringify({ count: files.size, manifest: sha(JSON.stringify(hashes)), entry: hashes['e48-v4-ledger-isolate.sh'] }))
