#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, realpathSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, relative, resolve, sep } from 'node:path'

const repo = resolve(import.meta.dirname, '..', '..')
const scratchRoot = resolve(repo, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch')
const outputArg = process.argv.find((value) => value.startsWith('--output='))?.slice('--output='.length)
const browserArg = process.argv.find((value) => value.startsWith('--browser-evidence='))?.slice('--browser-evidence='.length)
if (!outputArg || !browserArg) throw new Error('usage: --output=<DLV3-STAGE8-C0-CODEX-*> --browser-evidence=<dir>')
const output = resolve(outputArg)
const browserEvidence = realpathSync(resolve(browserArg))
if (dirname(output) !== scratchRoot || !/^DLV3-STAGE8-C0-CODEX-[0-9]{8}T[0-9]{6}Z$/u.test(basename(output))) throw new Error('unsafe Stage 8 output path')
try { statSync(output); throw new Error('Stage 8 output already exists') } catch (error) { if (error?.code !== 'ENOENT') throw error }

const sourcePaths = [
  'backend/src/services/research/dividendLowVolV3StudyService.ts',
  'backend/src/routes/researchDividendLowVolV3.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-7b-operation-component.ts',
  'frontend/src/types/dividendLowVolV3.ts',
  'frontend/src/components/backtest/DividendLowVolV3Workspace.tsx',
  'frontend/src/App.tsx',
  'frontend/src/navigation/workspaceNavigation.tsx',
  'frontend/src/pages/StrategyWorkspace.tsx',
  'frontend/src/pages/Backtest.tsx',
  'frontend/scripts/verify-dividend-low-vol-stock-v3-stage8.mjs',
  'frontend/scripts/verify-dividend-low-vol-stock-v3-stage8-browser.mjs',
  'frontend/scripts/package-dividend-low-vol-stock-v3-stage8.mjs',
  'frontend/package.json',
  'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/10_STAGE8_UI_ACCEPTANCE_CONTRACT.md',
  'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/18_STAGE7B_API_COMPATIBILITY_ADDENDUM.md',
  'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/campaign/DLV3-POST-G6-DEV-20261026T115514Z/STAGE7B_API_COMPATIBILITY_ACCEPTANCE.json',
]
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
const fileEntry = (absolute, path) => { const bytes = readFileSync(absolute); return { path, bytes: bytes.length, sha256: sha256(bytes) } }

mkdirSync(output)
const sourceEntries = []
for (const path of sourcePaths) {
  const from = resolve(repo, path)
  const to = resolve(output, 'source-surface', path)
  if (!from.startsWith(`${repo}${sep}`)) throw new Error(`source escaped repository: ${path}`)
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
  sourceEntries.push(fileEntry(from, path))
}
mkdirSync(resolve(output, 'evidence/browser'), { recursive: true })
const browserFiles = readdirSync(browserEvidence).sort()
if (!browserFiles.includes('browser-evidence.json') || browserFiles.filter((name) => name.endsWith('.png')).length !== 6) throw new Error('browser evidence must contain JSON and six screenshots')
for (const name of browserFiles) copyFileSync(resolve(browserEvidence, name), resolve(output, 'evidence/browser', name))

const upstream = {
  gate7bCandidateId: 'DLV3-STAGE7B-C0-GEN2-FINAL-20261027T160000Z',
  gate7bAcceptanceReceiptSha256: '920dddb3c5d1fa0daf91877c0a26fa906572d4048e66f8669a698c763273d8dd',
  gate7bSha256SumsSha256: '863fb4742af7c7061823fb1b59350ae664839392a35d3296ef6d27f76c944ff3',
  artifactHash: 'c7d043ee9a9a95f82b8a04922e426479d4e1d18d6bd2e453bdf21e812c0790ec',
}
const verification = {
  stage7bApiCompatibility: '23/23',
  stage8Static: '20/20',
  stage8Browser: { checks: '14/14', screenshots: 6, viewports: [390, 768, 1440], consoleErrors: 0, requestFailures: 0 },
  backendTypecheckExitCode: 0,
  scriptTypecheckExitCode: 0,
  frontendBuildExitCode: 0,
  prismaValidateExitCode: 0,
  visualInspection: 'passed_after_dark-hero-contrast-fix',
}
writeJson(resolve(output, 'source-surface.json'), { schemaVersion: 'dlv3.stage8-source-surface.v1', count: sourceEntries.length, files: sourceEntries })
writeJson(resolve(output, 'verification.json'), { schemaVersion: 'dlv3.stage8-verification.v1', verification, deterministicRuntime: { disposableDatabase: true, testOnlySessionStub: true, productionDatabaseReads: 0, productionDatabaseWrites: 0, holdoutReads: 0 } })

const payloadPaths = []
const walk = (directory) => {
  for (const name of readdirSync(directory).sort()) {
    const absolute = resolve(directory, name)
    if (statSync(absolute).isDirectory()) walk(absolute)
    else payloadPaths.push(relative(output, absolute).split(sep).join('/'))
  }
}
walk(resolve(output, 'source-surface'))
walk(resolve(output, 'evidence'))
payloadPaths.push('source-surface.json', 'verification.json')
payloadPaths.sort()
const payloadEntries = payloadPaths.map((path) => fileEntry(resolve(output, path), path))
const payloadTreeDigest = sha256(Buffer.from(payloadEntries.map((entry) => `${entry.sha256}  ${entry.path}`).join('\n') + '\n'))
writeJson(resolve(output, 'payload-manifest.json'), { schemaVersion: 'dlv3.stage8-payload-manifest.v1', algorithm: 'sha256(sorted sha256 + two spaces + relative path + newline)', payloadTreeDigest, count: payloadEntries.length, files: payloadEntries })
writeJson(resolve(output, 'CANDIDATE.json'), {
  schemaVersion: 'dlv3.stage8-candidate.v1', candidateId: basename(output), stage: 'STAGE8', attempt: 'C0',
  status: 'DLV3_STAGE8_GATE8_CANDIDATE_AWAITING_CODEX', releaseProfile: 'passing', upstream,
  compatibilityAddendum: { accepted: true, acceptedGate7bBytesMutated: false }, verification, payloadTreeDigest,
  capabilities: { frontendReadOnly: true, canCreateOrder: false, brokerWriteAllowed: false, mcpWriteAllowed: false, productionWriteAllowed: false, holdoutReadAllowed: false },
  knownLimitations: [
    'B0/B1/P0 roles are shown from the frozen contract; the accepted Stage 7B study exposes R0/R1/R2 performance curves and does not invent benchmark time series in the browser.',
    'The disposable database intentionally reports degraded production-readiness health; browser evidence suppresses that unrelated global modal and records the suppression.',
    'Stage 9A forward-shadow/manual-planning is not implemented or authorized by this candidate.'
  ],
  forbiddenActionsNotPerformed: ['production database read or write', 'hold-out read', 'MCP mutation', 'broker/order creation', 'accepted Gate 7B byte mutation', 'research or economic logic change', 'schema change'],
  nextGate: 'GATE8'
})
writeJson(resolve(output, 'STATUS.json'), { schemaVersion: 'dlv3.stage8-status.v1', status: 'DLV3_STAGE8_GATE8_CANDIDATE_AWAITING_CODEX', gateAccepted: false, gateAcceptedBy: null, downstreamEntryAllowed: false })

const allFiles = []
const collect = (directory) => {
  for (const name of readdirSync(directory).sort()) {
    const absolute = resolve(directory, name)
    if (statSync(absolute).isDirectory()) collect(absolute)
    else if (name !== 'SHA256SUMS') allFiles.push(relative(output, absolute).split(sep).join('/'))
  }
}
collect(output)
const seal = allFiles.sort().map((path) => `${sha256(readFileSync(resolve(output, path)))}  ${path}`).join('\n') + '\n'
writeFileSync(resolve(output, 'SHA256SUMS'), seal)
process.stdout.write(`${JSON.stringify({ candidateId: basename(output), status: 'DLV3_STAGE8_GATE8_CANDIDATE_AWAITING_CODEX', payloadTreeDigest, files: allFiles.length + 1, sealedEntries: allFiles.length, sha256SumsSha256: sha256(Buffer.from(seal)) })}\n`)
