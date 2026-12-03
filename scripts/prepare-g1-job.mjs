import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = os.homedir();
const base = path.join(home, '.local/share/fams-research');
const [jobId, mode] = process.argv.slice(2);
if (repo !== '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1'
  || !/^fams-g1-c0-[0-9]{3}$/.test(jobId || '')
  || !['inspect', 'isolation', 'timeout', 'component', 'smoke', 'navigation', 'controls', 'recovery', 'audit', 'served', 'report', 'ui', 'final'].includes(mode)) throw Error('G1_FIXED_INVOCATION_REQUIRED');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const audit = path.join(repo, 'docs/audits/platform-productization-2026-11-23-g1');
const ledger = path.join(audit, 'G1_RUN_LEDGER.jsonl');
fs.appendFileSync(ledger, JSON.stringify({ at: new Date().toISOString(), jobId, mode, phase: 'preparing', runCountIsAuditOnly: true }) + '\n');
const manifestPath = path.join(audit, 'G1_INPUT_MANIFEST.json');
const manifestBytes = fs.readFileSync(manifestPath);
if (hash(manifestBytes) !== 'da268ef4c6d2e6c46d27cdbe4e6990b8fe3721afe95ce05edb28add2a0da415a') throw Error('INPUT_ALLOWLIST_CHANGED');
const manifest = JSON.parse(manifestBytes.toString());
const toolchain = path.join(base, 'imports/fip-two-strategy-toolchain');
const toolchainSums = fs.readFileSync(path.join(toolchain, 'SHA256SUMS'));
if (hash(toolchainSums) !== '7caa941ec0fe94bd1bebae818099c1187d30fcf39f195cc4acd81a2682a51417') throw Error('TOOLCHAIN_CHANGED');
const scopes = spawnSync('systemctl', ['--user', 'list-units', '--all', '--no-legend', '--plain', 'fams-research-fams-g1-c0-*.scope'], { encoding: 'utf8' });
if (scopes.status !== 0) throw Error('SERIAL_SCOPE_STATE_UNKNOWN');
if (scopes.stdout.split('\n').some(line => /\b(active|activating|deactivating)\b/.test(line))) throw Error('G1_SERIAL_JOB_ALREADY_ACTIVE');
const baselineBytes = fs.readFileSync(path.join(audit, 'G1_SOURCE_BASELINE.json'));
if (hash(baselineBytes) !== 'b3af129deffa685664175cd76ee8e3260dec14185f0d32ca2795e0f736aa3e10') throw Error('SOURCE_BASELINE_CHANGED');
const baseline = JSON.parse(baselineBytes.toString());
const changedExisting = new Set(['frontend/src/App.tsx', 'frontend/src/navigation/workspaceNavigation.tsx', 'frontend/src/pages/Backtest.tsx']);
const additions = [
  'backend/src/platform/research-history/contracts.ts', 'backend/src/platform/research-history/inputs.ts',
  'backend/src/platform/research-history/repository.ts', 'backend/src/platform/research-history/projection.ts',
  'backend/src/platform/research-history/markdown.ts', 'backend/src/platform/research-history/registry.ts',
  'backend/src/platform/research-history/service.ts', 'backend/src/platform/research-history/router.ts',
  'backend/scripts/platform/verify-g1-history.ts', 'backend/scripts/platform/start-g1-preview-server.ts',
  'frontend/src/pages/ResearchHistoryWorkspace.tsx', 'frontend/src/pages/ResearchHistoryWorkspace.css',
  'frontend/src/services/researchHistoryService.ts', 'frontend/src/g1-preview/main.tsx', 'frontend/src/g1-preview/g1-preview.css',
  'frontend/g1-preview.html', 'frontend/vite.g1-preview.config.ts', 'scripts/verify-g1-history-ui.mjs',
  'scripts/prepare-g1-job.mjs', 'scripts/prepare-g1-result.mjs', 'scripts/run-g1-task.mjs',
  'scripts/run-g1-isolated.sh', 'scripts/research-sandbox.sh',
  'scripts/verify-g1-served.mjs',
];
const buildFiles = new Set(['backend/package.json', 'backend/package-lock.json', 'backend/tsconfig.json',
  'frontend/package.json', 'frontend/package-lock.json', 'frontend/index.html', 'frontend/tsconfig.json',
  'frontend/tsconfig.node.json', 'frontend/postcss.config.js', 'frontend/tailwind.config.js']);
const files = new Map();
function select(relative, expected) {
  if (path.isAbsolute(relative) || relative.split('/').includes('..') || /(^|\/)(\.env|node_modules|\.git)(\/|$)/.test(relative)) throw Error('PATH_REFUSED');
  const source = path.join(repo, relative), stat = fs.lstatSync(source);
  if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(source) !== source || stat.size > 16 * 1024 * 1024) throw Error(`UNSAFE_SOURCE:${relative}`);
  const data = fs.readFileSync(source), sha256 = hash(data);
  if (expected && sha256 !== expected) throw Error(`INPUT_HASH_CHANGED:${relative}`);
  files.set(relative, { path: relative, sha256, bytes: data.length });
}
let reportManifestSha256 = null;
if (mode === 'report') {
  const directory = 'docs/audits/platform-productization-2026-11-23-g1';
  const bytes = fs.readFileSync(path.join(audit, 'G1_REPORT_ASSET_MANIFEST.json'));
  reportManifestSha256 = hash(bytes);
  const reportManifest = JSON.parse(bytes.toString());
  const allowed = new Set(['G1_ACCEPTANCE_REPORT.html', 'G1_RUNTIME_ACCEPTANCE_SUMMARY.json',
    ...['component-results.json', 'g1-history-ui-verification.json', 'served-bundle.json', 'served-browser-cleanup.json', 'launcher-result.json',
      'g1-history-1440.png', 'g1-history-768.png', 'g1-history-390.png', 'g1-history-390-dividend.png',
      'g1-served-permanent-1440.png', 'g1-served-etf-1440.png', 'g1-served-qqq-1440.png', 'g1-served-dividend-1440.png', 'g1-served-leader-1440.png'].map(name => `evidence/${name}`)]);
  if (reportManifest.files.length !== allowed.size || new Set(reportManifest.files.map(row => row.path)).size !== allowed.size) throw Error('REPORT_ARTIFACT_SET_INVALID');
  for (const row of reportManifest.files) {
    if (!allowed.has(row.path) || !/^[a-f0-9]{64}$/.test(row.sha256)) throw Error('REPORT_ARTIFACT_REFUSED');
    select(`${directory}/${row.path}`, row.sha256);
  }
  select(`${directory}/G1_REPORT_ASSET_MANIFEST.json`, reportManifestSha256);
  select('scripts/run-g1-task.mjs');
  select('scripts/verify-g1-report.mjs');
} else {
  for (const row of baseline.files) {
    if (row.role === 'accepted_source_v14' || buildFiles.has(row.path)) select(row.path, changedExisting.has(row.path) ? undefined : row.sha256);
  }
  for (const relative of additions) select(relative);
  for (const row of manifest.inputRows) select(row.path, row.sha256);
  select('docs/audits/platform-productization-2026-11-23-g1/G1_INPUT_MANIFEST.json', hash(manifestBytes));
}
const rows = [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
for (const row of rows) {
  const command = row.path.endsWith('.mjs') ? [process.execPath, ['--check', path.join(repo, row.path)]]
    : row.path.endsWith('.sh') ? ['bash', ['-n', path.join(repo, row.path)]] : null;
  if (!command) continue;
  const check = spawnSync(command[0], command[1], { encoding: 'utf8', timeout: 10000 });
  if (check.status !== 0) throw Error(`STATIC_SYNTAX_REFUSED:${row.path}:${check.stderr || check.error}`);
}
// Verify actual mounted dependency bytes, not only the identity of their checksum list.
const toolchainCheck = spawnSync('sha256sum', ['--quiet', '-c', 'SHA256SUMS'], { cwd: toolchain, encoding: 'utf8', timeout: 180000, maxBuffer: 1024 * 1024 });
if (toolchainCheck.status !== 0) throw Error(`TOOLCHAIN_BYTES_INVALID:${toolchainCheck.stderr || toolchainCheck.stdout || toolchainCheck.error}`);
const treeBytes = directory => {
  let bytes = 0;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) bytes += fs.lstatSync(file).size;
    else bytes += entry.isDirectory() ? treeBytes(file) : fs.statSync(file).size;
  }
  return bytes;
};
let ownDiskBytes = 0;
for (const [directory, prefix] of [[path.join(base, 'jobs'), 'fams-g1-c0-'], [path.join(base, 'imports'), 'fams-g1-source-']]) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith(prefix)) ownDiskBytes += treeBytes(path.join(directory, entry.name));
  }
}
ownDiskBytes += treeBytes(repo);
const inputBytes = rows.reduce((n, row) => n + row.bytes, 0);
if (ownDiskBytes + inputBytes > 4 * 1024 ** 3) throw Error('G1_NEW_DISK_LIMIT_REACHED');
const preparing = fs.readFileSync(ledger, 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(row => row.phase === 'preparing');
const elapsedSinceFirstRunSeconds = Math.max(0, (Date.now() - Date.parse(preparing[0].at)) / 1000);
const stageStartedAt = '2026-11-23T03:38:43.000Z';
const stageElapsedSeconds = Math.max(0, (Date.now() - Date.parse(stageStartedAt)) / 1000);
// Codex + at most one implementation writer and one read-only reviewer; count idle time too.
const engineeringCostUpperBoundSeconds = stageElapsedSeconds * 3;
if (engineeringCostUpperBoundSeconds >= 8 * 3600) throw Error('G1_ENGINEERING_COST_REVIEW_REQUIRED');
const sums = rows.map(row => `${row.sha256}  ${row.path}\n`).join('');
const sourceDigest = hash(sums);
const source = path.join(base, 'imports', `fams-g1-source-${sourceDigest.slice(0, 20)}`);
if (!fs.existsSync(source)) {
  fs.mkdirSync(source, { mode: 0o700 });
  for (const row of rows) {
    const bytes = fs.readFileSync(path.join(repo, row.path));
    if (hash(bytes) !== row.sha256) throw Error('SOURCE_CHANGED_DURING_SNAPSHOT');
    const target = path.join(source, row.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes, { flag: 'wx', mode: 0o400 });
  }
  for (const relative of ['backend/node_modules', 'frontend/node_modules', 'dependencies/browser', 'dependencies/playwright-core']) {
    fs.mkdirSync(path.join(source, relative), { recursive: true });
  }
  fs.writeFileSync(path.join(source, 'SHA256SUMS'), sums, { flag: 'wx', mode: 0o400 });
} else if (hash(fs.readFileSync(path.join(source, 'SHA256SUMS'))) !== sourceDigest) throw Error('SNAPSHOT_COLLISION');
const job = path.join(base, 'jobs', jobId);
fs.mkdirSync(job, { mode: 0o700 }); fs.mkdirSync(path.join(job, '.sandbox-root'), { mode: 0o700 });
fs.writeFileSync(path.join(job, 'source-identity.json'), JSON.stringify({ stageId: 'FIP-G1-READONLY-WORKSPACE',
  jobId, mode, source, sourceDigest, files: rows.length, sourceBytes: rows.reduce((n, row) => n + row.bytes, 0),
  inputManifestSha256: hash(manifestBytes), toolchainManifestSha256: '7caa941ec0fe94bd1bebae818099c1187d30fcf39f195cc4acd81a2682a51417',
  baselineManifestSha256: hash(baselineBytes), selectionPolicy: mode === 'report' ? 'exact_derived_report_assets_and_driver_no_financial_inputs' : 'accepted_baseline_plus_exact_g1_paths',
  reportManifestSha256, financialInputMapping: mode !== 'report',
  toolchainBytesVerified: true, toolchainFilesVerified: toolchainSums.toString().trim().split('\n').length,
  accounting: { observedOwnDiskBytesBeforeRun: ownDiskBytes, diskLimitBytes: 4 * 1024 ** 3,
    elapsedSinceFirstRunSeconds, stageStartedAt, stageElapsedSeconds, maxConcurrentEngineeringActors: 3,
    engineeringCostUpperBoundSeconds, effectiveEngineeringLimitSeconds: 8 * 3600,
    elapsedPolicy: 'stage_wall_elapsed_including_idle_times_three_reserved_roles_not_exact_billable_time', serialScopeVerified: true },
  productionAllowed: false, network: 'private_namespace_loopback_only' }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
fs.appendFileSync(ledger, JSON.stringify({ at: new Date().toISOString(), jobId, mode, phase: 'snapshot_ready', sourceDigest,
  files: rows.length, sourceBytes: rows.reduce((n, row) => n + row.bytes, 0) }) + '\n');
process.stdout.write(source);
