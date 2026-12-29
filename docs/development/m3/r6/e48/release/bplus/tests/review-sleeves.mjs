// Run from the isolated C/backend after compiling the report and preparing an empty tmpfs schema.
import assert from 'node:assert/strict'
import { statfsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after, test } from 'node:test'

assert.deepEqual(Object.keys(networkInterfaces()), [])
assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1')
assert.equal(process.env.DATABASE_URL, 'file:/work/test.db')
assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH, '/work/test.db')
assert.equal(statfsSync('/work/test.db').type, 0x01021994)
const load = name => import(pathToFileURL(resolve('dist', name + '.js')).href)
const { prisma } = await load('db/prisma')
const { dailyReviewHtmlService } = await load('services/review/dailyReviewHtmlService')
after(async () => { await prisma.$disconnect() })
assert.equal(await prisma.user.count(), 0)
const { id: userId } = await prisma.user.create({ data: {
  name: 'fixture', email: 'fixture@example.invalid', passwordHash: 'disabled',
} })

async function render(change) {
  const symbol = 'EXAMPLE'
  const value = { core: '10', satellite: '3.0000', reboundExit: 2 }
  const currentDerived = { core: 10, satellite: '0.1', reboundExit: '0.2', remainingSatelliteCapacity: 2.9 }
  const facts = {
    positions: [{ symbol, quantity: '10.3000' }], fallbackUsed: false,
    userRules: [{ symbol, rule: 'core_satellite_capacity', value, currentDerived }],
    downtrendGrids: { EXAMPLE: { allocation: { ...value } } },
  }
  change(facts, currentDerived)
  const reportJson = JSON.stringify({ reconciliation: { confirmedFacts: facts } })
  const row = await prisma.dailyReviewRun.create({ data: {
    userId, reportJson, sessionType: 'manual', triggerSource: 'fixture', status: 'completed',
  } })
  const { html } = await dailyReviewHtmlService.render(row.id, userId)
  assert.deepEqual(await prisma.dailyReviewRun.findUnique({ where: { id: row.id } }), row)
  const section = html.split('分仓核对与暂停线')[1].split('</section>')[0]
  assert.ok(section.includes('交接核心仓'))
  return section
}

test('fractional units are checked exactly; capacity is not a deployed holding', async () => {
  assert.match(await render(() => {}), /分仓合计与实持一致/)
  assert.match(await render(f => { f.positions[0].quantity = 10.3001 }), /分仓合计与实持不符/)
})

test('an equal cap cannot conceal a different split, or a quantity mismatch', async () => {
  const section = await render(f => {
    f.downtrendGrids.EXAMPLE.allocation = { core: 9, satellite: 4, reboundExit: 2 }
    f.positions[0].quantity = 11
  })
  assert.match(section, /分仓合计与实持不符；目标拆分与本次策略不同/)
  assert.doesNotMatch(section, /与实持一致/)
})

test('missing, ambiguous and fallback facts are not proof of a match', async () => {
  for (const change of [
    f => { f.positions = [] },
    f => { f.positions.push({ ...f.positions[0] }) },
    f => { f.fallbackUsed = true },
    (_, cur) => { delete cur.core },
    (_, cur) => { cur.satellite = null },
    (_, cur) => { cur.satellite = '0.10001' },
    (_, cur) => { cur.satellite = '1e-1' },
  ]) assert.match(await render(change), /持仓或分仓待核/)
})

test('unknown targets and capacity are not silently shown as zero or interpreted as markup', async () => {
  const section = await render((f, cur) => {
    delete f.downtrendGrids.EXAMPLE.allocation.core
    cur.remainingSatelliteCapacity = '<img src=x>'
  })
  assert.match(section, /策略目标待核/)
  assert.match(section, /<td>待核<\/td><td>未记录暂停线/)
  assert.doesNotMatch(section, /<img/)
})
