/**
 * ELG-BTUX-E0 — the provenance manifest.
 *
 * The frozen campaign contract requires five provenance dimensions for every fact class:
 * the SOURCE, the OBSERVATION TIME, the EFFECTIVE TIME, the PARSER VERSION and the
 * RAW-RESPONSE HASH.
 *
 * Each dimension of each data class is reported as RESOLVED (with the value that was
 * observed or bound) or as an explicit `BLOCKED_EXTERNAL` (with the reason). Nothing is
 * invented and nothing is silently dropped.
 *
 * Two scopes are reported:
 *
 *   - `request_level`: the accepted acquisition ledger and the raw-response payloads it
 *     names. Every one of those payloads is present and is re-hashed here.
 *   - `fact_unit_level`: the accepted dataset members themselves.
 */

import { canonicalDigest } from './canonical.js';
import { ElgDatasetFacts } from './dataset.js';

/** The five required provenance dimensions. */
export const ELG_PROVENANCE_DIMENSIONS = Object.freeze([
  'source',
  'observation_time',
  'effective_time',
  'parser_version',
  'raw_response_hash',
] as const);

/** One required provenance dimension. */
export type ElgProvenanceDimension = (typeof ELG_PROVENANCE_DIMENSIONS)[number];

/** The status of a provenance dimension. */
export type ElgProvenanceStatus = 'RESOLVED' | 'BLOCKED_EXTERNAL';

/** The scope of a provenance row. */
export type ElgProvenanceScope = 'fact_unit_level' | 'request_level';

/** One provenance row. */
export interface ElgProvenanceRow {
  readonly dataClass: string;
  readonly dimension: ElgProvenanceDimension;
  readonly scope: ElgProvenanceScope;
  readonly status: ElgProvenanceStatus;
  readonly value: string | null;
  readonly reason: string;
}

/** One provenance blocker. */
export interface ElgProvenanceBlocker {
  readonly blockerId: string;
  readonly status: 'BLOCKED_EXTERNAL';
  readonly dimension: ElgProvenanceDimension;
  readonly dataClasses: readonly string[];
  readonly reason: string;
  readonly consequence: string;
  readonly substitutionRefused: string;
}

/** The provenance manifest. */
export interface ElgProvenanceManifest {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly dimensions: readonly string[];
  readonly dataClasses: readonly string[];
  readonly rows: readonly ElgProvenanceRow[];
  readonly requestLevel: {
    readonly scope: 'request_level';
    readonly ledgerPath: string;
    readonly ledgerSha256: string;
    readonly entryCount: number;
    readonly hosts: Readonly<Record<string, number>>;
    readonly firstStartedAt: string;
    readonly lastCompletedAt: string;
    readonly rawEvidenceFileCount: number;
    readonly rawEvidenceRecomputedCount: number;
    readonly rawResponseHashStatus: ElgProvenanceStatus;
  };
  readonly resolvedRowCount: number;
  readonly blockedRowCount: number;
  readonly blockers: readonly ElgProvenanceBlocker[];
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly declaration: string;
}

/** The data classes of the accepted dataset. */
export const ELG_PROVENANCE_DATA_CLASSES = Object.freeze([
  'price_series',
  'company_action',
  'calendar',
  'group_membership',
  'fee_versions',
  'rule_versions',
  'benchmark_p0',
  'fact_units',
] as const);

/** Build the provenance manifest from the observed accepted bytes. */
export function buildProvenanceManifest(input: {
  schemaVersion: string;
  strategyId: string;
  campaignId: string;
  dataset: ElgDatasetFacts;
  permissions: Readonly<Record<string, boolean>>;
}): ElgProvenanceManifest {
  const dataset = input.dataset;
  const providers = [...new Set(dataset.series.map((series) => series.provider))].sort();
  const transformIds = [...new Set(dataset.series.map((series) => series.transformId))].sort();
  const ledgerHosts = Object.keys(dataset.acquisition.hosts).sort();
  const acquisitionVersion = dataset.manifest.acquisitionVersion;
  const companyActionHosts = ledgerHosts.filter((host) => host.includes('eastmoney'));

  const rows: ElgProvenanceRow[] = [];
  const push = (
    dataClass: string,
    dimension: ElgProvenanceDimension,
    scope: ElgProvenanceScope,
    status: ElgProvenanceStatus,
    value: string | null,
    reason: string,
  ): void => {
    rows.push({ dataClass, dimension, scope, status, value, reason });
  };

  // ---- the request level ----------------------------------------------------------
  push(
    'acquisition_ledger',
    'source',
    'request_level',
    'RESOLVED',
    ledgerHosts.join(','),
    'every accepted acquisition request names its method, host and URL',
  );
  push(
    'acquisition_ledger',
    'observation_time',
    'request_level',
    'RESOLVED',
    `${dataset.acquisition.firstStartedAt}..${dataset.acquisition.lastCompletedAt}`,
    'every accepted request carries its start and completion time',
  );
  push(
    'acquisition_ledger',
    'effective_time',
    'request_level',
    'BLOCKED_EXTERNAL',
    null,
    'an acquisition request has no economic effective time; the effective time belongs to the fact it produced',
  );
  push(
    'acquisition_ledger',
    'parser_version',
    'request_level',
    'BLOCKED_EXTERNAL',
    null,
    'the accepted ledger names no parser version for a raw response',
  );
  push(
    'acquisition_ledger',
    'raw_response_hash',
    'request_level',
    dataset.acquisition.rawEvidenceMissing.length === 0 ? 'RESOLVED' : 'BLOCKED_EXTERNAL',
    dataset.acquisition.rawEvidenceMissing.length === 0
      ? `${dataset.acquisition.rawEvidenceRecomputedCount}/${dataset.acquisition.rawEvidenceFileCount} raw-response payloads re-hashed from the observed bytes`
      : null,
    dataset.acquisition.rawEvidenceMissing.length === 0
      ? 'every raw-response payload named by the accepted ledger is present and its digest was recomputed'
      : `these raw-response payloads are absent: ${dataset.acquisition.rawEvidenceMissing.slice(0, 5).join(',')}`,
  );

  // ---- the price series ------------------------------------------------------------
  push('price_series', 'source', 'fact_unit_level', 'RESOLVED', providers.join(','), 'every accepted price row names its provider');
  push(
    'price_series',
    'observation_time',
    'fact_unit_level',
    'BLOCKED_EXTERNAL',
    null,
    'an accepted price row carries no per-fact-unit observation time; the request times of the accepted ledger do not bind to a bar',
  );
  push('price_series', 'effective_time', 'fact_unit_level', 'RESOLVED', 'the bar date', 'the session date of the bar is its economic effective time');
  push('price_series', 'parser_version', 'fact_unit_level', 'RESOLVED', transformIds.join(','), 'the accepted series index declares the transform that produced every series');
  push(
    'price_series',
    'raw_response_hash',
    'fact_unit_level',
    'BLOCKED_EXTERNAL',
    null,
    'the per-bar raw-response payload named by the accepted row is absent from the accepted package; the row carries a declared payload digest that cannot be recomputed',
  );

  // ---- the company actions ---------------------------------------------------------
  push(
    'company_action',
    'source',
    'fact_unit_level',
    'RESOLVED',
    companyActionHosts.join(','),
    'the accepted acquisition ledger binds the company-action provider hosts',
  );
  push(
    'company_action',
    'observation_time',
    'fact_unit_level',
    'BLOCKED_EXTERNAL',
    null,
    'the accepted interval declares a request id that the accepted ledger does not bind, so no observation time is resolvable per interval',
  );
  push('company_action', 'effective_time', 'fact_unit_level', 'RESOLVED', 'the interval bounds and the event date', 'the accepted interval carries its effective interval and every event carries its event date');
  push('company_action', 'parser_version', 'fact_unit_level', 'RESOLVED', acquisitionVersion, 'the accepted dataset manifest declares the company-action acquisition version');
  push(
    'company_action',
    'raw_response_hash',
    'fact_unit_level',
    'RESOLVED',
    'the per-interval evidenceRefs digests',
    'every accepted company-action interval names its evidence reference digests',
  );

  // ---- the calendar ------------------------------------------------------------------
  push(
    'calendar',
    'source',
    'fact_unit_level',
    'RESOLVED',
    dataset.calendar.sourcePath,
    'the accepted calendar declares its upstream source path and digest; the upstream snapshot is not present in this workspace, so the identity is bound and not recomputed',
  );
  push('calendar', 'observation_time', 'fact_unit_level', 'BLOCKED_EXTERNAL', null, 'the accepted calendar carries no observation time per session');
  push('calendar', 'effective_time', 'fact_unit_level', 'RESOLVED', 'the session date', 'a session date is the effective time of a calendar fact');
  push('calendar', 'parser_version', 'fact_unit_level', 'BLOCKED_EXTERNAL', null, 'the accepted calendar declares no parser version for its source');
  push('calendar', 'raw_response_hash', 'fact_unit_level', 'BLOCKED_EXTERNAL', null, 'the accepted calendar declares no raw-response hash for its source');

  // ---- the group membership ------------------------------------------------------------
  push(
    'group_membership',
    'source',
    'fact_unit_level',
    'RESOLVED',
    dataset.membership.source,
    'the accepted membership names the universe authority it was frozen from',
  );
  push('group_membership', 'observation_time', 'fact_unit_level', 'BLOCKED_EXTERNAL', null, 'the accepted membership carries no observation time');
  push('group_membership', 'effective_time', 'fact_unit_level', 'RESOLVED', 'the accepted snapshot date', 'the membership is effective at the accepted snapshot date');
  push('group_membership', 'parser_version', 'fact_unit_level', 'BLOCKED_EXTERNAL', null, 'the accepted membership declares no parser version');
  push('group_membership', 'raw_response_hash', 'fact_unit_level', 'BLOCKED_EXTERNAL', null, 'the accepted membership declares no raw-response hash');

  // ---- the market rules ------------------------------------------------------------------
  for (const dataClass of ['fee_versions', 'rule_versions'] as const) {
    push(dataClass, 'source', 'fact_unit_level', 'RESOLVED', 'the accepted evidence dataset', 'the accepted dataset member is the source of record');
    push(dataClass, 'observation_time', 'fact_unit_level', 'BLOCKED_EXTERNAL', null, 'the accepted member carries no observation time');
    push(
      dataClass,
      'effective_time',
      'fact_unit_level',
      'RESOLVED',
      'the unknown interval bounds',
      'the accepted member declares the interval bounds its unknown state covers',
    );
    push(dataClass, 'parser_version', 'fact_unit_level', 'BLOCKED_EXTERNAL', null, 'the accepted member declares no parser version');
    push(dataClass, 'raw_response_hash', 'fact_unit_level', 'BLOCKED_EXTERNAL', null, 'the accepted member declares no raw-response hash');
  }

  // ---- the diagnostic benchmark -------------------------------------------------------------
  push(
    'benchmark_p0',
    'source',
    'fact_unit_level',
    'RESOLVED',
    `${dataset.benchmarkP0.provider} ${dataset.benchmarkP0.symbol}`,
    'every accepted benchmark row names its provider and symbol',
  );
  push('benchmark_p0', 'observation_time', 'fact_unit_level', 'BLOCKED_EXTERNAL', null, 'an accepted benchmark row carries no per-fact-unit observation time');
  push('benchmark_p0', 'effective_time', 'fact_unit_level', 'RESOLVED', 'the benchmark row date', 'the row date is the effective time of the benchmark fact');
  push('benchmark_p0', 'parser_version', 'fact_unit_level', 'RESOLVED', transformIds.join(','), 'the accepted series index declares the transform of the index the benchmark is derived from');
  push(
    'benchmark_p0',
    'raw_response_hash',
    'fact_unit_level',
    'BLOCKED_EXTERNAL',
    null,
    'the per-row raw-response payload named by the accepted benchmark row is absent from the accepted package',
  );

  // ---- the fact-unit set ----------------------------------------------------------------------
  push(
    'fact_units',
    'source',
    'fact_unit_level',
    'RESOLVED',
    'the accepted evidence dataset manifest',
    'the accepted dataset manifest enumerates every fact unit',
  );
  push('fact_units', 'observation_time', 'fact_unit_level', 'BLOCKED_EXTERNAL', null, 'an accepted fact unit carries no observation time');
  push('fact_units', 'effective_time', 'fact_unit_level', 'BLOCKED_EXTERNAL', null, 'an accepted fact unit carries no effective time of its own');
  push('fact_units', 'parser_version', 'fact_unit_level', 'RESOLVED', acquisitionVersion, 'the accepted dataset manifest declares the acquisition version of the fact-unit set');
  push(
    'fact_units',
    'raw_response_hash',
    'fact_unit_level',
    'BLOCKED_EXTERNAL',
    null,
    'an accepted fact unit names no raw-response payload of its own',
  );

  const resolvedRowCount = rows.filter((row) => row.status === 'RESOLVED').length;
  const blockedRowCount = rows.length - resolvedRowCount;

  const blockers: ElgProvenanceBlocker[] = [
    {
      blockerId: 'BLK-PROVENANCE-OBSERVATION-TIME',
      status: 'BLOCKED_EXTERNAL',
      dimension: 'observation_time',
      dataClasses: ['price_series', 'company_action', 'calendar', 'group_membership', 'fee_versions', 'rule_versions', 'benchmark_p0', 'fact_units'],
      reason: 'no accepted fact unit carries an observation time; the accepted acquisition ledger binds times to requests, not to facts',
      consequence:
        'E1 may not claim that a fact was observed at a known moment; the observation time of every fact unit stays unknown',
      substitutionRefused: 'a request time may not be attributed to a fact unit it does not bind',
    },
    {
      blockerId: 'BLK-PROVENANCE-RAW-RESPONSE',
      status: 'BLOCKED_EXTERNAL',
      dimension: 'raw_response_hash',
      dataClasses: ['price_series', 'benchmark_p0', 'fact_units', 'calendar', 'group_membership', 'fee_versions', 'rule_versions'],
      reason:
        'the per-fact-unit raw-response payloads are absent from the accepted package; only the request-level payloads are present and re-hashed',
      consequence: 'a fact unit may not be claimed to be backed by a recomputed raw-response hash',
      substitutionRefused: 'a declared payload digest may not be presented as a recomputed one',
    },
  ];

  return {
    schemaVersion: input.schemaVersion,
    strategyId: input.strategyId,
    campaignId: input.campaignId,
    dimensions: [...ELG_PROVENANCE_DIMENSIONS],
    dataClasses: [...ELG_PROVENANCE_DATA_CLASSES],
    rows,
    requestLevel: {
      scope: 'request_level',
      ledgerPath: 'evidence/acquisition-ledger.jsonl',
      ledgerSha256: dataset.acquisition.ledgerSha256,
      entryCount: dataset.acquisition.entryCount,
      hosts: dataset.acquisition.hosts,
      firstStartedAt: dataset.acquisition.firstStartedAt,
      lastCompletedAt: dataset.acquisition.lastCompletedAt,
      rawEvidenceFileCount: dataset.acquisition.rawEvidenceFileCount,
      rawEvidenceRecomputedCount: dataset.acquisition.rawEvidenceRecomputedCount,
      rawResponseHashStatus: dataset.acquisition.rawEvidenceMissing.length === 0 ? 'RESOLVED' : 'BLOCKED_EXTERNAL',
    },
    resolvedRowCount,
    blockedRowCount,
    blockers,
    permissions: input.permissions,
    declaration:
      'E0 reports the provenance of the accepted facts dimension by dimension. An unresolved dimension is declared, never filled with a guess.',
  };
}

/** The digest of the provenance manifest. */
export function provenanceDigest(manifest: ElgProvenanceManifest): string {
  return canonicalDigest(manifest);
}
