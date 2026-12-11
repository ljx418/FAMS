/**
 * ELG-BTUX-E0 — build the R1 package.
 *
 * The build reads the accepted ARC-1 bytes, derives the denominators, the arms, the
 * coverage manifest, the provenance manifest, the execution contract and the four schemas,
 * and writes them into two INDEPENDENT absolute scratch roots.
 *
 * It performs no network access, no database access and no service access. The two roots
 * must end up byte-identical: that is the dual-root acceptance of the campaign contract.
 */

import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

import { ELG_E0_FILE_NAMES, ELG_E0_SCHEMA_VERSION, ELG_E0_STRATEGY_ID } from '../../../src/research/equity-leader-grid-backtest/contract/index.js';
import {
  ELG_ATTEMPT,
  ElgE0BlockedInputDrift,
  buildPackage,
  digestMap,
  say,
  scratchRoot,
  writePackage,
} from './elg-e0-common.js';

/** Build the package and write it into the two independent scratch roots. */
function main(): void {
  let result;
  try {
    result = buildPackage();
  } catch (error) {
    if (error instanceof ElgE0BlockedInputDrift) {
      say(`BLOCKED_INPUT_DRIFT ${error.drifted.join(',')}`);
      process.exitCode = 2;
      return;
    }
    throw error;
  }
  const built = result.built;

  const runRoot = scratchRoot(built.runId);
  const rootA = resolve(runRoot, 'root-a');
  const rootB = resolve(runRoot, 'root-b');

  rmSync(resolve(rootA, ELG_E0_FILE_NAMES.verification), { force: true });
  rmSync(resolve(rootB, ELG_E0_FILE_NAMES.verification), { force: true });
  writePackage(rootA, built);
  writePackage(rootB, built);

  const digestsA = digestMap(rootA, [ELG_E0_FILE_NAMES.verification]);
  const digestsB = digestMap(rootB, [ELG_E0_FILE_NAMES.verification]);
  const pathsA = Object.keys(digestsA).sort();
  const pathsB = Object.keys(digestsB).sort();
  const differing = pathsA.filter((path) => digestsB[path] !== digestsA[path]);
  const onlyA = pathsA.filter((path) => !(path in digestsB));
  const onlyB = pathsB.filter((path) => !(path in digestsA));
  const identical = differing.length === 0 && onlyA.length === 0 && onlyB.length === 0;

  say(`attempt ${ELG_ATTEMPT}`);
  say(`runId ${built.runId}`);
  say(`rootA ${rootA}`);
  say(`rootB ${rootB}`);
  say(`files ${pathsA.length}`);
  say(`dualRootIdentical ${identical}`);
  for (const path of pathsA) {
    say(`  ${digestsA[path]}  ${path}`);
  }
  if (!identical) {
    say(`differing ${differing.join(',')}`);
    say(`onlyInRootA ${onlyA.join(',')}`);
    say(`onlyInRootB ${onlyB.join(',')}`);
    process.exitCode = 3;
  }

  say(
    `summary schemaVersion=${ELG_E0_SCHEMA_VERSION} strategyId=${ELG_E0_STRATEGY_ID} ` +
      `arms=${built.arms.armCount} sessions=${built.denominators.calendar.sessionCount} symbols=${built.denominators.symbols.symbolCount} ` +
      `factUnits=${built.denominators.factUnits.factUnitCount} unknownFactUnits=${built.denominators.factUnits.unknownFactUnitCount} ` +
      `decisionDates=${built.denominators.decisionDateDenominator.monthlyDecisionDates.length} ` +
      `provenanceRows=${built.provenance.rows.length} blockers=${built.coverage.blockers.length}`,
  );
}

main();
