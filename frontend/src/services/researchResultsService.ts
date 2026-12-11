/**
 * LEADER-RESULTS-UI-20261115 — the read-only wire client of the sealed results read model.
 *
 * The wire protocol is the frozen `contracts.ts` of the accepted API (1047). It is consumed
 * with `import type` only, so no backend runtime module, no database, no engine and no
 * provider can ever reach the browser bundle. The two runtime literals of this file are
 * checked against the frozen constants at compile time through the type-only module type.
 *
 * Rules that this file enforces and never relaxes:
 *
 *   - every request is a relative GET under the frozen prefix; there is no business API base,
 *     no business cache key and no persistent storage of any kind;
 *   - the very first response, the health probe, must carry the FROZEN identity of this stage
 *     and a read-only, all-false permission set; a consistently wrong identity is never
 *     accepted as a new trust root;
 *   - every later response must echo the complete requested scope, the complete requested
 *     filters and the complete requested evidence id, and must be consistent with the
 *     requested paging position;
 *   - a structured API error is surfaced with its own code, never silently degraded;
 *   - a null value stays null: it is never turned into 0 by this file;
 *   - an exact integer amount of fen is formatted with integer arithmetic only, so the last
 *     cent of every safe integer survives.
 */

import type {
  ResultsCatalogResponse,
  ResultsClassification,
  ResultsEvidence,
  ResultsEvidenceResponse,
  ResultsExact,
  ResultsGridResponse,
  ResultsHealthResponse,
  ResultsIdentity,
  ResultsInstrumentResponse,
  ResultsMode,
  ResultsProfileResponse,
  ResultsRowFilters,
  ResultsRowKind,
  ResultsRowsResponse,
  ResultsSessionResponse,
  ResultsStatus,
  ResultsUnit,
} from '../../../backend/src/research/equity-leader-grid-backtest/results-product/contracts';

/** The frozen contract module as a TYPE. It never becomes a runtime import. */
type FrozenContract = typeof import('../../../backend/src/research/equity-leader-grid-backtest/results-product/contracts');

/** The relative prefix of the read-only API. Compile-time checked against the frozen value. */
export const RESULTS_API_PREFIX: FrozenContract['RESULTS_PRODUCT_API_PREFIX'] = '/api/v1/research/equity-leader';

/** The wire schema version. Compile-time checked against the frozen value. */
export const RESULTS_SCHEMA_VERSION: FrozenContract['RESULTS_PRODUCT_SCHEMA_VERSION'] = 'leader.results-product.v1';

/** The maximum page size of every collection endpoint. */
export const RESULTS_MAX_LIMIT: FrozenContract['RESULTS_PRODUCT_MAX_LIMIT'] = 200;

/** The default page size of every collection endpoint. */
export const RESULTS_DEFAULT_LIMIT: FrozenContract['RESULTS_PRODUCT_DEFAULT_LIMIT'] = 50;

/** The closed row kinds of the rows endpoint. */
export const RESULTS_ROW_KINDS: readonly ResultsRowKind[] = Object.freeze([
  'orders',
  'attempts',
  'fills',
  'chains',
  'reservations',
  'actions',
  'events',
]);

/**
 * The frozen identity of this stage (1056).
 *
 * The health probe is compared against these exact values. A packet with a different digest is
 * refused, even when it is internally consistent.
 */
export const RESULTS_FROZEN_IDENTITY: ResultsIdentity = Object.freeze({
  contractSha256: 'd2d6fda74a67dbb37e09eff1dd7570c2fd848e869805d0f52abeeb77d254cdd3',
  schemaSha256: '89ee41ca3469ac835382197b94c8ed48077df69a533be2c84a339e83f79145bd',
  inputManifestSha256: 'a726bbb66db8148521badc55ef8dac0cbaf87d5283aa62e651c1d94a7d789140',
  packetManifestSha256: 'fb832a3b57b3f766670e8f4324b707b13d22b3b657d5298ad8cbbaaf7b02d3ca',
});

/** A refusal of the read-only API or of this client. */
export class ResultsServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ResultsServiceError';
  }
}

/** One requested scope of the read model. */
export interface ResultsScopeRequest {
  profileId: string;
  caseId: string;
  armId: string;
}

/** The optional filters of a rows or grid request. */
export interface ResultsRequestFilters {
  date?: string | null;
  symbol?: string | null;
  chainId?: string | null;
}

/** Build the query string of one request. Only non empty values are sent. */
function buildQuery(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined) continue;
    const text = String(value);
    if (text.length === 0) continue;
    search.set(key, text);
  }
  const query = search.toString();
  return query.length === 0 ? '' : `?${query}`;
}

/** The identity of one response, checked against the expected identity. */
function assertIdentity(payload: { identity?: ResultsIdentity | null }, expected: ResultsIdentity | null): void {
  if (payload.identity === null || payload.identity === undefined) {
    throw new ResultsServiceError('IDENTITY_MISSING', '响应没有携带封存包身份');
  }
  if (expected === null) return;
  const same =
    payload.identity.contractSha256 === expected.contractSha256 &&
    payload.identity.schemaSha256 === expected.schemaSha256 &&
    payload.identity.inputManifestSha256 === expected.inputManifestSha256 &&
    payload.identity.packetManifestSha256 === expected.packetManifestSha256;
  if (!same) {
    throw new ResultsServiceError('IDENTITY_MISMATCH', '响应的封存包身份与初始健康探测不一致，已拒绝使用该响应');
  }
}

/** The scope echo of one scoped response, checked against the request. */
function assertScope(payload: { scope?: { profileId: string; caseId: string; armId: string } }, scope: ResultsScopeRequest): void {
  const echo = payload.scope;
  if (echo === undefined) {
    throw new ResultsServiceError('SCOPE_MISSING', '响应没有回显请求范围');
  }
  if (echo.profileId !== scope.profileId || echo.caseId !== scope.caseId || echo.armId !== scope.armId) {
    throw new ResultsServiceError(
      'SCOPE_MISMATCH',
      `响应范围 ${echo.profileId}/${echo.caseId}/${echo.armId} 与请求范围 ${scope.profileId}/${scope.caseId}/${scope.armId} 不一致`,
    );
  }
}

/** The complete echo of one paging position. */
interface PageEcho {
  offset: number;
  limit: number;
  total: number;
  nextOffset: number | null;
  length: number;
}

/**
 * The paging contract of one collection response.
 *
 * The legal beyond end page (offset beyond the total, an empty body and no next page) is
 * accepted. A page that repeats itself, a next offset that does not advance, a length that
 * exceeds the requested limit and a total that contradicts the body are refused.
 */
function assertPage(echo: PageEcho, offset: number, limit: number): void {
  if (echo.offset !== offset) {
    throw new ResultsServiceError('PAGING_MISMATCH', `响应分页位置是 ${echo.offset}，与请求的 ${offset} 不一致`);
  }
  if (echo.limit !== limit) {
    throw new ResultsServiceError('PAGING_MISMATCH', `响应分页大小是 ${echo.limit}，与请求的 ${limit} 不一致`);
  }
  if (!Number.isSafeInteger(echo.total) || echo.total < 0) {
    throw new ResultsServiceError('PAGING_MISMATCH', '响应分母不是非负安全整数');
  }
  if (!Number.isSafeInteger(echo.length) || echo.length < 0 || echo.length > limit) {
    throw new ResultsServiceError('PAGING_MISMATCH', `响应条数 ${echo.length} 超出请求的分页大小 ${limit}`);
  }
  if (echo.nextOffset === null) {
    // A page without a next page must be the LAST page of the filtered collection. A
    // response that claims more rows than it returned is a silent truncation and is
    // refused; a legal page beyond the end (offset beyond the total, an empty body) is
    // accepted.
    if (offset + echo.length < echo.total) {
      throw new ResultsServiceError(
        'PAGING_TRUNCATED',
        `响应声称还有 ${echo.total - offset - echo.length} 行未返回，却给出了没有下一页的末页`,
      );
    }
    if (echo.length > 0 && offset + echo.length > echo.total) {
      throw new ResultsServiceError('PAGING_MISMATCH', '响应条数超过了分母');
    }
    return;
  }
  if (!Number.isSafeInteger(echo.nextOffset)) {
    throw new ResultsServiceError('PAGING_MISMATCH', '响应的下一页位置不是安全整数');
  }
  if (echo.nextOffset <= offset) {
    throw new ResultsServiceError('PAGING_NOT_ADVANCING', `响应的下一页位置 ${echo.nextOffset} 没有前进`);
  }
  if (echo.nextOffset !== offset + echo.length) {
    throw new ResultsServiceError('PAGING_MISMATCH', '响应的下一页位置与本页条数不一致');
  }
  if (echo.nextOffset >= echo.total) {
    throw new ResultsServiceError('PAGING_MISMATCH', '响应的下一页位置没有对应的剩余记录');
  }
}

/** The complete filter echo of a rows response. */
function assertRowFilters(echo: ResultsRowFilters, requested: ResultsRowFilters): void {
  if (echo.kind !== requested.kind) {
    throw new ResultsServiceError('FILTER_MISMATCH', `响应类型是 ${echo.kind}，与请求的 ${requested.kind} 不一致`);
  }
  if ((echo.date ?? null) !== (requested.date ?? null)) {
    throw new ResultsServiceError('FILTER_MISMATCH', `响应日期是 ${echo.date ?? '无'}，与请求的 ${requested.date ?? '无'} 不一致`);
  }
  if ((echo.symbol ?? null) !== (requested.symbol ?? null)) {
    throw new ResultsServiceError('FILTER_MISMATCH', `响应标的是 ${echo.symbol ?? '无'}，与请求的 ${requested.symbol ?? '无'} 不一致`);
  }
  if ((echo.chainId ?? null) !== (requested.chainId ?? null)) {
    throw new ResultsServiceError('FILTER_MISMATCH', `响应链是 ${echo.chainId ?? '无'}，与请求的 ${requested.chainId ?? '无'} 不一致`);
  }
}

/** The complete filter echo of a grid response. */
function assertGridFilters(
  echo: { date: string | null; symbol: string | null; chainId: string | null },
  requested: ResultsRequestFilters,
): void {
  if ((echo.date ?? null) !== (requested.date ?? null)) {
    throw new ResultsServiceError('FILTER_MISMATCH', `响应网格日期是 ${echo.date ?? '无'}，与请求的 ${requested.date ?? '无'} 不一致`);
  }
  if ((echo.symbol ?? null) !== (requested.symbol ?? null)) {
    throw new ResultsServiceError('FILTER_MISMATCH', `响应网格标的是 ${echo.symbol ?? '无'}，与请求的 ${requested.symbol ?? '无'} 不一致`);
  }
  if ((echo.chainId ?? null) !== (requested.chainId ?? null)) {
    throw new ResultsServiceError('FILTER_MISMATCH', `响应网格链是 ${echo.chainId ?? '无'}，与请求的 ${requested.chainId ?? '无'} 不一致`);
  }
}

/**
 * One GET against the read-only API.
 *
 * The response must be a JSON document of the frozen schema version. A structured API error is
 * raised with its own code. A transport failure is raised as `TRANSPORT_FAILED`; an aborted
 * request is raised as `ABORTED` so that the caller can ignore it without a stale selection.
 */
async function getJson<T extends { kind: string; schemaVersion: string }>(
  path: string,
  options: { signal: AbortSignal; expected: ResultsIdentity | null },
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${RESULTS_API_PREFIX}${path}`, {
      method: 'GET',
      signal: options.signal,
      credentials: 'omit',
      cache: 'no-store',
      headers: { accept: 'application/json' },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ResultsServiceError('ABORTED', '请求已被取消');
    }
    throw new ResultsServiceError('TRANSPORT_FAILED', `只读API请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ResultsServiceError('PAYLOAD_INVALID', '只读API返回的不是合法JSON');
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ResultsServiceError('PAYLOAD_INVALID', '只读API返回的JSON不是对象');
  }
  const body = payload as Record<string, unknown>;
  if (body.schemaVersion !== RESULTS_SCHEMA_VERSION) {
    throw new ResultsServiceError('SCHEMA_MISMATCH', `响应协议版本不是 ${RESULTS_SCHEMA_VERSION}`);
  }
  if (body.kind === 'error') {
    const error = body.error as { code?: string; message?: string } | undefined;
    throw new ResultsServiceError(error?.code ?? 'INTERNAL', error?.message ?? '只读API拒绝了该请求');
  }
  if (!response.ok) {
    throw new ResultsServiceError('HTTP_ERROR', `只读API返回了 HTTP ${response.status}`);
  }
  return payload as T;
}

/**
 * The health probe of the read-only API.
 *
 * It establishes the identity of every later response and it is compared against the FROZEN
 * identity of this stage. A read-only API that reports any permission is refused.
 */
export async function fetchHealth(signal: AbortSignal): Promise<ResultsHealthResponse> {
  const payload = await getJson<ResultsHealthResponse>('/health', { signal, expected: null });
  if (payload.kind !== 'health') {
    throw new ResultsServiceError('KIND_MISMATCH', '健康探测的响应类型不是 health');
  }
  const identity = payload.identity;
  if (identity === null || identity === undefined) {
    throw new ResultsServiceError('IDENTITY_MISSING', '健康探测没有携带封存包身份');
  }
  const frozen = RESULTS_FROZEN_IDENTITY;
  if (
    identity.contractSha256 !== frozen.contractSha256 ||
    identity.schemaSha256 !== frozen.schemaSha256 ||
    identity.inputManifestSha256 !== frozen.inputManifestSha256 ||
    identity.packetManifestSha256 !== frozen.packetManifestSha256
  ) {
    throw new ResultsServiceError(
      'IDENTITY_UNTRUSTED',
      '健康探测的封存身份与本阶段冻结身份不一致，已拒绝把它当作信任根',
    );
  }
  if (payload.onlyReadonly !== true) {
    throw new ResultsServiceError('READONLY_REFUSED', '接口没有声明只读，已拒绝使用');
  }
  const permissions = payload.permissions as unknown as Record<string, unknown>;
  const expectedKeys = ['productionDatabase', 'productionService', 'scheduler', 'mcp', 'orders', 'capital', 'deployment'];
  const actualKeys = Object.keys(permissions).sort();
  if (actualKeys.length !== expectedKeys.length || expectedKeys.some((key) => !actualKeys.includes(key))) {
    throw new ResultsServiceError(
      'PERMISSION_REFUSED',
      `接口声明的权限集合不完整（${actualKeys.length} 项），不能据此认定全部权限为否`,
    );
  }
  for (const [key, value] of Object.entries(permissions)) {
    if (value !== false) {
      throw new ResultsServiceError('PERMISSION_REFUSED', `接口声明了 ${key} 权限，已拒绝使用`);
    }
  }
  return payload;
}

/** The catalog of the whole sealed read model. */
export async function fetchCatalog(signal: AbortSignal, expected: ResultsIdentity | null): Promise<ResultsCatalogResponse> {
  const payload = await getJson<ResultsCatalogResponse>('/catalog', { signal, expected });
  if (payload.kind !== 'catalog') {
    throw new ResultsServiceError('KIND_MISMATCH', '目录的响应类型不是 catalog');
  }
  assertIdentity(payload, expected);
  return payload;
}

/** The selected case of one profile, with the overview of every arm of that case. */
export async function fetchProfile(
  profileId: string,
  caseId: string | null,
  signal: AbortSignal,
  expected: ResultsIdentity | null,
): Promise<ResultsProfileResponse> {
  const query = buildQuery({ caseId });
  const payload = await getJson<ResultsProfileResponse>(`/profiles/${encodeURIComponent(profileId)}${query}`, {
    signal,
    expected,
  });
  if (payload.kind !== 'profile') {
    throw new ResultsServiceError('KIND_MISMATCH', '分栏的响应类型不是 profile');
  }
  assertIdentity(payload, expected);
  if (payload.profile.profileId !== profileId) {
    throw new ResultsServiceError('SCOPE_MISMATCH', `分栏响应属于 ${payload.profile.profileId}，与请求的 ${profileId} 不一致`);
  }
  if (caseId !== null && payload.case.caseId !== caseId) {
    throw new ResultsServiceError('SCOPE_MISMATCH', `分栏响应属于样本 ${payload.case.caseId}，与请求的 ${caseId} 不一致`);
  }
  return payload;
}

/** One session of one arm. */
export async function fetchSession(
  scope: ResultsScopeRequest,
  date: string,
  signal: AbortSignal,
  expected: ResultsIdentity | null,
): Promise<ResultsSessionResponse> {
  const query = buildQuery({ caseId: scope.caseId, armId: scope.armId });
  const payload = await getJson<ResultsSessionResponse>(
    `/profiles/${encodeURIComponent(scope.profileId)}/sessions/${encodeURIComponent(date)}${query}`,
    { signal, expected },
  );
  if (payload.kind !== 'session') {
    throw new ResultsServiceError('KIND_MISMATCH', '交易日的响应类型不是 session');
  }
  assertIdentity(payload, expected);
  assertScope(payload, scope);
  if (payload.session.date !== date) {
    throw new ResultsServiceError('SCOPE_MISMATCH', `交易日响应属于 ${payload.session.date}，与请求的 ${date} 不一致`);
  }
  return payload;
}

/** One instrument of one arm, with its prices and its chain and grid counters. */
export async function fetchInstrument(
  scope: ResultsScopeRequest,
  symbol: string,
  signal: AbortSignal,
  expected: ResultsIdentity | null,
): Promise<ResultsInstrumentResponse> {
  const query = buildQuery({ caseId: scope.caseId, armId: scope.armId });
  const payload = await getJson<ResultsInstrumentResponse>(
    `/profiles/${encodeURIComponent(scope.profileId)}/instruments/${encodeURIComponent(symbol)}${query}`,
    { signal, expected },
  );
  if (payload.kind !== 'instrument') {
    throw new ResultsServiceError('KIND_MISMATCH', '标的的响应类型不是 instrument');
  }
  assertIdentity(payload, expected);
  assertScope(payload, scope);
  if (payload.instrument.symbol !== symbol) {
    throw new ResultsServiceError('SCOPE_MISMATCH', `标的响应属于 ${payload.instrument.symbol}，与请求的 ${symbol} 不一致`);
  }
  return payload;
}

/** One page of audit rows of one kind. */
export async function fetchRows(
  scope: ResultsScopeRequest,
  kind: ResultsRowKind,
  filters: ResultsRequestFilters,
  offset: number,
  limit: number,
  signal: AbortSignal,
  expected: ResultsIdentity | null,
): Promise<ResultsRowsResponse> {
  const requested: ResultsRowFilters = {
    kind,
    date: filters.date ?? null,
    symbol: filters.symbol ?? null,
    chainId: filters.chainId ?? null,
  };
  const query = buildQuery({
    caseId: scope.caseId,
    armId: scope.armId,
    kind,
    date: requested.date,
    symbol: requested.symbol,
    chainId: requested.chainId,
    offset,
    limit,
  });
  const payload = await getJson<ResultsRowsResponse>(`/profiles/${encodeURIComponent(scope.profileId)}/rows${query}`, {
    signal,
    expected,
  });
  if (payload.kind !== 'rows') {
    throw new ResultsServiceError('KIND_MISMATCH', '审计行的响应类型不是 rows');
  }
  assertIdentity(payload, expected);
  assertScope(payload, scope);
  assertRowFilters(payload.filters, requested);
  assertPage(
    { offset: payload.offset, limit: payload.limit, total: payload.total, nextOffset: payload.nextOffset, length: payload.rows.length },
    offset,
    limit,
  );
  return payload;
}

/** One page of grid layer occupancy. */
export async function fetchGrid(
  scope: ResultsScopeRequest,
  filters: ResultsRequestFilters,
  offset: number,
  limit: number,
  signal: AbortSignal,
  expected: ResultsIdentity | null,
): Promise<ResultsGridResponse> {
  const requested = {
    date: filters.date ?? null,
    symbol: filters.symbol ?? null,
    chainId: filters.chainId ?? null,
  };
  const query = buildQuery({
    caseId: scope.caseId,
    armId: scope.armId,
    date: requested.date,
    symbol: requested.symbol,
    chainId: requested.chainId,
    offset,
    limit,
  });
  const payload = await getJson<ResultsGridResponse>(`/profiles/${encodeURIComponent(scope.profileId)}/grid${query}`, {
    signal,
    expected,
  });
  if (payload.kind !== 'grid') {
    throw new ResultsServiceError('KIND_MISMATCH', '网格的响应类型不是 grid');
  }
  assertIdentity(payload, expected);
  assertScope(payload, scope);
  assertGridFilters(payload.filters, requested);
  assertPage(
    { offset: payload.offset, limit: payload.limit, total: payload.total, nextOffset: payload.nextOffset, length: payload.points.length },
    offset,
    limit,
  );
  return payload;
}

/** One page of the evidence of one case, or the single evidence of one id. */
export async function fetchEvidence(
  profileId: string,
  caseId: string,
  evidenceId: string | null,
  offset: number,
  limit: number,
  signal: AbortSignal,
  expected: ResultsIdentity | null,
): Promise<ResultsEvidenceResponse> {
  const query = buildQuery({ caseId, evidenceId, offset, limit });
  const payload = await getJson<ResultsEvidenceResponse>(`/profiles/${encodeURIComponent(profileId)}/evidence${query}`, {
    signal,
    expected,
  });
  if (payload.kind !== 'evidence') {
    throw new ResultsServiceError('KIND_MISMATCH', '证据的响应类型不是 evidence');
  }
  assertIdentity(payload, expected);
  if (payload.profileId !== profileId || payload.caseId !== caseId) {
    throw new ResultsServiceError('SCOPE_MISMATCH', '证据响应的分栏或样本与请求不一致');
  }
  if ((payload.evidenceId ?? null) !== evidenceId) {
    throw new ResultsServiceError(
      'EVIDENCE_MISMATCH',
      `证据响应是 ${payload.evidenceId ?? '全部'}，与请求的 ${evidenceId ?? '全部'} 不一致`,
    );
  }
  for (const entry of payload.evidence) {
    if (evidenceId !== null && entry.id !== evidenceId) {
      throw new ResultsServiceError('EVIDENCE_MISMATCH', `证据响应包含 ${entry.id}，与请求的 ${evidenceId} 不一致`);
    }
  }
  assertPage(
    { offset: payload.offset, limit: payload.limit, total: payload.total, nextOffset: payload.nextOffset, length: payload.evidence.length },
    offset,
    limit,
  );
  return payload;
}

/** The readable text of one refusal. */
export function describeError(error: unknown): string {
  if (error instanceof ResultsServiceError) {
    if (error.code === 'ABORTED') return '请求已取消';
    return `${error.code}：${error.message}`;
  }
  if (error instanceof Error) return error.message;
  return String(error);
}

/** True when the failure is only an aborted request and must not be shown to the reader. */
export function isAbortedError(error: unknown): boolean {
  if (error instanceof ResultsServiceError) return error.code === 'ABORTED';
  return error instanceof Error && error.name === 'AbortError';
}

/** The evidence drawer payload of one case. */
export type ResultsEvidenceItem = ResultsEvidence;

/*
 * ---------------------------------------------------------------------------------------------
 * Display formatting.
 *
 * This is the ONLY transformation the browser is allowed to perform: unit conversion and
 * literal formatting of an already accepted value. No return, no drawdown, no underwater span,
 * no ranking, no attribution and no eligibility is ever computed here.
 *
 * An exact integer amount of fen is formatted with integer arithmetic only. A binary floating
 * point division by 100 loses the last cent of a large safe integer, so `BigInt` is used.
 * ---------------------------------------------------------------------------------------------
 */

/** One formatted value with its exact original text. */
export interface DisplayValue {
  /** What the page shows. */
  text: string;
  /** The exact original text, used for the tooltip and for the copyable exact form. */
  title: string;
  /** False when the sealed packet has no value at all. A known zero is `known` with text "0". */
  known: boolean;
}

/** Group the integer part of a decimal string. */
function groupThousands(text: string): string {
  const negative = text.startsWith('-');
  const digits = negative ? text.slice(1) : text;
  const [whole, fraction] = digits.split('.');
  const grouped = (whole ?? '').replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
  const body = fraction === undefined ? grouped : `${grouped}.${fraction}`;
  return negative ? `-${body}` : body;
}

/** One decimal number without an exponent and without trailing zeros. */
function trimNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  const text = value.toFixed(10);
  if (!text.includes('.')) return text;
  return text.replace(/0+$/u, '').replace(/\.$/u, '');
}

/** Parse an exact canonical rational string. */
function parseRational(value: string): { numerator: number; denominator: number } | null {
  const match = /^(-?\d+)\/(\d+)$/u.exec(value);
  if (match === null) return null;
  const numerator = Number(match[1]);
  const denominator = Number(match[2]);
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) return null;
  return { numerator, denominator };
}

/** The exact decimal parts of an integer amount of fen. */
interface ExactDecimal {
  negative: boolean;
  whole: string;
  fraction: string;
}

/** Split an integer amount of fen into its exact yuan part and its exact cent part. */
function fenToExactDecimal(value: number): ExactDecimal {
  const negative = value < 0;
  const magnitude = BigInt(negative ? -value : value);
  const whole = magnitude / 100n;
  const fraction = magnitude % 100n;
  return {
    negative,
    whole: groupThousands(whole.toString()),
    fraction: fraction.toString().padStart(2, '0'),
  };
}

/**
 * The exact decimal text of a rational string, rounded to the cent.
 *
 * `unitDivisor` is the number of units of the source per displayed unit: 100 for fen that
 * are shown as yuan, 1 when the rational already is in the displayed unit.
 */
function rationalToExactDecimal(numerator: number, denominator: number, unitDivisor: bigint): string {
  const num = BigInt(numerator);
  const den = BigInt(denominator) * unitDivisor;
  const negative = num < 0n;
  const magnitude = negative ? -num : num;
  const scaled = (magnitude * 100n) / den;
  const remainder = (magnitude * 100n) % den;
  const rounded = remainder * 2n >= den ? scaled + 1n : scaled;
  const whole = rounded / 100n;
  const fraction = rounded % 100n;
  return `${negative ? '-' : ''}${groupThousands(whole.toString())}.${fraction.toString().padStart(2, '0')}`;
}

/**
 * The yuan value of an exact integer amount of fen, as a number for the chart.
 *
 * The exact decimal text is built first and only then converted, so the plotted value is the
 * correctly rounded double of the exact amount and never the result of a binary division.
 */
export function fenToCnyNumber(value: number): number {
  const exact = fenToExactDecimal(value);
  return Number(`${exact.negative ? '-' : ''}${exact.whole.replace(/,/gu, '')}.${exact.fraction}`);
}

/** Format an exact value of the sealed read model. */
export function formatExactValue(value: ResultsExact, unit: ResultsUnit): DisplayValue {
  if (value === null) {
    return { text: '无证据', title: '封存包中该字段没有取值，未计算也未以0代替', known: false };
  }
  if (typeof value === 'number') {
    if (unit === 'FEN') {
      const exact = fenToExactDecimal(value);
      const text = `${exact.negative ? '-' : ''}${exact.whole}.${exact.fraction} 元`;
      return { text, title: `${value} 分（= ${text}，按整数商与余数换算）`, known: true };
    }
    if (unit === 'SHARES') {
      return { text: `${groupThousands(String(value))} 股`, title: `${value} 股（精确值）`, known: true };
    }
    if (unit === 'PERCENT') {
      return { text: `${trimNumber(value)}%`, title: `${value}%`, known: true };
    }
    if (unit === 'COUNT') {
      return { text: groupThousands(String(value)), title: String(value), known: true };
    }
    if (unit === 'RATIO') {
      return { text: trimNumber(value), title: String(value), known: true };
    }
    return { text: String(value), title: String(value), known: true };
  }
  const rational = parseRational(value);
  if (rational === null) {
    return { text: value, title: value, known: true };
  }
  if (unit === 'FEN') {
    const cny = rationalToExactDecimal(rational.numerator, rational.denominator, 100n);
    return {
      text: `${value} 分（约 ${cny} 元）`,
      title: `${value} 分（精确有理数，未按初始资本或任何系数换算；约数由整数商与余数得到）`,
      known: true,
    };
  }
  if (unit === 'SHARES') {
    const shares = rationalToExactDecimal(rational.numerator, rational.denominator, 1n);
    return {
      text: `${value} 股（约 ${shares} 股）`,
      title: `${value} 股（精确有理数）`,
      known: true,
    };
  }
  return { text: value, title: value, known: true };
}

/** The Chinese reading of one evidence status. */
export function statusText(status: ResultsStatus): string {
  if (status === 'SEALED') return '已封存';
  if (status === 'DERIVED_VISUALISATION') return '展示派生';
  if (status === 'UNKNOWN') return '未知/缺证';
  if (status === 'NOT_APPLICABLE') return '不适用';
  return '已阻断';
}

/** The Chinese reading of one classification. */
export function classificationText(classification: ResultsClassification): string {
  if (classification === 'SOURCE_FACT') return '来源事实';
  if (classification === 'DERIVED') return '派生值';
  if (classification === 'MODEL_ASSUMPTION') return '模型假设';
  return '未知';
}

/** The Chinese reading of one read model mode. */
export function modeText(mode: ResultsMode): string {
  if (mode === 'CONDITIONAL_FIXED_POOL_DIAGNOSTIC') return '固定8只条件诊断';
  if (mode === 'FIXED_UNIVERSE_STATELESS_SIGNAL') return '固定母集无状态信号';
  if (mode === 'FACT_RECOVERY_ONLY') return '仅事实恢复';
  if (mode === 'ENGINEERING_FIXTURE') return '工程夹具';
  if (mode === 'BLOCKED_REAL_REPLAY') return '真实回放阻断';
  return '固定母集真实诊断';
}
