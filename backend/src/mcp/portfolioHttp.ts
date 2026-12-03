import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createPublicPortfolioMcpServer } from './publicPortfolioServer.js'
import { portfolioMcpAuthService } from '../services/mcp/portfolioMcpAuthService.js'
import { PortfolioMcpOAuthError, portfolioMcpOAuthService } from '../services/mcp/portfolioMcpOAuthService.js'
import { parseControlJson } from '../platform/strategy-release/validate.js'
import type { PlatformWorkflowComposition } from '../services/investment-workflow/platformWorkflowComposition.js'

const firstHeader = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value

const configuredOrigins = () => new Set(String(process.env.FAMS_MCP_ALLOWED_ORIGINS || '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean))

const jsonRpcError = (reply: FastifyReply, statusCode: number, code: number, message: string) => reply
  .code(statusCode)
  .send({ jsonrpc: '2.0', id: null, error: { code, message } })

const validateOrigin = (request: FastifyRequest) => {
  const origin = firstHeader(request.headers.origin as string | string[] | undefined)
  if (!origin) return true
  return configuredOrigins().has(origin)
}

const bearerFailureCodes = new Set([
  'MCP_BEARER_TOKEN_REQUIRED',
  'MCP_BEARER_TOKEN_INVALID',
  'MCP_BEARER_TOKEN_EXPIRED',
  'MCP_BEARER_TOKEN_HAS_NO_SCOPES',
  'MCP_OAUTH_USER_NOT_FOUND',
])
const oauthFailureCodes = new Set([
  'MCP_OAUTH_TOKEN_INVALID',
  'MCP_OAUTH_INSUFFICIENT_SCOPE',
  'MCP_OAUTH_NOT_CONFIGURED',
  'MCP_OAUTH_JWKS_URI_UNSAFE',
  'MCP_OAUTH_JWKS_UNAVAILABLE',
  'MCP_OAUTH_JWKS_INVALID',
])

function authenticationFailure(reply: FastifyReply, error: unknown) {
  const message = error instanceof Error ? error.message : ''
  const oauth = error instanceof PortfolioMcpOAuthError ? error : null
  const knownFailure = oauth ? oauthFailureCodes.has(message) : bearerFailureCodes.has(message)
  if (!knownFailure) return jsonRpcError(reply, 500, -32002, 'MCP_AUTHENTICATION_UNAVAILABLE')
  const status = oauth?.statusCode ?? 401
  const challengeError = oauth?.oauthError ?? 'invalid_token'
  if ((status === 401 || status === 403) && challengeError !== 'server_error') {
    const challenge = portfolioMcpOAuthService.wwwAuthenticate({ error: challengeError, scopes: ['portfolio:read'] })
    if (challenge) reply.header('WWW-Authenticate', challenge)
  }
  return jsonRpcError(reply, status, -32002, message)
}

export async function publicPortfolioMcpHttpRouter(app: FastifyInstance, options: { platform?: PlatformWorkflowComposition | null } = {}) {
  if (options.platform) {
    app.removeContentTypeParser('application/json')
    app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => {
      try { done(null, parseControlJson(body as Buffer)) }
      catch { done(Object.assign(new Error('INVALID_OR_DUPLICATE_JSON'), { statusCode: 400 })) }
    })
  }
  app.get('/', async (_request, reply) => jsonRpcError(reply, 405, -32000, 'Method not allowed for stateless MCP transport'))
  app.delete('/', async (_request, reply) => jsonRpcError(reply, 405, -32000, 'Method not allowed for stateless MCP transport'))

  app.post('/', { bodyLimit: 14 * 1024 * 1024 }, async (request, reply) => {
    if (!validateOrigin(request)) return jsonRpcError(reply, 403, -32001, 'MCP origin is not allowed')

    let principal
    try {
      const authorization = firstHeader(request.headers.authorization as string | string[] | undefined)
      principal = await portfolioMcpAuthService.authenticateHttpBearer(authorization, Boolean(options.platform))
    } catch (error) {
      return authenticationFailure(reply, error)
    }
    try {
      portfolioMcpAuthService.assertRateLimit(principal)
    } catch (error) {
      if (error instanceof Error && error.message === 'MCP_RATE_LIMIT_EXCEEDED')
        return jsonRpcError(reply, 429, -32002, 'MCP_RATE_LIMIT_EXCEEDED')
      return jsonRpcError(reply, 500, -32002, 'MCP_AUTHENTICATION_UNAVAILABLE')
    }

    const server = createPublicPortfolioMcpServer(principal, {
      platform: options.platform?.forMcp(principal), strictLegacyInputs: Boolean(options.platform),
    })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    try {
      await server.connect(transport)
      reply.hijack()
      reply.raw.once('close', () => {
        void transport.close().catch(() => undefined)
        void server.close().catch(() => undefined)
      })
      await transport.handleRequest(request.raw, reply.raw, request.body)
      return reply
    } catch {
      await transport.close().catch(() => undefined)
      await server.close().catch(() => undefined)
      if (!reply.raw.headersSent) return jsonRpcError(reply, 500, -32603, 'Internal MCP server error')
      reply.raw.end()
      return reply
    }
  })
}
