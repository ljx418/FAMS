import { deriveDailyLimitStates } from '../../data/contracts.js';
import type { ProjectedRawPrice } from './baostock-projection.js';
import type { OpeningEvidence } from './opening-slice.js';

type ActionReceipt = {
  symbol: string;
  effectiveDate: string;
  sourceSha256: string;
  coverage: OpeningEvidence['actionCoverage'];
};
type BandReceipt = {
  symbol: string;
  date: string;
  sourceSha256: string;
  /** Independently admitted evidence that the ordinary frozen board rule applies. */
  ordinaryRuleApplies: boolean;
};
const sha = /^[a-f0-9]{64}$/u;

function toFen(price: string | null): number | null {
  if (price === null) return null;
  const parts = /^(\d+)(?:\.(\d*))?$/u.exec(price);
  if (!parts || /[^0]/u.test((parts[2] ?? '').slice(2))) throw new Error('C1T_OPENING_PRICE_TICK');
  const fen = Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0').slice(0, 2));
  if (!Number.isSafeInteger(fen) || fen <= 0) throw new Error('C1T_OPENING_PRICE_TICK');
  return fen;
}

/** Translates only admitted same-session facts; source authority remains external. */
export function openingEvidenceFromRaw(raw: ProjectedRawPrice, action: ActionReceipt, band: BandReceipt | null,
  crosscheck?: { symbol: string; date: string; open: string | null; high: string | null; low: string | null; close: string | null }) {
  if (!/^\d{6}$/u.test(raw.symbol) || !/^\d{4}-\d{2}-\d{2}$/u.test(raw.date) ||
      raw.basis !== 'raw_unadjusted' || !sha.test(raw.sourceSha256)) throw new Error('C1T_OPENING_RAW_IDENTITY');
  if (action.symbol !== raw.symbol || action.effectiveDate !== raw.date || !sha.test(action.sourceSha256) ||
      (action.coverage !== 'valid' && action.coverage !== 'valid_empty')) throw new Error('C1T_OPENING_ACTION_EVIDENCE');
  if (crosscheck && (crosscheck.symbol !== raw.symbol || crosscheck.date !== raw.date ||
      (['open', 'high', 'low', 'close'] as const).some(k => toFen(raw[k]) !== toFen(crosscheck[k])))) {
    throw new Error('C1T_OPENING_SAME_FACT_CONFLICT');
  }
  const openFen = toFen(raw.open), closeFen = toFen(raw.close);
  const base = { date: raw.date, basis: raw.basis, openFen, closeFen, actionCoverage: action.coverage };
  if (raw.tradeStatus === '0') return { ...base, state: 'suspended' as const };
  if (raw.tradeStatus !== '1' || (raw.isST !== '0' && raw.isST !== '1') || openFen === null || closeFen === null ||
      !band || !band.ordinaryRuleApplies || band.symbol !== raw.symbol || band.date !== raw.date ||
      !sha.test(band.sourceSha256)) return { ...base, state: 'unknown' as const };
  const limits = deriveDailyLimitStates({ symbol: raw.symbol, tradeDate: raw.date,
    open: openFen / 100, high: null, low: null, close: null,
    preclose: raw.preclose === null ? null : toFen(raw.preclose)! / 100, tradestatus: 1, isST: Number(raw.isST),
  });
  const up = limits.theoreticalLimitUp, down = limits.theoreticalLimitDown;
  if (up === null || down === null || up <= down || openFen < Math.round(down * 100) || openFen > Math.round(up * 100) ||
      limits.atOpenLimitUpState === 'unknown' || limits.atOpenLimitDownState === 'unknown') {
    return { ...base, state: 'unknown' as const };
  }
  return { ...base, state: limits.atOpenLimitUpState === 'true' ? 'limit_up_locked' as const
    : limits.atOpenLimitDownState === 'true' ? 'limit_down_locked' as const : 'normal' as const };
}

/** Same fact shape consumed by the already tested opening ledger. */
export function openingQuoteForLedger(...args: Parameters<typeof openingEvidenceFromRaw>): OpeningEvidence {
  const quote = openingEvidenceFromRaw(...args);
  if (quote.state === 'unknown' || quote.closeFen === null) throw new Error(`C1T_OPENING_ASSESSMENT_UNPROVED:${args[0].symbol}`);
  return { ...quote, closeFen: quote.closeFen };
}
