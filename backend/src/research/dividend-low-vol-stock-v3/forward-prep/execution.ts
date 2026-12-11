import { U2ForwardError } from './contracts.js';

export type RawBar = { date: string; open: number; high: number; low: number; close: number; preclose: number; tradeStatus: string; isST: string };
export type ExecutionEvidence = { date: string; executable: boolean; reason: string; limitUp: boolean; limitDown: boolean };

const boardLimit = (symbol: string, isST: string): number => isST === '1' ? .05 : /^(300|301|688)/.test(symbol) ? .20 : .10;
export function evaluateExecutionBar(symbol: string, bar: RawBar): ExecutionEvidence {
  if (![bar.open, bar.high, bar.low, bar.close, bar.preclose].every((value) => Number.isFinite(value) && value > 0)) throw new U2ForwardError('U2_FORWARD_BAR_INVALID', `${symbol}@${bar.date}`);
  if (!['0', '1'].includes(bar.tradeStatus) || !['0', '1'].includes(bar.isST)) throw new U2ForwardError('U2_FORWARD_TRADE_STATE_UNKNOWN', `${symbol}@${bar.date}`);
  const ratio = boardLimit(symbol, bar.isST), up = Math.round(bar.preclose * (1 + ratio) * 100) / 100, down = Math.round(bar.preclose * (1 - ratio) * 100) / 100;
  const limitUp = bar.open >= up - 1e-9 && bar.high <= bar.open + 1e-9;
  const limitDown = bar.open <= down + 1e-9 && bar.low >= bar.open - 1e-9;
  if (bar.tradeStatus === '0') return { date: bar.date, executable: false, reason: 'suspended', limitUp, limitDown };
  return { date: bar.date, executable: true, reason: 'tradable', limitUp, limitDown };
}

