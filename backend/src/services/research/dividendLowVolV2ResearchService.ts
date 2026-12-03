import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import {
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DIVIDEND_LOW_VOL_V2_PROFILE = 'frozen_stage4_v1' as const

export const DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY = Object.freeze({
  formalTradingUnlocked: false as const,
  autoTradeUnlocked: false as const,
  canCreateOrder: false as const,
  orderCreateAllowed: false as const,
  databaseWrites: false as const,
  brokerApiCalls: false as const,
})

type JobStatus = 'queued' | 'running' | 'completed' | 'failed'

type JobRecord = {
  schemaVersion: 'fams.dividend-low-vol-v2.run.v1'
  jobId: string
  profile: typeof DIVIDEND_LOW_VOL_V2_PROFILE
  status: JobStatus
  createdAt: string
  startedAt: string | null
  completedAt: string | null
  failure: { code: string; message: string; details?: Record<string, unknown> } | null
  executionBoundary: typeof DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY
}

type ArtifactDefinition = {
  artifactId: string
  fileName: string
  mediaType: string
}

type ArtifactMetadata = ArtifactDefinition & {
  sha256: string
  sizeBytes: number
}

type ArtifactManifest = {
  schemaVersion: 'fams.dividend-low-vol-v2.artifact-manifest.v1'
  jobId: string
  profile: typeof DIVIDEND_LOW_VOL_V2_PROFILE
  generatedAt: string
  runner: 'backend/scripts/research/dividend-low-vol-v2/run-stage4-validation.ts'
  artifacts: ArtifactMetadata[]
  executionBoundary: typeof DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY
}

const SERVICE_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(SERVICE_DIR, '../../../../')
const BACKEND_DIR = join(REPO_ROOT, 'backend')
const AUDIT_ROOT = join(BACKEND_DIR, 'data/gpt-audit/dividend-low-vol-v2')
const ACCEPTED_STAGE4_ROOT = join(AUDIT_ROOT, 'stage-4')
const RUNS_ROOT = join(AUDIT_ROOT, 'runs')
const STAGING_ROOT = join(REPO_ROOT, '.equity-agent-staging/dividend-low-vol-strategy-research-2026-10-14')
const STAGE4_CHECKSUM_PATH = join(STAGING_ROOT, 'SHA256SUMS-STAGE4')
const RUNNER_PATH = join(BACKEND_DIR, 'scripts/research/dividend-low-vol-v2/run-stage4-validation.ts')
const TSX_PATH = join(BACKEND_DIR, 'node_modules/tsx/dist/cli.mjs')
const JOB_RECORD_FILE = 'job-status.json'
const ARTIFACT_MANIFEST_FILE = 'run-artifact-manifest.json'
const JOB_ID_PATTERN = /^dlv2-[a-z0-9-]{20,80}$/

const STAGE4_ARTIFACTS: ArtifactDefinition[] = [
  { artifactId: 'fixed-windows', fileName: 'stage-4-fixed-windows.csv', mediaType: 'text/csv; charset=utf-8' },
  { artifactId: 'rolling-five-year', fileName: 'stage-4-rolling-five-year.csv', mediaType: 'text/csv; charset=utf-8' },
  { artifactId: 'walk-forward', fileName: 'stage-4-walk-forward.csv', mediaType: 'text/csv; charset=utf-8' },
  { artifactId: 'market-phases', fileName: 'stage-4-market-phases.csv', mediaType: 'text/csv; charset=utf-8' },
  { artifactId: 'yearly-slices', fileName: 'stage-4-yearly-slices.csv', mediaType: 'text/csv; charset=utf-8' },
  { artifactId: 'sensitivity', fileName: 'stage-4-sensitivity.csv', mediaType: 'text/csv; charset=utf-8' },
  { artifactId: 'index-benchmarks', fileName: 'stage-4-index-benchmarks.csv', mediaType: 'text/csv; charset=utf-8' },
  { artifactId: 'all-parameters', fileName: 'stage-4-all-parameters.json', mediaType: 'application/json' },
  { artifactId: 'threshold-decision', fileName: 'stage-4-threshold-decision.json', mediaType: 'application/json' },
  { artifactId: 'summary', fileName: 'stage-4-summary.json', mediaType: 'application/json' },
  { artifactId: 'test-results', fileName: 'stage-4-test-results.json', mediaType: 'application/json' },
  { artifactId: 'stage4-run-manifest', fileName: 'stage-4-run-manifest.json', mediaType: 'application/json' },
  { artifactId: 'failure-modes', fileName: 'stage-4-failure-modes.md', mediaType: 'text/markdown; charset=utf-8' },
  { artifactId: 'conclusion', fileName: 'stage-4-conclusion.md', mediaType: 'text/markdown; charset=utf-8' },
  { artifactId: 'report', fileName: 'stage-4-report.html', mediaType: 'text/html; charset=utf-8' },
  { artifactId: 'result', fileName: 'stage-4-result.json', mediaType: 'application/json' },
]

const MANIFEST_ARTIFACT: ArtifactDefinition = {
  artifactId: 'artifact-manifest',
  fileName: ARTIFACT_MANIFEST_FILE,
  mediaType: 'application/json',
}

const FROZEN_SOURCE_ALLOWLIST = new Set([
  'backend/src/research/dividend-low-vol-v2/protocol/protocol.v1.json',
  'backend/src/research/dividend-low-vol-v2/validation/stage4.config.v1.json',
  'backend/data/gpt-audit/dividend-low-vol-v2/stage-4/stage-4-summary.json',
  'backend/data/gpt-audit/dividend-low-vol-v2/stage-4/stage-4-threshold-decision.json',
  'backend/data/gpt-audit/dividend-low-vol-v2/stage-4/stage-4-result.json',
  'backend/data/gpt-audit/dividend-low-vol-v2/stage-4/stage-4-conclusion.md',
])

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex')
}

function stableJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}

export class DividendLowVolV2ResearchError extends Error {
  readonly name = 'DividendLowVolV2ResearchError'

  constructor(
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
  }
}

function publicError(code: string, message: string, details?: Record<string, unknown>): DividendLowVolV2ResearchError {
  return new DividendLowVolV2ResearchError(code, message, details)
}

function writeJsonAtomic(path: string, value: unknown): void {
  const temporary = join(dirname(path), `.write-${randomUUID()}.tmp`)
  writeFileSync(temporary, stableJson(value), 'utf8')
  renameSync(temporary, path)
}

function assertRegularFileWithin(root: string, path: string, code: string): void {
  if (!existsSync(path)) throw publicError(code, 'Requested research file does not exist')
  const stats = lstatSync(path)
  if (!stats.isFile() || stats.isSymbolicLink()) throw publicError('UNSAFE_FILE', 'Research files must be regular non-symlink files')
  const rootReal = realpathSync(root)
  const fileReal = realpathSync(path)
  if (dirname(fileReal) !== rootReal) throw publicError('PATH_OUTSIDE_ALLOWLIST', 'Research file is outside the approved root')
}

function stage4Checksums(): Map<string, string> {
  assertRegularFileWithin(STAGING_ROOT, STAGE4_CHECKSUM_PATH, 'CHECKSUM_MANIFEST_MISSING')
  const entries = new Map<string, string>()
  for (const line of readFileSync(STAGE4_CHECKSUM_PATH, 'utf8').split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line)
    if (match) entries.set(match[2]!, match[1]!)
  }
  return entries
}

function readFrozenText(relativePath: string): string {
  if (!FROZEN_SOURCE_ALLOWLIST.has(relativePath)) throw publicError('SOURCE_NOT_ALLOWLISTED', 'Frozen research source is not allowlisted')
  const path = join(REPO_ROOT, relativePath)
  const root = relativePath.includes('/stage-4/') ? ACCEPTED_STAGE4_ROOT : dirname(path)
  assertRegularFileWithin(root, path, 'FROZEN_SOURCE_MISSING')
  const expected = stage4Checksums().get(relativePath)
  if (!expected) throw publicError('FROZEN_HASH_MISSING', 'Frozen research source has no accepted Stage 4 checksum')
  const content = readFileSync(path)
  const actual = sha256(content)
  if (actual !== expected) throw publicError('FROZEN_HASH_MISMATCH', 'Frozen research source failed SHA-256 verification', { relativePath })
  return content.toString('utf8')
}

function readFrozenJson(relativePath: string): Record<string, any> {
  return JSON.parse(readFrozenText(relativePath)) as Record<string, any>
}

function artifactDefinition(artifactId: string): ArtifactDefinition {
  const definition = [...STAGE4_ARTIFACTS, MANIFEST_ARTIFACT].find((item) => item.artifactId === artifactId)
  if (!definition) throw publicError('ARTIFACT_NOT_FOUND', 'Unknown artifact id', { artifactId })
  return definition
}

function generateJobId(): string {
  const timestamp = new Date().toISOString().toLowerCase().replace(/[^a-z0-9]/g, '')
  return `dlv2-${timestamp}-${randomUUID()}`
}

export class DividendLowVolV2ResearchService {
  private readonly activeJobIds = new Set<string>()

  constructor() {
    mkdirSync(RUNS_ROOT, { recursive: true })
    this.recoverInterruptedJobs()
  }

  getSpec() {
    const protocol = readFrozenJson('backend/src/research/dividend-low-vol-v2/protocol/protocol.v1.json')
    const config = readFrozenJson('backend/src/research/dividend-low-vol-v2/validation/stage4.config.v1.json')
    const summary = readFrozenJson('backend/data/gpt-audit/dividend-low-vol-v2/stage-4/stage-4-summary.json')
    const thresholdDecision = readFrozenJson('backend/data/gpt-audit/dividend-low-vol-v2/stage-4/stage-4-threshold-decision.json')
    const result = readFrozenJson('backend/data/gpt-audit/dividend-low-vol-v2/stage-4/stage-4-result.json')
    return {
      schemaVersion: 'fams.dividend-low-vol-v2.spec.v1',
      profile: DIVIDEND_LOW_VOL_V2_PROFILE,
      stage4Acceptance: 'pass_with_gates',
      evidenceLevel: 'historical_qfq_proxy_validation_with_blocked_cash_dividend_and_dynamic_pit_gates',
      headlineConclusion: 'H1/H2/H3 did not pass the frozen holdout or final-test acceptance gates; no return-enhancement claim is supported.',
      acceptedSchemes: result.acceptedSchemes,
      strategySpecification: protocol,
      frozenValidationConfiguration: {
        frozenAt: config.frozenAt,
        execution: config.execution,
        schemes: config.schemes,
        baseline: config.baseline,
        acceptance: config.acceptance,
      },
      fixedWindows: summary.fixed,
      dataSources: summary.data,
      inputHashes: summary.inputHashes,
      mechanicalAcceptance: {
        primaryHoldout: thresholdDecision.primaryHoldout,
        finalTestAnnualWindows: thresholdDecision.finalTestAnnualWindows,
        caveat: thresholdDecision.caveat,
      },
      capitalRecovery: {
        cashDistributedRecovery: { status: 'not_observable', reason: 'qfq embeds distributions and no raw PIT cash-dividend ledger is frozen' },
        internalRecovery: { status: 'partially_observable', reason: 'net realized trading P&L is observable; cash-dividend receipts are not' },
        totalReturnNav: { status: 'observable_qfq_proxy', reason: 'qfq price path is used as a total-return proxy' },
        zeroCostTarget: { status: 'blocked', reason: 'cash dividends and complete capital-recovery events are not observable' },
        principalSaleRule: 'Sale proceeds attributable to returned principal never count as recovered cost.',
      },
      blockers: result.blockers,
      indexSemantics: {
        etf512890: 'Tencent qfq total-return proxy; not a raw-price-plus-cash-dividend ledger',
        H00300: 'official total-return index; contextual and not directly executable',
        H20269: 'official dividend-low-vol total-return index; contextual and not directly executable',
        H30269: 'official dividend-low-vol price index; never described as total return',
      },
      artifactIds: STAGE4_ARTIFACTS.map((item) => item.artifactId),
      executionBoundary: DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
    }
  }

  getAcceptedConclusion() {
    const content = readFrozenText('backend/data/gpt-audit/dividend-low-vol-v2/stage-4/stage-4-conclusion.md')
    return {
      schemaVersion: 'fams.dividend-low-vol-v2.accepted-conclusion.v1',
      stage4Acceptance: 'pass_with_gates',
      acceptedSchemes: [] as string[],
      content,
      sha256: sha256(content),
      executionBoundary: DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
    }
  }

  listRuns() {
    const runs = readdirSync(RUNS_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && JOB_ID_PATTERN.test(entry.name))
      .map((entry) => {
        try {
          return this.publicJob(this.readJob(entry.name))
        } catch {
          return null
        }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    return {
      schemaVersion: 'fams.dividend-low-vol-v2.run-list.v1',
      runs,
      executionBoundary: DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
    }
  }

  startBacktest(profile: string = DIVIDEND_LOW_VOL_V2_PROFILE) {
    if (profile !== DIVIDEND_LOW_VOL_V2_PROFILE) {
      throw publicError('INVALID_PROFILE', `Only profile '${DIVIDEND_LOW_VOL_V2_PROFILE}' is supported`, { supportedProfiles: [DIVIDEND_LOW_VOL_V2_PROFILE] })
    }
    if (this.activeJobIds.size > 0 || this.hasPersistedActiveJob()) {
      throw publicError('BUSY', 'A dividend-low-vol research run is already queued or running', { maxConcurrentRuns: 1 })
    }
    const jobId = generateJobId()
    const jobDir = join(RUNS_ROOT, jobId)
    mkdirSync(jobDir)
    const record: JobRecord = {
      schemaVersion: 'fams.dividend-low-vol-v2.run.v1',
      jobId,
      profile: DIVIDEND_LOW_VOL_V2_PROFILE,
      status: 'queued',
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      failure: null,
      executionBoundary: DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
    }
    this.writeJob(record)
    this.activeJobIds.add(jobId)
    setImmediate(() => {
      void this.executeJob(jobId).finally(() => this.activeJobIds.delete(jobId))
    })
    return this.publicJob(record)
  }

  getRun(jobId: string) {
    return this.publicJob(this.readJob(jobId))
  }

  listArtifacts(jobId: string) {
    const record = this.requireCompletedJob(jobId)
    const manifest = this.readArtifactManifest(jobId)
    const manifestMetadata = this.fileMetadata(jobId, MANIFEST_ARTIFACT)
    return {
      schemaVersion: 'fams.dividend-low-vol-v2.artifact-list.v1',
      jobId: record.jobId,
      artifacts: [...manifest.artifacts, manifestMetadata],
      executionBoundary: DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
    }
  }

  getArtifact(jobId: string, artifactId: string) {
    this.requireCompletedJob(jobId)
    const definition = artifactDefinition(artifactId)
    const metadata = this.fileMetadata(jobId, definition)
    const path = this.safeJobFile(jobId, definition.fileName)
    const text = readFileSync(path, 'utf8')
    const content = extname(definition.fileName) === '.json' ? JSON.parse(text) : text
    return {
      schemaVersion: 'fams.dividend-low-vol-v2.artifact.v1',
      jobId,
      artifact: metadata,
      content,
      executionBoundary: DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
    }
  }

  verifyArtifacts(jobId: string) {
    const record = this.requireCompletedJob(jobId)
    const manifest = this.readArtifactManifest(jobId)
    const failures: Array<{ artifactId: string; code: string }> = []
    for (const expected of manifest.artifacts) {
      try {
        const definition = artifactDefinition(expected.artifactId)
        const actual = this.fileMetadata(jobId, definition)
        if (actual.sha256 !== expected.sha256 || actual.sizeBytes !== expected.sizeBytes) {
          failures.push({ artifactId: expected.artifactId, code: 'HASH_OR_SIZE_MISMATCH' })
        }
      } catch {
        failures.push({ artifactId: expected.artifactId, code: 'MISSING_OR_UNSAFE' })
      }
    }
    return {
      schemaVersion: 'fams.dividend-low-vol-v2.verification.v1',
      jobId: record.jobId,
      verified: failures.length === 0,
      checkedArtifactCount: manifest.artifacts.length,
      failures,
      verifiedAt: new Date().toISOString(),
      executionBoundary: DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
    }
  }

  private recoverInterruptedJobs(): void {
    for (const entry of readdirSync(RUNS_ROOT, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || !JOB_ID_PATTERN.test(entry.name)) continue
      try {
        const record = this.readJob(entry.name)
        if (record.status !== 'queued' && record.status !== 'running') continue
        this.writeJob({
          ...record,
          status: 'failed',
          completedAt: new Date().toISOString(),
          failure: {
            code: 'JOB_INTERRUPTED',
            message: 'The prior service process ended before this isolated research run completed.',
          },
        })
      } catch {
        // Malformed or unsafe directories are ignored rather than read outside the allowlist.
      }
    }
  }

  private hasPersistedActiveJob(): boolean {
    return this.listRuns().runs.some((run) => run.status === 'queued' || run.status === 'running')
  }

  private async executeJob(jobId: string): Promise<void> {
    const current = this.readJob(jobId)
    const running: JobRecord = { ...current, status: 'running', startedAt: new Date().toISOString() }
    this.writeJob(running)
    const jobDir = this.safeJobDir(jobId)
    const stdout = createWriteStream(join(jobDir, 'runner.stdout.log'), { flags: 'w' })
    const stderr = createWriteStream(join(jobDir, 'runner.stderr.log'), { flags: 'w' })
    try {
      const exitCode = await new Promise<number>((resolveExit, reject) => {
        const child = spawn(process.execPath, [TSX_PATH, RUNNER_PATH, '--run-output-dir', jobDir], {
          cwd: BACKEND_DIR,
          env: { ...process.env, FAMS_RESEARCH_OFFLINE: 'true' },
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        child.stdout.pipe(stdout)
        child.stderr.pipe(stderr)
        child.once('error', reject)
        child.once('close', (code) => resolveExit(code ?? 1))
      })
      stdout.end()
      stderr.end()
      if (exitCode !== 0) throw publicError('RUNNER_FAILED', 'Offline Stage 4 runner failed', { exitCode })
      const manifest: ArtifactManifest = {
        schemaVersion: 'fams.dividend-low-vol-v2.artifact-manifest.v1',
        jobId,
        profile: DIVIDEND_LOW_VOL_V2_PROFILE,
        generatedAt: new Date().toISOString(),
        runner: 'backend/scripts/research/dividend-low-vol-v2/run-stage4-validation.ts',
        artifacts: STAGE4_ARTIFACTS.map((definition) => this.fileMetadata(jobId, definition)),
        executionBoundary: DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
      }
      writeJsonAtomic(join(jobDir, ARTIFACT_MANIFEST_FILE), manifest)
      const verification = this.verifyManifestFiles(jobId, manifest)
      if (!verification) throw publicError('RUN_OUTPUT_VERIFICATION_FAILED', 'Generated artifacts failed immediate SHA-256 verification')
      this.writeJob({ ...running, status: 'completed', completedAt: new Date().toISOString(), failure: null })
    } catch (error) {
      stdout.end()
      stderr.end()
      const safe = error instanceof DividendLowVolV2ResearchError
        ? { code: error.code, message: error.message, details: error.details }
        : { code: 'RUNNER_FAILED', message: 'Offline Stage 4 runner failed' }
      this.writeJob({ ...running, status: 'failed', completedAt: new Date().toISOString(), failure: safe })
    }
  }

  private verifyManifestFiles(jobId: string, manifest: ArtifactManifest): boolean {
    return manifest.artifacts.every((expected) => {
      const actual = this.fileMetadata(jobId, artifactDefinition(expected.artifactId))
      return actual.sha256 === expected.sha256 && actual.sizeBytes === expected.sizeBytes
    })
  }

  private requireCompletedJob(jobId: string): JobRecord {
    const record = this.readJob(jobId)
    if (record.status !== 'completed') {
      throw publicError('CONFLICT', 'Artifacts are available only after the run completes', { status: record.status })
    }
    return record
  }

  private publicJob(record: JobRecord) {
    const artifactCount = record.status === 'completed' && existsSync(join(RUNS_ROOT, record.jobId, ARTIFACT_MANIFEST_FILE))
      ? this.readArtifactManifest(record.jobId).artifacts.length + 1
      : 0
    return {
      schemaVersion: record.schemaVersion,
      jobId: record.jobId,
      profile: record.profile,
      status: record.status,
      createdAt: record.createdAt,
      startedAt: record.startedAt,
      completedAt: record.completedAt,
      failure: record.failure,
      artifactCount,
      executionBoundary: DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
    }
  }

  private assertJobId(jobId: string): void {
    if (!JOB_ID_PATTERN.test(jobId)) throw publicError('INVALID_JOB_ID', 'Invalid server-generated job id')
  }

  private safeJobDir(jobId: string): string {
    this.assertJobId(jobId)
    const path = join(RUNS_ROOT, jobId)
    if (!existsSync(path)) throw publicError('JOB_NOT_FOUND', 'Research run was not found', { jobId })
    const stats = lstatSync(path)
    if (!stats.isDirectory() || stats.isSymbolicLink()) throw publicError('UNSAFE_JOB_DIRECTORY', 'Research run directory is unsafe')
    if (dirname(realpathSync(path)) !== realpathSync(RUNS_ROOT)) throw publicError('PATH_OUTSIDE_ALLOWLIST', 'Research run is outside the approved root')
    return path
  }

  private safeJobFile(jobId: string, fileName: string): string {
    if (fileName.includes('/') || fileName.includes('\\') || fileName === '.' || fileName === '..') {
      throw publicError('INVALID_ARTIFACT_ID', 'Artifact file name is invalid')
    }
    const jobDir = this.safeJobDir(jobId)
    const path = join(jobDir, fileName)
    assertRegularFileWithin(jobDir, path, 'ARTIFACT_NOT_FOUND')
    return path
  }

  private readJob(jobId: string): JobRecord {
    const path = this.safeJobFile(jobId, JOB_RECORD_FILE)
    const record = JSON.parse(readFileSync(path, 'utf8')) as JobRecord
    if (record.jobId !== jobId || record.schemaVersion !== 'fams.dividend-low-vol-v2.run.v1') {
      throw publicError('INVALID_JOB_RECORD', 'Research run status record is invalid')
    }
    return record
  }

  private writeJob(record: JobRecord): void {
    this.assertJobId(record.jobId)
    const jobDir = join(RUNS_ROOT, record.jobId)
    if (!existsSync(jobDir)) throw publicError('JOB_NOT_FOUND', 'Research run was not found', { jobId: record.jobId })
    writeJsonAtomic(join(jobDir, JOB_RECORD_FILE), record)
  }

  private fileMetadata(jobId: string, definition: ArtifactDefinition): ArtifactMetadata {
    const path = this.safeJobFile(jobId, definition.fileName)
    const content = readFileSync(path)
    return {
      ...definition,
      sha256: sha256(content),
      sizeBytes: statSync(path).size,
    }
  }

  private readArtifactManifest(jobId: string): ArtifactManifest {
    const path = this.safeJobFile(jobId, ARTIFACT_MANIFEST_FILE)
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as ArtifactManifest
    if (manifest.jobId !== jobId || manifest.schemaVersion !== 'fams.dividend-low-vol-v2.artifact-manifest.v1') {
      throw publicError('INVALID_ARTIFACT_MANIFEST', 'Research artifact manifest is invalid')
    }
    return manifest
  }
}

export const dividendLowVolV2ResearchService = new DividendLowVolV2ResearchService()

export const dividendLowVolV2ResearchPathsForContract = Object.freeze({
  repoRoot: REPO_ROOT,
  backendDir: BACKEND_DIR,
  runsRoot: RUNS_ROOT,
  runnerPath: RUNNER_PATH,
})
