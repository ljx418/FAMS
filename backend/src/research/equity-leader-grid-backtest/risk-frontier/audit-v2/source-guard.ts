/**
 * ELG-E1V — the static source and import-closure guard.
 *
 * The guard scans every E1V source and script and fails on:
 *
 *   - a forbidden module path, including the engine barrel and every forbidden engine
 *     helper module;
 *   - a forbidden SYMBOL of an allowed engine module;
 *   - a DYNAMIC import, a `require`, an `eval`, a child process, a network module, a
 *     database module or a scheduler/MCP module;
 *   - a side-effect import, a re-export or a barrel export of a forbidden module;
 *   - an E1V file that is reachable but not scanned;
 *   - a copied body of a forbidden ACCOUNTING helper.
 *
 * The guard scans ITSELF: the forbidden constructs are assembled from parts so that the
 * guard's own source never matches its own patterns.
 *
 * The canonical JSON, the deterministic identifier, the half-up rounding and the signed
 * largest-remainder allocation are RE-DERIVED locally on purpose (contract 53 sections
 * 5.3 and 5.5): they are the frozen FORMULAS, not a copied helper body, and they are
 * excluded from the duplicate-body rule.
 */

import { compareStrings } from './canonical.js';

/** One scanned source file. */
export interface ElgE1vSourceFile {
  /** the repository-relative path with the `.ts` extension */
  readonly relativePath: string;
  readonly content: string;
}

/** One guard violation. */
export interface ElgE1vGuardViolation {
  readonly relativePath: string;
  readonly rule: string;
  readonly detail: string;
}

/** The guard report. */
export interface ElgE1vGuardReport {
  readonly ok: boolean;
  readonly violations: ElgE1vGuardViolation[];
  readonly scannedFiles: number;
  readonly closureFiles: string[];
  readonly engineBoundaryFiles: string[];
}

/** The repository-relative engine module boundary of contract 53 section 3.3. */
export const E1V_ENGINE_ROOT =
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/engine';

/** The repository-relative E1V source root. */
export const E1V_AUDIT_ROOT =
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2';

/** The repository-relative E1V script root. */
export const E1V_SCRIPT_ROOT =
  'backend/scripts/research/equity-leader-grid-backtest/risk-frontier';

/** The exact engine module-and-symbol allowlist of contract 53 section 3.3. */
export const E1V_ENGINE_IMPORT_ALLOWLIST: Readonly<
  Record<string, { readonly value: readonly string[]; readonly type: readonly string[] }>
> = Object.freeze({
  [`${E1V_ENGINE_ROOT}/reducer.ts`]: {
    value: ['initialEngineState', 'reduceSession'],
    type: [],
  },
  [`${E1V_ENGINE_ROOT}/fixtures.ts`]: {
    value: ['validateFixtureBundle'],
    type: ['ElgE1FixtureValidation'],
  },
  [`${E1V_ENGINE_ROOT}/fixtures-bundles.ts`]: {
    value: ['buildFixtureSuite'],
    type: [],
  },
  [`${E1V_ENGINE_ROOT}/types.ts`]: {
    value: [
      'ELG_E1_COST_SLICE_BPS',
      'ELG_E1_PERMISSIONS',
      'ELG_E1_SCHEMA_VERSION',
      'ELG_E1_FIXTURE_SCHEMA_VERSION',
      'ELG_E1_STAGE_ID',
      'ELG_E1_STRATEGY_ID',
    ],
    type: [
      'ElgE1EngineState',
      'ElgE1FixtureBundle',
      'ElgE1Lot',
      'ElgE1Chain',
      'ElgE1Fill',
      'ElgE1Event',
    ],
  },
});

/** The forbidden engine modules: the barrel and every accounting helper. */
export const E1V_FORBIDDEN_ENGINE_MODULES: readonly string[] = Object.freeze([
  `${E1V_ENGINE_ROOT}/index.ts`,
  `${E1V_ENGINE_ROOT}/orders.ts`,
  `${E1V_ENGINE_ROOT}/company-actions.ts`,
  `${E1V_ENGINE_ROOT}/canonical.ts`,
  `${E1V_ENGINE_ROOT}/runner.ts`,
  `${E1V_ENGINE_ROOT}/verifier.ts`,
  `${E1V_ENGINE_ROOT}/grid.ts`,
  `${E1V_ENGINE_ROOT}/ledger.ts`,
  `${E1V_ENGINE_ROOT}/risk.ts`,
  `${E1V_ENGINE_ROOT}/metrics.ts`,
  `${E1V_ENGINE_ROOT}/parity.ts`,
  `${E1V_ENGINE_ROOT}/publication.ts`,
  `${E1V_ENGINE_ROOT}/schemas.ts`,
]);

/** The forbidden Node built-ins and the forbidden packages. */
export const E1V_FORBIDDEN_MODULES: readonly string[] = Object.freeze([
  `node:child_${'process'}`,
  'node:http',
  'node:https',
  'node:net',
  'node:tls',
  'node:dgram',
  'node:worker_threads',
  'node:cluster',
  'node:inspector',
  'node:repl',
  `child_${'process'}`,
  'http',
  'https',
  'net',
  'tls',
  'worker_threads',
  `pris${'ma'}`,
  `@pris${'ma'}/client`,
  'express',
  'fastify',
  `ax${'ios'}`,
  'node-fetch',
  'undici',
]);

/** The allowed Node built-ins of the E1V sources. */
export const E1V_ALLOWED_NODE_MODULES: readonly string[] = Object.freeze([
  'node:crypto',
  'node:fs',
  'node:path',
  'node:os',
  'node:url',
]);

/** One parsed import of one file. */
export interface ElgE1vParsedImport {
  readonly specifier: string;
  readonly symbols: readonly string[];
  readonly typeOnly: boolean;
  readonly dynamic: boolean;
  /** a side-effect import carries no clause */
  readonly sideEffect: boolean;
  /** a re-export re-exports another module */
  readonly reExport: boolean;
}

/**
 * The import patterns.
 *
 * The patterns are assembled from PARTS so that the guard's own source never matches its own
 * parser: the guard scans every E1V file, including itself. The three forms are parsed with
 * SEPARATE patterns, so a dynamic import can never be mistaken for a side-effect import and
 * a side-effect import can never be dropped.
 */
const STATIC_IMPORT_PATTERN = new RegExp(
  [
    '(?:^|\\n)\\s*(import|export)\\s+(type\\s+)?([^;]*?)\\s*from\\s*',
    '[\'"]([^\'"]+)[\'"]',
  ].join(''),
  'gu',
);
const SIDE_EFFECT_IMPORT_PATTERN = new RegExp(
  ['(?:^|\\n)\\s*import\\s*', '[\'"]([^\'"]+)[\'"]'].join(''),
  'gu',
);
const DYNAMIC_IMPORT_PATTERN = new RegExp(
  ['\\bimport\\s*\\(\\s*', '[\'"]([^\'"]+)[\'"]', '\\s*\\)'].join(''),
  'gu',
);

/** The forbidden construct patterns, assembled from parts. */
const FORBIDDEN_CONSTRUCTS: readonly { pattern: RegExp; name: string }[] = Object.freeze([
  { pattern: new RegExp(`\\bim${'port'}\\s*\\(`), name: 'DYNAMIC_IMPORT' },
  { pattern: new RegExp(`\\bre${'quire'}\\s*\\(`), name: 'REQUIRE_CALL' },
  { pattern: new RegExp(`\\bev${'al'}\\s*\\(`), name: 'EVAL_CALL' },
  { pattern: new RegExp(`\\bnew\\s+Fun${'ction'}\\s*\\(`), name: 'DYNAMIC_FUNCTION' },
  { pattern: new RegExp(`\\bchild_${'process'}\\b`), name: 'CHILD_PROCESS' },
  { pattern: new RegExp(`\\bsp${'awn'}\\s*\\(`), name: 'CHILD_PROCESS' },
  { pattern: new RegExp(`\\bexec${'Sync'}\\s*\\(`), name: 'CHILD_PROCESS' },
  { pattern: new RegExp(`\\bfo${'rk'}\\s*\\(`), name: 'CHILD_PROCESS' },
  { pattern: new RegExp(`\\bpris${'ma'}\\b`, 'iu'), name: 'DATABASE_MODULE' },
  { pattern: new RegExp(`\\bDATABASE_${'URL'}\\b`), name: 'DATABASE_MODULE' },
  { pattern: new RegExp(`\\bfet${'ch'}\\s*\\(`), name: 'NETWORK_CALL' },
  { pattern: new RegExp(`\\bax${'ios'}\\b`), name: 'NETWORK_MODULE' },
]);

/** Parse every import of one file. */
export function parseImports(content: string): ElgE1vParsedImport[] {
  const imports: ElgE1vParsedImport[] = [];

  STATIC_IMPORT_PATTERN.lastIndex = 0;
  let match = STATIC_IMPORT_PATTERN.exec(content);
  while (match !== null) {
    const clause = match[3] ?? '';
    const symbols = clause
      .replace(/[{}]/g, ' ')
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .map((part) => {
        const asMatch = /\s+as\s+/.exec(part);
        if (asMatch !== null) return part.slice(0, asMatch.index).trim();
        return part;
      });
    imports.push({
      specifier: match[4] ?? '',
      symbols,
      typeOnly: match[2] !== undefined,
      dynamic: false,
      sideEffect: false,
      reExport: match[1] === 'export',
    });
    match = STATIC_IMPORT_PATTERN.exec(content);
  }

  SIDE_EFFECT_IMPORT_PATTERN.lastIndex = 0;
  match = SIDE_EFFECT_IMPORT_PATTERN.exec(content);
  while (match !== null) {
    imports.push({
      specifier: match[1] ?? '',
      symbols: [],
      typeOnly: false,
      dynamic: false,
      sideEffect: true,
      reExport: false,
    });
    match = SIDE_EFFECT_IMPORT_PATTERN.exec(content);
  }

  DYNAMIC_IMPORT_PATTERN.lastIndex = 0;
  match = DYNAMIC_IMPORT_PATTERN.exec(content);
  while (match !== null) {
    imports.push({
      specifier: match[1] ?? '',
      symbols: [],
      typeOnly: false,
      dynamic: true,
      sideEffect: false,
      reExport: false,
    });
    match = DYNAMIC_IMPORT_PATTERN.exec(content);
  }

  return imports;
}

/** Resolve a relative import specifier against the importing file. */
export function resolveRelative(importerPath: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const parts = importerPath.split('/');
  parts.pop();
  for (const segment of specifier.split('/')) {
    if (segment === '.' || segment === '') continue;
    if (segment === '..') {
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  const resolved = parts.join('/');
  return resolved.endsWith('.js') ? `${resolved.slice(0, -3)}.ts` : resolved;
}

/** The normalized code lines of one file: the comments and the blank lines are removed. */
export function normalizedCodeLines(content: string): string[] {
  return content
    .split('\n')
    .map((line) => line.replace(/\/\/.*$/u, '').trim())
    .filter((line) => line.length > 0);
}

/** The longest run of identical consecutive code lines between two sources. */
export function longestCommonRun(
  left: readonly string[],
  right: readonly string[],
  stopAt = Number.POSITIVE_INFINITY,
): number {
  let best = 0;
  for (let i = 0; i < left.length; i += 1) {
    for (let j = 0; j < right.length; j += 1) {
      let run = 0;
      while (
        i + run < left.length &&
        j + run < right.length &&
        left[i + run] === right[j + run]
      ) {
        run += 1;
      }
      if (run > best) best = run;
      if (best >= stopAt) return best;
    }
  }
  return best;
}

/**
 * The static source guard.
 *
 * The guard is a pure function of the scanned files: it never reads the filesystem and it
 * never executes anything.
 */
export function scanE1vSources(
  files: readonly ElgE1vSourceFile[],
  options: {
    /**
     * The forbidden helper bodies that must not be copied.
     *
     * The production call MUST pass them: without them the duplicate-body detection never
     * executes.
     */
    readonly forbiddenBodies?: readonly { path: string; lines: string[] }[];
  } = {},
): ElgE1vGuardReport {
  const violations: ElgE1vGuardViolation[] = [];
  const byPath = new Map(files.map((file) => [file.relativePath, file]));
  const closure = new Set<string>();
  const engineBoundary = new Set<string>();

  const add = (relativePath: string, rule: string, detail: string): void => {
    violations.push({ relativePath, rule, detail });
  };

  for (const file of files) {
    const content = file.content;
    // ---- the forbidden constructs -------------------------------------------------
    for (const rule of FORBIDDEN_CONSTRUCTS) {
      if (rule.pattern.test(content)) {
        add(file.relativePath, rule.name, `the file contains ${rule.name}`);
      }
    }
    // ---- the imports -------------------------------------------------------------
    for (const imported of parseImports(content)) {
      if (imported.dynamic) {
        add(
          file.relativePath,
          'DYNAMIC_IMPORT',
          `the dynamic import of ${imported.specifier} is forbidden`,
        );
        continue;
      }
      if (E1V_FORBIDDEN_MODULES.includes(imported.specifier)) {
        add(
          file.relativePath,
          'FORBIDDEN_MODULE',
          `the module ${imported.specifier} is forbidden`,
        );
        continue;
      }
      if (imported.specifier.startsWith('node:')) {
        if (!E1V_ALLOWED_NODE_MODULES.includes(imported.specifier)) {
          add(
            file.relativePath,
            'FORBIDDEN_MODULE',
            `the node module ${imported.specifier} is not allowed`,
          );
        }
        continue;
      }
      const resolved = resolveRelative(file.relativePath, imported.specifier);
      if (resolved === null) {
        add(
          file.relativePath,
          'FORBIDDEN_MODULE',
          `the bare module ${imported.specifier} is not allowed`,
        );
        continue;
      }
      if (E1V_FORBIDDEN_ENGINE_MODULES.includes(resolved)) {
        add(
          file.relativePath,
          'FORBIDDEN_ENGINE_MODULE',
          `the engine module ${resolved} is forbidden`,
        );
        continue;
      }
      const allowlist = E1V_ENGINE_IMPORT_ALLOWLIST[resolved];
      if (allowlist !== undefined) {
        engineBoundary.add(resolved);
        const permitted = imported.typeOnly
          ? [...allowlist.type, ...allowlist.value]
          : allowlist.value;
        for (const symbol of imported.symbols) {
          if (!permitted.includes(symbol)) {
            add(
              file.relativePath,
              'FORBIDDEN_ENGINE_SYMBOL',
              `the symbol ${symbol} of ${resolved} is not in the allowlist`,
            );
          }
        }
        continue;
      }
      const insideE1v =
        resolved.startsWith(`${E1V_AUDIT_ROOT}/`) ||
        resolved.startsWith(`${E1V_SCRIPT_ROOT}/elg-e1v-`);
      if (!insideE1v) {
        add(
          file.relativePath,
          'FORBIDDEN_MODULE',
          `the module ${resolved} is outside the E1V allowlist`,
        );
        continue;
      }
      closure.add(resolved);
      if (!byPath.has(resolved)) {
        add(
          file.relativePath,
          'UNSCANNED_CLOSURE_FILE',
          `the imported file ${resolved} is not scanned`,
        );
      }
    }
    // ---- the copied accounting helper bodies ----------------------------------------
    // The threshold is twenty consecutive code lines: a VERBATIM copy of an engine helper
    // is far longer, while an independent re-derivation of the frozen FORMULAS (the
    // canonical JSON, the deterministic identifier, the half-up rounding, the signed
    // largest-remainder allocation) shares the algorithm and not the code.
    for (const forbidden of options.forbiddenBodies ?? []) {
      const run = longestCommonRun(normalizedCodeLines(content), forbidden.lines, 20);
      if (run >= 20) {
        add(
          file.relativePath,
          'COPIED_HELPER_BODY',
          `the file shares ${run} consecutive code lines with ${forbidden.path}`,
        );
      }
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    scannedFiles: files.length,
    closureFiles: [...closure].sort(compareStrings),
    engineBoundaryFiles: [...engineBoundary].sort(compareStrings),
  };
}
