import assert from 'node:assert/strict'

if(process.argv[2]==='list' && process.argv.length===5){
  assert.equal(process.env.R6_BROWSER,undefined)
  process.argv.splice(2,1)
  process.env.R6_LIST='1'
  process.env.R6_HEALTH_FIXED='1'
}
if(['fixed','launcher'].includes(process.argv[2]) && process.argv.length===5){
  assert.equal(process.env.R6_BROWSER,'1')
  if(process.argv[2]==='launcher')process.env.R6_LAUNCH_URL='1'
  process.argv.splice(2,1)
  process.env.R6_HEALTH_FIXED='1'
}
assert.deepEqual(process.argv.slice(2),['1','drain'])
process.env.R6_JOINT='1'
const session=await import('./session.mjs')
try{
  await import('../run.mjs')
  session.verify()
}finally{
  await session.close()
}
