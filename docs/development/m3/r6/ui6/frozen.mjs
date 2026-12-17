import assert from 'node:assert/strict'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

export function extract(work, sha, remaining) {
  const archive = '/home/administrator/.local/state/fams/m2-20261216/installed.tar.gz'
  const dir = work + '/Nbaseline'
  const tar = (...args) => execFileSync('/usr/bin/tar', args, { maxBuffer: 60 * 1024 * 1024 })
  const listing = tar('-tzvf', archive, '--wildcards', 'frontend/dist/index.html', 'frontend/dist/assets/*.js',
    'frontend/dist/assets/*.css', 'frontend/package*.json').toString()
  const sizes = new Map()
  for (const line of listing.trimEnd().split('\n')) {
    const fields = line.split(/\s+/)
    const name = fields[5]
    assert.equal(fields.length, 6)
    assert.ok(line.startsWith('-') && !sizes.has(name))
    assert.match(name, /^frontend\/(package(-lock)?\.json|dist\/(index\.html|assets\/[\w.-]+\.(js|css)))$/)
    sizes.set(name, Number(fields[2]))
  }
  const files = new Map()
  const pending = new Set(['frontend/dist/index.html', 'frontend/package.json', 'frontend/package-lock.json'])
  let total = 0
  while (pending.size) {
    const batch = [...sizes.keys()].filter(name => pending.has(name))
    assert.equal(batch.length, pending.size)
    pending.clear()
    // GNU tar emits members in archive order. Never unpack links or untrusted paths.
    const data = tar('-xzOf', archive, ...batch)
    let offset = 0
    for (const name of batch) {
      const item = data.subarray(offset, offset + sizes.get(name))
      offset += item.length
      assert.equal(item.length, sizes.get(name))
      files.set(name, item)
      if (!name.startsWith('frontend/dist/')) continue
      const source = item.toString()
      for (const path of sizes.keys()) {
        if (path.startsWith('frontend/dist/assets/') && !files.has(path) && !batch.includes(path)
          && source.includes(path.split('/').pop())) pending.add(path)
      }
    }
    assert.equal(offset, data.length)
    total += offset
    assert.ok(total < remaining - 1024 * 1024)
  }
  const hashes = {}, input = {}
  fs.mkdirSync(dir)
  fs.mkdirSync(dir + '/dist/assets', { recursive: true })
  for (const [name, data] of files) {
    const key = name.slice('frontend/'.length)
    if (key.startsWith('dist/')) hashes[key.slice(5)] = sha(data)
    else input[key] = sha(data)
    fs.writeFileSync(dir + '/' + key, data, { flag: 'wx', mode: 0o400 })
  }
  const lock = JSON.parse(files.get('frontend/package-lock.json'))
  const dependencies = Object.fromEntries(['typescript','vite','react','antd','echarts'].map(name =>
    [name, lock.packages['node_modules/' + name]?.version]))
  const receipt = { version: 'Nbaseline', archive, input, hashes, total, dependencies, strictErrors: null }
  fs.writeFileSync(dir + '/receipt.json', JSON.stringify(receipt, null, 2), { flag: 'wx' })
  console.log({ total, inputs: input, files: Object.keys(hashes).length, index: hashes['index.html'], dependencies })
}
