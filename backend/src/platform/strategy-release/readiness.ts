import { permissionBoundary, type ReadDTO, type SealedResult, type TrustedAnchor } from './contracts.js';

export function buildReadDTO(result: SealedResult, anchor: TrustedAnchor): ReadDTO {
  const blockers = ['P1_READ_ONLY_SCOPE'];
  if (!['independently_supported', 'operational_shadow'].includes(result.researchConclusion)) blockers.push('RESEARCH_NOT_QUALIFIED');
  if (result.qualificationValidUntil === null) blockers.push('QUALIFICATION_NOT_ATTESTED');
  else if (Date.parse(result.qualificationValidUntil) <= Date.parse(anchor.evaluationAt)) blockers.push('QUALIFICATION_EXPIRED');
  return {
    schemaVersion: 'fams.p1.read-result.v1',
    programId: result.programId, strategyKey: result.strategyKey, releaseId: result.releaseId, runId: result.runId,
    manifestSha256: anchor.manifestSha256, sourceManifestSha256: anchor.sourceManifestSha256,
    acceptanceReceiptSha256: anchor.acceptanceReceiptSha256, dataAsOf: result.dataAsOf,
    researchConclusion: result.researchConclusion, qualificationValidUntil: result.qualificationValidUntil,
    qualificationEvaluatedAt: anchor.evaluationAt, summary: result.summary,
    limitations: [...result.limitations], evidenceRefs: [...result.evidenceRefs], consumptionMode: 'read_only',
    ...permissionBoundary(), blockers: blockers.sort(),
  };
}
