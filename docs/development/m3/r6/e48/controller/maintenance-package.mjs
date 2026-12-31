// Assemble the readback sidecar only. No install, service or database access.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { supplement } from './maintenance-kit.mjs'
import { probeFiles } from './maintenance-probe.mjs'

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
  const digest = hash(fs.readFileSync(sumsFile))
  const release = [
    { batch:242, sums:'334481f337cfdf3780223c5baa728ad00bb3dcc7a71a7639b3ee5efde01fea36',
      assembly:'ef08cbe9ac3d0081a0ea7354ea2442ce782d2240da99c8a11305a3e70083c1dc',
      changes:'06e387db7a45aacd0d3d0d6c5b645adfcf166aa3f4bc7e5b9e3fe6ec249b1fd0' },
    { batch:317, sums:'b8f6d6bf01998471c9d67aca98c5d63722ba391ffc73b24e74ebe94eb02b2ee9',
      assembly:'e1276d5a09530f6eb790090def6cea97319a422654d8072d8aa3a5d9eaac347f',
      changes:'fa330d0b0e1768ddaa0c697590676bf273f85c5090c3fb9560450ca2fe016b50' },
    { batch:323, sums:'582b177eb8c6c5183681c1f63bca7a1bdd342cb49ea1df02830bffeaedddc3b1',
      assembly:'1d343dff76c45fc86f22282514a83b07901d4655806d0d3c21c852097a1ad14e',
      changes:'dc26b4e7eda1961f6a1ad2665ac9bd1cbe9886e78cc70cadb1e30ac58996dd4e' },
    { batch:328, sums:'c353b8303eada90e5de8afbbd134358d44c2b554370d19a10d59a262e39588a9',
      assembly:'1b71169d9c286b1d775fc0b9b6419a74173c6930ca280896e38433a2845bff9b',
      changes:'4f60551efd2d8293cd75da878a6f3d59dfa38ad8496b104cc8b7e7237ff1e731' },
    { batch:330, sums:'453c5fd87c6dedab3cafa217a35d157c2bf2f30562c16d55661f07de538a293d',
      assembly:'821b08f3ee7c80b7a79d4561a268bdf038c2dfb44bfd34d46c689f9a4bc418e5',
      changes:'b4b9d32fc9820525c0368cf76dfc67c51a4afa96f300fc56576965e4f79e4ea1' },
    { batch:331, sums:'77016314261ae53a32e6a00e9fd49b5aee793c108dcd530d448890928cf48d0a',
      assembly:'57517d3a4a94a784b2c81e7760ec17f9a94fdd0f5722a05fa975db81398e7392',
      changes:'6fa48c77681a94d8fb2ba6c6bc01e2f1f5f8b78deb5dea4d2c71e76661c682a1' },
    { batch:336, sums:'25a23de37acc0aea4478b18250659b5dcc557b074d86ac9d3eb56538b66ae37c',
      assembly:'9fcf4495ea22fda45acd5431c8b4235f1e0cc975e97ed556938649f76cd01453',
      changes:'fd817e4f2b40b578e0739e344e2e4c3dba29490545d4728038c639b2ef534ed9' },
    { batch:339, sums:'219e6028ac8445846f34c313d7554bedc17e3149f928d1b99ab9b6bf9e974454',
      assembly:'68aaf0d476260c948db12795269013bb26741c9d1f727910d6117097e43f1c7a',
      changes:'4c89602560465e23a71fc80d554ff25bd1d356546c91f8c2e8421cfc8e1f491b' },
    { batch:340, sums:'9037040c5a5f6576ebd7f7be12b12a0c8a254e8fcb3fce79ab0a4162914ba301',
      assembly:'f5453d919deea08fff8be38721d1addb4bd43308dd4eb1a6989ac6a9bfbb845a',
      changes:'8d6083ed363d2b868b179c30cf67ab4e3ac44cb0f53a93b5db593f20dbd6be29' },
    { batch:338, sums:'4630e9f4a13f2f6be3d32705c91868061d4261cdd391477d30de0d6dd89b6b28',
      assembly:'46f65213eaf841603e37cec2a4ebb6b7d0b17c4bd337ecde083a3a512674c3e8',
      changes:'eb79a1f5b81b919afb28296fa5532f3677b0a85888dd8fa5458cc34b0643cb05' },
    { batch:337, sums:'f9b00d6f74758f532094a7559d46f211c8494a223045f994bd292f46f49b857b',
      assembly:'30ea8a86201cc8acb1fd4bf6e1f72d7d85d8bddd2ef370bdf338e297adbe9b8b',
      changes:'53ca136d01d48bc641a2a530e33d3dd1c8a61c84b9d5ea6d3a797ab5656f59d1' },
  ].find(item => item.sums === digest)
  assert(release, 'UNBOUND_PACKAGE')
  const sums = exact(sumsFile, release.sums)
  const files = new Map()
  for (const row of sums.toString().split('\n')) {
    const match = /^([0-9a-f]{64})  maintenance\/(scripts\/[a-z0-9-]+\.(?:mjs|ps1))$/.exec(row)
    if (match) files.set(match[2], exact(base + 'maintenance/' + match[2], match[1]))
  }
  assert.equal(files.size, 10)
  for (const [key, text] of supplement(name => files.get('scripts/' + name).toString())) {
    files.set('scripts/' + key, Buffer.from(text))
  }
  const name = 'assembly-' + release.batch + '.json'
  const plan = exact(base + name, release.assembly)
  const changes = exact(base + 'changes.json', release.changes)
  const { rows } = JSON.parse(changes)
  const ledger = Buffer.from(JSON.stringify(rows))
  const contract = JSON.parse(plan).plan.contract.rows
  assert.equal(ledger.length, contract.bytes)
  assert.equal(hash(ledger), contract.sha256)
  for (const role of ['N','C','R']) probeFiles(rows, role)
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
  'controller/maintenance-probe.mjs':'2199cf19396bb5676efbd194f975e90fd0d59c4ae44e5a09931a7c7c0da97ef9',
  'controller/maintenance-start.mjs':'5f05946ed2276623a1a47a797bd768dd58671b8002484f116b439014025006d6',
  'controller/maintenance-session.mjs':'0468ccafca15ceb315117e2fe71241866c4b4ec1a5c46a641980afcdeb683af0',
  'controller/windows.mjs':'c64b53e8b27925d712b9c56a973d701567640b99c64211482c71a24faf6176e8',
  'release/legacy-history.mjs':'1297bde59a5cd1b2c908dcfca9885cb5232c57ae25f9ff25a740135e3384b1f2',
  'release/readback.mjs':'a23650f429e27df8214daad39de6ed7bc8483b8e8bbfa7993c975233a3d96bcd',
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
