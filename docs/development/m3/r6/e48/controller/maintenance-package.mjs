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
  'controller/maintenance-reader.mjs':'90277fd5bbe1b82935e507b16f2c52ed7dfb17619dc6bd0836c100f2cb5d0a5f',
  'controller/maintenance-probe.mjs':'894fd76608e343b761ce912e039a98dfefbf26cfe0089e456928a5fd5fcfd679',
  'controller/maintenance-start.mjs':'5f05946ed2276623a1a47a797bd768dd58671b8002484f116b439014025006d6',
  'controller/maintenance-session.mjs':'e55f82fc4184f916bbcb2a1f43dbc0ca0658fbd88b8c5ece5d2aa8c017d64d2d',
  'controller/windows.mjs':'b1441f4e3b548d40d03e4d6d1561ef4902a462e293674cee3f02fd6d2b508d06',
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
