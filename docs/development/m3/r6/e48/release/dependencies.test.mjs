// E48_WORK must be the original isolated engineering root, never a production tree.
import assert from 'node:assert/strict'
import test from 'node:test'
import { sha } from '../integration/plan.mjs'
import { dependencies, reach } from './dependencies.mjs'

const work = process.env.E48_WORK
test('cyclic graphs terminate; unrelated missing modules only fail when reachable', () => {
  const graph = new Map([['a',['b']],['b',['a']],['test',['absent']]])
  assert.deepEqual([...reach(graph,'a')],['a','b'])
  graph.get('b').push('test')
  assert.throws(()=>reach(graph,'a'),/missing module: absent/)
})

test('pinned K11 dependency closure', {skip:work ? false : 'requires isolated E48_WORK'}, async t => {
  const {reports,external} = await dependencies(work,true)
  assert.equal(Object.keys(external).length,27)
  for (const [role,{edges,reachable,absent,testRefs}] of Object.entries(reports)) {
    await t.test(role+' roots and snapshots', () => {
      assert.equal(Object.keys(reachable).length,5)
      const graph = new Map(Object.entries(edges))
      const db = 'backend/dist/db/databaseUrl.js'
      const boundary = 'scripts/fams-environment-boundary.mjs'
      assert(graph.get(db).includes(boundary))
      const withoutBoundary = new Map(graph)
      assert(withoutBoundary.delete(boundary))
      assert.throws(()=>reach(withoutBoundary,db),{message:'missing module: '+boundary})
      for (const [key,{files,digest}] of Object.entries(reachable)) {
        assert.deepEqual([...reach(graph,key)].sort(),Object.keys(files))
        assert.equal(sha(JSON.stringify(files)),digest)
      }
      for (const {file,to} of [...absent,...testRefs]) {
        assert(graph.get(file).includes(to))
        assert(!graph.has(to))
        assert.throws(()=>reach(graph,file),/missing module:/)
      }
    })
  }
  const root = 'backend/dist/index.js'
  for (const name of ['backend/dist/db/detailReads.js',
    'backend/dist/services/investment-workflow/currentAdviceReadKernel.js',
    'backend/config/asset-strategies/cn-market-closures.json',
    'scripts/fams-lifecycle-coordination.mjs']) {
    await t.test('missing '+name, () => {
      const graph = new Map(Object.entries(reports.C.edges))
      assert(graph.delete(name))
      assert.throws(()=>reach(graph,root),{message:'missing module: '+name})
    })
  }
})
