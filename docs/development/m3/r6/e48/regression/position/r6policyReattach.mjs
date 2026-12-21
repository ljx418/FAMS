import assert from 'node:assert/strict'
import { exposureBridge } from './r6exposureBridge.mjs'

// Keep the two sides of a restart in ONE isolated ledger. A second 158 run
// would allocate a different transition policy and could not test the binding.
export function reattach(normal, analysis) {
  function split(text, marker) {
    const parts = text.split(marker)
    assert.equal(parts.length, 2, marker)
    return parts
  }
  const bridge = split(exposureBridge(normal, analysis), "  t.diagnostic('legacy exposure:")[0]
  const [setup, body] = split(bridge, '  const app=Fastify()')
  const [, register] = split(body, '  const runtime=await registerNormalAccountApplication(app,')
  const [options, facts] = split(register, ')\n  const service=runtime?.application')
  const instance = split(split(normal, '  // parseInstancePolicy guards, exercised before any instance exists.')[1],
    '  // Reproduce the exact projection')[0]
  const assignment = split(split(normal, '  const assignment=managedAssignmentSchema.parse(')[1],
    '  const probeAllocation=assignment.allocations')[0]
  return setup.replace('import { listInstances }', 'import { listInstances, instanceView, managedAssignmentSchema }')
    .replace('import { hash }', 'import { hash, policySchema }')
    .replace('import { loadNormalSources,', 'import { loadNormalSources, normalPlanningKey, planningScopeSchema,')
    .replace("import Fastify from", "import { planningEvidenceKey } from '../src/platform/account-context/industryEtfAdapter.js'\nimport Fastify from")
    .replace('Alipay facts match the legacy capture, sourced exposure and active target without granting advice',
      'Alipay reattaches the same transition policy, assignment proposal and exposure head without replay') + `
  const app=Fastify(), next=Fastify()
  let closed=false
  t.after(async()=>{
    try { if (!closed) await app.close() }
    finally { try { await next.close() } finally { await prisma.$disconnect() } }
  })
  const attach=(server:typeof app)=>registerNormalAccountApplication(server,${options})
  const runtime=await attach(app)
  const service=runtime?.application${facts.replace('const repository=service.repository', 'let repository=service.repository')}
${instance}
  // The proposed allocation is not an authorized, effective slice.
  const project=(c:typeof ctx)=>{
    assert.ok(c.snapshot && c.valuation && hasCompleteFactCoverage(c))
    assert.equal(c.assignment,null)
    const matches=listInstances(c,principalId,accountId).filter(row=>row.instanceId===instanceId&&!row.retired)
    assert.equal(matches.length,1)
    const probeInstance=matches[0]
    const assignment=managedAssignmentSchema.parse(${assignment.replace('ctx.snapshot.snapshotId', 'c.snapshot.snapshotId').trim()}
    const view=instanceView({...c,managedSlices:assignment.allocations,assignment:{...assignment,
      allocations:assignment.allocations.map(({instanceId,managedEffectiveFrom,effectiveTo,...slice})=>slice)}},probeInstance)
    assert.ok(view.assignment && view.assignment.allocations.length===1)
    const {policy:p}=probeInstance
    const scope=planningScopeSchema.parse({principalId,accountId,instanceId,basketId:probeInstance.basketId,
      strategyKey:p.strategyKey,releaseId:p.releaseId,policyHash:p.policyHash,ruleSha256:p.constraints.ruleSha256,
      registrySha256:p.constraints.registrySha256,snapshotHash:hash(c.snapshot),assignmentHash:hash(view.assignment)})
    const key=normalPlanningKey(scope)
    assert.equal(key,planningEvidenceKey(view))
    assert.notEqual(key,normalPlanningKey({...scope,snapshotHash:hash('stale')}))
    // A lookup hit is insufficient: the assignment must be checked separately.
    assert.equal(key,normalPlanningKey({...scope,assignmentHash:hash('foreign')}))
    return {scope,key,valuation:c.valuation.sourceSha256,version:probeInstance.policyVersion}
  }
  const expected=project(ctx)
  assert.equal(record.id,ctx.transitionManagement.activePolicyId)
  assert.equal(record.version,1)
  const confirmed=await effects()
  assert.equal(confirmed.plan,null)
  assert.deepEqual([confirmed.advice,confirmed.actions,confirmed.executions,confirmed.reviews.length],[0,0,0,0])
  await app.close()
  closed=true
  await prisma.$disconnect()
  await prisma.$connect()
  const second=await attach(next)
  assert.ok(second?.application && second.sources)
  await next.ready()
  assert.notEqual(second.sources,runtime.sources)
  assert.notEqual(second.sources.planning,planning)
  assert.deepEqual([...second.sources.blocked],[])
  assert.equal(second.sources.observations.size,1)
  assert.deepEqual([...fixedLocalChannels(second,principal)],[['alipay',accountId]])
  assert.notEqual(second.application.repository,repository)
  repository=second.application.repository
  const after=await context()
  assert.deepEqual(after,ctx)
  assert.equal(after.transitionManagement?.activePolicyId,record.id)
  assert.deepEqual(await repository.entity(principalId,accountId,'transition-policy',record.id),record)
  assert.deepEqual(project(after),expected)
  assert.deepEqual(await readExposure(after),source)
  assert.deepEqual(await strategies.getCurrentAdviceTargetUsing(prisma,userId),target)
  assert.deepEqual(await effects(),confirmed)
  assert.equal(second.sources.planning.qualifications.size,0)
  assert.equal(second.sources.planning.verifiedPlanning?.size,0)
  t.diagnostic('reattach: same transition record, proposed scope, exposure and target; zero grants, no replay')
})
`
}
