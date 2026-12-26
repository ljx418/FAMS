import os, sys, unittest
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


if __name__ == '__main__':
    unittest.main()
