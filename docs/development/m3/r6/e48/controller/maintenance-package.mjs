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
  const sumsFile = base + 'SHA256SUMS'
  const index = fs.lstatSync(sumsFile)
  assert(index.isFile() && index.nlink === 1 && index.size < 4 * 1024 * 1024)
  const optimized = hash(fs.readFileSync(sumsFile)) === 'b8f6d6bf01998471c9d67aca98c5d63722ba391ffc73b24e74ebe94eb02b2ee9'
  const sums = exact(sumsFile, optimized ? 'b8f6d6bf01998471c9d67aca98c5d63722ba391ffc73b24e74ebe94eb02b2ee9' :
    '334481f337cfdf3780223c5baa728ad00bb3dcc7a71a7639b3ee5efde01fea36')
  const files = new Map()
  for (const row of sums.toString().split('\n')) {
    const match = /^([0-9a-f]{64})  maintenance\/(scripts\/[a-z0-9-]+\.(?:mjs|ps1))$/.exec(row)
    if (match) files.set(match[2], exact(base + 'maintenance/' + match[2], match[1]))
  }
  assert.equal(files.size, 10)
  for (const [key, text] of supplement(name => files.get('scripts/' + name).toString())) {
    files.set('scripts/' + key, Buffer.from(text))
  }
  const name = optimized ? 'assembly-317.json' : 'assembly-242.json'
  const plan = exact(base + name, optimized ? 'e1276d5a09530f6eb790090def6cea97319a422654d8072d8aa3a5d9eaac347f' :
    'ef08cbe9ac3d0081a0ea7354ea2442ce782d2240da99c8a11305a3e70083c1dc')
  const changes = exact(base + 'changes.json', optimized ? 'fa330d0b0e1768ddaa0c697590676bf273f85c5090c3fb9560450ca2fe016b50' :
    '06e387db7a45aacd0d3d0d6c5b645adfcf166aa3f4bc7e5b9e3fe6ec249b1fd0')
  const ledger = Buffer.from(JSON.stringify(JSON.parse(changes).rows))
  const contract = JSON.parse(plan).plan.contract.rows
  assert.equal(ledger.length, contract.bytes)
  assert.equal(hash(ledger), contract.sha256)
  files.set('ledger.json', ledger)
  files.set('release/bplus/' + name, plan)
  for (const key of Object.keys(pins)) files.set(key, exact(source + key, pins[key]))
  const list = [...files.keys()].sort().map(k => hash(files.get(k)) + '  ' + k + '\n').join('')
  files.set('SHA256SUMS', Buffer.from(list))
  return files
}

// These are the operator modules exercised together, not a glob of the worktree.
const pins = {
  'controller/maintenance-reader.mjs':'b8e29ea5bd921d811aa3a53a4a5965717e5e48216dd361faa641494089d28b6e',
  'controller/maintenance-probe.mjs':'3dfa50870634b85fa5a0d9c426cfcf391aeab11bcfaf9ed26ca1acbb0ff3913d',
  'controller/maintenance-start.mjs':'5f05946ed2276623a1a47a797bd768dd58671b8002484f116b439014025006d6',
  'controller/maintenance-session.mjs':'0468ccafca15ceb315117e2fe71241866c4b4ec1a5c46a641980afcdeb683af0',
  'controller/windows.mjs':'c64b53e8b27925d712b9c56a973d701567640b99c64211482c71a24faf6176e8',
  'release/legacy-history.mjs':'fc3b1701477943f9d6c1e8092fdf75cec27bda4fb65d7c485a88742ead0e052c',
  'release/readback.mjs':'920e57a4ff7659b0a8192029d9683dea24f6b9b93e71314b5d239b58bae1a2c2',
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
