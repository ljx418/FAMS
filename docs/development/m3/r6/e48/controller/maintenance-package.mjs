// Assemble the readback sidecar only. No install, service or database access.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { supplement } from './maintenance-kit.mjs'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const source = fileURLToPath(new URL('../', import.meta.url))

function exact(file, expected) {
  assert.equal(fs.realpathSync(file), file)
  const stat = fs.lstatSync(file)
  assert(stat.isFile() && stat.nlink === 1 && stat.size < 4 * 1024 * 1024)
  const bytes = fs.readFileSync(file)
  assert.equal(hash(bytes), expected, file)
  return bytes
}

export function sidecar(parcel) {
  const base = fs.realpathSync(parcel) + '/'
  const sums = exact(base + 'SHA256SUMS', '334481f337cfdf3780223c5baa728ad00bb3dcc7a71a7639b3ee5efde01fea36')
  const files = new Map()
  for (const row of sums.toString().split('\n')) {
    const match = /^([0-9a-f]{64})  maintenance\/(scripts\/[a-z0-9-]+\.(?:mjs|ps1))$/.exec(row)
    if (match) files.set(match[2], exact(base + 'maintenance/' + match[2], match[1]))
  }
  assert.equal(files.size, 10)
  for (const [key, text] of supplement(name => files.get('scripts/' + name).toString())) {
    files.set('scripts/' + key, Buffer.from(text))
  }
  const plan = exact(base + 'assembly-242.json', 'ef08cbe9ac3d0081a0ea7354ea2442ce782d2240da99c8a11305a3e70083c1dc')
  const changes = exact(base + 'changes.json', '06e387db7a45aacd0d3d0d6c5b645adfcf166aa3f4bc7e5b9e3fe6ec249b1fd0')
  const ledger = Buffer.from(JSON.stringify(JSON.parse(changes).rows))
  const contract = JSON.parse(plan).plan.contract.rows
  assert.equal(ledger.length, contract.bytes)
  assert.equal(hash(ledger), contract.sha256)
  files.set('ledger.json', ledger)
  files.set('release/bplus/assembly-242.json', plan)
  for (const key of Object.keys(pins)) files.set(key, exact(source + key, pins[key]))
  const list = [...files.keys()].sort().map(k => hash(files.get(k)) + '  ' + k + '\n').join('')
  files.set('SHA256SUMS', Buffer.from(list))
  return files
}

// These are the operator modules exercised together, not a glob of the worktree.
const pins = {
  'controller/maintenance-reader.mjs':'dc8bb8bae09e6eea61242cab8688fb0ba067656da6e075f7ca2ac714f1eb4307',
  'controller/maintenance-probe.mjs':'82570613821ee0d82897d1d36f55d5c4a4c40cc7ae1d215845ba90e8f098e8b1',
  'controller/maintenance-start.mjs':'5f05946ed2276623a1a47a797bd768dd58671b8002484f116b439014025006d6',
  'controller/maintenance-session.mjs':'bfc8313094c7076ed3e7b444ba8f59a8f1a3df44d6cee80972ba14888a34932a',
  'controller/windows.mjs':'3c793fc9d043b81d010a9131fc3b3b0675b9546bdc795c615b92f8caa281e056',
  'release/legacy-history.mjs':'5ce2777b462c8feae848bf6055f7c7f5702e42982ab476c74f9be9dcbd127d51',
  'release/readback.mjs':'85baa4d4085c701edb0c6a1bc64d60f4c212b57a6dca838af3c3a2ec53448baa',
  'release/served-readback.mjs':'5df1dc04192e9ee697dfc2f6cda2514da57bdf76bd1e4bcc42bc844005ab1b68',
  'release/bplus/transition-review.json':'8182020cb3886f171bf3984a3670b52e9ca3ebc42ff01092edb8fcbd8965a2f5',
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  assert.equal(process.argv.length, 3, 'node maintenance-package.mjs PRIVATE_UNPACKED_NCR')
  assert(!process.stdout.isTTY, 'write tar.xz to a new private file, never to a terminal')
  const files = sidecar(process.argv[2])
  const root = fs.mkdtempSync('/dev/shm/fams-sidecar-')
  const dirs = ['controller', 'scripts', 'release', 'release/bplus']
  const entries = [...files.keys()].sort()
  for (const name of dirs) fs.mkdirSync(root + '/' + name, { mode:0o700 })
  for (const name of entries) {
    fs.writeFileSync(root + '/' + name, files.get(name), { mode:0o600, flag:'wx' })
  }
  const bytes = execFileSync('/usr/bin/tar', [
    '--format=ustar','--owner=0','--group=0','--numeric-owner','--mtime=@0',
    '-cJf','-','-C',root,'--',...entries,
  ], { env:{ PATH:'/usr/bin:/bin', LC_ALL:'C', XZ_OPT:'-1 -T1' }, maxBuffer:4*1024*1024 })
  for (const name of entries) {
    const path = root + '/' + name
    exact(path, hash(files.get(name)))
    fs.unlinkSync(path)
  }
  for (const name of dirs.reverse()) fs.rmdirSync(root + '/' + name)
  fs.rmdirSync(root)
  process.stdout.write(bytes)
}
