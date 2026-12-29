// Reuse the reviewed 108 identities, counts and ten test hooks, not their old results.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { performanceInputs } from '../performance/prepare.mjs'
import { captureReceipt } from '../controller/history-target.mjs'
import { bindDriverPath } from '../release/sealed-candidate.mjs'

// 032, 064, 071, 103 and 104 are contract migrations. The original K11 results are not
// interchangeable with these B+ checks; see MATRIX.md#matrix185.
const revisions = {
  '004': '5cd040c48e35a9a5ae4a04a3574b0c0c21d6067a1049925661c2eb8bb7c7b759',
  '011': 'ce1e3766ee716de9990c422c1e094ba717c73e6e660e35d41207b473feb45c43',
  '015': 'ab1e590d2c6ccd6f32c4fedb1e3ebd372c39243f606838466e92bd85de11bdb8',
  '017': '7f22f289ece9b1ba06f04142a6f03dd7386dcbc5dea192eb0056fe0bade4e7bc',
  '019': '13474e7e772189a22bb24c3658c546b05aebedc981f9f828c5e84333b9496f53',
  '027': '9645c6155fd2a96d6cc7c66ac820ccb80a35dc1fe4cffd2d2b17f6ce0ff9352e',
  '032': '6f607f8e5966d3e933f6206f09c04cfae0eb5d2758e331e653b04c4e26add7e5',
  '034': '602fae7137c4d9829e2b7ff7d1a8bff36ba61abaa78b3d530e115928f42e597e',
  '064': '0e6f639875e2ee0252cb04a824852f6c22c67c50e27b24a59550525f59f21fe7',
  '071': '977921232f54bd06ff134c4b956e01fa3ce3b6043cb469cb24ca9fb3da7a37f0',
  '103': '8a5bb9f01471acc63ce66e17efce16e8a2e8848267e5ba3b6218e6e61d480a8d',
  '104': '8a5bb9f01471acc63ce66e17efce16e8a2e8848267e5ba3b6218e6e61d480a8d',
}

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const read = (file, digest) => {
  assert.equal(fs.realpathSync(file), file)
  const bytes = fs.readFileSync(file)
  assert.equal(sha(bytes), digest)
  return bytes
}

export async function matrixInputs(work, space) {
  const dir = work + '/e48/plan-a-integration/k11hooks-13'
  const file = dir + '/matrix.mjs'
  read(file, '71697abd89b884ac586c59fa25b123429e26aa8645ce2b0ffa782c687c1d24b7')
  const { plan } = await import(pathToFileURL(file))
  const { rows } = plan(work, space)
  assert.equal(sha(JSON.stringify(rows)), '81326cf6d8617aeb717a047f3b8c7c47de6d67975b8dd5e561e334d46dd962dc')
  const entry = read(dir + '/entry.sh', 'fa1caca344e50b2bbc488e633c3784d6a8f8ab5ed4f8639fa99be6eb58d67dc0')
  const hooks = new Map()
  for (const [, name, before, after] of entry.toString().matchAll(/tests\/([\w.-]+\.test\.ts)\) pre=(\w{64}); post=(\w{64})/g)) {
    read(dir + '/' + name, after)
    hooks.set(name, [before, after])
  }
  assert.equal(hooks.size, 10)
  const cases = rows.map(({num, test, cls, decision, expected}) => {
    const group = num <= '058' ? 'A' : num === '059' ? 'B' : num === '060' ? 'C' : num <= '102' ? 'D' : 'E'
    return [group, num, test, decision ? 'decision' : cls, expected, ...(hooks.get(test) ?? ['-', '-']), revisions[num] ?? '-'].join(' ')
  })
  return Buffer.from(cases.join('\n') + '\n')
}

export async function withInstalledMatrix(work, space, files, target = 'CAP185') {
  assert(['CAP185', 'CAP242'].includes(target), 'unknown installed matrix')
  const transition = target === 'CAP242'
  let boot = files['bplus-check.sh'].toString()
  let hand = files['handoff.sh'].toString()
  // The independent transition handoff was sealed with its absolute batch binding.
  const reference = transition ? bindDriverPath(boot, '246', work, true) : boot
  assert.equal(sha(reference), transition ? '5d77e2ee060c468c549bda938ffec2199a6bfaf1db0c24082152eb7684bba098' : '2f14424df2a1b7f942e5f6018049fc70f893e587574349171df00b5e628afaf8')
  assert.equal(sha(hand), transition ? 'a5b54cf1951acf1496de2da00b9c73c139d1cf53a00c320657d54e0253a4a30f' : 'b80ebb42f96f3266ae8759b195315a45edaaeb83d0ffd123d678e7e811c2c2b9')
  const replace = (s, before, after) => {
    assert.equal(s.split(before).length, 2, before)
    return s.replace(before, () => after)
  }

  // Keep the original 108 cases and their digest distinct from timing runs.
  const regression = await matrixInputs(work, space)
  const timing = Buffer.from([
    'F 111 r6perf.test.ts primary 1 - - -',
    'F 112 r6perfSource.test.ts src-only 1 - - -',
    'G 113 r6perfNC.test.ts primary 1 - - -',
    'G 114 r6perfCN.test.ts primary 1 - - -',
    '',
  ].join('\n'))
  const { inputs, output } = performanceInputs(work)
  const checks = Object.entries({ ...inputs, ...output }).map(([file, body]) => sha(body) + ' ' + file)
  const decode = (name, bytes) => [
    '[[ ! -e /tmp/' + name + ' && ! -L /tmp/' + name + ' ]]',
    'printf "%s" ' + bytes.toString('base64') + ' | base64 -d > /tmp/' + name,
    '[[ $(sha256sum /tmp/' + name + ' | cut -c1-64) == ' + sha(bytes) + ' ]]',
  ]
  const manifest = Buffer.concat([regression, timing])
  let runner = fs.readFileSync(new URL('installed-case.sh', import.meta.url))
  const prior = captureReceipt('CAP185').result.ledger
  const ledger = captureReceipt(target).result.ledger
  assert(hand.includes('bind_post rows.json C/backend/tests/retire19/rows.json ' + ledger))
  if (transition) runner = Buffer.from(replace(replace(runner.toString(), 'CAP185', target), prior, ledger))
  assert(runner.includes('retire19/rows.json") == ' + ledger))
  const delta = fs.readFileSync(new URL('installed-fixtures.patch', import.meta.url))
  hand = replace(hand, '[[ $# = 5 && $1 = node', '[[ $# = 6 && $6 =~ ^[A-G]$ && $1 = node')
  // Preserve installation, network, tool and runtime checks. Dispatch only the
  // specified cases, never the maintenance journey, after validating all mounts.
  const anchor = 'set +e\nif [[ $compile = capture ]]; then'
  hand = replace(hand, anchor, [
    'script="$E48_PROBE/installed-case.sh"',
    '[[ -f "$script" && ! -L "$script" && $(sha256sum "$script" | cut -c1-64) == ' + sha(runner) + ' ]]',
    // Embed the test delta in the authenticated handoff; the sealed directory
    // only accepts the original candidate patch. Decode once in private tmpfs.
    'printf "%s" ' + delta.toString('base64') + ' | base64 -d > /tmp/installed-fixtures.patch',
    '[[ $(sha256sum /tmp/installed-fixtures.patch | cut -c1-64) == ' + sha(delta) + ' ]]',
    'mkdir /tmp/installed-case "$r/work/"{C,N,R}/backend/data',
    'manifest=' + sha(regression),
    'if [[ $6 == F || $6 == G ]]; then',
    '  manifest=' + sha(timing),
    ...decode('performance.inputs', Buffer.from(checks.join('\n') + '\n')),
    ...Object.entries(output).flatMap(([name, body]) => decode('perf-' + name, Buffer.from(body))),
    'fi',
    'matched=0 failed=0',
    'while read -r group num test kind count before after revision; do',
    '  [[ $group == "$6" ]] || continue',
    '  matched=$((matched+1)) rc=0',
    '  unshare -mpf --propagation private --kill-child /bin/bash "$script" "$r" "$base" "$E48_G6" "$d47e" "$num" "$test" "$kind" "$count" "$before" "$after" "$revision" </dev/null || rc=$?',
    '  if [[ $rc = 42 ]]; then failed=$((failed+1)); elif [[ $rc != 0 ]]; then exit "$rc"; fi',
    'done <<E48_MATRIX',
    manifest.toString().trimEnd(),
    'E48_MATRIX',
    'if [[ $failed != 0 ]]; then echo "MATRIX_FAILURES $failed"; exit 9; fi',
    '[[ $matched -gt 0 ]] || exit 9',
    'echo "MATRIX_END $6 $manifest"',
    'node "$tools/e48-cgroup-probe.mjs"',
    'exit 0', anchor,
  ].join('\n'))
  boot = replace(boot, '[[ $# == 1 && $(id -u)', '[[ $# == 2 && $2 =~ ^[A-G]$ && $(id -u)')
  boot = replace(boot, '"$(readlink /proc/self/ns/mnt)" "$1"', '"$(readlink /proc/self/ns/mnt)" "$1" "$2"')
  boot = replace(boot, '[[ $# == 4 && $1 == inner', '[[ $# == 5 && $5 =~ ^[A-G]$ && $1 == inner')
  boot = replace(boot, '/e48-control-k11.mjs diagnose', '/e48-control-k11.mjs diagnose "$5"')
  boot = replace(boot, sha(files['handoff.sh']), sha(hand))
  for (const script of [boot, hand, runner]) {
    const check = spawnSync('/bin/bash', ['-n'], { input: script, encoding: 'utf8' })
    assert.equal(check.status, 0, check.stderr)
  }
  files['bplus-check.sh'] = Buffer.from(boot)
  files['handoff.sh'] = Buffer.from(hand)
  files['installed-case.sh'] = runner
}
