/**
 * The G1 research-history application service.
 *
 * Layer order is `UI → researchHistoryService → read-only HTTP adapter → repository/projection →
 * fixed display inputs`, as required by contract v1.1 section 2. The service never imports
 * Prisma, the main application service or a research engine, and it never mutates state.
 *
 * Authorization is checked before any cache access. Detail and evidence caches are isolated by
 * principal, scope, source digest, version, scenario and observation window.
 */

import {
  RESEARCH_HISTORY_CONTRACT_VERSION,
  RESEARCH_HISTORY_EXECUTION_BOUNDARY,
  RESEARCH_HISTORY_PARSE_VERSION,
  RESEARCH_HISTORY_READ_SCOPE,
  RESEARCH_HISTORY_SCHEMA_VERSION,
  RESEARCH_HISTORY_STAGE_ID,
  ResearchHistoryError,
  isResearchHistoryStrategyKey,
  type ResearchHistoryAvailability,
  type ResearchHistoryAvailabilityStatus,
  type ResearchHistoryCatalog,
  type ResearchHistoryCatalogEntry,
  type ResearchHistoryContext,
  type ResearchHistoryCurvePoint,
  type ResearchHistoryDetail,
  type ResearchHistoryEvidencePayload,
  type ResearchHistoryEvidenceRef,
  type ResearchHistoryObservation,
  type ResearchHistoryPrincipal,
  type ResearchHistoryScenario,
  type ResearchHistoryStrategyKey,
  type ResearchHistoryVersion,
} from './contracts.js';
import { admittedDependencyDigest } from './inputs.js';
import { parseMarkdownDocument, sanitizeHtmlToText } from './markdown.js';
import {
  extractAcceptanceState,
  projectDividendHandoff,
  projectEtfHistory,
  projectLeaderAdmission,
  projectPpHistory,
  projectQqqAcceptance,
} from './projection.js';
import type { ResearchHistoryRepository } from './repository.js';
import { RESEARCH_HISTORY_STRATEGY_REGISTRY, type ResearchHistoryStrategyDefinition } from './registry.js';

export interface ResearchHistoryCache {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  delete(key: string): void;
  readonly size: number;
}

/** Small bounded cache; entries are evicted in insertion order when the ceiling is reached. */
export class InMemoryResearchHistoryCache implements ResearchHistoryCache {
  private readonly entries = new Map<string, unknown>();

  constructor(private readonly maxEntries = 64) {}

  get(key: string): unknown {
    return this.entries.get(key);
  }

  set(key: string, value: unknown): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  get size(): number {
    return this.entries.size;
  }
}

export type ResearchHistoryDetailRequest = {
  strategyKey: string;
  versionId?: string | null;
  scenarioId?: string | null;
  start?: string | null;
  end?: string | null;
  signal?: AbortSignal;
};

export type ResearchHistoryEvidenceRequest = {
  strategyKey: string;
  evidenceId: string;
  download?: boolean;
  signal?: AbortSignal;
};

type StrategyMaterial = {
  definition: ResearchHistoryStrategyDefinition;
  version: ResearchHistoryVersion;
  scenarios: ResearchHistoryScenario[];
  evidence: ResearchHistoryEvidenceRef[];
  availability: ResearchHistoryAvailability;
  seriesAvailability: ResearchHistoryAvailability;
  availabilityReason: string | null;
  limitations: string[];
  blockers: string[];
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return false;
  return new Date(parsed).toISOString().slice(0, 10) === value;
}

export class ResearchHistoryService {
  private readonly repository: ResearchHistoryRepository;
  private readonly cache: ResearchHistoryCache;
  private readonly now: () => Date;
  private readonly sourceCache = new Map<string, StrategyMaterial>();
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(options: {
    repository: ResearchHistoryRepository;
    cache?: ResearchHistoryCache;
    now?: () => Date;
  }) {
    this.repository = options.repository;
    this.cache = options.cache ?? new InMemoryResearchHistoryCache();
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Authorizes the caller. Runs before any cache read so an unauthorized principal can never
   * observe a cached detail or evidence payload.
   */
  private authorize(context: ResearchHistoryContext): ResearchHistoryPrincipal {
    const principal = context?.principal;
    if (!principal || typeof principal.principalId !== 'string' || principal.principalId.length === 0
      || typeof principal.subjectKey !== 'string' || principal.subjectKey.length === 0) {
      throw new ResearchHistoryError('PRINCIPAL_REQUIRED', 401, 'an authenticated principal is required');
    }
    if (!Array.isArray(principal.scopes) || !principal.scopes.includes(RESEARCH_HISTORY_READ_SCOPE)) {
      throw new ResearchHistoryError('SCOPE_REQUIRED', 403, `principal lacks the ${RESEARCH_HISTORY_READ_SCOPE} scope`);
    }
    return principal;
  }

  /**
   * Structured cache key: principal, subject, granted scope set, projection version and the
   * admitted dependency digest are always part of it. Nothing can be served from a cache
   * entry that was produced for another caller, another scope set, another projection
   * version or another admitted dependency set.
   */
  private cacheKey(principal: ResearchHistoryPrincipal, parts: readonly string[]): string {
    return JSON.stringify([
      principal.principalId,
      principal.subjectKey,
      [...principal.scopes].sort(),
      RESEARCH_HISTORY_PARSE_VERSION,
      ...parts,
    ]);
  }

  private dependencyDigest(strategyKey: ResearchHistoryStrategyKey): string {
    const definition = RESEARCH_HISTORY_STRATEGY_REGISTRY[strategyKey];
    return admittedDependencyDigest(definition.dependencyInputs);
  }

  private catalogDependencyDigest(): string {
    return admittedDependencyDigest(this.repository.list().map((row) => row.name));
  }

  private throwIfAborted(signal: AbortSignal | undefined): void {
    if (signal?.aborted) throw new ResearchHistoryError('REQUEST_ABORTED', 499, 'the request was cancelled');
  }

  /**
   * Coalesces concurrent cold reads of the same key.
   *
   * The shared work has no user cancellation owner: it is never aborted because one waiter
   * went away. Every waiter checks its own cancellation before and after the shared work.
   */
  private async coalesce<T>(key: string, run: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key);
    if (existing) return existing as Promise<T>;
    const promise = run().finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, promise);
    return promise;
  }

  /** Applies one waiter's own cancellation without touching the shared work. */
  private async forWaiter<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
    this.throwIfAborted(signal);
    const value = await run();
    this.throwIfAborted(signal);
    return value;
  }

  private async readText(name: string): Promise<{ text: string; sha256: string; bytes: number }> {
    const file = await this.repository.readVerified(name);
    return { text: file.bytes.toString('utf8'), sha256: file.sha256, bytes: file.byteLength };
  }

  private async readJson(name: string): Promise<{ value: unknown; sha256: string; bytes: number }> {
    const file = await this.repository.readVerified(name);
    try {
      return { value: JSON.parse(file.bytes.toString('utf8')), sha256: file.sha256, bytes: file.byteLength };
    } catch {
      throw new ResearchHistoryError('INPUT_INTEGRITY_INVALID', 409, `admitted input ${name} is not valid JSON`);
    }
  }

  private buildPpMaterial(): Promise<StrategyMaterial> {
    return (async () => {
      const dtoFile = await this.readJson('pp-history.json');
      const acceptance = await this.readText('pp-acceptance.md');
      const { version, scenarios } = projectPpHistory(dtoFile.value, dtoFile.sha256, this.dependencyDigest('permanent_portfolio'));
      const acceptanceState = extractAcceptanceState(acceptance.text, 'HUMAN_ACCEPTED_HISTORICAL_READ_ONLY');
      version.acceptanceState = acceptanceState;

      const limitations = [...version.limitations];
      const provenance = version.provenance as Record<string, unknown>;
      if (provenance.originalAcceptedManifestSha256 === null) limitations.push('原研究接受身份未核实');
      if (provenance.originalAcceptanceReceipt === null) limitations.push('原研究接受收据未绑定');
      if (provenance.isActualAccountPolicy === false) limitations.push('经典模板不是当前账户政策');
      const distributionWarning = scenarios.some((scenario) => scenario.warnings.some((warning) => warning.includes('qfq_factor_used_to_infer_cash_distributions')));
      if (distributionWarning) limitations.push('分红推断方法未复证');

      return {
        definition: RESEARCH_HISTORY_STRATEGY_REGISTRY.permanent_portfolio,
        version,
        scenarios,
        evidence: this.evidenceRefs('permanent_portfolio'),
        availability: 'available',
        seriesAvailability: scenarios.some((scenario) => scenario.curvePointCount > 0) ? 'available' : 'not_available',
        availabilityReason: scenarios.some((scenario) => scenario.curvePointCount > 0)
          ? null
          : '已接受PP DTO未包含可展示的原净值曲线',
        limitations: [...new Set(limitations)],
        blockers: [...version.blockers],
      };
    })();
  }

  private buildEtfMaterial(): Promise<StrategyMaterial> {
    return (async () => {
      const dtoFile = await this.readJson('etf-history.json');
      const acceptance = await this.readText('etf-acceptance.md');
      const { version, scenarios } = projectEtfHistory(dtoFile.value, dtoFile.sha256, this.dependencyDigest('industry_etf_rotation_cn'));
      version.acceptanceState = extractAcceptanceState(acceptance.text, 'HUMAN_ACCEPTED_HISTORICAL_READ_ONLY');
      const limitations = [...version.limitations];
      const provenance = version.provenance as Record<string, unknown>;
      if (provenance.originalAcceptedManifestSha256 === null) limitations.push('原研究接受身份未核实');
      if (provenance.originalAcceptanceReceipt === null) limitations.push('原研究接受收据未绑定');
      return {
        definition: RESEARCH_HISTORY_STRATEGY_REGISTRY.industry_etf_rotation_cn,
        version,
        scenarios,
        evidence: this.evidenceRefs('industry_etf_rotation_cn'),
        availability: 'available',
        seriesAvailability: scenarios.some((scenario) => scenario.curvePointCount > 0) ? 'available' : 'not_available',
        availabilityReason: scenarios.some((scenario) => scenario.curvePointCount > 0)
          ? null
          : '已接受ETF DTO未包含可展示的权益曲线',
        limitations: [...new Set(limitations)],
        blockers: [...version.blockers],
      };
    })();
  }

  private buildQqqMaterial(): Promise<StrategyMaterial> {
    return (async () => {
      const receiptFile = await this.readJson('qqq-rb-acceptance.json');
      const reportFile = await this.readText('qqq-rb-report.md');
      const acceptance = projectQqqAcceptance(receiptFile.value);
      const version: ResearchHistoryVersion = {
        versionId: `qqq-rb-790-${reportFile.sha256.slice(0, 12)}`,
        strategyKey: 'qqq_us_index_research',
        displayName: 'QQQ R-B 执行与参数鲁棒性及总裁决',
        runId: null,
        releaseId: null,
        sourceDigest: reportFile.sha256,
        upstreamSourceSha256: reportFile.sha256,
        dependencyDigest: this.dependencyDigest('qqq_us_index_research'),
        evidenceRole: 'accepted_report',
        acceptanceState: acceptance.acceptanceState,
        executionEligible: false,
        asOf: acceptance.recordedUTC,
        period: null,
        sourcePeriod: null,
        requestedPeriod: null,
        limitations: acceptance.limitations,
        blockers: [
          'NO_ADMITTED_POINT_SERIES_IN_THIS_PACKAGE',
          'RESEARCH_NOT_PROMOTED',
          'NO_EXECUTION_ELIGIBILITY',
        ],
        scenarios: [],
        availability: 'available',
        availabilityReason: null,
        metrics: [],
        provenance: {
          reportSourceName: 'qqq-rb-report.md',
          acceptanceSourceName: 'qqq-rb-acceptance.json',
          consolidatedPresentationSourceName: 'qqq-rb-review.html',
          sealedManifestSHA256: acceptance.facts.sealedManifestSHA256 ?? null,
          sealedFiles: acceptance.facts.sealedFiles ?? null,
        },
        facts: acceptance.facts,
      };
      return {
        definition: RESEARCH_HISTORY_STRATEGY_REGISTRY.qqq_us_index_research,
        version,
        scenarios: [],
        evidence: this.evidenceRefs('qqq_us_index_research'),
        availability: 'available',
        seriesAvailability: 'not_available',
        availabilityReason: '本包未准入逐点数据；仅提供已接受原文与表格，不合成曲线。',
        limitations: acceptance.limitations,
        blockers: version.blockers,
      };
    })();
  }

  private buildDividendMaterial(): Promise<StrategyMaterial> {
    return (async () => {
      const manifestFile = await this.readJson('dividend-handoff-manifest.json');
      const handoffFile = await this.readText('dividend-handoff.md');
      const projection = projectDividendHandoff(manifestFile.value);
      const version: ResearchHistoryVersion = {
        versionId: `dividend-c1t-242-${handoffFile.sha256.slice(0, 12)}`,
        strategyKey: 'dividend_low_vol_cn',
        displayName: '红利低波 × FAMS：历史回测与策略档案的只读接入',
        runId: null,
        releaseId: null,
        sourceDigest: handoffFile.sha256,
        upstreamSourceSha256: handoffFile.sha256,
        dependencyDigest: this.dependencyDigest('dividend_low_vol_cn'),
        evidenceRole: 'handoff_report',
        acceptanceState: projection.acceptanceState,
        executionEligible: false,
        asOf: null,
        period: null,
        sourcePeriod: null,
        requestedPeriod: null,
        limitations: projection.limitations,
        blockers: projection.blockers,
        scenarios: [],
        availability: 'available',
        availabilityReason: null,
        metrics: [],
        provenance: {
          handoffSourceName: 'dividend-handoff.md',
          manifestSourceName: 'dividend-handoff-manifest.json',
          referencedButNotAdmittedCount: projection.referencedButNotAdmitted.length,
        },
        facts: projection.facts,
      };
      const evidence = this.evidenceRefs('dividend_low_vol_cn');
      for (const closed of projection.referencedButNotAdmitted) {
        const base = closed.path.split('/').pop() ?? closed.path;
        evidence.push({
          evidenceId: `dividend-referenced-not-admitted:${base}`,
          title: `243 引用但本次未准入：${base}`,
          kind: 'text',
          // The file is not admitted here, so its length is unknown and stays null; the digest
          // recorded by the accepted 243 manifest is kept as summary metadata only.
          bytes: null,
          sha256: closed.sha256,
          sourceName: base,
          admitted: false,
          admissionNote: '该文件由 243 清单引用，但未列入本次准入展示输入清单，读取一律拒绝。',
        });
      }
      return {
        definition: RESEARCH_HISTORY_STRATEGY_REGISTRY.dividend_low_vol_cn,
        version,
        scenarios: [],
        evidence,
        availability: 'available',
        seriesAvailability: 'not_available',
        availabilityReason: '逐日数据未准入；不画曲线、不补零、不假设空仓。',
        limitations: projection.limitations,
        blockers: projection.blockers,
      };
    })();
  }

  private buildLeaderMaterial(): Promise<StrategyMaterial> {
    return (async () => {
      const admissionFile = await this.readText('leader-admission.md');
      const projection = projectLeaderAdmission(admissionFile.text);
      const version: ResearchHistoryVersion = {
        versionId: `leader-1458-${admissionFile.sha256.slice(0, 12)}`,
        strategyKey: 'equity_leader_policy_cycle_cn',
        displayName: 'A股政策周期行业龙头（路线A准入裁决）',
        runId: null,
        releaseId: null,
        sourceDigest: admissionFile.sha256,
        upstreamSourceSha256: admissionFile.sha256,
        dependencyDigest: this.dependencyDigest('equity_leader_policy_cycle_cn'),
        evidenceRole: 'admission_decision',
        acceptanceState: projection.acceptanceState,
        executionEligible: false,
        asOf: null,
        period: null,
        sourcePeriod: null,
        requestedPeriod: null,
        limitations: projection.limitations,
        blockers: projection.blockers,
        scenarios: [],
        availability: 'available',
        availabilityReason: null,
        metrics: [],
        provenance: { admissionSourceName: 'leader-admission.md' },
        facts: projection.facts,
      };
      return {
        definition: RESEARCH_HISTORY_STRATEGY_REGISTRY.equity_leader_policy_cycle_cn,
        version,
        scenarios: [],
        evidence: this.evidenceRefs('equity_leader_policy_cycle_cn'),
        availability: 'available',
        seriesAvailability: 'not_available',
        availabilityReason: '正式研究未准入；不产生选股、排名或行情结果。',
        limitations: projection.limitations,
        blockers: projection.blockers,
      };
    })();
  }

  private materialBuilders: Record<ResearchHistoryStrategyKey, () => Promise<StrategyMaterial>> = {
    permanent_portfolio: () => this.buildPpMaterial(),
    qqq_us_index_research: () => this.buildQqqMaterial(),
    industry_etf_rotation_cn: () => this.buildEtfMaterial(),
    equity_leader_policy_cycle_cn: () => this.buildLeaderMaterial(),
    dividend_low_vol_cn: () => this.buildDividendMaterial(),
  };

  private evidenceRefs(strategyKey: ResearchHistoryStrategyKey): ResearchHistoryEvidenceRef[] {
    const definition = RESEARCH_HISTORY_STRATEGY_REGISTRY[strategyKey];
    const admitted = new Map(this.repository.list().map((row) => [row.name, row]));
    return definition.evidence.map((item) => {
      const row = admitted.get(item.sourceName);
      return {
        evidenceId: item.evidenceId,
        title: item.title,
        kind: item.kind,
        bytes: row ? row.bytes : null,
        sha256: row ? row.sha256 : null,
        sourceName: item.sourceName,
        admitted: item.admitted,
        admissionNote: item.admissionNote,
      };
    });
  }

  /**
   * Loads the accepted material for a strategy.
   *
   * The shared load is owned by the workspace, not by any single caller: it is never aborted
   * because one waiter went away. It is keyed by strategy and admitted dependency digest and
   * holds no caller data.
   */
  private async material(strategyKey: ResearchHistoryStrategyKey): Promise<StrategyMaterial> {
    const dependency = this.dependencyDigest(strategyKey);
    const cacheKey = `source:${strategyKey}:${dependency}`;
    const cached = this.sourceCache.get(cacheKey);
    if (cached) return cached;
    const built = await this.coalesce(cacheKey, async () => {
      const material = await this.materialBuilders[strategyKey]();
      this.sourceCache.set(cacheKey, material);
      return material;
    });
    return built as StrategyMaterial;
  }

  private requireStrategy(strategyKey: string): ResearchHistoryStrategyKey {
    if (!isResearchHistoryStrategyKey(strategyKey)) {
      throw new ResearchHistoryError('UNKNOWN_STRATEGY', 404, `unknown strategy ${String(strategyKey)}; the workspace does not fall back to another strategy`);
    }
    return strategyKey;
  }

  private validateWindow(start: string | null | undefined, end: string | null | undefined): { start: string | null; end: string | null } {
    const normalizedStart = start === null || start === undefined || start === '' ? null : String(start);
    const normalizedEnd = end === null || end === undefined || end === '' ? null : String(end);
    if (normalizedStart !== null && !isValidDate(normalizedStart)) {
      throw new ResearchHistoryError('INVALID_DATE_RANGE', 400, `start ${normalizedStart} is not a valid calendar date`);
    }
    if (normalizedEnd !== null && !isValidDate(normalizedEnd)) {
      throw new ResearchHistoryError('INVALID_DATE_RANGE', 400, `end ${normalizedEnd} is not a valid calendar date`);
    }
    if (normalizedStart !== null && normalizedEnd !== null && normalizedStart > normalizedEnd) {
      throw new ResearchHistoryError('INVALID_DATE_RANGE', 400, 'the requested window ends before it starts');
    }
    return { start: normalizedStart, end: normalizedEnd };
  }

  async catalog(context: ResearchHistoryContext): Promise<ResearchHistoryCatalog> {
    const principal = this.authorize(context);
    const key = this.cacheKey(principal, ['catalog', this.catalogDependencyDigest()]);
    const cached = this.cache.get(key) as ResearchHistoryCatalog | undefined;
    if (cached) return cached;
    const built = await this.coalesce(key, async () => {
      const entries: ResearchHistoryCatalogEntry[] = [];
      let degraded = false;
      for (const strategyKey of Object.keys(RESEARCH_HISTORY_STRATEGY_REGISTRY) as ResearchHistoryStrategyKey[]) {
        const definition = RESEARCH_HISTORY_STRATEGY_REGISTRY[strategyKey];
        try {
          const material = await this.material(strategyKey);
          entries.push({
            strategyKey,
            productName: material.definition.productName,
            accountWorkbench: material.definition.accountWorkbench,
            accountAttribution: material.definition.accountAttribution,
            researchStatus: material.definition.researchStatus,
            availability: material.availability,
            availabilityStatus: material.availability,
            availabilityReason: material.availabilityReason,
            seriesAvailability: material.seriesAvailability,
            executionEligible: false,
            latestVersionId: material.version.versionId,
            versionCount: 1,
            limitationCount: material.limitations.length,
            limitations: material.limitations,
            evidenceCount: material.evidence.length,
            blockers: material.blockers,
            workspacePath: material.definition.workspacePath,
          });
        } catch (error) {
          // A damaged or missing display input for one strategy must not kill the catalogue
          // for the healthy strategies. The damaged strategy stays explicitly unavailable.
          degraded = true;
          const code = error instanceof ResearchHistoryError ? error.code : 'HISTORY_UNAVAILABLE';
          const status: ResearchHistoryAvailabilityStatus = code === 'INPUT_INTEGRITY_INVALID'
            ? 'invalid_integrity'
            : code === 'INPUT_NOT_AVAILABLE'
              ? 'not_available'
              : 'partial';
          entries.push({
            strategyKey,
            productName: definition.productName,
            accountWorkbench: definition.accountWorkbench,
            accountAttribution: definition.accountAttribution,
            researchStatus: definition.researchStatus,
            availability: 'not_available',
            availabilityStatus: status,
            availabilityReason: `${code}：该策略的已接受历史当前不可读；其余策略不受影响，修复输入后重试即可恢复。`,
            seriesAvailability: 'not_available',
            executionEligible: false,
            latestVersionId: null,
            versionCount: 0,
            limitationCount: 0,
            limitations: [],
            evidenceCount: definition.evidence.length,
            blockers: [code],
            workspacePath: definition.workspacePath,
          });
        }
      }
      const crossCheck = this.repository.crossCheck();
      const catalog: ResearchHistoryCatalog = {
        schemaVersion: RESEARCH_HISTORY_SCHEMA_VERSION,
        contractVersion: RESEARCH_HISTORY_CONTRACT_VERSION,
        stageId: RESEARCH_HISTORY_STAGE_ID,
        generatedAt: this.now().toISOString(),
        consumptionMode: 'read_only',
        strategies: entries,
        inputs: {
          root: this.repository.rootLabel,
          manifestCrossCheck: crossCheck.status,
          manifestNote: crossCheck.note,
          files: this.repository.list().map((row) => ({ name: row.name, bytes: row.bytes, sha256: row.sha256 })),
        },
        boundary: RESEARCH_HISTORY_EXECUTION_BOUNDARY,
        notices: [
          '只读历史投影：不重算研究、不采集行情、不写账户、不创建订单。',
          '账户归属为产品定位，不代表当前实仓。',
          '指标单位沿用原字段定义，未做任何换算。',
          '单个策略的展示输入损坏或缺失不会影响其余策略；该策略显示为不可读并给出重试路径。',
        ],
      };
      // A catalogue that contains a degraded entry is never cached, so a repaired input is
      // picked up by the next request instead of being hidden by a stale failure.
      if (!degraded) this.cache.set(key, catalog);
      return catalog;
    });
    return built as ResearchHistoryCatalog;
  }

  async detail(context: ResearchHistoryContext, request: ResearchHistoryDetailRequest): Promise<ResearchHistoryDetail> {
    const principal = this.authorize(context);
    const strategyKey = this.requireStrategy(request.strategyKey);
    const window = this.validateWindow(request.start, request.end);
    const key = this.cacheKey(principal, [
      'detail',
      strategyKey,
      this.dependencyDigest(strategyKey),
      request.versionId ?? '',
      request.scenarioId ?? '',
      window.start ?? '',
      window.end ?? '',
    ]);
    const cached = this.cache.get(key) as ResearchHistoryDetail | undefined;
    if (cached) {
      // A cache hit is still subject to this waiter's own cancellation.
      this.throwIfAborted(request.signal);
      return cached;
    }
    const built = await this.forWaiter(request.signal, () => this.coalesce(key, async () => {
      const material = await this.material(strategyKey);

      if (request.versionId && request.versionId !== material.version.versionId) {
        throw new ResearchHistoryError('UNKNOWN_VERSION', 404, `unknown version ${request.versionId} for strategy ${strategyKey}`);
      }
      const availableScenarios = material.scenarios;
      if (request.scenarioId && !availableScenarios.some((scenario) => scenario.scenarioId === request.scenarioId)) {
        throw new ResearchHistoryError('UNKNOWN_SCENARIO', 404, `unknown scenario ${request.scenarioId} for strategy ${strategyKey}`);
      }
      const selectedScenario = this.selectScenario(material, request.scenarioId ?? null);
      const observation = this.buildObservation(material, window.start, window.end, selectedScenario);
      const scenarios = availableScenarios.map((scenario) => this.applyWindow(scenario, observation));

      const detail: ResearchHistoryDetail = {
        schemaVersion: RESEARCH_HISTORY_SCHEMA_VERSION,
        contractVersion: RESEARCH_HISTORY_CONTRACT_VERSION,
        stageId: RESEARCH_HISTORY_STAGE_ID,
        generatedAt: this.now().toISOString(),
        consumptionMode: 'read_only',
        strategyKey,
        productName: material.definition.productName,
        accountWorkbench: material.definition.accountWorkbench,
        accountAttribution: material.definition.accountAttribution,
        researchStatus: material.definition.researchStatus,
        availability: material.availability,
        availabilityStatus: material.availability,
        availabilityReason: material.availabilityReason,
        seriesAvailability: material.seriesAvailability,
        executionEligible: false,
        versions: [material.version],
        selectedVersionId: material.version.versionId,
        scenarios,
        selectedScenarioId: selectedScenario?.scenarioId ?? null,
        observation,
        evidence: material.evidence,
        limitations: material.limitations,
        blockers: material.blockers,
        boundary: RESEARCH_HISTORY_EXECUTION_BOUNDARY,
        notices: [
          '只读历史投影：打开历史不会触发研究、模拟、采集或写入。',
          '日期区间只是观察窗口；完整源指标仍按原标签展示，不重新归一化，也不代表独立起投。',
          '账户归属为产品定位，不代表当前实仓。',
        ],
      };
      this.cache.set(key, detail);
      return detail;
    }));
    return built as ResearchHistoryDetail;
  }

  private selectScenario(material: StrategyMaterial, requested: string | null): ResearchHistoryScenario | null {
    if (material.scenarios.length === 0) return null;
    if (requested) {
      return material.scenarios.find((scenario) => scenario.scenarioId === requested) ?? null;
    }
    const preferred = material.version.facts.sourceReportedPreferredScenarioId;
    if (typeof preferred === 'string') {
      const match = material.scenarios.find((scenario) => scenario.scenarioId === preferred);
      if (match && match.curvePointCount > 0) return match;
    }
    return material.scenarios.find((scenario) => scenario.curvePointCount > 0) ?? material.scenarios[0];
  }

  private buildObservation(
    material: StrategyMaterial,
    requestedStart: string | null,
    requestedEnd: string | null,
    scenario: ResearchHistoryScenario | null,
  ): ResearchHistoryObservation {
    const sourceStart = scenario?.curveFirstDate ?? material.version.sourcePeriod?.start ?? null;
    const sourceEnd = scenario?.curveLastDate ?? material.version.sourcePeriod?.end ?? null;
    const notice = '所选日期区间只是观察窗口；上方指标仍为完整源区间的原指标，未按区间重新归一化，也不代表一次独立起投。';
    if (!scenario || scenario.curvePointCount === 0) {
      return {
        requestedStart,
        requestedEnd,
        sourceStart,
        sourceEnd,
        // No admitted series at all: the window is not applicable, not out of range.
        status: 'not_applicable',
        pointCount: 0,
        firstDate: null,
        lastDate: null,
        notice: '该版本没有准入的逐点序列，日期区间不适用。',
      };
    }
    if (!requestedStart && !requestedEnd) {
      return {
        requestedStart,
        requestedEnd,
        sourceStart,
        sourceEnd,
        status: 'full_range',
        pointCount: scenario.curvePointCount,
        firstDate: scenario.curveFirstDate,
        lastDate: scenario.curveLastDate,
        notice,
      };
    }
    const windowStart = requestedStart ?? sourceStart ?? scenario.curveFirstDate!;
    const windowEnd = requestedEnd ?? sourceEnd ?? scenario.curveLastDate!;
    const inside = scenario.storedCurve.filter((point) => point.date >= windowStart && point.date <= windowEnd);
    const overlapsSource = sourceStart === null || sourceEnd === null
      || (windowEnd >= sourceStart && windowStart <= sourceEnd);
    return {
      requestedStart,
      requestedEnd,
      sourceStart,
      sourceEnd,
      status: inside.length > 0 ? 'in_range' : overlapsSource ? 'empty_interval' : 'out_of_range',
      pointCount: inside.length,
      firstDate: inside[0]?.date ?? null,
      lastDate: inside[inside.length - 1]?.date ?? null,
      notice: inside.length === 0
        ? '所选区间内没有源数据点（非交易日或区间在源范围之外）；不补零、不插值。'
        : notice,
    };
  }

  private applyWindow(scenario: ResearchHistoryScenario, observation: ResearchHistoryObservation): ResearchHistoryScenario {
    if (observation.status === 'full_range') {
      return { ...scenario, curvePointCountInWindow: scenario.curvePointCount };
    }
    const start = observation.requestedStart ?? observation.sourceStart;
    const end = observation.requestedEnd ?? observation.sourceEnd;
    if (!start || !end) return { ...scenario, storedCurve: [], curvePointCountInWindow: 0 };
    const storedCurve = scenario.storedCurve.filter((point) => point.date >= start && point.date <= end);
    return { ...scenario, storedCurve, curvePointCountInWindow: storedCurve.length };
  }

  async evidence(context: ResearchHistoryContext, request: ResearchHistoryEvidenceRequest): Promise<ResearchHistoryEvidencePayload> {
    const principal = this.authorize(context);
    const strategyKey = this.requireStrategy(request.strategyKey);
    const definition = RESEARCH_HISTORY_STRATEGY_REGISTRY[strategyKey];
    const evidenceDefinition = definition.evidence.find((item) => item.evidenceId === request.evidenceId);
    if (!evidenceDefinition) {
      const material = await this.material(strategyKey);
      const closed = material.evidence.find((item) => item.evidenceId === request.evidenceId);
      if (closed && !closed.admitted) {
        throw new ResearchHistoryError('EVIDENCE_NOT_ADMITTED', 403, `evidence ${request.evidenceId} is referenced but not admitted in this package`);
      }
      throw new ResearchHistoryError('UNKNOWN_EVIDENCE', 404, `unknown evidence ${request.evidenceId} for strategy ${strategyKey}`);
    }
    if (!evidenceDefinition.admitted) {
      throw new ResearchHistoryError('EVIDENCE_NOT_ADMITTED', 403, `evidence ${request.evidenceId} is not admitted in this package`);
    }
    const admittedRow = this.repository.list().find((row) => row.name === evidenceDefinition.sourceName);
    if (!admittedRow) {
      throw new ResearchHistoryError('PATH_REJECTED', 404, `evidence ${request.evidenceId} has no admitted source digest`);
    }
    // The evidence cache key carries the admitted digest of the file itself, so an inline
    // payload and a download attachment of the same file can never share a wrong entry.
    const key = this.cacheKey(principal, ['evidence', strategyKey, evidenceDefinition.sourceName, admittedRow.sha256]);
    const cached = this.cache.get(key) as ResearchHistoryEvidencePayload | undefined;
    if (cached) {
      this.throwIfAborted(request.signal);
      return { ...cached, downloadedAs: request.download ? 'attachment' : 'inline' };
    }
    const built = await this.forWaiter(request.signal, () => this.coalesce(key, async () => {
      const file = await this.repository.readVerified(evidenceDefinition.sourceName);
      const raw = file.bytes.toString('utf8');
      let payload: ResearchHistoryEvidencePayload;
      if (evidenceDefinition.kind === 'markdown') {
        payload = {
          schemaVersion: RESEARCH_HISTORY_SCHEMA_VERSION,
          contractVersion: RESEARCH_HISTORY_CONTRACT_VERSION,
          strategyKey,
          evidenceId: evidenceDefinition.evidenceId,
          title: evidenceDefinition.title,
          kind: 'markdown',
          mediaType: 'text/markdown; charset=utf-8',
          sha256: file.sha256,
          bytes: file.byteLength,
          document: parseMarkdownDocument(raw),
          text: raw,
          sanitized: false,
          sanitizationNote: null,
          sanitizationRemoved: null,
          downloadedAs: 'inline',
        };
      } else if (evidenceDefinition.kind === 'json') {
        payload = {
          schemaVersion: RESEARCH_HISTORY_SCHEMA_VERSION,
          contractVersion: RESEARCH_HISTORY_CONTRACT_VERSION,
          strategyKey,
          evidenceId: evidenceDefinition.evidenceId,
          title: evidenceDefinition.title,
          kind: 'json',
          mediaType: 'application/json; charset=utf-8',
          sha256: file.sha256,
          bytes: file.byteLength,
          document: null,
          text: raw,
          sanitized: false,
          sanitizationNote: null,
          sanitizationRemoved: null,
          downloadedAs: 'inline',
        };
      } else {
        const sanitized = sanitizeHtmlToText(raw);
        payload = {
          schemaVersion: RESEARCH_HISTORY_SCHEMA_VERSION,
          contractVersion: RESEARCH_HISTORY_CONTRACT_VERSION,
          strategyKey,
          evidenceId: evidenceDefinition.evidenceId,
          title: evidenceDefinition.title,
          kind: 'text',
          mediaType: 'text/plain; charset=utf-8',
          sha256: file.sha256,
          bytes: file.byteLength,
          document: null,
          text: sanitized.text,
          sanitized: true,
          sanitizationRemoved: sanitized.removed,
          sanitizationNote: `原 HTML 已移除 ${sanitized.removed.scriptBlocks} 个脚本块、${sanitized.removed.styleBlocks} 个样式块、${sanitized.removed.frames} 个框架、${sanitized.removed.eventHandlers} 个事件属性、${sanitized.removed.externalReferences} 个外链与 ${sanitized.removed.javascriptUrls} 个 javascript: 地址，仅以纯文本提供。`,
          downloadedAs: 'inline',
        };
      }
      this.cache.set(key, payload);
      return payload;
    }));
    return { ...(built as ResearchHistoryEvidencePayload), downloadedAs: request.download ? 'attachment' : 'inline' };
  }
}

export type { ResearchHistoryCurvePoint };
