/**
 * DLV3-G2-R1-03 — the frozen E01..E17 field applicability registry.
 *
 * The first candidate derived its "core PIT" denominator from the intersection
 * of symbols that had a price shard and symbols that had any financial row,
 * which made the metric a restatement of the price-domain coverage. Core PIT
 * identities must come from WHICH FIELDS the frozen rules actually require, and
 * from the applicable (field, symbol, period/date) identities.
 *
 * `applicable` and `dateScoped` are frozen with the protocol. They are not
 * chosen per run to make a gate pass.
 */

export interface FieldSpec {
  id: string;
  rule: string;
  unit: string;
  /** true when the field is evaluated at the decision date, else at a report period. */
  dateScoped: boolean;
  /** whether the field is part of the L1 core PIT denominator. */
  applicable: boolean;
  /** how a value may enter a numerator. */
  evidenceRule: string;
  /** true when the field is DERIVED from PIT shares x raw price. */
  derived?: boolean;
}

export const FIELD_REGISTRY: readonly FieldSpec[] = Object.freeze([
  { id: 'E01', rule: 'membership_at_decision_in_csi300', unit: 'boolean', dateScoped: true, applicable: true, evidenceRule: 'interval membership resolving exactly one interval at decisionAt' },
  { id: 'E02', rule: 'asset_class_cn_stock_a_share_with_complete_identity', unit: 'enum', dateScoped: false, applicable: true, evidenceRule: 'security_master board + 6-digit code' },
  { id: 'E03', rule: 'not_ST_not_suspended_not_delisted', unit: 'tri_state', dateScoped: true, applicable: true, evidenceRule: 'daily tradestatus/isST; unknown never becomes false' },
  { id: 'E04', rule: 'listed_at_least_3_years', unit: 'date', dateScoped: true, applicable: true, evidenceRule: 'security_master.ipoDate + 3y <= decisionAt' },
  { id: 'E05', rule: 'consecutive_cash_dividend_years_ge_3', unit: 'cny_per_share', dateScoped: false, applicable: true, evidenceRule: 'closed cash-dividend event visible at decisionAt' },
  { id: 'E06', rule: 'ttm_dividend_yield_ge_0_04', unit: 'ratio_fraction', dateScoped: true, applicable: true, evidenceRule: 'sum(visible dividends)/raw close; dimension checked' },
  { id: 'E07', rule: 'avg_3y_dividend_yield_ge_0_035', unit: 'ratio_fraction', dateScoped: true, applicable: true, evidenceRule: '3-year visible dividends / raw close' },
  { id: 'E08', rule: 'industry_leader_score_ge_75_and_not_seed_label_backfill', unit: 'score', dateScoped: true, applicable: true, evidenceRule: 'historical industry interval effective at decisionAt; current label may NOT backfill' },
  { id: 'E09', rule: 'avg_60d_turnover_cny_ge_50000000', unit: 'cny', dateScoped: true, applicable: true, evidenceRule: 'mean daily amount over 60 visible trading days' },
  { id: 'E10', rule: 'total_market_cap_cny_ge_10000000000', unit: 'cny', dateScoped: true, applicable: true, evidenceRule: 'DERIVED: PIT totalShare(shares) * raw close(cny/share); identity checked', derived: true },
  { id: 'E11', rule: 'payout_ratio_in_band', unit: 'ratio_fraction', dateScoped: false, applicable: true, evidenceRule: 'visible cash dividends / attributable net income, same report period' },
  { id: 'E12', rule: 'dps_3y_growth_not_negative', unit: 'cny_per_share', dateScoped: false, applicable: true, evidenceRule: 'visible DPS 3y growth' },
  { id: 'E13', rule: 'non_financial_ocf_to_net_income_ge_0_8', unit: 'ratio_fraction', dateScoped: false, applicable: true, evidenceRule: 'cash-flow netOperateCashFlow / profit netProfit, SAME report period' },
  { id: 'E14', rule: 'max_drawdown_250d_le_0_35', unit: 'ratio_fraction', dateScoped: true, applicable: true, evidenceRule: 'raw close only, 250 visible trading days' },
  { id: 'E15', rule: 'max_drawdown_60d_le_0_18', unit: 'ratio_fraction', dateScoped: true, applicable: true, evidenceRule: 'raw close only, 60 visible trading days' },
  { id: 'E16', rule: 'low_vol_score_ge_60', unit: 'score', dateScoped: true, applicable: true, evidenceRule: 'signal-only total-return-adjusted close series derived from RAW closes plus explicit validated corporate actions (or an independently reconciled factor series); 250 daily log returns over 251 benchmark trading days; execution stays RAW and cash dividends stay explicit' },
  { id: 'E17', rule: 'evidence_quality_score_ge_50', unit: 'score', dateScoped: true, applicable: true, evidenceRule: 'computed from actual field availability at decisionAt' },
]);
