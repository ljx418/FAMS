import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { Transform, type Readable, type Writable } from 'node:stream'
import { z } from 'zod'
import { idSchema, mutationSchema, mutationV2Schema, executionBoundary, parseStrictJson } from './contracts.js'
import { intakeSchema } from './intake.js'
import { captureSchema } from './capture.js'
import {operationAuditQuerySchema} from './operationAudit.js'
import type { PlatformPrincipal, TwoStrategyApplicationService } from '../../services/investment-workflow/twoStrategyApplicationService.js'
import { bindPlatformUseCases, type PlatformRuntime, type PlatformUseCases } from './platformUseCases.js'
const publicExecutionBoundary={planDraftOnly:true,...executionBoundary} as const


export const platformMcpActionTools = {
  platform_preview_facts: 'previewFacts', portfolio_screenshot_confirm: 'confirmFacts',
  platform_preview_assignment: 'previewAssignment', platform_confirm_assignment: 'confirmAssignment',
  platform_preview_policy: 'previewPolicy', platform_activate_policy: 'activatePolicy',
  portfolio_review_start: 'startRun', portfolio_review_cancel: 'cancelRun',
  portfolio_plan_save_decision: 'decidePlan', platform_preview_execution: 'previewExecution',
  portfolio_execution_confirm: 'confirmExecution',
} as const

export function createPlatformStdioTransport(input: Readable, output: Writable, limit = 1048576) {
  let pending = Buffer.alloc(0)
  const checked = new Transform({ transform(chunk, _encoding, callback) {
    pending = Buffer.concat([pending, chunk])
    for (let end = pending.indexOf(10); end >= 0; end = pending.indexOf(10)) {
      if (end > limit) return callback(new Error('JSON_BODY_LIMIT'))
      const line = pending.subarray(0, end); pending = pending.subarray(end + 1)
      if (!line.toString().trim()) continue
      try {
        parseStrictJson(new TextDecoder('utf-8', { fatal: true }).decode(line))
        this.push(Buffer.concat([line, Buffer.from('\n')]))
      } catch {
        output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'INVALID_OR_DUPLICATE_JSON' } }) + '\n')
      }
    }
    if (pending.length > limit) return callback(new Error('JSON_BODY_LIMIT'))
    callback()
  } })
  input.pipe(checked)
  return new StdioServerTransport(checked, output)
}

const outcome = async (work: () => Promise<unknown>): Promise<CallToolResult> => {
    try {
      const value = await work() as Record<string, unknown>
      return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value }
    } catch (error) {
      const code = error instanceof Error && /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : 'PLATFORM_REQUEST_INVALID'
      return { isError: true, content: [{ type: 'text', text: code }], structuredContent: { code, executionBoundary: publicExecutionBoundary } }
    }
}

export function registerPlatformV2Tools(server: McpServer, port: PlatformUseCases) {
  server.registerTool('platform_v2_capabilities', { inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true } },
    () => outcome(() => port.capabilities()))
  server.registerTool('platform_v2_data_operations', {inputSchema:z.object({accountId:idSchema}).strict(),annotations:{readOnlyHint:true}},
    ({accountId})=>outcome(()=>port.getDataOperations(accountId)))
  server.registerTool('platform_v2_operation_audit', {inputSchema:operationAuditQuerySchema,annotations:{readOnlyHint:true}},
    query=>outcome(()=>port.getOperationAudit(query)))
  server.registerTool('platform_v2_transition_workspaces', {inputSchema:z.object({}).strict(),annotations:{readOnlyHint:true}},
    ()=>outcome(()=>port.getTransitionWorkspaces()))
  server.registerTool('platform_v2_transition',{inputSchema:z.object({accountId:idSchema}).strict(),annotations:{readOnlyHint:true}},
    ({accountId})=>outcome(()=>port.getTransition(accountId)))
  server.registerTool('platform_v2_transition_history',{inputSchema:z.object({accountId:idSchema,
    kind:z.enum(['policy','plan','decision','obligation','reconciliation']),limit:z.number().int().min(1).max(100).optional(),
    cursor:z.string().optional(),entityId:idSchema.optional()}).strict(),annotations:{readOnlyHint:true}},
    ({accountId,kind,limit,cursor,entityId})=>outcome(()=>port.getTransitionHistory(accountId,kind,limit,cursor,entityId)))
  server.registerTool('platform_v2_observations', { inputSchema: z.object({ accountId: idSchema }).strict(), annotations: { readOnlyHint: true } },
    ({ accountId }) => outcome(() => port.getObservations(accountId)))
  server.registerTool('platform_v2_prepare_facts', { inputSchema: { input: intakeSchema }, annotations: { readOnlyHint: true } },
    ({ input }) => outcome(() => port.prepareIntake(input)))
  server.registerTool('platform_v2_prepare_capture',{inputSchema:{input:captureSchema},annotations:{readOnlyHint:true}},
    ({input},extra)=>outcome(()=>port.prepareCapture(input,'mcp',extra.signal)))
  server.registerTool('platform_v2_context', { inputSchema: { accountId: z.string(), instanceId: z.string().optional() }, annotations: { readOnlyHint: true } },
    ({ accountId, instanceId }) => outcome(() => port.getContextV2(accountId, instanceId)))
  server.registerTool('platform_v2_performance',{inputSchema:{accountId:z.string(),currency:z.enum(['CNY','HKD','USD']),
    start:z.string(),end:z.string(),basketId:z.string().optional(),strategyKey:z.string().optional()},annotations:{readOnlyHint:true}},
    (query)=>outcome(()=>port.getPerformanceV2(query)))
  server.registerTool('platform_v2_history', { inputSchema: { accountId: z.string(), instanceId: z.string(), limit: z.number().int().min(1).max(100).optional(), cursor: z.string().optional() }, annotations: { readOnlyHint: true } },
    ({ accountId, instanceId, limit, cursor }) => outcome(() => port.getHistoryV2(accountId, instanceId, limit, cursor)))
  server.registerTool('platform_v2_account_history', { inputSchema: {accountId:z.string(),kind:z.enum(['assignment','holding']),
    instanceId:z.string().optional(),limit:z.number().int().min(1).max(100).optional(),cursor:z.string().optional()},annotations:{readOnlyHint:true}},
    ({accountId,kind,instanceId,limit,cursor})=>outcome(()=>port.getAccountHistoryV2(accountId,kind,limit,cursor,instanceId)))
  server.registerTool('platform_v2_run', { inputSchema: { accountId: z.string(), instanceId: z.string(), runId: z.string() }, annotations: { readOnlyHint: true } },
    ({ accountId, instanceId, runId }) => outcome(() => port.getRunV2(accountId, instanceId, runId)))
  server.registerTool('platform_v2_action', { inputSchema: { request: mutationV2Schema }, annotations: { readOnlyHint: false, destructiveHint: false } },
    ({ request }) => outcome(() => port.mutate(request)))
  server.registerResource('platform-account-observations', new ResourceTemplate('fams-account://{accountId}/observations', { list: undefined }),
    { mimeType: 'application/json' }, async (uri, variables) => {
      const value = await port.getObservations(idSchema.parse(variables.accountId))
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(value) }] }
    })
}

export function createTwoStrategyMcpServer(principal: PlatformPrincipal, application: TwoStrategyApplicationService | null,
  runtime: PlatformRuntime = { application }) {
  const server = new McpServer({ name: 'fams-two-strategy-candidate', version: '1.0.0' })
  registerPlatformV2Tools(server, bindPlatformUseCases(runtime, principal))
  if (!application) return server
  for (const name of ['portfolio_get_current_state', 'portfolio_review_preflight'] as const) {
    server.registerTool(name, { inputSchema: { accountId: z.string() }, annotations: { readOnlyHint: true } },
      ({ accountId }) => outcome(() => name === 'portfolio_get_current_state' ? application.getContext(principal, accountId) : application.getReadiness(principal, accountId)))
  }
  server.registerTool('portfolio_review_get', { inputSchema: { accountId: z.string(), runId: z.string() }, annotations: { readOnlyHint: true } },
    ({ accountId, runId }) => outcome(() => application.getRun(principal, accountId, runId)))
  server.registerTool('platform_history', { inputSchema: { accountId: z.string(), limit: z.number().int().min(1).max(100).optional(), cursor: z.string().optional() }, annotations: { readOnlyHint: true } },
    ({ accountId, limit, cursor }) => outcome(() => application.getHistory(principal, accountId, limit, cursor)))
  for (const [name, action] of Object.entries(platformMcpActionTools)) {
    server.registerTool(name, { inputSchema: { request: mutationSchema }, annotations: { readOnlyHint: false, destructiveHint: false } },
      ({ request }) => outcome(async () => {
        if (request.action !== action) throw Error('TOOL_ACTION_MISMATCH')
        return application.mutate(principal, request)
      }))
  }
  server.registerResource('platform-account', new ResourceTemplate('fams-account://{accountId}/context', { list: undefined }),
    { mimeType: 'application/json' },
    async (uri, variables) => {
      const value = await application.getContext(principal, String(variables.accountId))
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(value) }] }
    })
  return server
}
