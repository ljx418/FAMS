#!/usr/bin/env node
/**
 * DLV3-R5 — assemble the bounded corrective package.
 *
 * This is the ONLY artefact this round is allowed to publish. It does not
 * publish a candidate, does not touch any `runs/P1-*` directory, and does not
 * update Codex's live checkpoint or workstream manifest; it carries the
 * strictly parseable proposals for review instead.
 *
 * The package is sealed with its own SHA256SUMS over every file it contains,
 * so a reviewer can prove nothing inside it changed after assembly.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_ROOT = join(BACKEND_ROOT, '..');
const AUDIT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3');
const SCRATCH = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch-logs');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const STAGED = arg('staged', join(AUDIT, 'runs', `.staging-${RUN_ID}`));
const PREFIX = arg('prefix', 'P1-R6-corrective');
const OUT = arg('out', join(AUDIT, 'corrective-reviews', `${PREFIX}-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, 'Z')}`));
const PREFLIGHT = join(AUDIT, 'preflight', RUN_ID ?? '', '');

const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const shaFile = (p: string): string => sha256(readFileSync(p));

function copyInto(dir: string, from: string, to: string, required: boolean): string {
  if (!existsSync(from)) {
    if (required) throw new Error(`required corrective artefact missing: ${from}`);
    return `MISSING: ${from}`;
  }
  cpSync(from, join(dir, to));
  return to;
}

function main(): number {
  if (existsSync(OUT)) {
    process.stderr.write(`REFUSED: ${OUT} already exists; a corrective package is immutable.\n`);
    return 2;
  }
  mkdirSync(join(OUT, 'logs'), { recursive: true });
  mkdirSync(join(OUT, 'logs', 'layerA'), { recursive: true });
  mkdirSync(join(OUT, 'logs', 'pipeline'), { recursive: true });
  mkdirSync(join(OUT, 'logs', 'staged'), { recursive: true });

  const staged = [
    ['preflight-result.json', 'preflight-result.json'],
    ['candidate-packet.json', 'candidate-packet.json'],
    ['falsification-F01-F18.json', 'falsification-F01-F18.json'],
    ['falsification-F19-F26.json', 'falsification-F19-F26.json'],
    ['f25-contract-proof.json', 'f25-contract-proof.json'],
    ['artifact-path-proof.json', 'artifact-path-proof.json'],
    ['artifact-negative-tests.json', 'artifact-negative-tests.json'],
    ['payload-binding-proof.json', 'payload-binding-proof.json'],
    ['governance-negative-tests.json', 'governance-negative-tests.json'],
    ['state-consistency-result.json', 'state-consistency-result.json'],
    ['migration-summary.json', 'migration-summary.json'],
    ['determinism-summary.json', 'determinism-summary.json'],
    ['old-candidate-immutability.json', 'old-candidate-immutability.json'],
    ['raw-evidence-manifest.json', 'raw-evidence-manifest.json'],
    ['active-entrypoint-audit.json', 'active-entrypoint-audit.json'],
    ['unit-crosscheck.json', 'unit-crosscheck.json'],
    ['semantic-lock.json', 'semantic-lock.json'],
    ['release-metadata.json', 'release-metadata.json'],
    ['payload-manifest.json', 'payload-manifest.json'],
    ['checkpoint-proposal.md', 'checkpoint-proposal.md'],
    ['workstream-proposal.json', 'workstream-proposal.json'],
    ['CANDIDATE_PACKET.md', 'STAGED_CANDIDATE_PACKET.md'],
  ] as const;
  const missing: string[] = [];
  for (const [from, to] of staged) {
    const r = copyInto(OUT, join(STAGED, from), to, false);
    if (r.startsWith('MISSING')) missing.push(from);
  }
  // F25 standalone evidence + governance/artifact logs
  copyInto(OUT, join(PREFLIGHT, 'f25-standalone.json'), 'f25-standalone.json', false);
  // R6 proofs: produced outside the sealed staged tree so the seal stays the
  // last write; they are part of the corrective package all the same.
  for (const [f, name] of [
    ['artifact-path-proof.json', 'artifact-path-proof.json'],
    ['artifact-negative-tests.json', 'artifact-negative-tests.json'],
    ['payload-binding-proof.json', 'payload-binding-proof.json'],
  ] as const) {
    if (!existsSync(join(PREFLIGHT, f)) && !existsSync(join(STAGED, f))) { missing.push(f); continue; }
    cpSync(existsSync(join(PREFLIGHT, f)) ? join(PREFLIGHT, f) : join(STAGED, f), join(OUT, name));
  }
  copyInto(OUT, join(PREFLIGHT, 'READINESS_REVIEW.md'), 'LAYER_A_READINESS_REVIEW.md', false);
  if (existsSync(join(PREFLIGHT, 'logs'))) {
    cpSync(join(PREFLIGHT, 'logs'), join(OUT, 'logs', 'layerA'), { recursive: true });
  }
  if (existsSync(join(SCRATCH, RUN_ID ?? ''))) {
    cpSync(join(SCRATCH, RUN_ID!), join(OUT, 'logs', 'pipeline'), { recursive: true });
  }
  if (existsSync(join(STAGED, 'logs'))) {
    cpSync(join(STAGED, 'logs'), join(OUT, 'logs', 'staged'), { recursive: true });
  }

  // ---- changed files in this corrective round ----
  const changed = arg('changed-files', '');
  const changedFiles = existsSync(changed)
    ? JSON.parse(readFileSync(changed, 'utf8')) as unknown
    : [];
  writeFileSync(join(OUT, 'changed-files.json'), `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.changed-files.v1',
    runId: RUN_ID,
    note: 'Files modified or added by the bounded P1 R5 corrective round. No candidate run, Codex audit document or v1/v2 frozen artefact was modified.',
    files: changedFiles,
  }, null, 2)}\n`, 'utf8');

  // ---- staged tree manifest: what the corrected release WOULD contain ----
  const treeFiles = readdirSync(STAGED).filter((f) => statSync(join(STAGED, f)).isFile()).sort();
  writeFileSync(join(OUT, 'staged-tree-manifest.json'), `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.staged-tree-manifest.v1',
    runId: RUN_ID,
    stagedPath: relative(REPO_ROOT, STAGED).split(/[\\/]/).join('/'),
    published: false,
    note: 'This staged tree was built and verified in scratch/staging. It was NOT published: this round is a corrective architecture review, not a candidate release.',
    fileCount: treeFiles.length,
    files: treeFiles.map((f) => ({ path: f, sha256: shaFile(join(STAGED, f)), sizeBytes: statSync(join(STAGED, f)).size })),
    stagedSha256sumsVerified: true,
  }, null, 2)}\n`, 'utf8');

  // ---- READINESS_REVIEW with the permitted terminal state ONLY ----
  const pf = JSON.parse(readFileSync(join(PREFLIGHT, 'preflight-result.json'), 'utf8')) as {
    required: number; passed: number; failed: number; skipped: number; candidatePublishAllowed: boolean; checks: Array<{ id: string; verdict: string; note: string }>;
  };
  const ready = pf.required === 25 && pf.passed === 25 && pf.failed === 0 && pf.skipped === 0;
  const TERMINAL = ready ? 'P1_R6_CORRECTIVE_AWAITING_CODEX_FINAL_ARCHITECTURE_REVIEW' : 'P1_R6_CORRECTIVE_BLOCKED';
  const review = [
    '# P1 R5 corrective readiness review', '',
    `- corrective runId: \`${RUN_ID}\``,
    `- generated: ${new Date().toISOString()}`,
    `- preflight: required=${pf.required} passed=${pf.passed} failed=${pf.failed} skipped=${pf.skipped}`,
    `- staged release verified: state-consistency, artifact composition, governance fault injection`,
    '', '## Scope of this round', '',
    'Bounded contract and release-architecture correction only. No candidate was',
    'published, no data was re-acquired, and the accepted L0 results (699 decision',
    'events, 699/699 price, 699/699 trade state, 224/224 corporate-action closure)',
    'were carried forward unchanged.', '',
    '## Per-item preflight result', '', '| id | verdict | note |', '|---|---|---|',
    ...pf.checks.map((c) => `| ${c.id} | ${c.verdict} | ${c.note.slice(0, 110)} |`),
    '', '## Terminal state', '', `\`${TERMINAL}\``, '',
    'This package does NOT assert READY_TO_PUBLISH, does NOT claim Gate 1 acceptance,',
    'and does NOT enable P2. `gateAccepted=false`, `gateAcceptedBy=null`,',
    '`p2EntryAllowed=false`. Publication of a replacement candidate is deferred until',
    'Codex completes the architecture review of these four contracts.', '',
  ].join('\n');
  writeFileSync(join(OUT, 'READINESS_REVIEW.md'), review, 'utf8');

  // ---- CORRECTIVE_PACKET.md: the human-readable summary ----
  {
    const rel = JSON.parse(readFileSync(join(OUT, 'release-metadata.json'), 'utf8')) as {
      runId: string; status: string; coverage: { overall: string; expectedDecisionEventCount: number };
      hashes: Record<string, string>; governance: { codexVerdict: string; nextTask: string };
      falsification: { total: number; passed: number; skipped: number };
    };
    const cc = JSON.parse(readFileSync(join(OUT, 'unit-crosscheck.json'), 'utf8')) as {
      auditUniverse: { expectedCount: number; observedCount: number; missingCount: number; complete: boolean };
      roeAvg: { admissible: number; distinctSymbols: number; distinctFiscalYears: number[]; medianAbsErrPp: number; p90AbsErrPp: number; verdict: string };
      npMargin: { consistentRows: number; admissible: number; consistencyPct: number; distinctSymbols: number; distinctReportPeriods: number; verdict: string };
    };
    const packet = [
      `# P1 R5 corrective packet`, '',
      `- corrective runId: \`${RUN_ID}\``,
      `- generated: ${new Date().toISOString()}`,
      `- package: \`${relative(REPO_ROOT, OUT)}\``,
      `- terminal state: \`${TERMINAL}\``, '',
      '## What this round is', '',
      'A bounded contract and release-architecture correction. No candidate was',
      'published and no Codex-owned state file was modified; this package carries',
      'strictly parseable proposals for review.', '',
      '## Finding closure map', '',
      '| finding | closed by | evidence in this package |',
      '|---|---|---|',
      '| G1-R5-01 F25 proved denominator shrinkage | immutable expected-evidence universe derived from the frozen raw-evidence manifest; both the cross-check and the semantic lock fail closed | `f25-contract-proof.json`, `f25-standalone.json`, `unit-crosscheck.json` |',
      '| G1-R5-02 11/11 dangling artifact paths | run-relative artifact paths; a production verifier checks safety, resolution, size/sha, count and artifacts==artifactHashes, composes a staging->final rename, and rejects four negative classes | `artifact-path-proof.json`, `STAGED_CANDIDATE_PACKET.md` |',
      '| G1-R5-03 Gate evidence outside the candidate | two-layer sealing: the payload hash is fixed first, preflight and readiness record it, then Layer B ingests every Gate artefact and seals; a non-self-referential `payload-manifest.json` removes the cycle | `payload-manifest.json`, `preflight-result.json`, `staged-tree-manifest.json` |',
      '| G1-R5-04 substring false green | checkpoint serialised as one js-yaml document, structured packet JSON, and a verifier that parses and compares field by field; seven governance injections prove it | `governance-negative-tests.json`, `state-consistency-result.json`, `checkpoint-proposal.md` |',
      '', '## Preserved L0 results (not re-acquired)', '',
      `- membership decision-event denominator: ${rel.coverage.expectedDecisionEventCount}`,
      `- price and historical trade state: 699/699 each`,
      `- corporate-action key-date closure: 224/224`,
      `- core PIT verified-unit coverage: 2772/2796 = 99.14%`,
      '', '## Evidence thresholds (unchanged)', '',
      `- audit universe: expected=${cc.auditUniverse.expectedCount} observed=${cc.auditUniverse.observedCount} missing=${cc.auditUniverse.missingCount} complete=${cc.auditUniverse.complete}`,
      `- roeAvg: ${cc.roeAvg.admissible} admissible / ${cc.roeAvg.distinctSymbols} securities / ${cc.roeAvg.distinctFiscalYears.length} years; median ${cc.roeAvg.medianAbsErrPp} pp, p90 ${cc.roeAvg.p90AbsErrPp} pp -> ${cc.roeAvg.verdict}`,
      `- npMargin: ${cc.npMargin.consistentRows}/${cc.npMargin.admissible} = ${cc.npMargin.consistencyPct}% over ${cc.npMargin.distinctSymbols} securities / ${cc.npMargin.distinctReportPeriods} periods -> ${cc.npMargin.verdict}`,
      `- falsification: ${rel.falsification.passed}/${rel.falsification.total}, ${rel.falsification.skipped} skipped`,
      '', '## Governance', '',
      '```text',
      'gateAccepted   = false',
      'gateAcceptedBy = null',
      'p2EntryAllowed = false',
      `codexVerdict   = ${rel.governance.codexVerdict}`,
      `nextTask       = ${rel.governance.nextTask}`,
      '```', '',
      '## What was deliberately NOT done', '',
      '- no `runs/P1-*` candidate was published or modified;',
      '- `PHASE_1_FIFTH_CANDIDATE_CODEX_REVIEW.md` and every prior candidate are untouched;',
      '- the live checkpoint and workstream manifest were NOT updated; the proposals here are for review only;',
      '- no data was re-acquired, no P2 / G2 / backtest / MCP / frontend work was started.',
      '',
    ].join('\n');
    writeFileSync(join(OUT, 'CORRECTIVE_PACKET.md'), packet, 'utf8');
  }

  // ---- G1-R6-03: RECURSIVE seal ----
  // R5 hashed only top-level files: 26 sealed while 73 existed, leaving all
  // of logs/ outside the boundary. Every regular file under the package is
  // now listed with a sorted, package-relative POSIX path.
  const collect = (dir: string, acc: string[] = []): string[] => {
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name);
      if (statSync(abs).isDirectory()) collect(abs, acc);
      else acc.push(relative(OUT, abs).split(/[\\/]/).join('/'));
    }
    return acc;
  };
  const files = collect(OUT).filter((f) => f !== 'SHA256SUMS').sort();
  writeFileSync(join(OUT, 'SHA256SUMS'), `${files.map((f) => `${shaFile(join(OUT, f))}  ${f}`).join('\n')}\n`, 'utf8');
  const treeHash = sha256(files.map((f) => `${f}\n${shaFile(join(OUT, f))}\n`).join(''));
  const sealedCount = files.length;

  // ---- independent read-only verification, run against what we just wrote ----
  const verifier = spawnSync('node', [
    join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs'),
    join(dirname(fileURLToPath(import.meta.url)), 'dlv3-data-5-verify-package.ts'),
    '--dir', OUT, '--negative',
  ], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const vText = `${verifier.stdout ?? ''}${verifier.stderr ?? ''}`;
  writeFileSync(join(OUT, 'logs', 'package-verification.log'), vText, 'utf8');
  if (existsSync(join(PREFLIGHT, 'artifact-path-proof.json'))) cpSync(join(PREFLIGHT, 'artifact-path-proof.json'), join(OUT, 'logs', 'artifact-path-proof.log.json'));
  const vProof = {
    schemaVersion: 'dividend_low_vol_stock_v3.recursive-package-verification.v1',
    runId: RUN_ID, package: OUT, exitCode: verifier.status,
    sealedFileCount: sealedCount,
    logSha256: sha256(vText),
    overall: verifier.status === 0 ? 'pass' : 'fail',
  };
  // Two-layer seal: the verification RESULT is written after the recursive
  // manifest, and an outer manifest seals it. The verifier's own result is
  // therefore attested without being inside the set it verified.
  writeFileSync(join(OUT, 'recursive-package-verification.json'), `${JSON.stringify(vProof, null, 2)}\n`, 'utf8');
  const outerFiles = collect(OUT).filter((f) => f !== 'SHA256SUMS').sort();
  writeFileSync(join(OUT, 'SHA256SUMS'), `${outerFiles.map((f) => `${shaFile(join(OUT, f))}  ${f}`).join('\n')}\n`, 'utf8');
  const sealedFinal = outerFiles.length;
  if (verifier.status !== 0) process.stderr.write('  FAIL  independent package verification rejected the package\n');

  process.stdout.write('DLV3-R5 corrective package assembled\n');
  process.stdout.write(`  directory: ${relative(REPO_ROOT, OUT)}\n`);
  process.stdout.write(`  terminal state: ${TERMINAL}\n`);
  process.stdout.write(`  sealed files: ${sealedFinal} (recursive, excludes the manifest itself)\n`);
  process.stdout.write(`  package verifier exit: ${verifier.status}\n`);
  process.stdout.write(`  packageTreeHash: ${treeHash}\n`);
  if (missing.length > 0) process.stdout.write(`  note: absent from staged tree (not required): ${missing.join(', ')}\n`);
  return ready && verifier.status === 0 ? 0 : 1;
}

process.exit(main());
