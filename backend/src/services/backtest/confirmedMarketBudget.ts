// Newest first, all raw budgets derived from prior-close information.
// Confirm opening only; a closed gate is never delayed by this rule.
export function confirmedMarketBudget(budgets: readonly number[]): number {
  if (!budgets.length || budgets.some(x => !Number.isFinite(x) || x < 0 || x > 1)) throw new Error('Invalid market budget history')
  return budgets.every(x => x > 0) ? budgets[0] : 0
}
