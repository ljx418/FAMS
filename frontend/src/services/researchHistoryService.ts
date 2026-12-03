/**
 * Client for the read-only G1 research history API.
 *
 * The page and any later MCP adapter consume the same read model; this module never performs
 * a write, never retries by itself and never polls in the background.
 *
 * Every read travels through the shared read-only session: the request carries the same
 * origin credentials, the bootstrap is a single flight, only a 401 is recovered once and a
 * 403 is never upgraded.
 */

import {
  ReadOnlySessionError,
  readOnlyFetch,
  type ReadOnlyResult,
} from './readOnlySession'

export type ResearchHistoryStrategyKey =
  | 'permanent_portfolio'
  | 'qqq_us_index_research'
  | 'industry_etf_rotation_cn'
  | 'equity_leader_policy_cycle_cn'
  | 'dividend_low_vol_cn'

export type ResearchHistoryMetric = {
  key: string
  label: string
  unit: string
  value: number | string | null
  sourceKey: string
  unitSource: 'field_name' | 'none_declared'
}

export type ResearchHistoryCurvePoint = {
  date: string
  valueKey: string
  value: number
  drawdown: number | null
  extra: Record<string, number>
}

export type ResearchHistoryScenario = {
  scenarioId: string
  scenarioLabel: string
  sourceStatus: string
  metrics: ResearchHistoryMetric[]
  validationMetrics: ResearchHistoryMetric[]
  curvePointCount: number
  curvePointCountInWindow: number
  curveFirstDate: string | null
  curveLastDate: string | null
  curveValueKey: string
  curveExtraKeys: string[]
  blockedReasons: string[]
  warnings: string[]
  storedCurve: ResearchHistoryCurvePoint[]
}

export type ResearchHistoryVersion = {
  versionId: string
  strategyKey: ResearchHistoryStrategyKey
  displayName: string
  /** Null unless the original accepted research run identity was verified. */
  runId: string | null
  releaseId: string | null
  sourceDigest: string
  upstreamSourceSha256: string | null
  /** Digest of the admitted display inputs this version depends on. */
  dependencyDigest: string
  evidenceRole: string
  acceptanceState: string | null
  executionEligible: false
  asOf: string | null
  period: { start: string; end: string } | null
  sourcePeriod: { start: string; end: string } | null
  requestedPeriod: { start: string; end: string } | null
  limitations: string[]
  blockers: string[]
  scenarios: ResearchHistoryScenario[]
  availability: 'available' | 'not_available'
  availabilityReason: string | null
  metrics: ResearchHistoryMetric[]
  provenance: Record<string, unknown>
  facts: Record<string, unknown>
}

export type ResearchHistoryCatalogEntry = {
  strategyKey: ResearchHistoryStrategyKey
  productName: string
  accountWorkbench: 'alipay' | 'tonghuashun' | 'hk_us'
  accountAttribution: string
  researchStatus: string
  availability: 'available' | 'not_available'
  availabilityStatus: 'available' | 'not_available' | 'invalid_integrity' | 'partial'
  availabilityReason: string | null
  seriesAvailability: 'available' | 'not_available'
  executionEligible: false
  latestVersionId: string | null
  versionCount: number
  limitationCount: number
  limitations: string[]
  evidenceCount: number
  blockers: string[]
  workspacePath: string
}

export type ResearchHistoryCatalog = {
  schemaVersion: string
  contractVersion: string
  stageId: string
  generatedAt: string
  consumptionMode: 'read_only'
  strategies: ResearchHistoryCatalogEntry[]
  inputs: {
    root: string
    manifestCrossCheck: 'matched' | 'mismatch' | 'unavailable'
    manifestNote: string
    files: { name: string; bytes: number; sha256: string }[]
  }
  boundary: Record<string, false>
  notices: string[]
}

export type ResearchHistoryObservation = {
  requestedStart: string | null
  requestedEnd: string | null
  sourceStart: string | null
  sourceEnd: string | null
  status: 'full_range' | 'in_range' | 'empty_interval' | 'out_of_range' | 'not_applicable'
  pointCount: number
  firstDate: string | null
  lastDate: string | null
  notice: string
}

export type ResearchHistoryEvidenceRef = {
  evidenceId: string
  title: string
  kind: 'markdown' | 'json' | 'text'
  bytes: number | null
  sha256: string | null
  sourceName: string
  admitted: boolean
  admissionNote: string | null
}

export type ResearchHistoryDetail = {
  schemaVersion: string
  contractVersion: string
  stageId: string
  generatedAt: string
  consumptionMode: 'read_only'
  strategyKey: ResearchHistoryStrategyKey
  productName: string
  accountWorkbench: 'alipay' | 'tonghuashun' | 'hk_us'
  accountAttribution: string
  researchStatus: string
  availability: 'available' | 'not_available'
  availabilityStatus: 'available' | 'not_available' | 'invalid_integrity' | 'partial'
  availabilityReason: string | null
  seriesAvailability: 'available' | 'not_available'
  executionEligible: false
  versions: ResearchHistoryVersion[]
  selectedVersionId: string | null
  scenarios: ResearchHistoryScenario[]
  selectedScenarioId: string | null
  observation: ResearchHistoryObservation
  evidence: ResearchHistoryEvidenceRef[]
  limitations: string[]
  blockers: string[]
  boundary: Record<string, false>
  notices: string[]
}

export type ResearchHistoryDocumentBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'code'; language: string | null; text: string }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'rule' }

export type ResearchHistoryEvidencePayload = {
  schemaVersion: string
  contractVersion: string
  strategyKey: ResearchHistoryStrategyKey
  evidenceId: string
  title: string
  kind: 'markdown' | 'json' | 'text'
  mediaType: string
  sha256: string
  bytes: number
  document: { kind: 'doc'; blocks: ResearchHistoryDocumentBlock[] } | null
  text: string | null
  sanitized: boolean
  sanitizationNote: string | null
  sanitizationRemoved: {
    scriptBlocks: number
    styleBlocks: number
    frames: number
    eventHandlers: number
    externalReferences: number
    javascriptUrls: number
  } | null
  downloadedAs: 'inline' | 'attachment'
}

export class ResearchHistoryApiFailure extends Error {
  constructor(public readonly code: string, public readonly status: number, message: string) {
    super(message)
    this.name = 'ResearchHistoryApiFailure'
  }
}

export type ResearchHistoryDetailQuery = {
  version?: string | null
  scenario?: string | null
  start?: string | null
  end?: string | null
}

/**
 * Every read answers the payload together with the identity that issued it.
 *
 * The identity is the stamp of the request. A response of an older session is never
 * presented under a newer one, and the caller can hide the data of an expired session.
 */
async function requestJson<T>(path: string, signal?: AbortSignal): Promise<ReadOnlyResult<T>> {
  const controller = new AbortController()
  const cancelled = () => new ResearchHistoryApiFailure('REQUEST_ABORTED', 0, '已取消本次查看。')
  const timeout = () => new ResearchHistoryApiFailure('REQUEST_TIMEOUT', 0, '读取超过 10 秒，请重试。')
  const expiresAt = performance.now() + 10_000
  const assertActive = () => {
    if (signal?.aborted) throw cancelled()
    if (performance.now() >= expiresAt) {
      controller.abort()
      throw timeout()
    }
  }
  assertActive()

  // Bound the whole observation, including session bootstrap, 401 recovery and body parsing.
  // The shared session bootstrap may finish for other readers after this observer leaves.
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancel: () => void = () => undefined
  const stopped = new Promise<never>((_, reject) => {
    cancel = () => {
      reject(cancelled())
      controller.abort()
    }
    signal?.addEventListener('abort', cancel, { once: true })
    timer = setTimeout(() => {
      reject(timeout())
      controller.abort()
    }, Math.max(0, expiresAt - performance.now()))
  })
  try {
    const result = await Promise.race([stopped, readOnlyFetch<T>(path, { signal: controller.signal })])
      .catch((error: unknown) => {
        assertActive()
        if (error instanceof ReadOnlySessionError) {
          throw new ResearchHistoryApiFailure(error.code, error.status, error.message)
        }
        throw error
      })
    assertActive()
    return result
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

export const researchHistoryService = {
  catalog(signal?: AbortSignal): Promise<ReadOnlyResult<ResearchHistoryCatalog>> {
    return requestJson<ResearchHistoryCatalog>('/api/v1/research-history', signal)
  },
  detail(strategyKey: string, query: ResearchHistoryDetailQuery = {}, signal?: AbortSignal): Promise<ReadOnlyResult<ResearchHistoryDetail>> {
    const params = new URLSearchParams()
    if (query.version) params.set('version', query.version)
    if (query.scenario) params.set('scenario', query.scenario)
    if (query.start) params.set('start', query.start)
    if (query.end) params.set('end', query.end)
    const suffix = params.toString() ? `?${params.toString()}` : ''
    return requestJson<ResearchHistoryDetail>(`/api/v1/research-history/${encodeURIComponent(strategyKey)}${suffix}`, signal)
  },
  evidence(strategyKey: string, evidenceId: string, signal?: AbortSignal): Promise<ReadOnlyResult<ResearchHistoryEvidencePayload>> {
    return requestJson<ResearchHistoryEvidencePayload>(
      `/api/v1/research-history/${encodeURIComponent(strategyKey)}/evidence/${encodeURIComponent(evidenceId)}`,
      signal,
    )
  },
  evidenceDownloadUrl(strategyKey: string, evidenceId: string): string {
    return `/api/v1/research-history/${encodeURIComponent(strategyKey)}/evidence/${encodeURIComponent(evidenceId)}?download=1`
  },
}

export default researchHistoryService
