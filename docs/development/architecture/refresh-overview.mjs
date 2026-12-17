import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const path = name => fileURLToPath(new URL(name, import.meta.url))
const generators = ['build-development-overview.mjs', 'build-development-overview-v2.mjs']
const outputs = ['fams-development-overview.html', 'fams-development-overview-v2.html','../m3/CONTRACTS.md'].map(path)
const previous = outputs.map(file => readFileSync(file))
function run(file, ...args) {
  const result = spawnSync(process.execPath, [path(file), ...args], {stdio:'inherit'})
  if (result.status !== 0) throw result.error || Error('Failed: ' + file)
}
try {
  for (const file of generators) run(file)
  run('build-development-overview.test.mjs')
  for (const file of generators) run(file, '--check')
  console.log('Overview checked at ' + new Date().toISOString())
} catch (error) {
  outputs.forEach((file, index) => {
    const temp = file + '.' + process.pid + '.restore'
    writeFileSync(temp, previous[index], {flag:'wx'})
    renameSync(temp, file)
  })
  throw error
}
