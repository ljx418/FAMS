#!/usr/bin/env node
/**
 * DLV3-310 — the Gate 5 case CLI: a REAL production entry point.
 *
 * The CLI runs one counter-example of the catalogue and it NEVER turns a
 * production guard into a success:
 *
 *   * a guard that is raised propagates: the process exits NON-ZERO;
 *   * a structured refusal (a guard that the production returns instead of
 *     raising) is mapped to a NON-ZERO exit with the guard on stderr.
 *
 * The falsification suite spawns this CLI as a child process and observes its
 * REAL exit code. A caught exception that exits 0 would be a false green.
 */

import { createHash } from 'node:crypto';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/ledger/journal.js';
import { CASES, type Mode } from './dlv3-data-5-gate5-cases.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : dflt;
}
const caseId = arg('case');
const mode = (arg('mode', 'control') as Mode);
const definition = CASES.find((c) => c.id === caseId);
if (!definition) {
  process.stderr.write(`unknown case: ${caseId}\n`);
  process.exit(2);
}

const digest = (value: unknown): string => createHash('sha256').update(canonicalJson(value)).digest('hex');

let outcome;
try {
  outcome = definition.run(mode);
} catch (error) {
  const code = (error as { code?: string }).code ?? 'UNKNOWN';
  // the guard propagates: the exit code is NON-ZERO
  process.stderr.write(`GUARD::${code}\n${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(3);
}

process.stdout.write(`${canonicalJson({
  case: definition.id,
  matrix: definition.matrix,
  mode,
  outcome: outcome.outcome,
  guard: outcome.guard,
  stateHash: digest(outcome.state),
  bytesHash: digest(outcome.bytes),
})}\n`);

if (outcome.outcome === 'guarded') {
  // a structured refusal is mapped to a NON-ZERO exit as well
  process.stderr.write(`GUARD::${outcome.guard ?? 'UNKNOWN'}\n`);
  process.exit(3);
}
process.exit(0);
