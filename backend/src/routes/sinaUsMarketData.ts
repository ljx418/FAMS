import type { FastifyInstance } from 'fastify';
import { configuredSinaUsMarketDataService, SinaDataError, type SinaUsMarketDataService } from '../services/market-data/sinaUsMarketDataService.js';

export async function sinaUsMarketDataRoutes(app: FastifyInstance, options: { service?: SinaUsMarketDataService } = {}): Promise<void> {
  const service = (): SinaUsMarketDataService => options.service ?? configuredSinaUsMarketDataService();
  const respond = (fn: () => unknown, reply: { code: (n: number) => { send: (b: unknown) => unknown }; send: (b: unknown) => unknown }): unknown => {
    try { return reply.send(fn()); }
    catch (e) {
      if (e instanceof SinaDataError) return reply.code(e.statusCode).send({ error: e.code });
      throw e;
    }
  };
  app.get('/status', async (_request, reply) => respond(() => service().status(), reply));
  app.get('/daily/:symbol', async (request, reply) => respond(() => service().daily(
    (request.params as { symbol: string }).symbol, request.query as Record<string, unknown>), reply));
}
