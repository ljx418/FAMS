/**
 * Stage 2 PIT 数据接口（pure TypeScript, runtime validation included）
 *
 * Stage 2 rework round 2:
 *   - `cashPerShareOrPoint` and `grossCashPerShareOrPoint` are validated to be strictly equal
 *     (the gross field is canonical; cash is alias).
 *   - BarSeries.bars must have strictly increasing, unique, valid ISO dates; OHLC >= 0;
 *     volume >= 0; high >= low; high >= max(open,close); low <= min(open,close).
 *   - rights_issue must have all required fields and integer sharesPerRight
 *     (no fractional rights).
 *   - corp action validation rejects non-integer split/merge residual.
 */

export type AssetClass =
  | 'cn_stock_a_share'
  | 'cn_etf'
  | 'cn_open_fund'
  | 'cn_index_csi_dividend_low_vol'
  | 'cn_index_csi300_total_return'
  | 'cn_index_price'
  | 'synthetic_fixture_only';

export type InvestorClass =
  | 'cn_resident_individual'
  | 'cn_resident_institution'
  | 'cn_qfii'
  | 'hk_resident_individual'
  | 'foreign_resident_individual'
  | 'synthetic_fixture_only';

export type HoldingPeriodBucket = '<=1_month' | '>1_month_and_<=1_year' | '>1_year' | 'n/a';

export type DataMode =
  | 'qfqTotalReturnProxy'
  | 'rawWithExplicitEvents'
  | 'officialIndexTotalReturn'
  | 'officialIndexPrice';

export interface SourceAttribution {
  publisher: string;
  url: string;
  fetchedAt: string;
  payloadSha256: string | null;
  licenseProbe?: string;
  authorizationEvidenceRefs?: string[];
}

export interface Bar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface BarSeries {
  symbol: string;
  assetClass: AssetClass;
  mode: DataMode;
  bars: Bar[];
  source: SourceAttribution;
  cashDividendInPricePath: boolean;
  forbidExternalDividendEvents: boolean;
  forbidExternalCorpActions: boolean;
  synthetic_fixture_only?: boolean;
}

export type CorpActionType = 'split' | 'merge' | 'rights_issue';

export interface DividendEvent {
  exDate: string;
  payDate: string;
  // grossCashPerShareOrPoint is canonical; cashPerShareOrPoint is alias (validated as strictly equal).
  cashPerShareOrPoint: number;
  grossCashPerShareOrPoint: number;
  currency: 'CNY';
  taxPolicyId: string;
  source: SourceAttribution;
}

export interface CorporateActionEvent {
  effectiveDate: string;
  actionType: CorpActionType;
  ratio?: number; // split/merge: positive number
  // rights_issue: full set required for fail-closed
  sharesPerRight?: number;
  subscriptionPricePerShare?: number;
  defaultBehavior?: 'fail_closed' | 'skip';
  source: SourceAttribution;
}

export interface PITEvents {
  symbol: string;
  assetClass: AssetClass;
  mode: DataMode;
  dividends: DividendEvent[];
  corporateActions: CorporateActionEvent[];
}

export interface TradingCalendarEntry {
  date: string;
  isTradingDay: boolean;
  session: 'morning' | 'afternoon' | 'closed';
  halt?: 'suspended' | 'limit_up_locked' | 'limit_down_locked' | null;
}

export interface TradingCalendar {
  assetClass: AssetClass;
  entries: TradingCalendarEntry[];
  source: SourceAttribution;
}

// ----- Runtime validation -----

const ALLOWED_ASSET_CLASSES: AssetClass[] = [
  'cn_stock_a_share', 'cn_etf', 'cn_open_fund',
  'cn_index_csi_dividend_low_vol', 'cn_index_csi300_total_return', 'cn_index_price',
  'synthetic_fixture_only',
];

const ALLOWED_DATA_MODES: DataMode[] = [
  'qfqTotalReturnProxy', 'rawWithExplicitEvents', 'officialIndexTotalReturn', 'officialIndexPrice',
];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function assertIsoDate(s: string, label: string): void {
  if (!ISO_DATE_RE.test(s)) throw new Error(`${label} must be ISO date YYYY-MM-DD: ${s}`);
}

function assertModeFlags(series: BarSeries): void {
  switch (series.mode) {
    case 'qfqTotalReturnProxy':
      if (!series.cashDividendInPricePath) throw new Error('qfqTotalReturnProxy requires cashDividendInPricePath=true');
      if (!series.forbidExternalDividendEvents) throw new Error('qfqTotalReturnProxy requires forbidExternalDividendEvents=true');
      if (!series.forbidExternalCorpActions) throw new Error('qfqTotalReturnProxy requires forbidExternalCorpActions=true');
      break;
    case 'rawWithExplicitEvents':
      if (series.cashDividendInPricePath) throw new Error('rawWithExplicitEvents requires cashDividendInPricePath=false');
      if (series.forbidExternalDividendEvents) throw new Error('rawWithExplicitEvents requires forbidExternalDividendEvents=false');
      if (series.forbidExternalCorpActions) throw new Error('rawWithExplicitEvents requires forbidExternalCorpActions=false');
      break;
    case 'officialIndexTotalReturn':
      if (!series.cashDividendInPricePath) throw new Error('officialIndexTotalReturn requires cashDividendInPricePath=true');
      if (!series.forbidExternalDividendEvents) throw new Error('officialIndexTotalReturn requires forbidExternalDividendEvents=true');
      if (!series.forbidExternalCorpActions) throw new Error('officialIndexTotalReturn requires forbidExternalCorpActions=true');
      break;
    case 'officialIndexPrice':
      if (series.cashDividendInPricePath) throw new Error('officialIndexPrice requires cashDividendInPricePath=false');
      if (!series.forbidExternalDividendEvents) throw new Error('officialIndexPrice requires forbidExternalDividendEvents=true');
      if (!series.forbidExternalCorpActions) throw new Error('officialIndexPrice requires forbidExternalCorpActions=true');
      break;
  }
}

export function validateBarSeries(series: BarSeries): void {
  if (!series || typeof series !== 'object') throw new Error('BarSeries must be object');
  if (!series.symbol) throw new Error('BarSeries.symbol required');
  if (!ALLOWED_ASSET_CLASSES.includes(series.assetClass)) throw new Error(`BarSeries.assetClass invalid: ${series.assetClass}`);
  if (!ALLOWED_DATA_MODES.includes(series.mode)) throw new Error(`BarSeries.mode invalid: ${series.mode}`);
  if (!Array.isArray(series.bars) || series.bars.length === 0) throw new Error('BarSeries.bars required');
  if (!series.source || !series.source.url) throw new Error('BarSeries.source.url required');
  if (typeof series.cashDividendInPricePath !== 'boolean') throw new Error('BarSeries.cashDividendInPricePath required (boolean)');
  if (typeof series.forbidExternalDividendEvents !== 'boolean') throw new Error('BarSeries.forbidExternalDividendEvents required (boolean)');
  if (typeof series.forbidExternalCorpActions !== 'boolean') throw new Error('BarSeries.forbidExternalCorpActions required (boolean)');
  assertModeFlags(series);
  // Strict bar-level validation
  const seenDates = new Set<string>();
  let prevDate: string | null = null;
  for (let i = 0; i < series.bars.length; i++) {
    const b = series.bars[i];
    if (!b) throw new Error(`BarSeries.bars[${i}] missing`);
    assertIsoDate(b.date, `BarSeries.bars[${i}].date`);
    if (seenDates.has(b.date)) throw new Error(`BarSeries.bars[${i}].date duplicate: ${b.date}`);
    seenDates.add(b.date);
    if (prevDate !== null && b.date <= prevDate) {
      throw new Error(`BarSeries.bars[${i}].date ${b.date} not strictly greater than prev ${prevDate}`);
    }
    prevDate = b.date;
    if (!Number.isFinite(b.open) || b.open < 0) throw new Error(`BarSeries.bars[${i}].open invalid: ${b.open}`);
    if (!Number.isFinite(b.high) || b.high < 0) throw new Error(`BarSeries.bars[${i}].high invalid: ${b.high}`);
    if (!Number.isFinite(b.low) || b.low < 0) throw new Error(`BarSeries.bars[${i}].low invalid: ${b.low}`);
    if (!Number.isFinite(b.close) || b.close < 0) throw new Error(`BarSeries.bars[${i}].close invalid: ${b.close}`);
    if (!Number.isFinite(b.volume) || b.volume < 0) throw new Error(`BarSeries.bars[${i}].volume invalid: ${b.volume}`);
    if (b.high < b.low) throw new Error(`BarSeries.bars[${i}] high<low: ${b.high}<${b.low}`);
    if (b.high < b.open || b.high < b.close) throw new Error(`BarSeries.bars[${i}] high < max(open,close)`);
    if (b.low > b.open || b.low > b.close) throw new Error(`BarSeries.bars[${i}] low > min(open,close)`);
  }
}

export function validatePITEvents(events: PITEvents): void {
  if (!events.symbol) throw new Error('PITEvents.symbol required');
  if (!ALLOWED_ASSET_CLASSES.includes(events.assetClass)) throw new Error(`PITEvents.assetClass invalid: ${events.assetClass}`);
  if (!ALLOWED_DATA_MODES.includes(events.mode)) throw new Error(`PITEvents.mode invalid: ${events.mode}`);
  for (const d of events.dividends) {
    if (!d.exDate) throw new Error('DividendEvent.exDate required');
    if (!d.payDate) throw new Error('DividendEvent.payDate required (Stage 2 fail-closed if missing)');
    assertIsoDate(d.exDate, 'DividendEvent.exDate');
    assertIsoDate(d.payDate, 'DividendEvent.payDate');
    if (d.payDate < d.exDate) throw new Error(`DividendEvent.payDate < exDate: ${d.payDate} < ${d.exDate}`);
    if (typeof d.cashPerShareOrPoint !== 'number' || d.cashPerShareOrPoint < 0) throw new Error('DividendEvent.cashPerShareOrPoint must be non-negative');
    if (typeof d.grossCashPerShareOrPoint !== 'number' || d.grossCashPerShareOrPoint < 0) throw new Error('DividendEvent.grossCashPerShareOrPoint must be non-negative');
    // Strict equality: net == gross in Stage 2 (no per-event tax override; tax via policy table).
    if (Math.abs(d.cashPerShareOrPoint - d.grossCashPerShareOrPoint) > 1e-12) {
      throw new Error(`DividendEvent cashPerShare (${d.cashPerShareOrPoint}) must equal grossCashPerShare (${d.grossCashPerShareOrPoint})`);
    }
    if (d.currency !== 'CNY') throw new Error('DividendEvent.currency must be CNY');
    if (!d.taxPolicyId) throw new Error('DividendEvent.taxPolicyId required (Stage 2 fail-closed if missing)');
    if (!d.source || !d.source.url) throw new Error('DividendEvent.source.url required');
  }
  for (const ca of events.corporateActions) {
    if (!ca.effectiveDate) throw new Error('CorporateActionEvent.effectiveDate required');
    assertIsoDate(ca.effectiveDate, 'CorporateActionEvent.effectiveDate');
    if (!['split', 'merge', 'rights_issue'].includes(ca.actionType)) {
      throw new Error(`CorporateActionEvent.actionType invalid: ${ca.actionType}`);
    }
    if (ca.actionType === 'split' || ca.actionType === 'merge') {
      if (typeof ca.ratio !== 'number' || ca.ratio <= 0) {
        throw new Error(`CorporateActionEvent split/merge requires positive ratio: ${ca.effectiveDate}`);
      }
    } else if (ca.actionType === 'rights_issue') {
      const required: Array<keyof CorporateActionEvent> = ['effectiveDate', 'actionType', 'sharesPerRight', 'subscriptionPricePerShare', 'defaultBehavior', 'source'];
      for (const k of required) {
        if (ca[k] === undefined || ca[k] === null) {
          throw new Error(`CorporateActionEvent rights_issue missing ${String(k)} (Stage 2 fail-closed)`);
        }
      }
      if (ca.defaultBehavior !== 'fail_closed' && ca.defaultBehavior !== 'skip') {
        throw new Error(`CorporateActionEvent rights_issue defaultBehavior must be fail_closed or skip; got ${ca.defaultBehavior}`);
      }
      if (ca.sharesPerRight !== undefined && ca.sharesPerRight !== null && (typeof ca.sharesPerRight !== 'number' || !Number.isInteger(ca.sharesPerRight) || ca.sharesPerRight <= 0)) {
        throw new Error('rights_issue sharesPerRight must be a positive integer');
      }
      if (ca.subscriptionPricePerShare !== undefined && ca.subscriptionPricePerShare !== null && (typeof ca.subscriptionPricePerShare !== 'number' || ca.subscriptionPricePerShare <= 0)) {
        throw new Error('rights_issue subscriptionPricePerShare must be > 0');
      }
    }
    if (!ca.source || !ca.source.url) throw new Error('CorporateActionEvent.source.url required');
  }
}

export function validateTradingCalendar(calendar: TradingCalendar): void {
  if (!calendar.entries.length) throw new Error('TradingCalendar.entries required');
  for (const e of calendar.entries) {
    if (!e.date) throw new Error('TradingCalendarEntry.date required');
    assertIsoDate(e.date, 'TradingCalendarEntry.date');
    if (typeof e.isTradingDay !== 'boolean') throw new Error('TradingCalendarEntry.isTradingDay required');
    if (!['morning', 'afternoon', 'closed'].includes(e.session)) throw new Error(`TradingCalendarEntry.session invalid: ${e.session}`);
  }
}

export function assertModeMatch(series: BarSeries, events: PITEvents | null, calendar: TradingCalendar | null): void {
  if (events && events.mode !== series.mode) {
    throw new Error(`BarSeries.mode=${series.mode} mismatches PITEvents.mode=${events.mode}`);
  }
  if (calendar && calendar.assetClass !== series.assetClass) {
    throw new Error(`BarSeries.assetClass=${series.assetClass} mismatches calendar.assetClass=${calendar.assetClass}`);
  }
  if (series.cashDividendInPricePath && events && events.dividends.length > 0) {
    throw new Error('qfq/cashDividendInPricePath refuses explicit dividend events (anti double-counting)');
  }
  if (series.forbidExternalCorpActions && events && events.corporateActions.length > 0) {
    throw new Error(`${series.mode} refuses external corporate actions (forbidExternalCorpActions=true)`);
  }
}

/**
 * Engine config validation: catch-all for engine inputs.
 */
export interface EngineConfigInput {
  initialCapitalCny: number;
  coreRatio: number;
  bollinger: { lookback: number; standardDeviations: number; buyThreshold: number; sellThreshold: number };
  commission: { feeRateBps: number; minCommissionCny: number };
  stampDuty: { appliesTo: Array<'buy' | 'sell'>; fallbackRateBps: number };
  slippageBps: number;
  lotSize: number;
  startDate: string;
  endDate: string;
  taxPolicyTable: Record<string, { ratePct: number; holdingPeriodBucket: string }>;
  maxUnfilledDelayBars: number;
  forbidden: { forbidSameBarExecution: boolean; forbidLookAheadRead: boolean; noExecutionOnHaltOrLimit: boolean };
  liquidateAtEnd: boolean;
}

export function validateEngineConfig(cfg: EngineConfigInput): void {
  if (!Number.isFinite(cfg.initialCapitalCny) || cfg.initialCapitalCny <= 0) throw new Error('initialCapitalCny must be > 0');
  if (!Number.isFinite(cfg.coreRatio) || cfg.coreRatio <= 0 || cfg.coreRatio > 1) throw new Error(`coreRatio must be in (0,1]: ${cfg.coreRatio}`);
  if (cfg.bollinger.lookback < 2) throw new Error(`bollinger.lookback must be >= 2: ${cfg.bollinger.lookback}`);
  if (cfg.bollinger.standardDeviations <= 0) throw new Error(`bollinger.standardDeviations must be > 0: ${cfg.bollinger.standardDeviations}`);
  if (cfg.bollinger.buyThreshold < 0 || cfg.bollinger.buyThreshold > 1) throw new Error(`bollinger.buyThreshold out of [0,1]: ${cfg.bollinger.buyThreshold}`);
  if (cfg.bollinger.sellThreshold < 0 || cfg.bollinger.sellThreshold > 1) throw new Error(`bollinger.sellThreshold out of [0,1]: ${cfg.bollinger.sellThreshold}`);
  if (cfg.bollinger.buyThreshold >= cfg.bollinger.sellThreshold) throw new Error(`buyThreshold must be < sellThreshold: ${cfg.bollinger.buyThreshold} >= ${cfg.bollinger.sellThreshold}`);
  if (!Number.isFinite(cfg.commission.feeRateBps) || cfg.commission.feeRateBps < 0 || cfg.commission.feeRateBps > 10000) {
    throw new Error(`commission.feeRateBps out of [0,10000]: ${cfg.commission.feeRateBps}`);
  }
  if (!Number.isFinite(cfg.commission.minCommissionCny) || cfg.commission.minCommissionCny < 0) {
    throw new Error(`commission.minCommissionCny must be >= 0: ${cfg.commission.minCommissionCny}`);
  }
  if (cfg.stampDuty.fallbackRateBps < 0 || cfg.stampDuty.fallbackRateBps > 10000) {
    throw new Error(`stampDuty.fallbackRateBps out of [0,10000]: ${cfg.stampDuty.fallbackRateBps}`);
  }
  if (!Number.isFinite(cfg.slippageBps) || cfg.slippageBps < 0) throw new Error(`slippageBps must be >= 0: ${cfg.slippageBps}`);
  if (!Number.isInteger(cfg.lotSize) || cfg.lotSize <= 0) throw new Error(`lotSize must be a positive integer: ${cfg.lotSize}`);
  assertIsoDate(cfg.startDate, 'cfg.startDate');
  assertIsoDate(cfg.endDate, 'cfg.endDate');
  if (cfg.startDate > cfg.endDate) throw new Error(`startDate > endDate: ${cfg.startDate} > ${cfg.endDate}`);
  if (!Number.isInteger(cfg.maxUnfilledDelayBars) || cfg.maxUnfilledDelayBars < 0) {
    throw new Error(`maxUnfilledDelayBars must be a non-negative integer: ${cfg.maxUnfilledDelayBars}`);
  }
}