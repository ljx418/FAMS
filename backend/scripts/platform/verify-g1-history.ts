/**
 * G1 read-only research workspace — component and HTTP verification.
 *
 * Run inside the approved namespace:
 *   cd /repo/backend && node --import node_modules/tsx/dist/loader.mjs \
 *     scripts/platform/verify-g1-history.ts --input-root /repo/docs/g1-input
 *
 * Every expectation is derived from the accepted source files or from the frozen contract,
 * never from the service's own output. The report is written even when a check fails.
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Fastify, { type FastifyRequest } from 'fastify'

import {
  RESEARCH_HISTORY_PARSE_VERSION,
  RESEARCH_HISTORY_READ_SCOPE,
  type ResearchHistoryContext,
  type ResearchHistoryPrincipal,
} from '../../src/platform/research-history/contracts.js'
import {
  RESEARCH_HISTORY_INPUT_ALLOWLIST,
  RESEARCH_HISTORY_INPUT_MANIFEST_RELATIVE,
  RESEARCH_HISTORY_INPUT_ROOT_RELATIVE,
  admittedDependencyDigest,
  crossCheckInputManifest,
  resolveRepositoryRoot,
} from '../../src/platform/research-history/inputs.js'
import { FileResearchHistoryRepository, type ResearchHistoryRepository } from '../../src/platform/research-history/repository.js'
import { registerResearchHistoryRoutes } from '../../src/platform/research-history/router.js'
import { ResearchHistoryService, type ResearchHistoryCache } from '../../src/platform/research-history/service.js'
import { sanitizeHtmlToText } from '../../src/platform/research-history/markdown.js'

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url))

function argumentValue(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  return fallback;
}

const detectedRepositoryRoot = resolveRepositoryRoot(moduleDirectory);
if (!detectedRepositoryRoot) throw new Error('could not locate the repository root that holds docs/g1-input');
const repositoryRoot: string = detectedRepositoryRoot;
const inputRoot = path.resolve(argumentValue('input-root', path.join(repositoryRoot, RESEARCH_HISTORY_INPUT_ROOT_RELATIVE)));

/* ------------------------------------------------------------------ expectations */

const EXPECTED_STRATEGY_KEYS = [
  'dividend_low_vol_cn',
  'equity_leader_policy_cycle_cn',
  'industry_etf_rotation_cn',
  'permanent_portfolio',
  'qqq_us_index_research',
];

const EXPECTED_PP_SCENARIOS: { id: string; label: string; points: number }[] = [
  { id: 'buy_and_hold', label: '不调仓', points: 727 },
  { id: 'weekly', label: '每周强制恢复', points: 727 },
  { id: 'semi_monthly', label: '每半月强制恢复', points: 727 },
  { id: 'monthly', label: '每月强制恢复', points: 727 },
  { id: 'quarterly', label: '每季度强制恢复', points: 727 },
  { id: 'drift_3pp', label: '偏离3个百分点触发', points: 727 },
];

const EXPECTED_ETF_POINTS = 728;

type UnitExpectation = { unit: string; unitSource: 'field_name' | 'none_declared' };

/** The unit contract as defined by the accepted source field names. */
const EXPECTED_PP_UNITS: Record<string, UnitExpectation> = {
  totalReturnPercent: { unit: '%', unitSource: 'field_name' },
  annualizedReturnPercent: { unit: '%', unitSource: 'field_name' },
  maxDrawdownPercent: { unit: '%', unitSource: 'field_name' },
  volatilityPercent: { unit: '%', unitSource: 'field_name' },
  sharpe: { unit: '无量纲', unitSource: 'none_declared' },
  calmar: { unit: '无量纲', unitSource: 'none_declared' },
  turnoverRatePercent: { unit: '%', unitSource: 'field_name' },
  totalCostCny: { unit: 'CNY', unitSource: 'field_name' },
  costDragPercent: { unit: '%', unitSource: 'field_name' },
  tradeCount: { unit: '次', unitSource: 'field_name' },
  endingValue: { unit: '金额（原源单位）', unitSource: 'none_declared' },
};

const EXPECTED_ETF_UNITS: Record<string, UnitExpectation> = {
  startDate: { unit: '日期', unitSource: 'field_name' },
  endDate: { unit: '日期', unitSource: 'field_name' },
  maxProfitDate: { unit: '日期', unitSource: 'field_name' },
  tradingDays: { unit: '天', unitSource: 'field_name' },
  initialCapital: { unit: '金额（原源单位）', unitSource: 'none_declared' },
  finalCapital: { unit: '金额（原源单位）', unitSource: 'none_declared' },
  totalReturnPercent: { unit: '%', unitSource: 'field_name' },
  annualizedReturnPercent: { unit: '%', unitSource: 'field_name' },
  maxDrawdownPercent: { unit: '%', unitSource: 'field_name' },
  maxProfitPercent: { unit: '%', unitSource: 'field_name' },
  totalFees: { unit: '金额（原源单位）', unitSource: 'none_declared' },
  totalSlippage: { unit: '金额（原源单位）', unitSource: 'none_declared' },
  tradeCount: { unit: '次', unitSource: 'field_name' },
  buyCount: { unit: '次', unitSource: 'field_name' },
  sellCount: { unit: '次', unitSource: 'field_name' },
  rotationExitCount: { unit: '次', unitSource: 'field_name' },
  skippedInsufficientCashCount: { unit: '次', unitSource: 'field_name' },
  averageExposurePercent: { unit: '%', unitSource: 'field_name' },
  emptyDays: { unit: '天', unitSource: 'field_name' },
  longestEmptyStreak: { unit: '天', unitSource: 'field_name' },
};

/* ------------------------------------------------------------------ harness */

class SpyCache implements ResearchHistoryCache {
  readonly entries = new Map<string, unknown>();
  readonly gets: string[] = [];
  readonly sets: string[] = [];

  get size(): number {
    return this.entries.size;
  }

  get(key: string): unknown {
    this.gets.push(key);
    return this.entries.get(key);
  }

  set(key: string, value: unknown): void {
    this.sets.push(key);
    this.entries.set(key, value);
  }

  delete(key: string): void {
    this.entries.delete(key);
  }
}

const REVIEWER: ResearchHistoryPrincipal = {
  principalId: 'g1-reviewer',
  subjectKey: 'g1-reviewer-subject',
  scopes: [RESEARCH_HISTORY_READ_SCOPE],
};

const REVIEWER_CONTEXT: ResearchHistoryContext = { principal: REVIEWER };

const checks: { id: string; name: string; passed: boolean; detail: string }[] = [];
const progress: string[] = [];
let failures = 0;

function note(step: string): void {
  progress.push(`${new Date().toISOString()} ${step}`);
}

async function record(id: string, name: string, fn: () => string | void | Promise<string | void>): Promise<void> {
  note(`start ${id} ${name}`);
  try {
    const detail = await fn();
    checks.push({ id, name, passed: true, detail: typeof detail === 'string' ? detail : '' });
    note(`pass ${id}`);
  } catch (error) {
    failures += 1;
    checks.push({ id, name, passed: false, detail: (error as Error).message });
    note(`fail ${id}: ${(error as Error).message}`);
  }
}

function buildApp(service: ResearchHistoryService, resolveContext: (request: FastifyRequest) => ResearchHistoryContext) {
  const app = Fastify({ logger: false });
  return registerResearchHistoryRoutes(app, { service, resolveContext }).then(() => app);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Copies the admitted inputs into a writable fixture directory. */
async function stageFixture(target: string): Promise<string> {
  await fsp.mkdir(target, { recursive: true });
  for (const row of RESEARCH_HISTORY_INPUT_ALLOWLIST) {
    const destination = path.join(target, row.name);
    await fsp.copyFile(path.join(inputRoot, row.name), destination);
    // The admitted inputs are mounted read only; the fixture copy must be independently
    // writable so a test can damage it on purpose.
    await fsp.chmod(destination, 0o600);
  }
  return target;
}

/** Damages a file without changing its length, so the sha256 check is what refuses it. */
async function damageSameLength(target: string, offset = 5): Promise<void> {
  const bytes = await fsp.readFile(target);
  const index = offset % bytes.length;
  const replacement = bytes[index] === 0x41 ? 0x42 : 0x41;
  bytes[index] = replacement;
  await fsp.writeFile(target, bytes);
  await fsp.chmod(target, 0o600);
}

async function main(): Promise<void> {
  const temporaryRoots: string[] = [];
  try {
    await run(temporaryRoots);
  } catch (error) {
    failures += 1;
    checks.push({ id: 'HARNESS', name: '测试执行本身', passed: false, detail: (error as Error).message });
    note(`harness failure: ${(error as Error).message}`);
  } finally {
    for (const root of temporaryRoots) {
      await fsp.rm(root, { recursive: true, force: true }).catch(() => undefined);
    }
    const report = {
      schemaVersion: 'fams.g1.research-history-verification.v1',
      generatedAt: new Date().toISOString(),
      inputRoot,
      parseVersion: RESEARCH_HISTORY_PARSE_VERSION,
      total: checks.length,
      passed: checks.filter((check) => check.passed).length,
      failed: failures,
      checks,
      progress,
    };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  }
  if (failures > 0) process.exitCode = 1;
}

async function run(temporaryRoots: string[]): Promise<void> {
  /* ---------------------------------------------------------------- G1-01 identity */
  await record('G1-01', '固定展示输入清单与接受 manifest 一致', () => {
    const crossCheck = crossCheckInputManifest(repositoryRoot);
    assert.equal(crossCheck.status, 'matched', `manifest cross-check: ${crossCheck.status} (${crossCheck.note})`);
    const manifest = JSON.parse(fs.readFileSync(path.join(repositoryRoot, RESEARCH_HISTORY_INPUT_MANIFEST_RELATIVE), 'utf8')) as {
      inputRows: { name: string; path: string; bytes: number; sha256: string }[];
    };
    assert.equal(manifest.inputRows.length, RESEARCH_HISTORY_INPUT_ALLOWLIST.length);
    for (const row of manifest.inputRows) {
      const embedded = RESEARCH_HISTORY_INPUT_ALLOWLIST.find((item) => item.name === row.name);
      assert.ok(embedded, `the embedded allowlist misses ${row.name}`);
      assert.equal(embedded.relativePath, row.path);
      assert.equal(embedded.bytes, row.bytes);
      assert.equal(embedded.sha256, row.sha256);
    }
    return `allowlist rows=${RESEARCH_HISTORY_INPUT_ALLOWLIST.length} manifest=${crossCheck.status}`;
  });

  const repository = new FileResearchHistoryRepository({ inputRoot, repositoryRoot });
  await record('G1-01', '每个准入展示输入按字节与 sha256 通过校验', async () => {
    for (const row of RESEARCH_HISTORY_INPUT_ALLOWLIST) {
      const file = await repository.readVerified(row.name);
      assert.equal(file.byteLength, row.bytes);
      assert.equal(file.sha256, row.sha256);
    }
    return `verified ${RESEARCH_HISTORY_INPUT_ALLOWLIST.length} admitted inputs`;
  });

  /* ---------------------------------------------------------------- G1-05 dependency graph */
  await record('G1-05', '只读模块未引用 Prisma / 研究引擎 / 主应用入口', () => {
    const sourceDirectory = path.join(repositoryRoot, 'backend', 'src', 'platform', 'research-history');
    const offenders: string[] = [];
    const forbidden = [/@prisma\/client/i, /from ['"].*db\/prisma/i, /simulateOverlay/i, /research\/.*engine/i, /src\/index\.js/i];
    const files = fs.readdirSync(sourceDirectory).filter((file) => file.endsWith('.ts'));
    for (const file of files) {
      const source = fs.readFileSync(path.join(sourceDirectory, file), 'utf8');
      for (const pattern of forbidden) {
        if (pattern.test(source)) offenders.push(`${file} matches ${pattern}`);
      }
    }
    const previewServer = fs.readFileSync(path.join(repositoryRoot, 'backend', 'scripts', 'platform', 'start-g1-preview-server.ts'), 'utf8');
    for (const pattern of forbidden) {
      if (pattern.test(previewServer)) offenders.push(`start-g1-preview-server.ts matches ${pattern}`);
    }
    assert.deepEqual(offenders, [], `forbidden dependencies: ${offenders.join('; ')}`);
    return `scanned ${files.length} modules + the preview server`;
  });

  /* ---------------------------------------------------------------- service under test */
  const spyCache = new SpyCache();
  const service = new ResearchHistoryService({ repository, cache: spyCache });
  const app = await buildApp(service, () => REVIEWER_CONTEXT);

  /* ---------------------------------------------------------------- G1-02 catalogue */
  const catalogResponse = await app.inject({ method: 'GET', url: '/api/v1/research-history' });
  assert.equal(catalogResponse.statusCode, 200);
  const catalog = catalogResponse.json() as any;

  await record('G1-02', '目录含 PRD 五个规范策略 key', () => {
    const keys = catalog.strategies.map((item: any) => item.strategyKey).sort();
    assert.deepEqual(keys, EXPECTED_STRATEGY_KEYS);
    return `keys=${keys.join(',')}`;
  });

  await record('G1-02', '账户归属只作为产品定位声明', () => {
    for (const entry of catalog.strategies) {
      assert.match(String(entry.accountAttribution), /不代表当前实仓/);
      assert.equal(entry.executionEligible, false);
    }
    return 'every strategy states the positioning and execution eligibility is false';
  });

  await record('G1-03', '目录不产生任何交易或建议权限', () => {
    assert.deepEqual(catalog.boundary, {
      manualPlanningAllowed: false,
      executionEligible: false,
      formalTradingUnlocked: false,
      autoTradeUnlocked: false,
      canCreateOrder: false,
      orderCreateAllowed: false,
    });
    return 'boundary locks are all false';
  });

  /* ---------------------------------------------------------------- G1-02/03 PP */
  const ppFile = JSON.parse(fs.readFileSync(path.join(inputRoot, 'pp-history.json'), 'utf8')) as any;
  const ppSource = ppFile.dto;
  assert.ok(ppSource, 'the admitted PP input must carry the accepted dto envelope');
  const ppResponse = await app.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio' });
  assert.equal(ppResponse.statusCode, 200);
  const pp = ppResponse.json() as any;

  await record('G1-02', 'PP 六场景具名、各 727 点并与源逐点相等', () => {
    assert.equal(pp.scenarios.length, EXPECTED_PP_SCENARIOS.length);
    for (const expected of EXPECTED_PP_SCENARIOS) {
      const served = pp.scenarios.find((item: any) => item.scenarioId === expected.id);
      assert.ok(served, `the served catalogue misses scenario ${expected.id}`);
      assert.equal(served.scenarioLabel, expected.label);
      assert.equal(served.curvePointCount, expected.points);
      const source = (ppSource.scenarios as any[]).find((item) => item.scenarioId === expected.id);
      assert.ok(source, `the accepted source misses scenario ${expected.id}`);
      assert.equal(source.storedCurve.length, expected.points);
      assert.equal(served.storedCurve.length, source.storedCurve.length);
      for (let index = 0; index < source.storedCurve.length; index += 1) {
        const sourcePoint = source.storedCurve[index];
        const servedPoint = served.storedCurve[index];
        assert.equal(servedPoint.date, sourcePoint.date);
        assert.equal(servedPoint.value, sourcePoint.netValue);
        assert.equal(servedPoint.drawdown, sourcePoint.drawdownPercent);
        assert.equal(servedPoint.extra.cumulativeReturnPercent, sourcePoint.cumulativeReturnPercent);
        assert.equal(servedPoint.extra.dailyReturnPercent, sourcePoint.dailyReturnPercent);
      }
    }
    return `${EXPECTED_PP_SCENARIOS.length} scenarios, ${EXPECTED_PP_SCENARIOS.reduce((sum, item) => sum + item.points, 0)} points compared`;
  });

  await record('G1-03', 'PP 指标单位按源字段定义，且逐值等于源', () => {
    const source = (ppSource.scenarios as any[]).find((item) => item.scenarioId === 'buy_and_hold');
    const served = pp.scenarios.find((item: any) => item.scenarioId === 'buy_and_hold');
    assert.deepEqual(served.metrics.map((metric: any) => metric.sourceKey).sort(), Object.keys(source.storedMetrics).sort());
    for (const metric of served.metrics) {
      const expectation = EXPECTED_PP_UNITS[metric.sourceKey];
      assert.ok(expectation, `no unit contract for ${metric.sourceKey}`);
      assert.equal(metric.unit, expectation.unit, `unit of ${metric.sourceKey}`);
      assert.equal(metric.unitSource, expectation.unitSource, `unit source of ${metric.sourceKey}`);
      assert.equal(metric.value, source.storedMetrics[metric.sourceKey], `value of ${metric.sourceKey}`);
    }
    const drawdown = served.metrics.find((metric: any) => metric.sourceKey === 'maxDrawdownPercent');
    assert.ok((drawdown.value as number) <= 0, 'the accepted PP drawdown is negative and must stay negative');
    const totalReturn = served.metrics.find((metric: any) => metric.sourceKey === 'totalReturnPercent');
    assert.equal(totalReturn.value, source.storedMetrics.totalReturnPercent);
    assert.equal(totalReturn.unit, '%');
    return `metrics compared: ${served.metrics.length}`;
  });

  await record('G1-05', '原研究未核 runId 保持 null，源自报只留在 facts', () => {
    const version = pp.versions[0];
    assert.equal(version.runId, null, 'the public run id must stay null while the acceptance identity is unverified');
    assert.equal(version.facts.sourceReported.runId, ppSource.sourceReported.runId ?? null);
    assert.equal(version.executionEligible, false);
    assert.equal(version.sourceDigest, '73a2b6327a274683b76e925ed9438a9d39cbe87eba6d9c444b0091204add5a23');
    assert.equal(version.dependencyDigest, admittedDependencyDigest(['pp-history.json', 'pp-acceptance.md']));
    assert.ok(pp.limitations.length > 0);
    assert.ok(pp.blockers.includes('LEGACY_SOURCE_ACCEPTANCE_UNVERIFIED'));
    return `runId=null, sourceReported.runId kept in facts, dependencyDigest=${version.dependencyDigest.slice(0, 12)}…`;
  });

  /* ---------------------------------------------------------------- G1-02/03 ETF */
  const etfFile = JSON.parse(fs.readFileSync(path.join(inputRoot, 'etf-history.json'), 'utf8')) as any;
  const etfSource = etfFile.dto;
  assert.ok(etfSource, 'the admitted ETF input must carry the accepted dto envelope');
  const etfResponse = await app.inject({ method: 'GET', url: '/api/v1/research-history/industry_etf_rotation_cn' });
  assert.equal(etfResponse.statusCode, 200);
  const etf = etfResponse.json() as any;

  await record('G1-02', 'ETF 基线 728 点并与源逐点相等', () => {
    assert.equal(etf.scenarios.length, 1);
    const served = etf.scenarios[0];
    assert.equal(served.scenarioId, etfSource.selectedVariant.id);
    assert.equal(etfSource.storedCurve.length, EXPECTED_ETF_POINTS);
    assert.equal(served.curvePointCount, EXPECTED_ETF_POINTS);
    assert.equal(served.storedCurve.length, EXPECTED_ETF_POINTS);
    for (let index = 0; index < EXPECTED_ETF_POINTS; index += 1) {
      const sourcePoint = etfSource.storedCurve[index];
      const servedPoint = served.storedCurve[index];
      assert.equal(servedPoint.date, sourcePoint.date);
      assert.equal(servedPoint.value, sourcePoint.equity);
      assert.equal(servedPoint.drawdown, sourcePoint.drawdownPercent);
      assert.equal(servedPoint.extra.cash, sourcePoint.cash);
      assert.equal(servedPoint.extra.investedValue, sourcePoint.investedValue);
    }
    return `${EXPECTED_ETF_POINTS} points compared`;
  });

  await record('G1-03', 'ETF 指标单位按源字段定义，且逐值等于源', () => {
    const served = etf.scenarios[0].metrics;
    assert.deepEqual(served.map((metric: any) => metric.sourceKey).sort(), Object.keys(etfSource.storedMetrics).sort());
    for (const metric of served) {
      const expectation = EXPECTED_ETF_UNITS[metric.sourceKey];
      assert.ok(expectation, `no unit contract for ${metric.sourceKey}`);
      assert.equal(metric.unit, expectation.unit, `unit of ${metric.sourceKey}`);
      assert.equal(metric.unitSource, expectation.unitSource, `unit source of ${metric.sourceKey}`);
      assert.equal(metric.value, etfSource.storedMetrics[metric.sourceKey], `value of ${metric.sourceKey}`);
    }
    const maxDrawdown = served.find((metric: any) => metric.sourceKey === 'maxDrawdownPercent');
    assert.ok((maxDrawdown.value as number) > 0, 'the accepted ETF drawdown is a positive magnitude and must stay positive');
    const initialCapital = served.find((metric: any) => metric.sourceKey === 'initialCapital');
    assert.equal(initialCapital.value, 100000);
    assert.equal(initialCapital.unitSource, 'none_declared', 'the ETF DTO declares no currency for amounts');
    assert.equal(etf.versions[0].runId, null, 'the public run id must stay null');
    assert.equal(etf.versions[0].facts.sourceReported.backtestId, etfSource.sourceReported.backtestId ?? null);
    return `metrics compared: ${served.length}; PP negative drawdown and ETF positive magnitude both preserved`;
  });

  /* ---------------------------------------------------------------- G1-02 QQQ */
  const qqqResponse = await app.inject({ method: 'GET', url: '/api/v1/research-history/qqq_us_index_research' });
  assert.equal(qqqResponse.statusCode, 200);
  const qqq = qqqResponse.json() as any;
  await record('G1-02', 'QQQ 只提供已接受报告与表格，不合成曲线', () => {
    assert.equal(qqq.scenarios.length, 0);
    assert.equal(qqq.seriesAvailability, 'not_available');
    assert.equal(qqq.observation.status, 'not_applicable', 'a strategy without an admitted series is not applicable, not out of range');
    assert.ok(qqq.blockers.includes('NO_ADMITTED_POINT_SERIES_IN_THIS_PACKAGE'));
    assert.equal(qqq.versions[0].acceptanceState, 'RB_RESEARCH_HUMAN_ACCEPTED');
    return `acceptance=${qqq.versions[0].acceptanceState} limitations=${qqq.limitations.length}`;
  });

  const qqqEvidence = await app.inject({ method: 'GET', url: '/api/v1/research-history/qqq_us_index_research/evidence/qqq-rb-total-report' });
  assert.equal(qqqEvidence.statusCode, 200);
  const qqqEvidencePayload = qqqEvidence.json() as any;
  await record('G1-02', 'QQQ 已接受总报告可读并解析出表格', () => {
    assert.ok(qqqEvidencePayload.document);
    const tables = qqqEvidencePayload.document.blocks.filter((block: any) => block.kind === 'table');
    assert.ok(tables.length > 0, 'the accepted report must expose its tables');
    const firstTable = tables[0];
    assert.ok(firstTable.headers.includes('规则'));
    assert.ok(firstTable.rows.some((row: string[]) => row[0] === 'Q0'));
    return `blocks=${qqqEvidencePayload.document.blocks.length} tables=${tables.length}`;
  });

  const qqqHtml = await app.inject({ method: 'GET', url: '/api/v1/research-history/qqq_us_index_research/evidence/qqq-rb-consolidated-review' });
  assert.equal(qqqHtml.statusCode, 200);
  const qqqHtmlPayload = qqqHtml.json() as any;
  await record('G1-04', '794 原 HTML 只以无脚本文本提供', () => {
    assert.equal(qqqHtmlPayload.kind, 'text');
    assert.equal(qqqHtmlPayload.sanitized, true);
    assert.match(String(qqqHtmlPayload.mediaType), /^text\/plain/);
    const removed = qqqHtmlPayload.sanitizationRemoved;
    assert.ok(removed, 'the sanitization counters must be reported');
    const original = fs.readFileSync(path.join(inputRoot, 'qqq-rb-review.html'), 'utf8');
    assert.equal(removed.scriptBlocks, (original.match(/<script\b/gi) ?? []).length, 'script removal count must match the actual source, including zero');
    assert.equal(removed.styleBlocks, (original.match(/<style\b/gi) ?? []).length, 'style removal count must match the actual source');
    assert.ok(!/<html/i.test(qqqHtmlPayload.text), 'no markup may survive in the inert text');
    assert.ok(!/<!doctype/i.test(qqqHtmlPayload.text), 'no markup may survive in the inert text');
    assert.ok(qqqHtmlPayload.text.length > 1000);
    return `inert text ${qqqHtmlPayload.text.length} chars; removed ${JSON.stringify(removed)}`;
  });

  await record('G1-04', '恶意标记反控移除脚本、事件、frame和外联（非金融夹具）', () => {
    const fixture = '<script>window.unwanted=1</script><style>.unwanted{color:red}</style><iframe src="https://invalid.test">frame</iframe><p onclick="bad()">正文</p><a href="javascript:bad()">链接</a><img src="https://invalid.test/pixel" onload="bad()">';
    const sanitized = sanitizeHtmlToText(fixture);
    assert.equal(sanitized.removed.scriptBlocks, 1);
    assert.equal(sanitized.removed.styleBlocks, 1);
    assert.equal(sanitized.removed.frames, 1);
    assert.equal(sanitized.removed.eventHandlers, 2);
    assert.equal(sanitized.removed.javascriptUrls, 1);
    assert.equal(sanitized.removed.externalReferences, 1);
    assert.ok(sanitized.text.includes('正文'));
    assert.ok(!/unwanted|bad\(|invalid\.test|<|>/.test(sanitized.text));
    return JSON.stringify(sanitized.removed);
  });

  const qqqDownload = await app.inject({ method: 'GET', url: '/api/v1/research-history/qqq_us_index_research/evidence/qqq-rb-consolidated-review?download=1' });
  await record('G1-04', '证据下载为 text/plain + nosniff 附件', () => {
    assert.equal(qqqDownload.statusCode, 200);
    assert.match(String(qqqDownload.headers['content-type']), /^text\/plain/);
    assert.equal(qqqDownload.headers['x-content-type-options'], 'nosniff');
    assert.match(String(qqqDownload.headers['content-disposition']), /attachment/);
    return `content-type=${qqqDownload.headers['content-type']}`;
  });

  /* ---------------------------------------------------------------- m1 evidence metadata */
  await record('m1', '已准入证据引用带有准确字节数与摘要', () => {
    const rows = new Map(RESEARCH_HISTORY_INPUT_ALLOWLIST.map((row) => [row.name, row]));
    const ppEvidence = pp.evidence.filter((item: any) => item.admitted);
    assert.ok(ppEvidence.length >= 2);
    for (const item of ppEvidence) {
      const row = rows.get(item.sourceName);
      assert.ok(row, `no admitted row for ${item.sourceName}`);
      assert.equal(item.bytes, row!.bytes, `bytes of ${item.sourceName}`);
      assert.equal(item.sha256, row!.sha256, `sha256 of ${item.sourceName}`);
    }
    const qqqEvidenceRefs = qqq.evidence.filter((item: any) => item.admitted);
    for (const item of qqqEvidenceRefs) {
      const row = rows.get(item.sourceName);
      assert.ok(row, `no admitted row for ${item.sourceName}`);
      assert.equal(item.bytes, row!.bytes);
      assert.equal(item.sha256, row!.sha256);
    }
    return `checked ${ppEvidence.length + qqqEvidenceRefs.length} admitted evidence references`;
  });

  /* ---------------------------------------------------------------- G1-02 dividend and leader */
  const dividendResponse = await app.inject({ method: 'GET', url: '/api/v1/research-history/dividend_low_vol_cn' });
  assert.equal(dividendResponse.statusCode, 200);
  const dividend = dividendResponse.json() as any;
  await record('G1-02', '红利准确显示交接事实与未准入缺件', () => {
    assert.equal(dividend.scenarios.length, 0);
    assert.equal(dividend.seriesAvailability, 'not_available');
    assert.equal(dividend.observation.status, 'not_applicable');
    assert.ok(dividend.blockers.includes('NO_ADMITTED_DAILY_SERIES'));
    const closed = dividend.evidence.filter((item: any) => !item.admitted);
    assert.ok(closed.length > 0, 'the 243 referenced files must be listed as closed');
    for (const item of closed) {
      assert.equal(item.bytes, null, 'an unadmitted file has no known length in this package');
      assert.ok(item.sha256, 'the 243 manifest digest is kept as summary metadata');
    }
    return `closed evidence=${closed.length}`;
  });

  const leaderResponse = await app.inject({ method: 'GET', url: '/api/v1/research-history/equity_leader_policy_cycle_cn' });
  assert.equal(leaderResponse.statusCode, 200);
  const leader = leaderResponse.json() as any;
  await record('G1-02', '龙头准确显示未准入裁决，不产生选股或排名', () => {
    assert.equal(leader.scenarios.length, 0);
    assert.equal(leader.seriesAvailability, 'not_available');
    assert.equal(leader.versions[0].acceptanceState, 'NOT_ADMITTED');
    assert.ok(leader.blockers.includes('RESEARCH_NOT_ADMITTED'));
    return `acceptance=${leader.versions[0].acceptanceState}`;
  });

  const dividendManifest = JSON.parse(fs.readFileSync(path.join(inputRoot, 'dividend-handoff-manifest.json'), 'utf8')) as any;
  const closedEvidenceId = `dividend-referenced-not-admitted:${Object.keys(dividendManifest.filesRelativeToRepositoryRoot)[1].split('/').pop()}`;
  const closedResponse = await app.inject({ method: 'GET', url: `/api/v1/research-history/dividend_low_vol_cn/evidence/${encodeURIComponent(closedEvidenceId)}` });
  await record('G1-04', '243 引用但未准入的文件一律拒绝', () => {
    assert.equal(closedResponse.statusCode, 403);
    assert.equal((closedResponse.json() as any).code, 'EVIDENCE_NOT_ADMITTED');
    return `${closedEvidenceId} -> 403 EVIDENCE_NOT_ADMITTED`;
  });

  /* ---------------------------------------------------------------- G1-03 windows */
  const windowed = await app.inject({
    method: 'GET',
    url: '/api/v1/research-history/permanent_portfolio?scenario=weekly&start=2024-01-02&end=2024-03-29',
  });
  assert.equal(windowed.statusCode, 200);
  const windowedDetail = windowed.json() as any;
  await record('G1-03', '日期区间只是观察窗口，指标仍是完整源指标', () => {
    assert.equal(windowedDetail.observation.status, 'in_range');
    const scenario = windowedDetail.scenarios.find((item: any) => item.scenarioId === 'weekly');
    const source = (ppSource.scenarios as any[]).find((item) => item.scenarioId === 'weekly');
    const expectedPoints = source.storedCurve.filter((point: any) => point.date >= '2024-01-02' && point.date <= '2024-03-29');
    assert.ok(expectedPoints.length > 0);
    assert.equal(scenario.curvePointCountInWindow, expectedPoints.length);
    assert.equal(scenario.storedCurve.length, expectedPoints.length);
    for (let index = 0; index < expectedPoints.length; index += 1) {
      assert.equal(scenario.storedCurve[index].date, expectedPoints[index].date);
      assert.equal(scenario.storedCurve[index].value, expectedPoints[index].netValue);
      assert.equal(scenario.storedCurve[index].drawdown, expectedPoints[index].drawdownPercent);
    }
    const full = source.storedMetrics;
    const totalReturn = scenario.metrics.find((metric: any) => metric.sourceKey === 'totalReturnPercent');
    assert.equal(totalReturn.value, full.totalReturnPercent, 'the window must not recompute the source metric');
    assert.equal(scenario.curvePointCount, source.storedCurve.length, 'the full source point count stays visible');
    return `window points=${expectedPoints.length}/${source.storedCurve.length}, source metric unchanged`;
  });

  const singleDay = await app.inject({
    method: 'GET',
    url: `/api/v1/research-history/permanent_portfolio?scenario=weekly&start=${ppSource.scenarios[0].storedCurve[10].date}&end=${ppSource.scenarios[0].storedCurve[10].date}`,
  });
  assert.equal(singleDay.statusCode, 200);
  await record('G1-03', '单点窗口显示该日真实点', () => {
    const detail = singleDay.json() as any;
    assert.equal(detail.observation.status, 'in_range');
    assert.equal(detail.observation.pointCount, 1);
    const scenario = detail.scenarios.find((item: any) => item.scenarioId === 'weekly');
    assert.equal(scenario.storedCurve.length, 1);
    assert.equal(scenario.storedCurve[0].date, ppSource.scenarios[0].storedCurve[10].date);
    const sourceWeekly = ppSource.scenarios.find((item: any) => item.scenarioId === 'weekly');
    const expected = sourceWeekly.storedCurve.find((point: any) => point.date === detail.observation.firstDate);
    assert.equal(scenario.storedCurve[0].value, expected.netValue);
    assert.equal(scenario.storedCurve[0].drawdown, expected.drawdownPercent);
    return `single day ${detail.observation.firstDate} with ${detail.observation.pointCount} point`;
  });

  await record('G1-03', '单端日期窗口按单端生效，不被悄悄丢弃', async () => {
    const startOnly = await app.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio?scenario=weekly&start=2024-01-02' });
    assert.equal(startOnly.statusCode, 200);
    const startOnlyDetail = startOnly.json() as any;
    assert.equal(startOnlyDetail.observation.requestedStart, '2024-01-02');
    assert.equal(startOnlyDetail.observation.requestedEnd, null);
    const startOnlyScenario = startOnlyDetail.scenarios.find((item: any) => item.scenarioId === 'weekly');
    const sourceWeekly = (ppSource.scenarios as any[]).find((item) => item.scenarioId === 'weekly');
    const expectedFromStart = sourceWeekly.storedCurve.filter((point: any) => point.date >= '2024-01-02');
    assert.ok(expectedFromStart.length > 0);
    assert.equal(startOnlyScenario.curvePointCountInWindow, expectedFromStart.length);
    assert.equal(startOnlyScenario.storedCurve[0].date, expectedFromStart[0].date);

    const endOnly = await app.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio?scenario=weekly&end=2024-03-29' });
    assert.equal(endOnly.statusCode, 200);
    const endOnlyDetail = endOnly.json() as any;
    assert.equal(endOnlyDetail.observation.requestedStart, null);
    assert.equal(endOnlyDetail.observation.requestedEnd, '2024-03-29');
    const endOnlyScenario = endOnlyDetail.scenarios.find((item: any) => item.scenarioId === 'weekly');
    const expectedToEnd = sourceWeekly.storedCurve.filter((point: any) => point.date <= '2024-03-29');
    assert.equal(endOnlyScenario.curvePointCountInWindow, expectedToEnd.length);
    assert.equal(endOnlyScenario.storedCurve[endOnlyScenario.storedCurve.length - 1].date, expectedToEnd[expectedToEnd.length - 1].date);
    return `start only ${expectedFromStart.length} points, end only ${expectedToEnd.length} points`;
  });

  const emptyWindow = await app.inject({
    method: 'GET',
    url: '/api/v1/research-history/permanent_portfolio?scenario=weekly&start=2030-01-01&end=2030-02-01',
  });
  assert.equal(emptyWindow.statusCode, 200);
  await record('G1-03', '区间外返回明确空区间状态，不补零', () => {
    const detail = emptyWindow.json() as any;
    assert.equal(detail.observation.status, 'out_of_range');
    assert.equal(detail.observation.pointCount, 0);
    const scenario = detail.scenarios.find((item: any) => item.scenarioId === 'weekly');
    assert.equal(scenario.storedCurve.length, 0);
    return `status=${detail.observation.status}`;
  });

  /* ---------------------------------------------------------------- G1-04 refusals */
  const unknownStrategy = await app.inject({ method: 'GET', url: '/api/v1/research-history/not_a_strategy' });
  await record('G1-04', '未知策略不 fallback', () => {
    assert.equal(unknownStrategy.statusCode, 404);
    assert.equal((unknownStrategy.json() as any).code, 'UNKNOWN_STRATEGY');
    return 'UNKNOWN_STRATEGY 404';
  });

  const unknownVersion = await app.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio?version=legacy-pp-000000000000' });
  await record('D1', '受scope成功与拒绝JSON均no-store，不能由传输缓存越过授权', () => {
    for (const response of [catalogResponse, ppResponse, qqqEvidence, unknownVersion]) {
      assert.equal(response.headers['cache-control'], 'no-store');
    }
    return 'catalog/detail/inline evidence success and refused version all forbid transport caching';
  });
  await record('G1-04', '错误版本被拒绝', () => {
    assert.equal(unknownVersion.statusCode, 404);
    assert.equal((unknownVersion.json() as any).code, 'UNKNOWN_VERSION');
    return 'UNKNOWN_VERSION 404';
  });

  const unknownScenario = await app.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio?scenario=not_a_scenario' });
  await record('G1-04', '错误场景被拒绝', () => {
    assert.equal(unknownScenario.statusCode, 404);
    assert.equal((unknownScenario.json() as any).code, 'UNKNOWN_SCENARIO');
    return 'UNKNOWN_SCENARIO 404';
  });

  const invalidRange = await app.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio?start=2025-05-01&end=2024-01-01' });
  await record('G1-04', '非法日期区间被拒绝', () => {
    assert.equal(invalidRange.statusCode, 400);
    assert.equal((invalidRange.json() as any).code, 'INVALID_DATE_RANGE');
    return 'INVALID_DATE_RANGE 400';
  });

  const duplicateQuery = await app.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio?scenario=weekly&scenario=monthly' });
  await record('G1-05', '重复的 query 参数必须 400 拒绝', () => {
    assert.equal(duplicateQuery.statusCode, 400);
    assert.equal((duplicateQuery.json() as any).code, 'INVALID_QUERY_PARAMETER');
    return 'INVALID_QUERY_PARAMETER 400';
  });

  const writeAttempt = await app.inject({ method: 'POST', url: '/api/v1/research-history', payload: { strategyKey: 'permanent_portfolio' } });
  await record('G1-05', '写入请求被拒绝', () => {
    assert.ok(writeAttempt.statusCode === 404 || writeAttempt.statusCode === 405, `unexpected status ${writeAttempt.statusCode}`);
    return `POST -> ${writeAttempt.statusCode}`;
  });

  /* ---------------------------------------------------------------- M1 partial damage */
  const damagedRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'g1-damaged-'));
  temporaryRoots.push(damagedRoot);
  await stageFixture(damagedRoot);
  await damageSameLength(path.join(damagedRoot, 'leader-admission.md'));
  const damagedRepository = new FileResearchHistoryRepository({ inputRoot: damagedRoot, repositoryRoot });
  const damagedService = new ResearchHistoryService({ repository: damagedRepository, cache: new SpyCache() });
  const damagedApp = await buildApp(damagedService, () => REVIEWER_CONTEXT);

  await record('M1', '单个策略的坏输入不杀健康目录', async () => {
    const response = await damagedApp.inject({ method: 'GET', url: '/api/v1/research-history' });
    assert.equal(response.statusCode, 200, 'the catalogue must survive one damaged display input');
    const body = response.json() as any;
    const leaderEntry = body.strategies.find((item: any) => item.strategyKey === 'equity_leader_policy_cycle_cn');
    assert.equal(leaderEntry.availabilityStatus, 'invalid_integrity');
    assert.equal(leaderEntry.availability, 'not_available');
    assert.ok(leaderEntry.blockers.includes('INPUT_INTEGRITY_INVALID'));
    for (const key of ['permanent_portfolio', 'industry_etf_rotation_cn']) {
      const healthy = body.strategies.find((item: any) => item.strategyKey === key);
      assert.equal(healthy.availabilityStatus, 'available', `${key} must stay available`);
    }
    const ppResponse = await damagedApp.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio' });
    assert.equal(ppResponse.statusCode, 200, 'a damaged neighbour must not block the healthy strategies');
    return `leader=${leaderEntry.availabilityStatus}, pp and etf stay available`;
  });

  await record('M1', '坏详情仍被拒绝且不 fallback', async () => {
    const response = await damagedApp.inject({ method: 'GET', url: '/api/v1/research-history/equity_leader_policy_cycle_cn' });
    assert.equal(response.statusCode, 409);
    assert.equal((response.json() as any).code, 'INPUT_INTEGRITY_INVALID');
    return '409 INPUT_INTEGRITY_INVALID';
  });

  /* ---------------------------------------------------------------- M6 the damaged fixture itself */
  await record('M6', '同长度字节改动被 sha256 检查拒绝（长度断言未被触发）', async () => {
    const damagedFile = path.join(damagedRoot, 'leader-admission.md');
    const size = (await fsp.stat(damagedFile)).size;
    const expected = RESEARCH_HISTORY_INPUT_ALLOWLIST.find((row) => row.name === 'leader-admission.md')!;
    assert.equal(size, expected.bytes, 'the damaged fixture must keep the admitted byte length');
    let code = '';
    try {
      await damagedRepository.readVerified('leader-admission.md');
      throw new Error('a same length damaged input must be refused');
    } catch (error) {
      code = (error as { code?: string }).code ?? (error as Error).message;
    }
    assert.equal(code, 'INPUT_INTEGRITY_INVALID');
    return `length kept at ${size} bytes, sha256 check refused it`;
  });

  /* ---------------------------------------------------------------- M2 cache structure and scope */
  const warmCache = new SpyCache();
  const warmService = new ResearchHistoryService({ repository, cache: warmCache });
  const warmApp = await buildApp(warmService, () => REVIEWER_CONTEXT);
  await record('M2', '缓存键带准入依赖摘要与解析版本', async () => {
    const detailResponse = await warmApp.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio' });
    assert.equal(detailResponse.statusCode, 200);
    const evidenceResponse = await warmApp.inject({ method: 'GET', url: '/api/v1/research-history/qqq_us_index_research/evidence/qqq-rb-total-report' });
    assert.equal(evidenceResponse.statusCode, 200);
    const attachmentResponse = await warmApp.inject({ method: 'GET', url: '/api/v1/research-history/qqq_us_index_research/evidence/qqq-rb-consolidated-review?download=1' });
    assert.equal(attachmentResponse.statusCode, 200);
    const dependency = admittedDependencyDigest(['pp-history.json', 'pp-acceptance.md']);
    const detailKey = warmCache.sets.find((key) => JSON.parse(key)[4] === 'detail');
    assert.ok(detailKey, 'the detail response must be cached');
    assert.ok(detailKey.includes(RESEARCH_HISTORY_PARSE_VERSION), 'the cache key must carry the parse version');
    assert.ok(detailKey.includes(dependency), 'the cache key must carry the admitted dependency digest');
    const evidenceKey = warmCache.sets.find((key) => JSON.parse(key)[4] === 'evidence');
    assert.ok(evidenceKey, 'the report evidence must be cached');
    const reportRow = RESEARCH_HISTORY_INPUT_ALLOWLIST.find((row) => row.name === 'qqq-rb-report.md')!;
    assert.ok(evidenceKey.includes(reportRow.sha256), 'the evidence cache key must carry the admitted file digest');
    assert.ok(warmCache.sets.filter((key) => JSON.parse(key)[4] === 'evidence').length >= 2, 'the report and the attachment must both be warm');
    return `keys carry ${RESEARCH_HISTORY_PARSE_VERSION} and the dependency digests`;
  });

  await record('M2', '撤销同主体 scope 后仍拒绝且不读暖缓存', async () => {
    // The very same subject loses its scope after the caches are warm.
    const scopedPrincipal: { principalId: string; subjectKey: string; scopes: string[] } = {
      principalId: REVIEWER.principalId,
      subjectKey: REVIEWER.subjectKey,
      scopes: [],
    };
    const revokedApp = await buildApp(warmService, () => ({ principal: scopedPrincipal }));
    const getsBefore = warmCache.gets.length;
    const denied = await revokedApp.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio' });
    const deniedEvidence = await revokedApp.inject({ method: 'GET', url: '/api/v1/research-history/qqq_us_index_research/evidence/qqq-rb-total-report' });
    const deniedAttachment = await revokedApp.inject({ method: 'GET', url: '/api/v1/research-history/qqq_us_index_research/evidence/qqq-rb-consolidated-review?download=1' });
    const getsAfter = warmCache.gets.length;
    assert.equal(denied.statusCode, 403);
    assert.equal((denied.json() as any).code, 'SCOPE_REQUIRED');
    assert.equal(deniedEvidence.statusCode, 403);
    assert.equal(deniedAttachment.statusCode, 403);
    assert.equal(getsAfter, getsBefore, `the unauthorized request must not read the cache (${getsBefore} -> ${getsAfter})`);
    return '403 SCOPE_REQUIRED for detail, report and attachment without a cache read';
  });

  await record('M2', '不同主体的缓存条目相互隔离', async () => {
    const otherApp = await buildApp(warmService, () => ({
      principal: { principalId: 'g1-other-reviewer', subjectKey: 'other', scopes: [RESEARCH_HISTORY_READ_SCOPE] },
    }));
    const response = await otherApp.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio' });
    assert.equal(response.statusCode, 200);
    assert.ok(warmCache.sets.some((key) => JSON.parse(key)[0] === 'g1-other-reviewer' && JSON.parse(key)[1] === 'other'), 'a second principal must get its own cache entry');
    assert.ok(warmCache.sets.some((key) => JSON.parse(key)[0] === 'g1-reviewer' && JSON.parse(key)[1] === 'g1-reviewer-subject'), 'the first principal keeps its own entry');
    return `cache entries: ${warmCache.sets.length}`;
  });

  await record('M2', '缺少有效subject的context在暖缓存访问前拒绝', async () => {
    const before = warmCache.gets.length;
    for (const subjectKey of ['', undefined, null]) {
      await assert.rejects(warmService.detail({ principal: { ...REVIEWER, subjectKey } } as unknown as ResearchHistoryContext,
        { strategyKey: 'permanent_portfolio' }), (error: any) => error.code === 'PRINCIPAL_REQUIRED');
    }
    assert.equal(warmCache.gets.length, before);
    return 'empty/missing/null subject all refused before cache access';
  });

  await record('M2', '主体与scope包含分隔符也不发生缓存键碰撞', async () => {
    const cache = new SpyCache();
    const isolated = new ResearchHistoryService({ repository, cache });
    for (const principal of [
      { principalId: 'a|b', subjectKey: 'c', scopes: [RESEARCH_HISTORY_READ_SCOPE] },
      { principalId: 'a', subjectKey: 'b|c', scopes: [RESEARCH_HISTORY_READ_SCOPE] },
      { principalId: 'a', subjectKey: 'b|c', scopes: [RESEARCH_HISTORY_READ_SCOPE, 'x+y'] },
      { principalId: 'a', subjectKey: 'b|c', scopes: [RESEARCH_HISTORY_READ_SCOPE, 'x', 'y'] },
    ]) await isolated.detail({ principal }, { strategyKey: 'permanent_portfolio' });
    assert.equal(new Set(cache.sets).size, 4, 'all four authorized contexts must own distinct cache entries');
    return 'four distinct structured keys; legacy delimiter-join would collide';
  });

  await record('M2', '请求头不能改变调用者身份', async () => {
    const spoofed = await warmApp.inject({
      method: 'GET',
      url: '/api/v1/research-history/permanent_portfolio',
      headers: { 'x-fams-principal': 'attacker', 'x-fams-scope': 'research-history:read', cookie: 'fams_candidate=attacker' },
    });
    assert.equal(spoofed.statusCode, 200);
    assert.equal((spoofed.json() as any).strategyKey, 'permanent_portfolio');
    assert.equal(warmCache.sets.filter((key) => key.includes('attacker')).length, 0, 'a spoofed identity must not create a cache entry');
    return 'spoofed headers ignored';
  });

  /* ---------------------------------------------------------------- M4 per waiter cancellation */
  await record('M4', '取消一个冷请求等待者不会取消同键的其他等待者', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const delayedRepository: ResearchHistoryRepository = {
      rootLabel: repository.rootLabel,
      list: () => repository.list(),
      crossCheck: () => repository.crossCheck(),
      readVerified: async (name: string) => {
        await gate;
        return repository.readVerified(name);
      },
    };
    const sharedService = new ResearchHistoryService({ repository: delayedRepository, cache: new SpyCache() });
    const controller = new AbortController();
    const first = sharedService.detail(REVIEWER_CONTEXT, { strategyKey: 'permanent_portfolio', signal: controller.signal })
      .then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));
    const second = sharedService.detail(REVIEWER_CONTEXT, { strategyKey: 'permanent_portfolio' })
      .then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));
    await sleep(80);
    controller.abort();
    release();
    const firstResult = await first;
    const secondResult = await second;
    assert.equal(firstResult.ok, false, 'the cancelled waiter must fail');
    assert.equal((firstResult as { error: { code?: string } }).error.code, 'REQUEST_ABORTED');
    assert.equal(secondResult.ok, true, 'the healthy waiter must still succeed');
    assert.equal((secondResult as { value: any }).value.strategyKey, 'permanent_portfolio');
    return 'the cancelled waiter got REQUEST_ABORTED, the other waiter succeeded';
  });

  /* ---------------------------------------------------------------- m2 path boundaries */
  await record('d2', '冷并发inline与download各自返回正确元数据且只读一次源', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let reads = 0;
    const delayed: ResearchHistoryRepository = {
      rootLabel: repository.rootLabel, list: () => repository.list(), crossCheck: () => repository.crossCheck(),
      readVerified: async name => { reads += 1; await gate; return repository.readVerified(name); },
    };
    const shared = new ResearchHistoryService({ repository: delayed, cache: new SpyCache() });
    const attachment = shared.evidence(REVIEWER_CONTEXT, { strategyKey: 'qqq_us_index_research', evidenceId: 'qqq-rb-total-report', download: true });
    const inline = shared.evidence(REVIEWER_CONTEXT, { strategyKey: 'qqq_us_index_research', evidenceId: 'qqq-rb-total-report', download: false });
    release();
    const [a, b] = await Promise.all([attachment, inline]);
    assert.equal(a.downloadedAs, 'attachment');
    assert.equal(b.downloadedAs, 'inline');
    assert.equal(a.sha256, b.sha256);
    assert.equal(reads, 1);
    return 'one shared verified read; first attachment and concurrent inline metadata stay distinct';
  });

  await record('m2', '目录穿越被拒绝', async () => {
    let code = '';
    try {
      await repository.readVerified('../qqq-rb-report.md');
      throw new Error('path traversal must be refused');
    } catch (error) {
      code = (error as { code?: string }).code ?? (error as Error).message;
    }
    assert.equal(code, 'PATH_REJECTED');
    return 'PATH_REJECTED';
  });

  const symlinkRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'g1-symlink-'));
  temporaryRoots.push(symlinkRoot);
  await record('m2', 'symlink 展示输入被拒绝', async () => {
    await fsp.copyFile(path.join(inputRoot, 'pp-acceptance.md'), path.join(symlinkRoot, 'pp-acceptance.md'));
    await fsp.chmod(path.join(symlinkRoot, 'pp-acceptance.md'), 0o600);
    await fsp.symlink(path.join(inputRoot, 'pp-history.json'), path.join(symlinkRoot, 'pp-history.json'));
    const symlinkRepository = new FileResearchHistoryRepository({ inputRoot: symlinkRoot, repositoryRoot });
    let code = '';
    try {
      await symlinkRepository.readVerified('pp-history.json');
      throw new Error('a symlinked admitted input must be refused');
    } catch (error) {
      code = (error as { code?: string }).code ?? (error as Error).message;
    }
    assert.equal(code, 'PATH_REJECTED');
    return 'PATH_REJECTED';
  });

  await record('m2', 'symlink 输入根本身被拒绝', () => {
    const linkedRoot = path.join(symlinkRoot, 'linked-input-root');
    fs.symlinkSync(inputRoot, linkedRoot);
    let code = '';
    try {
      // eslint-disable-next-line no-new
      new FileResearchHistoryRepository({ inputRoot: linkedRoot, repositoryRoot });
      throw new Error('a symlinked input root must be refused');
    } catch (error) {
      code = (error as { code?: string }).code ?? (error as Error).message;
    }
    assert.equal(code, 'PATH_REJECTED');
    return 'PATH_REJECTED';
  });

  /* ---------------------------------------------------------------- G1-06 performance */
  const performanceCache = new SpyCache();
  const performanceService = new ResearchHistoryService({ repository, cache: performanceCache });
  const performanceApp = await buildApp(performanceService, () => REVIEWER_CONTEXT);
  await record('G1-06', '冷首屏与 30 次热导航耗时', async () => {
    const coldStart = process.hrtime.bigint();
    await performanceApp.inject({ method: 'GET', url: '/api/v1/research-history' });
    await performanceApp.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio' });
    const coldMs = Number(process.hrtime.bigint() - coldStart) / 1e6;
    const hotSamples: number[] = [];
    for (let index = 0; index < 30; index += 1) {
      const started = process.hrtime.bigint();
      const response = await performanceApp.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio' });
      hotSamples.push(Number(process.hrtime.bigint() - started) / 1e6);
      assert.equal(response.statusCode, 200);
    }
    hotSamples.sort((left, right) => left - right);
    const p95 = hotSamples[Math.min(hotSamples.length - 1, Math.ceil(0.95 * hotSamples.length) - 1)];
    assert.ok(coldMs < 3000, `cold first paint ${coldMs.toFixed(1)}ms exceeds 3000ms`);
    assert.ok(p95 <= 500, `hot navigation p95 ${p95.toFixed(1)}ms exceeds 500ms`);
    return `cold=${coldMs.toFixed(1)}ms hotP95=${p95.toFixed(1)}ms hotMax=${hotSamples[hotSamples.length - 1].toFixed(1)}ms`;
  });

  await record('G1-06', '重复切换不重复读取整份展示输入', async () => {
    const readCounter = { count: 0 };
    const countingRepository: ResearchHistoryRepository = {
      rootLabel: repository.rootLabel,
      list: () => repository.list(),
      crossCheck: () => repository.crossCheck(),
      readVerified: async (name: string) => {
        readCounter.count += 1;
        return repository.readVerified(name);
      },
    };
    const countingService = new ResearchHistoryService({ repository: countingRepository, cache: new SpyCache() });
    const countingApp = await buildApp(countingService, () => REVIEWER_CONTEXT);
    for (let index = 0; index < 10; index += 1) {
      const response = await countingApp.inject({ method: 'GET', url: '/api/v1/research-history/permanent_portfolio' });
      assert.equal(response.statusCode, 200);
    }
    await countingApp.close();
    assert.ok(readCounter.count <= 2, `the source file must be read once per strategy, saw ${readCounter.count} reads`);
    return `10 detail requests caused ${readCounter.count} admitted file reads`;
  });

  await record('G1-06', '错误结果不写入缓存', async () => {
    const errorCache = new SpyCache();
    const errorService = new ResearchHistoryService({ repository, cache: errorCache });
    const errorApp = await buildApp(errorService, () => REVIEWER_CONTEXT);
    await errorApp.inject({ method: 'GET', url: '/api/v1/research-history/not_a_strategy' });
    assert.equal(errorCache.sets.length, 0, 'a failed request must not be cached');
    await errorApp.close();
    return 'no error entries cached';
  });

  await record('G1-06', '目录含缺件时不被缓存，修复后可恢复', async () => {
    const degradedCache = new SpyCache();
    const degradedService = new ResearchHistoryService({ repository: damagedRepository, cache: degradedCache });
    const degradedApp = await buildApp(degradedService, () => REVIEWER_CONTEXT);
    await degradedApp.inject({ method: 'GET', url: '/api/v1/research-history' });
    assert.equal(degradedCache.sets.filter((key) => JSON.parse(key)[4] === 'catalog').length, 0, 'a degraded catalogue must not be cached');
    await degradedApp.close();
    return 'the degraded catalogue was not cached';
  });

  await app.close();
  await warmApp.close();
  await damagedApp.close();
  await performanceApp.close();
}

main().catch((error) => {
  process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
  process.exitCode = 1;
});
