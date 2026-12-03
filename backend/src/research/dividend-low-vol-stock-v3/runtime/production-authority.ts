import { canonicalJson, sha256, Stage9aError, type ForwardFactSnapshotInput } from './contracts.js';

export const GATE9B_RELEASE_AUDIT_HASH = 'c4feebed2d5512942fce748f1bca7da5204846cb70a0b902879b9330cf42e689';
export const GATE9A_ACCEPTANCE_RECEIPT_SHA256 = '93bf1ee17dde25e739f030b91bed62f31dac2ace7c59266acb9d491ff91b6f33';
export const DEVELOPMENT_DATA_THROUGH = '2024-09-30';
export const FINAL_HOLDOUT_FROM = '2025-10-01';
export const FINAL_HOLDOUT_TO = '2026-09-30';

export interface ForwardSnapshotAuthorityRequest {
  userId: string;
  releaseAuditHash: string;
  instanceId: string;
  asOf: string;
}

export interface ForwardSnapshotAuthority {
  readonly authorityId: string;
  build(request: ForwardSnapshotAuthorityRequest): Promise<ForwardFactSnapshotInput>;
}

const REQUEST_KEYS = ['asOf', 'instanceId', 'releaseAuditHash', 'userId'] as const;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;
const HASH = /^[a-f0-9]{64}$/u;

export function parseForwardSnapshotAuthorityRequest(input: Record<string, unknown>): ForwardSnapshotAuthorityRequest {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Stage9aError('STAGE9B_REQUEST_EXACT_SET', 'production shadow request must be an object');
  const keys = Object.keys(input).sort();
  if (canonicalJson(keys) !== canonicalJson([...REQUEST_KEYS].sort())) {
    const forbidden = keys.filter((key) => !REQUEST_KEYS.includes(key as typeof REQUEST_KEYS[number]));
    const code = forbidden.some((key) => ['snapshot', 'facts', 'rawMarket', 'positions', 'provider'].includes(key))
      ? 'STAGE9B_CALLER_SNAPSHOT_FORBIDDEN'
      : 'STAGE9B_REQUEST_EXACT_SET';
    throw new Stage9aError(code, `production shadow request fields are not the frozen exact set: ${forbidden.join(',')}`);
  }
  if (typeof input['userId'] !== 'string' || typeof input['instanceId'] !== 'string' || typeof input['releaseAuditHash'] !== 'string' || typeof input['asOf'] !== 'string') {
    throw new Stage9aError('STAGE9B_REQUEST_TYPE_INVALID', 'userId, instanceId, releaseAuditHash, and asOf must be strings');
  }
  const value = input as unknown as ForwardSnapshotAuthorityRequest;
  if (!value.userId.trim() || !value.instanceId.trim()) throw new Stage9aError('STAGE9B_SCOPE_REQUIRED', 'userId and instanceId are required');
  if (value.userId.includes('*') || value.instanceId.includes('*')) throw new Stage9aError('STAGE9B_SCOPE_REQUIRED', 'wildcard scope is forbidden');
  if (!HASH.test(value.releaseAuditHash) || value.releaseAuditHash !== GATE9B_RELEASE_AUDIT_HASH) throw new Stage9aError('STAGE9B_UPSTREAM_MISMATCH', 'release audit hash is not the accepted Gate 9A release');
  if (!ISO.test(value.asOf) || !Number.isFinite(Date.parse(value.asOf))) throw new Stage9aError('STAGE9B_TIME_INVALID', 'asOf must be a real UTC ISO instant');
  return Object.freeze({ ...value, userId: value.userId.trim(), instanceId: value.instanceId.trim() });
}

export function assertGate9bDataBoundary(asOf: string, dataThrough: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(dataThrough) || !Number.isFinite(Date.parse(`${dataThrough}T00:00:00.000Z`))) throw new Stage9aError('STAGE9B_TIME_INVALID', 'dataThrough must be a real ISO date');
  const date = asOf.slice(0, 10);
  if (date >= FINAL_HOLDOUT_FROM && date <= FINAL_HOLDOUT_TO) throw new Stage9aError('STAGE9B_HOLDOUT_FORBIDDEN', 'the final hold-out remains unread');
  if (date > DEVELOPMENT_DATA_THROUGH || dataThrough > DEVELOPMENT_DATA_THROUGH) {
    throw new Stage9aError('STAGE9B_BLOCKED_DATA', 'current forward input is not authorized without crossing the final hold-out', { asOf, dataThrough, authorizedThrough: DEVELOPMENT_DATA_THROUGH });
  }
}

export class BlockedProductionForwardSnapshotAuthority implements ForwardSnapshotAuthority {
  readonly authorityId = 'dlv3-production-authority-blocked-until-current-data-is-authorized';
  async build(request: ForwardSnapshotAuthorityRequest): Promise<ForwardFactSnapshotInput> {
    const parsed = parseForwardSnapshotAuthorityRequest(request as unknown as Record<string, unknown>);
    assertGate9bDataBoundary(parsed.asOf, DEVELOPMENT_DATA_THROUGH);
    throw new Stage9aError('STAGE9B_BLOCKED_DATA', 'no production ForwardFactSnapshot source is authorized', { authorityId: this.authorityId });
  }
}

export interface SealedForwardSnapshotFixture {
  schemaVersion: 'dlv3.gate9b-sealed-forward-fixture.v1';
  dataThrough: string;
  sourceHash: string;
  request: ForwardSnapshotAuthorityRequest;
  snapshot: ForwardFactSnapshotInput;
}

export function sealForwardSnapshotFixture(input: Omit<SealedForwardSnapshotFixture, 'schemaVersion' | 'sourceHash'>): SealedForwardSnapshotFixture {
  const body = { schemaVersion: 'dlv3.gate9b-sealed-forward-fixture.v1' as const, dataThrough: input.dataThrough, request: input.request, snapshot: input.snapshot };
  return Object.freeze({ ...body, sourceHash: sha256(body) });
}

export class SealedFixtureForwardSnapshotAuthority implements ForwardSnapshotAuthority {
  readonly authorityId = 'dlv3-sealed-development-fixture';
  constructor(private readonly fixture: SealedForwardSnapshotFixture) {
    const { sourceHash, ...body } = fixture;
    if (sourceHash !== sha256(body)) throw new Stage9aError('STAGE9B_FIXTURE_HASH_DRIFT', 'sealed forward fixture hash does not match its bytes');
    if (fixture.snapshot.releaseAuditHash !== fixture.request.releaseAuditHash || fixture.snapshot.instanceId !== fixture.request.instanceId || fixture.snapshot.asOf !== fixture.request.asOf) {
      throw new Stage9aError('STAGE9B_FIXTURE_SCOPE_MISMATCH', 'sealed fixture snapshot identity does not match its request identity');
    }
  }
  async build(request: ForwardSnapshotAuthorityRequest): Promise<ForwardFactSnapshotInput> {
    const parsed = parseForwardSnapshotAuthorityRequest(request as unknown as Record<string, unknown>);
    assertGate9bDataBoundary(parsed.asOf, this.fixture.dataThrough);
    if (canonicalJson(parsed) !== canonicalJson(this.fixture.request)) throw new Stage9aError('STAGE9B_FIXTURE_SCOPE_MISMATCH', 'sealed fixture does not match the requested scope');
    return JSON.parse(canonicalJson(this.fixture.snapshot)) as ForwardFactSnapshotInput;
  }
}

export const configuredProductionForwardSnapshotAuthority = (): ForwardSnapshotAuthority => new BlockedProductionForwardSnapshotAuthority();
