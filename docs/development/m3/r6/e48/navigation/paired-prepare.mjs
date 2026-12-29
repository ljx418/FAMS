// CAP185 and CAP242. Keep the session/account monitor and compile/install path from
// the position journey. Use the unmodified performance fixtures as input.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { once } from './bplus-pages.mjs'
import { returnJourney, returnLive, returnPage, returnPosition, returnTiming, returnWire } from './paired-return.mjs'

const sha = s => createHash('sha256').update(s).digest('hex')
const source = name => fs.readFileSync(new URL(name, import.meta.url), 'utf8')

// Both the live assembly and offline reader check the exact guard that owns this ledger.
export function pairedBuild(target) {
  assert(['CAP185', 'CAP242'].includes(target), 'unknown navigation target')
  return target === 'CAP242'
    ? { source: 249, guard: 'd9d61da93e519c634f37410034cf1590d3825603db5a61162800850500355ac3' }
    : { source: 191, guard: '009c325431098745a247d551832086f08a59be88516628f7fd5234e49a0d1a12' }
}

export function withNavigation(work, files, sameTab = false, target = 'CAP185') {
  const build = pairedBuild(target)
  const bindLedger = text => {
    assert.equal(text.split("'CAP185'").length, 3, 'two checked ledger references')
    return text.replaceAll("'CAP185'", "'" + target + "'")
  }
  const entry = 'capture-position-driver.mjs'
  const old = files[entry].toString()
  const base = work + '/e48/plan-a-integration/source-' + build.source + '/'
  let hand = files['handoff.sh'].toString()
  let shell = files['bplus-check.sh'].toString()
  const replace = (key, code) => {
    const bytes = fs.readFileSync(base + key)
    assert(bytes.equals(files[key]), key)
    hand = once(hand, sha(bytes), sha(code))
    execFileSync(process.execPath, ['--input-type=module', '--check'], { input:code })
    files[key] = Buffer.from(code)
  }

  // Two independent seeded backends and two actual Vite previews. Only
  // their listening ports and static roots differ, never the client's URLs.
  let runtime = files['runtime-k11.mjs'].toString()
  runtime = once(runtime, 'launchPreview(base)', 'launchPreview(base, role, port)')
  runtime = once(runtime, "'/tmp/target/frontend/dist'", "'/work/'+role+'/frontend/dist'")
  runtime = once(runtime, "'--port','3000'", "'--port',String(port)")
  runtime = once(runtime, "'http://127.0.0.1:3000/'", "'http://127.0.0.1:'+port+'/'")
  runtime = once(runtime, "version==='C'?plan.reuse:plan.retain", "version==='C'?[]:plan.retain")
  // Each preview serves its own build, not the mixed upgrade slot. The
  // pinned ledger, the served selection and the actual directory must agree.
  runtime = once(runtime, "    assert.equal(paths.length,version==='N'?54:version==='C'?101:97)", [
    "    assert(base && version === role && ['N','C'].includes(role))",
    "    const prefix = 'frontend/dist/'",
    "    const expected = list.filter(row=>row.path.startsWith(prefix) && row[role])",
    "      .map(row=>row.path.slice(prefix.length)).sort()",
    "    const disk = fs.readdirSync(dist,{recursive:true,withFileTypes:true}).filter(e=>!e.isDirectory())",
    "      .map(e=>{ assert(e.isFile()); return (e.parentPath+'/'+e.name).slice(dist.length+1) }).sort()",
    "    assert.deepEqual([...paths].sort(),expected)",
    "    assert.deepEqual(disk,expected)",
    "    console.log('E48_NAV_ASSETS '+JSON.stringify({role,count:disk.length,paths:sha(JSON.stringify(disk))}))",
  ].join('\n'))
  replace('runtime-k11.mjs', runtime)

  // Both ledgers are the same pre-commit fixture. The expected landing
  // record is buy/op-buy, never an ID learned from the response.
  const profile = files['read-profile.mjs'].toString()
  const a = profile.indexOf('  const selected = list')
  const b = profile.indexOf('  const reads = task', a)
  assert(a > 0 && b > a)
  replace('read-profile.mjs', profile.slice(0,a) +
    "  assert.equal(committed, undefined)\n  const selected = page === pages[2] ? 'vol' : 'buy'\n  const operationId = 'op-' + selected\n" + profile.slice(b))

  const first = old.indexOf('function readerConfig()')
  const last = old.indexOf('async function seedReader()', first)
  assert(first > 0 && last > first)
  const driver = bindLedger(source('paired.mjs')) + '\n' + old.slice(first, last)
  replace(entry, sameTab ? once(driver, "  emit('PAIR',", "  emit('RETURN',{mode:'same-tab'})\n  emit('PAIR',") : driver)
  const watcher = files['capture-browser-watch.mjs'].toString()
  replace('capture-browser-watch.mjs', once(watcher, 'const parts = assertPartition()', [
    'if (process.env.E48_NAV_PASS === "check") {',
    '  assertPartition()',
    '  const proc = spawn(process.execPath, ["--import","tsx",entry,"diagnose"], { stdio:"inherit" })',
    '  assert.deepEqual(await once(proc, "exit"), [0,null])',
    '  process.exit(0)',
    '}',
    'const parts = assertPartition()',
  ].join('\n')))

  const imports = "import {watchPaint,readPaint} from './nav-timing.mjs'\n"
  let live = imports + files['live-tab.mjs'].toString()
  live = once(live,'      await page.goto(origin+path,', '      await watchPaint(page,path,client)\n      await page.goto(origin+path,')
  live = once(live,'    emit({seq:opts.seq,', '    return {clock:await readPaint(page),seq:opts.seq,')
  live = once(live,'scope.operationId]))})','scope.operationId]))}')
  replace('live-tab.mjs', sameTab ? returnLive(live) : live)
  let pos = imports + files['capture-position-tab.mjs'].toString()
  pos = once(pos, '    page.setDefaultTimeout(12000)', "    await watchPaint(page,'/positions',scope.binding.client)\n    page.setDefaultTimeout(12000)")
  pos = once(pos,'    let screenSha256 = null','    let clock, screenSha256 = null')
  pos = once(pos,'      screenSha256 = createHash(', '      clock = await readPaint(page)\n      screenSha256 = createHash(')
  pos = once(pos,'    return { width, accountId:', '    return { clock, evidence:wire.evidence(), width, accountId:')
  replace('capture-position-tab.mjs', sameTab ? returnPosition(pos) : pos)
  let wire = "import {positionEvidence} from './nav-timing.mjs'\n" + files['capture-session-wire.mjs'].toString()
  wire = once(wire,'  let rowsChecked = false','  let evidence, rowsChecked = false')
  wire = once(wire,'      rowsChecked = true','      evidence = positionEvidence(seen.caps,seen.context,visibleRows)\n      rowsChecked = true')
  wire = once(wire,'    assertClean, finish, failure:', '    evidence:()=>evidence, assertClean, finish, failure:')
  // Surface the first protocol failure without logging request bodies,
  // credentials, headers, raw errors or identifiers from the workspace.
  wire = once(wire, '      journey.response(entry.id, res.status())', [
    '      try { journey.response(entry.id, res.status()) } catch (error) {',
    "        console.log('E48_WIRE_STATUS',entry.id,res.status())",
    '        throw error',
    '      }',
  ].join('\n'))
  wire = once(wire, 'if (locked === null) locked = code;', [
    "if (locked === null) {",
    '      locked = code',
    "      const tag = /^(?:WIRE|REQUEST|RESPONSE|ACTION|JOURNEY|FINISH)_[A-Z_]{1,48}$/.test(code)?code:'OTHER'",
    "      console.log('E48_WIRE_FIRST',tag,nextId)",
    '    }',
  ].join('\n'))
  replace('capture-session-wire.mjs', sameTab ? returnWire(wire) : wire)
  if (sameTab) {
    replace('capture-session-page.mjs', returnPage(files['capture-session-page.mjs'].toString()))
    replace('capture-session-journey.mjs', returnJourney(files['capture-session-journey.mjs'].toString()))
  }

  // The live profile has its own per-candidate guard and an identical position verifier.
  assert(files['capture-position-checks.mjs'].equals(Buffer.from(source('position-checks.mjs'))))
  assert.equal(sha(files['guard.mjs']), build.guard)
  const mount = 'mount_ro "$tools" e48-tools'
  for (const [file,name] of [['plan.mjs','nav-plan.mjs'],['paired-timing.mjs','nav-timing.mjs'],
    ['../host/storage-observer.mjs','nav-storage.mjs']]) {
    // handoff.sh stages capture-position-checks under position-checks.
    assert(hand.includes('cp -n "$src" "$tools/position-checks.mjs"'))
    let body = source(file)
    if (name === 'nav-timing.mjs') body = bindLedger(sameTab ? returnTiming(body) : body)
    const code = Buffer.from(body)
    execFileSync(process.execPath, ['--input-type=module','--check'], { input:code })
    const path = '"$tools/' + name + '"'
    hand = once(hand, mount, [
      '[[ ! -e ' + path + ' && ! -L ' + path + ' ]]',
      'echo ' + code.toString('base64') + ' | base64 -d > ' + path,
      '[[ $(sha256sum ' + path + ' | cut -c1-64) == ' + sha(code) + ' ]]',
      mount,
    ].join('\n'))
  }

  const anchor = 'set +e\nif [[ $compile = capture ]]; then'
  hand = once(hand, anchor, [
    '[[ $E48_NAV_PASS =~ ^(check|[0-9]|10)$ ]]',
    'mkdir "$r/work/C/backend/data" "$r/work/N/backend/data"',
    'f="$base/C/backend/tests/r6switchServer.ts"',
    '[[ -f "$f" && ! -L "$f" && $(sha256sum "$f" | cut -c1-64) == 252fb2c90ff44e662843dd4247239a4f0800bfa308af261a30e5a5bde7a0c94b ]]',
    'cp "$f" "$r/work/C/backend/tests/nav-fixture.ts"',
    anchor,
  ].join('\n'))
  hand = once(hand, 'exec env -i PATH=/usr/bin:/bin ', 'exec env -i PATH=/usr/bin:/bin E48_NAV_PASS="$E48_NAV_PASS" ')
  shell = once(shell, '[[ $# == 1 && $(id -u)', '[[ $# == 2 && $2 =~ ^(check|[0-9]|10)$ && $(id -u)')
  shell = once(shell, '"$(readlink /proc/self/ns/mnt)" "$1"', '"$(readlink /proc/self/ns/mnt)" "$1" "$2"')
  shell = once(shell, '[[ $# == 4 && $1 == inner', '[[ $# == 5 && $5 =~ ^(check|[0-9]|10)$ && $1 == inner')
  shell = once(shell, 'exec env -i PATH=/usr/bin:/bin E48_JOIN=', 'exec env -i PATH=/usr/bin:/bin E48_NAV_PASS="$5" E48_JOIN=')
  shell = once(shell, sha(files['handoff.sh']), sha(hand))
  for (const [name, code] of [['handoff.sh',hand], ['bplus-check.sh',shell]]) {
    execFileSync('/bin/bash', ['-n'], { input:code })
    files[name] = Buffer.from(code)
  }
}
