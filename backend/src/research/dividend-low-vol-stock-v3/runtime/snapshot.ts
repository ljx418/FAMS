import { canonicalJson, sha256, Stage9aError, type Clock, type ForwardFactSnapshot, type ForwardFactSnapshotInput } from './contracts.js';

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;
const HASH = /^[a-f0-9]{64}$/u;
const exactKeys = ['releaseAuditHash','instanceId','asOf','marketCloseComplete','membership','pitFinancial','dividends','industries','rawMarket','positions','sharedCashFen','pendingIntents','corporateActions','provider','freshnessSeconds'];
const assertHash = (value: string, field: string) => { if (!HASH.test(value)) throw new Stage9aError('STAGE9A_AUTHORITY_INCOMPLETE', `${field} has no authoritative hash`); };
const unique = (values: readonly string[], field: string) => { if (new Set(values).size !== values.length) throw new Stage9aError('STAGE9A_SNAPSHOT_DENOMINATOR', `${field} contains duplicate identities`); };

export function freezeForwardFactSnapshot(input: ForwardFactSnapshotInput, clock: Clock, maxFreshnessSeconds = 86_400): ForwardFactSnapshot {
  const keys = Object.keys(input).sort();
  if (canonicalJson(keys) !== canonicalJson([...exactKeys].sort())) throw new Stage9aError('STAGE9A_SNAPSHOT_EXACT_SET', 'ForwardFactSnapshot fields are not the frozen exact set');
  if (!ISO.test(input.asOf) || !ISO.test(input.provider.capturedAt)) throw new Stage9aError('STAGE9A_TIME_INVALID', 'snapshot timestamps must be UTC ISO instants');
  const asOf = Date.parse(input.asOf); const now = clock.now().getTime();
  if (asOf > now) throw new Stage9aError('STAGE9A_FUTURE_FACT', 'snapshot asOf is in the future');
  if (!input.marketCloseComplete) throw new Stage9aError('STAGE9A_HALF_DAY', 'market close is incomplete');
  if (input.freshnessSeconds < 0 || input.freshnessSeconds > maxFreshnessSeconds || now - asOf > maxFreshnessSeconds * 1000) throw new Stage9aError('STAGE9A_STALE', 'snapshot is stale');
  if (!input.provider.id.trim() || !input.provider.authority.trim()) throw new Stage9aError('STAGE9A_AUTHORITY_INCOMPLETE', 'provider authority is incomplete');
  assertHash(input.provider.hash, 'provider'); assertHash(input.releaseAuditHash, 'releaseAuditHash');
  if (!Number.isSafeInteger(input.sharedCashFen) || input.sharedCashFen < 0) throw new Stage9aError('STAGE9A_RECONCILIATION', 'shared cash must be reconciled safe integer fen');
  unique(input.membership, 'membership'); unique(input.positions.map((row) => row.symbol), 'positions'); unique(input.pendingIntents.map((row) => row.intentId), 'pendingIntents');
  for (const row of [...input.pitFinancial, ...input.industries, ...input.corporateActions]) { assertHash(row.hash, row.symbol); if (Date.parse(row.availableAt) > asOf) throw new Stage9aError('STAGE9A_FUTURE_FACT', `${row.symbol} is not PIT-visible`); }
  for (const row of input.dividends) { assertHash(row.hash, row.symbol); if (Date.parse(row.exDate) > asOf) throw new Stage9aError('STAGE9A_FUTURE_FACT', `${row.symbol} dividend is future`); }
  for (const row of input.rawMarket) { assertHash(row.hash, row.symbol); if (row.date > input.asOf.slice(0, 10)) throw new Stage9aError('STAGE9A_FUTURE_FACT', `${row.symbol} market bar is future`); }
  for (const row of input.positions) { assertHash(row.sourceHash, row.symbol); if (!row.reconciled || row.coreQuantity < 0 || row.satelliteQuantity < 0) throw new Stage9aError('STAGE9A_RECONCILIATION', `${row.symbol} position is unreconciled`); }
  for (const row of input.pendingIntents) assertHash(row.hash, row.intentId);
  const immutable = JSON.parse(canonicalJson(input)) as ForwardFactSnapshotInput;
  return Object.freeze({ ...immutable, snapshotHash: sha256(immutable), frozenAt: clock.now().toISOString() });
}
