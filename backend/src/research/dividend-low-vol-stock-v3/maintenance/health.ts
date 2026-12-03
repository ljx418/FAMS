import { FROZEN_MAINTENANCE_CATALOG } from './catalog.js';
import { MAINTENANCE_VERSION_IDS, MaintenanceError, type HealthDecision, type ObservationMetadata } from './contracts.js';

const EXACT_KEYS = ['artifactSha256', 'asOf', 'coverageComplete', 'dataBlocked', 'identityDrift', 'metricDiscrepancy', 'observedAt', 'versionId'].sort();
const DAY_MS = 86_400_000;

export function evaluateObservation(input: ObservationMetadata): HealthDecision {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new MaintenanceError('MAINTENANCE_OBSERVATION_INVALID', 'observation must be an object');
  if (Object.keys(input).sort().join(',') !== EXACT_KEYS.join(',')) throw new MaintenanceError('MAINTENANCE_OBSERVATION_EXACT_SET', 'observation fields are not exact');
  if (!MAINTENANCE_VERSION_IDS.includes(input.versionId)) throw new MaintenanceError('MAINTENANCE_UNKNOWN_VERSION', 'version is outside the closed catalog');
  for (const key of ['coverageComplete', 'identityDrift', 'metricDiscrepancy', 'dataBlocked'] as const) {
    if (typeof input[key] !== 'boolean') throw new MaintenanceError('MAINTENANCE_OBSERVATION_INVALID', `${key} must be boolean`);
  }
  const observedAt = Date.parse(input.observedAt);
  const asOf = Date.parse(input.asOf);
  if (!Number.isFinite(observedAt) || !Number.isFinite(asOf) || !input.observedAt.endsWith('Z') || !input.asOf.endsWith('Z')) throw new MaintenanceError('MAINTENANCE_TIME_INVALID', 'observation timestamps must be UTC instants');
  if (observedAt > asOf) throw new MaintenanceError('MAINTENANCE_TIME_ORDER', 'observedAt cannot be after asOf');
  const version = FROZEN_MAINTENANCE_CATALOG.find((entry) => entry.versionId === input.versionId)!;
  if (input.artifactSha256 !== version.artifactSha256) throw new MaintenanceError('MAINTENANCE_ARTIFACT_HASH_DRIFT', `${input.versionId} artifact identity drift`);
  if (version.lifecycle === 'retired_qualification') return { versionId: input.versionId, health: 'retired', humanReviewRequired: false, reasons: ['RETIRED_QUALIFICATION_TERMINAL'], observedAt: input.observedAt, asOf: input.asOf };
  if (input.dataBlocked || !input.coverageComplete) return { versionId: input.versionId, health: 'data_blocked', humanReviewRequired: true, reasons: [input.dataBlocked ? 'DATA_BLOCKED' : 'COVERAGE_INCOMPLETE'], observedAt: input.observedAt, asOf: input.asOf };
  const driftReasons = [input.identityDrift ? 'IDENTITY_DRIFT' : null, input.metricDiscrepancy ? 'METRIC_DISCREPANCY' : null].filter((value): value is string => value !== null);
  if (driftReasons.length) return { versionId: input.versionId, health: 'watch', humanReviewRequired: true, reasons: driftReasons, observedAt: input.observedAt, asOf: input.asOf };
  if (asOf - observedAt > 7 * DAY_MS) return { versionId: input.versionId, health: 'stale', humanReviewRequired: true, reasons: ['OBSERVATION_OLDER_THAN_SEVEN_DAYS'], observedAt: input.observedAt, asOf: input.asOf };
  return { versionId: input.versionId, health: 'healthy', humanReviewRequired: false, reasons: [], observedAt: input.observedAt, asOf: input.asOf };
}

