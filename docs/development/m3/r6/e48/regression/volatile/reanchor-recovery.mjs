// Extra fault control, never a substitute for the unmodified B+ 359 journey.
// The pinned fixture requires a new /work/C/test.db on tmpfs and no real network.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export function withReanchorFailure(original) {
  assert.equal(createHash('sha256').update(original).digest('hex'),
    '10d8b53206d2f6359f68364d05fbaf2ad6051b3506a772dcdadc25e1c8844bdd')
  const accept = "  phase='decide:accept'"
  const replay = "  phase='decide:replay'"
  for (const step of [accept, replay]) assert.equal(original.split(step).length, 2)
  return original.replace(accept, () => `
  phase='decide:link-fault'
  const key='reanchor-continuation:'+parent.reviewId
  const countOps=()=>db.operation.count({where:{type:'daily_portfolio_review',idempotencyKey:key}})
  assert.equal(await countOps(),0)
  await db.$executeRawUnsafe(\`CREATE TRIGGER reject_parent_link BEFORE UPDATE OF reportJson ON DailyReviewRun
    WHEN NEW.status='reanchor_resolved' AND json_extract(NEW.reportJson,'$.reanchorGate.continuationOperationId') IS NOT NULL
    BEGIN SELECT RAISE(IGNORE); END\`)
  const linkFault=await raw('POST','/'+parent.reviewId+'/reanchor-decisions',decision)
  assert.equal(linkFault.statusCode,409,linkFault.body)
  assert.match(linkFault.body,/REANCHOR_DECISION_CONFLICT/)
  const saved=await read(parent.reviewId)
  assert.equal(saved.status,'reanchor_resolved')
  const savedGate=JSON.parse(saved.reportJson).reanchorGate
  assert.deepEqual(savedGate.confirmedVersionIds,[decision.versionId])
  assert.equal(savedGate.originalDraftsRemainBlocked,true)
  assert.ok(!savedGate.continuationOperationId && !savedGate.continuationReviewId)
  assert.equal((await children()).length,0)
  assert.equal(await countOps(),0)
  await db.$executeRawUnsafe('DROP TRIGGER reject_parent_link')
  t.diagnostic('REANCHOR_LINK_ROLLBACK_OK')
` + accept).replace(replay, () => `
  phase='decide:legacy-unlinked'
  assert.equal(await countOps(),1)
  // Restore only the unlinked parent image, leaving the real completed child intact.
  await db.dailyReviewRun.update({
    where:{id:parent.reviewId,userId,status:'reanchor_resolved',reportJson:resolved.reportJson},
    data:{reportJson:saved.reportJson},
  })
  const recovered=await call('POST','/'+parent.reviewId+'/reanchor-decisions',decision)
  assert.equal(recovered.continuation?.reused,true)
  assert.equal(recovered.continuation.reviewId,child.reviewId)
  assert.equal(recovered.continuation.operationId,child.operationId)
  assert.deepEqual(JSON.parse((await read(parent.reviewId)).reportJson),JSON.parse(resolved.reportJson))
  assert.equal(await countOps(),1)
  assert.equal((await children()).length,1)
  t.diagnostic('REANCHOR_LEGACY_BACKLINK_OK')
` + replay)
}
