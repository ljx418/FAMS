// R6a · 租约修复正式接入的轻量回归（源码契约 + 纯函数，不触发重编）
// 仓库形态下 compare.mjs / steps.mjs 由 prepare.mjs 注入，故不得静态 import rebuild.mjs。
import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {leaseFix} from './lease-fix.mjs'

const read=name=>readFileSync(new URL(name,import.meta.url),'utf8')
const INJECTED=new Set(['compare.mjs','steps.mjs'])
const CHAIN=['compile.mjs','rebuild.mjs','lease-fix.mjs','health-fix.mjs']
const PINS=[
  '8da8a3eb83fa30bbfedace1efc191a5a95134ef26191eb1806c424ce14f559d9',
  '39702bc6992f25fd7fd7473402380374f9d2d3f1d1f04013a9ea820cdee7310f',
  'd68a2bc575e1d8f922242f96c914166b529d3043c757f25aabaa995db705bee6',
  'c213b3f653c385ce7e35c1270c5a1b8ab2f9a1295ffbf75121f329303eb6f37d'
]

test('正式链路必须走 lease-fix，不得回退为 health-fix 探针',()=>{
  const compile=read('./compile.mjs'),rebuildSrc=read('./rebuild.mjs')
  assert.match(compile,/import \{leaseFix\} from '\.\/lease-fix\.mjs'/)
  assert.match(compile,/leaseFix\('src',/)
  assert.match(compile,/leaseFix\('C',name,previous\)/)
  assert.doesNotMatch(compile,/healthFix/)
  assert.match(rebuildSrc,/import \{leaseFix\} from '\.\/lease-fix\.mjs'/)
  assert.match(rebuildSrc,/leaseFix\('R',name,/)
  assert.doesNotMatch(rebuildSrc,/healthFix/)
})

test('rebuild 保留 build/rebuild 双入口，三段摘要断言未被削弱',()=>{
  const src=read('./rebuild.mjs')
  const exported=[...src.matchAll(/^export function (\w+)\(/gm)].map(m=>m[1])
  assert.deepEqual(exported,['routes','build','rebuild'])
  assert.match(src,/const \{rows,plans,files,pins,delta\}=build\(\)/)
  assert.match(src,/assert\.deepEqual\(pins,\{/)
  assert.match(src,/assert\.deepEqual\(routes\(trees,original\)\.map\(digest\),\[/)
  assert.match(src,/return \{rows,plans,files,pins\}/)
  for(const pin of PINS)assert.ok(src.includes(pin),'固定摘要缺失：'+pin)
})

test('lease-fix 只作用于调度器，且保持固定摘要钉死',()=>{
  const bytes=Buffer.from('unpinned')
  assert.equal(leaseFix('C','db/prisma.js',bytes),bytes)
  assert.equal(leaseFix('R','utils/httpJson.js',bytes),bytes)
  assert.throws(()=>leaseFix('R','services/review/alipayResearchWorkflowService.js',bytes),assert.AssertionError)
  assert.throws(()=>leaseFix('C','services/review/alipayResearchWorkflowScheduler.js',bytes),assert.AssertionError)
  assert.throws(()=>leaseFix('src','services/review/alipayResearchWorkflowScheduler.ts',bytes),assert.AssertionError)
})

test('正式链路同级依赖在仓库形态可解析，注入依赖仅限 compare/steps',()=>{
  for(const file of CHAIN){
    for(const [,spec] of read('./'+file).matchAll(/from '(\.\/[^']+)'/g)){
      const name=spec.slice(2)
      assert.ok(INJECTED.has(name)||existsSync(new URL(spec,import.meta.url)),
        file+' 依赖 '+name+' 在仓库形态缺失且未声明为注入依赖')
    }
  }
})
