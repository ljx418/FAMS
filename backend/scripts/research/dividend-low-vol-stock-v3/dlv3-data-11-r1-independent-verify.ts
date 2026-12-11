#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Event = { eventId: string; date: string; type: string; symbol?: string; payload: Record<string, unknown>; seq: number };
type Evidence = Record<string, any>;
const argv = process.argv.slice(2);
const arg = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return argv[index + 1]!; };
const evidencePath = resolve(arg('evidence')); const outputPath = resolve(arg('output'));
const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const canonical = (value: unknown): string => value === null || typeof value !== 'object' ? JSON.stringify(value)
  : Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
    : `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
const originalBytes = readFileSync(evidencePath); const original = JSON.parse(originalBytes.toString('utf8')) as Evidence;

const recompute = (evidence: Evidence): { findings: string[]; ledger: Array<Record<string, number | string>> } => {
  const findings: string[] = [];
  const result = evidence.results?.[0]; const audit = result?.audit;
  if (!audit || !Array.isArray(audit.journal) || !Array.isArray(audit.dailyLedger)) return { findings: ['AUDIT_SURFACE_MISSING'], ledger: [] };
  if (evidence.purpose !== 'locked_validation_evidence' || evidence.validationMetricsOpened !== 0 || evidence.validationEvidenceReplays !== 1) findings.push('PURPOSE_OR_ATTEMPT_MISMATCH');
  const trace = evidence.openTrace;
  if (!trace?.exact || trace.totalOpens !== trace.entries?.length || trace.holdoutReads !== 0) findings.push('OPEN_TRACE_INVALID');
  for (const entry of trace?.entries ?? []) {
    if (entry.maximumFactDate !== null && entry.maximumFactDate > '2024-09-30') findings.push(`FORBIDDEN_OPEN:${entry.path}`);
    if (!/^[a-f0-9]{64}$/u.test(String(entry.sha256))) findings.push(`OPEN_HASH_INVALID:${entry.path}`);
  }
  const journal = audit.journal as Event[];
  if (sha(canonical(journal)) !== audit.journalHash) findings.push('JOURNAL_HASH_MISMATCH');
  const eventIds = new Set<string>(); let previousSeq = 0;
  for (const event of journal) {
    if (eventIds.has(event.eventId)) findings.push(`DUPLICATE_EVENT:${event.eventId}`);
    eventIds.add(event.eventId);
    if (event.seq <= previousSeq) findings.push(`EVENT_ORDER:${event.seq}`);
    previousSeq = event.seq;
  }

  let cashFen = 0; let receivableFen = 0; let commissionFen = 0; let stampDutyFen = 0; let slippageFen = 0; let dividendCashFen = 0; let realizedFen = 0;
  const positions = new Map<string, { symbol: string; bucket: string; quantity: number; costBasisFen: number }>();
  const marks = new Map<string, number>(); const receivables = new Map<string, number>(); const ledger: Array<Record<string, number | string>> = [];
  const byDate = new Map<string, Event[]>();
  for (const event of journal) byDate.set(event.date, [...(byDate.get(event.date) ?? []), event]);
  for (const [date, events] of [...byDate].sort(([left], [right]) => left.localeCompare(right))) {
    for (const event of events.sort((left, right) => left.seq - right.seq)) {
      const p = event.payload;
      if (event.type === 'capital_contributed') cashFen += Number(p['amountFen']);
      if (event.type === 'mark_to_market') for (const [symbol, mark] of Object.entries((p['closesFen'] ?? {}) as Record<string, unknown>)) marks.set(symbol, Number(mark));
      if (event.type === 'fill_executed') {
        const symbol = String(p['symbol']); const bucket = String(p['bucket']); const key = `${symbol}|${bucket}`;
        const quantity = Number(p['quantity']); const gross = Number(p['grossFen']); const commission = Number(p['commissionFen']); const duty = Number(p['stampDutyFen']); const slippage = Number(p['slippageFen']);
        if (gross !== quantity * Number(p['executionPriceFen'])) findings.push(`FILL_GROSS:${event.eventId}`);
        const expectedCommission = Math.max(1_000, Math.round(gross * 0.0005));
        if (commission !== expectedCommission) findings.push(`COMMISSION:${event.eventId}`);
        commissionFen += commission; stampDutyFen += duty; slippageFen += slippage;
        const current = positions.get(key) ?? { symbol, bucket, quantity: 0, costBasisFen: 0 };
        if (p['side'] === 'buy') { cashFen -= gross + commission + duty + slippage; current.quantity += quantity; current.costBasisFen += gross + commission + duty + slippage; }
        else { if (quantity > current.quantity) findings.push(`OVERSELL:${event.eventId}`); const released = current.quantity === 0 ? 0 : Math.round(current.costBasisFen * quantity / current.quantity); current.quantity -= quantity; current.costBasisFen -= released; cashFen += gross - commission - duty - slippage; realizedFen += gross - commission - duty - slippage - released; }
        positions.set(key, current);
      }
      if (event.type === 'dividend_receivable_accrued') { const id = String(p['entitlementId']); const gross = Number(p['grossFen']); receivables.set(id, gross); receivableFen += gross; }
      if (event.type === 'dividend_receivable_settled') { const id = String(p['entitlementId']); const gross = Number(p['grossFen']); if (receivables.get(id) !== gross) findings.push(`DIVIDEND_SETTLEMENT:${id}`); receivables.delete(id); receivableFen -= gross; cashFen += gross; dividendCashFen += gross; }
    }
    const active = [...positions.values()].filter((position) => position.quantity > 0);
    const marketValueFen = active.reduce((sum, position) => sum + position.quantity * (marks.get(position.symbol) ?? 0), 0);
    const totalEquityFen = cashFen + marketValueFen + receivableFen;
    ledger.push({ date, cashFen, marketValueFen, dividendReceivableFen: receivableFen, totalEquityFen, positions: active.length, feesFen: commissionFen + stampDutyFen + slippageFen, realizedFen, coreQuantity: active.filter((position) => position.bucket === 'core').reduce((sum, position) => sum + position.quantity, 0), satelliteQuantity: active.filter((position) => position.bucket === 'satellite').reduce((sum, position) => sum + position.quantity, 0) });
  }
  if (ledger.length !== audit.dailyRows) findings.push('DAILY_DENOMINATOR_MISMATCH');
  const published = audit.dailyLedger as Array<Record<string, unknown>>;
  for (let index = 0; index < ledger.length; index += 1) for (const [key, value] of Object.entries(ledger[index]!)) if (published[index]?.[key] !== value) findings.push(`LEDGER:${index}:${key}`);
  if (sha(canonical(published)) !== audit.ledgerHash) findings.push('LEDGER_HASH_MISMATCH');
  if (Math.max(...published.map((row) => Math.abs(Number(row['conservationErrorFen'])))) !== 0 || audit.maxConservationErrorFen !== 0) findings.push('CONSERVATION_MISMATCH');
  const ending = ledger.at(-1)!; const start = Number(ledger[0]?.['totalEquityFen']); const end = Number(ending['totalEquityFen']);
  const returns = ledger.slice(1).map((row, index) => Number(row['totalEquityFen']) / Number(ledger[index]!['totalEquityFen']) - 1);
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length; const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
  let peak = start; let maxDrawdown = 0; for (const row of ledger) { peak = Math.max(peak, Number(row['totalEquityFen'])); maxDrawdown = Math.max(maxDrawdown, 1 - Number(row['totalEquityFen']) / peak); }
  if (Math.abs(end / start - 1 - result.training.totalReturn) > 1e-12) findings.push('TOTAL_RETURN_MISMATCH');
  if (Math.abs(mean / Math.sqrt(variance) * Math.sqrt(252) - result.training.sharpe) > 1e-12) findings.push('SHARPE_MISMATCH');
  if (Math.abs(maxDrawdown - result.training.maxDrawdown) > 1e-12) findings.push('DRAWDOWN_MISMATCH');
  if (commissionFen !== audit.fees.commissionFen || stampDutyFen !== audit.fees.stampDutyFen || slippageFen !== audit.fees.slippageFen) findings.push('FEE_SUMMARY_MISMATCH');
  if (dividendCashFen !== audit.dividendCashFen || receivableFen !== audit.dividendReceivableFen) findings.push('CORPORATE_ACTION_SUMMARY_MISMATCH');
  const accountingCostBasis = [...positions.values()].reduce((sum, position) => sum + position.costBasisFen, 0);
  // The production attribution reports gross price P&L and external costs as disjoint terms.
  // The accounting position basis includes those costs, so remove them from the basis before
  // calculating the gross unrealized term and then subtract them exactly once below.
  const grossPriceBasis = accountingCostBasis - commissionFen - stampDutyFen - slippageFen;
  const unrealized = Number(ending['marketValueFen']) - grossPriceBasis;
  const independentlyExplained = realizedFen + unrealized + dividendCashFen - commissionFen - stampDutyFen - slippageFen;
  if (audit.attribution.residualFen !== 0 || audit.attribution.equityChangeFen !== end - start || audit.attribution.explainedFen !== independentlyExplained) findings.push('ATTRIBUTION_MISMATCH');
  if (audit.errors.length !== 0) findings.push('PRODUCTION_REPLAY_ERRORS');
  return { findings: [...new Set(findings)], ledger };
};

const baseline = recompute(original);
const controls: Array<{ id: string; expected: string; mutate: (copy: Evidence) => void }> = [
  { id: 'N-01-commission', expected: 'COMMISSION:', mutate: (copy) => { copy.results[0].audit.journal.find((event: Event) => event.type === 'fill_executed').payload.commissionFen += 1; } },
  { id: 'N-02-dividend-settlement', expected: 'CORPORATE_ACTION_SUMMARY_MISMATCH', mutate: (copy) => { copy.results[0].audit.journal = copy.results[0].audit.journal.filter((event: Event) => event.type !== 'dividend_receivable_settled'); copy.results[0].audit.journalHash = sha(canonical(copy.results[0].audit.journal)); } },
  { id: 'N-03-mark', expected: 'LEDGER:', mutate: (copy) => { const event = copy.results[0].audit.journal.find((item: Event) => item.type === 'mark_to_market' && Object.keys(item.payload.closesFen as object).length > 0); const key = Object.keys(event.payload.closesFen as object)[0]!; (event.payload.closesFen as Record<string, number>)[key] += 1; copy.results[0].audit.journalHash = sha(canonical(copy.results[0].audit.journal)); } },
  { id: 'N-04-forbidden-open', expected: 'OPEN_TRACE_INVALID', mutate: (copy) => { copy.openTrace.holdoutReads = 1; copy.openTrace.entries[0].maximumFactDate = '2025-10-01'; } },
  { id: 'N-05-capital', expected: 'LEDGER:', mutate: (copy) => { copy.results[0].audit.journal.find((event: Event) => event.type === 'capital_contributed').payload.amountFen += 100; copy.results[0].audit.journalHash = sha(canonical(copy.results[0].audit.journal)); } },
];
const negativeControls = controls.map((control) => { const copy = structuredClone(original); control.mutate(copy); const findings = recompute(copy).findings; return { id: control.id, detected: findings.some((finding) => finding.startsWith(control.expected)), findings: findings.slice(0, 8) }; });
const report = { schemaVersion: 'dlv3.stage11-r1-independent-verification.v1', evidenceSha256: sha(originalBytes), status: baseline.findings.length === 0 && negativeControls.every((control) => control.detected) ? 'VERIFIED' : 'FAILED', findings: baseline.findings, recomputation: { journalEvents: original.results[0].audit.journal.length, dailyRows: baseline.ledger.length, openTraceEntries: original.openTrace.entries.length, ledgerHash: original.results[0].audit.ledgerHash, journalHash: original.results[0].audit.journalHash }, negativeControls };
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ status: report.status, findings: report.findings.length, negativeControls: negativeControls.filter((control) => control.detected).length, sha256: sha(readFileSync(outputPath)) })}\n`);
if (report.status !== 'VERIFIED') process.exitCode = 1;
