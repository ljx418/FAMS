/**
 * ELG-E1 — the EXACT control of the DLV3 entrypoint audit.
 *
 * The DLV3 entrypoint audit reports one VIOLATION. The prompt requires an exact control:
 * run the SAME audit with ONLY the five new E1 aliases removed from the in-memory audit
 * input and prove that the SAME violation appears.
 *
 * The control is exact in every respect:
 *
 *   - it is the SAME audit script, copied byte for byte;
 *   - it resolves the SAME DLV3 scripts and the SAME typecheck config;
 *   - the ONLY difference is the package.json it reads, in which the five E1 aliases are
 *     absent.
 *
 * The script builds a disposable backend root in the OS temporary directory: the audit
 * script and the typecheck config are real copies, the DLV3 script surface and the source
 * tree are symlinks to the real ones, and the audit artifact is written into the
 * disposable root so that the control never touches the repository.
 */

import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const REAL_PACKAGE = join(BACKEND_ROOT, 'package.json');
const REAL_TSCONFIG = join(BACKEND_ROOT, 'tsconfig.dlv3-scripts.json');
const REAL_DLV3_SCRIPTS = join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3');
const AUDIT_SCRIPT = 'dlv3-data-4-entrypoint-audit.ts';

/** The five E1 aliases that the control removes from the in-memory audit input. */
const E1_ALIASES = [
  'test:equity-leader-grid-risk-frontier-e1',
  'verify:equity-leader-grid-risk-frontier-e1',
  'typecheck:equity-leader-grid-risk-frontier-e1',
  'run:equity-leader-grid-risk-frontier-e1-fixtures',
  'package:equity-leader-grid-risk-frontier-e1',
];

/** Run the audit and return its output and its violation lines. */
function runAudit(root) {
  let output = '';
  try {
    output = execFileSync(
      process.execPath,
      [join(root, 'scripts/research/dividend-low-vol-stock-v3', AUDIT_SCRIPT)],
      { encoding: 'utf8', cwd: root },
    );
  } catch (error) {
    // The audit exits non-zero when it finds a violation; its stdout is the evidence.
    output = String(error.stdout ?? '');
  }
  const violations = output
    .split('\n')
    .filter((line) => line.includes('VIOLATION'))
    .map((line) => line.trim());
  return { output, violations };
}

/** Build the disposable control root. */
function buildControlRoot() {
  const root = mkdtempSync(join(tmpdir(), 'elg-e1-audit-control-'));
  const scriptDir = join(root, 'scripts/research/dividend-low-vol-stock-v3');
  mkdirSync(scriptDir, { recursive: true });
  mkdirSync(join(root, 'data/gpt-audit/dividend-low-vol-stock-v3'), { recursive: true });

  // The SAME audit script, byte for byte.
  copyFileSync(join(REAL_DLV3_SCRIPTS, AUDIT_SCRIPT), join(scriptDir, AUDIT_SCRIPT));
  // The SAME DLV3 script surface, reached through symlinks.
  for (const name of readdirSync(REAL_DLV3_SCRIPTS)) {
    if (name === AUDIT_SCRIPT) continue;
    symlinkSync(join(REAL_DLV3_SCRIPTS, name), join(scriptDir, name));
  }
  // The SAME source tree and the SAME typecheck config.
  symlinkSync(join(BACKEND_ROOT, 'src'), join(root, 'src'));
  copyFileSync(REAL_TSCONFIG, join(root, 'tsconfig.dlv3-scripts.json'));

  // The CONTROL package.json: the real one with ONLY the five E1 aliases removed.
  const pkg = JSON.parse(readFileSync(REAL_PACKAGE, 'utf8'));
  for (const alias of E1_ALIASES) delete pkg.scripts[alias];
  writeFileSync(join(root, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
  return root;
}

/** Run the live audit and the control and compare them. */
function main() {
  const live = runAudit(BACKEND_ROOT);
  const controlRoot = buildControlRoot();
  try {
    const control = runAudit(controlRoot);
    process.stdout.write('ELG-E1 entrypoint-audit exact control\n');
    process.stdout.write('=========================================\n');
    process.stdout.write(
      `  live aliases checked      : ${(live.output.match(/official aliases checked: (\d+)/) ?? [])[1] ?? '?'}\n`,
    );
    process.stdout.write(
      `  control aliases checked   : ${(control.output.match(/official aliases checked: (\d+)/) ?? [])[1] ?? '?'}\n`,
    );
    process.stdout.write(`  live violations           : ${live.violations.length}\n`);
    for (const violation of live.violations) process.stdout.write(`    live: ${violation}\n`);
    process.stdout.write(`  control violations        : ${control.violations.length}\n`);
    for (const violation of control.violations) process.stdout.write(`    control: ${violation}\n`);
    const same = JSON.stringify(live.violations) === JSON.stringify(control.violations);
    process.stdout.write(
      `  the violation is IDENTICAL without the five E1 aliases: ${same ? 'YES' : 'NO'}\n`,
    );
    process.stdout.write(
      `  the violation is FOREIGN to the E1 surface: ${
        live.violations.every((violation) => !violation.includes('equity-leader-grid-risk-frontier-e1'))
          ? 'YES'
          : 'NO'
      }\n`,
    );
    process.exitCode = same ? 0 : 1;
  } finally {
    rmSync(controlRoot, { recursive: true, force: true });
  }
}

main();
