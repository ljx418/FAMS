import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import {
  FROZEN_MAINTENANCE_CATALOG,
  MaintenanceError,
  buildAuditPacket,
  buildMaintenanceCatalog,
  evaluateObservation,
  type ObservationMetadata,
  type ObservedArtifactHashes,
  type MaintenanceVersionId,
} from '../../research/dividend-low-vol-stock-v3/maintenance/index.js';
import { acceptedP4DataRoot, acceptedStage7bRoot, sha256File } from './dividendLowVolV3EvidencePaths.js';

const BENCHMARK_SOURCES = {
  B0: { relativePath: 'bronze/benchmark/raw/H00300.json', sha256: 'bfa498def8fa352ee95f15c3977b948d946b5f7a8ec2d327df0fb5eb27611b56', label: 'B0 沪深300全收益', role: 'formal_total_return' },
  B1: { relativePath: 'bronze/benchmark/raw/H20269.json', sha256: '0b0d7bd02e3be3647e7d1fa85d12400ff3bbc60ca0a4daaa634fd24a85e71456', label: 'B1 红利低波全收益', role: 'formal_total_return' },
} as const;

const P0_SOURCES = [
  ['2018', '5ed3bcfe0fd962353471aaa2b0e36434eb4beda223afe1f7b7084c24725e0421'],
  ['2019', 'd0e62f464b5ca16c558c2b013804ec19dbb8cacb760870802cf0e353db8d55ba'],
  ['2020', 'ad4dd4cea2af2f5325dbb120589cf6bff3d73993119236ecb504d69bbf52c3be'],
  ['2021', '54d50b2484d9c8dd83bc7d9943a59230dc63c99063f373f7727dbaf4255ae13b'],
  ['2022', '04bac96532795850caa93ba78d39d9f92de5e9952ca2a9d8219898b98dd321b7'],
  ['2023', 'c1f506c146d1b975b8c30da5b5e4d71b7b6fcefb9d5eb1c8c625770766f2b896'],
  ['2024', 'd408512f311b7364b3df9f33ee48d517d2a5e65b5e02e4434448444f385cda97'],
] as const;

const checkedJson = <T>(path: string, expectedSha256: string): T => {
  if (sha256File(path) !== expectedSha256) throw new MaintenanceError('MAINTENANCE_SOURCE_HASH_DRIFT', `sealed evidence source drifted: ${basename(path)}`);
  return JSON.parse(readFileSync(path, 'utf8')) as T;
};

const isoDate = (value: string): string => /^\d{8}$/u.test(value)
  ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
  : value;

const compactMetrics = (value: unknown): Record<string, number | null> => {
  const metrics = (value ?? {}) as Record<string, unknown>;
  return Object.fromEntries(['totalReturn', 'cagr', 'annualizedVolatility', 'sharpe', 'sortino', 'maxDrawdown', 'calmar', 'averageCashWeight'].map((key) => {
    const observed = metrics[key];
    return [key, typeof observed === 'number' && Number.isFinite(observed) ? observed : null];
  }));
};

const requiredUser = (value: string): string => {
  const userId = value.trim();
  if (!userId) throw new MaintenanceError('MAINTENANCE_USER_SCOPE_REQUIRED', 'userId is required');
  return userId;
};

export class DividendLowVolV3MaintenanceService {
  constructor(private readonly scratchRoot: string) {}

  private observedHashes(): ObservedArtifactHashes {
    return Object.fromEntries(FROZEN_MAINTENANCE_CATALOG.map((version) => {
      const bytes = readFileSync(join(this.scratchRoot, version.artifactPath));
      return [version.versionId, createHash('sha256').update(bytes).digest('hex')];
    })) as unknown as ObservedArtifactHashes;
  }

  getCatalog(userIdInput: string): Record<string, unknown> {
    const userId = requiredUser(userIdInput);
    const catalog = buildMaintenanceCatalog(this.observedHashes());
    return {
      schemaVersion: 'dlv3.maintenance-catalog.v1',
      userId,
      status: 'research_evidence_only',
      catalog,
      capabilities: { production: false, scheduler: false, mcp: false, broker: false, orders: false, capital: false },
    };
  }

  getVersionEvidence(userIdInput: string, versionIdInput: string): Record<string, unknown> {
    const userId = requiredUser(userIdInput);
    const versionId = versionIdInput.trim() as MaintenanceVersionId;
    const catalog = buildMaintenanceCatalog(this.observedHashes());
    const version = catalog.find((row) => row.versionId === versionId);
    if (!version) throw new MaintenanceError('MAINTENANCE_UNKNOWN_VERSION', `unknown maintenance version: ${versionIdInput}`);
    if (versionId !== 'U2') throw new MaintenanceError('MAINTENANCE_EVIDENCE_UNAVAILABLE', `${versionId} has no unified evidence projection`);

    const result = JSON.parse(readFileSync(join(this.scratchRoot, version.artifactPath), 'utf8')) as Record<string, unknown>;
    const summaries = result['mainSummaries'] as Record<string, Record<string, unknown>> | undefined;
    const recordsByArm = result['mainRecords'] as Record<string, Array<Record<string, unknown>>> | undefined;
    const starts = result['startSensitivity'] as Record<string, Record<string, unknown>> | undefined;
    const gatesByArm = result['gates'] as Record<string, Array<Record<string, unknown>>> | undefined;
    const summary = summaries?.['U2'];
    const records = recordsByArm?.['U2'];
    const startSensitivity = starts?.['U2'];
    const gates = gatesByArm?.['U2'];
    if (!summary || !Array.isArray(records) || !startSensitivity || !Array.isArray(gates)) {
      throw new MaintenanceError('MAINTENANCE_EVIDENCE_SHAPE', 'the sealed U2 artifact has no complete unified evidence projection');
    }

    let peak = Number(records[0]?.['value']);
    if (!Number.isFinite(peak) || peak <= 0) throw new MaintenanceError('MAINTENANCE_EVIDENCE_SHAPE', 'the U2 value path has no positive initial value');
    const path = records.map((row) => {
      const value = Number(row['value']);
      if (!Number.isFinite(value) || value <= 0) throw new MaintenanceError('MAINTENANCE_EVIDENCE_SHAPE', 'the U2 value path contains an invalid value');
      peak = Math.max(peak, value);
      return {
        date: String(row['date']),
        value,
        cumulativeReturn: value / Number(records[0]?.['value']) - 1,
        drawdown: value / peak - 1,
        equityExposure: Number(row['equityExposure']),
        cashExposure: Number(row['cashExposure']),
        oneWayTurnover: Number(row['oneWayTurnover']),
        cost: Number(row['cost']),
        dividendCash: Number(row['dividendCash']),
      };
    });

    const p4Root = acceptedP4DataRoot();
    const desiredDates = path.map((row) => row.date);
    const benchmarkSeries: Array<{ id: string; label: string; role: string; proxyOnly: boolean; sourceSha256: string; points: Array<{ date: string; cumulativeReturn: number }> }> = Object.entries(BENCHMARK_SOURCES).map(([id, source]) => {
      const absolutePath = join(p4Root, source.relativePath);
      const payload = checkedJson<{ data: Array<{ tradeDate: string; close: number }> }>(absolutePath, source.sha256);
      const closeByDate = new Map(payload.data.map((row) => [isoDate(String(row.tradeDate)), Number(row.close)]));
      const closes = desiredDates.map((date) => closeByDate.get(date));
      if (closes.some((close) => !Number.isFinite(close)) || !Number.isFinite(closes[0])) {
        throw new MaintenanceError('MAINTENANCE_BENCHMARK_ALIGNMENT', `${id} does not cover the complete U2 path`);
      }
      const first = closes[0] as number;
      return {
        id,
        label: source.label,
        role: source.role,
        proxyOnly: false,
        sourceSha256: source.sha256,
        points: desiredDates.map((date, index) => ({ date, cumulativeReturn: (closes[index] as number) / first - 1 })),
      };
    });

    const p0CloseByDate = new Map<string, number>();
    const p0SourceHashes: string[] = [];
    for (const [year, sha256] of P0_SOURCES) {
      const absolutePath = join(p4Root, 'market/baostock_query_history_k_data_plus_raw/512890', year, 'payload.json');
      const payload = checkedJson<{ fields: string[]; rows: string[][] }>(absolutePath, sha256);
      const dateIndex = payload.fields.indexOf('date');
      const closeIndex = payload.fields.indexOf('close');
      if (dateIndex < 0 || closeIndex < 0) throw new MaintenanceError('MAINTENANCE_EVIDENCE_SHAPE', 'P0 source has no date/close fields');
      // Reproduce the accepted Gate 6 proxy path in integer fen; do not present higher precision
      // than the ledger/benchmark comparison that produced the sealed result.
      for (const row of payload.rows) p0CloseByDate.set(row[dateIndex] ?? '', Math.round(Number(row[closeIndex]) * 100));
      p0SourceHashes.push(sha256);
    }
    const p0Closes = desiredDates.map((date) => p0CloseByDate.get(date));
    if (p0Closes.some((close) => !Number.isFinite(close)) || !Number.isFinite(p0Closes[0])) {
      throw new MaintenanceError('MAINTENANCE_BENCHMARK_ALIGNMENT', 'P0 does not cover the complete U2 path');
    }
    const p0First = p0Closes[0] as number;
    benchmarkSeries.push({
      id: 'P0',
      label: 'P0 512890（仅代理）',
      role: 'proxy_only',
      proxyOnly: true,
      sourceSha256: createHash('sha256').update(p0SourceHashes.join('\n')).digest('hex'),
      points: desiredDates.map((date, index) => ({ date, cumulativeReturn: (p0Closes[index] as number) / p0First - 1 })),
    });

    let analytics: Record<string, unknown> | null = null;
    let analyticsWarning: string | null = null;
    try {
      const stage7bRoot = acceptedStage7bRoot();
      const stage7bStatus = JSON.parse(readFileSync(join(stage7bRoot, 'STATUS.json'), 'utf8')) as { runId: string; artifactGeneration: string };
      const generationRoot = join(stage7bRoot, 'studies', stage7bStatus.runId, stage7bStatus.artifactGeneration);
      const rollingArtifact = JSON.parse(readFileSync(join(generationRoot, 'rolling-metrics.json'), 'utf8')) as { rolling: Array<Record<string, unknown>> };
      const stressArtifact = JSON.parse(readFileSync(join(generationRoot, 'execution-stress.json'), 'utf8')) as { results: Array<Record<string, unknown>> };
      const regimeArtifact = JSON.parse(readFileSync(join(generationRoot, 'regime-stability.json'), 'utf8')) as { rule: string; dailyLabels: unknown[]; arms: unknown[] };
      const concentrationArtifact = JSON.parse(readFileSync(join(generationRoot, 'concentration-and-attribution.json'), 'utf8')) as { structures: Array<Record<string, unknown>>; pairedFullWindowBootstrap: unknown };
      const performanceArtifact = JSON.parse(readFileSync(join(generationRoot, 'performance.json'), 'utf8')) as Array<Record<string, unknown>>;

      analytics = {
      identity: { runId: stage7bStatus.runId, generation: stage7bStatus.artifactGeneration },
      rolling: rollingArtifact.rolling.map((row) => ({
        identity: row['identity'], family: row['family'], arm: row['arm'], status: row['status'], startDate: row['startDate'], endDate: row['endDate'], observations: row['observations'], metrics: compactMetrics(row['metrics']),
      })),
      stress: stressArtifact.results.map((row) => {
        const result = (row['result'] ?? {}) as Record<string, unknown>;
        const parameters = (row['parameters'] ?? {}) as Record<string, unknown>;
        return { identity: row['identity'], arm: row['arm'], status: row['status'], dimension: parameters['dimension'], value: parameters['value'], metrics: compactMetrics(result['metrics']) };
      }),
      regime: { rule: regimeArtifact.rule, dayCount: regimeArtifact.dailyLabels.length, arms: regimeArtifact.arms },
      concentration: {
        centers: performanceArtifact.map((row) => {
          const center = (row['center'] ?? {}) as Record<string, unknown>;
          return { arm: row['arm'], concentration: center['concentration'] };
        }),
        structures: concentrationArtifact.structures.map((row) => {
          const result = (row['result'] ?? {}) as Record<string, unknown>;
          const concentration = (result['concentration'] ?? {}) as Record<string, unknown>;
          return { identity: row['identity'], status: row['status'], arm: result['arm'], metrics: compactMetrics(result['metrics']), concentration: concentration['concentration'] ?? null };
        }),
        pairedFullWindowBootstrap: concentrationArtifact.pairedFullWindowBootstrap,
      },
      attribution: performanceArtifact.map((row) => {
        const center = (row['center'] ?? {}) as Record<string, unknown>;
        const concentration = (center['concentration'] ?? {}) as Record<string, unknown>;
        return { arm: row['arm'], symbolContributions: concentration['symbolContributions'] ?? [], industryContributions: concentration['industryContributions'] ?? [] };
      }),
      };
    } catch (error) {
      analyticsWarning = error instanceof Error ? error.message : String(error);
    }

    return {
      schemaVersion: 'dlv3.maintenance-version-evidence.v1',
      userId,
      version,
      status: 'research_evidence_only',
      resultStatus: String(result['status'] ?? ''),
      artifactSha256: version.artifactSha256,
      summary,
      path,
      benchmarkSeries,
      analytics,
      analyticsWarning,
      startSensitivity,
      gates,
      capabilities: { production: false, scheduler: false, mcp: false, broker: false, orders: false, capital: false },
    };
  }

  evaluate(userIdInput: string, observations: ObservationMetadata[]): Record<string, unknown> {
    const userId = requiredUser(userIdInput);
    if (!Array.isArray(observations) || observations.length !== FROZEN_MAINTENANCE_CATALOG.length) throw new MaintenanceError('MAINTENANCE_OBSERVATION_DENOMINATOR', 'one observation is required for every frozen version');
    const ids = observations.map((row) => row?.versionId).sort();
    if (new Set(ids).size !== 4 || ids.join(',') !== ['U2', 'V3', 'X2', 'X2Q'].sort().join(',')) throw new MaintenanceError('MAINTENANCE_OBSERVATION_DENOMINATOR', 'observation version set must be exact');
    const catalog = buildMaintenanceCatalog(this.observedHashes());
    const health = observations.map(evaluateObservation);
    return { userId, ...buildAuditPacket(catalog, health) };
  }
}

let singleton: DividendLowVolV3MaintenanceService | undefined;

export function configuredDividendLowVolV3MaintenanceService(): DividendLowVolV3MaintenanceService {
  if (singleton) return singleton;
  const configured = process.env['DLV3_MAINTENANCE_EVIDENCE_ROOT'];
  const workspaceRoot = basename(process.cwd()) === 'backend' ? resolve(process.cwd(), '..') : process.cwd();
  const scratchRoot = configured
    ? resolve(configured)
    : resolve(workspaceRoot, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch');
  singleton = new DividendLowVolV3MaintenanceService(scratchRoot);
  return singleton;
}

