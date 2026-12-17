import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertReviewBudgetAvailable as check } from '../src/services/runtime/reviewBudgetFence.js'

test('unknown effects fence only their budget; ownership is checked at insertion', async () => {
  const root = await mkdtemp(join(tmpdir(), 'r2-fence-'))
  const db = new PrismaClient({datasources:{db:{url:'file:'+join(root,'fixture.db')}}})
  try {
    await db.$executeRawUnsafe(`CREATE TABLE Operation (id TEXT PRIMARY KEY, userId TEXT, type TEXT,
      inputJson TEXT, status TEXT, leaseToken TEXT, leaseExpiresAt DATETIME, cancelRequested BOOLEAN)`)
    await db.$executeRaw`INSERT INTO Operation VALUES ('old','u','daily_portfolio_review','{"brokerWorkflow":true,"oneClickContext":{"volatilityWorkflowSchemaVersion":"v1"}}','running',NULL,NULL,false)`
    await assert.rejects(check(db,'u','broker'), /BUDGET_UNRESOLVED/)
    await check(db,'v','broker')
    await db.$transaction(async tx=>{
      await check(tx,'u','alipay')
      await tx.$executeRaw`INSERT INTO Operation VALUES ('p','u','portfolio_management_review','{}','running','token',${new Date(Date.now()+60000)},false)`
    })
    const parent = {id:'p',token:'token'}
    await check(db,'u','alipay',parent)
    await assert.rejects(check(db,'u','alipay'), /BUDGET_UNRESOLVED/)
    await assert.rejects(check(db,'u','alipay',{...parent,token:'old'}), /LEASE_LOST/)
    await db.$executeRaw`UPDATE Operation SET cancelRequested=true WHERE id='p'`
    await assert.rejects(check(db,'u','alipay',parent), /LEASE_LOST/)
    await db.$executeRaw`UPDATE Operation SET cancelRequested=false, leaseExpiresAt=${new Date(1)} WHERE id='p'`
    await assert.rejects(check(db,'u','alipay',parent), /LEASE_LOST/)
    await db.$executeRaw`UPDATE Operation SET status='completed' WHERE id='p'`
    await db.$executeRaw`UPDATE Operation SET inputJson='bad' WHERE id='old'`
    await assert.rejects(check(db,'u','alipay'), /BUDGET_UNRESOLVED/)
    assert.equal(await db.operation.count(),2)
  } finally {
    await db.$disconnect()
    await rm(root,{recursive:true,force:true})
  }
})
