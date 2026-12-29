import io, json, os, socket, stat, subprocess, sys, tarfile, tempfile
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


# S1 增量（唯一显式 --bundle-s1）：在原 build 完整复核 B107 之后，只把分析服务从固定前像
# 改成固定后像，并只新增来源模块一件；其余 624+22 件逐字节不变。
# 两件 S1 原料只从固定相对位置读：先验父级与文件非链接、普通单链接、长度与全 SHA，再用；
# 缺件、错件与路径替代一律拒绝，没有内嵌副本也没有回退。
B107 = '5685e5af89ff89307f1ce84f835ed0ddc221634333118d1e80c312df314660b2'
S1_MAN = 's1-reuse-manifest.sha256'
S1_SCHEMA = 'fams.s1.sources.v1'
S1 = {
    'analysis': 'backend/src/services/review/alipayTransitionAnalysis.ts',
    'preimage': '820543f30a2a40247d3dda37a0c4dd38eb7e92817b27269b7527701196790e91',
    'postimage': '8d5b1a8a95374610805c1f64e974271f587cb50129d198c16a323efaad790ddb',
    'postBytes': 14572,
    'module': 'backend/src/services/review/alipayTransitionSource.ts',
    'moduleSha': '7b71b05654464667de28506c9c54f1df1585d29f85889b19f3b9a7d0f6f9fb34',
    'moduleBytes': 9101,
    'patchSha': '52c79ae9c3a688f3d8bdaf6455561c294c36aae58f878fc9ca6382666f69ad67',
    'patchBytes': 12368,
    'prior': 625,
    'files': 626,
    'support': 22,
    'scope': '0d345571960a7c5ce2cc561b9c6985e7c78480c8acefec041f931478bd858a97',
}
S1_DIR = ('regression', 'position', 's1-history')
S1_INPUTS = (('alipayTransitionAnalysis.patch', 'patchSha', 'patchBytes'),
             ('alipayTransitionSource.ts', 'moduleSha', 'moduleBytes'))


def _s1_chain(name):
    # 以本文件预期位置 release/ 为根，只走固定三级目录；不解析任何链接，也不接受外部路径。
    root = Path(os.path.abspath(__file__)).parent
    chain = [root.parent]
    for part in S1_DIR + (name,):
        chain.append(chain[-1] / part)
    return chain


def _s1_read(name, want_sha, want_bytes):
    chain = _s1_chain(name)
    try:
        for p in chain[:-1]:
            st = os.lstat(p)
            if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
                raise old.Refused('path')
        st = os.lstat(chain[-1])
    except OSError:
        raise old.Refused('missing') from None
    if (stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode)
            or st.st_nlink != 1):
        raise old.Refused('file')
    if st.st_size != want_bytes:
        raise old.Refused('bytes')
    try:
        with os.fdopen(os.open(str(chain[-1]), os.O_RDONLY | os.O_NOFOLLOW),
                       'rb') as handle:
            data = handle.read()
    except OSError:
        raise old.Refused('file') from None
    if len(data) != want_bytes:
        raise old.Refused('bytes')
    if old._sha(data) != want_sha:
        raise old.Refused('sha')
    return data


def s1_inputs():
    """S1 两件原料：只读固定相对位置，先验后用；无内嵌副本、无回退。"""
    patch = _s1_read(S1_INPUTS[0][0], S1[S1_INPUTS[0][1]],
        S1[S1_INPUTS[0][2]])
    module = _s1_read(S1_INPUTS[1][0], S1[S1_INPUTS[1][1]],
        S1[S1_INPUTS[1][2]])
    return patch, module


def s1_check(files, before, spec):
    """S1 全量核验：只改分析服务一件、只新增来源模块一件，其余逐字节不变；返回实算 scope。"""
    akey = 'C/' + spec.get('analysis', '')
    mkey = 'C/' + spec.get('module', '')
    if akey not in files or mkey not in files:
        raise old.Refused('missing')
    if len(files) != len(before) + 1:
        raise old.Refused('count')
    if (old._sha(files[akey]) != spec.get('postimage') or
            len(files[akey]) != spec.get('postBytes')):
        raise old.Refused('postimage')
    if (old._sha(files[mkey]) != spec.get('moduleSha') or
            len(files[mkey]) != spec.get('moduleBytes')):
        raise old.Refused('module')
    for name, digest in before.items():
        if name == akey:
            continue
        if name not in files:
            raise old.Refused('missing')
        if old._sha(files[name]) != digest:
            raise old.Refused('drift')
    keys = sorted(n for n in files if n.startswith('C/'))
    seal = ''.join(old._line(old._sha(files[n]), n[2:]) for n in keys)
    scope = old._sha(seal.encode())
    if len(keys) != spec.get('files') or scope != spec.get('scope'):
        raise old.Refused('scope')
    return scope


def apply_s1(files, spec, patch, module):
    """S1 增量：复用原最小临时区、git 补丁与 _collect 全量核验；临时区之前先过纯闸门。"""
    if (type(spec) is not dict or not patch or type(patch) is not bytes
            or not module or type(module) is not bytes):
        raise old.Refused('doc')
    analysis = spec.get('analysis')
    mod = spec.get('module')
    for name in (analysis, mod):
        if (not old._safe_name(name) or '.git' in name or
                any(c in name for c in '*?[')):
            raise old.Refused('name')
    if analysis == mod:
        raise old.Refused('name')
    akey = 'C/' + analysis
    mkey = 'C/' + mod
    if akey not in files:
        raise old.Refused('missing')
    if mkey in files:
        raise old.Refused('duplicate')
    if old._sha(files[akey]) != spec.get('preimage'):
        raise old.Refused('preimage')
    if (old._sha(module) != spec.get('moduleSha') or
            len(module) != spec.get('moduleBytes')):
        raise old.Refused('module')
    if sum(1 for n in files if n.startswith('C/')) != spec.get('prior'):
        raise old.Refused('count')
    if (patch.count(b'diff --git ') != 1 or
            patch.count(b'+++ b/' + analysis.encode()) != 1):
        raise old.Refused('patch')
    before = {n: old._sha(files[n]) for n in files}
    inputs = {analysis: spec.get('postimage'), mod: spec.get('moduleSha')}
    args = [GIT, 'apply', '--no-index', '-p1', '--include=' + akey,
        '--directory=C', '--whitespace=error']
    _guard_tmp()
    with tempfile.TemporaryDirectory(dir='/tmp') as root:
        (Path(root) / akey).parent.mkdir(parents=True, exist_ok=True)
        (Path(root) / akey).write_bytes(files[akey])
        for extra in (['--check'], []):
            try:
                r = subprocess.run(args + extra, input=patch, cwd=root,
                    env=ENV, capture_output=True, timeout=3)
            except Exception:
                raise old.Refused('git') from None
            if r.returncode:
                raise old.Refused('git')
        (Path(root) / mkey).parent.mkdir(parents=True, exist_ok=True)
        (Path(root) / mkey).write_bytes(module)
        _collect(root, files, inputs)
    return s1_check(files, before, spec)


def build_s1(raw, replacements):
    out107, _ = build(raw, replacements)
    if old._sha(out107) != B107:
        raise old.Refused('b107')
    with tarfile.open(fileobj=io.BytesIO(out107), mode='r') as tf:
        files = old._collect(tf)
    if MAN not in files:
        raise old.Refused('b107')
    files.pop(MAN)
    patch, module = s1_inputs()
    scope = apply_s1(files, S1, patch, module)
    src = [n for n in files if n.startswith('C/')]
    if len(src) != S1['files'] or len(files) - len(src) != S1['support']:
        raise old.Refused('count')
    manifest = ''.join(old._line(old._sha(files[n]), n)
        for n in sorted(files)).encode()
    out = old._write({**files, S1_MAN: manifest})
    old._audit(out, files, manifest, S1_MAN)
    return out, dict(schema=S1_SCHEMA, sourceCount=len(src),
        supportCount=len(files) - len(src),
        sourceBytes=sum(len(files[n]) for n in src), sourceSha256=scope,
        archiveBytes=len(out), manifestSha256=old._sha(manifest),
        archiveSha256=old._sha(out))


# 历史修订增量（唯一显式 --bundle-history）：先完整复算并核验 126 全清单与既有 tar 摘要，
# 再由正规路径 regression/position/s1-history/history-guard.patch 只改固定三源；
# 其余 623 源与 22 辅助逐字节不变。新包复用 s1-reuse-manifest.sha256 名称与 GNU tar 格式，
# 但用独立 schema；新包清单摘要、包长与包摘要按总控隔离复建独验实测值钉入 H_OUT。
H_MAN = S1_MAN
H_SCHEMA = 'fams.s1.history.sources.v1'
H_PATCH = 'history-guard.patch'
H = {
    'dir': 'backend/src/services/review',
    'patchSha': '26bd3447c80b64850bc590f36ee3978383d59234acb5d16f97eb8b7529de11f4',
    'patchBytes': 21404,
    'targets': (
        ('backend/src/services/review/alipayTransitionAnalysis.ts',
         '8d5b1a8a95374610805c1f64e974271f587cb50129d198c16a323efaad790ddb',
         'f792859b2724feefd63d8bb34cef3f807a207bf7549f28a4b783bb3a3c5c580d'),
        ('backend/src/services/review/alipayTransitionSource.ts',
         '7b71b05654464667de28506c9c54f1df1585d29f85889b19f3b9a7d0f6f9fb34',
         'a8a21f47dd642276c6ea10b042bd515a344f7a0dc74c00ad3cec5fbf196aba42'),
        ('backend/src/services/review/r4PositionProjection.ts',
         '266384c7a01b2b85bfd62634e37c92beaabf7315c8094761073e565021d3bcc9',
         'b96522e3a291a6b8845a82e276a29c1043d0b9d3228efd2ebabce18c9439376f'),
    ),
    'prior': 626,
    'files': 626,
    'support': 22,
    'scope': '127726a3004ac7952adca5dece9017b62675344abd3db4fc4420492e103419e3',
    'sourceBytes': 13837370,
}
# 历史修订归档三钉（总控隔离复建独验实测值）：包长、清单摘要与包摘要逐项锁定；
# 只在真实写出并 _audit 读回之后核对实算结果，不跳过原始 tar 重算，也不改任何旧版分支。
H_OUT = {
    'archiveBytes': 15790080,
    'manifestSha256': '51ecb8c2986c7980449608df56c36fdef9842ab45153bafbb429eb2e1199fb8f',
    'archiveSha256': '0063dc7893b7f2bd558477f030603fd40641eb42d9f68148ced187c0671018f1',
}
# 126 既有产物旧钉：历史修订之前必须先真实复算并逐项核对这些值，不放开、不改写。
S1_OUT = {
    'sourceBytes': 13827592,
    'archiveBytes': 15779840,
    'manifestSha256': 'daf47636c7aa954d319f4abdb7f693c080820eb0c848177c5cd73df974648f8b',
    'archiveSha256': 'd9eff413a1027665dd7a5c651f78326a3ed24af282f285414eb30d1fe622948e',
}
# 受控导出八字段期望（唯一显式 --export-history）：导出前必须逐项核对的完整摘要，
# 键集合恰好八个、类型与值全部相等；不写进 H，也不改动 H_OUT 与任何旧钉。
H_EXPORT = {
    'schema': H_SCHEMA,
    'sourceCount': H['files'],
    'supportCount': H['support'],
    'sourceBytes': H['sourceBytes'],
    'sourceSha256': H['scope'],
    'archiveBytes': H_OUT['archiveBytes'],
    'manifestSha256': H_OUT['manifestSha256'],
    'archiveSha256': H_OUT['archiveSha256'],
}
MODES = ([], ['--bundle-s1'], ['--bundle-history'], ['--export-history'])


def _mode(argv):
    """参数闸门：只认无参、--bundle-s1、--bundle-history 与 --export-history，其余一律拒绝。"""
    mode = list(argv)
    if mode not in MODES:
        raise old.Refused('args')
    return mode


def h_inputs():
    """历史修订补丁：只读固定相对位置，先验长度与全 SHA 再用；无内嵌副本、无回退。"""
    return _s1_read(H_PATCH, H['patchSha'], H['patchBytes'])


def _hunk_head(line):
    """hunk 头纯判别：@@ -旧[,数] +新[,数] @@；返回 (旧起, 旧数, 新起, 新数) 或 None。"""
    if not line.startswith(b'@@ -'):
        return None
    parts = line[3:].split(b' @@')[0].split(b' ')
    if len(parts) != 2:
        return None
    nums = []
    for part, sign in zip(parts, (b'-', b'+')):
        if not part.startswith(sign):
            return None
        fields = part[1:].split(b',')
        if len(fields) > 2 or not all(f.isdigit() for f in fields):
            return None
        nums.append((int(fields[0]),
                     int(fields[1]) if len(fields) == 2 else 1))
    return (nums[0][0], nums[0][1], nums[1][0], nums[1][1])


def h_paths(patch):
    """补丁结构纯闸门：只接受若干段 a==b 的纯修改 diff，无新增、删除、改名、模式或二进制；
    每个 hunk 的实际行数必须与声明计数一致，返回按出现顺序的路径元组。
    多路径、重复与不安全路径在此拒绝，不进临时区。"""
    if not patch or type(patch) is not bytes:
        raise old.Refused('doc')
    lines = patch.split(b'\n')
    if lines.pop() != b'' or not lines or not lines[0].startswith(b'diff --git '):
        raise old.Refused('patch')
    out = []
    i = 0
    total = len(lines)
    while i < total:
        head = lines[i].split(b' ')
        if (len(head) != 4 or head[0] != b'diff' or head[1] != b'--git'
                or not head[2].startswith(b'a/')
                or not head[3].startswith(b'b/')):
            raise old.Refused('patch')
        if head[2][2:] != head[3][2:]:
            raise old.Refused('path')
        try:
            name = head[2][2:].decode('utf-8')
        except UnicodeDecodeError:
            raise old.Refused('path') from None
        if (not old._safe_name(name) or '.git' in name
                or any(c in name for c in '*?[')):
            raise old.Refused('path')
        if name in out:
            raise old.Refused('duplicate')
        if (i + 2 >= total or lines[i + 1] != b'--- a/' + head[2][2:]
                or lines[i + 2] != b'+++ b/' + head[3][2:]):
            raise old.Refused('patch')
        i += 3
        hunks = 0
        oldn = newn = 0
        want = None
        while i < total and not lines[i].startswith(b'diff --git '):
            line = lines[i]
            if line.startswith(b'@@ '):
                if want is not None and (oldn != want[1] or newn != want[3]):
                    raise old.Refused('patch')
                want = _hunk_head(line)
                if want is None:
                    raise old.Refused('patch')
                hunks += 1
                oldn = newn = 0
            elif line.startswith(b'\\ '):
                if not hunks:
                    raise old.Refused('patch')
            elif line[:1] in (b' ', b'+', b'-') or line == b'':
                # 空行按被剥去前导空格的空上下文行计，仍须与声明计数自洽。
                if not hunks:
                    raise old.Refused('patch')
                if line[:1] == b'-':
                    oldn += 1
                elif line[:1] == b'+':
                    newn += 1
                else:
                    oldn += 1
                    newn += 1
            else:
                raise old.Refused('patch')
            i += 1
        if not hunks or oldn != want[1] or newn != want[3]:
            raise old.Refused('patch')
        out.append(name)
    return tuple(out)


def h_gate(patch, spec):
    """来源闸门：长度与全 SHA 先验，路径集合与固定三源精确一致；多路径、缺项、重复一律拒绝。"""
    if type(spec) is not dict or not patch or type(patch) is not bytes:
        raise old.Refused('doc')
    if len(patch) != spec.get('patchBytes'):
        raise old.Refused('bytes')
    if old._sha(patch) != spec.get('patchSha'):
        raise old.Refused('sha')
    rows = spec.get('targets')
    root = spec.get('dir')
    if type(rows) is not tuple or len(rows) != 3:
        raise old.Refused('doc')
    for row in rows:
        if (type(row) is not tuple or len(row) != 3
                or not all(isinstance(v, str) for v in row)):
            raise old.Refused('doc')
    if not isinstance(root, str) or not root:
        raise old.Refused('doc')
    paths = h_paths(patch)
    if any(not p.startswith(root + '/') for p in paths):
        raise old.Refused('path')
    want = [row[0] for row in rows]
    if len(set(paths)) != len(paths):
        raise old.Refused('duplicate')
    if set(paths) - set(want):
        raise old.Refused('extra')
    if set(want) - set(paths):
        raise old.Refused('missing')
    return paths


def h_check(files, before, spec):
    """历史修订全量核验：只改固定三源，其余 623 源与 22 辅助逐字节不变；返回实算 scope。"""
    rows = spec.get('targets') or ()
    posts = {}
    for name, pre, post in rows:
        key = 'C/' + name
        if key not in files:
            raise old.Refused('missing')
        if old._sha(files[key]) != post:
            raise old.Refused('postimage')
        posts[key] = post
    if len(files) != len(before):
        raise old.Refused('count')
    for name, digest in before.items():
        if name in posts:
            continue
        if name not in files:
            raise old.Refused('missing')
        if old._sha(files[name]) != digest:
            raise old.Refused('drift')
    keys = sorted(n for n in files if n.startswith('C/'))
    if (len(keys) != spec.get('files')
            or len(files) - len(keys) != spec.get('support')):
        raise old.Refused('count')
    seal = ''.join(old._line(old._sha(files[n]), n[2:]) for n in keys)
    scope = old._sha(seal.encode())
    if scope != spec.get('scope'):
        raise old.Refused('scope')
    if sum(len(files[n]) for n in keys) != spec.get('sourceBytes'):
        raise old.Refused('bytes')
    return scope


def h_manifest(files):
    """新包清单：复用 s1-reuse-manifest.sha256 名称与原行格式，按全文件名排序。"""
    return ''.join(old._line(old._sha(files[n]), n)
        for n in sorted(files)).encode()


def apply_history(files, spec, patch):
    """历史修订增量：复用原最小临时区、git 补丁与 _collect 全量核验；临时区之前先过纯闸门。"""
    if type(spec) is not dict or type(files) is not dict or not files:
        raise old.Refused('doc')
    h_gate(patch, spec)
    return _apply_pinned_sources(files, spec, patch, prefixed=False)


def _apply_pinned_sources(files, spec, patch, *, prefixed, added=None):
    """Apply only the C entries of a verified patch, then re-hash the full tree."""
    keys = []
    for name, pre, post in spec['targets']:
        if not old._safe_name(name) or '.git' in name or any(c in name for c in '*?['):
            raise old.Refused('name')
        key = 'C/' + name
        if key in keys:
            raise old.Refused('name')
        if name == added:
            if key in files or pre is not None:
                raise old.Refused('creation')
        elif key not in files:
            raise old.Refused('missing')
        elif old._sha(files[key]) != pre:
            raise old.Refused('preimage')
        keys.append(key)
    if sum(1 for n in files if n.startswith('C/')) != spec.get('prior'):
        raise old.Refused('count')
    before = {n: old._sha(files[n]) for n in files}
    if added is not None:
        if 'C/' + added not in keys or spec['files'] != spec['prior'] + 1:
            raise old.Refused('creation')
        # h_check compares the exact final set. The new path also needs a pinned postimage.
        before['C/' + added] = None
    inputs = {name: post for name, pre, post in spec['targets']}
    args = [GIT, 'apply', '--no-index', '-p1']
    args += ['--include=' + key for key in keys]
    if not prefixed:
        args.append('--directory=C')
    args.append('--whitespace=error-all' if prefixed else '--whitespace=error')
    _guard_tmp()
    with tempfile.TemporaryDirectory(dir='/tmp') as root:
        for key in keys:
            (Path(root) / key).parent.mkdir(parents=True, exist_ok=True)
            if key in files:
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
    return h_check(files, before, spec)


def h_out(summary):
    """历史修订归档钉：实算包长、清单摘要与包摘要须与 H_OUT 逐项一致，缺项或类型不符一律拒绝。"""
    if type(summary) is not dict:
        raise old.Refused('doc')
    for key in sorted(H_OUT):
        want = H_OUT[key]
        got = summary.get(key)
        if type(got) is not type(want) or got != want:
            raise old.Refused('out')
    return summary


def build_history(raw, replacements):
    out126, sum126 = build_s1(raw, replacements)
    if (sum126.get('schema') != S1_SCHEMA
            or sum126.get('sourceCount') != S1['files']
            or sum126.get('supportCount') != S1['support']
            or sum126.get('sourceSha256') != S1['scope']
            or sum126.get('sourceBytes') != S1_OUT['sourceBytes']
            or sum126.get('archiveBytes') != S1_OUT['archiveBytes']
            or sum126.get('manifestSha256') != S1_OUT['manifestSha256']
            or sum126.get('archiveSha256') != S1_OUT['archiveSha256']):
        raise old.Refused('s1')
    with tarfile.open(fileobj=io.BytesIO(out126), mode='r') as tf:
        files = old._collect(tf)
    if H_MAN not in files or len(files) != S1['files'] + S1['support'] + 1:
        raise old.Refused('s1')
    files.pop(H_MAN)
    patch = h_inputs()
    scope = apply_history(files, H, patch)
    src = [n for n in files if n.startswith('C/')]
    if len(src) != H['files'] or len(files) - len(src) != H['support']:
        raise old.Refused('count')
    manifest = h_manifest(files)
    out = old._write({**files, H_MAN: manifest})
    old._audit(out, files, manifest, H_MAN)
    return out, h_out(dict(schema=H_SCHEMA, sourceCount=len(src),
        supportCount=len(files) - len(src),
        sourceBytes=sum(len(files[n]) for n in src), sourceSha256=scope,
        archiveBytes=len(out), manifestSha256=old._sha(manifest),
        archiveSha256=old._sha(out)))


def h_export_summary(summary):
    """导出前摘要全核：必须恰好是已钉死的八个键，类型与值逐项相等；缺项、多项或偏差一律拒绝。"""
    if type(summary) is not dict:
        raise old.Refused('doc')
    if sorted(summary) != sorted(H_EXPORT):
        raise old.Refused('out')
    for key in sorted(H_EXPORT):
        want = H_EXPORT[key]
        got = summary[key]
        if type(got) is not type(want) or got != want:
            raise old.Refused('out')
    return summary


def h_export_bytes(out):
    """导出前字节全核：待写内容必须就是已钉死的原历史 tar，长度与全 SHA 逐项相等。"""
    if type(out) is not bytes:
        raise old.Refused('doc')
    if len(out) != H_OUT['archiveBytes']:
        raise old.Refused('bytes')
    if old._sha(out) != H_OUT['archiveSha256']:
        raise old.Refused('sha')
    return out


def _sock_kind(fd):
    """已打开 fd 的 socket 族与类型：先复制副本再判别，副本在本函数内安全关闭，原 fd 不受
    影响；非 socket 或不可判别一律返回 None。"""
    try:
        dup = os.dup(fd)
    except OSError:
        return None
    try:
        sock = socket.socket(fileno=dup)
    except (OSError, ValueError):
        os.close(dup)
        return None
    try:
        return (sock.family, sock.type)
    finally:
        sock.close()


def _export_ok(fd):
    """导出目标纯判别：只认非终端的匿名管道/FIFO，或本机 AF_UNIX SOCK_STREAM；终端、普通
    文件、目录、字符与块设备、其他 socket 族与其他 socket 类型一律不算，fstat 失败也不认。"""
    try:
        st = os.fstat(fd)
    except OSError:
        return False
    if os.isatty(fd):
        return False
    if stat.S_ISFIFO(st.st_mode):
        return True
    if not stat.S_ISSOCK(st.st_mode):
        return False
    return _sock_kind(fd) == (socket.AF_UNIX, socket.SOCK_STREAM)


def _export_fds_ok(fds):
    """导出目的判别：至少给出一个 fd，且每个 fd 都必须各自通过 _export_ok；
    缺项、空集或不合约一律整体拒绝（fail closed）。"""
    fds = tuple(fds)
    if not fds:
        return False
    for fd in fds:
        if not _export_ok(fd):
            return False
    return True


def _export_target():
    """受控导出目标闸门：本进程 stdout fd1 与父进程交来的真实目的 fd3 都必须是私有匿名管道
    或本机 AF_UNIX SOCK_STREAM；fd3 缺失或不合约即 fail closed。"""
    if not _export_fds_ok((1, 3)):
        raise old.Refused('target')


def export_history(raw, replacements):
    """受控导出（唯一显式 --export-history）：先过 fd1 与真实目的 fd3 的类型闸门，再复用原
    build_history 复建已钉死历史 tar；八字段摘要、tar 长度与全 SHA 全部核对通过之后，才一次性
    向私有管道写出原字节。不压缩、不写盘、不写路径；任何偏差都在写出之前拒绝，不外吐原文或
    部分数据。"""
    _export_target()
    out, summary = build_history(raw, replacements)
    h_export_summary(summary)
    h_export_bytes(out)
    total = len(out)
    done = 0
    while done < total:
        step = os.write(1, memoryview(out)[done:])
        if step <= 0:
            raise old.Refused('write')
        done += step


def main():
    mode = _mode(sys.argv[1:])
    blob = sys.stdin.buffer.read(old.RAW_BYTES + old.LIMIT + 1)
    raw = blob[:old.RAW_BYTES]
    payload = old._parse_payload(blob[old.RAW_BYTES:])
    if mode == ['--export-history']:
        export_history(raw, payload)
        return
    if mode == ['--bundle-history']:
        out, summary = build_history(raw, payload)
    else:
        out, summary = build_s1(raw, payload) if mode else build(raw, payload)
    sys.stdout.write(json.dumps(summary))


def _refused_output():
    """拒绝输出：凡 argv 含 --export-history 的异常只向 stderr 写固定拒绝，二进制 stdout 留空；
    其他旧模式保持原样向 stdout 写 B107_BUNDLE_REFUSED。"""
    if '--export-history' in sys.argv:
        sys.stderr.write('B107_EXPORT_REFUSED')
        return
    sys.stdout.write('B107_BUNDLE_REFUSED')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        _refused_output()
        sys.exit(1)
