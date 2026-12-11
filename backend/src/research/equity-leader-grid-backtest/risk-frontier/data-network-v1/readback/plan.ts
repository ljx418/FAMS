/** Third-path denominator construction. No producer/verifier semantic imports. */
import { Phase31BError, phase31bCanonicalDigest } from '../contracts.js';
import { phase31bReadBoundedText } from '../io.js';
export interface ThirdUnit { logicalId: string; method: string; args: Record<string, unknown> }
const fields = 'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST';
const dates = { start_date: '2005-11-01', end_date: '2026-10-28' };
export function thirdUniverse(path: string): {symbol: string; groupId: string}[] {
  const document = JSON.parse(phase31bReadBoundedText(path, 1024 * 1024)) as {symbols: {symbol: string; groupId: string}[]};
  if (!Array.isArray(document.symbols) || document.symbols.length !== 100 ||
      new Set(document.symbols.map((x) => x.symbol)).size !== 100 ||
      new Set(document.symbols.map((x) => x.groupId)).size !== 13 ||
      document.symbols.some((x) => !/^[036][0-9]{5}$/u.test(x.symbol) || !x.groupId)) {
    throw new Phase31BError('readback', 'the third universe violates the frozen 100/13 denominator');
  }
  return document.symbols.slice().sort((a,b) => a.symbol.localeCompare(b.symbol));
}
function unit(method: string, args: Record<string, unknown>): ThirdUnit {
  return {method, args, logicalId: phase31bCanonicalDigest({method,args})};
}
function history(code: string, adjustflag: string): ThirdUnit {
  return unit('query_history_k_data_plus', {code, fields, ...dates, frequency: 'd', adjustflag});
}
export function thirdPlan(symbols: readonly {symbol: string}[]): ThirdUnit[] {
  const result: ThirdUnit[] = [history('sh.000300','3')];
  for (const {symbol} of symbols) {
    const code = (symbol[0] === '6' ? 'sh.' : 'sz.') + symbol;
    result.push(unit('query_stock_basic',{code}),history(code,'3'),history(code,'2'),unit('query_adjust_factor',{code,...dates}));
    for (let year = 2005; year !== 2027; ++year) result.push(unit('query_dividend_data',{code,year:String(year),yearType:'report'}));
  }
  if (result.length !== 2601) throw new Phase31BError('readback','third P does not contain 2601 units');
  return result.sort((a,b) => a.logicalId.localeCompare(b.logicalId));
}
export function thirdProbes(): ThirdUnit[] {
  return [history('sh.600000','1'), ...Array.from({length:8},(_,i) => history('sh.' + String(900001+i),'3'))];
}
