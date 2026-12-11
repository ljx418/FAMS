/** Static complete local import closure. Type-only edges are recorded separately. */
import { readFileSync, lstatSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import ts from 'typescript';
import { e3CanonicalDigest } from '../shared-v3/canonical.js';

const root = '/repo';
const researchRoot = '/repo/backend/src/research/equity-leader-grid-backtest';
const stageRoot = `${researchRoot}/risk-frontier/historical-adapter-v1`;
const scriptRoot = '/repo/backend/scripts/research/equity-leader-grid-backtest/risk-frontier';
const pureSignal = '/repo/backend/src/services/investment-workflow/arc1C4SignalEngine.ts';
const builtins = new Set(['node:fs', 'node:path', 'node:crypto', 'node:url', 'node:child_process', 'node:os']);
export interface Phase41SourceClosure {
  files: { path: string; byteLength: number; sha256: string }[];
  edges: { from: string; to: string; typeOnly: boolean }[];
  sha256: string;
}
function filesUnder(directory: string): string[] {
  const result: string[] = [];
  for (const name of readdirSync(directory).sort()) {
    const path = resolve(directory, name), stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new Error('PHASE41_SOURCE_CLOSURE_REFUSED symlink');
    if (stat.isDirectory()) result.push(...filesUnder(path));
    else if (name.endsWith('.ts')) result.push(path);
  }
  return result;
}
export function phase41SourceClosure(): Phase41SourceClosure {
  const entrypoints = [resolve(scriptRoot, 'elg-historical-adapter-tests.ts'),
    resolve(scriptRoot, 'elg-historical-adapter-gate.ts'), '/repo/backend/tsconfig.elg-historical-adapter.json',
    '/repo/backend/tsconfig.json', ...filesUnder(stageRoot)];
  const seen = new Set<string>(), files: Phase41SourceClosure['files'] = [], edges: Phase41SourceClosure['edges'] = [];
  const visit = (path: string): void => {
    if (seen.has(path)) return;
    if (!(path.startsWith(`${researchRoot}/`) || entrypoints.includes(path) || path === pureSignal)) {
      throw new Error(`PHASE41_SOURCE_CLOSURE_REFUSED foreign local module ${path}`);
    }
    seen.add(path);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error('PHASE41_SOURCE_CLOSURE_REFUSED nonregular source');
    const bytes = readFileSync(path);
    files.push({ path: relative(root, path), byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    if (!path.endsWith('.ts')) return;
    const ast = ts.createSourceFile(path, bytes.toString('utf8'), ts.ScriptTarget.Latest, true);
    const add = (specifier: string, typeOnly: boolean): void => {
      if (!specifier.startsWith('.')) {
        if (!builtins.has(specifier) && specifier !== 'typescript') throw new Error(`PHASE41_SOURCE_CLOSURE_REFUSED package ${specifier}`);
        return;
      }
      const target = resolve(dirname(path), specifier.replace(/\.js$/, '.ts'));
      edges.push({ from: relative(root, path), to: relative(root, target), typeOnly });
      visit(target);
    };
    const walk = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const clause = node.importClause;
        add(node.moduleSpecifier.text, clause?.isTypeOnly === true);
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        add(node.moduleSpecifier.text, node.isTypeOnly);
      } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
          || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
        const argument = node.arguments[0];
        if (!argument || !ts.isStringLiteral(argument)) throw new Error('PHASE41_SOURCE_CLOSURE_REFUSED nonliteral module loading');
        add(argument.text, false);
      }
      ts.forEachChild(node, walk);
    };
    walk(ast);
  };
  for (const path of entrypoints) visit(path);
  files.sort((a, b) => a.path.localeCompare(b.path));
  edges.sort((a, b) => `${a.from}|${a.to}|${a.typeOnly}`.localeCompare(`${b.from}|${b.to}|${b.typeOnly}`));
  return { files, edges, sha256: e3CanonicalDigest({ files, edges }) };
}
export function assertPhase41VerifierIndependence(closure: Phase41SourceClosure): void {
  const prefix = 'backend/src/research/equity-leader-grid-backtest/risk-frontier/';
  const pending = closure.files.filter(row => row.path.startsWith(`${prefix}historical-adapter-v1/verifier/`)).map(row => row.path);
  const seen = new Set<string>();
  while (pending.length) {
    const path = pending.pop()!;
    if (seen.has(path)) continue;
    seen.add(path);
    if (path.startsWith(`${prefix}engine-v3/`) || path.startsWith(`${prefix}historical-adapter-v1/producer/`)
        || path.endsWith('/arc1C4SignalEngine.ts')
        || /historical-adapter-v1\/(dataset|parent-set|date-rules|adapter|group-series|signal)\.ts$/.test(path)) {
      throw new Error(`PHASE41_VERIFIER_INDEPENDENCE_REFUSED ${path}`);
    }
    for (const edge of closure.edges) if (edge.from === path && !edge.typeOnly) pending.push(edge.to);
  }
}
