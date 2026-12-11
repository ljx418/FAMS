/**
 * ELG-E2 — the producer's source and import-closure guard.
 *
 * The guard is the mechanical enforcement of contract §13. It answers one question: does
 * the PRODUCER closure import anything that it does not declare?
 *
 * The producer closure is EXACTLY `engine-v2/**` plus the producer CLI entrypoints. The
 * verifier closure is EXACTLY `verifier-v2/**` plus the verifier and test entrypoints. The
 * publication closure is the accepted legacy protocol and it is shared by name only.
 *
 * The guard scans EVERY import form that can hide an edge:
 *
 *   - the static form, a named or a default binding that names a module;
 *   - the dynamic form, a call of the dynamic import operator;
 *   - the side-effect form, a bare module binding with no specifier list;
 *   - the re-export forms, a star re-export and a named re-export;
 *   - the CommonJS form, a call of the CommonJS loader;
 *   - an ALIAS, that is a bare specifier resolved through a `tsconfig.json` path mapping;
 *   - a GENERATED source file, that is a file carrying a generated-code marker.
 *
 * The walk is TRANSITIVE: the guard follows every internal edge out of the entrypoints, so
 * an edge that reaches the other closure through a third file is detected as well. A
 * generated file is scanned exactly like a hand-written one, and a generated file that
 * lies outside the declared closure is a violation on its own.
 *
 * The shared imports are limited to the Node built-ins and to the legacy publication
 * barrel, and the E1 and E1V economic implementations are forbidden outright.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

/** The form of one import edge. */
export type E2ImportMode =
  | 'static'
  | 'dynamic'
  | 'side-effect'
  | 're-export'
  | 'require';

/** The resolution of one import specifier. */
export type E2SpecifierKind =
  | 'builtin'
  | 'internal'
  | 'allowed-external'
  | 'alias'
  | 'unresolved'
  | 'external';

/** One import edge of one source file. */
export interface E2ImportEdge {
  /** the backend-relative path of the file that carries the edge */
  readonly from: string;
  /** the form of the edge */
  readonly mode: E2ImportMode;
  /** the raw specifier */
  readonly specifier: string;
  /** the backend-relative path of the target, or null when the target does not exist */
  readonly resolved: string | null;
  /** the resolution of the specifier */
  readonly kind: E2SpecifierKind;
}

/** One guard violation. */
export interface E2GuardViolation {
  /** the backend-relative path of the file that carries the violation */
  readonly relativePath: string;
  /** the name of the broken rule */
  readonly rule: string;
  /** the human readable detail */
  readonly detail: string;
}

/** The result of one guard run. */
export interface E2GuardReport {
  /** true when no rule is broken */
  readonly ok: boolean;
  /** every broken rule */
  readonly violations: readonly E2GuardViolation[];
  /** every import edge that was scanned */
  readonly edges: readonly E2ImportEdge[];
  /** every file that the transitive walk reached */
  readonly reachableFiles: readonly string[];
  /** every scanned file that carries a generated-code marker */
  readonly generatedFiles: readonly string[];
  /** the number of scanned files */
  readonly scannedFileCount: number;
}

/** The options of one guard run. */
export interface E2GuardOptions {
  /** the backend root */
  readonly backendRoot: string;
  /** the exact declared content of the closure, backend-relative */
  readonly closureFiles: readonly string[];
  /** the exact declared entrypoints of the closure, backend-relative */
  readonly entrypoints: readonly string[];
  /** the files that the closure may import without declaring them */
  readonly allowedExternalFiles: readonly string[];
  /** the specifiers that the closure may import without declaring them */
  readonly allowedSpecifiers: readonly string[];
  /** the path fragments that the closure may never reach */
  readonly forbiddenFragments: readonly string[];
  /** the alias map, built from the `tsconfig.json` path mappings */
  readonly aliasMap: E2AliasMap;
  /** the directories that are scanned for a generated file outside the closure */
  readonly generatedScanRoots: readonly string[];
}

/** One alias mapping of a `tsconfig.json` path entry. */
export interface E2AliasEntry {
  /** the pattern of the mapping, for example `@e2/*` */
  readonly pattern: string;
  /** the backend-relative directory the pattern resolves into */
  readonly target: string;
}

/** The alias map of the guard. */
export interface E2AliasMap {
  readonly entries: readonly E2AliasEntry[];
}

/** The Node built-ins that the Stage may import. */
const NODE_BUILTINS: readonly string[] = Object.freeze([
  'assert', 'buffer', 'child_process', 'crypto', 'events', 'fs', 'http', 'https', 'module',
  'os', 'path', 'process', 'stream', 'string_decoder', 'timers', 'tty', 'url', 'util',
  'worker_threads', 'zlib',
]);

/** The markers of a generated source file. */
const GENERATED_MARKERS: readonly string[] = Object.freeze([
  '@generated',
  'code generated by',
  'do not edit',
  'auto-generated',
  'autogenerated',
]);

/**
 * The fragments of the import expressions.
 *
 * The fragments are ASSEMBLED on purpose: the guard scans every source file of the
 * closure, including itself, so a literal import form written in this file would be
 * reported as an import of this file. The assembly keeps the guard's own source free of
 * any literal import form.
 */
const FRAGMENT_FROM = 'fr' + 'om';
const FRAGMENT_REQUIRE = 'requ' + 'ire';
const FRAGMENT_IMPORT = 'imp' + 'ort';
const FRAGMENT_EXPORT = 'exp' + 'ort';
const FRAGMENT_QUOTE = '[\'"]';
const FRAGMENT_SPECIFIER = '([^' + '"\']+)';

/** The import patterns of every form, in the order they are reported. */
const IMPORT_PATTERNS: readonly { readonly mode: E2ImportMode; readonly pattern: RegExp }[] =
  Object.freeze([
    {
      mode: 'static',
      pattern: new RegExp(
        `\\b${FRAGMENT_FROM}\\s*${FRAGMENT_QUOTE}${FRAGMENT_SPECIFIER}${FRAGMENT_QUOTE}`,
        'gu',
      ),
    },
    {
      mode: 'require',
      pattern: new RegExp(
        `\\b${FRAGMENT_REQUIRE}\\s*\\(\\s*${FRAGMENT_QUOTE}${FRAGMENT_SPECIFIER}${FRAGMENT_QUOTE}\\s*\\)`,
        'gu',
      ),
    },
    {
      mode: 'dynamic',
      pattern: new RegExp(
        `\\b${FRAGMENT_IMPORT}\\s*\\(\\s*${FRAGMENT_QUOTE}${FRAGMENT_SPECIFIER}${FRAGMENT_QUOTE}\\s*\\)`,
        'gu',
      ),
    },
    {
      mode: 'side-effect',
      pattern: new RegExp(
        `\\b${FRAGMENT_IMPORT}\\s+${FRAGMENT_QUOTE}${FRAGMENT_SPECIFIER}${FRAGMENT_QUOTE}`,
        'gu',
      ),
    },
    {
      mode: 're-export',
      pattern: new RegExp(
        `\\b${FRAGMENT_EXPORT}\\s+\\*\\s*${FRAGMENT_FROM}\\s*${FRAGMENT_QUOTE}${FRAGMENT_SPECIFIER}${FRAGMENT_QUOTE}`,
        'gu',
      ),
    },
    {
      mode: 're-export',
      pattern: new RegExp(
        `\\b${FRAGMENT_EXPORT}\\s*\\{[^}]*\\}\\s*${FRAGMENT_FROM}\\s*${FRAGMENT_QUOTE}${FRAGMENT_SPECIFIER}${FRAGMENT_QUOTE}`,
        'gu',
      ),
    },
  ]);

/** The SHA-256 of the bytes of a file. */
export function e2GuardSha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The backend-relative path of an absolute path. */
function backendRelative(backendRoot: string, absolute: string): string {
  return relative(backendRoot, absolute).replace(/\\/gu, '/');
}

/**
 * The import specifiers of one source text, with their form.
 *
 * The scanner is deliberately textual: it must see an edge that is written but never
 * executed, because a written edge is exactly what a later edit can activate. One
 * specifier is reported once, with its most specific form.
 */
export function e2ScanImportEdges(source: string): readonly {
  readonly mode: E2ImportMode;
  readonly specifier: string;
}[] {
  const priority: Record<E2ImportMode, number> = {
    static: 0,
    dynamic: 1,
    require: 2,
    'side-effect': 3,
    're-export': 4,
  };
  const found = new Map<string, E2ImportMode>();
  for (const entry of IMPORT_PATTERNS) {
    for (const match of source.matchAll(entry.pattern)) {
      const specifier = match[1];
      if (specifier === undefined) continue;
      const previous = found.get(specifier);
      if (previous === undefined || priority[entry.mode] > priority[previous]) {
        found.set(specifier, entry.mode);
      }
    }
  }
  return [...found.entries()].map(([specifier, mode]) => ({ mode, specifier }));
}

/** Does the source carry a generated-code marker? */
export function e2IsGeneratedSource(source: string): boolean {
  const head = source.slice(0, 2048).toLowerCase();
  return GENERATED_MARKERS.some((marker) => head.includes(marker));
}

/** The file candidates of one resolved path. */
function fileCandidates(absolute: string): readonly string[] {
  const candidates: string[] = [absolute];
  if (absolute.endsWith('.js')) candidates.push(`${absolute.slice(0, -3)}.ts`);
  candidates.push(`${absolute}.ts`, `${absolute}.js`);
  candidates.push(resolve(absolute, 'index.ts'), resolve(absolute, 'index.js'));
  return candidates;
}

/** Resolve one absolute path to the file that carries it, or null. */
function resolveExistingFile(absolute: string): string | null {
  for (const candidate of fileCandidates(absolute)) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/**
 * Build the alias map of one `tsconfig.json`.
 *
 * The map carries the `compilerOptions.paths` entries. A `*` pattern resolves to the
 * directory of its target, and the wildcard part of the specifier is appended to it.
 */
export function e2AliasMapOf(tsconfigPaths: readonly string[]): E2AliasMap {
  const entries: E2AliasEntry[] = [];
  const visited = new Set<string>();
  const visit = (path: string, depth: number): void => {
    if (depth > 8 || visited.has(path)) return;
    visited.add(path);
    if (!existsSync(path)) return;
    let parsed: {
      extends?: string;
      compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
    };
    try {
      parsed = JSON.parse(stripJsonComments(readFileSync(path, 'utf8'))) as typeof parsed;
    } catch {
      return;
    }
    if (typeof parsed.extends === 'string' && !parsed.extends.startsWith('.')) return;
    if (typeof parsed.extends === 'string') {
      visit(resolve(dirname(path), parsed.extends), depth + 1);
    }
    const baseUrl = parsed.compilerOptions?.baseUrl ?? '.';
    const base = resolve(dirname(path), baseUrl);
    for (const [pattern, targets] of Object.entries(parsed.compilerOptions?.paths ?? {})) {
      const first = targets[0];
      if (first === undefined) continue;
      entries.push({ pattern, target: resolve(base, trimWildcard(first)) });
    }
  };
  for (const path of tsconfigPaths) visit(resolve(path), 0);
  return { entries };
}

/** The target of a path mapping without its wildcard part. */
function trimWildcard(target: string): string {
  if (target.endsWith('/*')) return target.slice(0, -2);
  if (target.endsWith('*')) return target.slice(0, -1);
  return target;
}

/** Remove the comments of a JSON-with-comments text. */
function stripJsonComments(text: string): string {
  return text
    .replace(/\\"|"(?:\\"|[^"])*"|(\/\/.*|\/\*[\s\S]*?\*\/)/gu, (match, comment) =>
      comment === undefined ? match : '',
    )
    .replace(/,(\s*[}\]])/gu, '$1');
}

/** Resolve one bare specifier through the alias map. */
function resolveAlias(
  aliasMap: E2AliasMap,
  backendRoot: string,
  specifier: string,
): string | null {
  for (const entry of aliasMap.entries) {
    const star = entry.pattern.indexOf('*');
    if (star < 0) {
      if (entry.pattern !== specifier) continue;
      const resolved = resolveExistingFile(entry.target);
      return resolved === null ? null : backendRelative(backendRoot, resolved);
    }
    const prefix = entry.pattern.slice(0, star);
    const suffix = entry.pattern.slice(star + 1);
    if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) continue;
    const middle = specifier.slice(prefix.length, specifier.length - suffix.length);
    const resolved = resolveExistingFile(resolve(entry.target, middle));
    if (resolved !== null) return backendRelative(backendRoot, resolved);
  }
  return null;
}

/** Is the specifier a Node built-in? */
function isBuiltinSpecifier(specifier: string): boolean {
  if (specifier.startsWith('node:')) return true;
  const bare = specifier.replace(/^node:/u, '');
  return NODE_BUILTINS.includes(bare);
}

/** The recursive file list of one directory, backend-relative. */
export function e2ListFiles(backendRoot: string, absoluteRoot: string): readonly string[] {
  if (!existsSync(absoluteRoot)) return [];
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      if (statSync(absolute).isDirectory()) walk(absolute);
      else found.push(backendRelative(backendRoot, absolute));
    }
  };
  walk(absoluteRoot);
  return found.sort();
}

/**
 * Run the guard over one closure.
 *
 * The guard never writes: it reads the source tree and it reports every broken rule.
 */
export function e2GuardClosure(options: E2GuardOptions): E2GuardReport {
  const violations: E2GuardViolation[] = [];
  const edges: E2ImportEdge[] = [];
  const reachable = new Set<string>();
  const generated: string[] = [];
  const closureSet = new Set(options.closureFiles);
  const allowedExternalSet = new Set(options.allowedExternalFiles);
  const entrypointSet = new Set(options.entrypoints);

  const addViolation = (relativePath: string, rule: string, detail: string): void => {
    violations.push({ relativePath, rule, detail });
  };

  // ---- the declared closure must be exactly what it claims -----------------------------------
  for (const entrypoint of options.entrypoints) {
    const absolute = resolve(options.backendRoot, entrypoint);
    if (!existsSync(absolute)) {
      addViolation(entrypoint, 'missing-entrypoint', 'the declared entrypoint does not exist');
    }
  }
  for (const file of options.closureFiles) {
    const absolute = resolve(options.backendRoot, file);
    if (!existsSync(absolute)) {
      addViolation(file, 'missing-closure-file', 'the declared closure file does not exist');
    }
  }

  // ---- the transitive walk ---------------------------------------------------------------------
  const queue = [...options.entrypoints];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift() as string;
    if (seen.has(current)) continue;
    seen.add(current);
    const absolute = resolve(options.backendRoot, current);
    if (!existsSync(absolute)) continue;
    reachable.add(current);
    const source = readFileSync(absolute, 'utf8');
    if (e2IsGeneratedSource(source)) generated.push(current);
    for (const scanned of e2ScanImportEdges(source)) {
      const { mode, specifier } = scanned;
      let resolved: string | null = null;
      let kind: E2SpecifierKind;
      if (isBuiltinSpecifier(specifier)) {
        kind = 'builtin';
      } else if (specifier.startsWith('.')) {
        const target = resolve(dirname(absolute), specifier);
        const file = resolveExistingFile(target);
        resolved = file === null ? null : backendRelative(options.backendRoot, file);
        kind = resolved === null ? 'unresolved' : 'internal';
      } else {
        const aliased = resolveAlias(options.aliasMap, options.backendRoot, specifier);
        if (aliased !== null) {
          resolved = aliased;
          kind = 'alias';
        } else {
          kind = 'external';
        }
      }
      const edge: E2ImportEdge = { from: current, mode, specifier, resolved, kind };
      edges.push(edge);

      if (kind === 'unresolved') {
        addViolation(
          current,
          'unresolved-import',
          `the ${mode} import ${specifier} does not resolve to a file`,
        );
        continue;
      }
      if (kind === 'external') {
        addViolation(
          current,
          'external-dependency',
          `the ${mode} import ${specifier} is not a Node built-in, an alias or a declared file`,
        );
        continue;
      }
      if (resolved === null) continue;
      for (const fragment of options.forbiddenFragments) {
        if (resolved.includes(fragment) || specifier.includes(fragment)) {
          addViolation(
            current,
            'forbidden-import',
            `the ${mode} import ${specifier} reaches the forbidden module ${resolved}`,
          );
        }
      }
      if (options.allowedSpecifiers.includes(specifier)) continue;
      if (closureSet.has(resolved)) {
        queue.push(resolved);
        continue;
      }
      if (allowedExternalSet.has(resolved)) continue;
      addViolation(
        current,
        'undeclared-dependency',
        `the ${mode} import ${specifier} reaches ${resolved}, which the closure does not declare`,
      );
    }
  }

  // ---- a generated file outside the closure ----------------------------------------------------
  for (const scanRoot of options.generatedScanRoots) {
    for (const file of e2ListFiles(options.backendRoot, resolve(options.backendRoot, scanRoot))) {
      if (!file.endsWith('.ts') && !file.endsWith('.js')) continue;
      if (closureSet.has(file) || allowedExternalSet.has(file)) continue;
      const absolute = resolve(options.backendRoot, file);
      if (!e2IsGeneratedSource(readFileSync(absolute, 'utf8'))) continue;
      addViolation(
        file,
        'generated-source-outside-closure',
        'the generated source file lies outside the declared closure',
      );
    }
  }

  // ---- every declared entrypoint must be reachable and declared --------------------------------
  for (const entrypoint of options.entrypoints) {
    if (!closureSet.has(entrypoint)) {
      addViolation(entrypoint, 'undeclared-entrypoint', 'the entrypoint is not in the declared closure');
    }
  }
  for (const file of options.closureFiles) {
    if (!entrypointSet.has(file) && !reachable.has(file)) {
      addViolation(
        file,
        'unreachable-closure-file',
        'the declared closure file is not reachable from the declared entrypoints',
      );
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    edges,
    reachableFiles: [...reachable].sort(),
    generatedFiles: generated.sort(),
    scannedFileCount: seen.size,
  };
}
