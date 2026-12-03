import 'dotenv/config'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { initializePrisma, prisma } from '../db/prisma.js'
import { createPublicPortfolioMcpServer } from './publicPortfolioServer.js'
import { portfolioMcpAuthService } from '../services/mcp/portfolioMcpAuthService.js'
import { createNormalStdioProxy } from '../platform/account-context/normalStdioProxy.js'
import { createPlatformStdioTransport } from '../platform/account-context/mcpServer.js'

async function main() {
  const principal = portfolioMcpAuthService.localPrincipal()
  const enabled = process.env.FAMS_PLATFORM_STDIO_ENABLED === 'true'
  let platform
  if (enabled && process.env.FAMS_PLATFORM_STDIO_BASE && process.env.FAMS_PLATFORM_STDIO_BEARER
    && process.env.FAMS_PLATFORM_STDIO_ACCOUNT_IDS && principal.scopes.has('platform:read')) {
    try {
      platform = await createNormalStdioProxy({
        base: process.env.FAMS_PLATFORM_STDIO_BASE, bearer: process.env.FAMS_PLATFORM_STDIO_BEARER,
        expectedPrincipalId: principal.userId, accounts: process.env.FAMS_PLATFORM_STDIO_ACCOUNT_IDS.split(','),
        write: principal.scopes.has('platform:write') && process.env.FAMS_PLATFORM_STDIO_WRITE === 'true',
      })
    } catch {
      process.stderr.write('PLATFORM_STDIO_BINDING_UNAVAILABLE\n')
    }
  }
  if (!enabled) await initializePrisma()
  const server = createPublicPortfolioMcpServer(principal, {
    platform, strictLegacyInputs: enabled, beforeLegacyCall: enabled ? initializePrisma : undefined,
  })
  const transport = enabled ? createPlatformStdioTransport(process.stdin, process.stdout, 14 * 1024 * 1024) : new StdioServerTransport()
  await server.connect(transport)

  const shutdown = async () => {
    await server.close().catch(() => undefined)
    await prisma.$disconnect().catch(() => undefined)
    process.exit(0)
  }
  process.once('SIGINT', () => { void shutdown() })
  process.once('SIGTERM', () => { void shutdown() })
}

main().catch((error) => {
  process.stderr.write(`Portfolio MCP failed to start: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})
