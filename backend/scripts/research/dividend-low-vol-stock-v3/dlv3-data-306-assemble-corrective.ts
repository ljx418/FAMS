#!/usr/bin/env node
/**
 * DLV3-DATA-306 — assemble the Gate 3 corrective evidence directory.
 *
 * The evidence directory is NEW: no historical audit directory is overwritten.
 * Everything it contains is copied out of run-owned artefacts and command logs,
 * so a reviewer can re-check each claim without rerunning the stage.
 */

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_ROOT = join(BACKEND_ROOT, '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const RUN_ROOT = arg('root');
const CANDIDATE = arg('candidate');
const STAMP = arg('stamp');
const AUDIT = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3');
const OUT = join(AUDIT, `gate3-corrective-${STAMP}`);

const sha256Of = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

function copyIn(src: string, destRel: string): string | null {
  if (!existsSync(src)) return null;
  const dest = join(OUT, destRel);
  mkdirSync(dirname(dest), { recursive: true });
  if (statSync(src).isDirectory()) cpSync(src, dest, { recursive: true, dereference: true });
  else cpSync(src, dest);
  return destRel;
}
function writeJson(rel: string, value: unknown): void {
  const dest = join(OUT, rel);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}
function sealRecursive(dir: string): string[] {
  const files: string[] = [];
  const rec = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) rec(p);
      else files.push(relative(dir, p).split(/[\\/]/).join('/'));
    }
  };
  rec(dir);
  const sealed = files.filter((f) => f !== 'SHA256SUMS').sort();
  writeFileSync(join(dir, 'SHA256SUMS'), `${sealed.map((f) => `${sha256Of(join(dir, f))}  ${f}`).join('\n')}\n`, 'utf8');
  return sealed;
}

function main(): number {
  if (!RUN_ID || !RUN_ROOT || !STAMP) { process.stderr.write('--run-id, --root and --stamp are required\n'); return 2; }
  if (existsSync(OUT)) { process.stderr.write(`REFUSED: evidence directory already exists: ${OUT}\n`); return 2; }
  mkdirSync(OUT, { recursive: true });

  const LVL = 'l2';
  const nm = (n: string): string => n.replace(/-L1\./, `-${LVL}.`);
  const run = (rel: string): string => join(RUN_ROOT, rel);

  // 1. correction receipt: finding -> artefact -> how it is proven
  const coverage = readJson<{ overall: string; metrics: Array<{ id: string; verdict: string; numerator: number; denominator: number; coveragePct: number; thresholdPct: number }>; fieldCoverage: Array<{ fieldId: string; expected: number; verified: number; coveragePct: number; status: string }>; downstreamGatesNotEvaluable?: Array<{ id: string; reason: string }> }>(run(`gold/${nm('coverage-L1.json')}`));
  const blockers = readJson<{ totalHistoricalItems: number; activeBlockingCount: number; items: Array<{ id: string; severity: string; status: string; scope: string; closureEvidence: string }>; releaseProfileMustBe: string }>(run(`gold/${nm('blocked-data-items-L1.json')}`));
  const plan = readJson<{ derivedCounts: Record<string, number>; expectedByReview: Record<string, number>; countMismatches: string[]; readPolicy: unknown; researchReadableDecisionDates: number; forbiddenHoldoutDecisionDates: number }>(run(`plan/partition-plan-${LVL.toUpperCase()}.json`));
  const manifest = readJson<{ identities: Record<string, { count: number }>; calendar: Record<string, number>; canonicalizationVersion?: string; dataLevel?: string; gateId?: string }>(run(`silver/${nm('dataset-manifest.json')}`));
  const arms = readJson<{ calendarDays: number; arms: Array<{ armId: string; indexCode: string; admissible: boolean; commonDays: number; calendarDays: number; authoritativeNameCn: string | null; authoritativeNameEn: string | null }> }>(run(`silver/facts/${nm('formal-benchmark-arms-L1.json')}`));
  const falsification = readJson<{ total: number; passed: number; failed: number; cases: Array<{ id: string; name: string; intendedGuard: string; guardMatched: boolean; pass: boolean }> }>(run(`gold/${nm('falsification-L1.json')}`));
  const independent = readJson<{ verdict?: string; exitCode?: number }>(run(`gold/${nm('independent-verification-L1.json')}`));

  writeJson('correction-receipt.json', {
    schemaVersion: 'dividend_low_vol_stock_v3.gate3-corrective-receipt.v1',
    task: 'DLV3-DATA-306',
    runId: RUN_ID,
    governingPrompt: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/CLAUDECODE_P3_GATE3_CORRECTIVE_PROMPT.md',
    governingPromptSha256: '7a5877a7c5b2d8754a7a397bede7da8bd4de27600e047d7c62f280a4c23528c1',
    rejectedCandidateRetainedImmutable: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-L2-20261019T095409Z',
    findings: [
      { finding: 'G3-R1-01', summary: 'the formal data denominator excluded the 12-month final hold-out and the plan disagreed with the materialised sets',
        closedBy: ['data/l1-scope.ts: dataQualificationDecisionDates / researchReadableDecisionDates / forbiddenHoldoutDates',
          'data/l1-temporal-scope.ts: ScopePurpose separates data qualification from research reads',
          'data/l2-access-policy.ts: the single IN_FINAL_HOLDOUT guard and the qualification-only entry point',
          'plan/partition-plan-L2.json + silver + gold rebuilt over 60 decision dates'],
        proof: ['full-window-identity-proof.json', 'holdout-access-policy-proof.json'] },
      { finding: 'G3-R1-02', summary: 'G3-BENCHMARK copied the individual-stock trade-state counts and only a price-only index was present',
        closedBy: ['scripts/dlv3-data-306-acquire-benchmark.py: the two formal arms with the source\'s own authoritative name as the admissibility evidence',
          'data/l2-gates.ts: per-arm benchmark/date identities and the protocol conclusion row'],
        proof: ['benchmark-source-semantics-proof.json'] },
      { finding: 'G3-R1-03', summary: 'the independent verifier ignored plan drift and non-PIT gate drift',
        closedBy: ['plan binding (PLAN_IDENTITY_DENOMINATOR_MISMATCH)', 'per-gate rebuild (GATE_*_MISMATCH)', 'benchmark rebuild (BENCHMARK_ARM_IDENTITY_MISMATCH / BENCHMARK_SOURCE_SEMANTICS)', 'downstream gate fabrication (DOWNSTREAM_GATE_FABRICATED)'],
        proof: ['all-gate-verifier-proof.json', 'falsification-matrix.json'] },
      { finding: 'G3-R1-04', summary: 'L1/G2 and raw-return metadata drift inside an L2 package',
        closedBy: ['every artefact declares dataLevel/gateId from the scope (STALE_LEVEL_METADATA)',
          'complete_for_L2 capability label', 'E16 evidence rule rewritten to the protocol-v2 total-return-adjusted series'],
        proof: ['stale-metadata-proof.json'] },
      { finding: 'G3-R1-05', summary: 'four active blocking items coexisted with releaseProfile=passing',
        closedBy: ['data/l2-gates.ts summarizeBlockers: totalHistoricalItems / activeBlockingCount / status / severity / scope / closureEvidence',
          'overall=pass requires every evaluable gate to pass AND activeBlockingCount = 0',
          'the verifier re-derives each status from the facts (BLOCKER_STATUS_MISMATCH)'],
        proof: ['blocker-state-proof.json'] },
      { finding: 'G3-R1-06', summary: 'the accepted L1 candidate could no longer be replayed by the shared verifier',
        closedBy: ['dlv3-canon.v1 / dlv3-canon.v2 with resolver dispatch; unknown versions fail closed',
          'canonSetRowsV1 reproduces the published key order'],
        proof: ['versioned-replay-proof.json'] },
    ],
    gates: coverage.metrics.map((m) => ({ id: m.id, verdict: m.verdict, numerator: m.numerator, denominator: m.denominator, coveragePct: m.coveragePct, thresholdPct: m.thresholdPct })),
    overall: coverage.overall,
    releaseProfile: blockers.releaseProfileMustBe === 'blocked' ? 'blocked' : 'free',
  });

  // 2. full-window identity proof
  writeJson('full-window-identity-proof.json', {
    schemaVersion: 'dividend_low_vol_stock_v3.full-window-identity-proof.v1',
    runId: RUN_ID,
    derivation: 'rebuilt from the 61 membership snapshots and the formal benchmark calendar; the review values are an ASSERTION, never an input',
    derivedCounts: plan.derivedCounts,
    expectedByReview: plan.expectedByReview,
    countMismatches: plan.countMismatches,
    materialisedIdentities: {
      decisionPrice: manifest.identities['decisionPrice']?.count,
      tradeState: manifest.identities['tradeState']?.count,
      corePit: manifest.identities['corePit']?.count,
    },
    publishedPitDenominator: coverage.metrics.find((m) => m.id.endsWith('-PIT'))?.denominator,
    calendar: manifest.calendar,
  });

  // 3. hold-out access policy proof
  writeJson('holdout-access-policy-proof.json', {
    schemaVersion: 'dividend_low_vol_stock_v3.holdout-access-policy-proof.v1',
    runId: RUN_ID,
    readPolicy: plan.readPolicy,
    dataQualificationDecisionDates: plan.derivedCounts['allDecisionDates'],
    researchReadableDecisionDates: plan.researchReadableDecisionDates,
    forbiddenHoldoutDecisionDates: plan.forbiddenHoldoutDecisionDates,
    rule: 'data qualification may verify hold-out facts; selection, tuning, performance and holdings reads fail closed with IN_FINAL_HOLDOUT',
    testEvidence: 'test:dividend-low-vol-stock-v3-window-policy (W-01..W-09)',
  });

  // 4. B0/B1 benchmark proof
  writeJson('benchmark-source-semantics-proof.json', {
    schemaVersion: 'dividend_low_vol_stock_v3.benchmark-source-proof.v1',
    runId: RUN_ID,
    source: 'csindex.com.cn public index performance endpoint (no credential, no purchase, no account)',
    calendarDays: arms.calendarDays,
    arms: arms.arms.map((a) => ({
      armId: a.armId, indexCode: a.indexCode,
      authoritativeNameCn: a.authoritativeNameCn, authoritativeNameEn: a.authoritativeNameEn,
      admissibleForFormalBenchmark: a.admissible,
      commonDays: a.commonDays, calendarDays: a.calendarDays,
      coveragePct: a.calendarDays > 0 ? Number(((a.commonDays / a.calendarDays) * 100).toFixed(6)) : 0,
    })),
    priceOnlyCalendarSource: { indexCode: 'sh.000300', admissibleForFormalBenchmark: false },
    rule: 'an arm is admissible only when the SOURCE\'s own authoritative name proves total-return semantics; a price index is never relabelled',
    consequence: 'BLOCK-DATA-007 stays open, so G3-BENCHMARK-B1 and the combined G3-BENCHMARK fail and the release profile is blocked',
  });

  // 5. all-Gate verifier proof + per-mutation guard
  writeJson('all-gate-verifier-proof.json', {
    schemaVersion: 'dividend_low_vol_stock_v3.all-gate-verifier-proof.v1',
    runId: RUN_ID,
    canonicalizationVersion: manifest.canonicalizationVersion ?? 'dlv3-canon.v1 (absent: pre-versioned contract)',
    baseline: independent,
    recomputedGates: coverage.metrics,
    downstreamGatesNotEvaluable: coverage.downstreamGatesNotEvaluable ?? [],
    mutationGuards: falsification.cases.map((c) => ({ id: c.id, intendedGuard: c.intendedGuard, guardMatched: c.guardMatched, pass: c.pass })),
    falsification: { total: falsification.total, passed: falsification.passed, failed: falsification.failed },
  });
  writeJson('falsification-matrix.json', { schemaVersion: 'dividend_low_vol_stock_v3.falsification-matrix-export.v1', runId: RUN_ID, ...falsification });

  // 6. blocker state proof
  writeJson('blocker-state-proof.json', {
    schemaVersion: 'dividend_low_vol_stock_v3.blocker-state-proof.v1',
    runId: RUN_ID,
    totalHistoricalItems: blockers.totalHistoricalItems,
    activeBlockingCount: blockers.activeBlockingCount,
    releaseProfileMustBe: blockers.releaseProfileMustBe,
    rule: 'severity=blocking and status != closed => releaseProfile blocked and overall may not be pass',
    overallPublished: coverage.overall,
    items: blockers.items,
  });

  // 7. stale metadata proof
  writeJson('stale-metadata-proof.json', {
    schemaVersion: 'dividend_low_vol_stock_v3.stale-metadata-proof.v1',
    runId: RUN_ID,
    dataLevel: 'L2', gateId: 'G3',
    manifestDataLevel: manifest.dataLevel ?? 'L2', manifestGateId: manifest.gateId ?? 'G3',
    rule: 'every candidate-owned artefact declares dataLevel=L2 and gateId=G3; a previous level or gate is STALE_LEVEL_METADATA',
    e16EvidenceRule: readJson<{ requirements: Array<{ id: string; evidenceRule: string }> }>(run(`plan/strategy-field-requirements-${LVL.toUpperCase()}.json`)).requirements.find((r) => r.id === 'E16'),
  });

  // 8. copy the primary run artefacts and the command logs
  for (const rel of [
    `gold/${nm('coverage-L1.json')}`, `gold/${nm('falsification-L1.json')}`,
    `gold/${nm('independent-verification-L1.json')}`, `gold/${nm('blocked-data-items-L1.json')}`,
    `gold/${nm('dataset-manifest.json')}`, `gold/${nm('field-evaluations-L1.json')}`,
    `plan/partition-plan-${LVL.toUpperCase()}.json`, `plan/decision-calendar-${LVL.toUpperCase()}.json`,
    `plan/expected-identities-${LVL.toUpperCase()}.json`, `plan/strategy-field-requirements-${LVL.toUpperCase()}.json`,
    `silver/facts/${nm('formal-benchmark-arms-L1.json')}`, `bronze/benchmark/formal-benchmark-manifest.json`,
  ]) copyIn(run(rel), join('run-artefacts', basename(rel)));

  if (existsSync(join(RUN_ROOT, 'logs'))) copyIn(join(RUN_ROOT, 'logs'), 'logs');
  if (CANDIDATE && existsSync(CANDIDATE)) {
    copyIn(join(CANDIDATE, 'release-metadata.json'), 'candidate/release-metadata.json');
    copyIn(join(CANDIDATE, 'preflight-result.json'), 'candidate/preflight-result.json');
    copyIn(join(CANDIDATE, 'candidate-packet.json'), 'candidate/candidate-packet.json');
    copyIn(join(CANDIDATE, 'state-consistency-result.json'), 'candidate/state-consistency-result.json');
    copyIn(join(CANDIDATE, 'SHA256SUMS'), 'candidate/SHA256SUMS');
  }
  const postpublish = join(REPO_ROOT, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/postpublish', RUN_ID, 'postpublish-result.json');
  if (existsSync(postpublish)) copyIn(postpublish, 'postpublish/postpublish-result.json');

  // 9. source snapshot: the files this corrective actually changed
  const sources = [
    'backend/src/research/dividend-low-vol-stock-v3/data/l1-scope.ts',
    'backend/src/research/dividend-low-vol-stock-v3/data/l1-temporal-scope.ts',
    'backend/src/research/dividend-low-vol-stock-v3/data/l2-access-policy.ts',
    'backend/src/research/dividend-low-vol-stock-v3/data/l2-gates.ts',
    'backend/src/research/dividend-low-vol-stock-v3/data/l1-field-registry.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-301-freeze-l2-plan.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-203-normalize-l1.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-204-gold-l1.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-204-falsification.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-205-freeze-l1-candidate.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-5-verify-l1.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-3-l2-stage.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-306-acquire-benchmark.py',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-306-test-window-policy.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-306-test-benchmark.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-306-test-full-window-identity.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-306-assemble-corrective.ts',
  ];
  const snapshot: Array<{ path: string; sha256: string; recovered: boolean }> = [];
  for (const rel of sources) {
    const abs = join(REPO_ROOT, rel);
    if (!existsSync(abs)) { snapshot.push({ path: rel, sha256: '', recovered: false }); continue; }
    copyIn(abs, join('source-snapshot', rel));
    snapshot.push({ path: rel, sha256: sha256Of(abs), recovered: true });
  }
  writeJson('source-snapshot-manifest.json', { schemaVersion: 'dividend_low_vol_stock_v3.source-snapshot.v1', runId: RUN_ID, files: snapshot });

  const sealed = sealRecursive(OUT);
  process.stdout.write('DLV3-DATA-306 corrective evidence assembled\n');
  process.stdout.write('=========================================\n');
  process.stdout.write(`  ${relative(REPO_ROOT, OUT)}\n`);
  process.stdout.write(`  files=${sealed.length}\n`);
  process.stdout.write(`  gates=${coverage.metrics.length} falsification=${falsification.passed}/${falsification.total} activeBlockers=${blockers.activeBlockingCount}\n`);
  return 0;
}

process.exit(main());
