/** Actual publication durability and inode controls, shared only by test orchestration. */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';
import { phase31PublishCandidate, phase31VerifyPublishedCandidate, phase31PublicationExitCode } from './publication.js';
import { phase31ReadBoundedText } from './io.js';
import type { Phase31ControlResult } from './controls.js';

export function phase31RunIoControls(scratch: string): readonly Phase31ControlResult[] {
  const results: Phase31ControlResult[] = [];
  for (const mode of ['fsync', 'hardlink', 'symlink'] as const) {
    let twinAccepted = false;
    let injected = 0;
    const savedFsync = fs.fsyncSync;
    try {
      const publish = (name: string, fault: boolean) => {
        const root = resolve(scratch, `${mode}-${name}`);
        const payload = resolve(root, 'payload');
        fs.mkdirSync(payload, { recursive: true });
        const file = resolve(payload, 'control.json');
        fs.writeFileSync(file, '{"fixture":true}\n', { flag: 'wx' });
        if (fault && mode === 'hardlink') fs.linkSync(file, resolve(root, 'retained-hardlink.json'));
        if (fault && mode === 'symlink') fs.symlinkSync(payload, resolve(payload, 'recursive-alias'));
        const runsRoot = resolve(root, 'runs');
        if (fault && mode === 'fsync') {
          // Fault only an actual publication temporary descriptor, never the prepaid journal.
          fs.fsyncSync = ((fd: number) => {
            const path = fs.readlinkSync(`/proc/self/fd/${fd}`);
            if (path.startsWith(runsRoot + '/') && path.includes('/.publish-')) {
              injected += 1;
              throw Object.assign(new Error('injected actual fsync EIO'), { code: 'EIO' });
            }
            return savedFsync(fd);
          }) as typeof fs.fsyncSync;
          syncBuiltinESMExports();
        }
        const outcome = phase31PublishCandidate({ runsRoot, stageId: 'PHASE31-DATA-ADAPTER', attempt: 'CODEX_FIX',
          owner: 'Codex', workRoot: payload, boundInputHashes: {}, packageBaselineSha256: '0'.repeat(64),
          reservedAt: '2026-11-05T00:00:00.000Z', nonce: 'io-control' });
        return { outcome, runsRoot, file };
      };
      const twin = publish('twin', false);
      if (twin.outcome.status !== 'PUBLISHED' || phase31PublicationExitCode(twin.outcome) !== 0) throw new Error('valid publication did not publish');
      const verified = phase31VerifyPublishedCandidate({ runsRoot: twin.runsRoot, stageId: 'PHASE31-DATA-ADAPTER',
        attempt: 'CODEX_FIX', owner: 'Codex', boundInputHashes: {}, packageBaselineSha256: '0'.repeat(64),
        hardlinkEnforced: twin.outcome.hardlinkEnforced, hardlinkLimitation: twin.outcome.hardlinkLimitation,
        expectedPayloadFiles: ['control.json'], reportPath: resolve(scratch, 'unused-read-only-report') });
      twinAccepted = verified.ok && phase31ReadBoundedText(twin.file).includes('fixture');
      if (!twinAccepted) throw new Error('valid twin did not pass real readback');
      let observedRule = '';
      try {
        const changed = publish('fault', true);
        if (mode === 'fsync' && changed.outcome.status === 'PARTIAL' && phase31PublicationExitCode(changed.outcome) === 2 && changed.outcome.publishedPath === null && injected > 0
          && fs.existsSync(resolve(changed.outcome.attemptRoot, 'PARTIAL_PUBLISH.json'))) observedRule = 'BLOCKED_FILESYSTEM_DURABILITY';
      } catch (error) {
        observedRule = (error as { rule?: string }).rule ?? '';
      }
      const expectedRule = mode === 'fsync' ? 'BLOCKED_FILESYSTEM_DURABILITY' : mode === 'hardlink' ? 'payload-single-link' : 'payload-symlink';
      if (observedRule !== expectedRule) throw new Error(`actual refusal ${observedRule} differs from ${expectedRule}; injected=${injected}`);
      results.push({ id: mode === 'fsync' ? 'A14-F4' : mode === 'hardlink' ? 'A14-F5' : 'A14-F6', name: `actual ${mode} publication fault`,
        kind: 'falsifying', ok: true, expectedRule, observedRule, twinAccepted, detail: `real publication and readback twin; retained fault; injected fsync count=${injected}` });
    } catch (error) {
      results.push({ id: mode === 'fsync' ? 'A14-F4' : mode === 'hardlink' ? 'A14-F5' : 'A14-F6', name: `actual ${mode} publication fault`,
        kind: 'falsifying', ok: false, expectedRule: mode, observedRule: (error as Error).name, twinAccepted, detail: String(error) });
    } finally {
      fs.fsyncSync = savedFsync;
      syncBuiltinESMExports();
    }
  }
  return results;
}
