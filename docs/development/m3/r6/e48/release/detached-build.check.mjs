// These checks consume the immutable source-61 driver, not its expanded install.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { detached } from './detached-deps.mjs'
import { compileDriver } from './detached-build.mjs'
import { sha } from '../integration/plan.mjs'

const work = process.env.FAMS_R6_WORK
assert(work && work.startsWith('/'), 'set FAMS_R6_WORK to the private input root')
const original = readFileSync(work + '/e48/plan-a-integration/source-61/source-rebuild.sh','utf8')
const deps = detached()['detached-deps.sh'].toString()
const output = compileDriver(original, deps).toString()

test('the exact 27 inputs precede extraction; no previous workspace, dist or business probes', () => {
  const list = output.split("pins='")[1].split("'\n")[0] + '\n'
  assert.equal(sha(list), 'c03d2ad406d6c94f2ea333958d0ad17a6fc19eaf483b31ee3120c68c71b9ed09')
  assert.equal(list.trimEnd().split('\n').length, 27)
  assert.match(output, /^#!\/bin\/bash\n# Empty-root C60 compilation and assembly/)
  const hashCheck = output.indexOf('sha256sum -c --strict')
  assert(hashCheck >= 0 && hashCheck < output.indexOf('tar --no-same-owner'))
  assert.doesNotMatch(output, /d47\/final|probe_setup|E48_PROBE_BEGIN|--test tests\/|FAMS_DAILY_REVIEW/)
  assert.equal(output.match(/mount -t tmpfs/g)?.length, 1)
})

test('both compilers keep their sandbox, time limits, strict source and assembly checks', () => {
  const phases = [
    '--deps "$deps"', 'node "$audit" audit "$root"', 'bind "$backend/node_modules" C/backend/node_modules',
    'bind "$root/interview_service" interview_service', 'bind "$frontend/node_modules" C/frontend/node_modules',
    'find C/backend/node_modules', 'side=frontend', 'build/source-build.mjs "$side"',
    'umount "$r/work/C/frontend/node_modules"', 'find -P "$tree" -xdev -depth -delete',
    'side=backend', 'timeout 135 node --max-old-space-size=2600 /work/assignment-build.mjs',
    'echo E48_DETACHED_BUILD_OK',
  ]
  let last = -1
  for (const tag of phases) {
    const i = output.indexOf(tag, last + 1)
    assert(i > last, tag)
    last = i
  }
  const build = original.split('\n').find(s => s.includes(' build/source-build.mjs "$side"'))
  assert(build)
  assert.equal(output.split(build).length, 3)
  assert.equal(output.match(/\/usr\/sbin\/chroot "\$r"/g)?.length, 2)
  assert.match(output, /\[\[ "\$tree" == \/tmp\/clean\/C\/frontend\/node_modules &&/)
  assert.equal(output.match(/-delete/g)?.length, 1)
  assert.doesNotMatch(output, /umount .*\$r\/work\/(C\/backend|interview_service)/)
})

test('altered drivers are not accepted as inputs', () => {
  assert.throws(() => compileDriver(original.replace('timeout 135','timeout 999'),deps))
  assert.throws(() => compileDriver(original,deps.replace('--keep-old-files','--overwrite')))
})
