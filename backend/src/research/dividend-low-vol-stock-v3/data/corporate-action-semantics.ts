/** Canonical BaoStock distribution semantics shared by normalization and E16. */

export interface ParsedDistributionAction {
  announceDate: string;
  recordDate: string;
  exDate: string;
  payDate: string;
  cashDividendPerShare: number;
  stockDividendPerShare: number;
  reserveToStockPerShare: number;
  shareIncreasePerShare: number;
  stockMarketDate: string | null;
  actionText: string | null;
}

export interface ParseDistributionResult {
  ok: boolean;
  reason: string | null;
  action: ParsedDistributionAction | null;
}

const numeric = (value: unknown): number | null => {
  if (value === undefined || value === null || value === '') return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

/**
 * Parse one provider distribution row without guessing from display text.
 * Pure stock/transfer events are valid even when cash/payDate is empty.
 */
export function parseDistributionAction(row: Record<string, unknown>): ParseDistributionResult {
  const announceDate = String(row.dividPlanAnnounceDate ?? '');
  const recordDate = String(row.dividRegistDate ?? '');
  const exDate = String(row.dividOperateDate ?? row.dividStockMarketDate ?? '');
  const stockMarketDate = String(row.dividStockMarketDate ?? '') || null;
  const cash = numeric(row.dividCashPsBeforeTax);
  const stock = numeric(row.dividStocksPs);
  const reserve = numeric(row.dividReserveToStockPs);
  if (cash === null || stock === null || reserve === null) {
    return { ok: false, reason: 'NON_NUMERIC_OR_NEGATIVE_ACTION_COMPONENT', action: null };
  }
  if (!announceDate || !recordDate || !exDate) {
    return { ok: false, reason: 'MISSING_ANNOUNCE_RECORD_OR_EX_DATE', action: null };
  }
  if (!(announceDate <= recordDate && recordDate < exDate)) {
    return { ok: false, reason: 'ACTION_DATE_ORDER_INVALID', action: null };
  }
  const shareIncrease = stock + reserve;
  if (!(cash > 0 || shareIncrease > 0)) {
    return { ok: false, reason: 'NO_ECONOMIC_ACTION', action: null };
  }
  const payDate = String(row.dividPayDate ?? '') || stockMarketDate || exDate;
  if (cash > 0 && (!payDate || payDate < exDate)) {
    return { ok: false, reason: 'CASH_ACTION_PAY_DATE_INVALID', action: null };
  }
  return {
    ok: true,
    reason: null,
    action: {
      announceDate,
      recordDate,
      exDate,
      payDate,
      cashDividendPerShare: cash,
      stockDividendPerShare: stock,
      reserveToStockPerShare: reserve,
      shareIncreasePerShare: shareIncrease,
      stockMarketDate,
      actionText: String(row.dividCashStock ?? '') || null,
    },
  };
}

/**
 * Historical-price scaling across a distribution event.
 * The theoretical ex-price is (P - cash) / (1 + stock + transfer).
 */
export function rawExplicitAdjustmentFactor(
  referenceClose: number,
  action: Pick<ParsedDistributionAction, 'cashDividendPerShare' | 'shareIncreasePerShare'>,
): number | null {
  if (!(referenceClose > 0) || action.cashDividendPerShare < 0 || action.shareIncreasePerShare < 0) return null;
  const factor = (1 - action.cashDividendPerShare / referenceClose) / (1 + action.shareIncreasePerShare);
  return Number.isFinite(factor) && factor > 0 ? factor : null;
}
