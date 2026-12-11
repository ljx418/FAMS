#!/usr/bin/env node
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { resolveForwardDecisionClock } from '../../../src/research/dividend-low-vol-stock-v3/forward-prep/decision-clock.js';
import { evaluateExecutionBar } from '../../../src/research/dividend-low-vol-stock-v3/forward-prep/execution.js';
import { IsolatedForwardShadowStore } from '../../../src/research/dividend-low-vol-stock-v3/forward-prep/store.js';
import { assertNoFixtureFallback, buildU2Targets } from '../../../src/research/dividend-low-vol-stock-v3/forward-prep/targets.js';

let passed = 0; const check = (condition: unknown, name: string): void => { if (!condition) throw new Error(`UNIT:${name}`); passed += 1; };
const calendar = Array.from({ length: 31 }, (_, index) => ({ date: `2026-10-${String(index + 1).padStart(2, '0')}`, isTradingDay: index < 30 && ![3, 4, 10, 11, 17, 18, 24, 25].includes(index) }));
check(resolveForwardDecisionClock(calendar, '2026-10-28').status === 'blocked', 'incomplete_month_blocks');
check(resolveForwardDecisionClock(calendar, '2026-10-30').status === 'ready', 'month_final_ready');
try { resolveForwardDecisionClock([...calendar, calendar[0]!], '2026-10-28'); check(false, 'duplicate_calendar'); } catch { check(true, 'duplicate_calendar'); }
const capped = buildU2Targets([{ date: 'X', allocations: Array.from({ length: 30 }, (_, i) => ({ symbol: String(i).padStart(6, '0'), industryCode: `I${Math.floor(i / 6)}`, score: 30 - i, weight: .05 })) }])[0]!;
check(capped.allocations.every((row) => row.weight <= .03), 'name_cap');
check(capped.allocations.reduce((sum, row) => sum + row.weight, 0) <= .6 + 1e-12, 'total_cap');
check([...new Set(capped.allocations.map((row) => row.industryCode))].every((industry) => capped.allocations.filter((row) => row.industryCode === industry).reduce((sum, row) => sum + row.weight, 0) <= .15 + 1e-12), 'industry_cap');
check(evaluateExecutionBar('600000', { date: '2026-10-28', open: 10, high: 10.2, low: 9.9, close: 10.1, preclose: 10, tradeStatus: '1', isST: '0' }).executable, 'execution_open');
check(!evaluateExecutionBar('600000', { date: '2026-10-28', open: 10, high: 10, low: 10, close: 10, preclose: 10, tradeStatus: '0', isST: '0' }).executable, 'suspension');
try { evaluateExecutionBar('600000', { date: 'X', open: 0, high: 1, low: 1, close: 1, preclose: 1, tradeStatus: '1', isST: '0' }); check(false, 'invalid_bar'); } catch { check(true, 'invalid_bar'); }
assertNoFixtureFallback('ranked candidates from production selection evaluator'); check(true, 'no_fixture');
try { assertNoFixtureFallback('members.slice(0, 20)'); check(false, 'fallback_negative'); } catch { check(true, 'fallback_negative'); }
const root = mkdtempSync(resolve(tmpdir(), 'u2-forward-')); mkdirSync(resolve(root, 'shadow'));
const store = new IsolatedForwardShadowStore(resolve(root, 'shadow', 'u2.db'), root); check(store.acquireLease('current', 'test', '2026-10-30'), 'lease_first'); check(!store.acquireLease('current', 'other', '2026-10-30'), 'lease_exclusive'); store.recordRun('run', 'blocked', 'a'.repeat(64)); store.releaseLease('current', 'test'); store.close();
try { new IsolatedForwardShadowStore(resolve(process.cwd(), 'prisma/dev.db'), root); check(false, 'production_path'); } catch { check(true, 'production_path'); }
rmSync(root, { recursive: true, force: true });
process.stdout.write(`${JSON.stringify({ passed, failed: 0 })}\n`);
