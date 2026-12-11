import Fastify from 'fastify';
import cors from '@fastify/cors';

import { prisma } from '../../../src/db/prisma.js';
import { errorHandler } from '../../../src/middleware/errorHandler.js';
import { researchDividendLowVolV3Routes } from '../../../src/routes/researchDividendLowVolV3.js';

const port = Number(process.env['PORT'] ?? '4198');
if (!Number.isInteger(port) || port < 1024) throw new Error('a valid isolated test port is required');
if (!process.env['DATABASE_URL']?.includes('dlv3-u2-ui-')) throw new Error('the UI verifier requires an isolated disposable database');

const app = Fastify({ logger: false });
app.setErrorHandler(errorHandler);
await app.register(cors, { origin: true });
await app.register(researchDividendLowVolV3Routes, { prefix: '/api/v1/research/dividend-low-vol-v3' });
await app.get('/health', async () => ({ status: 'ok', database: 'ok', operations: { runningOperations: 0, queuedOperations: 0 }, service: 'dlv3-u2-ui-real-api' }));
await app.listen({ port, host: '127.0.0.1' });

const shutdown = async (): Promise<void> => {
  await app.close();
  await prisma.$disconnect();
};
process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });
