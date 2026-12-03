export type ReentryExit = { index: number; signalClose: number }
// Caller supplies yesterday's adjusted close, never today's fill or future close.
export function reentryPriceAllowed(exit: ReentryExit | undefined, index: number, priorClose: number, windowDays: number): boolean {
  if (!Number.isInteger(windowDays) || windowDays < 0) throw new Error('Invalid reentry price window')
  if (!windowDays || !exit) return true
  if (!Number.isFinite(priorClose) || priorClose <= 0 || !Number.isFinite(exit.signalClose) || exit.signalClose <= 0) throw new Error('Invalid reentry signal price')
  if (index < exit.index) throw new Error('Reentry exit cannot be in the future')
  return index > exit.index + windowDays || (index > exit.index && priorClose > exit.signalClose)
}
