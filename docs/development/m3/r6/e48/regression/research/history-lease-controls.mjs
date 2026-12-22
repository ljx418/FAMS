// Installed only in the synthetic C73 post-timing controls, never in the timed servers.
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { operationRoutes } from '../dist/routes/operation.js'

export async function schedulerControls(app,prisma,path) {
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB,'1')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
  assert.equal(path,'/work/C/test.db')
  assert.equal(realpathSync(path),path)
  const prefix = '/api/v1/operations'
  const url = prefix+'/schedulers/factset-refresh'
  const where = {name:'factset_refresh'}
  const rows = []
  let schema = 0, leases = 0
  prisma.$use((p,next) => {
    if (p.model === 'Operation' && p.action === 'findFirst' && !p.args.where && p.args.select?.leaseToken) schema++
    if (p.model === 'SchedulerLease' && p.action === 'findUnique') {
      assert.deepEqual(p.args.where,where)
      leases++
    }
    return next(p)
  })
  const empty = async (_req,reply) => reply.code(204).send()
  app.get(url+'/other',empty)
  app.post(url,empty)
  await app.register(operationRoutes,{prefix})

  async function probe(label, status, expectedSchema, lease=null, method='GET', suffix='') {
    schema = leases = 0
    const res = await app.inject({method,url:url+suffix})
    const row = [label,res.statusCode,schema,leases]
    assert.deepEqual(row,[label,status,expectedSchema,status===200?1:0])
    if (status===503) assert.equal(res.json().code,'WRITER_OR_SCHEMA_UNAVAILABLE')
    if (status===200 && method==='GET') {
      const body = res.json()
      assert.equal(body.name,where.name)
      assert.deepEqual(body.runtime,{localRunning:false,taskStarted:false})
      assert.deepEqual(body.lease,lease)
    }
    rows.push(row)
  }

  return {
    async exercise() {
      await probe('initial',200,0)
      await probe('head',200,0,null,'HEAD')
      await probe('neighbor',204,1,null,'GET','/other')
      await probe('post',204,1,null,'POST')
      const state = {leaseOwner:'isolated',heartbeatAt:new Date(),leaseExpiresAt:new Date(Date.now()+60000)}
      await prisma.schedulerLease.create({data:{...where,...state}})
      const active = {...state,heartbeatAt:state.heartbeatAt.toISOString(),
        leaseExpiresAt:state.leaseExpiresAt.toISOString(),locked:true,expired:false}
      await probe('active',200,1,active)
      await probe('unchanged',200,0,active)
      const past = new Date(state.heartbeatAt.getTime()-1000)
      await prisma.schedulerLease.update({where,data:{leaseExpiresAt:past}})
      await probe('expired',200,1,{...active,leaseExpiresAt:past.toISOString(),locked:false,expired:true})
      await prisma.schedulerLease.delete({where})
      await probe('removed',200,1)
    },
    deny: (label,count=0) => probe(label,503,count),
    done: () => console.log('E48_LEASE_CONTROL '+JSON.stringify(rows)),
  }
}
