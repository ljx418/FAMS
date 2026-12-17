import fs from 'node:fs'; import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const BASE = '/mnt/c/Users/Administrator/AppData/Local/Temp';
const native=process.argv[2]==='--native';
function acl(name){
  const script=execFileSync('wslpath',['-w',fileURLToPath(new URL('./private-volume.ps1',import.meta.url))],{encoding:'utf8'}).trim();
  return execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',script,...(name?['-Check',name]:[])],{encoding:'utf8'}).trim();
}
const MAGIC = 0x01021997; // v9fs magic required by R6a
const out = { base: BASE, dir: null, checks: {}, cleanup: null, ok: false, error: null };
const own = new Map(); // path -> dev:ino recorded right after this probe created it
const st = (p) => { const s = fs.lstatSync(p,{bigint:true}); return { dev: String(s.dev), ino: String(s.ino), nlink: Number(s.nlink), mode: Number(s.mode & 0o777n) }; };
const key = (s) => `${s.dev}:${s.ino}`;
const rec = (p) => (own.set(p, key(st(p))), p);
let dir = null;
try {
  if (typeof fs.statfsSync !== 'function') throw new Error('statfsSync unavailable');
  const base = fs.realpathSync(BASE);
  if (base!==BASE || fs.statfsSync(base).type!==MAGIC) throw Error('wrong volume');
  if(native){
    const name=acl();
    if(!/^fams-r6-[a-f0-9]{8}$/.test(name))throw Error('bad private root');
    dir=path.join(base,name);
    if(fs.readdirSync(dir).length)throw Error('not empty');
  }else dir = fs.mkdtempSync(path.join(base, 'fams-r6-'));
  out.dir = dir;
  const real = fs.realpathSync(dir), sf = fs.statfsSync(dir), t = Number(sf.type);
  out.checks.identity = { base, real, realIsSelf: real === dir, underBase: real.startsWith(base + path.sep), statfsType: t, typeOk: t === MAGIC };
  if (real !== dir || !real.startsWith(base + path.sep) || t !== MAGIC) throw new Error('precondition: dir identity');
  const src = path.join(dir, 'a.src');
  fs.writeFileSync(src, 'fams-r6\n',{flag:'wx'}); rec(src);
  const a0 = st(src);
  // 1) directory fsync
  const dfd = fs.openSync(dir, 'r');
  let f = { ok: false, code: null };
  try { fs.fsyncSync(dfd); f = { ok: true, code: null }; } catch (e) { f = { ok: false, code: e.code }; }
  fs.closeSync(dfd);
  out.checks.dirFsync = f;

  // 2) hardlink: same inode, nlink +1
  const lnk = path.join(dir, 'b.link');
  fs.linkSync(src, lnk); rec(lnk);
  const a1 = st(src), b1 = st(lnk);
  out.checks.hardlink = { inoBefore: a0.ino, nlinkBefore: a0.nlink, inoSrcAfter: a1.ino, inoLink: b1.ino, nlinkAfter: a1.nlink, sameInode: a1.ino === a0.ino && b1.ino === a0.ino, nlinkPlusOne: a1.nlink === a0.nlink + 1 };
  if (!out.checks.hardlink.sameInode || !out.checks.hardlink.nlinkPlusOne) throw new Error('hardlink');
  // 3) chmod 0644
  fs.chmodSync(src, 0o644);
  const mode = st(src).mode;
  out.checks.chmod = { modeOctal: mode.toString(8), ok: mode === 0o644 };

  // 4) atomic rename replaces target, keeps source inode
  const rep = path.join(dir, 'c.rep');
  fs.writeFileSync(rep, 'r6-rep\n',{flag:'wx'}); rec(rep);
  const c0 = st(rep);
  fs.renameSync(rep, src);
  const a2 = st(src);
  own.set(src, key(a2)); own.delete(rep);
  out.checks.rename = { inoSrcBefore: a0.ino, inoReplBefore: c0.ino, inoSrcAfter: a2.ino, keptSourceInode: a2.ino === c0.ino, replaced: a2.ino !== a0.ino, newBytes: fs.statSync(src).size, oldBytesViaLink: fs.statSync(lnk).size };
  if (!out.checks.rename.keptSourceInode || !out.checks.rename.replaced) throw new Error('rename');
  // success only: remove verified own files, then the empty dir
  if(native){
    const name=path.basename(dir);
    if(acl(name)!==name)throw Error('directory ACL drift');
    for(const p of own.keys()){
      const leaf=path.basename(p);
      if(acl(name+'\\'+leaf)!==leaf)throw Error('file ACL drift');
    }
    const script=execFileSync('wslpath',['-w',fileURLToPath(new URL('./tree.ps1',import.meta.url))],{encoding:'utf8'}).trim();
    const counts=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',script,'-Name',name],{encoding:'utf8'}));
    if(counts.files!==own.size || counts.dirs!==1)throw Error('private tree mismatch');
    out.checks.tree=counts;
    out.checks.nativePrivate=true;
  }
  if (!f.ok || (!native&&mode!==0o644)) throw Error('directory sync or mode unsupported');
  const todo = fs.readdirSync(dir).map((n) => path.join(dir, n));
  if (todo.length !== own.size) throw new Error('cleanup: unexpected entry count');
  for (const p of todo) { const s = fs.lstatSync(p); if (path.dirname(p) !== dir || !s.isFile() || own.get(p)!==key(st(p)) || s.nlink!==1) throw new Error('cleanup: unverified entry'); }
  for (const p of todo) {
    if (own.get(p)!==key(st(p))) throw Error('cleanup identity drift');
    fs.unlinkSync(p);
  }
  const empty = fs.readdirSync(dir).length === 0;
  if (!empty || fs.realpathSync(dir) !== dir) throw new Error('cleanup: dir not empty or identity changed');
  fs.rmdirSync(dir);
  out.cleanup = { removed: todo.map((p) => path.basename(p)), dirEmpty: empty, dirRemoved: !fs.existsSync(dir) };
  out.ok = true;
} catch (e) { out.error = e.message; out.kept = dir; }
console.log(JSON.stringify(out, null, 1));
process.exit(out.ok ? 0 : 1);
