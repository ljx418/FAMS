export type ProfitTierState = { tier20: boolean; tier35: boolean }
export function nextProfitTier(state: ProfitTierState, gain: number, mode: 'original' | 'delayed' | 'none' = 'original', ordered = false): 1 | 2 | null {
  if (mode === 'none') return null
  const first = mode === 'delayed' ? .4 : .2
  const second = mode === 'delayed' ? .7 : .35
  if (ordered) {
    if (!state.tier20) return gain >= first ? 1 : null
    return !state.tier35 && gain >= second ? 2 : null
  }
  if (!state.tier35 && gain >= second) return 2
  return !state.tier20 && gain >= first ? 1 : null
}
export function profitTierScale(state: ProfitTierState | undefined, fraction: number, ordered = false): number {
  if (!state) return 1
  return ordered ? (1 - fraction) ** (Number(state.tier20) + Number(state.tier35)) : state.tier35 ? (1 - fraction) ** 2 : state.tier20 ? 1 - fraction : 1
}
