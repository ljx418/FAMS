import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'

// 源码契约测试：run.mjs 在仓库形态下无法安全 import（依赖准备期注入），因此只断言源码形态。
const here=fileURLToPath(new URL('.',import.meta.url))
const read=name=>fs.readFileSync(here+name,'utf8')

test('run.mjs：B 分支先于老分支、精确匹配、走正式重编',()=>{
  const src=read('../run.mjs')
  const bAt=src.indexOf("if(process.env.R6_B_PARTITION==='1'){")
  const oldAt=src.indexOf("else if(process.env.R6_COMPILED==='1'){")
  assert.ok(bAt>0,'缺少 B 分支')
  assert.ok(oldAt>bAt,'B 分支必须先于 R6_COMPILED 分支')
  const branch=src.slice(bAt,oldAt)
  assert.match(branch,/\[1,'drain','1','1','1',undefined,'1','1','1'\]/)
  assert.match(branch,/await import\('\.\/frontend\/rebuild\.mjs'\)/)
  assert.match(branch,/const built=rebuild\(\)/)
  assert.match(branch,/scope=built\.pins\.legs\[i\]/)
  assert.match(branch,/overlay=built\.files/)
  assert.doesNotMatch(branch,/compose/)
  assert.doesNotMatch(branch,/healthFix/)
})

test('run.mjs：老模式语义不变',()=>{
  const src=read('../run.mjs')
  assert.match(src,/\[1,'drain','1','1',undefined,'1'\]/)
  assert.match(src,/process\.env\.R6_LIST==='1'\?\[undefined,'1'\]:\['1',undefined\]/)
  assert.match(src,/a2f321a2df65a078643589f140187a38a37be2429c877350f3848f6c530e98e2/)
  assert.match(src,/const \{compose\}=await import\('\.\/frontend\/compose\.mjs'\)/)
})

test('joint.mjs：b-launcher 模式精确设环境且不设 R6_LIST',()=>{
  const src=read('joint.mjs')
  assert.match(src,/\['compiled','list'\]/)
  assert.match(src,/\['fixed','launcher'\]/)
  const at=src.indexOf("'b-launcher'")
  assert.ok(at>0,'缺少 b-launcher 模式')
  const branch=src.slice(at)
  assert.match(branch,/assert\.equal\(process\.env\.R6_BROWSER,'1'\)/)
  assert.match(branch,/assert\.equal\(process\.env\.R6_B_PARTITION,'1'\)/)
  assert.match(branch,/process\.env\.R6_LAUNCH_URL='1'/)
  assert.match(branch,/process\.env\.R6_COMPILED='1'/)
  assert.match(branch,/process\.env\.R6_HEALTH_FIXED='1'/)
  assert.doesNotMatch(branch,/R6_LIST=/)
})

test('session/browser/runtime：B 接线只在 R6_B_PARTITION 下生效',()=>{
  const session=read('session.mjs')
  assert.match(session,/process\.env\.R6_B_PARTITION==='1'/)
  assert.match(session,/createMonitor/)
  assert.match(session,/monitor\?\.start\(\)/)
  assert.match(session,/monitor\?\.writeReport\(\)/)
  const browser=read('browser.mjs')
  assert.match(browser,/process\.env\.R6_B_PARTITION==='1'/)
  assert.match(browser,/assertGuard/)
  assert.ok(browser.indexOf('assertGuard')<browser.indexOf('chromium.launch'),'守卫必须在启动浏览器之前')
  const runtime=read('runtime.mjs')
  assert.match(runtime,/process\.env\.R6_B_PARTITION==='1'/)
  assert.match(runtime,/assertPartition/)
})

test('rebuild.mjs：正式重编三段摘要固定且不使用 healthFix',()=>{
  const src=read('rebuild.mjs')
  for(const pin of [
    '8da8a3eb83fa30bbfedace1efc191a5a95134ef26191eb1806c424ce14f559d9',
    '39702bc6992f25fd7fd7473402380374f9d2d3f1d1f04013a9ea820cdee7310f',
    'd68a2bc575e1d8f922242f96c914166b529d3043c757f25aabaa995db705bee6',
    'c213b3f653c385ce7e35c1270c5a1b8ab2f9a1295ffbf75121f329303eb6f37d',
  ])assert.ok(src.includes(pin),pin)
  assert.match(src,/leaseFix\('R'/)
  assert.doesNotMatch(src,/healthFix/)
})
