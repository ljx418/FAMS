/** Verify independently spawned roots against actual process receipts and physical files. */
import { readFileSync, lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { assertNoSymlinkAncestors } from '../publication/fs-guard.js';

export function verifyPhase41DualRoots(a: Record<string, unknown>, b: Record<string, unknown>,
  expected: { inputIdentity: string; sourceClosureSha256: string }): { ok: boolean; failures: string[] } {
  const failures: string[] = [];
  for (const report of [a, b]) {
    if (!Number.isSafeInteger(report.observedChildPid) || report.observedChildPid !== report.phase41ProcessPid) {
      failures.push('reported process differs from actual spawn receipt');
    }
    if (report.phase41InputIdentity !== expected.inputIdentity || report.phase41SourceClosureSha256 !== expected.sourceClosureSha256) {
      failures.push('input or source identity drift');
    }
    const root = String(report.phase41RootPath), path = String(report.phase41EconomicPath);
    assertNoSymlinkAncestors('/work', path);
    if (resolve(root, 'economic-bytes.json') !== path) failures.push('economic file is not in the declared root');
    const directory = lstatSync(root, { bigint: true }), file = lstatSync(path, { bigint: true });
    if (!directory.isDirectory() || !file.isFile() || file.nlink !== 1n
        || directory.dev.toString() !== report.phase41RootDevice || directory.ino.toString() !== report.phase41RootInode) {
      failures.push('root/file physical identity differs');
    }
    const bytes = readFileSync(path);
    if (bytes.length !== report.phase41EconomicBytes || createHash('sha256').update(bytes).digest('hex') !== report.phase41EconomicDigest) {
      failures.push('economic bytes differ from process receipt');
    }
  }
  if (a.observedChildPid === b.observedChildPid || a.phase41RootPath === b.phase41RootPath
      || `${String(a.phase41RootDevice)}:${String(a.phase41RootInode)}` === `${String(b.phase41RootDevice)}:${String(b.phase41RootInode)}`) {
    failures.push('two independent processes and roots are required');
  }
  if (a.phase41EconomicDigest !== b.phase41EconomicDigest
      || !readFileSync(String(a.phase41EconomicPath)).equals(readFileSync(String(b.phase41EconomicPath)))) {
    failures.push('independent economic bytes differ');
  }
  return { ok: failures.length === 0, failures };
}
