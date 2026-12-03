import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { prisma } from '../../src/db/prisma.js'
import { publicPortfolioMcpHttpRouter } from '../../src/mcp/portfolioHttp.js'
import { composePlatformWorkflow } from '../../src/services/investment-workflow/platformWorkflowComposition.js'
import { portfolioMcpAuthService } from '../../src/services/mcp/portfolioMcpAuthService.js'
import { servePlatformCandidateFrontend } from '../../src/routes/platformWorkflow.js'
import { AccountRepository } from '../../src/platform/account-context/repository.js'
import { attachmentRoles, projectAttachmentObservations } from '../../src/platform/account-context/userAttachmentObservations.js'
import { getObservations, type AccountObservation } from '../../src/platform/account-context/accountObservations.js'
import { loadNormalSources, observationPinSchema, sourcePinSchema, type ObservationPin } from '../../src/platform/account-context/normalSources.js'
import { sha256 } from '../../src/platform/strategy-release/validate.js'

if (process.env.FAMS_PLATFORM_CANDIDATE !== '1' || process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1'
  || process.env.DATABASE_URL !== 'file:/work/candidate/test.db' || process.env.FAMS_SQLITE_DATABASE_PATH !== '/work/candidate/test.db')
  throw Error('ISOLATION_REQUIRED')

const checks: string[] = []
const check = (ok: unknown, description: string) => { assert.ok(ok, description); checks.push(description) }
const token = 'isolated-attachment-observe-token'
const mcpToken = 'fams_mcp_isolated-attachment-test-only'
const auth = { authorization: 'Bearer ' + token }
const clock = () => new Date('2026-11-28T09:00:00Z')
const configPath = (mode: string) => '/repo/attachment-' + mode + '-startup.json'
const controls = (mode: 'observe' | 'attached') => {
  const filename = configPath(mode), file = readFileSync(filename)
  return {
    FAMS_PLATFORM_MODE: mode, FAMS_PLATFORM_CONFIG_PATH: filename, FAMS_PLATFORM_CONFIG_BYTES: String(file.length),
    FAMS_PLATFORM_CONFIG_SHA256: sha256(file), FAMS_PLATFORM_GRANT_TEST: token,
    FAMS_PLATFORM_GRANT_TEST_NO_READ: 'isolated-wrong-attachment-scope',
    FAMS_PLATFORM_GRANT_TEST_OTHER: 'isolated-foreign-attachment',
  }
}
const pin = observationPinSchema.parse(JSON.parse(readFileSync(configPath('observe'), 'utf8')).observation)
assert.ok('profile' in pin)
const accountIds = pin.expectedAccountIds
const route = (name: string, accountId: string) =>
  '/api/v1/platform-workflow/v2/' + name + '?accountId=' + encodeURIComponent(accountId)
function decimalSum(rows: readonly (string | null)[]) {
  return rows.reduce<bigint>((sum, value) => {
    assert.ok(value !== null && /^-?\d+(?:\.\d{1,2}0*)?$/.test(value), 'invalid monetary control')
    const [whole, fraction = ''] = value.replace(/^-/, '').split('.')
    return sum + (BigInt(whole) * 100n + BigInt(fraction.slice(0, 2).padEnd(2, '0'))) * (value.startsWith('-') ? -1n : 1n)
  }, 0n)
}
function checkReadback(observation: AccountObservation, accountId: string, index: number) {
  const ext = observation.attachment
  const alipay = index === 0
  check(ext?.schemaVersion === 'fams.sb-account-attachment.v1' && observation.accountId === accountId
    && observation.principalId === pin.expectedPrincipalId && observation.accountGroup === (alipay ? 'alipay' : 'tonghuashun')
    && ext.rows.length === (alipay ? 9 : 6), 'scope and complete source rows')
  assert.ok(ext)
  check(observation.holdings.length === 0 && ext.rows.every(row => !('holdingId' in row) && !('assetId' in row))
    && !JSON.stringify(observation).includes('.json') && !JSON.stringify(observation).includes('.png')
    && !JSON.stringify(observation).includes('quoteObservedAt'), 'no business keys or private references')
  check(ext.factAtBasis.factAt === '2026-11-28T15:00:00+08:00' && ext.factAtBasis.sourceKind === 'user_statement'
    && observation.basis.sourceKind === 'account_capture' && observation.basis.sourceSha256 !== ext.factAtBasis.sourceSha256
    && observation.basis.factAt === ext.factAtBasis.factAt, 'clarified cutoff distinct from capture and quote evidence')
  const amount = decimalSum(ext.rows.map(row => row.marketValue.value))
  check(alipay
    ? amount === decimalSum([ext.summary.screenshotTotal.value])
      && ext.rows.every(row => row.total.value === null && row.sellable.value === null && row.frozen.value === null && row.symbol === null)
      && !!ext.userAvailability?.allHoldingsAvailable && ext.pnlConflict === null
    : amount === decimalSum([ext.summary.stockMarketValue.value])
      && amount + decimalSum([observation.cash.balance.value]) === decimalSum([ext.summary.totalAssets.value])
      && ext.rows.every(row => row.total.value !== null && row.sellable.value !== null && row.frozen.value !== null
        && BigInt(row.sellable.value) + BigInt(row.frozen.value) <= BigInt(row.total.value) && row.priceSemantics === 'display_price_only')
      && ext.pnlConflict?.code === 'aggregate_vs_rows_pnl_conflict'
      && decimalSum(ext.rows.map(row => row.displayFacts.displayPnl.value)) === decimalSum([ext.pnlConflict.rowsPnlTotal])
      && decimalSum([ext.pnlConflict.headerPnl.value]) !== decimalSum([ext.pnlConflict.rowsPnlTotal]), 'conservation and original display conflict')
  check(ext.userDeclaredFee.rate.value !== null && ext.userDeclaredFee.chargeBasis === (alipay ? null : 'one_way')
    && ext.userDeclaredFee.executionQualified === false && ext.userDeclaredFee.minimumFee === null
    && ext.userDeclaredFee.taxesAndOtherFeesIncluded === null && observation.currentFee.value === null
    && observation.obligations.userStatement === null && observation.obligations.historicalOrders === null
    && observation.policies.length === 0, 'declared fee kept separate and no inferred obligations or policies')
}

function tamperControls(attachment: Extract<ObservationPin, { profile: string }>) {
  const sources = (observation: ObservationPin, now = clock()) => loadNormalSources({ observation }, now)
  check(!sources({ ...attachment, accountBindings: [] }).observations.size, 'unbound attachment refused')
  check(!sources({ ...attachment, accountBindings: attachment.accountBindings.map(row => ({ ...row, principalId: 'foreign' })) }).observations.size,
    'foreign binding refused')
  check(!sources({ ...attachment, accountBindings: attachment.accountBindings.map(row => ({ ...row, accountId: 'other' })) }).observations.size,
    'account mismatch and ambiguity refused')
  check(!sources({ ...attachment, requiredUse: 'manual_plan' }).observations.size
    && !sourcePinSchema.safeParse({ ...attachment, requiredUse: 'manual_plan' }).success
    && !sourcePinSchema.safeParse({ ...attachment, requiredUse: 'record_facts' }).success, 'attachment cannot be planning or facts')
  check(!sources(attachment, new Date('2026-11-28T10:00:00Z')).observations.size, 'exclusive use expiry')
  const loaded = sources(attachment)
  const reader = { principalId: attachment.expectedPrincipalId, accountIds: new Set(attachment.expectedAccountIds), scopes: new Set(['platform:read']) }
  check(getObservations(loaded, clock, reader, attachment.expectedAccountIds[0]).observation !== null,
    'loaded observation is readable within its source use window')
  const expired = getObservations(loaded, () => new Date('2026-11-28T10:00:00Z'), reader, attachment.expectedAccountIds[0])
  check(expired.observation === null && expired.blockers.includes('SOURCE_USE_EXPIRED'),
    'source loaded before expiry is hidden at read-time expiry')
  check(!sources({ ...attachment, declarationSha256: '0'.repeat(64) }).observations.size, 'declaration byte tamper refused')
  const { profile, accountBindings, ...archive } = attachment
  void profile; void accountBindings
  check(!sources(archive).observations.size, 'unversioned archive binding cannot guess attachment format')

  const candidates: [string, (data: Record<string, any>) => void][] = [
    ['missing holding', value => value.accounts.alipay.holdings.pop()],
    ['amount-as-units', value => { const row = value.accounts.alipay.holdings[0]; row.fields.total = row.fields.marketValue }],
    ['account time as quote', value => { const a = value.accounts.tonghuashun; a.holdings[0].fields.lastPrice.quoteObservedAt = a.accountBasis.factAt }],
    ['masked PnL conflict', value => { value.accounts.tonghuashun.displayPnlConflict = null }],
    ['wrong fee pointer', value => { value.accounts.tonghuashun.userDeclaredFee.rate.lineage.pointer += '-wrong' }],
    ['rewritten device clock', value => { value.accounts.alipay.accountBasis.imageClock = '00:00' }],
  ]
  for (const [description, mutate] of candidates) {
    const temp = mkdtempSync('/work/attachment-control-')
    try {
      const root = temp + '/source'
      cpSync(attachment.root, root, { recursive: true })
      const name = 'account-observation-mapping.json', mapFile = root + '/' + name
      const data = JSON.parse(readFileSync(mapFile, 'utf8'))
      mutate(data)
      const disclaimer = JSON.parse(readFileSync(attachment.declarationPath, 'utf8'))
      const manifestPath = root + '/manifest.json', manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      const replace = (filename: string, content: unknown) => {
        const bytes = Buffer.from(JSON.stringify(content))
        chmodSync(root + '/' + filename, 0o600)
        writeFileSync(root + '/' + filename, bytes, { mode: 0o600 })
        const row = disclaimer.inputFiles.find((entry: { path: string }) => entry.path === filename)
        row.bytes = bytes.length
        row.sha256 = sha256(bytes)
        return { bytes: row.bytes, sha256: row.sha256 }
      }
      manifest.files[name] = replace(name, data)
      replace('manifest.json', manifest)
      const declaration = Buffer.from(JSON.stringify(disclaimer)), declarationPath = temp + '/declaration.json'
      writeFileSync(declarationPath, declaration, { mode: 0o600 })
      const changed = { ...attachment, root, declarationPath, declarationBytes: declaration.length, declarationSha256: sha256(declaration) }
      check(!loadNormalSources({ observation: changed, syntheticControl: true }, clock()).observations.size, description + ' rejected after re-pinning bytes')
    } finally { rmSync(temp, { recursive: true, force: true }) }
  }
  const temp = mkdtempSync('/work/attachment-set-control-')
  try {
    const root = temp + '/source'
    cpSync(attachment.root, root, { recursive: true })
    const declarationPath = temp + '/declaration.json'
    cpSync(attachment.declarationPath, declarationPath)
    const changed = { ...attachment, root, declarationPath }
    check(loadNormalSources({ observation: changed, syntheticControl: true }, clock()).observations.size === 2, 'repinned-path control accepts unchanged files')
    writeFileSync(root + '/extra.json', '{}', { mode: 0o600 })
    check(!loadNormalSources({ observation: changed, syntheticControl: true }, clock()).observations.size, 'extra member refused')
    rmSync(root + '/extra.json')
    rmSync(root + '/user-clarification-01.json')
    check(!loadNormalSources({ observation: changed, syntheticControl: true }, clock()).observations.size, 'missing exact member refused')
  } finally { rmSync(temp, { recursive: true, force: true }) }
}

async function main() {
  const readonlyApp = Fastify({ logger: false })
  const attached = Fastify({ logger: false })
  const client = new Client({ name: 'sb-attachment-controls', version: '1' })
  let httpClosed = false, databaseDisconnected = false
  try {
    check(!existsSync('/work/candidate/test.db'), 'disposable store absent before observe')
    const observe = await composePlatformWorkflow(readonlyApp, undefined, controls('observe'), clock)
    if (observe?.runtime.sources?.observations.size !== 2 && 'profile' in pin) {
      const declaration = JSON.parse(readFileSync(pin.declarationPath, 'utf8'))
      try {
        projectAttachmentObservations(new Map(declaration.inputFiles.map((file: { path: string }) =>
          [file.path, { pin: file, bytes: readFileSync(pin.root + '/' + file.path) }])), declaration,
          pin.accountBindings, Date.parse(declaration.validUntil), clock())
      } catch (error: any) {
        process.stderr.write(JSON.stringify({issues: error.issues?.map((issue: { code: string; path: string[] }) => [issue.code, issue.path]),
          location: String(error.stack).split('\n').filter(line => line.includes('userAttachmentObservations.ts')).slice(0,3)})+'\n')
      }
    }
    check(observe?.runtime.application === null && observe.runtime.sources?.observations.size === 2, 'normal observe composition')
    const expected: string[] = []
    for (const [index, id] of accountIds.entries()) {
      const reply = await readonlyApp.inject({ url: route('observations', id), headers: auth })
      check(reply.statusCode === 200 && reply.headers['cache-control'] === 'no-store' && reply.json().readOnly === true, 'private normal REST observation')
      checkReadback(reply.json().observation, id, index)
      expected.push(reply.body)
      check((await readonlyApp.inject({ url: route('context', id), headers: auth })).statusCode === 503, 'observe cannot produce a strict snapshot')
      check((await readonlyApp.inject({ url: route('observations', id) })).statusCode === 401
        && (await readonlyApp.inject({ url: route('observations', id), headers: { authorization: 'Bearer isolated-wrong-attachment-scope' } })).statusCode === 403
        && (await readonlyApp.inject({ url: route('observations', id), headers: { authorization: 'Bearer isolated-foreign-attachment' } })).json().observation === null,
      'REST rejects unauthorized scope and cross-principal values')
    }
    check((await readonlyApp.inject({ url: route('observations', 'ungranted'), headers: auth })).statusCode === 403, 'REST rejects ungranted account')
    const readback = spawnSync('/usr/bin/node', ['--import', '/repo/backend/node_modules/tsx/dist/loader.mjs',
      fileURLToPath(import.meta.url), '--readback'], { encoding: 'utf8', timeout: 25000 })
    check(readback.status === 0 && JSON.parse(readback.stdout).every((digest: string, index: number) =>
      digest === sha256(expected[index])) && JSON.parse(readback.stdout).length === 2, 'fresh process REST byte parity')
    check(!existsSync('/work/candidate/test.db'), 'observe and readback never created a database')

    assert.ok('profile' in pin)
    check(Object.keys(attachmentRoles).length === 6, 'exact attachment role set')
    tamperControls(pin)
    const schemaPath = '/repo/backend/node_modules/.prisma/client/schema.prisma'
    check(sha256(readFileSync(schemaPath)) === 'f63a7b323019c54c3d89ba17f2be8b6262f1fd90cb9263878169b1f302d4af25', 'pinned disposable schema')
    const schema = spawnSync('/usr/bin/node', ['/repo/backend/node_modules/prisma/build/index.js', 'db', 'push',
      '--skip-generate', '--schema', schemaPath], { encoding: 'utf8', timeout: 45000 })
    writeFileSync('/work/results/attachment-schema-stdout.log', schema.stdout ?? '')
    writeFileSync('/work/results/attachment-schema-stderr.log', schema.stderr ?? '')
    check(schema.status === 0, 'disposable auth schema ready')
    await prisma.user.create({ data: { id: pin.expectedPrincipalId, name: 'isolated attachment fixture',
      email: 'sb-attachment@isolation.test', passwordHash: 'no-login-fixture' } })
    await portfolioMcpAuthService.ensureStorage()
    await prisma.mcpAccessToken.create({ data: { id: 'synthetic-attachment-grant', userId: pin.expectedPrincipalId,
      name: 'isolation-only', tokenPrefix: 'test', tokenHash: sha256(mcpToken), scopesJson: '["platform:read"]' } })
    const repository = new AccountRepository(prisma)
    await repository.initialize()
    await repository.put(prisma, 'synthetic-old-obligation', 'synthetic-account', 'run', 'untouched', { status: 'queued' })
    const ledger = async () => JSON.stringify(await prisma.$queryRawUnsafe('SELECT * FROM PlatformAccountEntity ORDER BY rowid'))
    const before = await ledger()
    const composition = await composePlatformWorkflow(attached, prisma, controls('attached'), clock)
    check(composition?.runtime.application, 'normal attached composition with initialized disposable store')
    await attached.register(publicPortfolioMcpHttpRouter, { prefix: '/mcp', platform: composition! })
    if (process.argv.includes('--ui')) {
      attached.get('/health', async () => {
        const rows = await prisma.$queryRawUnsafe<unknown[]>('SELECT 1 AS isolated_ready')
        assert.equal(rows.length, 1)
        return { status: 'ok', database: 'ok', environment: 'disposable_isolated_host',
          operations: { runningOperations: 0, queuedOperations: 0 } }
      })
      servePlatformCandidateFrontend(attached, '/work/frontend/dist', token)
    }
    const address = await attached.listen({ host: '127.0.0.1', port: 4173 })
    await client.connect(new StreamableHTTPClientTransport(new URL(address + '/mcp'),
      { requestInit: { headers: { authorization: 'Bearer ' + mcpToken } } }))
    for (const [index, id] of accountIds.entries()) {
      const response = await attached.inject({ url: route('observations', id), headers: auth })
      check(response.statusCode === 200 && response.body === expected[index], 'attached and observe REST parity')
      const sdk = await client.callTool({ name: 'platform_v2_observations', arguments: { accountId: id } })
      check(!sdk.isError && JSON.stringify(sdk.structuredContent) === expected[index], 'restricted SDK and REST exact parity')
      const context = await attached.inject({ url: route('context', id), headers: auth })
      check(context.statusCode === 200 && context.json().context.snapshot === null, 'attached source never creates a strict snapshot')
    }
    const wrongAccount = await client.callTool({ name: 'platform_v2_observations', arguments: { accountId: 'ungranted' } })
    check(wrongAccount.isError === true && !JSON.stringify(wrongAccount).includes('sourceRowRef'), 'SDK cross-account request refused')
    const capabilities = await attached.inject({ url: '/api/v1/platform-workflow/v2/capabilities', headers: auth })
    check(capabilities.json().writeEnabled === false, 'attachment read grant does not authorize writes')
    if (process.argv.includes('--ui')) {
      const ui = spawn('/usr/bin/node', ['/repo/scripts/verify-sb-transition-ui.mjs', '--attachment-observation'],
        { stdio: ['ignore', 'inherit', 'inherit'], timeout: 100000, killSignal: 'SIGKILL' })
      const status = await new Promise<number>(resolve => { ui.on('error', () => resolve(1)); ui.on('exit', code => resolve(code ?? 1)) })
      check(status === 0, 'original workspace at three widths')
    }
    check(before === await ledger() && (await prisma.mcpAccessToken.findUnique({ where: { id: 'synthetic-attachment-grant' } }))?.lastUsedAt === null,
      'no account ledger, obligation or token fact mutation')
  } finally {
    try { await client.close() } finally {
      try { await attached.close(); await readonlyApp.close(); httpClosed = true } finally {
        await prisma.$disconnect()
        databaseDisconnected = true
        writeFileSync('/work/results/attachment-verification.json', JSON.stringify({ checks, httpClosed, databaseDisconnected }, null, 2))
      }
    }
  }
}

if (process.argv.includes('--readback')) {
  const reader = Fastify({ logger: false })
  try {
    await composePlatformWorkflow(reader, undefined, controls('observe'), clock)
    const digests = []
    for (const id of accountIds) {
      const reply = await reader.inject({ url: route('observations', id), headers: auth })
      assert.ok(reply.statusCode === 200 && reply.json().status === 'succeeded', 'fresh isolated observation unavailable')
      digests.push(sha256(reply.body))
    }
    process.stdout.write(JSON.stringify(digests))
  } finally { await reader.close(); await prisma.$disconnect() }
} else await main().catch((error: unknown) => {
  process.stderr.write('ATTACHMENT_VERIFICATION_FAILED ' + (error instanceof assert.AssertionError ? error.message : error instanceof Error ? error.name : 'unknown') + '\n')
  process.exitCode = 1
})
