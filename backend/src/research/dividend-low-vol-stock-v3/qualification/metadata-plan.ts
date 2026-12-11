import { createHash } from 'node:crypto';

import { STAGE17A_INPUT_IDENTITIES, STAGE17A_WINDOW } from './contracts.js';

export interface MetadataRequestIdentity {
  readonly domain: string;
  readonly provider: string;
  readonly endpoint: string;
  readonly partitionKey: string;
  readonly query: Readonly<Record<string, string>>;
}

export interface Stage17aMetadataPlan {
  readonly schemaVersion: 'dlv3.stage17a-metadata-request-plan.v1';
  readonly stageId: 'DLV3-STAGE17A';
  readonly attempt: 'C0';
  readonly status: 'METADATA_REQUEST_PLAN_FROZEN_NO_VALUE_OPEN';
  readonly generatedAt: '2026-10-29T00:46:43Z';
  readonly window: typeof STAGE17A_WINDOW;
  readonly inputIdentities: typeof STAGE17A_INPUT_IDENTITIES;
  readonly requestPolicy: {
    readonly credentials: 'forbidden';
    readonly paidSources: 'forbidden';
    readonly concurrency: 1;
    readonly timeoutSeconds: 30;
    readonly maximumAttempts: 3;
    readonly deterministicBackoffSeconds: readonly [2, 5, 10];
  };
  readonly requests: readonly MetadataRequestIdentity[];
  readonly expectedRequestCount: number;
  readonly requestIdentitySetSha256: string;
  readonly counters: { readonly providerRequests: 0; readonly valueOpens: 0; readonly holdoutReads: 0 };
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

function monthAnchors(): string[] {
  const dates: string[] = [];
  for (let year = 2010; year <= 2017; year += 1) {
    for (let month = 1; month <= 12; month += 1) {
      const date = new Date(Date.UTC(year, month, 0));
      dates.push(date.toISOString().slice(0, 10));
    }
  }
  return dates;
}

export function buildStage17aMetadataPlan(): Stage17aMetadataPlan {
  const requests: MetadataRequestIdentity[] = [];
  for (let year = 2010; year <= 2017; year += 1) {
    requests.push({
      domain: 'exchange_calendar', provider: 'baostock_public_api', endpoint: 'query_trade_dates',
      partitionKey: `calendar|${year}`,
      query: { start_date: `${year}-01-01`, end_date: `${year}-12-31` },
    });
  }
  for (const date of monthAnchors()) {
    requests.push({
      domain: 'historical_csi300_membership', provider: 'baostock_public_api', endpoint: 'query_hs300_stocks',
      partitionKey: `membership|${date}`,
      query: { date },
    });
  }
  requests.push(
    {
      domain: 'benchmark_identity', provider: 'csindex_official_public', endpoint: 'index_detail',
      partitionKey: 'benchmark_identity|B0|H00300', query: { code: 'H00300', role: 'B0_TOTAL_RETURN' },
    },
    {
      domain: 'benchmark_identity', provider: 'csindex_official_public', endpoint: 'index_detail',
      partitionKey: 'benchmark_identity|B1|H20269', query: { code: 'H20269', role: 'B1_TOTAL_RETURN' },
    },
    {
      domain: 'provider_capability', provider: 'baostock_public_api', endpoint: 'query_history_k_data_plus',
      partitionKey: 'capability|raw_daily_market', query: { adjustflag: '3', frequency: 'd' },
    },
    {
      domain: 'provider_capability', provider: 'baostock_public_api', endpoint: 'query_profit_data+query_cash_flow_data',
      partitionKey: 'capability|pit_fundamentals', query: { cadence: 'quarterly' },
    },
    {
      domain: 'provider_capability', provider: 'baostock_public_api', endpoint: 'query_dividend_data',
      partitionKey: 'capability|company_actions', query: { cadence: 'yearly_event' },
    },
    {
      domain: 'provider_capability', provider: 'baostock_public_api', endpoint: 'query_stock_industry',
      partitionKey: 'capability|pit_industry', query: { historicalEffectiveDateRequired: 'true' },
    },
    {
      domain: 'provider_capability', provider: 'baostock_public_api', endpoint: 'query_stock_basic',
      partitionKey: 'capability|security_master', query: { listingHistoryRequired: 'true' },
    },
  );
  const sorted = [...requests].sort((left, right) => left.partitionKey.localeCompare(right.partitionKey));
  const identities = sorted.map((request) => request.partitionKey);
  return Object.freeze({
    schemaVersion: 'dlv3.stage17a-metadata-request-plan.v1',
    stageId: 'DLV3-STAGE17A', attempt: 'C0',
    status: 'METADATA_REQUEST_PLAN_FROZEN_NO_VALUE_OPEN',
    generatedAt: '2026-10-29T00:46:43Z',
    window: STAGE17A_WINDOW,
    inputIdentities: STAGE17A_INPUT_IDENTITIES,
    requestPolicy: Object.freeze({
      credentials: 'forbidden', paidSources: 'forbidden', concurrency: 1,
      timeoutSeconds: 30, maximumAttempts: 3,
      deterministicBackoffSeconds: Object.freeze([2, 5, 10] as const),
    }),
    requests: Object.freeze(sorted.map((request) => Object.freeze({ ...request, query: Object.freeze({ ...request.query }) }))),
    expectedRequestCount: sorted.length,
    requestIdentitySetSha256: sha(identities),
    counters: Object.freeze({ providerRequests: 0, valueOpens: 0, holdoutReads: 0 }),
  });
}

