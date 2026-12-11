/** Build the physical, cutoff-bounded Gate 4 partitions consumed by P4-RUN. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const BACKEND_ROOT = resolve(join(new URL(import.meta.url).pathname, '..', '..', '..', '..'));
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const G4 = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-S1R2-CODEX-20261024T062500Z');
const argv = process.argv.slice(2);
const arg = (name: string): string => {
  const index = argv.indexOf(`--${name}`);
  if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`);
  return argv[index + 1]!;
};
const OUT = resolve(arg('out-root'));
const CEILING = arg('ceiling');
const sha256 = (bytes: string | Buffer): string => createHash('sha256').update(bytes).digest('hex');
const writeJson = (path: string, value: unknown): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
};

const snapshotPath = join(G4, 'gold/gate4-snapshots.json');
const classificationPath = join(G4, 'gold/gate4-classifications.json');
const snapshotBytes = readFileSync(snapshotPath);
const classificationBytes = readFileSync(classificationPath);
const snapshotsRaw = JSON.parse(snapshotBytes.toString('utf8')) as { snapshots: Array<Record<string, unknown>> };
const classificationsRaw = JSON.parse(classificationBytes.toString('utf8')) as { records: Array<Record<string, unknown>> };

const snapshots = (snapshotsRaw.snapshots ?? []).filter((row) => String(row['decisionAt'] ?? '') <= CEILING);
const records = (classificationsRaw.records ?? []).filter((row) => String(row['decisionAt'] ?? '') <= CEILING);
if (snapshots.some((row) => String(row['decisionAt']) > CEILING)
  || records.some((row) => String(row['decisionAt']) > CEILING)) {
  throw new Error('P4_WINDOW_EXCEEDED: a post-ceiling Gate 4 row survived partitioning');
}
const decisionDates = snapshots.map((row) => String(row['decisionAt'])).sort();
if (decisionDates.length !== 36 || decisionDates[0] !== '2021-10-29' || decisionDates.at(-1) !== '2024-09-30') {
  throw new Error(`P4_BOUNDED_SELECTION_DENOMINATOR: observed ${decisionDates.length} dates ${decisionDates[0]}..${decisionDates.at(-1)}`);
}

writeJson(join(OUT, 'gate4-bounded', 'gate4-snapshots.json'), {
  schemaVersion: 'dividend_low_vol_stock_v3.p4-bounded-selection.v1',
  sourceRunId: 'P4-S1R2-CODEX-20261024T062500Z',
  dateMin: decisionDates[0],
  dateMax: decisionDates.at(-1),
  ceiling: CEILING,
  snapshots,
});
writeJson(join(OUT, 'gate4-bounded', 'gate4-classifications.json'), {
  schemaVersion: 'dividend_low_vol_stock_v3.p4-bounded-classifications.v1',
  sourceRunId: 'P4-S1R2-CODEX-20261024T062500Z',
  dateMin: records.map((row) => String(row['decisionAt'])).sort()[0] ?? null,
  dateMax: records.map((row) => String(row['decisionAt'])).sort().at(-1) ?? null,
  ceiling: CEILING,
  records,
});
writeJson(join(OUT, 'gate4-bounded', 'provenance.json'), {
  schemaVersion: 'dividend_low_vol_stock_v3.p4-bounded-gate4-provenance.v1',
  generatedBy: 'Codex',
  authority: 'explicit user authorization to generate physical partitions through 2024-09-30',
  workspaceRoot: REPO_ROOT.replace(/\\/g, '/'),
  sourceRunId: 'P4-S1R2-CODEX-20261024T062500Z',
  sourceFiles: [
    { path: 'gold/gate4-snapshots.json', sha256: sha256(snapshotBytes) },
    { path: 'gold/gate4-classifications.json', sha256: sha256(classificationBytes) },
  ],
  ceiling: CEILING,
  decisionDates: decisionDates.length,
  classificationRecords: records.length,
});
process.stdout.write(`P4 bounded Gate 4 partitions: ${decisionDates.length} decision dates, ${records.length} classifications\n`);
