import importlib.util, inspect, io, os, shutil, socket, sys, tempfile, unittest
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

    def test_prefixed_changes_only_candidate_sources(self):
        spec = dict(targets=[('a.ts', old._sha(b'old\n'), old._sha(b'new\n'))],
                    files=625, prior=625, support=0, scope=self.scope,
                    sourceBytes=sum(map(len, self.expected.values())))
        patch = PATCH.replace(b'/a.ts', b'/C/a.ts') + PATCH.replace(b'/a.ts', b'/R/a.ts')
        files = dict(self.files)
        self.assertEqual(b._apply_pinned_sources(files, spec, patch, prefixed=True), self.scope)
        self.assertEqual(files, self.expected)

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

    def test_prefixed_targets_rejected_before_scratch(self):
        for name in ('../escape', 'a/.git/x', 'a/*.ts', '/absolute'):
            spec = dict(self.spec, targets=[(name, '', '')])
            self.refused(lambda: b._apply_pinned_sources(self.files, spec, self.patch,
                                                         prefixed=True), 'name')
        self.files['C/' + self.names[0]] = b'other version'
        self.refused(lambda: b._apply_pinned_sources(self.files, self.spec, self.patch,
                                                     prefixed=True), 'preimage')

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
        self.assertEqual(b._mode(['--export-history']), ['--export-history'])
        for bad in (['--bundle'], ['--bundle-history', 'x'],
                    ['--BUNDLE-HISTORY'], ['--bundle-s1', '--bundle-history'],
                    ['x'], ['--bundle-history', '--bundle-history'],
                    ['--export'], ['--export-history', 'x'],
                    ['--EXPORT-HISTORY'], ['--export-history', '--export-history'],
                    ['--bundle-history', '--export-history'],
                    ['--export-history', '--bundle-s1'],
                    ['--export-history', '--bundle-history'],
                    ['--export-history', ''], ['']):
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
        self.assertEqual(b.H['patchBytes'], 21404)
        self.assertEqual(b.H['patchSha'], '26bd3447c80b64850bc590f36ee3978383d59234acb5d16f97eb8b7529de11f4')
        self.assertEqual((b.H['prior'], b.H['files'], b.H['support']),
                         (626, 626, 22))
        self.assertEqual(b.H['sourceBytes'], 13837370)
        self.assertEqual(b.H['scope'], '127726a3004ac7952adca5dece9017b62675344abd3db4fc4420492e103419e3')
        self.assertEqual([row[0] for row in b.H['targets']],
                         ['backend/src/services/review/alipayTransitionAnalysis.ts',
                          'backend/src/services/review/alipayTransitionSource.ts',
                          'backend/src/services/review/r4PositionProjection.ts'])
        self.assertEqual(b.H['targets'][0][1:],
                         ('8d5b1a8a95374610805c1f64e974271f587cb50129d198c16a323efaad790ddb',
                          'f792859b2724feefd63d8bb34cef3f807a207bf7549f28a4b783bb3a3c5c580d'))
        self.assertEqual(b.H['targets'][1][1:],
                         ('7b71b05654464667de28506c9c54f1df1585d29f85889b19f3b9a7d0f6f9fb34',
                          'a8a21f47dd642276c6ea10b042bd515a344f7a0dc74c00ad3cec5fbf196aba42'))
        self.assertEqual(b.H['targets'][2][1:],
                         ('266384c7a01b2b85bfd62634e37c92beaabf7315c8094761073e565021d3bcc9',
                          'b96522e3a291a6b8845a82e276a29c1043d0b9d3228efd2ebabce18c9439376f'))
        self.assertNotIn('manifestSha256', b.H)
        self.assertNotIn('archiveSha256', b.H)
        self.assertEqual(b.H_OUT, {
            'archiveBytes': 15790080,
            'manifestSha256': '51ecb8c2986c7980449608df56c36fdef9842ab45153bafbb429eb2e1199fb8f',
            'archiveSha256': '0063dc7893b7f2bd558477f030603fd40641eb42d9f68148ced187c0671018f1'})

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


class Export(unittest.TestCase):
    # 受控导出纯闸门：八字段摘要全核、原 tar 字节全核与 stdout 类型闸门；全部在任何写出
    # 之前完成，只用内存夹具，不动盘、不起进程、不调 git。

    def refused(self, fn, reason):
        with self.assertRaises(old.Refused) as ctx:
            fn()
        self.assertEqual(ctx.exception.args[0], reason)

    def good(self):
        return dict(b.H_EXPORT)

    def test_pins(self):
        self.assertEqual(sorted(b.H_EXPORT), ['archiveBytes', 'archiveSha256',
            'manifestSha256', 'schema', 'sourceBytes', 'sourceCount',
            'sourceSha256', 'supportCount'])
        self.assertEqual(b.H_EXPORT, {
            'schema': 'fams.s1.history.sources.v1',
            'sourceCount': 626,
            'supportCount': 22,
            'sourceBytes': 13837370,
            'sourceSha256': '127726a3004ac7952adca5dece9017b62675344abd3db4fc4420492e103419e3',
            'archiveBytes': 15790080,
            'manifestSha256': '51ecb8c2986c7980449608df56c36fdef9842ab45153bafbb429eb2e1199fb8f',
            'archiveSha256': '0063dc7893b7f2bd558477f030603fd40641eb42d9f68148ced187c0671018f1'})
        self.assertEqual(b.H_EXPORT['archiveBytes'], b.H_OUT['archiveBytes'])
        self.assertEqual(b.H_EXPORT['manifestSha256'], b.H_OUT['manifestSha256'])
        self.assertEqual(b.H_EXPORT['archiveSha256'], b.H_OUT['archiveSha256'])
        self.assertNotIn('manifestSha256', b.H)
        self.assertNotIn('archiveSha256', b.H)

    def test_summary(self):
        good = self.good()
        self.assertIs(b.h_export_summary(good), good)
        for key in sorted(good):
            self.refused(
                lambda: b.h_export_summary(dict(good, **{key: None})), 'out')
            self.refused(
                lambda: b.h_export_summary(
                    {k: v for k, v in good.items() if k != key}), 'out')
        self.refused(lambda: b.h_export_summary(dict(good, extra=1)), 'out')
        self.refused(lambda: b.h_export_summary(dict(good, sourceCount=True)),
                     'out')
        self.refused(lambda: b.h_export_summary(dict(good, sourceCount=626.0)),
                     'out')
        self.refused(lambda: b.h_export_summary(dict(good, archiveBytes='15790080')),
                     'out')
        self.refused(lambda: b.h_export_summary(list(good)), 'doc')
        self.refused(lambda: b.h_export_summary(None), 'doc')

    def test_bytes(self):
        # 长度先于摘要：短、长的内容一律按长度拒绝；长度对但内容不是原 tar 的按全 SHA 拒绝。
        self.refused(lambda: b.h_export_bytes(b''), 'bytes')
        self.refused(lambda: b.h_export_bytes(b'short'), 'bytes')
        self.refused(lambda: b.h_export_bytes(b'x' * 15790081), 'bytes')
        self.refused(lambda: b.h_export_bytes(b'\0' * 15790080), 'sha')
        self.refused(lambda: b.h_export_bytes(bytearray(b'x')), 'doc')
        self.refused(lambda: b.h_export_bytes('x'), 'doc')
        self.refused(lambda: b.h_export_bytes(None), 'doc')

    def test_target(self):
        # 只认非终端的匿名管道/FIFO 与本机 AF_UNIX SOCK_STREAM；普通文件、目录、字符设备、
        # 其他 socket 族、其他 socket 类型与坏 fd 一律不算。
        r, w = os.pipe()
        self.addCleanup(os.close, r)
        self.addCleanup(os.close, w)
        self.assertTrue(b._export_ok(r))
        self.assertTrue(b._export_ok(w))
        left, right = socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM)
        self.addCleanup(left.close)
        self.addCleanup(right.close)
        self.assertTrue(b._export_ok(left.fileno()))
        self.assertTrue(b._export_ok(right.fileno()))
        self.assertEqual(b._sock_kind(left.fileno()),
                         (socket.AF_UNIX, socket.SOCK_STREAM))
        # AF_UNIX + DGRAM 仍用 socketpair；Linux CPython 的 AF_INET socketpair 报 errno 95
        # （不支持），改用各一枚未绑定 socket，不 bind、不 connect、不跳过。
        pair = socket.socketpair(socket.AF_UNIX, socket.SOCK_DGRAM)
        self.addCleanup(pair[0].close)
        self.addCleanup(pair[1].close)
        self.assertFalse(b._export_ok(pair[0].fileno()))
        self.assertFalse(b._export_ok(pair[1].fileno()))
        for fam, kind in ((socket.AF_INET, socket.SOCK_STREAM),
                          (socket.AF_INET, socket.SOCK_DGRAM)):
            loose = socket.socket(fam, kind)
            self.addCleanup(loose.close)
            self.assertFalse(b._export_ok(loose.fileno()))
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'plain')
            fd = os.open(path, os.O_WRONLY | os.O_CREAT, 0o600)
            self.addCleanup(os.close, fd)
            self.assertFalse(b._export_ok(fd))
            self.assertIsNone(b._sock_kind(fd))
            dirfd = os.open(tmp, os.O_RDONLY)
            self.addCleanup(os.close, dirfd)
            self.assertFalse(b._export_ok(dirfd))
        nul = os.open(os.devnull, os.O_WRONLY)
        self.addCleanup(os.close, nul)
        self.assertFalse(b._export_ok(nul))
        self.assertFalse(b._export_ok(-1))
        # 判别只用副本：原 fd 必须仍然可用。
        self.assertTrue(b._export_ok(r))
        self.assertTrue(b._export_ok(left.fileno()))

    def test_fds(self):
        # 逐 fd 全通过才算放行；目的 fd 缺失或不合约即整体拒绝（fail closed）。
        r, w = os.pipe()
        self.addCleanup(os.close, r)
        self.addCleanup(os.close, w)
        self.assertTrue(b._export_fds_ok((r, w)))
        self.assertFalse(b._export_fds_ok((r, -1)))
        self.assertFalse(b._export_fds_ok(()))
        probe = os.open(os.devnull, os.O_RDONLY)
        os.close(probe)
        self.assertFalse(b._export_ok(probe))
        self.assertFalse(b._export_fds_ok((r, probe)))
        with tempfile.TemporaryDirectory() as tmp:
            fd = os.open(os.path.join(tmp, 'plain'),
                         os.O_WRONLY | os.O_CREAT, 0o600)
            self.addCleanup(os.close, fd)
            self.assertFalse(b._export_fds_ok((r, fd)))

    def test_refusal(self):
        # argv 含 --export-history 的任何异常只向 stderr 写固定拒绝，二进制 stdout 留空；
        # 其他旧模式保持原样向 stdout 写 B107_BUNDLE_REFUSED。
        saved = (sys.argv, sys.stdout, sys.stderr)
        try:
            for argv in (['bplus_sources.py', '--export-history'],
                         ['bplus_sources.py', '--export-history', 'x'],
                         ['bplus_sources.py', '--bundle-history',
                          '--export-history'],
                         ['x', '--export-history']):
                out, err = io.StringIO(), io.StringIO()
                sys.argv, sys.stdout, sys.stderr = argv, out, err
                b._refused_output()
                self.assertEqual(out.getvalue(), '')
                self.assertEqual(err.getvalue(), 'B107_EXPORT_REFUSED')
            for argv in (['bplus_sources.py'],
                         ['bplus_sources.py', '--bundle-s1'],
                         ['bplus_sources.py', '--bundle-history']):
                out, err = io.StringIO(), io.StringIO()
                sys.argv, sys.stdout, sys.stderr = argv, out, err
                b._refused_output()
                self.assertEqual(out.getvalue(), 'B107_BUNDLE_REFUSED')
                self.assertEqual(err.getvalue(), '')
        finally:
            sys.argv, sys.stdout, sys.stderr = saved

    def test_order(self):
        # 静态顺序：目标闸门先于复建，八字段与字节全核都先于第一次 os.write。
        src = inspect.getsource(b.export_history)
        self.assertLess(src.index('_export_target()'),
                        src.index('build_history('))
        self.assertLess(src.index('h_export_summary('), src.index('os.write('))
        self.assertLess(src.index('h_export_bytes('), src.index('os.write('))
        self.assertIn('export_history', b.main.__code__.co_names)
        self.assertNotIn('export_history', b.build_history.__code__.co_names)
        # 目标闸门同时检本进程 fd1 与父进程交来的真实目的 fd3，缺 fd3 即 fail closed。
        self.assertIn('_export_fds_ok((1, 3))', inspect.getsource(b._export_target))
        self.assertIn('_export_target()', src)
        src_ref = inspect.getsource(b._refused_output)
        self.assertIn("sys.stderr.write('B107_EXPORT_REFUSED')", src_ref)
        self.assertLess(src_ref.index("'--export-history' in sys.argv"),
                        src_ref.index("sys.stdout.write('B107_BUNDLE_REFUSED')"))


if __name__ == '__main__':
    unittest.main()
