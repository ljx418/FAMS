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


if __name__ == '__main__':
    unittest.main()
