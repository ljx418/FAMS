import assert from 'node:assert/strict'
import {healthFix} from './health-fix.mjs'

// A missing profile disables configuration output, not the live lease observation.
export function leaseFix(version,name,bytes){
  const fixed=healthFix(version,name,bytes)
  if(!/^services\/review\/alipayResearchWorkflowScheduler\.(js|ts)$/.test(name))return fixed
  let code=fixed.toString()
  for(const [before,after] of [
    ['\n    if (!config) return null',''],
    ['config: config.scheduler,','config: config?.scheduler ?? null,'],
    ['snapshotAuthorization: config.snapshotAuthorization,','snapshotAuthorization: config?.snapshotAuthorization ?? null,']
  ]){
    assert.equal(code.split(before).length,2,before)
    code=code.replace(before,after)
  }
  return Buffer.from(code)
}
