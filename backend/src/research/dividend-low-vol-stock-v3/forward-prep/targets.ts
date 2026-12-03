import { U2ForwardError, U2_RULES, type U2Target } from './contracts.js';

export function buildU2Targets(base: readonly U2Target[]): U2Target[] {
  return base.map((target) => {
    let total = 0; const industries = new Map<string, number>(); const allocations = [];
    for (const row of [...target.allocations].sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol))) {
      const industryUsed = industries.get(row.industryCode) ?? 0;
      const weight = Math.max(0, Math.min(row.weight, U2_RULES.nameCap, U2_RULES.industryCap - industryUsed, U2_RULES.totalEquityCap - total));
      if (weight <= 1e-12) continue;
      allocations.push({ ...row, weight }); total += weight; industries.set(row.industryCode, industryUsed + weight);
    }
    return { date: target.date, allocations };
  });
}

export function assertNoFixtureFallback(sourceText: string): void {
  if (/slice\(0,\s*20\)|members\s*\.\s*slice|weight:\s*0\.05/.test(sourceText)) throw new U2ForwardError('U2_FORWARD_FIXTURE_FALLBACK', 'first-N or fixed-weight fallback is forbidden');
}

