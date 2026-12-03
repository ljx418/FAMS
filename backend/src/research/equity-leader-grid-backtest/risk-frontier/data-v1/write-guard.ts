/** Write-before-prepay coverage for the actual serial Node process, including imported ER0 writers.
 * This is an accounting boundary for the pinned offline closure, not an OS security sandbox.
 * The namespace remains the security boundary. Unsupported asynchronous mutation fails closed.
 */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Phase31DiskBudget, Phase31DiskBudgetError } from './budget.js';

export interface Phase31WriteGuard {
  readonly budget: Phase31DiskBudget;
  snapshot(): { readonly guardedBytes: number; readonly calls: Readonly<Record<string, number>> };
}
let active: Phase31WriteGuard | null = null;
export function phase31InstallWriteGuard(root: string, journalPath: string, limitBytes?: number): Phase31WriteGuard {
  if (active !== null) throw new Phase31DiskBudgetError('write-guard', 'one accounting guard is allowed per process');
  if (process.env['FAMS_RESEARCH_SANDBOX'] !== 'offline-v1' || (root !== '/work/phase31' && !root.startsWith('/work/phase31/'))) {
    throw new Phase31DiskBudgetError('write-guard', 'accounting requires the isolated phase31 work root');
  }
  const workRoot = resolve(root);
  const journal = resolve(journalPath);
  if (!journal.startsWith(`${workRoot}/`)) throw new Phase31DiskBudgetError('write-guard', 'journal escapes the accounted root');
  const budget = Phase31DiskBudget.open(journal, limitBytes);
  const mutable = fs as unknown as Record<string, (...args: any[]) => any>;
  const originals = new Map<string, (...args: any[]) => any>();
  const calls: Record<string, number> = {};
  const descriptors = new Map<number, string>();
  let internal = false;
  let guardedBytes = 0;
  const pathOf = (value: unknown): string => {
    if (typeof value === 'number') {
      if (value <= 2) return '';
      const known = descriptors.get(value);
      if (known !== undefined) return known;
      return pathOf(fs.readlinkSync(`/proc/self/fd/${value}`));
    }
    const raw = value instanceof URL ? fileURLToPath(value) : Buffer.isBuffer(value) ? value.toString('utf8') : value;
    if (typeof raw !== 'string') throw new Phase31DiskBudgetError('write-guard', 'unsupported write target');
    const path = resolve(raw);
    if (path !== workRoot && !path.startsWith(`${workRoot}/`)) throw new Phase31DiskBudgetError('write-guard', 'write target escapes accounted root');
    let ancestor = path;
    while (!fs.existsSync(ancestor)) {
      const parent = dirname(ancestor);
      if (parent === ancestor) throw new Phase31DiskBudgetError('write-guard', 'write target has no existing parent');
      ancestor = parent;
    }
    const real = fs.realpathSync(ancestor);
    if (real !== workRoot && !real.startsWith(`${workRoot}/`) && !workRoot.startsWith(`${real}/`)) {
      throw new Phase31DiskBudgetError('write-guard', 'write target follows an escaping alias');
    }
    return path;
  };
  const prepaid = (name: string, targets: readonly unknown[], bytes: number, operation: () => any): any => {
    if (internal) return operation();
    const paths = targets.map(pathOf).filter((path) => path !== '');
    // The budget class charges its own journal bytes and fsyncs them before returning.
    if (paths.length === 1 && paths[0] === journal) return operation();
    internal = true;
    try {
      budget.reserve(bytes, `write-guard:${name}`);
      guardedBytes += bytes;
      calls[name] = (calls[name] ?? 0) + 1;
      return operation();
    } finally { internal = false; }
  };
  const patch = (name: string, handler: (original: (...args: any[]) => any, args: any[]) => any) => {
    const original = mutable[name];
    if (typeof original !== 'function') return;
    originals.set(name, original);
    mutable[name] = (...args: any[]) => handler(original, args);
  };
  const dataBytes = (value: unknown, options?: unknown): number => {
    if (typeof value === 'string') {
      const encoding = typeof options === 'string' ? options : options !== null && typeof options === 'object' ? (options as { encoding?: BufferEncoding }).encoding : undefined;
      return Buffer.byteLength(value, (encoding ?? 'utf8') as BufferEncoding);
    }
    if (ArrayBuffer.isView(value)) return value.byteLength;
    throw new Phase31DiskBudgetError('write-guard', 'unsupported write data');
  };
  for (const name of ['writeFileSync', 'appendFileSync']) patch(name, (original, args) =>
    prepaid(name, [args[0]], dataBytes(args[1], args[2]) + 4096, () => original(...args)));
  patch('copyFileSync', (original, args) => prepaid('copyFileSync', [args[1]], fs.statSync(args[0]).size + 4096, () => original(...args)));
  patch('mkdirSync', (original, args) => {
    // Budget prepayment creates only its own parent. Re-entering the accountant here
    // would recursively debit a second record while the first is being constructed.
    if (internal || resolve(String(args[0])) === dirname(journal)) return original(...args);
    let levels = 1;
    if (!internal) { let path = pathOf(args[0]); while (!fs.existsSync(path)) { levels += 1; path = dirname(path); } }
    return prepaid('mkdirSync', [args[0]], levels * 4096, () => original(...args));
  });
  patch('openSync', (original, args) => {
    const flags = args[1];
    const writes = typeof flags === 'string' ? /[wa+]/u.test(flags) : (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_APPEND)) !== 0;
    const fd = writes ? prepaid('openSync', [args[0]], 4096, () => original(...args)) : original(...args);
    if (writes && !internal) descriptors.set(fd, pathOf(args[0]));
    return fd;
  });
  patch('closeSync', (original, args) => { try { return original(...args); } finally { descriptors.delete(args[0]); } });
  patch('writeSync', (original, args) => {
    if (internal || args[0] <= 2) return original(...args);
    const data = args[1];
    const bytes = typeof data === 'string' ? dataBytes(data, args[3])
      : typeof args[3] === 'number' ? args[3]
      : dataBytes(data) - (typeof args[2] === 'number' ? args[2] : 0);
    return prepaid('writeSync', [args[0]], bytes, () => original(...args));
  });
  for (const name of ['renameSync', 'linkSync']) patch(name, (original, args) => prepaid(name, [args[0], args[1]], 8192, () => original(...args)));
  patch('symlinkSync', (original, args) => prepaid('symlinkSync', [args[1]], 4096, () => original(...args)));
  for (const name of ['unlinkSync', 'rmdirSync', 'chmodSync', 'utimesSync']) patch(name, (original, args) => prepaid(name, [args[0]], 4096, () => original(...args)));
  const unsupported = () => { throw new Phase31DiskBudgetError('write-guard', 'unaccounted asynchronous/vector/truncate mutation is forbidden'); };
  for (const name of ['write', 'writev', 'writevSync', 'writeFile', 'appendFile', 'copyFile', 'cp', 'cpSync', 'mkdir', 'rename', 'link', 'symlink', 'unlink', 'rmdir', 'rm', 'rmSync', 'truncate', 'truncateSync', 'ftruncate', 'ftruncateSync', 'createWriteStream']) {
    patch(name, () => unsupported());
  }
  patch('open', (original, args) => {
    const flags = args[1];
    if (typeof flags !== 'string' || /[wa+]/u.test(flags)) return unsupported();
    return original(...args);
  });
  const promises = fs.promises as unknown as Record<string, (...args: any[]) => any>;
  for (const name of ['writeFile', 'appendFile', 'copyFile', 'cp', 'mkdir', 'rename', 'link', 'symlink', 'unlink', 'rmdir', 'rm', 'truncate']) {
    if (typeof promises[name] === 'function') promises[name] = async () => unsupported();
  }
  const promiseOpen = promises['open']!;
  promises['open'] = async (...args: any[]) => {
    if (typeof args[1] !== 'string' || /[wa+]/u.test(args[1])) return unsupported();
    return promiseOpen(...args);
  };
  syncBuiltinESMExports();
  active = { budget, snapshot: () => ({ guardedBytes, calls: { ...calls } }) };
  return active;
}
