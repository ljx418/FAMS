// Test driver only. A monotonic timer may fire before the sampled wall clock
// crosses a real lease expiry. Never retry the operation being observed.
export async function waitForWall(
  target: number,
  delay: (ms: number) => Promise<unknown>,
  wall = () => Date.now(),
  monotonic = () => performance.now(),
) {
  const start = wall()
  const t0 = monotonic()
  const budget = Math.max(0, target - start) + 4_000
  if (![start, target].every(Number.isSafeInteger) || !Number.isFinite(t0)) throw Error('invalid clock')
  const wakes: { wall: number; elapsed: number }[] = []
  let now = start
  while (now < target) {
    if (wakes.length >= 8) throw Error('wall clock did not advance: ' + JSON.stringify(wakes))
    const spent = monotonic() - t0
    if (!Number.isFinite(spent) || spent < 0 || spent >= budget) throw Error('clock budget exhausted')
    await delay(Math.min(target - now, Math.ceil(budget - spent)))
    now = wall()
    const elapsed = monotonic() - t0
    wakes.push({ wall: now, elapsed })
    if (!Number.isSafeInteger(now) || !Number.isFinite(elapsed) || elapsed < spent || elapsed > budget) {
      throw Error('wall wait out of budget: ' + JSON.stringify(wakes))
    }
  }
  return { target, start, wakes }
}
