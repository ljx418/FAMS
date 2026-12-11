/** Targeted offline supplemental proof; the legacy probe is diagnostic and never a candidate. */
import fs from 'node:fs';
import { phase31RunPublicationBoundaryControls } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/publication-boundary-controls.js';
import { phase31InstallWriteGuard } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/write-guard.js';
import { phase31CanonicalBytes } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/contracts.js';
const guard = phase31InstallWriteGuard('/work/phase31', '/work/phase31/disk-budget.jsonl');
const cases = phase31RunPublicationBoundaryControls('/work/phase31/streaming-publication-controls', true);
const failures = cases.filter((row) => !row.ok);
fs.writeFileSync('/work/phase31/streaming-publication-results.json', phase31CanonicalBytes({ cases, failures,
  passed: cases.length - failures.length, failed: failures.length, budget: guard.budget.state(), permissions: 'offline; no production/network/performance' }));
console.log(JSON.stringify({ passed: cases.length - failures.length, failed: failures.length, failures }));
process.exitCode = failures.length === 0 ? 0 : 1;
