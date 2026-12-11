import {
  FIRST_BENCHMARK_SOURCES,
  proveFirstBenchmarks,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/first-benchmark-proof.js';

// The input owner must enforce the separate admission receipt BEFORE opening
// either path. This isolated receiver has no paths, fs imports, or network.
async function main() {
  const first = FIRST_BENCHMARK_SOURCES.B0.sourceBytes;
  const length = first + FIRST_BENCHMARK_SOURCES.B1.sourceBytes;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const value of process.stdin) {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value as string);
    size += bytes.byteLength;
    if (size > length) throw new Error('C1T_FIRST_BENCHMARK_CAPSULE_LENGTH');
    chunks.push(bytes);
  }
  if (size !== length) throw new Error('C1T_FIRST_BENCHMARK_CAPSULE_LENGTH');
  const data = Buffer.concat(chunks, size);
  const report = proveFirstBenchmarks({ B0: data.subarray(0, first), B1: data.subarray(first) }, FIRST_BENCHMARK_SOURCES);
  process.stdout.write(JSON.stringify(report) + '\n');
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  // Never print raw provider bytes or JSON parser excerpts.
  const known = /^(C1T_[A-Z0-9_]+)(?::[A-Z0-9|,\-]+)?$/u.exec(message);
  process.stderr.write((known?.[1] ?? 'C1T_FIRST_BENCHMARK_READ_FAILED') + '\n');
  process.exitCode = 2;
});
