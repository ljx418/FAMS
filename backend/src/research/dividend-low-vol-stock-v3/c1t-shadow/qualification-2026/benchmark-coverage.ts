/** Validates already projected rows; this module grants no file or network access. */
const INDEX = { B0: 'H00300', B1: 'H20269' } as const;
type Role = keyof typeof INDEX;

export interface BenchmarkPartitionPin {
  role: Role;
  indexCode: string;
  sourceSha256: string;
  from: string;
  through: string;
}

export interface ProjectedBenchmarkLevel {
  role: Role;
  indexCode: string;
  sourceSha256: string;
  basis: string;
  date: string;
  close: number;
}

function isDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date;
}

export function admitBenchmarkCoverage(
  expected: Readonly<Record<Role, readonly string[]>>,
  pins: readonly BenchmarkPartitionPin[],
  rows: readonly ProjectedBenchmarkLevel[],
) {
  const roles = ['B0', 'B1'] as const;
  const sources = new Map<Role, BenchmarkPartitionPin[]>(roles.map(role => [role, []]));
  for (const pin of pins) {
    const list = sources.get(pin.role);
    if (!list || pin.indexCode !== INDEX[pin.role] || !/^[a-f0-9]{64}$/u.test(pin.sourceSha256) ||
        !isDate(pin.from) || !isDate(pin.through) || pin.through < pin.from ||
        list.some(other => other.from <= pin.through && pin.from <= other.through)) {
      throw new Error('C1T_BENCHMARK_PIN_INVALID');
    }
    list.push(pin);
  }
  const required = new Map<string, BenchmarkPartitionPin>();
  for (const role of roles) {
    const dates = expected[role];
    if (!dates.length || dates.some((date, i) => !isDate(date) || (i > 0 && date <= dates[i - 1]!))) {
      throw new Error('C1T_BENCHMARK_CALENDAR_INVALID');
    }
    for (const date of dates) {
      const pin = sources.get(role)!.find(p => p.from <= date && date <= p.through);
      if (!pin) throw new Error(`C1T_BENCHMARK_UNPINNED_SESSION:${role}:${date}`);
      required.set(`${role}|${date}`, pin);
    }
  }
  const observed = new Map<string, number>();
  for (const row of rows) {
    const key = `${row.role}|${row.date}`;
    const pin = required.get(key);
    if (!pin) throw new Error(`C1T_BENCHMARK_EXTRA_SESSION:${key}`);
    if (observed.has(key)) throw new Error(`C1T_BENCHMARK_DUPLICATE_SESSION:${key}`);
    if (row.sourceSha256 !== pin.sourceSha256 || row.indexCode !== pin.indexCode ||
        row.basis !== 'official_total_return' || !Number.isFinite(row.close) || row.close <= 0) {
      throw new Error(`C1T_BENCHMARK_ROW_IDENTITY:${key}`);
    }
    observed.set(key, row.close);
  }
  const missing = [...required.keys()].filter(key => !observed.has(key));
  if (missing.length) throw new Error(`C1T_BENCHMARK_MISSING_SESSION:${missing.join(',')}`);
  const arm = (role: Role) => expected[role].map(date => ({ date, close: observed.get(`${role}|${date}`)! }));
  return { B0: arm('B0'), B1: arm('B1') };
}
