import { MaintenanceError, type MaintenanceVersion, type MaintenanceVersionId } from './contracts.js';

export const FROZEN_MAINTENANCE_CATALOG: readonly MaintenanceVersion[] = Object.freeze([
  {
    versionId: 'U2', role: 'primary research baseline', lifecycle: 'research_baseline', eligibility: 'production_ineligible',
    artifactPath: 'DLV3-STAGE14-R1-CODEX-20261028T122003Z/evidence/results.json',
    artifactSha256: 'f0cca745f75f142b96c1582bd51079fa3edbbbf869110543c87f6fdd2724839c',
    metrics: { annualizedReturn: 0.09511881586727844, sharpe: 1.191430289008233, sortino: 1.8386258170503365, calmar: 1.4387221967837902, maxDrawdown: 0.06611339984877762 },
    failedGates: ['S14-G04_REVERSE_STRESS', 'S14-G09_CAPITAL_AND_TURNOVER_EFFICIENCY'],
    interpretation: 'Useful immutable historical research baseline; not production approved.',
  },
  {
    versionId: 'V3', role: 'descriptive risk/efficiency comparator', lifecycle: 'descriptive_comparator', eligibility: 'production_ineligible',
    artifactPath: 'DLV3-STAGE15-R1-CODEX-20261028T132433Z/evidence/results.json',
    artifactSha256: '991629f1000d0645696f88cb14a92f843dd3075f45c59e067dfca0a8b062f360',
    metrics: { annualizedReturn: 0.0856242616187255, sharpe: 1.1812242610346786, sortino: 1.8153559366089294, calmar: 1.5353923718324163, maxDrawdown: 0.05576702293794589 },
    failedGates: ['S15-G01_RETURN', 'S15-G06_START_SENSITIVITY'],
    interpretation: 'Descriptive comparison only; never promotable.',
  },
  {
    versionId: 'X2', role: 'historical qualification parent', lifecycle: 'descriptive_comparator', eligibility: 'production_ineligible',
    artifactPath: 'DLV3-STAGE16-R1-CODEX-20261028T151500Z/evidence/results.json',
    artifactSha256: '14b488cc43e14056b0b137ed365a1e8beae6746d8246909e4d52122af5520203',
    metrics: { annualizedReturn: 0.09728182362946391, sharpe: 1.4930525471820648, sortino: 2.468516888833685, calmar: 1.763284586806929, maxDrawdown: 0.055170801331410835 },
    failedGates: ['S16-G10_MULTIPLE_TESTING'],
    interpretation: 'Strong development-sample evidence; not a release and not production approved.',
  },
  {
    versionId: 'X2Q', role: 'retired independent qualification challenger', lifecycle: 'retired_qualification', eligibility: 'production_ineligible',
    artifactPath: 'DLV3-STAGE17A-C0-20261029T025142Z/evidence/qualification-result.json',
    artifactSha256: '672c578e830d832a93245757088d7e3bd6dd69b80fedff4982e1aff30f549bf5',
    metrics: { annualizedReturn: 0.07218275791490147, sharpe: 0.6010098488729899, sortino: 0.8405430278275439, calmar: 0.2977328031610742, maxDrawdown: 0.24244140097606381 },
    failedGates: ['Q17A-02_DATA_COMPLETENESS', 'Q17A-05_ECONOMICS', 'Q17A-06_START_SENSITIVITY'],
    interpretation: 'Retired after independent 2010-2017 qualification; cannot be active or promotable.',
  },
]);

export type ObservedArtifactHashes = Record<MaintenanceVersionId, string>;

export function buildMaintenanceCatalog(observed: ObservedArtifactHashes): MaintenanceVersion[] {
  const exact = Object.keys(observed).sort().join(',');
  if (exact !== ['U2', 'V3', 'X2', 'X2Q'].sort().join(',')) throw new MaintenanceError('MAINTENANCE_EXACT_SET_MISMATCH', 'observed artifact identity set is not exact');
  return FROZEN_MAINTENANCE_CATALOG.map((version) => {
    if (observed[version.versionId] !== version.artifactSha256) throw new MaintenanceError('MAINTENANCE_ARTIFACT_HASH_DRIFT', `${version.versionId} artifact identity drift`);
    return structuredClone(version);
  });
}

