// FAMS R6a 撤下冲突测试：仅设计，不导入发布器、不自行执行；moveRetired 由调用方注入。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

const REL = 'backend/dist/a.js';
const pinOf = f => { const b = fs.readFileSync(f); return { bytes: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') }; };
const idOf = f => { const s = fs.lstatSync(f, { bigint: true }); return { dev: String(s.dev), ino: String(s.ino) }; };
const kept = (f, text) => assert.ok(fs.lstatSync(f).isFile() && fs.readFileSync(f, 'utf8') === text, 'lost:' + f);

export function conflicts(moveRetired) {
  const passed = [];
  for (const name of ['hardlink', 'symlink', 'same-bytes-new-inode', 'verify-swap', 'restore-foreign']) {
    const root = path.join('/tmp', 'fams-r6a-' + crypto.randomBytes(8).toString('hex'));
    const ctx = { target: path.join(root, 'target'), recoveryRoot: path.join(root, 'recovery') };
    const slotDir = path.join(ctx.recoveryRoot, 'retired');
    const dir = path.join(ctx.target, 'backend/dist');
    const file = path.join(ctx.target, REL);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.mkdirSync(slotDir, { recursive: true, mode: 0o700 });
    const text = name + ':published\n', foreign = name + ':foreign\n';
    fs.writeFileSync(file, text, { mode: 0o644 });
    const row = { path: REL, previous: pinOf(file), next: null, mode: fs.lstatSync(file).mode & 0o777 };
    const original = idOf(file);
    let verified = false;
    const retire = () => moveRetired(ctx, row, original, false, () => { verified = true; });
    const rejected = (call, slots) => {
      assert.throws(call, name === 'symlink' ? /SYMLINK_REFUSED:/ : /RETIRE_/, name + ':not-rejected');
      assert.deepEqual(fs.readdirSync(slotDir), slots, name + ':slot-state');
    };
    if (name === 'hardlink') {
      const extra = path.join(dir, 'keep.js');
      fs.linkSync(file, extra); rejected(retire, []);
      kept(extra, text); kept(file, text);
    } else if (name === 'symlink') {
      const real = path.join(dir, 'real.js');
      fs.writeFileSync(real, foreign, { mode: 0o644 }); fs.unlinkSync(file); fs.symlinkSync('real.js', file);
      rejected(retire, []);
      assert.ok(fs.lstatSync(file).isSymbolicLink() && fs.readlinkSync(file) === 'real.js', 'symlink-changed');
      kept(real, foreign);
    } else if (name === 'same-bytes-new-inode') {
      fs.writeFileSync(path.join(dir, 'twin.js'), text, { mode: 0o644 }); fs.renameSync(path.join(dir, 'twin.js'), file);
      rejected(retire, []);
      assert.notDeepEqual(idOf(file), original, 'inode-not-new');
      kept(file, text);
    } else if (name === 'verify-swap') {
      const swap = () => { verified = true; fs.writeFileSync(path.join(dir, 'swap.js'), foreign, { mode: 0o644 }); fs.renameSync(path.join(dir, 'swap.js'), file); };
      rejected(() => moveRetired(ctx, row, original, false, swap), []);
      assert.ok(verified, 'verify-not-called');
      kept(file, foreign);
    } else {
      assert.equal(retire().changed, true, 'setup-retire');
      const [slot] = fs.readdirSync(slotDir);
      fs.writeFileSync(file, foreign, { mode: 0o644 });
      rejected(() => moveRetired(ctx, row, original, true, () => { verified = true; }), [slot]);
      kept(file, foreign); kept(path.join(slotDir, slot), text);
    }
    passed.push(name);
  }
  return passed;
}
