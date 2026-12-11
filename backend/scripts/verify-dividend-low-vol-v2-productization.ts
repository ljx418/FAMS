import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync, statSync, symlinkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import Fastify from 'fastify'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { researchDividendLowVolV2Routes } from '../src/routes/researchDividendLowVolV2.js'
import {
  DividendLowVolV2ResearchError,
  DividendLowVolV2ResearchService,
  dividendLowVolV2ResearchPathsForContract,
  dividendLowVolV2ResearchService,
} from '../src/services/research/dividendLowVolV2ResearchService.js'
import { buildDomainPackManifest, callMcpTool, listMcpTools } from '../src/mcp/registry.js'
import { createFamsMcpServer } from '../src/mcp/server.js'

const REPO_ROOT = dividendLowVolV2ResearchPathsForContract.repoRoot
const BACKEND_DIR = dividendLowVolV2ResearchPathsForContract.backendDir
const STAGE4_ROOT = join(BACKEND_DIR, 'data/gpt-audit/dividend-low-vol-v2/stage-4')
const STAGING_ROOT = join(REPO_ROOT, '.equity-agent-staging/dividend-low-vol-strategy-research-2026-10-14')
const DB_PATH = join(BACKEND_DIR, 'prisma/dev.db')

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function snapshot(paths: string[]): Record<string, string> {
  return Object.fromEntries(paths.map((path) => [path, sha256File(path)]))
}

function databaseFingerprint() {
  if (!existsSync(DB_PATH)) return null
  const stats = statSync(DB_PATH)
  const sampleSize = Math.min(64 * 1024, stats.size)
  const first = Buffer.alloc(sampleSize)
  const last = Buffer.alloc(sampleSize)
  const descriptor = openSync(DB_PATH, 'r')
  try {
    readSync(descriptor, first, 0, sampleSize, 0)
    readSync(descriptor, last, 0, sampleSize, Math.max(0, stats.size - sampleSize))
  } finally {
    closeSync(descriptor)
  }
  const sampleSha256 = createHash('sha256').update(String(stats.size)).update(first).update(last).digest('hex')
  return { size: stats.size, mtimeMs: stats.mtimeMs, sampleSha256 }
}

function assertBoundary(value: any) {
  assert.deepEqual(value, {
    formalTradingUnlocked: false,
    autoTradeUnlocked: false,
    canCreateOrder: false,
    orderCreateAllowed: false,
    databaseWrites: false,
    brokerApiCalls: false,
  })
}

async function pollRun(app: ReturnType<typeof Fastify>, jobId: string) {
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    const response = await app.inject({ method: 'GET', url: `/runs/${encodeURIComponent(jobId)}` })
    assert.equal(response.statusCode, 200)
    const body = response.json()
    if (body.status === 'completed' || body.status === 'failed') return body
    await new Promise((resolveWait) => setTimeout(resolveWait, 200))
  }
  throw new Error('Timed out waiting for isolated Stage 4 run')
}

function expectResearchError(action: () => unknown, code: string) {
  assert.throws(action, (error: unknown) => error instanceof DividendLowVolV2ResearchError && error.code === code)
}

async function main() {
  const acceptedStage4Files = readdirSync(STAGE4_ROOT)
    .filter((file) => file.startsWith('stage-4-'))
    .sort()
    .map((file) => join(STAGE4_ROOT, file))
  const frozenStage4Files = [
    ...acceptedStage4Files,
    ...readdirSync(STAGING_ROOT).filter((file) => file.startsWith('stage-4-')).sort().map((file) => join(STAGING_ROOT, file)),
    join(STAGING_ROOT, 'SHA256SUMS-STAGE4'),
  ]
  const frozenBefore = snapshot(frozenStage4Files)
  const dbBefore = databaseFingerprint()

  const spec = dividendLowVolV2ResearchService.getSpec()
  assert.equal(spec.profile, 'frozen_stage4_v1')
  assert.equal(spec.stage4Acceptance, 'pass_with_gates')
  assert.equal(spec.fixedWindows.fullHistory.length, 4)
  assert.equal(spec.fixedWindows.recentFiveYear.length, 4)
  assert.deepEqual(spec.mechanicalAcceptance.primaryHoldout.decisions.map((item: any) => item.accepted), [false, false, false])
  assert.deepEqual(spec.mechanicalAcceptance.finalTestAnnualWindows.decisions.map((item: any) => item.accepted), [false, false, false])
  assert.match(spec.indexSemantics.H20269, /total-return/)
  assert.match(spec.indexSemantics.H30269, /price index/)
  assertBoundary(spec.executionBoundary)

  const app = Fastify({ logger: false })
  await app.register(researchDividendLowVolV2Routes)

  const specResponse = await app.inject({ method: 'GET', url: '/spec' })
  assert.equal(specResponse.statusCode, 200)
  assertBoundary(specResponse.json().executionBoundary)

  const invalidProfile = await app.inject({
    method: 'POST',
    url: '/runs',
    payload: { profile: 'custom' },
  })
  assert.equal(invalidProfile.statusCode, 400)
  assert.equal(invalidProfile.json().code, 'INVALID_PROFILE')
  assertBoundary(invalidProfile.json().executionBoundary)

  const started = await app.inject({
    method: 'POST',
    url: '/runs',
    payload: { profile: 'frozen_stage4_v1' },
  })
  assert.equal(started.statusCode, 202)
  const startedJob = started.json()
  assert.match(startedJob.jobId, /^dlv2-/)
  assert.equal(startedJob.status, 'queued')
  assertBoundary(startedJob.executionBoundary)

  const duplicateWhileActive = await app.inject({
    method: 'POST',
    url: '/runs',
    payload: { profile: 'frozen_stage4_v1' },
  })
  assert.equal(duplicateWhileActive.statusCode, 409)
  assert.equal(duplicateWhileActive.json().code, 'BUSY')

  const completed = await pollRun(app, startedJob.jobId)
  assert.equal(completed.status, 'completed', JSON.stringify(completed.failure))
  assert.equal(completed.artifactCount, 17)
  assertBoundary(completed.executionBoundary)

  const runListResponse = await app.inject({ method: 'GET', url: '/runs' })
  assert.equal(runListResponse.statusCode, 200)
  assert(runListResponse.json().runs.some((run: any) => run.jobId === startedJob.jobId && run.status === 'completed'))
  assertBoundary(runListResponse.json().executionBoundary)

  const artifactListResponse = await app.inject({ method: 'GET', url: `/runs/${startedJob.jobId}/artifacts` })
  assert.equal(artifactListResponse.statusCode, 200)
  const artifactList = artifactListResponse.json()
  assert.equal(artifactList.artifacts.length, 17)
  assertBoundary(artifactList.executionBoundary)

  const summaryResponse = await app.inject({ method: 'GET', url: `/runs/${startedJob.jobId}/artifacts/summary` })
  assert.equal(summaryResponse.statusCode, 200)
  assert.equal(summaryResponse.json().content.rowCounts.rollingFiveYearWindows, 34)
  assertBoundary(summaryResponse.json().executionBoundary)

  const verificationResponse = await app.inject({ method: 'POST', url: `/runs/${startedJob.jobId}/verify`, payload: {} })
  assert.equal(verificationResponse.statusCode, 200)
  assert.equal(verificationResponse.json().verified, true)
  assert.equal(verificationResponse.json().checkedArtifactCount, 16)
  assertBoundary(verificationResponse.json().executionBoundary)

  const unknownArtifact = await app.inject({ method: 'GET', url: `/runs/${startedJob.jobId}/artifacts/not-an-artifact` })
  assert.equal(unknownArtifact.statusCode, 404)
  assert.equal(unknownArtifact.json().code, 'ARTIFACT_NOT_FOUND')
  assertBoundary(unknownArtifact.json().executionBoundary)

  expectResearchError(() => dividendLowVolV2ResearchService.getRun('../stage-4'), 'INVALID_JOB_ID')
  expectResearchError(() => dividendLowVolV2ResearchService.getRun('/tmp/absolute'), 'INVALID_JOB_ID')
  expectResearchError(() => dividendLowVolV2ResearchService.getArtifact(startedJob.jobId, '../stage-4-summary'), 'ARTIFACT_NOT_FOUND')
  expectResearchError(() => dividendLowVolV2ResearchService.getArtifact(startedJob.jobId, '/etc/passwd'), 'ARTIFACT_NOT_FOUND')

  const symlinkJobId = 'dlv2-contract-symlink-safety-20261015'
  const symlinkPath = join(dividendLowVolV2ResearchPathsForContract.runsRoot, symlinkJobId)
  if (existsSync(symlinkPath) && lstatSync(symlinkPath).isSymbolicLink()) unlinkSync(symlinkPath)
  symlinkSync(join(dividendLowVolV2ResearchPathsForContract.runsRoot, startedJob.jobId), symlinkPath, 'dir')
  try {
    expectResearchError(() => dividendLowVolV2ResearchService.getRun(symlinkJobId), 'UNSAFE_JOB_DIRECTORY')
  } finally {
    unlinkSync(symlinkPath)
  }

  const recoveredService = new DividendLowVolV2ResearchService()
  assert.equal(recoveredService.getRun(startedJob.jobId).status, 'completed')

  const isolatedJobRoot = join(dividendLowVolV2ResearchPathsForContract.runsRoot, startedJob.jobId)
  for (const acceptedPath of acceptedStage4Files) {
    const fileName = acceptedPath.split('/').at(-1)!
    const isolatedPath = join(isolatedJobRoot, fileName)
    assert(existsSync(isolatedPath), `isolated output missing ${fileName}`)
    assert.equal(sha256File(isolatedPath), sha256File(acceptedPath), `isolated output drifted from frozen Stage 4: ${fileName}`)
  }
  assert.deepEqual(snapshot(frozenStage4Files), frozenBefore, 'isolated run modified frozen Stage 4 outputs or checksum manifest')

  const requiredTools = [
    'dividend_low_vol_research.get_spec',
    'dividend_low_vol_research.start_backtest',
    'dividend_low_vol_research.list_runs',
    'dividend_low_vol_research.get_run',
    'dividend_low_vol_research.get_artifact',
    'dividend_low_vol_research.verify_artifacts',
  ]
  const registryTools = listMcpTools().tools
  for (const name of requiredTools) assert(registryTools.some((tool) => tool.name === name), `MCP registry missing ${name}`)
  assert(buildDomainPackManifest().domains.includes('dividend_low_vol_research'))
  const mcpSpec = await callMcpTool('dividend_low_vol_research.get_spec', {})
  assert.equal(mcpSpec.status, 'completed')
  assertBoundary((mcpSpec.result as any).executionBoundary)
  const mcpArtifact = await callMcpTool('dividend_low_vol_research.get_artifact', { jobId: startedJob.jobId, artifactId: 'summary' })
  assert.equal(mcpArtifact.status, 'completed')
  const mcpRuns = await callMcpTool('dividend_low_vol_research.list_runs', {})
  assert.equal(mcpRuns.status, 'completed')
  const mcpRun = await callMcpTool('dividend_low_vol_research.get_run', { jobId: startedJob.jobId })
  assert.equal(mcpRun.status, 'completed')
  const mcpVerify = await callMcpTool('dividend_low_vol_research.verify_artifacts', { jobId: startedJob.jobId })
  assert.equal(mcpVerify.status, 'completed')
  assert.equal((mcpVerify.result as any).verified, true)
  const invalidMcp = await callMcpTool('dividend_low_vol_research.get_spec', { unexpected: true })
  assert.equal(invalidMcp.status, 'failed')
  assert.equal(invalidMcp.error?.code, 'INVALID_TOOL_INPUT')

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const server = createFamsMcpServer({ profile: 'workflow', defaultUserId: 'default', transport: 'stdio' })
  const client = new Client({ name: 'dividend-low-vol-v2-productization-contract', version: '1.0.0' })
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  const listedTools = await client.listTools()
  for (const name of requiredTools) assert(listedTools.tools.some((tool) => tool.name === name), `workflow profile missing ${name}`)
  const startTool = listedTools.tools.find((tool) => tool.name === 'dividend_low_vol_research.start_backtest')
  const specTool = listedTools.tools.find((tool) => tool.name === 'dividend_low_vol_research.get_spec')
  assert.equal(startTool?.annotations?.readOnlyHint, false)
  assert.equal(specTool?.annotations?.readOnlyHint, true)
  const resources = await client.listResources()
  assert(resources.resources.some((item) => item.uri === 'fams://research/dividend-low-vol-v2/spec'))
  assert(resources.resources.some((item) => item.uri === 'fams://research/dividend-low-vol-v2/accepted-conclusion'))
  const prompt = await client.getPrompt({ name: 'dividend-low-vol-research-validation', arguments: {} })
  const promptText = prompt.messages.map((message) => message.content.type === 'text' ? message.content.text : '').join('\n')
  assert.match(promptText, /verify_artifacts/)
  assert.match(promptText, /不得调用交易、券商或数据库写入能力/)
  await client.close()
  await server.close()

  const [fullClientTransport, fullServerTransport] = InMemoryTransport.createLinkedPair()
  const fullServer = createFamsMcpServer({ profile: 'full', defaultUserId: 'default', transport: 'stdio' })
  const fullClient = new Client({ name: 'dividend-low-vol-v2-full-profile-contract', version: '1.0.0' })
  await fullServer.connect(fullServerTransport)
  await fullClient.connect(fullClientTransport)
  const fullTools = await fullClient.listTools()
  for (const name of requiredTools) assert(fullTools.tools.some((tool) => tool.name === name), `full profile missing ${name}`)
  await fullClient.close()
  await fullServer.close()

  const serviceSource = readFileSync(join(BACKEND_DIR, 'src/services/research/dividendLowVolV2ResearchService.ts'), 'utf8')
  const routeSource = readFileSync(join(BACKEND_DIR, 'src/routes/researchDividendLowVolV2.ts'), 'utf8')
  const runnerSource = readFileSync(dividendLowVolV2ResearchPathsForContract.runnerPath, 'utf8')
  const frontendPageSource = readFileSync(join(REPO_ROOT, 'frontend/src/pages/ResearchDividendLowVolV2.tsx'), 'utf8')
  const frontendAppSource = readFileSync(join(REPO_ROOT, 'frontend/src/App.tsx'), 'utf8')
  const frontendLayoutSource = readFileSync(join(REPO_ROOT, 'frontend/src/components/layout/AppLayout.tsx'), 'utf8')
  for (const source of [serviceSource, routeSource]) {
    assert.doesNotMatch(source, /from ['"].*(?:db\/prisma|broker|transactionService|orderService)/)
  }
  assert.doesNotMatch(runnerSource, /\bfetch\s*\(/)
  for (const requiredText of ['H1/H2/H3', 'H00300', 'H20269', 'H30269', 'not_observable', 'blocked', '启动隔离回测', '验证全部 SHA-256']) {
    assert(frontendPageSource.includes(requiredText), `frontend evidence missing ${requiredText}`)
  }
  assert(frontendAppSource.includes('research-dividend-low-vol-v2'))
  assert(frontendLayoutSource.includes('红利低波验证'))
  assert.doesNotMatch(frontendPageSource, />\s*(?:下单|创建订单)\s*</)
  assert.equal(databaseFingerprint()?.sampleSha256 || null, dbBefore?.sampleSha256 || null, 'research run modified the sampled production database bytes')
  assert.equal(databaseFingerprint()?.size || null, dbBefore?.size || null, 'research run changed database size')
  assert.equal(databaseFingerprint()?.mtimeMs || null, dbBefore?.mtimeMs || null, 'research run changed database modification time')

  await app.close()
  process.stdout.write(JSON.stringify({
    schemaVersion: 'fams.dividend-low-vol-v2.productization-contract.v1',
    status: 'passed',
    realRunJobId: startedJob.jobId,
    assertions: {
      spec: 'passed',
      api202AndPolling: 'passed',
      mcpManifestCallResourcesPrompt: 'passed',
      realOfflineStage4Run: 'passed',
      artifactReadAndSha256: 'passed',
      restartRecovery: 'passed',
      traversalAbsoluteSymlinkUnknownRejected: 'passed',
      concurrencyDuplicateBusy: 'passed',
      frozenStage4OutputsUnchanged: 'passed',
      databaseWrites: false,
      brokerApiCalls: false,
      orderCreation: false,
    },
    counts: { runArtifacts: 16, exposedArtifacts: 17, fixedRows: 8, holdoutDecisions: 3, finalTestDecisions: 3 },
  }, null, 2) + '\n')
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack || error.message : String(error)}\n`)
  process.exitCode = 1
})
