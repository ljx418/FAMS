// Build the same C60 in an empty private namespace. The K11 compiler and
// assembler stay pinned; only the source of their read-only mounts changes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { detached } from './detached-deps.mjs'
import { stageTools } from './stage-tools.mjs'

const original = '974abdb86bee085329d4fbafe6c4ffede8bc0d936f0e917c1aad26356252d6df'
const installer = '7d0cfd22796f8dc60952db8c95d85ae8a6231319897e41c85235c22e6656a5f8'

function section(s, start, end) {
  for (const mark of [start, end]) assert.equal(s.split(mark).length, 2, mark)
  const from = s.indexOf(start), to = s.indexOf(end)
  assert(from < to)
  return s.slice(from,to).trimEnd()
}

export function compileDriver(shell, deps) {
  assert.equal(sha(shell), original)
  assert.equal(sha(deps), installer)
  const setup = section(deps, '#!/bin/bash', '# Two temporary')
    .replace('# Dependency-only empty-root install, via D47f. No compiler, server or database.',
      '# Empty-root C60 compilation and assembly, via D47f. No server or database.')
  const views = section(deps, '# Two temporary', 'python3 -IS ')
  const close = section(deps, 'umount "$backend/', 'echo "E48_DETACHED')
  const kit = section(shell, 'r=/tmp/root', '# WSL')
  const sandbox = section(shell, '# WSL', '\nbind "$deps/node_modules" C/backend/node_modules\nbind "$deps/frontend_modules"')
  const sources = section(shell, 'bind "$r/work/kit/N/backend/dist" inputs/N', 'for side in frontend backend;')
  const build = section(shell, '  [[ $(df -k --output=avail', '\ndone\ntimeout 135')
  const install = section(shell, 'timeout 135 node --max-old-space-size=2600 /work/assignment-build.mjs', 'export FAMS_DAILY')
  const start = '/usr/sbin/chroot "$r" bash -euo pipefail -c \'\ncd /tmp/k11-kit-??????/restored'
  // Cguard checks shared backend types. Keep both dependency trees until
  // frontend succeeds; only its own temporary copy is then dispensable.
  const content = `${setup}
stage=$delta/source-61
deltas=$delta
deps=$backend
${views}
${kit}
${close}
${sandbox}
bind "$backend/node_modules" C/backend/node_modules
bind "$root/interview_service" interview_service
bind "$frontend/node_modules" C/frontend/node_modules
${sources}
side=frontend
${build}
'
tree="$frontend/node_modules"
[[ "$tree" == /tmp/clean/C/frontend/node_modules && "$(realpath -e "$tree")" == "$tree" ]]
[[ $(stat -f -c %T "$tree") == tmpfs && $(stat -c %d "$tree") == "$(stat -c %d /tmp)" ]]
umount "$r/work/C/frontend/node_modules"
find -P "$tree" -xdev -depth -delete
${start}
side=backend
${build}
${install}
[[ ! -e "$r/work/C/test.db" ]]
echo E48_DETACHED_BUILD_OK
`
  execFileSync('/bin/bash', ['-n'], { input: content })
  return Buffer.from(content)
}

export function buildTools(work) {
  const kit = detached()
  const input = read(work + '/e48/plan-a-integration/source-61/source-rebuild.sh',original)
  const shell = compileDriver(input.toString(),kit['detached-deps.sh'].toString())
  return { 'detached-build.sh': shell, 'd47f-linkaudit.mjs': kit['d47f-linkaudit.mjs'] }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [,,work,space,mode] = process.argv
  assert.equal(process.argv.length,5)
  await stageTools(work, space, 'source-78', mode, buildTools, 'detached-build.sh')
}
