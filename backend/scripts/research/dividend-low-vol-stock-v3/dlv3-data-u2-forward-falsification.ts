#!/usr/bin/env node
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { resolveForwardDecisionClock } from '../../../src/research/dividend-low-vol-stock-v3/forward-prep/decision-clock.js';
import { evaluateExecutionBar } from '../../../src/research/dividend-low-vol-stock-v3/forward-prep/execution.js';
import { IsolatedForwardShadowStore } from '../../../src/research/dividend-low-vol-stock-v3/forward-prep/store.js';
import { assertNoFixtureFallback, buildU2Targets } from '../../../src/research/dividend-low-vol-stock-v3/forward-prep/targets.js';

const rows: Array<{ id: string; guard: string; caught: boolean }> = [];
const rejected = (id: string, guard: string, run: () => unknown): void => { try { run(); rows.push({ id, guard, caught: false }); } catch (error) { rows.push({ id, guard, caught: String(error).includes(guard) }); } };
const calendar = Array.from({ length: 31 }, (_, index) => ({ date: `2026-10-${String(index + 1).padStart(2, '0')}`, isTradingDay: index < 30 && ![3,4,10,11,17,18,24,25].includes(index) }));
rows.push({ id: 'FWD-01-incomplete-decision', guard: 'U2_FORWARD_DECISION_MONTH_INCOMPLETE', caught: resolveForwardDecisionClock(calendar, '2026-10-28').status === 'blocked' });
rejected('FWD-02-calendar-duplicate', 'U2_FORWARD_CALENDAR_INVALID', () => resolveForwardDecisionClock([...calendar, calendar[0]!], '2026-10-28'));
rejected('FWD-03-calendar-scope', 'U2_FORWARD_CALENDAR_SCOPE', () => resolveForwardDecisionClock(calendar.map((row) => ({ ...row, date: row.date.replace('2026-10', '2026-09') })), '2026-10-28'));
rejected('FWD-04-first-n', 'U2_FORWARD_FIXTURE_FALLBACK', () => assertNoFixtureFallback('members.slice(0, 20)'));
rejected('FWD-05-fixed-five-percent', 'U2_FORWARD_FIXTURE_FALLBACK', () => assertNoFixtureFallback('return { weight: 0.05 }'));
rejected('FWD-06-invalid-open', 'U2_FORWARD_BAR_INVALID', () => evaluateExecutionBar('600000', { date: 'X', open: 0, high: 1, low: 1, close: 1, preclose: 1, tradeStatus: '1', isST: '0' }));
rejected('FWD-07-unknown-state', 'U2_FORWARD_TRADE_STATE_UNKNOWN', () => evaluateExecutionBar('600000', { date: 'X', open: 1, high: 1, low: 1, close: 1, preclose: 1, tradeStatus: 'unknown', isST: '0' }));
const target = buildU2Targets([{ date: 'X', allocations: [{ symbol: 'A', industryCode: 'I', score: 2, weight: .5 }, { symbol: 'B', industryCode: 'I', score: 1, weight: .5 }] }])[0]!;
rows.push({ id: 'FWD-08-cap-mutation', guard: 'U2_CAPS', caught: target.allocations.every((row) => row.weight <= .03) && target.allocations.reduce((sum, row) => sum + row.weight, 0) <= .15 });
const root = mkdtempSync(resolve(tmpdir(), 'u2-falsification-')); mkdirSync(resolve(root, 'shadow'));
rejected('FWD-09-production-store', 'U2_FORWARD_STORE_NOT_ISOLATED', () => new IsolatedForwardShadowStore(resolve(process.cwd(), 'prisma/dev.db'), root));
const store = new IsolatedForwardShadowStore(resolve(root, 'shadow/test.db'), root); const first = store.acquireLease('only', 'A', 'X'), second = store.acquireLease('only', 'B', 'X'); rows.push({ id: 'FWD-10-lease-collision', guard: 'LEASE_EXCLUSIVE', caught: first && !second }); store.close(); rmSync(root, { recursive: true, force: true });
const failed = rows.filter((row) => !row.caught); process.stdout.write(`${JSON.stringify({ total: rows.length, passed: rows.length - failed.length, failed: failed.length, skipped: 0, rows })}\n`); if (failed.length) process.exitCode = 1;

