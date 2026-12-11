#!/usr/bin/env node
/**
 * DLV3-DATA-306 (G3-R1-01/03) — full-window identity and hold-out proofs.
 *
 * Run against a built L2 run root. Three properties, all of which the rejected
 * candidate violated:
 *
 *   FW-01  every count is DERIVED from the membership snapshots and the formal
 *          calendar, and plan / materialised identities / manifest / coverage
 *          agree item by item.
 *   FW-02  the frozen plan's trade-state denominator changed on its own makes
 *          the production verifier exit non-zero AND name
 *          `PLAN_IDENTITY_DENOMINATOR_MISMATCH`.
 *   FW-03  deleting ONE hold-out fact leaves the complete formal denominator
 *          unchanged and raises `missing` by exactly one — the hold-out is
 *          qualified data, so its loss must be visible, not absorbed.
 */

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const D = (f: string): string => join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3', f);
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
// The run root must be ABSOLUTE: the bronze shards are symlinked into the copy,
// and a relative symlink target would resolve against the copy, not the run.
const RUN_ROOT = resolve(arg('root'));
const SCOPE = arg('scope', 'l2');
const LVL = SCOPE;
const nm = (n: string): string => n.replace(/-L1\./, `-${LVL}.`);
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

let pass = 0;
let fail = 0;
function check(id: string, name: string, ok: boolean, detail = ''): void {
  if (ok) { pass += 1; process.stdout.write(`  PASS  ${id} ${name}\n`); }
  else { fail += 1; process.stdout.write(`  FAIL  ${id} ${name} ${detail}\n`); }
}

/**
 * Resolve a run artefact by base name, tolerating the level-token casing.
 * The plan files are published as `-L2.json` and the silver/gold files as
 * `-l2.json`; a single-cased lookup silently misses one of them.
 */
function findArtefact(root: string, rel: string): string {
  const direct = join(root, rel);
  if (existsSync(direct)) return direct;
  const dir = dirname(direct);
  const base = basename(direct);
  if (!existsSync(dir)) throw new Error(`no such directory: ${dir}`);
  const hit = readdirSync(dir).find((n) => n.toLowerCase() === base.toLowerCase());
  if (!hit) throw new Error(`artefact not found: ${rel}`);
  return join(dir, hit);
}

/**
 * Copy the derived layers and the raw bronze tree. The normalizer rebuilds
 * EVERY fact from the raw bronze tree, so a faithful copy needs the whole
 * tree; the shards are symlinked and only the mutated one is copied, which
 * keeps the test honest and cheap.
 */
function copyRun(tag: string): string {
  const tmp = mkdtempSync(join(tmpdir(), `dlv3-306-fw-${tag}-`));
  const run = join(tmp, 'run');
  mkdirSync(run, { recursive: true });
  for (const d of ['silver', 'plan', 'gold', 'authority', `${LVL}v2`]) {
    if (existsSync(join(RUN_ROOT, d))) cpSync(join(RUN_ROOT, d), join(run, d), { recursive: true, dereference: true });
  }
  mkdirSync(join(run, 'bronze'), { recursive: true });
  const bronze = join(RUN_ROOT, 'bronze');
  for (const entry of readdirSync(bronze).sort()) {
    const src = join(bronze, entry);
    if (statSync(src).isDirectory()) {
      mkdirSync(join(run, 'bronze', entry), { recursive: true });
      for (const sub of readdirSync(src).sort()) {
        const subSrc = join(src, sub);
        const subDest = join(run, 'bronze', entry, sub);
        if (statSync(subSrc).isDirectory()) symlinkSync(subSrc, subDest, 'dir');
        else cpSync(subSrc, subDest);
      }
    } else {
      cpSync(src, join(run, 'bronze', entry));
    }
  }
  return run;
}
function dropRun(run: string): void {
  rmSync(dirname(run), { recursive: true, force: true });
}
const runVerifier = (run: string): { code: number | null; out: string } => {
  const r = spawnSync('node', [TSX, D('dlv3-data-5-verify-l1.ts'), '--dir', run, '--scope', SCOPE], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};
const runNormalizer = (run: string): { code: number | null; out: string } => {
  const r = spawnSync('node', [TSX, D('dlv3-data-203-normalize-l1.ts'), '--run-id', RUN_ID!, '--root', run, '--scope', SCOPE], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};

process.stdout.write('DLV3-DATA-306 full-window identity proofs\n');
process.stdout.write('============================================\n');
if (!RUN_ID || !RUN_ROOT) { process.stderr.write('--run-id and --root are required\n'); process.exit(2); }

// ---------------------------------------------------------------- FW-01
{
  const plan = readJson<{ identitySets: Record<string, { count: number }>; derivedCounts?: Record<string, number> }>(findArtefact(RUN_ROOT, join('plan', nm('partition-plan-L1.json'))));
  const manifest = readJson<{ identities: Record<string, { count: number }>; calendar: Record<string, number> }>(findArtefact(RUN_ROOT, join('silver', nm('dataset-manifest.json'))));
  const coverage = readJson<{ denominators: Record<string, { count: number }>; metrics: Array<{ id: string; numerator: number; denominator: number }> }>(findArtefact(RUN_ROOT, join('gold', nm('coverage-L1.json'))));
  const cal = readJson<{ decisionDates: string[]; researchReadableDates: string[]; frozenHoldoutDates: string[] }>(findArtefact(RUN_ROOT, join('plan', nm('decision-calendar-L1.json'))));
  const rows: Array<[string, number, number, number]> = [
    ['decisionPrice', plan.identitySets['decisionPrice']!.count, manifest.identities['decisionPrice']!.count, coverage.denominators['decisionPrice']!.count],
    ['tradeState', plan.identitySets['tradeState']!.count, manifest.identities['tradeState']!.count, coverage.denominators['tradeState']!.count],
    ['corePit', plan.identitySets['corePit']!.count, manifest.identities['corePit']!.count, coverage.denominators['corePit']!.count],
  ];
  const disagree = rows.filter(([, p, m, c]) => p !== m || p !== c).map(([n, p, m, c]) => `${n}: plan=${p} manifest=${m} coverage=${c}`);
  check('FW-01a', 'plan, materialised identities, manifest and coverage agree item by item',
    disagree.length === 0, disagree.join('; '));
  check('FW-01b', 'the data-qualification window is the COMPLETE formal window and the hold-out is inside it',
    cal.decisionDates.length === 60 && cal.researchReadableDates.length === 48 && cal.frozenHoldoutDates.length === 12
      && cal.decisionDates.length === cal.researchReadableDates.length + cal.frozenHoldoutDates.length
      && cal.frozenHoldoutDates.every((d) => cal.decisionDates.includes(d)),
    `all=${cal.decisionDates.length} dev=${cal.researchReadableDates.length} holdout=${cal.frozenHoldoutDates.length}`);
  const pit = coverage.metrics.find((m) => m.id.endsWith('-PIT'));
  check('FW-01c', 'the published PIT denominator is the full formal-window corePit set',
    pit !== undefined && pit.denominator === plan.identitySets['corePit']!.count,
    `pitDen=${String(pit?.denominator)} corePit=${plan.identitySets['corePit']!.count}`);
}

// ---------------------------------------------------------------- FW-02
{
  const run = copyRun('plan');
  const p = findArtefact(run, join('plan', nm('partition-plan-L1.json')));
  const o = readJson<{ identitySets: Record<string, { count: number }>; denominators: Record<string, number> }>(p);
  const original = o.identitySets['tradeState']!.count;
  o.identitySets['tradeState']!.count = 1;
  o.denominators['tradeState'] = 1;
  writeFileSync(p, `${JSON.stringify(o)}\n`, 'utf8');
  const v = runVerifier(run);
  const hit = /FAIL\s+PLAN_IDENTITY_DENOMINATOR_MISMATCH/.test(v.out);
  check('FW-02', 'a plan trade-state denominator changed to 1 makes the verifier exit non-zero and name PLAN_IDENTITY_DENOMINATOR_MISMATCH',
    v.code !== 0 && hit,
    `exit=${String(v.code)} hit=${String(hit)} original=${original}`);
  if (!hit) process.stdout.write(`    verifier said: ${v.out.split('\n').filter((l) => l.includes('FAIL')).slice(0, 5).join(' | ')}\n`);
  dropRun(run);
}

// ---------------------------------------------------------------- FW-03
{
  const before = readJson<{ domains: Record<string, { partition: { expected: number; reported: number; missing: number; conserved: boolean }; facts: { loaded: number; missing: number } }> }>(findArtefact(RUN_ROOT, join('silver', nm('dataset-manifest.json'))));
  const run = copyRun('holdout');
  // Delete ONE hold-out-dated price row from the BRONZE shard, so the
  // normalizer rebuilds the fact set from the mutated input.
  const holdoutDates = new Set(readJson<{ frozenHoldoutDates: string[] }>(findArtefact(run, join('plan', nm('decision-calendar-L1.json')))).frozenHoldoutDates);
  const priceDir = join(run, 'bronze/prices');
  let mutatedShard: string | null = null;
  let removed = 0;
  for (const sym of readdirSync(priceDir).sort()) {
    const payloadPath = join(priceDir, sym, 'payload.json');
    if (!existsSync(payloadPath)) continue;
    const payload = readJson<{ rows: Array<{ date?: string }> }>(payloadPath);
    const idx = payload.rows.findIndex((r) => holdoutDates.has(String(r.date ?? '')));
    if (idx < 0) continue;
    // The shard is a SYMLINK into the source run. Replace it with a real copy
    // before mutating: writing through the link would edit the published run.
    rmSync(join(priceDir, sym), { recursive: true, force: true });
    cpSync(join(RUN_ROOT, 'bronze/prices', sym), join(priceDir, sym), { recursive: true, dereference: true });
    const copyPath = join(priceDir, sym, 'payload.json');
    const copyPayload = readJson<{ rows: Array<{ date?: string }> }>(copyPath);
    copyPayload.rows.splice(idx, 1);
    writeFileSync(copyPath, `${JSON.stringify(copyPayload)}\n`, 'utf8');
    mutatedShard = sym;
    removed = 1;
    break;
  }
  const n = runNormalizer(run);
  if (n.code !== 0) {
    writeFileSync(join(RUN_ROOT, 'logs', '306-fw-03-normalizer.log'), n.out, 'utf8');
    check('FW-03', 'the normalizer re-ran on the mutated tree', false, n.out.split('\n').filter((l) => l.trim().length > 0).slice(-4).join(' | '));
  } else {
    const after = readJson<{ domains: Record<string, { partition: { expected: number; reported: number; missing: number; conserved: boolean }; facts: { loaded: number; missing: number } }> }>(findArtefact(run, join('silver', nm('dataset-manifest.json'))));
    const bPrice = before.domains['raw_daily_prices_and_trade_status']!;
    const aPrice = after.domains['raw_daily_prices_and_trade_status']!;
    const bMember = before.domains['historical_index_membership']!.partition;
    const aMember = after.domains['historical_index_membership']!.partition;
    const bTrade = before.domains['security_daily_state']!.partition;
    const aTrade = after.domains['security_daily_state']!.partition;
    check('FW-03', 'deleting one hold-out fact row leaves every frozen denominator unchanged and raises missing by exactly 1',
      removed === 1
      && aPrice.partition.expected === bPrice.partition.expected
      && aPrice.partition.reported === bPrice.partition.reported
      && aPrice.partition.conserved === true
      && aPrice.facts.loaded === bPrice.facts.loaded - 1
      && aPrice.facts.missing === bPrice.facts.missing + 1
      && aMember.expected === bMember.expected && aMember.reported === bMember.reported
      && aTrade.expected === bTrade.expected && aTrade.reported === bTrade.reported,
      `shard=${String(mutatedShard)} price expected ${bPrice.partition.expected}->${aPrice.partition.expected} reported ${bPrice.partition.reported}->${aPrice.partition.reported} facts loaded ${bPrice.facts.loaded}->${aPrice.facts.loaded} missing ${bPrice.facts.missing}->${aPrice.facts.missing}; membership ${bMember.expected}->${aMember.expected}; tradeState ${bTrade.expected}->${aTrade.expected}`);
  }
  dropRun(run);
}

process.stdout.write('============================================\n');
process.stdout.write(`  total=${pass + fail} passed=${pass} failed=${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
