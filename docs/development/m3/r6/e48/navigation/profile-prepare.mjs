// Stage only the observed-page delta. The matching read-only predecessor
// is rechecked before staging and copied by exact name into private tmpfs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { stageTools } from '../release/stage-tools.mjs'
import { browserInputs } from './browser-prepare.mjs'
import { readdirSync } from 'node:fs'
import { audit } from './proxy-audit.mjs'

const local = name => read(fileURLToPath(new URL(name, import.meta.url)))
function once(source, from, to) {
  const parts = source.split(from)
  assert.equal(parts.length, 2, from)
  return parts.join(to)
}

function mount(entry, files, changes) {
  const lines = [
    'delta="$tools"',
    'prev="$(dirname "$tools")/browser-30"',
    '[[ "$(realpath -e "$prev")" = "$prev" && "$(realpath -e "$delta")" = "$delta" ]]',
    'tools=/tmp/checked-ui',
    'mkdir -m 700 "$tools"'
  ]
  for (const [name,data] of Object.entries({...files, ...changes})) {
    if (name === 'entry.sh') continue
    assert.match(name,/^[a-z0-9-]+\.(mjs|sh)$/)
    const src = (Object.hasOwn(changes,name) ? '$delta/' : '$prev/') + name
    lines.push('[[ -f "' + src + '" && ! -L "' + src + '" ]]',
      'cp "' + src + '" "$tools/' + name + '"',
      '[[ "$(sha256sum "$tools/' + name + '" | cut -d" " -f1)" = "' + sha(data) + '" ]]')
  }
  lines.push('r=/tmp/root')
  const script = once(entry.toString(), 'r=/tmp/root', lines.join('\n'))
  execFileSync('bash', ['-n'], {input:script})
  return Buffer.from(script)
}

export function profileInputs(work, batch = 'browser-31') {
  const files = browserInputs(work, 'browser-30')
  const dir = work + '/e48/plan-a-integration/browser-30/'
  for (const [name,data] of Object.entries(files)) read(dir+name, sha(data))
  let scope = once(files['proxy-scope.mjs'].toString(), "from './page-probe.mjs'", "from './page-session.mjs'")
  scope = once(scope, 'ui.online({seq,role,rows})', 'ui.online({seq,role,rows,committed:expected})')
  // Reproduce the fixed K11 profiles for the original batches, never the amended R ledger.
  const frozen = (file, argument) => {
    const code = once(local(file).toString(), argument + ", target = 'K11'", argument)
    return Buffer.from(once(code, "subject:'synthetic:default',target", "subject:'synthetic:default',target:'K11'"))
  }
  const delta = {
    'guard.mjs': Buffer.from(once(files['guard.mjs'].toString(), 'function valid(', 'export function valid(')),
    'proxy-scope.mjs': Buffer.from(scope),
    'page-probe.mjs': local('page-probe.mjs'),
    'read-profile.mjs': frozen('read-profile.mjs', 'committed'),
    'page-session.mjs': local('page-http.mjs')
  }
  if (batch === 'browser-34') {
    const health = once(scope,'    const before = revision()',[
      '    try {',
      "      const {inspectHealth}=await import('./health-drift.mjs')",
      '      await inspectHealth(reader,revision,role,seq)',
      '    } catch (error) { reader.close(); throw error }',
      '    const before = revision()'
    ].join('\n'))
    delta['proxy-scope.mjs'] = Buffer.from(health)
    delta['health-drift.mjs'] = local('health-drift.mjs')
  } else if (batch !== 'browser-31') {
    const dir = work + '/e48/plan-a-host-codex/browser-pre-31/'
    const logs = readdirSync(dir).filter(n=>n.endsWith('.log.pipe'))
    assert.equal(logs.length,1)
    const result = read(dir+logs[0], '23444373a40f776aa641b9056f8d1541f78fa6c3552ffb4bb757e2c1ba696043')
    assert.equal(audit(result).checks,54)
    assert.equal(result.toString().split('\n').filter(l=>l.startsWith('E48_READ ')).length,16)
    const archive = work + '/e48/plan-a-integration/'+batch+'/'
    delta['page-session.mjs'] = ['browser-32','browser-33'].includes(batch)
      ? read(archive+'page-session.mjs','5df902af564f3df1a9f575578e07d03a68b875d86a239f175ed3c0a967a5294e')
      : local('page-live.mjs')
    if (batch === 'browser-32') {
      delta['live-tab.mjs'] = read(work + '/e48/plan-a-integration/browser-32/live-tab.mjs',
        'a8aaa24726e250ca2cf6d0cedc5cd1cb8de947f1baab8ef681787c012104929b')
    } else {
      if (batch === 'browser-33') {
        delta['live-tab.mjs'] = read(archive+'live-tab.mjs','2182a71c5158ec13277152c63344b48fc4e8e6f1f3eef744c4687355042d0014')
      } else {
        delta['live-tab.mjs'] = local('live-tab.mjs')
        delta['guide-profile.mjs'] = frozen('guide-profile.mjs', 'rows')
      }
      delta['shell-profile.mjs'] = local('shell-profile.mjs')
    }
    const watcher = once(files['browser-watch.mjs'].toString(),"const profile = 'preflight'","const profile = 'chromium'")
    delta['browser-watch.mjs'] = Buffer.from(once(watcher,
      'assert.equal(summary.peakBrowserCount, 0)',
      'assert(summary.peakBrowserCount > 0 && summary.peakBrowserRssBytes > 0)'))
  }
  for (const input of Object.values(delta))
    execFileSync(process.execPath, ['--input-type=module','--check'], { input })
  delta['entry.sh'] = mount(files['entry.sh'], files, delta)
  return delta
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, space, batch, mode] = process.argv
  assert.match(batch,/^browser-(31|32|33|34|35)$/)
  if (batch !== 'browser-35') assert.equal(mode,'--verify')
  console.log(JSON.stringify({ profile:'B', browser:!['browser-31','browser-34'].includes(batch), base:30 }))
  await stageTools(work, space, batch, mode, w => profileInputs(w,batch), 'entry.sh')
}
