// P28 checks only. Keep the existing detached C84 installer byte for byte up to
// probe selection. Run no business request and do not enable a model in D47f.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../../integration/plan.mjs'
import { parentReserveKiB, stageTools } from '../../release/stage-tools.mjs'
import { usedKiB } from '../../release/stage-k11.mjs'
import { k11LimitKiB } from '../../release/matrix.mjs'

const before = 'a613a4319434a907b9f0a43a7bc02a882914dbf12ee2162ee3d9ae1ebd5c7b52'
const originalAudit = '53889607cae7b2950e43ec5ffc375112638ea8f8d138db24f3df539e6c7e6c70'
const driver = 'planning-check.sh'
const modules = ['planning-assembly.mjs', 'planning-assembly.test.mjs']
const buildEnd = 'echo E48_DETACHED_BUILD_OK\n'
const tail = `export FAMS_DAILY_REVIEW_LLM_ENABLED=false TSX_DISABLE_CACHE=1
roots=("$r"/tmp/k11-kit-??????/restored)
[[ \${#roots[@]} == 1 && -d \${roots[0]} ]]
pkg=\${roots[0]}/C/backend/package.json
[[ $(sha256sum "$pkg" | cut -c1-64) == 429cc5a88d39e8ce116ed8bf7bc25d1e4f7f6183e89bb113bd7c3364b543f521 ]]
cp "$pkg" "$r/work/C/backend/package.json"
chmod 0400 "$r/work/C/backend/package.json"
bind "$r/work/kit/C/backend/dist" C/backend/dist
mkdir "$r/work/C/backend/scripts"
`

export function planningCheck(work) {
  const base = work + '/e48/plan-a-integration/source-86/'
  const shell = read(base + 'detached-build.sh', before).toString()
  const split = shell.split(buildEnd)
  assert.equal(split.length, 2)
  const inputs = { 'd47f-linkaudit.mjs': read(base + 'd47f-linkaudit.mjs', originalAudit) }
  const script = [split[0] + buildEnd + tail]
  for (const name of modules) {
    const bytes = read(fileURLToPath(new URL(name, import.meta.url)))
    const staged = name.replace('.test.', '-test.')
    inputs[staged] = bytes
    const target = '"$r/work/C/backend/scripts/' + name + '"'
    script.push('cp "$tools/' + staged + '" ' + target,
      'chmod 0400 ' + target,
      '[[ $(sha256sum ' + target + ' | cut -c1-64) == ' + sha(bytes) + ' ]]')
  }
  script.push(`timeout 20 /usr/sbin/chroot "$r" bash -euo pipefail -c '
  cd /work/C/backend
  [[ ! -e ../test.db && ! -d /mnt && ! -d /home ]]
  sha256sum dist/platform/account-context/normalSources.js dist/services/review/dailyReviewSynthesisService.js dist/config/llmConfig.js node_modules/{axios,zod}/package.json
  /usr/bin/node --test --test-reporter=tap --test-concurrency=1 scripts/planning-assembly.test.mjs | tee /tmp/p28.tap
  grep -Fxq "# pass 12" /tmp/p28.tap
  grep -Fxq "# fail 0" /tmp/p28.tap
  grep -Fxq "# skipped 0" /tmp/p28.tap
  [[ ! -e ../test.db && ! -e ../test.db-shm && ! -e ../test.db-wal ]]
'
echo E48_PLANNING_CHECK_OK
`)
  inputs[driver] = Buffer.from(script.join('\n'))
  execFileSync('/bin/bash', ['-n'], {input: inputs[driver]})
  return inputs
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [,, work, space, review, mode] = process.argv
  assert.equal(process.argv.length, 6)
  assert.equal(fs.realpathSync(review), review)
  assert(review.endsWith('/fams-platform-g1/docs/development/m3/r6/e48/release/review'))
  await stageTools(work, space, 'source-90', mode, () => {
    const inputs = planningCheck(work)
    const g1 = Number(execFileSync('/usr/bin/du', ['-sk', review], {encoding:'utf8',timeout:15000}).split('\t')[0])
    assert(Number.isSafeInteger(g1) && g1 > 0)
    const size = Object.values(inputs).reduce((n,b) => n + 4 * Math.ceil(b.length / 4096), 4)
    const projected = usedKiB(work, space) + g1 + 96 + 192 + parentReserveKiB + (mode === '--verify' ? 0 : size)
    assert(projected < k11LimitKiB, 'insufficient space for P28 plus receipts and concurrent G1 text')
    console.log(JSON.stringify({ g1, projected, k11LimitKiB }))
    return inputs
  }, driver)
}
