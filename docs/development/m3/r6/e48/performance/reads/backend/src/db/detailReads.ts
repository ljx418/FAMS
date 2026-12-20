import { Prisma, type Operation, type OperationTask, type DailyReviewRun, type Advice,
  type AdviceAction, type AdviceExecution, type GridPlan, type GridOrderDraft, type Asset } from '@prisma/client'
import { getStartupReadiness } from '../startupRecovery.js'
import { databaseConfig, prisma } from './prisma.js'

type TaskDetail = Operation & { tasks: OperationTask[] }
type Action = AdviceAction & { asset: Asset | null; execution: AdviceExecution | null }
type Plan = Omit<GridPlan, 'investmentStrategyRunId'> & { asset: Asset; orders: GridOrderDraft[] }
type ReviewDetail = DailyReviewRun & {
  operation: Operation | null
  advice: (Advice & { actions: Action[] }) | null
  gridPlans: Plan[]
}

type Models = { Operation: Operation; OperationTask: OperationTask; DailyReviewRun: DailyReviewRun
  Advice: Advice; AdviceAction: AdviceAction; AdviceExecution: AdviceExecution
  GridPlan: Omit<GridPlan,'investmentStrategyRunId'>; GridOrderDraft: GridOrderDraft; Asset: Asset }
type Row = { kind: bigint | number; payload: string } & Record<string, unknown>
type Original<T> = () => Promise<T | null>

class LegacyEncoding extends Error {}
function requireShape(ok: unknown): asserts ok {
  if (!ok) throw new LegacyEncoding('Unsupported detail encoding')
}

// SQL text is built only from these fixed fragments and the generated schema.
// Floats need native columns: SQLite json_array can change significant digits.
function projection<K extends keyof Models>(name: K, alias: string) {
  const model = Prisma.dmmf.datamodel.models.find(m => m.name === name)
  requireShape(model && !model.dbName && /^[a-z]$/.test(alias))
  const scalar: string[] = []
  const native: string[] = []
  const fields = model.fields.filter(f => f.kind !== 'object'
    && !(name === 'GridPlan' && f.name === 'investmentStrategyRunId')).map(f => {
    requireShape(f.kind === 'scalar' && !f.dbName && !f.isList && /^\w+$/.test(f.name))
    const col = alias + '."' + f.name + '"'
    const slot = f.type === 'Float' ? 'n' + (native.push(col) - 1) : scalar.push(col) - 1
    return { name: f.name, type: f.type, required: f.isRequired, slot }
  })
  requireShape(native.length <= 5)
  while (native.length < 5) native.push('NULL')
  return {
    select(kind: number, from: string, order?: string) {
      const seq = order ? 'row_number() OVER (ORDER BY ' + order + ')' : '0'
      return 'SELECT ' + kind + ' AS kind, json_array(' + scalar.join(',') + ') AS payload, '
        + native.map((v, i) => v + ' AS n' + i).join(', ') + ', ' + seq + ' AS seq FROM ' + from
    },
    decode(row: Row): Models[K] {
      const tuple: unknown = JSON.parse(row.payload)
      requireShape(Array.isArray(tuple) && tuple.length === scalar.length)
      const values: Record<string, unknown> = {}
      for (const { name, type, required, slot } of fields) {
        const v: unknown = typeof slot === 'string' ? row[slot] : tuple[slot]
        if (v === null) requireShape(!required)
        else if (type === 'DateTime') requireShape(typeof v === 'number' && Number.isSafeInteger(v) && Math.abs(v) <= 8640000000000000)
        else if (type === 'Boolean') requireShape(v === 0 || v === 1)
        else if (type === 'String') requireShape(typeof v === 'string')
        else if (type === 'Float') requireShape(Number.isFinite(v))
        else requireShape(type === 'Int' && typeof v === 'number' && Number.isInteger(v) && v >= -2147483648 && v <= 2147483647)
        values[name] = v === null ? null : type === 'DateTime' ? new Date(v as number) : type === 'Boolean' ? v === 1 : v
      }
      return values as Models[K]
    },
  }
}

function describe() {
  const operation = projection('Operation', 'o')
  const task = projection('OperationTask', 't')
  const review = projection('DailyReviewRun', 'r')
  const advice = projection('Advice', 'a')
  const action = projection('AdviceAction', 'b')
  const execution = projection('AdviceExecution', 'x')
  const grid = projection('GridPlan', 'g')
  const draft = projection('GridOrderDraft', 'd')
  const asset = projection('Asset', 's')
  const union = (...parts: string[]) => Prisma.raw(parts.join(' UNION ALL ') + ' ORDER BY kind, seq')
  const taskSql = union(
    operation.select(0, 'picked o'),
    task.select(1, 'picked o JOIN OperationTask t ON t.operationId=o.id', 't.createdAt,t.chunkIndex'),
  )
  const reviewSql = union(
    review.select(0, 'picked r'),
    operation.select(1, 'picked r JOIN Operation o ON o.id=r.operationId'),
    advice.select(2, 'picked r JOIN Advice a ON a.id=r.adviceId'),
    action.select(3, 'actions b', 'b.createdAt'),
    execution.select(4, 'actions b JOIN AdviceExecution x ON x.adviceActionId=b.id'),
    grid.select(5, 'plans g'),
    draft.select(6, 'plans g JOIN GridOrderDraft d ON d.gridPlanId=g.id', 'd.side,d.level'),
    asset.select(7, 'Asset s WHERE s.id IN (SELECT assetId FROM plans UNION SELECT assetId FROM actions)'),
  )
  return { operation, task, review, advice, action, execution, grid, draft, asset, taskSql, reviewSql }
}

// Only the static description survives a request. Use the original scoped ORM
// during drain or without a writer. SQL and fence errors must still propagate.
type Shape = ReturnType<typeof describe>
let schema: Shape | undefined
async function read<T>(id: string, userId: string | undefined, original: Original<T>,
  query: (shape: Shape, owner: string) => Promise<T | null>) {
  if (databaseConfig.kind !== 'sqlite' || typeof id !== 'string' || !id || typeof userId !== 'string' || !userId) return original()
  const state = getStartupReadiness()
  if (!state.writerLockValid || state.stopping) return original()
  try {
    return await query(schema ??= describe(), userId)
  } catch (error) {
    if (error instanceof LegacyEncoding) return original()
    throw error
  }
}

export function readTaskDetail(id: string, userId: string | undefined, original: Original<TaskDetail>) {
  return read(id, userId, original, async (shape, owner) => {
    const rows = await prisma.$queryRaw<Row[]>`WITH picked AS (
      SELECT * FROM Operation WHERE id=${id} AND userId=${owner}
    ) ${shape.taskSql}`
    if (!rows.length) return null
    requireShape(Number(rows[0].kind) === 0)
    const operation = shape.operation.decode(rows[0])
    requireShape(operation.id === id && operation.userId === owner)
    const tasks = rows.slice(1).map(row => {
      requireShape(Number(row.kind) === 1)
      const task = shape.task.decode(row)
      requireShape(task.operationId === id)
      return task
    })
    return { ...operation, tasks }
  })
}

export function readReviewDetail(id: string, userId: string, original: Original<ReviewDetail>) {
  return read(id, userId, original, async (shape, owner) => {
    const rows = await prisma.$queryRaw<Row[]>`WITH picked AS (
      SELECT * FROM DailyReviewRun WHERE id=${id} AND userId=${owner}
    ), plans AS (
      SELECT g.* FROM picked r JOIN GridPlan g ON g.dailyReviewRunId=r.id
    ), actions AS (
      SELECT b.* FROM picked r JOIN Advice a ON a.id=r.adviceId JOIN AdviceAction b ON b.adviceId=a.id
    ) ${shape.reviewSql}`
    if (!rows.length) return null
    const groups = Array.from({ length: 8 }, () => [] as Row[])
    for (const row of rows) {
      const group = groups[Number(row.kind)]
      requireShape(group)
      group.push(row)
    }
    requireShape(groups[0].length === 1 && groups[1].length <= 1 && groups[2].length <= 1)
    const review = shape.review.decode(groups[0][0])
    requireShape(review.id === id && review.userId === owner)
    const operation = groups[1].length ? shape.operation.decode(groups[1][0]) : null
    const advice = groups[2].length ? shape.advice.decode(groups[2][0]) : null
    requireShape((operation?.id ?? null) === review.operationId && (advice?.id ?? null) === review.adviceId)
    const assets = new Map(groups[7].map(shape.asset.decode).map(a => [a.id, a]))
    const executions = new Map(groups[4].map(shape.execution.decode).map(e => [e.adviceActionId, e]))
    const actions = groups[3].map(shape.action.decode).map(a => ({
      ...a, asset: a.assetId === null ? null : assets.get(a.assetId) ?? null, execution: executions.get(a.id) ?? null,
    }))
    const byGrid = new Map<string, GridOrderDraft[]>()
    for (const row of groups[6]) {
      const draft = shape.draft.decode(row)
      const orders = byGrid.get(draft.gridPlanId)
      if (orders) orders.push(draft)
      else byGrid.set(draft.gridPlanId, [draft])
    }
    const gridPlans = groups[5].map(shape.grid.decode).map(g => {
      const asset = assets.get(g.assetId)
      requireShape(asset)
      return { ...g, asset, orders: byGrid.get(g.id) ?? [] }
    })
    // The service enforces ownership of every nested object and redacts the
    // report. Do not silently drop a mismatched record in any of these joins.
    return { ...review, operation, advice: advice ? { ...advice, actions } : null, gridPlans }
  })
}
