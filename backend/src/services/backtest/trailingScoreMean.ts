// Snapshots are newest first, each formed only from information available before execution.
// Match identities, never sorted positions. Preserve today's eligibility and other fields.
export function trailingScoreMean<T extends { score: number }>(snapshots: readonly (readonly T[])[], key: (row: T) => string): T[] {
  if (!snapshots.length) throw new Error('Score smoothing requires history')
  const maps = snapshots.map(rows => {
    const entries = new Map(rows.map(row => [key(row), row.score]))
    if (entries.size !== rows.length) throw new Error('Duplicate score identity')
    return entries
  })
  return snapshots[0].map(row => {
    const scores = maps.map(map => map.get(key(row)))
    if (scores.some(score => score == null || !Number.isFinite(score))) throw new Error('Incomplete score smoothing history')
    return { ...row, score: (scores as number[]).reduce((sum, score) => sum + score, 0) / scores.length }
  })
}
