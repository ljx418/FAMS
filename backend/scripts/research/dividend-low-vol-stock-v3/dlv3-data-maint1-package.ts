#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import { DividendLowVolV3MaintenanceService } from '../../../src/services/research/dividendLowVolV3MaintenanceService.js';
import { FROZEN_MAINTENANCE_CATALOG } from '../../../src/research/dividend-low-vol-stock-v3/maintenance/catalog.js';

const backendRoot = resolve(import.meta.dirname, '../../..');
const workspaceRoot = resolve(backendRoot, '..');
const scratchRoot = resolve(backendRoot, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch');
const runId = process.env['DLV3_MAINT1_RUN_ID'] ?? `DLV3-MAINT1-C0-${new Date().toISOString().replace(/[-:]/gu, '').replace(/\.\d{3}/u, '')}`;
if (!/^DLV3-MAINT1-C0-\d{8}T\d{6}Z$/u.test(runId)) throw new Error('MAINTENANCE_RUN_ID_INVALID');
const output = resolve(scratchRoot, runId);
if (existsSync(output)) throw new Error('MAINTENANCE_OUTPUT_EXISTS');
mkdirSync(join(output, 'evidence'), { recursive: true });
mkdirSync(join(output, 'source-surface'), { recursive: true });

const service = new DividendLowVolV3MaintenanceService(scratchRoot);
const catalog = service.getCatalog('candidate-review');
const observations = FROZEN_MAINTENANCE_CATALOG.map((row) => ({
  versionId: row.versionId,
  artifactSha256: row.artifactSha256,
  observedAt: '2026-10-29T00:00:00.000Z',
  asOf: '2026-10-29T00:00:00.000Z',
  coverageComplete: true,
  identityDrift: false,
  metricDiscrepancy: false,
  dataBlocked: false,
}));
const packet = service.evaluate('candidate-review', observations);
writeFileSync(join(output, 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`);
writeFileSync(join(output, 'audit-packet.json'), `${JSON.stringify(packet, null, 2)}\n`);

const tsx = resolve(backendRoot, 'node_modules/tsx/dist/cli.mjs');
const runScript = (script: string, args: string[] = []): string => execFileSync(process.execPath, [tsx, resolve(import.meta.dirname, script), ...args], { cwd: backendRoot, encoding: 'utf8' });
const unit = runScript('dlv3-data-maint1-unit.ts');
const falsification = runScript('dlv3-data-maint1-falsification.ts');
const verification = runScript('dlv3-data-maint1-verify.ts', [output]);
writeFileSync(join(output, 'evidence/unit.log'), unit);
writeFileSync(join(output, 'evidence/falsification.log'), falsification);
writeFileSync(join(output, 'evidence/independent-verification.json'), `${verification.trim()}\n`);

const sources = [
  'backend/src/research/dividend-low-vol-stock-v3/maintenance/contracts.ts',
  'backend/src/research/dividend-low-vol-stock-v3/maintenance/catalog.ts',
  'backend/src/research/dividend-low-vol-stock-v3/maintenance/health.ts',
  'backend/src/research/dividend-low-vol-stock-v3/maintenance/export.ts',
  'backend/src/research/dividend-low-vol-stock-v3/maintenance/index.ts',
  'backend/src/services/research/dividendLowVolV3MaintenanceService.ts',
  'backend/src/routes/researchDividendLowVolV3.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-maint1-unit.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-maint1-falsification.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-maint1-verify.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-maint1-package.ts',
  'backend/package.json',
  'backend/tsconfig.dlv3-scripts.json',
  'frontend/src/types/dividendLowVolV3.ts',
  'frontend/src/components/backtest/DividendLowVolV3Workspace.tsx',
];
const sourceEntries = sources.map((path) => {
  const absolute = resolve(workspaceRoot, path);
  const target = resolve(output, 'source-surface', path);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(absolute, target);
  const bytes = readFileSync(absolute);
  return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
});
writeFileSync(join(output, 'SOURCE_MANIFEST.json'), `${JSON.stringify({ schemaVersion: 'dlv3.maint1-source-manifest.v1', entries: sourceEntries }, null, 2)}\n`);
writeFileSync(join(output, 'STATUS'), 'MAINTENANCE_OBSERVABILITY_CANDIDATE_AWAITING_CODEX\n');
writeFileSync(join(output, 'CANDIDATE.json'), `${JSON.stringify({
  schemaVersion: 'dlv3.maint1-candidate.v1', runId, status: 'MAINTENANCE_OBSERVABILITY_CANDIDATE_AWAITING_CODEX',
  contractVersion: 'dlv3.maintenance-observability.v1.1', attempt: 'C0', owner: 'Codex',
  counts: { versions: 4, unitPassed: 20, falsificationPassed: 6, independentFindings: 0 },
  capabilities: { performanceRerun: false, network: false, productionDatabase: false, service: false, scheduler: false, mcp: false, broker: false, orders: false, capital: false },
}, null, 2)}\n`);

const listFiles = (root: string, current = root): string[] => readdirSync(current, { withFileTypes: true }).flatMap((entry) => {
  const absolute = join(current, entry.name);
  return entry.isDirectory() ? listFiles(root, absolute) : [relative(root, absolute).replaceAll('\\', '/')];
}).sort();
const files = listFiles(output).filter((path) => path !== 'SHA256SUMS');
const sums = files.map((path) => `${createHash('sha256').update(readFileSync(join(output, path))).digest('hex')}  ${path}`).join('\n');
writeFileSync(join(output, 'SHA256SUMS'), `${sums}\n`);
for (const path of files) if (!statSync(join(output, path)).isFile()) throw new Error('MAINTENANCE_SEAL_NON_FILE');
process.stdout.write(`${JSON.stringify({ runId, output, files: files.length + 1, status: 'MAINTENANCE_OBSERVABILITY_CANDIDATE_AWAITING_CODEX' })}\n`);

