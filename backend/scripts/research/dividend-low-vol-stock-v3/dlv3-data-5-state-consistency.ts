#!/usr/bin/env node
/**
 * DLV3-DATA-121 / G1-R5-04 — STRICT structured governance consistency.
 *
 * The previous verifier exited 0 on a checkpoint that contained two
 * incompatible current states, a workstream manifest whose G1 status was
 * stale, and a candidate packet quoting a superseded run and sample counts —
 * because it asked whether certain strings occurred ANYWHERE in the files.
 *
 * This verifier parses:
 *   - the checkpoint's current-state block as ONE YAML document
 *     (js-yaml rejects duplicate keys and bad indentation);
 *   - the workstream proposal and release metadata as JSON;
 *   - the candidate packet as STRUCTURED JSON (candidate-packet.json);
 *   - run.json, including its declared artifact paths.
 *
 * and compares them FIELD BY FIELD. A stale run id, a duplicate current
 * state, a conflicting key, invalid YAML, a wrong G1 status, a wrong count,
 * a dangling artifact path or a stale packet each make it exit non-zero.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SPRINT = join(BACKEND_ROOT, '..', 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3');
const DEFAULT_CHECKPOINT = join(SPRINT, 'CURRENT_STAGE_CHECKPOINT.md');
const DEFAULT_WORKSTREAM = join(SPRINT, 'data-recovery-handoff/data-workstream-manifest.json');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const STAGED = arg('staged', '');
const SOURCE_DIR = STAGED || join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID || '');
const CHECKPOINT = arg('checkpoint', DEFAULT_CHECKPOINT);
const WORKSTREAM = arg('workstream', DEFAULT_WORKSTREAM);

const problems: string[] = [];
function check(label: string, cond: boolean, detail = ''): void {
  if (cond) process.stdout.write(`  PASS  ${label}${detail ? `  ${detail}` : ''}\n`);
  else { problems.push(label); process.stdout.write(`  FAIL  ${label}${detail ? `  ${detail}` : ''}\n`); }
}
const sha256File = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');
type Doc = Record<string, never>;

// DLV3-R7-03: the checkpoint is parsed by the SHARED strict parser, so the
// state verifier and the pointer transaction owner cannot disagree about what
// a well-formed checkpoint is. The previous local extractor took the first
// fence and skipped an inner marker, which is how a doubly-nested checkpoint
// was reported as valid.
const { parseCheckpointState } = await import('../../../src/research/dividend-low-vol-stock-v3/data/publication-state-transaction.js');

function main(): number {
  process.stdout.write('DLV3-DATA-121 strict structured state consistency (G1-R5-04)\n');
  process.stdout.write('===========================================\n');
  process.stdout.write(`  runId=${RUN_ID} source=${STAGED ? 'staged release' : 'published run'}\n`);
  process.stdout.write('===========================================\n');
  if (!RUN_ID) return 2;

  for (const [label, p] of [['run.json', join(SOURCE_DIR, 'run.json')], ['release-metadata.json', join(SOURCE_DIR, 'release-metadata.json')]] as const) {
    check(`${label} exists`, existsSync(p), p);
  }
  if (problems.length > 0) return 1;
  const run = JSON.parse(readFileSync(join(SOURCE_DIR, 'run.json'), 'utf8')) as Doc & {
    runId: string; status: string; artifacts: Array<{ path: string; sha256: string; sizeBytes: number }>;
    artifactHashes: Array<{ path: string; sha256: string; sizeBytes: number }>; artifactCount: number; artifactPathBase?: string;
  };
  const rel = JSON.parse(readFileSync(join(SOURCE_DIR, 'release-metadata.json'), 'utf8')) as Doc & {
    runId: string; phase: string; status: string; hashes: Record<string, string>;
    coverage: { overall: string; expectedDecisionEventCount: number; metrics: Array<{ metric: string; numerator: number; denominator: number; coveragePct: number; verdict: string }> };
    governance: { nextTask: string; codexVerdict: string };
    falsification: { total: number; passed: number; failed: number; skipped: number };
    releaseContentHash: string;
  };

  // ---------------------------------------------------------------- run.json
  check('run.json runId matches', run.runId === RUN_ID, `${run.runId}`);
  check('run.json artifacts and artifactHashes are identical', JSON.stringify(run.artifacts) === JSON.stringify(run.artifactHashes));
  check('run.json artifactPathBase is run-relative', run.artifactPathBase === 'run-relative', String(run.artifactPathBase));
  {
    let safe = true; let resolves = true; let matches = true;
    for (const a of run.artifacts) {
      if (isAbsolute(a.path) || a.path.split('/').includes('..') || a.path.includes('.staging-')) { safe = false; continue; }
      const abs = resolve(SOURCE_DIR, a.path);
      if (!abs.startsWith(resolve(SOURCE_DIR) + '/')) { safe = false; continue; }
      if (!existsSync(abs)) { resolves = false; continue; }
      if (sha256File(abs) !== a.sha256 || statSync(abs).size !== a.sizeBytes) matches = false;
    }
    check('every declared artifact path is safe (relative, no .., no staging)', safe);
    check('every declared artifact resolves', resolves);
    check('every declared artifact matches its size and sha256', matches);
    check('artifactCount equals the declared list length', run.artifactCount === run.artifacts.length, `${run.artifactCount}/${run.artifacts.length}`);
  }

  // ------------------------------------------------------------- checkpoint
  const cpText = readFileSync(STAGED ? join(SOURCE_DIR, 'checkpoint-proposal.md') : CHECKPOINT, 'utf8');
  const parsedCp = parseCheckpointState(cpText);
  for (const p of parsedCp.problems) {
    check(`checkpoint strict structure: ${p.code}`, false, p.index === undefined ? p.message : `${p.message} @${p.index}`);
  }
  check('checkpoint strict structure (one BEGIN, one END, one fenced mapping, no nesting)',
    parsedCp.ok, parsedCp.ok ? '' : `${parsedCp.problems.length} structural problem(s)`);
  const cp: Doc = (parsedCp.value ?? {}) as Doc;
  if (Object.keys(cp).length > 0) {
    check('checkpoint runId matches the run', cp.runId === RUN_ID, String(cp.runId));
    check('checkpoint phase matches release metadata', cp.phase === rel.phase, `${String(cp.phase)} vs ${rel.phase}`);
    check('checkpoint gate flags are false/null/false',
      cp.gateAccepted === false && cp.gateAcceptedBy === null && cp.p2EntryAllowed === false);
    check('checkpoint Codex verdict matches release metadata', cp.codexVerdict === rel.governance.codexVerdict, String(cp.codexVerdict));
    check('checkpoint nextTask is DLV3-DATA-201 (Gate 1 locked)', cp.nextTask === 'DLV3-DATA-201', String(cp.nextTask));
    check('checkpoint releaseContentHash matches', cp.releaseContentHash === rel.releaseContentHash, `${String(cp.releaseContentHash)} vs ${rel.releaseContentHash.slice(0, 16)}`);
    const cpCov = cp.coverage as Doc & { overall: string; expectedDecisionEvents: number; metrics: Record<string, { numerator: number; denominator: number; coveragePct: number; verdict: string }> } | undefined;
    check('checkpoint coverage is a MAPPING with an overall field', cpCov !== undefined && typeof cpCov.overall === 'string');
    if (cpCov) {
      check('checkpoint coverage overall matches the run', cpCov.overall === rel.coverage.overall, `${cpCov.overall}`);
      check('checkpoint expectedDecisionEvents matches', cpCov.expectedDecisionEvents === rel.coverage.expectedDecisionEventCount);
      for (const m of rel.coverage.metrics) {
        const got = cpCov.metrics?.[m.metric];
        check(`checkpoint metric ${m.metric} matches field by field`,
          got !== undefined && got.numerator === m.numerator && got.denominator === m.denominator
          && got.coveragePct === m.coveragePct && got.verdict === m.verdict, JSON.stringify(got));
      }
    }
    const cpHashes = cp.hashes as Record<string, string> | undefined;
    check('checkpoint hashes match release metadata field by field',
      cpHashes !== undefined && Object.entries(rel.hashes).every(([k, v]) => cpHashes[k] === v));
  }

  // -------------------------------------------------------------- workstream
  const wsText = readFileSync(STAGED ? join(SOURCE_DIR, 'workstream-proposal.json') : WORKSTREAM, 'utf8');
  const ws = JSON.parse(wsText) as Doc & {
    runId: string; nextTask: string;
    g1?: { status: string; codexVerdict: string; gateAccepted: boolean; gateAcceptedBy: string | null; p2EntryAllowed: boolean };
    candidate?: Doc & { runId: string; codexVerdict: string; codeHash: string; datasetHash: string };
    status?: string;
  };
  check('workstream runId matches the run', ws.runId === RUN_ID, String(ws.runId));
  check('workstream nextTask is DLV3-DATA-201', ws.nextTask === 'DLV3-DATA-201', String(ws.nextTask));
  if (ws.g1) {
    check('workstream G1 gate flags are false/null/false',
      ws.g1.gateAccepted === false && ws.g1.gateAcceptedBy === null && ws.g1.p2EntryAllowed === false);
    check('workstream G1 status reflects the run coverage',
      ws.g1.status === (rel.coverage.overall === 'pass' ? 'DATA_QUALIFIED_AWAITING_CODEX_ACCEPTANCE' : 'NOT_QUALIFIED'),
      ws.g1.status);
    check('workstream G1 Codex verdict matches release metadata', ws.g1.codexVerdict === rel.governance.codexVerdict);
  } else {
    check('workstream carries an explicit g1 block', false, 'no g1 block');
  }
  if (ws.candidate) {
    check('workstream candidate runId matches', ws.candidate.runId === RUN_ID, String(ws.candidate.runId));
    check('workstream candidate codeHash matches the run', ws.candidate.codeHash === rel.hashes.codeHash);
    check('workstream candidate datasetHash matches the run', ws.candidate.datasetHash === rel.hashes.datasetHash);
  }

  // ------------------------------------------------- structured candidate packet
  const packetPath = join(SOURCE_DIR, 'candidate-packet.json');
  if (existsSync(packetPath)) {
    const pk = JSON.parse(readFileSync(packetPath, 'utf8')) as Doc & {
      runId: string; phase: string; status: string; gateAccepted: boolean; gateAcceptedBy: string | null;
      p2EntryAllowed: boolean; codexVerdict: string; authorship: string; nextTask: string;
      hashes: Record<string, string>; coverage: Doc; falsification: Doc & { total: number; passed: number; skipped: number };
    };
    check('packet runId matches the run', pk.runId === RUN_ID, String(pk.runId));
    check('packet phase matches release metadata', pk.phase === rel.phase);
    check('packet status matches the run', pk.status === run.status);
    check('packet gate flags are false/null/false', pk.gateAccepted === false && pk.gateAcceptedBy === null && pk.p2EntryAllowed === false);
    check('packet Codex verdict matches release metadata', pk.codexVerdict === rel.governance.codexVerdict);
    check('packet declares Claude authorship awaiting Codex review', pk.authorship === 'CLAUDE_AUTHORED_AWAITING_CODEX_REVIEW', String(pk.authorship));
    check('packet nextTask is DLV3-DATA-201', pk.nextTask === 'DLV3-DATA-201');
    check('packet hashes match release metadata field by field', Object.entries(rel.hashes).every(([k, v]) => pk.hashes[k] === v));
    const pkCov = pk.coverage as Doc & { overall: string; expectedDecisionEvents: number; metrics: Record<string, { numerator: number; denominator: number }> };
    check('packet coverage matches release metadata', pkCov.overall === rel.coverage.overall && pkCov.expectedDecisionEvents === rel.coverage.expectedDecisionEventCount);
    for (const m of rel.coverage.metrics) {
      const got = pkCov.metrics?.[m.metric];
      check(`packet metric ${m.metric} matches field by field`, got !== undefined && got.numerator === m.numerator && got.denominator === m.denominator);
    }
    check('packet falsification totals match', pk.falsification.total === rel.falsification.total
      && pk.falsification.passed === rel.falsification.passed && pk.falsification.skipped === 0);
  } else {
    check('structured candidate packet exists', false, packetPath);
  }

  // The Markdown packet must not contradict the structured one.
  const mdPath = join(SOURCE_DIR, 'CANDIDATE_PACKET.md');
  if (existsSync(mdPath)) {
    const md = readFileSync(mdPath, 'utf8');
    check('markdown packet names this run', md.includes(RUN_ID));
    const stale = [
      { re: /\b11\s*\/\s*9\s*\/\s*4\b/, why: 'the superseded ROE sample 11/9/4' },
      { re: /\bDLV3-DATA-4\b/, why: 'the superseded DLV3-DATA-4 suite' },
      { re: /third independent (acceptance|review)/i, why: 'the superseded "third acceptance" request' },
      { re: /P1-evidence-lineage-/, why: 'the superseded run id' },
      { re: /Codex (has )?(accepted|approved|verified)/i, why: 'an acceptance claim' },
    ];
    for (const s of stale) check(`markdown packet carries no ${s.why}`, !s.re.test(md));
  }

  process.stdout.write('===========================================\n');
  process.stdout.write(problems.length === 0
    ? 'PASS: run, checkpoint, workstream and packet agree field by field\n'
    : `FAIL: ${problems.length} state-consistency problem(s)\n`);
  return problems.length === 0 ? 0 : 1;
}

process.exit(main());
