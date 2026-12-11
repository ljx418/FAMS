#!/usr/bin/env node
/**
 * DLV3-G2-R2 — assemble the FINAL corrective scratch package.
 *
 * G2-R2-06 requires the package to seal the ACTUAL BYTES of the verifier and
 * every DLV3 source it can reach, or content-addressed blobs that can be
 * restored independently. A path + hash list with no recoverable bytes is not
 * replayable, so this writes a `source-snapshot/` tree containing every
 * reachable source file's bytes, plus a manifest that maps path -> sha256 and
 * is itself sealed.
 *
 * It publishes NO candidate: it only writes
 * `corrective-reviews/P2-G2-final-corrective-<UTC>/`.
 */

import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_ROOT = join(BACKEND_ROOT, '..');
const AUDIT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const RUN_ROOT = arg('root', join(AUDIT, 'l1-runs', RUN_ID ?? ''));
const OUT = arg('out', join(AUDIT, 'corrective-reviews', `P2-G2-final-corrective-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, 'Z')}`));

const canonical = (v: unknown): string => `${canonicalJson(v)}\n`;
const sha256 = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const shaFile = (p: string): string => sha256(readFileSync(p));
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

function seal(dir: string): string[] {
  const files: string[] = [];
  const rec = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) rec(p); else files.push(relative(dir, p).split(/[\\/]/).join('/'));
    }
  };
  rec(dir);
  const sealed = files.filter((f) => f !== 'SHA256SUMS').sort();
  writeFileSync(join(dir, 'SHA256SUMS'), `${sealed.map((f) => `${shaFile(join(dir, f))}  ${f}`).join('\n')}\n`, 'utf8');
  return sealed;
}

function main(): number {
  if (existsSync(OUT)) { process.stderr.write(`REFUSED: ${OUT} already exists\n`); return 2; }
  mkdirSync(OUT, { recursive: true });

  const silver = readJson<{
    datasetHash: string; identities: { decisionPrice: { count: number }; tradeState: { count: number }; corePit: { count: number; perField: Record<string, number> } };
    universe: { materializedSymbolCount: number; anchorPresent: boolean }; domains: Record<string, unknown>;
  }>(join(RUN_ROOT, 'silver/dataset-manifest.json'));
  const coverage = readJson<{
    metrics: Array<{ id: string; verdict: string; numerator: number; denominator: number; coveragePct: number; thresholdPct: number; denominatorSource: string }>;
    fieldCoverage: Array<{ fieldId: string; unit: string; scope: string; expected: number; verified: number; missing: number; invalid: number; conflict: number; unknown: number; notEvaluable: number; coveragePct: number | null; status: string }>;
    denominators: { decisionPrice: { count: number }; tradeState: { count: number }; corePit: { count: number }; fieldDenominatorSum: number; gateDenominatorEqualsCorePit: boolean };
    notEvaluableFields: string[]; completelyMissingDomains: string[]; overall: string;
  }>(join(RUN_ROOT, 'gold/coverage-L1.json'));
  const fals = readJson<{ total: number; passed: number; failed: number; skipped: number; cases: Array<Record<string, unknown>> }>(join(RUN_ROOT, 'gold/falsification-L1.json'));
  const blocked = readJson<{ blockingCount: number; items: Array<Record<string, unknown>> }>(join(RUN_ROOT, 'gold/blocked-data-items-L1.json'));
  const discrepancy = readJson<{ partitionConservation: Record<string, unknown>; factAccounting: Record<string, unknown> }>(join(RUN_ROOT, 'gold/discrepancy-L1.json'));

  // ------------------------------------------- source snapshot (replayable bytes)
  const sourceRoots = [
    'backend/src/research/dividend-low-vol-stock-v3',
    'backend/scripts/research/dividend-low-vol-stock-v3',
    'backend/package.json', 'backend/tsconfig.dlv3-scripts.json',
  ];
  const snapRoot = join(OUT, 'source-snapshot');
  const snapshot: Array<{ path: string; sha256: string; bytes: number; snapshot: string }> = [];
  for (const r of sourceRoots) {
    const abs = join(REPO_ROOT, r);
    if (!existsSync(abs)) continue;
    if (statSync(abs).isDirectory()) {
      const rec = (d: string): void => {
        for (const n of readdirSync(d).sort()) {
          const p = join(d, n);
          if (statSync(p).isDirectory()) rec(p);
          else if (/\.(ts|json|py)$/.test(n)) {
            const rel = relative(REPO_ROOT, p).split(/[\\/]/).join('/');
            const dest = join(snapRoot, rel);
            mkdirSync(dirname(dest), { recursive: true });
            cpSync(p, dest);
            snapshot.push({ path: rel, sha256: shaFile(p), bytes: statSync(p).size, snapshot: relative(OUT, dest).split(/[\\/]/).join('/') });
          }
        }
      };
      rec(abs);
    } else {
      const rel = relative(REPO_ROOT, abs).split(/[\\/]/).join('/');
      const dest = join(snapRoot, rel);
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(abs, dest);
      snapshot.push({ path: rel, sha256: shaFile(abs), bytes: statSync(abs).size, snapshot: relative(OUT, dest).split(/[\\/]/).join('/') });
    }
  }
  snapshot.sort((a, b) => (a.path < b.path ? -1 : 1));
  writeFileSync(join(snapRoot, 'SOURCE_SNAPSHOT.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.source-snapshot.v1',
    runId: RUN_ID,
    purpose: 'the ACTUAL BYTES of every DLV3 source the verifier can reach, so the corrective is replayable without git',
    restore: 'copy source-snapshot/<path> back over <path> from the repository root',
    fileCount: snapshot.length,
    files: snapshot,
  }), 'utf8');

  // ------------------------------------------------------------------ artefacts
  const write = (name: string, body: unknown): void => writeFileSync(join(OUT, name), canonical(body), 'utf8');
  write('changed-files.json', {
    schemaVersion: 'dividend_low_vol_stock_v3.changed-files.v2', runId: RUN_ID,
    note: 'DLV3 P2/G2 final corrective. No candidate was published; no historical candidate, Codex document or P1 artefact was modified.',
    files: [
      'backend/src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.ts (NEW: the FieldEvaluation contract and the E01..E17 evaluators)',
      'backend/src/research/dividend-low-vol-stock-v3/data/l1-identities.ts (per-field frozen identity shapes)',
      'backend/src/research/dividend-low-vol-stock-v3/data/release-validators.ts (artifact exact-set / payload binding)',
      'backend/src/research/dividend-low-vol-stock-v3/data/publication-state-transaction.ts (pointer transaction)',
      'backend/src/research/dividend-low-vol-stock-v3/data/l1-temporal-scope.ts',
      'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-201-freeze-l1-plan.ts',
      'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-202-acquire-l1.py (lifecycle: result classification, bounded re-login, attempt ledger)',
      'backend/scripts/research/dividend-low-vol-stock-v3/l1_acquisition.py (NEW: the classified provider lifecycle)',
      'backend/scripts/research/dividend-low-vol-stock-v3/l1_acquisition_test.py (NEW: 9 fake-provider lifecycle tests)',
      'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-203-normalize-l1.ts (typed facts, one partition unit per domain, conservation)',
      'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-204-gold-l1.ts (FieldEvaluation aggregation)',
      'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-204-falsification.ts (NEW: the 14-case matrix with control/mutation/recovery trios)',
      'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-5-verify-l1.ts (independent read-only verifier)',
      'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-205-assemble-final-corrective.ts (NEW: this packager)',
      'backend/package.json, backend/tsconfig.dlv3-scripts.json',
    ],
  });
  write('field-identity-distribution.json', {
    runId: RUN_ID,
    contract: 'every registry field keeps its own frozen identity shape; non-date-scoped fields never disappear',
    corePitCount: silver.identities.corePit.count,
    perField: silver.identities.corePit.perField,
    sumOfFieldCounts: coverage.denominators.fieldDenominatorSum,
    gateDenominatorEqualsCorePitCount: coverage.denominators.gateDenominatorEqualsCorePit,
  });
  write('field-coverage.json', {
    runId: RUN_ID,
    note: 'numerator counts evidenceState=verified ONLY; eligibility is reported separately and a filtered security is still data-evaluable',
    corePit: { verified: coverage.metrics.find((m) => m.id === 'G2-PIT')?.numerator, denominator: coverage.metrics.find((m) => m.id === 'G2-PIT')?.denominator },
    perField: coverage.fieldCoverage,
    notEvaluableFields: coverage.notEvaluableFields,
  });
  write('partition-conservation.json', {
    runId: RUN_ID,
    rule: 'valid + validEmpty + missing + invalid + failed == expected, in the domain\'s own declared unit',
    domains: discrepancy.partitionConservation,
    factAccounting: discrepancy.factAccounting,
  });
  write('blockers.json', { runId: RUN_ID, blockingCount: blocked.blockingCount, items: blocked.items });
  write('falsification-detail.json', { runId: RUN_ID, ...fals });
  write('verification-result.json', {
    runId: RUN_ID,
    independentVerifier: existsSync(join(RUN_ROOT, 'gold/verification.json')) ? readJson(join(RUN_ROOT, 'gold/verification.json')) : 'see logs',
  });
  write('gates.json', { runId: RUN_ID, overall: coverage.overall, metrics: coverage.metrics, denominators: coverage.denominators });
  write('run-summary.json', {
    runId: RUN_ID, dataLevel: 'L1', gateId: 'G2',
    datasetHash: silver.datasetHash,
    universe: silver.universe,
    decisionEvents: silver.identities.decisionPrice.count,
    tradeStateIdentities: silver.identities.tradeState.count,
    corePitIdentities: silver.identities.corePit.count,
    coverageOverall: coverage.overall,
    falsification: { total: fals.total, passed: fals.passed, failed: fals.failed, skipped: fals.skipped },
    blockingDataItems: blocked.blockingCount,
    gateFlags: { g1: 'accepted/true/Codex/true (unchanged)', g2: 'awaiting_codex_review/false/null', g3EntryAllowed: false },
  });

  const packet = `# P2/G2 final corrective — scratch package

- runId: \`${RUN_ID}\`
- generated: ${new Date().toISOString()}
- terminal state: \`P2_G2_FINAL_CORRECTIVE_SCRATCH_AWAITING_CODEX_INTEGRATION\`

**No formal candidate was published.** This is scratch evidence for Codex to
integrate; the published candidates \`P2-L1-20261018T123804Z\` and
\`P2-L1R1-20261018T144459Z\` are untouched.

## Six findings closed

| finding | closure |
|---|---|
| G2-R2-01 core PIT denominator disconnected | one FieldEvaluation closed set; gate denominator == corePit count == sum of field denominators = ${coverage.denominators.corePit.count} |
| G2-R2-02 fabricated proxies | every E01..E17 identity evaluated by its own production evaluator; coverage counts \`evidenceState=verified\` only |
| G2-R2-03 E13 counted a nonexistent property | reads the actual \`cfoToNetIncome\`, requires finite + declared unit + \`availableAt <= decisionAt\` |
| G2-R2-04 mixed units / observed expectations | one declared partition unit per domain with conservation; fact expected from the frozen plan |
| G2-R2-05 false greens in the matrix | 14 cases with control/mutation/recovery trios; each requires the named guard AND a real state change |
| G2-R2-06 narrow verifier, no replayable source | verifier rebuilds identity sets, re-evaluates every field, checks conservation; source bytes sealed in \`source-snapshot/\` |

## Gate 2 metrics

${coverage.metrics.map((m) => `- ${m.verdict === 'pass' ? 'PASS' : 'FAIL'} \`${m.id}\` ${m.numerator}/${m.denominator} = ${m.coveragePct}% (>=${m.thresholdPct}%) — ${m.denominatorSource}`).join('\n')}

## Protocol gaps (not_evaluable, full denominators retained)

${coverage.notEvaluableFields.map((f) => `- **${f}** — the frozen protocol states a rule and threshold but no executable formula`).join('\n')}

These are recorded as blocking \`PROTOCOL-GAP-*\` items rather than invented.

## Blockers

${blocked.items.map((b) => `- ${b.id}: ${b.status}`).join('\n')}

## Source replay

\`source-snapshot/\` holds the real bytes of ${snapshot.length} DLV3 source files plus
\`SOURCE_SNAPSHOT.json\` mapping path -> sha256. A reviewer can restore them
without git.
`;
  writeFileSync(join(OUT, 'AUXILIARY_PACKET.md'), packet, 'utf8');

  // ------------------------------------------------------------------- seal it
  const sealed = seal(OUT);
  process.stdout.write('P2/G2 final corrective package assembled\n');
  process.stdout.write('============================================\n');
  process.stdout.write(`  directory: ${relative(REPO_ROOT, OUT)}\n`);
  process.stdout.write(`  runId: ${RUN_ID}\n`);
  process.stdout.write(`  source snapshot files: ${snapshot.length}\n`);
  process.stdout.write(`  sealed package files: ${sealed.length}\n`);
  process.stdout.write(`  terminal state: P2_G2_FINAL_CORRECTIVE_SCRATCH_AWAITING_CODEX_INTEGRATION\n`);
  return 0;
}


process.exit(main());
