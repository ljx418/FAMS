/**
 * PHASE31B-PROVIDER-BOUNDARY — the common entry point of the four suites.
 *
 * Every suite accepts the same four mandatory arguments, it verifies the activation and
 * every bound input on their physical bytes before it does anything else, and it refuses
 * the live mode before any name resolution and before any connection.
 */

import { Phase31BError, phase31bCanonicalDigest } from './contracts.js';
import { phase31bVerifyAuthority, phase31bRefuseLiveMode } from './activation.js';
import type { Phase31BAuthority } from './activation.js';
import { phase31bReadBoundedText } from './io.js';
import { dirname, resolve } from 'node:path';
import { phase31bReadUniverse } from './universe.js';
import type { Phase31BUniverse } from './universe.js';

/** The parsed arguments of one suite. */
export interface Phase31BEntryArguments {
  readonly contract: string;
  readonly manifest: string;
  readonly activation: string;
  readonly out: string;
  readonly mode: string | null;
  readonly candidate: string | null;
  readonly extra: Readonly<Record<string, string>>;
}

/** Parse the arguments of one suite. */
export function phase31bParseArguments(argv: readonly string[]): Phase31BEntryArguments {
  const known = new Set([
    '--contract', '--manifest', '--activation', '--out', '--mode', '--candidate',
  ]);
  const values: Record<string, string> = {};
  let index = 0;
  while (index < argv.length) {
    const item = argv[index] as string;
    if (!known.has(item)) {
      if (item.startsWith('--')) throw new Phase31BError('entry', `the unknown argument ${item}`);
      index += 1;
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined) throw new Phase31BError('entry', `the argument ${item} carries no value`);
    values[item.slice(2)] = value;
    index += 2;
  }
  for (const required of ['contract', 'manifest', 'activation', 'out']) {
    if (values[required] === undefined) {
      throw new Phase31BError('entry', `the mandatory argument --${required} is missing`);
    }
  }
  return {
    contract: values['contract'] as string,
    manifest: values['manifest'] as string,
    activation: values['activation'] as string,
    out: values['out'] as string,
    mode: values['mode'] ?? null,
    candidate: values['candidate'] ?? null,
    extra: Object.freeze({ ...values }),
  };
}

/**
 * The path of the diagnostic universe.
 *
 * The universe is a pinned input of the stage and it lives next to the manifest, so its
 * path is derived from the manifest and it is never an argument of the command line.
 */
export function phase31bUniversePath(manifestPath: string): string {
  return resolve(dirname(resolve(manifestPath)), 'phase31-inputs', 'universe.json');
}

/**
 * The path of the precheck of the stage.
 *
 * The precheck is a pinned input of the stage and it lives next to the manifest, so its
 * path is derived and it is never an argument of the command line.
 */
export function phase31bPrecheckPath(manifestPath: string): string {
  return resolve(dirname(resolve(manifestPath)), '151_PHASE_3_1B_RESUME_PRECHECK.json');
}

/** The context of one suite. */
export interface Phase31BEntryContext {
  readonly arguments: Phase31BEntryArguments;
  readonly authority: Phase31BAuthority;
  readonly universe: Phase31BUniverse;
}

/**
 * The common start of one suite.
 *
 * The suite verifies the activation, it refuses the live mode and it reads the diagnostic
 * universe. Every one of these steps happens before the suite touches a byte.
 */
export function phase31bStart(argv: readonly string[]): Phase31BEntryContext {
  const parsed = phase31bParseArguments(argv);
  if (parsed.mode !== null) phase31bRefuseLiveMode(parsed.mode);
  const authority = phase31bVerifyAuthority({
    contractPath: parsed.contract,
    manifestPath: parsed.manifest,
    activationPath: parsed.activation,
    precheckPath: phase31bPrecheckPath(parsed.manifest),
  });
  const universe = phase31bReadUniverse(phase31bUniversePath(parsed.manifest));
  return { arguments: parsed, authority, universe };
}

/** The summary of one suite. */
export interface Phase31BSuiteResult {
  readonly name: string;
  readonly checks: number;
  readonly failures: readonly string[];
  readonly facts: Readonly<Record<string, unknown>>;
}

/** The canonical report of one suite. */
export function phase31bReport(result: Phase31BSuiteResult): string {
  return phase31bCanonicalDigest({
    name: result.name,
    checks: result.checks,
    failures: result.failures,
    facts: result.facts,
  });
}

/** The text report of one suite. */
export function phase31bRender(result: Phase31BSuiteResult): string {
  const lines: string[] = [];
  lines.push(`suite ${result.name}: ${result.checks} checks, ${result.failures.length} failures`);
  for (const failure of result.failures) lines.push(`FAIL ${failure}`);
  for (const [key, value] of Object.entries(result.facts).sort()) {
    lines.push(`FACT ${key} ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
  }
  return `${lines.join('\n')}\n`;
}

/** The checker of one suite. */
export class Phase31BChecker {
  private readonly recorded: string[] = [];
  private count = 0;

  /** Record one positive or negative control. */
  check(name: string, condition: boolean, detail = ''): boolean {
    this.count += 1;
    if (!condition) this.recorded.push(detail.length > 0 ? `${name}: ${detail}` : name);
    return condition;
  }

  /** Record one refusal that MUST happen. */
  refuses(name: string, action: () => unknown, detail = ''): boolean {
    try {
      action();
      this.count += 1;
      this.recorded.push(`${name}: the action was not refused`);
      return false;
    } catch (error) {
      this.count += 1;
      const message = error instanceof Error ? error.message : String(error);
      if (detail.length > 0 && !message.includes(detail)) {
        this.recorded.push(`${name}: the refusal ${message} does not carry ${detail}`);
        return false;
      }
      return true;
    }
  }

  get failures(): readonly string[] {
    return this.recorded;
  }

  get checks(): number {
    return this.count;
  }
}

/** The text of a file, bounded. */
export function phase31bReadText(path: string, maxBytes = 16 * 1024 * 1024): string {
  return phase31bReadBoundedText(path, maxBytes);
}
