import io, json, os, stat, subprocess, sys, tarfile, tempfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import c84_bundle as old
GIT = '/usr/bin/git'
ENV = {'PATH': '/usr/bin:/bin', 'GIT_CEILING_DIRECTORIES': '/tmp',
       'GIT_CONFIG_NOSYSTEM': '1', 'GIT_TERMINAL_PROMPT': '0',
       'GIT_CONFIG_GLOBAL': '/dev/null', 'LANG': 'C'}


def _guard_tmp():
    st = os.lstat('/tmp')
    rows = []
    for line in Path('/proc/self/mountinfo').read_text('utf8').splitlines():
        if ' - ' in line:
            a, b = [s.split(' ') for s in line.split(' - ', 1)]
            rows.append((a[4], a[6:], b[0], b[2] if len(b) > 2 else ''))
    mine = [r for r in rows if r[0] == '/tmp']
    sv = os.statvfs('/tmp')
    size = sv.f_blocks * sv.f_frsize
    flags = [f for r in mine for f in r[1] if f[:7] in ('shared:', 'master:')]
    subs = [r[0] for r in rows if r[0].startswith('/tmp/')]
    ok = (not stat.S_ISLNK(st.st_mode) and
        os.path.realpath('/tmp') == '/tmp' and
        st.st_uid == os.getuid() and stat.S_IMODE(st.st_mode) == 0o700
        and len(mine) == 1 and mine[0][2] == 'tmpfs' and not flags
        and not subs and 1 <= size <= 262144)
    if not ok:
        raise old.Refused('tmp')


def _collect(root, files, inputs):
    for base, dirs, names in os.walk(root):
        if any(os.path.islink(os.path.join(base, d)) for d in dirs):
            raise old.Refused('link')
        for n in names:
            p = os.path.join(base, n)
            rel = os.path.relpath(p, root).replace(os.sep, '/')
            st = os.lstat(p)
            if not rel.startswith('C/') or not stat.S_ISREG(st.st_mode):
                raise old.Refused('odd')
            if (st.st_nlink != 1 or not old._safe_name(rel[2:]) or
                    any(c in rel for c in '*?[') or '.git' in rel):
                raise old.Refused('odd')
            data = Path(p).read_bytes()
            if old._sha(data) != inputs.get(rel[2:]):
                raise old.Refused('input')
            files[rel] = data


def apply_layer(files, doc, patch, base_layer):
    spec = doc if type(doc) is dict else {}
    inputs = spec.get('inputs') or {}
    _guard_tmp()
    if spec.get('files') != 625 or not patch or type(patch) is not bytes:
        raise old.Refused('doc')
    binding = 'binding' in spec
    names = [n for n in inputs if old._sha(files.get('C/' + n, b'')) !=
        inputs[n]]
    want = 17 if base_layer else (1 if binding else 2)
    if len(names) != want or len(set(names)) != want:
        raise old.Refused('count')
    fresh = sum(1 for n in names if 'C/' + n not in files)
    for name in names:
        if (not old._safe_name(name) or '.git' in name or
                any(c in name for c in '*?[')):
            raise old.Refused('name')
        key = 'C/' + name
        args = [GIT, 'apply', '--no-index', '-p1', '--include=' + key]
        if not base_layer:
            args += ['--directory=C', '--whitespace=error']
        with tempfile.TemporaryDirectory(dir='/tmp') as root:
            if key in files:
                (Path(root) / key).parent.mkdir(parents=True,
                    exist_ok=True)
                (Path(root) / key).write_bytes(files[key])
            for extra in (['--check'], []):
                try:
                    r = subprocess.run(args + extra, input=patch, cwd=root,
                        env=ENV, capture_output=True, timeout=3)
                except Exception:
                    raise old.Refused('git') from None
                if r.returncode:
                    raise old.Refused('git')
            _collect(root, files, inputs)
    if fresh != (4 if base_layer else 0):
        raise old.Refused('fresh')
    keys = sorted(n for n in files if n.startswith('C/'))
    seal = ''.join(old._line(old._sha(files[n]), n[2:]) for n in keys)
    if len(keys) != 625 or spec.get('scope') != old._sha(seal.encode()):
        raise old.Refused('scope')


C84 = '05bfc9697920e511e127730e2024cefc354da54a5556aec6bd0647bb7eaca6d2'
DIR = Path(__file__).resolve().parent / 'bplus'
MAN = 'b107-manifest.sha256'
LAYERS = (
    ('candidate-99.json', 'candidate.patch', 'patch', True,
     '622502365af09b42ee67b51b1b74f65c6b52f4c6853edb6fd34b671439bd75c0'),
    ('display-102.json', 'current-review-display.patch', 'patch', False,
     'a1b4c7e04a34b083fc7bcae0a98576f2c748bb8962804d5d5ccf7f59a8d059ee'),
    ('display-104.json', 'current-review-binding.patch', 'binding', False,
     'e212eb7c20539608570efb4a2aa52ad78907d05dd706f862d503052b3da1b0b5'))


def _read(name, want=None):
    p = DIR / name
    st = os.lstat(p)
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
        raise old.Refused('file')
    data = p.read_bytes()
    if want is not None and old._sha(data) != want:
        raise old.Refused('sha')
    return data


def build(raw, replacements):
    tar, summary = old.build(raw, replacements)
    if old._sha(tar) != C84:
        raise old.Refused('c84')
    with tarfile.open(fileobj=io.BytesIO(tar), mode='r') as tf:
        files = old._collect(tf)
    files.pop(old.MAN)
    for name, pname, field, base, want in LAYERS:
        doc = json.loads(_read(name, want),
            object_pairs_hook=old._pairs)['source']
        patch = _read(pname)
        if old._sha(patch) != doc.get(field):
            raise old.Refused('patch')
        apply_layer(files, doc, patch, base)
    src = [n for n in files if n.startswith('C/')]
    seal = ''.join(old._line(old._sha(files[n]), n[2:]) for n in sorted(src))
    if len(src) != 625 or len(files) - len(src) != 22:
        raise old.Refused('count')
    if old._sha(seal.encode()) != doc.get('scope'):
        raise old.Refused('scope')
    manifest = ''.join(old._line(old._sha(files[n]), n)
        for n in sorted(files)).encode()
    out = old._write({**files, MAN: manifest})
    old._audit(out, files, manifest, MAN)
    return out, dict(schema='fams.b107.sources.v1', sourceCount=625,
        supportCount=22, sourceBytes=sum(len(files[n]) for n in src),
        sourceSha256=doc['scope'], archiveBytes=len(out),
        manifestSha256=old._sha(manifest), archiveSha256=old._sha(out))


def main():
    if len(sys.argv) != 1:
        raise old.Refused('args')
    blob = sys.stdin.buffer.read(old.RAW_BYTES + old.LIMIT + 1)
    out, summary = build(blob[:old.RAW_BYTES],
        old._parse_payload(blob[old.RAW_BYTES:]))
    sys.stdout.write(json.dumps(summary))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.stdout.write('B107_BUNDLE_REFUSED')
        sys.exit(1)
