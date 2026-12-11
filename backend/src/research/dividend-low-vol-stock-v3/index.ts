/**
 * DLV3 module root: protocol exports + attempt event log + feature flags.
 *
 * Default behavior is OFF. Only enable from a CLI / verify script that is
 * intentionally running the v3 research pipeline. Production strategy
 * registration MUST remain unchanged.
 */

export {
  loadProtocolV1FromDisk,
  loadProtocolV1FromObject,
  computeProtocolHashV1,
  canonicalJsonStringify,
  getProtocolV1Hash,
  validateProtocolV1,
  SchemaError as ProtocolSchemaError,
  type ProtocolV1,
  type StrategyArmId,
  type StatusState,
  type ErrorCode,
  type AssetClass,
  type DataMode,
  type ExitImmediateRisk,
} from './protocol/protocol.v1.js';
export {
  openAttempt,
  progressAttempt,
  closeAttempt,
  readAllEvents,
  readAttemptsLatest,
  attemptsFileSize,
  ledgerExists,
  setLedgerPath,
  resetLedgerPath,
  getLedgerPath,
  SchemaError as AttemptSchemaError,
  DLV3_EVENT_SCHEMA_VERSION,
  DLV3_ERROR_CODES,
  type Dlv3AttemptEvent,
  type Dlv3AttemptSummary,
  type Dlv3AttemptPhase,
  type Dlv3AttemptStatus,
  type Dlv3EventType,
  type Dlv3DataLevel,
  type Dlv3ErrorCode,
} from './attempts/attempts.js';
export * from './featureFlags.js';