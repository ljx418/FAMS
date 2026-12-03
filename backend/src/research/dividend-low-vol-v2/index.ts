/**
 * Convenience export at the kernel root.
 *
 * Note: `recordDividendReceivablePaid` was removed (unsafe API; per-dividend settlement
 * is handled directly by `recordCashDividend` which settles the receivable in lockstep
 * with the ledger). Do not re-introduce it.
 */

export * from './contracts/pit-data.schema.js';
export * from './models/cost.js';
export * from './models/events.js';
export {
  createLedger,
  recordExternalPrincipal,
  recordDividendReceivableAccrued,
  recordCashDividend,
  recordBuy,
  recordSell,
  summarizeCostRecovery,
  type SymbolLedger,
  type CostRecoveryStatus,
  type LedgerEntry,
  type LedgerEntryType,
  type BuyRecordInput,
  type SellRecordInput,
} from './ledger/capital-recovery.js';
export * from './signals/bollinger.js';
export * from './backtest/engine.js';
export * as protocolV1 from './protocol/protocol.v1.js';
export * as seedV1 from './protocol/seed.v1.js';