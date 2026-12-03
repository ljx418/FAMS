export type BreadthWeighting = 'stock' | 'industry'
export function breadthRatio(rows: readonly { groupId: string; above: boolean }[], weighting: BreadthWeighting = 'stock'): number {
  if (!rows.length || rows.some(row => !row.groupId || typeof row.above !== 'boolean')) throw new Error('Invalid breadth universe')
  if (weighting === 'stock') return rows.reduce((sum, row) => sum + Number(row.above), 0) / rows.length
  if (weighting !== 'industry') throw new Error('Invalid breadth weighting')
  const groups = new Map<string, { above: number; count: number }>()
  for (const row of rows) {
    const group = groups.get(row.groupId) || { above: 0, count: 0 }
    group.above += Number(row.above); group.count++; groups.set(row.groupId, group)
  }
  return [...groups.values()].reduce((sum, group) => sum + group.above / group.count, 0) / groups.size
}
