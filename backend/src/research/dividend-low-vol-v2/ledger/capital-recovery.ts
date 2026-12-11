/**
 * Stage 2 capital recovery ledger (rework round 3)
 *
 * Zero-cost invariant (locked):
 *   zeroCostAchieved  = residualExternalPrincipal <= 1e-6 AND coreQuantityRetained > 0
 *   coreHoldingRetained = coreQuantityRetained > 0
 *   zeroCostReason lists every failing condition explicitly.
 *
 * The caller MUST pass `coreQuantityRetained` (a number, NOT a boolean).
 * The engine no longer overwrites these fields after the fact.
 */

export type LedgerEntryType =
  | 'external_principal_in'
  | 'cash_dividend_gross'
  | 'cash_dividend_tax'
  | 'cash_dividend_receivable_accrued'
  | 'cash_dividend_receivable_settled'
  | 'buy'
  | 'sell'
  | 'extraction_to_user'
  | 'reinvestment_internal';

export interface LedgerEntry {
  date: string;
  type: LedgerEntryType;
  amountCny: number;
  meta?: Record<string, unknown>;
}

export interface SymbolLedger {
  symbol: string;
  externalPrincipalCumulative: number;
  saleProceedsGrossCumulative: number;
  salePrincipalReturnedCumulative: number;
  saleMarginCumulative: number;
  cashDistributedRecoveryCumulative: number;
  internalRecoveryCumulative: number;
  cashDividendGrossCumulative: number;
  cashTaxWithheldCumulative: number;
  dividendReceivableCny: number;
  dividendReceivableCumulativeAccrued: number;
  dividendReceivableCumulativePaid: number;
  extractionCashCumulative: number;
  reinvestmentCashCumulative: number;
  entries: LedgerEntry[];
}

export function createLedger(symbol: string): SymbolLedger {
  return {
    symbol,
    externalPrincipalCumulative: 0,
    saleProceedsGrossCumulative: 0,
    salePrincipalReturnedCumulative: 0,
    saleMarginCumulative: 0,
    cashDistributedRecoveryCumulative: 0,
    internalRecoveryCumulative: 0,
    cashDividendGrossCumulative: 0,
    cashTaxWithheldCumulative: 0,
    dividendReceivableCny: 0,
    dividendReceivableCumulativeAccrued: 0,
    dividendReceivableCumulativePaid: 0,
    extractionCashCumulative: 0,
    reinvestmentCashCumulative: 0,
    entries: [],
  };
}

export function recordExternalPrincipal(ledger: SymbolLedger, date: string, amountCny: number): void {
  if (amountCny <= 0) throw new Error('external principal must be positive');
  ledger.externalPrincipalCumulative += amountCny;
  ledger.entries.push({ date, type: 'external_principal_in', amountCny });
}

export function recordDividendReceivableAccrued(ledger: SymbolLedger, date: string, grossCny: number, taxCny: number, dividendId: string): void {
  if (grossCny < 0 || taxCny < 0) throw new Error('dividend receivable fields must be non-negative');
  if (taxCny > grossCny + 1e-9) throw new Error('dividend tax cannot exceed gross');
  const netCny = grossCny - taxCny;
  // ASSET side only: increases dividendReceivableCny; does NOT touch recovery buckets.
  ledger.dividendReceivableCumulativeAccrued += grossCny;
  ledger.dividendReceivableCny += netCny;
  ledger.entries.push({ date, type: 'cash_dividend_receivable_accrued', amountCny: grossCny, meta: { taxCny, netCny, dividendId } });
}

/**
 * Convert a single dividend right from receivable to cash on payDate.
 *
 * Updates:
 *   - dividendReceivableCny -= net (the receivable is settled)
 *   - cashDistributedRecoveryCumulative += net (distribution='outside')
 *   - internalRecoveryCumulative            += net (distribution='inside')
 *   - extractionCashCumulative            += net (outside) / reinvestmentCashCumulative += net (inside)
 *
 * Caller (engine) MUST mirror these increments into its own RunState.cumulativeInternalRecovery /
 *   cumulativeCashDistributedRecovery counters so the daily slice stays consistent with the ledger.
 */
export function recordCashDividend(
  ledger: SymbolLedger,
  date: string,
  grossCny: number,
  taxCny: number,
  distribution: 'outside' | 'inside',
  dividendId?: string
): { netCny: number } {
  if (grossCny < 0 || taxCny < 0) throw new Error('dividend cashflows must be non-negative');
  if (taxCny > grossCny + 1e-9) throw new Error('dividend tax cannot exceed gross');
  const netCny = grossCny - taxCny;
  ledger.cashDividendGrossCumulative += grossCny;
  ledger.cashTaxWithheldCumulative += taxCny;
  if (ledger.dividendReceivableCny + 1e-9 < netCny) {
    throw new Error(`recordCashDividend: receivable ${ledger.dividendReceivableCny} < net ${netCny} (mismatch with accrual)`);
  }
  // Settle receivable
  ledger.dividendReceivableCny -= netCny;
  ledger.dividendReceivableCumulativePaid += grossCny;
  // Count into recovery ONCE per acre; this is the single source of truth.
  if (distribution === 'outside') {
    ledger.cashDistributedRecoveryCumulative += netCny;
    ledger.extractionCashCumulative += netCny;
  } else {
    ledger.internalRecoveryCumulative += netCny;
    ledger.reinvestmentCashCumulative += netCny;
  }
  ledger.entries.push({ date, type: 'cash_dividend_gross', amountCny: grossCny, meta: { taxCny, distribution, netCny, dividendId } });
  ledger.entries.push({ date, type: 'cash_dividend_receivable_settled', amountCny: -netCny, meta: { dividendId } });
  if (taxCny > 0) {
    ledger.entries.push({ date, type: 'cash_dividend_tax', amountCny: taxCny });
  }
  return { netCny };
}

export interface BuyRecordInput {
  date: string;
  gross: number;
  commissionCny: number;
  dutyCny: number;
  source: 'external' | 'dividend_internal' | 'sale_internal';
}

export function recordBuy(ledger: SymbolLedger, input: BuyRecordInput): void {
  if (input.gross <= 0 || input.commissionCny < 0 || input.dutyCny < 0) throw new Error('buy fields must be non-negative');
  // total cost = gross + commission + duty, summed ONCE.
  ledger.entries.push({ date: input.date, type: 'buy', amountCny: input.gross + input.commissionCny + input.dutyCny, meta: { ...input } });
}

export interface SellRecordInput {
  date: string;
  gross: number;
  commissionCny: number;
  dutyCny: number;
  costBasis: number;
  extraction: 'to_user' | 'stay_in_portfolio';
}

export function recordSell(ledger: SymbolLedger, input: SellRecordInput): { realizedPnlNet: number } {
  if (input.gross <= 0) throw new Error('sell gross must be > 0');
  if (input.commissionCny < 0 || input.dutyCny < 0) throw new Error('sell fees must be >= 0');
  if (input.costBasis < 0) throw new Error('sell costBasis must be >= 0');
  const realizedPnlNet = input.gross - input.commissionCny - input.dutyCny - input.costBasis;
  ledger.saleProceedsGrossCumulative += input.gross;
  ledger.salePrincipalReturnedCumulative += input.costBasis;
  ledger.saleMarginCumulative += realizedPnlNet;
  if (input.extraction === 'to_user') {
    ledger.extractionCashCumulative += input.gross - input.commissionCny - input.dutyCny;
    ledger.cashDistributedRecoveryCumulative += realizedPnlNet;
  } else {
    ledger.reinvestmentCashCumulative += input.gross - input.commissionCny - input.dutyCny;
    ledger.internalRecoveryCumulative += realizedPnlNet;
  }
  ledger.entries.push({
    date: input.date,
    type: input.extraction === 'to_user' ? 'extraction_to_user' : 'reinvestment_internal',
    amountCny: input.gross - input.commissionCny - input.dutyCny,
    meta: { ...input, realizedPnlNet },
  });
  return { realizedPnlNet };
}

export interface CostRecoveryStatus {
  externalPrincipalCumulative: number;
  saleProceedsGrossCumulative: number;
  salePrincipalReturnedCumulative: number;
  saleMarginCumulative: number;
  cashDistributedRecovery: number;
  internalRecovery: number;
  totalRecovery: number;
  residualExternalPrincipal: number;
  zeroCostAchieved: boolean;
  zeroCostReason: string;
  coreHoldingRetained: boolean;
  totalReturnNav: number;
  totalReturnNavCny: number;
  marketValue: number;
  cashBalance: number;
  dividendReceivableCny: number;
  coreQuantityRetained: number;
  invariants: {
    salePrincipalNeverInRecovery: true;
    saleMarginSigned: true;
    lossesReduceRecovery: true;
    totalReturnNavIncludesReceivable: true;
  };
}

/**
 * Summarize cost recovery with EXPLICIT coreQuantityRetained (number, not boolean).
 *
 * The zero-cost invariant is computed INSIDE this function exactly once; the engine
 * no longer overwrites the result. zeroCostReason explicitly enumerates every
 * failing condition.
 */
export function summarizeCostRecovery(ledger: SymbolLedger, params: {
  marketValue: number;
  cashBalance: number;
  coreQuantityRetained: number;
  dividendReceivableCny?: number;
}): CostRecoveryStatus {
  if (!Number.isFinite(params.coreQuantityRetained) || params.coreQuantityRetained < 0) {
    throw new Error('summarizeCostRecovery: coreQuantityRetained must be a non-negative number');
  }
  const totalRecovery = ledger.cashDistributedRecoveryCumulative + ledger.internalRecoveryCumulative;
  const residualExternalPrincipal = ledger.externalPrincipalCumulative - totalRecovery;
  const dividendReceivableCny = params.dividendReceivableCny ?? ledger.dividendReceivableCny;
  const totalReturnNav = params.cashBalance + params.marketValue + dividendReceivableCny;
  // Zero-cost invariant (single source of truth, locked).
  const coreHeld = params.coreQuantityRetained > 0;
  const residualOk = residualExternalPrincipal <= 1e-6;
  const zeroCostAchieved = residualOk && coreHeld;
  const reasons: string[] = [];
  if (!residualOk) reasons.push(`residualExternalPrincipal=${residualExternalPrincipal.toFixed(2)}>0`);
  if (!coreHeld) reasons.push(`core_not_retained:coreQuantityRetained=${params.coreQuantityRetained}`);
  return {
    externalPrincipalCumulative: ledger.externalPrincipalCumulative,
    saleProceedsGrossCumulative: ledger.saleProceedsGrossCumulative,
    salePrincipalReturnedCumulative: ledger.salePrincipalReturnedCumulative,
    saleMarginCumulative: ledger.saleMarginCumulative,
    cashDistributedRecovery: ledger.cashDistributedRecoveryCumulative,
    internalRecovery: ledger.internalRecoveryCumulative,
    totalRecovery,
    residualExternalPrincipal,
    zeroCostAchieved,
    zeroCostReason: reasons.length === 0 ? 'satisfied' : reasons.join('; '),
    coreHoldingRetained: coreHeld,
    totalReturnNav,
    totalReturnNavCny: totalReturnNav,
    marketValue: params.marketValue,
    cashBalance: params.cashBalance,
    dividendReceivableCny,
    coreQuantityRetained: params.coreQuantityRetained,
    invariants: {
      salePrincipalNeverInRecovery: true,
      saleMarginSigned: true,
      lossesReduceRecovery: true,
      totalReturnNavIncludesReceivable: true,
    },
  };
}