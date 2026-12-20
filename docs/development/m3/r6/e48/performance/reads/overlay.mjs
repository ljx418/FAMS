import fs from 'node:fs'
import assert from 'node:assert/strict'
import { read, sha } from '../history/files.mjs'

export const paths = {
  review: 'services/review/dailyReviewService', task: 'services/operation/operationService',
  module: 'db/detailReads',
}
export const baseLedger = 'ce453abcebfa5cb49e211b78ba00a7610c0fa6b34aaa9e897583cc1ea90cea0e'
export const inputs = {
  "e48-reg-entry.sh": "f13612c6dd80f561841b06ed5964ec403fe2e9dad92f2e989a3cf9d727122a3a",
  "e48-compile-capture.mjs": "05ce9b75cc34783fc99b92916673b74312b5723614b2eba48141fd97457aac50",
  "databaseUrl.ts": "4d88b33a77d4452e99309f9c59511343112867ac426fc5fb8160edeed8b7891c",
  "prisma.ts": "bb7e6a84947e1e2ed541c9bbea3d716d0f6f142d128c64f488036d4aefa78e6f",
  "sqliteWriterAdmission.ts": "4044a51f1e3e498e5b57c35f552fa8ab04b323994ff4395cf5b9ba489ab0e851",
  "sqliteWriterLock.ts": "f3dce33d2467dc744f7af27e51fd905e4d429e3b37cc3bc5616d86c865ba66aa",
  "sqliteWriterRelease.ts": "4b9f98b5a64d72de181a0f4a19d355e5adbd43773f8019e3e0fc9c4535d809fa",
  "sqliteWriterShutdown.ts": "60d06d7f276ffb3113017ce88c13aa3b38ebd03755c4da8c1c9ebaf64131e5d4",
  "taskRecoveryMode.ts": "90e1e7b9c5ebf6e8644288984f15052f33cdedb3d6e2b3e38d5277743007811f",
  "detailReads.ts": "5497522f9152a4a476703356c48377ed05a00338e42466b66878c2407bf58e37"
}
export const oldReview = '18265de08793d8cb7470a540fd57a9b02cc357cf26c1d452c62620136b22d690'

export function replace(source, before, after) {
  assert.equal(source.split(before).length, 2, 'expected unique anchor ' + before)
  return source.replace(before, () => after)
}

export function overlay(frozen, files) {
  const slot = file => 'root:C/backend/src/' + file + '.ts'
  const route = (source, anchor, name, args) => {
    const head = source.indexOf(anchor)
    assert(head >= 0 && source.indexOf(anchor, head+1) < 0)
    const open = source.indexOf(' = await prisma.', head)
    const close = source.indexOf('\n    })', open)
    assert(open > head && open < head + 300 && close > open && close-open < 1500)
    const expression = source.slice(open, close+7)
    const target = name === 'readReviewDetail' ? 'review' : 'operation'
    const read = expression.replace(' = await prisma.', ' = () => prisma.')
    const changed = replace(source, '    const ' + target + expression,
      '    const original' + read + '\n    const ' + target + ': Awaited<ReturnType<typeof original>> = await ' +
      name + '(' + args + ', original)')
    return Buffer.from(replace(changed, "import { prisma } from '../../db/prisma.js'",
      "import { prisma } from '../../db/prisma.js'\nimport { "+name+" } from '../../db/detailReads.js'"))
  }
  const backend = frozen + '/C/backend/'
  read(backend+'prisma/schema.prisma','00cda8317398815efb1cd70350ce6fda989192f4454ace34cf779e20af97c164')
  assert(!fs.existsSync(backend+'src/'+paths.module+'.ts'))
  assert(!files.has(slot(paths.module)) && !files.has(slot(paths.task)))
  const original = files.get(slot(paths.review))
  assert.equal(sha(original),oldReview)
  const task = read(backend+'src/'+paths.task+'.ts','6ee3e3f4c60451faa5f26edb1fb2065d3a22733191ceab0d3c1c0771820787a9')
  const graph = read(new URL('backend/src/db/detailReads.ts',import.meta.url),inputs['detailReads.ts'])
  const history = route(original.toString(),'  async getReview(reviewId: string,','readReviewDetail','reviewId, expectedUserId')
  const status = route(task.toString(),'  async getOperation(id: string,','readTaskDetail','id, expectedUserId')
  files.set(slot(paths.module),graph)
  files.set(slot(paths.review),history)
  files.set(slot(paths.task),status)
  return { history:sha(history), status:sha(status), graph:sha(graph) }
}

// A new TS module cannot be bound into the immutable parent directory. Rebuild
// just db/ in the original private tmpfs; verify every file before remounting.
export function mountGraph(shell) {
  const existing = Object.keys(inputs).filter(n=>n.endsWith('.ts') && n!=='detailReads.ts')
  const lines = [
    'dbdir="$r/work/C/backend/src/db"',
    'dbview="/tmp/k9-db"',
    'dbbase="$base/C/backend/src/db"',
    '[[ ! -e $dbview && ! -e $dbdir/detailReads.ts ]] || exit 9',
    'mkdir -m 700 "$dbview"',
    '[[ $(find "$dbbase" -mindepth 1 -maxdepth 1 | wc -l) -eq '+existing.length+' ]] || exit 9',
  ]
  for(const name of existing) lines.push(
    '[[ -f "$dbbase/'+name+'" && ! -L "$dbbase/'+name+'" ]] || exit 9',
    'cp "$dbbase/'+name+'" "$dbview/'+name+'"',
    '[[ $(sha256sum "$dbview/'+name+'" | cut -d" " -f1) = '+inputs[name]+' ]] || exit 9'
  )
  lines.push('touch "$dbview/detailReads.ts"', 'mount --bind "$dbview" "$dbdir"',
    'mount -o remount,bind,ro,nosuid,nodev,noexec "$dbdir"')
  const marker = 'if [[ $compile != base ]]; then\n  while read -r kind rel digest; do'
  return replace(shell,marker,marker.replace('  while',lines.join('\n')+'\n  while'))
}

// Share only byte-identical read-only inputs with a previous private K9 batch.
// No symlinks, no updates in place. Re-verify both the link and the output.
export function writeBundle(out, files, previous=[], capture=null) {
  const list = [...files.keys()].sort().map(k => sha(files.get(k)) + '  ' + k).join('\n') + '\n'
  fs.mkdirSync(out, {mode:0o700})
  for(const [key,buf] of files) {
    assert(/^(root|assembled-R):[\w./-]+$/.test(key) && !key.includes('..'))
    const rel = '/payload/'+key.replace(':','/')
    const target = out+rel
    fs.mkdirSync(target.slice(0,target.lastIndexOf('/')),{recursive:true})
    const candidates = previous.map(dir=>dir+rel)
    if(capture && key.startsWith('root:build.ready/')) {
      const file = capture+'/'+key.slice('root:build.ready/'.length)
      if(fs.existsSync(file) && fs.realpathSync(file)===file && fs.lstatSync(file).isFile()
        && fs.readFileSync(file).equals(buf)) {
        const st=fs.lstatSync(file)
        assert.equal(st.uid,process.getuid())
        if ((st.mode & 0o777) !== 0o400) {
          assert.equal(st.nlink,1)
          fs.chmodSync(file,0o400)
        }
        candidates.unshift(file)
      }
    }
    const prior = candidates.find(file=>fs.existsSync(file) &&
      fs.realpathSync(file)===file && fs.lstatSync(file).isFile() &&
      (fs.lstatSync(file).mode & 0o777)===0o400 && fs.readFileSync(file).equals(buf))
    if (prior) fs.linkSync(prior,target)
    else fs.writeFileSync(target,buf,{mode:0o400,flag:'wx'})
    read(target,sha(buf))
  }
  fs.writeFileSync(out+'/files.txt',list,{mode:0o400,flag:'wx'})
  return sha(read(out+'/files.txt',sha(list)))
}
