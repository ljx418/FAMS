import test from 'node:test'
import assert from 'node:assert/strict'
import {MIB,EXIT_FIRST_RISK,CAP_TMP_DISK_BYTES,APPROVED_CAP_TMP_DISK_BYTES,APPROVED_PARTITION,approvedPlan,planPartition,guardBand,evaluateSample,minimumSize} from './b-partition.mjs'

test('分区方案：224MiB 内与超出分别判定',()=>{
  const inside=planPartition({install:128*MIB,profile:96*MIB})
  assert.equal(inside.total,224*MIB)
  assert.equal(inside.withinCap,true)
  assert.equal(inside.overBy,0)
  const over=planPartition({install:176*MIB,profile:96*MIB})
  assert.equal(over.withinCap,false)
  assert.equal(over.overBy,48*MIB)
  assert.equal(CAP_TMP_DISK_BYTES,224*MIB)
})

test('分区方案：拒绝非正整数与非法上限',()=>{
  for(const bad of [{install:0,profile:1},{install:1,profile:-1},{install:1.5,profile:1},{install:1,profile:1,cap:0}]){
    assert.throws(()=>planPartition(bad),TypeError)
  }
})

test('守卫带：取绝对下限与比例下限较大者',()=>{
  assert.equal(guardBand(96*MIB,16*MIB),24*MIB)
  assert.equal(guardBand(48*MIB,16*MIB),16*MIB)
  assert.throws(()=>guardBand(0,1),TypeError)
  assert.throws(()=>guardBand(1,-1),TypeError)
  assert.throws(()=>guardBand(1,1,0),TypeError)
})

test('采样判定：健康样本通过，首次风险退出码为 70',()=>{
  const limits={installFloor:32*MIB,profileFloor:16*MIB,rssCeil:2*1024*MIB}
  const healthy=evaluateSample({install:{size:176*MIB,free:120*MIB},profile:{size:96*MIB,free:80*MIB},rss:512*MIB},limits)
  assert.deepEqual(healthy,{ok:true,exitCode:0,reasons:[]})
  const lowProfile=evaluateSample({install:{size:176*MIB,free:120*MIB},profile:{size:96*MIB,free:8*MIB},rss:512*MIB},limits)
  assert.equal(lowProfile.ok,false)
  assert.equal(lowProfile.exitCode,EXIT_FIRST_RISK)
  assert.match(lowProfile.reasons[0],/profile/)
  const lowInstall=evaluateSample({install:{size:176*MIB,free:20*MIB},profile:{size:96*MIB,free:80*MIB},rss:512*MIB},limits)
  assert.match(lowInstall.reasons[0],/install/)
  const hot=evaluateSample({install:{size:176*MIB,free:120*MIB},profile:{size:96*MIB,free:80*MIB},rss:3*1024*MIB},limits)
  assert.match(hot.reasons[0],/RSS/)
  assert.equal(hot.exitCode,EXIT_FIRST_RISK)
})

test('最小配额推导与非法余量',()=>{
  assert.equal(minimumSize(100,0.15),115)
  assert.equal(minimumSize(100,0),100)
  assert.throws(()=>minimumSize(0),TypeError)
  assert.throws(()=>minimumSize(1,1),TypeError)
})

test('总控裁决方案：176+96=272MiB 在批准上限内',()=>{
  assert.equal(APPROVED_CAP_TMP_DISK_BYTES,272*MIB)
  assert.deepEqual(APPROVED_PARTITION,{install:176*MIB,profile:96*MIB})
  const plan=approvedPlan()
  assert.equal(plan.total,272*MIB)
  assert.equal(plan.withinCap,true)
  assert.equal(plan.overBy,0)
  // 原上限仍保留为历史常量，不被裁决覆盖
  assert.equal(CAP_TMP_DISK_BYTES,224*MIB)
  assert.equal(planPartition({...APPROVED_PARTITION}).overBy,48*MIB)
})
