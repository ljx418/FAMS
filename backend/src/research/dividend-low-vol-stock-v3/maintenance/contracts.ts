export const MAINTENANCE_VERSION_IDS = ['U2', 'V3', 'X2', 'X2Q'] as const;
export type MaintenanceVersionId = typeof MAINTENANCE_VERSION_IDS[number];

export type MaintenanceLifecycle =
  | 'research_baseline'
  | 'descriptive_comparator'
  | 'retired_qualification';

export type MaintenanceEligibility = 'production_ineligible';
export type MaintenanceHealth = 'healthy' | 'watch' | 'stale' | 'data_blocked' | 'retired';

export interface FrozenMetricSet {
  annualizedReturn: number;
  sharpe: number;
  sortino: number;
  calmar: number;
  maxDrawdown: number;
}

export interface MaintenanceVersion {
  versionId: MaintenanceVersionId;
  role: string;
  lifecycle: MaintenanceLifecycle;
  eligibility: MaintenanceEligibility;
  artifactPath: string;
  artifactSha256: string;
  metrics: FrozenMetricSet;
  failedGates: string[];
  interpretation: string;
}

export interface ObservationMetadata {
  versionId: MaintenanceVersionId;
  artifactSha256: string;
  observedAt: string;
  asOf: string;
  coverageComplete: boolean;
  identityDrift: boolean;
  metricDiscrepancy: boolean;
  dataBlocked: boolean;
}

export interface HealthDecision {
  versionId: MaintenanceVersionId;
  health: MaintenanceHealth;
  humanReviewRequired: boolean;
  reasons: string[];
  observedAt: string;
  asOf: string;
}

export class MaintenanceError extends Error {
  constructor(public readonly code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'MaintenanceError';
  }
}

export const canonicalJson = (value: unknown): string => {
  const normalize = (entry: unknown): unknown => {
    if (Array.isArray(entry)) return entry.map(normalize);
    if (entry && typeof entry === 'object') {
      return Object.fromEntries(Object.entries(entry as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, normalize(child)]));
    }
    return entry;
  };
  return JSON.stringify(normalize(value));
};

