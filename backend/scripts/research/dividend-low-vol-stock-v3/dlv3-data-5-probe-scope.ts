#!/usr/bin/env node
/** Probe the shared temporal-scope guard: prints the verdict for one date. */
import { evaluateTemporalScope } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-temporal-scope.js';
import { resolveScope } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';
const date = process.argv[2] ?? '2026-01-01';
const scope = resolveScope(process.argv[3] ?? 'l2');
const v = evaluateTemporalScope(date, 'metric', scope);
process.stdout.write(`scope=${scope.dataLevel} date=${date} inScope=${v.inScope} reason=${v.reason}\n`);
if (v.inScope) process.exit(1);
