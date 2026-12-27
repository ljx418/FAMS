import importlib.util, os, shutil, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bplus_sources as b
import c84_bundle as old
PATCH = (b'diff --git a/a.ts b/a.ts\n'
         b'--- a/a.ts\n'
         b'+++ b/a.ts\n'
         b'@@ -1 +1 @@\n'
         b'-old\n'
         b'+new\n')


class Scope(unittest.TestCase):

    def setUp(self):
        self.files = {'C/f%03d.ts' % i: ('v%d\n' % i).encode()
                      for i in range(624)}
        self.files['C/a.ts'] = b'old\n'
        self.expected = dict(self.files)
        self.expected['C/a.ts'] = b'new\n'
        self.scope = old._sha(''.join(
            old._line(old._sha(self.expected[n]), n[2:])
            for n in sorted(self.expected)).encode())
        self.doc = {'binding': 'yes', 'files': 625,
                    'scope': self.scope,
                    'inputs': {'a.ts': old._sha(b'new\n')}}

    def apply(self, patch, doc):
        files = dict(self.files)
        b.apply_layer(files, doc, patch, False)
        return files

    def test_apply(self):
        files = self.apply(PATCH, self.doc)
        self.assertEqual(len(files), 625)
        self.assertEqual(files['C/a.ts'], b'new\n')
        self.assertEqual(files, self.expected)

    def test_bad_patch(self):
        bad = PATCH.replace(b'-old\n', b'-wrong\n')
        with self.assertRaises(old.Refused):
            self.apply(bad, self.doc)

    def test_bad_digest(self):
        doc = dict(self.doc, inputs={'a.ts': '0' * 64})
        with self.assertRaises(old.Refused):
            self.apply(PATCH, doc)

    def test_bad_path(self):
        doc = dict(self.doc,
                   inputs={'../a.ts': old._sha(b'new\n')})
        with self.assertRaises(old.Refused):
            self.apply(PATCH, doc)

    def test_audit(self):
        ent = {'C/a.ts': b'new\n', 'C/b.ts': b'x\n'}
        man = ''.join(old._line(old._sha(ent[n]), n)
                      for n in sorted(ent)).encode()
        out = old._write({**ent, 'custom.man': man})
        old._audit(out, ent, man, 'custom.man')
        with self.assertRaises(old.Refused):
            old._audit(old._write({**ent, old.MAN: man}),
                       ent, man, 'custom.man')
        with self.assertRaises(old.Refused):
            old._audit(old._write({**ent, 'custom.man': b'x\n'}),
                       ent, b'x\n', 'custom.man')

    def test_read(self):
        with self.assertRaises(old.Refused):
            b._read('candidate-99.json', '0' * 64)

    def test_build(self):
        with self.assertRaises(old.Refused):
            b.build(b'bad', {})

    def test_scope_mismatch(self):
        doc = dict(self.doc, scope=old._sha(b'bad\n'))
        files = dict(self.files)
        with self.assertRaises(old.Refused):
            b.apply_layer(files, doc, PATCH, False)


class S1(unittest.TestCase):

    def setUp(self):
        self.files = {'C/f%03d.ts' % i: ('v%d\n' % i).encode()
                      for i in range(624)}
        self.files['C/a.ts'] = b'old\n'
        for i in range(22):
            self.files['S/s%02d.json' % i] = ('s%d\n' % i).encode()
        self.module = b'mod\n'
        self.expected = dict(self.files)
        self.expected['C/a.ts'] = b'new\n'
        self.expected['C/m.ts'] = self.module
        self.scope = old._sha(''.join(
            old._line(old._sha(self.expected[n]), n[2:])
            for n in sorted(self.expected)
            if n.startswith('C/')).encode())
        self.spec = {'analysis': 'a.ts', 'preimage': old._sha(b'old\n'),
                     'postimage': old._sha(b'new\n'), 'postBytes': 4,
                     'module': 'm.ts', 'moduleSha': old._sha(self.module),
                     'moduleBytes': 4, 'prior': 625, 'files': 626,
                     'support': 22, 'scope': self.scope}
        self.before = {n: old._sha(self.files[n]) for n in self.files}

    def refused(self, fn, reason):
        with self.assertRaises(old.Refused) as ctx:
            fn()
        self.assertEqual(ctx.exception.args[0], reason)

    def test_check(self):
        self.assertEqual(b.s1_check(self.expected, self.before, self.spec),
                         self.scope)

    def test_drift(self):
        files = dict(self.expected)
        files['C/f000.ts'] = b'moved\n'
        self.refused(lambda: b.s1_check(files, self.before, self.spec),
                     'drift')
        files = dict(self.expected)
        files['S/s00.json'] = b'moved\n'
        self.refused(lambda: b.s1_check(files, self.before, self.spec),
                     'drift')

    def test_duplicate(self):
        files = dict(self.expected)
        files['C/m2.ts'] = self.module
        self.refused(lambda: b.s1_check(files, self.before, self.spec),
                     'count')
        before = dict(self.before)
        before['C/m.ts'] = old._sha(self.module)
        self.refused(lambda: b.s1_check(self.expected, before, self.spec),
                     'count')
        files = dict(self.files)
        files['C/m.ts'] = self.module
        self.refused(lambda: b.apply_s1(files, self.spec, PATCH,
                                        self.module), 'duplicate')

    def test_missing(self):
        for name, reason in (('C/m.ts', 'missing'), ('C/a.ts', 'missing'),
                            ('C/f000.ts', 'count')):
            files = dict(self.expected)
            del files[name]
            self.refused(
                lambda: b.s1_check(files, self.before, self.spec), reason)
        files = dict(self.files)
        del files['C/a.ts']
        self.refused(lambda: b.apply_s1(files, self.spec, PATCH,
                                        self.module), 'missing')

    def test_postimage(self):
        files = dict(self.expected)
        files['C/a.ts'] = b'newer\n'
        self.refused(lambda: b.s1_check(files, self.before, self.spec),
                     'postimage')
        files = dict(self.expected)
        files['C/m.ts'] = b'mods\n'
        self.refused(lambda: b.s1_check(files, self.before, self.spec),
                     'module')

    def test_scope(self):
        self.refused(lambda: b.s1_check(self.expected, self.before,
                                        dict(self.spec, scope='0' * 64)),
                     'scope')
        self.refused(lambda: b.s1_check(self.expected, self.before,
                                        dict(self.spec, files=625)),
                     'scope')

    def test_gates(self):
        self.refused(lambda: b.apply_s1(dict(self.files), self.spec,
                                        PATCH, b'other\n'), 'module')
        self.refused(lambda: b.apply_s1(dict(self.files), self.spec,
                                        PATCH, b''), 'doc')
        self.refused(lambda: b.apply_s1(dict(self.files),
                                        dict(self.spec, preimage='0' * 64),
                                        PATCH, self.module), 'preimage')
        self.refused(lambda: b.apply_s1(dict(self.files),
                                        dict(self.spec, prior=624),
                                        PATCH, self.module), 'count')
        self.refused(lambda: b.apply_s1(dict(self.files),
                                        dict(self.spec, module='../m.ts'),
                                        PATCH, self.module), 'name')
        self.refused(lambda: b.apply_s1(
            dict(self.files), self.spec,
            PATCH + b'diff --git a/t.ts b/t.ts\n', self.module), 'patch')

    def test_apply(self):
        files = dict(self.files)
        self.assertEqual(
            b.apply_s1(files, self.spec, PATCH, self.module), self.scope)
        self.assertEqual(files, self.expected)


def _diff(path):
    return (b'diff --git a/' + path + b' b/' + path + b'\n'
            b'--- a/' + path + b'\n'
            b'+++ b/' + path + b'\n'
            b'@@ -1 +1 @@\n'
            b'-old\n'
            b'+new\n')


class History(unittest.TestCase):
    # 历史修订纯闸门与全量核验：只用内存夹具，不动盘、不调 git、不起临时区。

    def setUp(self):
        self.dir = 'review'
        self.names = [self.dir + '/a.ts', self.dir + '/b.ts',
                      self.dir + '/c.ts']
        self.patch = b''.join(_diff(n.encode()) for n in self.names)
        self.files = {'C/f%03d.ts' % i: ('v%d\n' % i).encode()
                      for i in range(623)}
        for i, name in enumerate(self.names):
            self.files['C/' + name] = ('old%d\n' % i).encode()
        for i in range(22):
            self.files['S/s%02d.json' % i] = ('s%d\n' % i).encode()
        self.expected = dict(self.files)
        for i, name in enumerate(self.names):
            self.expected['C/' + name] = ('new%d\n' % i).encode()
        keys = sorted(n for n in self.expected if n.startswith('C/'))
        self.scope = old._sha(''.join(
            old._line(old._sha(self.expected[n]), n[2:])
            for n in keys).encode())
        self.spec = {
            'dir': self.dir,
            'patchSha': old._sha(self.patch),
            'patchBytes': len(self.patch),
            'targets': tuple(
                (n, old._sha(self.files['C/' + n]),
                 old._sha(self.expected['C/' + n])) for n in self.names),
            'prior': 626, 'files': 626, 'support': 22,
            'scope': self.scope,
            'sourceBytes': sum(len(self.expected[n]) for n in keys),
        }
        self.before = {n: old._sha(self.files[n]) for n in self.files}

    def refused(self, fn, reason):
        with self.assertRaises(old.Refused) as ctx:
            fn()
        self.assertEqual(ctx.exception.args[0], reason)

    def test_paths(self):
        self.assertEqual(b.h_paths(self.patch), tuple(self.names))
        self.assertEqual(b.h_gate(self.patch, self.spec), tuple(self.names))

    def test_gate_pins(self):
        self.refused(lambda: b.h_gate(self.patch + b'\n', self.spec), 'bytes')
        self.refused(lambda: b.h_gate(self.patch,
                                      dict(self.spec, patchSha='0' * 64)),
                     'sha')
        self.refused(lambda: b.h_gate(b'', self.spec), 'doc')
        self.refused(lambda: b.h_gate(self.patch, []), 'doc')
        self.refused(lambda: b.h_gate(self.patch,
                                      dict(self.spec, targets=('a',))), 'doc')

    def gate(self, patch):
        # 来源闸门先验长度与全 SHA，路径反例须按各自补丁重钉来源后再测。
        return dict(self.spec, patchSha=old._sha(patch),
                    patchBytes=len(patch))

    def test_extra(self):
        extra = self.patch + _diff((self.dir + '/d.ts').encode())
        self.refused(lambda: b.h_gate(extra, self.gate(extra)), 'extra')
        outside = self.patch + _diff(b'other/d.ts')
        self.refused(lambda: b.h_gate(outside, self.gate(outside)), 'path')

    def test_missing(self):
        short = b''.join(_diff(n.encode()) for n in self.names[:2])
        self.refused(lambda: b.h_gate(short, self.gate(short)), 'missing')

    def test_duplicate(self):
        dup = self.patch + _diff(self.names[0].encode())
        self.refused(lambda: b.h_gate(dup, self.gate(dup)), 'duplicate')

    def test_structure(self):
        a = self.names[0].encode()
        n = self.names[1].encode()
        for bad in (self.patch.replace(b'@@ -1 +1 @@', b'@@ -x +1 @@'),
                    self.patch.replace(b'--- a/' + a, b'--- /dev/null'),
                    self.patch.replace(b'+++ b/' + a, b'+++ b/' + n),
                    self.patch.replace(b'diff --git a/' + a + b' b/' + a,
                                       b'diff --git a/' + a + b' b/' + n),
                    self.patch + b'new file mode 100644\n',
                    self.patch + b'rename from a\n',
                    self.patch + b'GIT binary patch\n',
                    self.patch + b'index 111..222 100644\n',
                    self.patch + b'\n',
                    _diff(b'review/a b.ts'),
                    b'diff --git a/x b/x\n--- a/x\n+++ b/x\n'):
            with self.assertRaises(old.Refused):
                b.h_paths(bad)

    def test_unsafe_paths(self):
        for bad in (b'../evil.ts', b'/etc/passwd', b'review/*.ts',
                    b'review/.git/x'):
            self.refused(lambda: b.h_paths(_diff(bad)), 'path')

    def test_blank_context(self):
        # 被剥去前导空格的空上下文行按上下文计，且必须与声明计数自洽。
        ok = (b'diff --git a/review/a.ts b/review/a.ts\n'
              b'--- a/review/a.ts\n'
              b'+++ b/review/a.ts\n'
              b'@@ -1,3 +1,3 @@\n'
              b' ctx\n'
              b'\n'
              b'-old\n'
              b'+new\n')
        self.assertEqual(b.h_paths(ok), ('review/a.ts',))
        for bad in (ok.replace(b'@@ -1,3 +1,3 @@', b'@@ -1,2 +1,3 @@'),
                    ok.replace(b'@@ -1,3 +1,3 @@', b'@@ -1,3 +1,2 @@'),
                    ok + b'\n',
                    ok.replace(b' ctx\n', b'ctx\n')):
            with self.assertRaises(old.Refused):
                b.h_paths(bad)

    def test_check(self):
        self.assertEqual(b.h_check(self.expected, self.before, self.spec),
                         self.scope)

    def test_drift(self):
        files = dict(self.expected)
        files['C/f000.ts'] = b'moved\n'
        self.refused(lambda: b.h_check(files, self.before, self.spec), 'drift')
        files = dict(self.expected)
        files['S/s00.json'] = b'moved\n'
        self.refused(lambda: b.h_check(files, self.before, self.spec), 'drift')

    def test_reverse(self):
        # 逆向应用或未生效：目标仍停在变更前像，按后像闸门拒绝。
        for name in self.names:
            files = dict(self.expected)
            files['C/' + name] = self.files['C/' + name]
            self.refused(lambda: b.h_check(files, self.before, self.spec),
                         'postimage')
        files = dict(self.expected)
        files['C/' + self.names[1]] = b'other\n'
        self.refused(lambda: b.h_check(files, self.before, self.spec),
                     'postimage')

    def test_count(self):
        files = dict(self.expected)
        files['C/extra.ts'] = b'x\n'
        self.refused(lambda: b.h_check(files, self.before, self.spec), 'count')
        files = dict(self.expected)
        del files['C/f000.ts']
        self.refused(lambda: b.h_check(files, self.before, self.spec), 'count')

    def test_missing_target(self):
        files = dict(self.expected)
        del files['C/' + self.names[0]]
        self.refused(lambda: b.h_check(files, self.before, self.spec),
                     'missing')

    def test_scope(self):
        self.refused(lambda: b.h_check(self.expected, self.before,
                                       dict(self.spec, scope='0' * 64)),
                     'scope')
        self.refused(lambda: b.h_check(self.expected, self.before,
                                       dict(self.spec, sourceBytes=1)),
                     'bytes')
        self.refused(lambda: b.h_check(self.expected, self.before,
                                       dict(self.spec, files=625)), 'count')
        self.refused(lambda: b.h_check(self.expected, self.before,
                                       dict(self.spec, support=21)), 'count')

    def test_manifest(self):
        self.assertEqual(b.H_MAN, b.S1_MAN)
        self.assertNotEqual(b.H_SCHEMA, b.S1_SCHEMA)
        ent = {'C/a.ts': b'new\n', 'C/b.ts': b'x\n'}
        man = b.h_manifest(ent)
        self.assertEqual(man, ''.join(
            old._line(old._sha(ent[n]), n) for n in sorted(ent)).encode())
        out = old._write({**ent, b.H_MAN: man})
        old._audit(out, ent, man, b.H_MAN)
        moved = dict(ent)
        moved['C/b.ts'] = b'y\n'
        with self.assertRaises(old.Refused):
            old._audit(out, moved, b.h_manifest(moved), b.H_MAN)
        with self.assertRaises(old.Refused):
            old._audit(old._write({**ent, 'C/c.ts': b'z\n', b.H_MAN: man}),
                       ent, man, b.H_MAN)

    def test_mode(self):
        self.assertEqual(b._mode([]), [])
        self.assertEqual(b._mode(['--bundle-s1']), ['--bundle-s1'])
        self.assertEqual(b._mode(['--bundle-history']), ['--bundle-history'])
        for bad in (['--bundle'], ['--bundle-history', 'x'],
                    ['--BUNDLE-HISTORY'], ['--bundle-s1', '--bundle-history'],
                    ['x'], ['--bundle-history', '--bundle-history']):
            self.refused(lambda: b._mode(bad), 'args')

    def test_module_pins(self):
        # 旧钉原样保留；来源、作用域与总字节钉在 H，归档三钉单列 H_OUT。
        self.assertEqual(b.B107, '5685e5af89ff89307f1ce84f835ed0ddc221634333118d1e80c312df314660b2')
        self.assertEqual(b.S1['scope'], '0d345571960a7c5ce2cc561b9c6985e7c78480c8acefec041f931478bd858a97')
        self.assertEqual(b.S1_MAN, 's1-reuse-manifest.sha256')
        self.assertEqual(b.S1_SCHEMA, 'fams.s1.sources.v1')
        self.assertEqual(b.S1_OUT, {
            'sourceBytes': 13827592, 'archiveBytes': 15779840,
            'manifestSha256': 'daf47636c7aa954d319f4abdb7f693c080820eb0c848177c5cd73df974648f8b',
            'archiveSha256': 'd9eff413a1027665dd7a5c651f78326a3ed24af282f285414eb30d1fe622948e'})
        self.assertEqual(b.H_SCHEMA, 'fams.s1.history.sources.v1')
        self.assertEqual(b.H_PATCH, 'history-guard.patch')
        self.assertEqual(b.H['patchBytes'], 18604)
        self.assertEqual(b.H['patchSha'], '2726be8f52078258f5c03b8fa3b3553dcc93b3b618f79dd6a0b8f307e680beb6')
        self.assertEqual((b.H['prior'], b.H['files'], b.H['support']),
                         (626, 626, 22))
        self.assertEqual(b.H['sourceBytes'], 13835682)
        self.assertEqual(b.H['scope'], 'b0fb84720844ce6d80988375a78d54a3100f633d3a35f58acc42b6f64c71bcc6')
        self.assertEqual([row[0] for row in b.H['targets']],
                         ['backend/src/services/review/alipayTransitionAnalysis.ts',
                          'backend/src/services/review/alipayTransitionSource.ts',
                          'backend/src/services/review/r4PositionProjection.ts'])
        self.assertEqual(b.H['targets'][0][1:],
                         ('8d5b1a8a95374610805c1f64e974271f587cb50129d198c16a323efaad790ddb',
                          'f792859b2724feefd63d8bb34cef3f807a207bf7549f28a4b783bb3a3c5c580d'))
        self.assertEqual(b.H['targets'][1][1:],
                         ('7b71b05654464667de28506c9c54f1df1585d29f85889b19f3b9a7d0f6f9fb34',
                          'ab2322dd62cedb41ea4edefe8b11f356b8ad42028866544bf53cf6cf0386a9bc'))
        self.assertEqual(b.H['targets'][2][1:],
                         ('266384c7a01b2b85bfd62634e37c92beaabf7315c8094761073e565021d3bcc9',
                          'c8e8e5f520dac508c0919ce71a24616dccb3bec26b7c55aee6edf75d27d3cce0'))
        self.assertNotIn('manifestSha256', b.H)
        self.assertNotIn('archiveSha256', b.H)
        self.assertEqual(b.H_OUT, {
            'archiveBytes': 15790080,
            'manifestSha256': '79ed82fbf40eb32bd48b941ecdd1d1ef9c5f9498c2328204409d8dd6477ff4fa',
            'archiveSha256': '415671b990302c1d31c5cec7d2d8afef6a3244cfd0f69413ad1dcbdf8e11c696'})

    def test_out_pins(self):
        # 归档三钉最小负例：包长、清单摘要、包摘要各自偏离或缺项即拒绝，且闸门已接入归档路径。
        self.assertIn('h_out', b.build_history.__code__.co_names)
        good = dict(b.H_OUT)
        self.assertIs(b.h_out(good), good)
        for key, bad in (('archiveBytes', 15790081),
                         ('manifestSha256', '0' * 64),
                         ('archiveSha256', 'f' * 64)):
            self.refused(lambda: b.h_out(dict(good, **{key: bad})), 'out')
            self.refused(lambda: b.h_out({k: v for k, v in good.items()
                                          if k != key}), 'out')
        self.refused(lambda: b.h_out(dict(good, archiveBytes=True)), 'out')
        self.refused(lambda: b.h_out(list(good)), 'doc')


INPUTS = os.path.join(HERE, '..', 'regression', 'position', 's1-history')
PATCH_NAME = 'alipayTransitionAnalysis.patch'
MODULE_NAME = 'alipayTransitionSource.ts'


class S1Inputs(unittest.TestCase):
    # 原料读取只认固定相对位置；这里用单测临时目录模拟 release/ 与同级 regression 布局。

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        base = self.tmp.name
        self.release = os.path.join(base, 'release')
        self.hist = os.path.join(base, 'regression', 'position', 's1-history')
        os.makedirs(self.release)
        os.makedirs(self.hist)
        shutil.copy(os.path.join(HERE, 'bplus_sources.py'), self.release)
        self.patch = os.path.join(self.hist, PATCH_NAME)
        self.module = os.path.join(self.hist, MODULE_NAME)
        shutil.copy(os.path.join(INPUTS, PATCH_NAME), self.patch)
        shutil.copy(os.path.join(INPUTS, MODULE_NAME), self.module)
        self.mod = self.load()

    def load(self):
        spec = importlib.util.spec_from_file_location(
            'bplus_sources_sim',
            os.path.join(self.release, 'bplus_sources.py'))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        for entry in list(sys.path):
            if entry in (self.release, os.path.realpath(self.release)):
                sys.path.remove(entry)
        return mod

    def refused(self, fn, reason):
        with self.assertRaises(old.Refused) as ctx:
            fn()
        self.assertEqual(ctx.exception.args[0], reason)

    def test_inputs(self):
        patch, module = self.mod.s1_inputs()
        self.assertEqual(old._sha(patch), self.mod.S1['patchSha'])
        self.assertEqual(len(patch), self.mod.S1['patchBytes'])
        self.assertEqual(old._sha(module), self.mod.S1['moduleSha'])
        self.assertEqual(len(module), self.mod.S1['moduleBytes'])
        self.assertEqual(patch.count(b'diff --git '), 1)
        self.assertEqual(
            patch.count(b'+++ b/' + self.mod.S1['analysis'].encode()), 1)

    def test_missing(self):
        os.remove(self.patch)
        self.refused(self.mod.s1_inputs, 'missing')
        shutil.copy(os.path.join(INPUTS, PATCH_NAME), self.patch)
        os.remove(self.module)
        self.refused(self.mod.s1_inputs, 'missing')
        shutil.copy(os.path.join(INPUTS, MODULE_NAME), self.module)
        shutil.rmtree(self.hist)
        self.refused(self.mod.s1_inputs, 'missing')

    def test_wrong_file(self):
        with open(self.patch, 'rb') as handle:
            data = handle.read()
        with open(self.patch, 'wb') as handle:
            handle.write(data[:-1] + bytes([data[-1] ^ 1]))
        self.refused(self.mod.s1_inputs, 'sha')
        with open(self.patch, 'wb') as handle:
            handle.write(data[:-1])
        self.refused(self.mod.s1_inputs, 'bytes')
        shutil.copy(os.path.join(INPUTS, PATCH_NAME), self.patch)
        shutil.copy(self.patch, self.module)
        self.refused(self.mod.s1_inputs, 'bytes')
        shutil.copy(os.path.join(INPUTS, MODULE_NAME), self.module)
        with open(self.module, 'rb') as handle:
            data = handle.read()
        with open(self.module, 'wb') as handle:
            handle.write(data[:-1] + bytes([data[-1] ^ 1]))
        self.refused(self.mod.s1_inputs, 'sha')

    def test_path_substitution(self):
        real = os.path.join(INPUTS, PATCH_NAME)
        os.remove(self.patch)
        os.symlink(real, self.patch)
        self.refused(self.mod.s1_inputs, 'file')
        extra = os.path.join(self.tmp.name, 'extra')
        shutil.copy(real, extra)
        os.remove(self.patch)
        os.link(extra, self.patch)
        self.refused(self.mod.s1_inputs, 'file')
        os.remove(self.patch)
        shutil.copy(extra, self.patch)
        moved = os.path.join(self.tmp.name, 'moved-history')
        shutil.move(self.hist, moved)
        os.symlink(moved, self.hist)
        self.refused(self.mod.s1_inputs, 'path')


HIST_PATCH_NAME = 'history-guard.patch'


class HistoryInputs(unittest.TestCase):
    # 历史修订补丁只认固定相对位置；用单测临时目录模拟 release/ 与同级 regression 布局。

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        base = self.tmp.name
        self.release = os.path.join(base, 'release')
        self.hist = os.path.join(base, 'regression', 'position', 's1-history')
        os.makedirs(self.release)
        os.makedirs(self.hist)
        shutil.copy(os.path.join(HERE, 'bplus_sources.py'), self.release)
        self.patch = os.path.join(self.hist, HIST_PATCH_NAME)
        shutil.copy(os.path.join(INPUTS, HIST_PATCH_NAME), self.patch)
        self.mod = self.load()

    def load(self):
        spec = importlib.util.spec_from_file_location(
            'bplus_sources_hist',
            os.path.join(self.release, 'bplus_sources.py'))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        for entry in list(sys.path):
            if entry in (self.release, os.path.realpath(self.release)):
                sys.path.remove(entry)
        return mod

    def refused(self, fn, reason):
        with self.assertRaises(old.Refused) as ctx:
            fn()
        self.assertEqual(ctx.exception.args[0], reason)

    def test_patch(self):
        patch = self.mod.h_inputs()
        self.assertEqual(old._sha(patch), self.mod.H['patchSha'])
        self.assertEqual(len(patch), self.mod.H['patchBytes'])
        self.assertEqual(self.mod.h_gate(patch, self.mod.H),
                         tuple(row[0] for row in self.mod.H['targets']))

    def test_missing(self):
        os.remove(self.patch)
        self.refused(self.mod.h_inputs, 'missing')
        shutil.rmtree(self.hist)
        self.refused(self.mod.h_inputs, 'missing')

    def test_wrong_file(self):
        with open(self.patch, 'rb') as handle:
            data = handle.read()
        with open(self.patch, 'wb') as handle:
            handle.write(data[:-1] + bytes([data[-1] ^ 1]))
        self.refused(self.mod.h_inputs, 'sha')
        with open(self.patch, 'wb') as handle:
            handle.write(data[:-1])
        self.refused(self.mod.h_inputs, 'bytes')

    def test_path_substitution(self):
        real = os.path.join(INPUTS, HIST_PATCH_NAME)
        os.remove(self.patch)
        os.symlink(real, self.patch)
        self.refused(self.mod.h_inputs, 'file')
        extra = os.path.join(self.tmp.name, 'extra')
        shutil.copy(real, extra)
        os.remove(self.patch)
        os.link(extra, self.patch)
        self.refused(self.mod.h_inputs, 'file')


if __name__ == '__main__':
    unittest.main()
