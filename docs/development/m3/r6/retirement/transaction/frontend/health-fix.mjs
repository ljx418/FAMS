import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

const service='services/review/alipayResearchWorkflowService'
const scheduler='services/review/alipayResearchWorkflowScheduler'
const pins={
  [service]:{
    C:'d66d9bd6ff0b5ae8ecd98d61fe8f25abe6abd942589cf5a0cb800b38beb058e4',
    R:'4c47e017e9689671b014a3c19c9aa838c9a4a3bd0b87a6414b688dc188411228',
    src:'064d8e34a3a005353364b5c68b600158d55fdff59787f58308f66aafed317cd5'
  },
  [scheduler]:{
    C:'e94eab162c0e36910b7512e5a9d7c5a8b959bbbfc5167f45ff1836655fbba2e7',
    R:'cb2e4e5df3386e12d3f63cf6d5054f095625556f6831e09f12e9d183f09e99d4',
    src:'cb3ef946f2c30d13b1cd2f35d711d51bf022b3c89f79ba73c7fabbda03c88f18'
  },
  normalServer:{
    C:'57ace431812b156fec6febe8badb47c7633bcffc5c565595dfbc82746182dcaa',
    R:'03324bdfd2f57fb12b5f6b4e669ce2d756a520b40b7289da7100d8789a39c378',
    src:'2d94c587ccecbeb533adf58711d093c59f28d2042bdf1df30811b82ad0490e14'
  }
}

export function healthFix(version,name,bytes){
  const ts=version==='src'
  const key=name.slice(0,-3)
  if(!Object.hasOwn(pins,key))return bytes
  assert.equal(name,key+(ts?'.ts':'.js'))
  assert.equal(createHash('sha256').update(bytes).digest('hex'),pins[key][version],name)
  let source=bytes.toString()
  function replace(before,after){
    assert.equal(source.split(before).length,2,before)
    source=source.replace(before,after)
  }
  if(key===service){
    const original="async getConfig(userId = 'default') {\n"+(ts?'    ':'        ')+'const profile = await this.ensureProfile(userId)'+(ts?'':';')
    const type=ts?": Awaited<ReturnType<AlipayResearchWorkflowService['ensureProfile']>>":''
    replace(original,original+`
    return this.projectConfig(userId, profile)
  }

  async readHealthConfig(userId = 'default') {
    const rows = await prisma.analysisWorkflowProfile.findMany({
      where: {userId, workflowKey: ALIPAY_RESEARCH_WORKFLOW_KEY, isActive: true}, take: 2
    })
    if (!rows.length) return null
    const profile = rows[0]
    if (rows.length !== 1 || !profile || profile.profileVersion !== ALIPAY_RESEARCH_PROFILE_VERSION ||
        profile.contractHash !== contractHash() || profile.contractJson !== JSON.stringify(WORKFLOW_CONTRACT)) {
      throw new Error('analysis_workflow_contract_version_collision')
    }
    const auth = JSON.parse(profile.snapshotAuthorizationJson)
    if (!auth || typeof auth !== 'object' || Array.isArray(auth)) throw new Error('invalid_snapshot_authorization')
    return this.projectConfig(userId, profile)
  }

  ${ts?'private ':''}async projectConfig(userId${ts?': string':''}, profile${type}) {`)
  }else if(key===scheduler){
    replace("async getStatus(userId = 'default') {","async getStatus(userId = 'default', healthOnly = false) {")
    replace('const config = await alipayResearchWorkflowService.getConfig(userId)',`const config = healthOnly
      ? await alipayResearchWorkflowService.readHealthConfig(userId)
      : await alipayResearchWorkflowService.getConfig(userId)
    if (!config) return null`)
  }else{
    replace('alipayResearchWorkflowScheduler.getStatus().catch', "alipayResearchWorkflowScheduler.getStatus('default', true).catch")
  }
  return Buffer.from(source)
}
