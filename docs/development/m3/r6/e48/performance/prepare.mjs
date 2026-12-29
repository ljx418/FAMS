import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { plan } from '../regression/matrix.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const files = {
  "r6perf.test.ts": "f71a42edc8c4b9cbee3bf50872e051b475576305dd53eb9dcaeaa2ea1d5ea824",
  "r6perfSource.test.ts": "a1ad32f8e2d4d554f5ca79e2ff8c67020434a21ff17c577cc511572e1c70b511",
  "r6perfSuite.ts": "0e21e8fb98cf376ef3b84b4e4811bbc7a597ca29930bb52949bf707f0c551e88",
  "r6switchServer.ts": "252fb2c90ff44e662843dd4247239a4f0800bfa308af261a30e5a5bde7a0c94b",
  "r6switchEvidence.ts": "932f5bc8ea835d575b3a113683656eb24f7bd794b63f6639ac23a67fe368261a"
}
const regions = {
  reads: [11,36,"6db78a096e5533d7de1cf9db6e748b523366f157ec1ef89f0b0ef3a9956ce202"],
  holdings: [37,49,"810e611fb2967cc2c7eb5820a81c4527cb82535cb8c100c4717a29857e6885b2"],
  facts: [50,57,"d65ced38e494a6d462cfca49bd53d0a29a3d823bee97d284fd5dd3c50e00739c"],
  entry: [58,68,"a1ec2247611d721cf130a8368ca9b72ae4b902233bb04a4e5a5e0e8e7bb53969"],
  percentile: [69,72,"3417cf9f084b22977ed8781c60bd7d2e0e9f8b35f0c92aa1152b6f87bf65cae8"],
  seedSequence: [77,80,"d8950cd2082513005f32b2a32544b8e351a1fb98d386ba7b3891cdd12204ce4b"],
  check: [81,85,"442291b4b7d33c0016143371cd0db2d033a2b8d009250c49a778ec253d60fd5f"],
  startTree: [92,97,"f9c4417192d7f4a7f3d1948c5f5c9a5b67d0a7c17d0ab3bc771a85e3491403a5"],
  rotateClock: [102,112,"1bef58df5916530412dd3ddf1f3700e1dda37273fa4315e0cc76101772828d1e"],
  isolation: [29,69,"a46c25fbdfa181330a3b7022065e23e4ca0ee8ae63cbb28cba3e6e605cbb1184"],
  start: [149,218,"6d1607d9a3e0c5db960630fcfb9fd1366a964f78b8fc11f326e00af78b8d26a6"],
  seed: [11,46,"bdd211855105d7e0193a9b232e368e74ee87f2fd9be772e471dc3489a72ddbff"],
}

export function derive(inputs, order) {
  assert(['NC', 'CN'].includes(order))
  for (const [name, digest] of Object.entries(files)) assert.equal(sha(inputs[name]), digest, name)
  const suite = inputs['r6perfSuite.ts']
  const verbatim = {}
  for (const [key, [first, last, digest]] of Object.entries(regions)) {
    const file = key === 'seed' ? 'r6switchEvidence.ts' :
      ['start', 'isolation'].includes(key) ? 'r6switchServer.ts' : 'r6perfSuite.ts'
    const part = inputs[file].split('\n').slice(first - 1, last).join('\n')
    assert.equal(sha(part), digest, key)
    if (file === 'r6perfSuite.ts') verbatim[key] = part
  }
  // Capture only outside the original timer. The sample includes the original
  // assertion; failures retain both duration and error, even in the warm-up.
  let code = suite
  function change(before, after) {
    assert.equal(code.split(before).length, 2, before)
    code = code.replace(before, () => after)
  }
  change('const hotCount = 60', 'const hotCount = 300')
  if (order === 'CN') change("['N', 'C'] as const", "['C', 'N'] as const")
  change('      // 首轮冷读', `      const samples: [number, number, number, number, string | null][] = []
      const seenErrors = names.map(() => 0)
      // 首轮冷读`)
  const append = '          if (i >= 0) sample.hot.push(ms)'
  change(append, append + `
          const failed = sample.errors.length > seenErrors[k]
          samples.push([i, k, at - begin, ms, failed ? sample.errors.at(-1)! : null])
          seenErrors[k] = sample.errors.length`)
  const finish = '      for (const [k, name] of names.entries()) {'
  change(finish, `      const valid = samples.find(item => item[4] === null)
      log({ raw: 'G6', order: '${order}', tree, readyMs, names,
        firstValidMs: valid ? valid[2] + valid[3] : null, samples })
` + finish)
  for (const [key, part] of Object.entries(verbatim)) assert.equal(code.split(part).length, 2, key)
  return code
}

export function performanceInputs(work) {
  const inputs = {}
  for (const name of Object.keys(files)) {
    const file = work + '/d47/final/C/backend/tests/' + name
    assert.equal(fs.realpathSync(file), file)
    inputs[name] = fs.readFileSync(file, 'utf8')
  }
  const output = {}
  for (const order of ['NC', 'CN']) {
    output['r6perfSuite' + order + '.ts'] = derive(inputs, order)
    output['r6perf' + order + '.test.ts'] = inputs['r6perf.test.ts'].replace('Suite.js', 'Suite' + order + '.js')
      .replace('N/C:', order + ' 300:')
  }
  return { inputs, output }
}

function prepare(work, space, batch) {
  const spec = plan(work, space)
  assert.match(batch, /^perf-\d{2}$/)
  const dir = spec.root + '/' + batch
  assert.equal(fs.realpathSync(spec.root), spec.root)
  const { inputs, output } = performanceInputs(work)
  for (const file of ['wall-clock.ts', 'r6journeyResearch.test.ts', 'rows.json']) {
    output[file] = fs.readFileSync(spec.runner + '/' + file)
  }
  const shell = fs.readFileSync(spec.runner + '/entry.sh', 'utf8')
  const anchor = 'incled="$E48_G6/rows.json"'
  assert.equal(shell.split(anchor).length, 2)
  // Recheck the bytes inside the isolated install; never touch the original suite.
  const additions = []
  const checks = Object.entries({ ...inputs, ...output }).filter(([name]) => name.endsWith('.ts'))
  for (const [name, data] of checks) {
    const file = '"$r/work/C/backend/tests/' + name + '"'
    if (name.startsWith('r6perf') && Object.hasOwn(output, name)) {
      additions.push('[[ ! -e ' + file + ' ]] || exit 9', 'cp "$E48_G6/' + name + '" ' + file)
    }
    additions.push('[[ "$(sha256sum ' + file + ' | cut -d" " -f1)" = ' + sha(data) + ' ]] || exit 9')
  }
  const binding = sha(JSON.stringify(checks.map(([n, b]) => [n, sha(b)])))
  additions.push('echo "G6_PERF_BYTES ' + binding + '"')
  output['entry.sh'] = shell.replace(anchor, () => additions.join('\n') + '\n' + anchor)
  fs.mkdirSync(dir, { mode: 0o700 })
  const hashes = {}
  for (const [name, data] of Object.entries(output)) {
    fs.writeFileSync(dir + '/' + name, data, { flag: 'wx', mode: 0o400 })
    hashes[name] = sha(fs.readFileSync(dir + '/' + name))
    assert.equal(hashes[name], sha(data))
  }
  return { binding, files, regions, hashes }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(prepare(...process.argv.slice(2)), null, 2))
}
