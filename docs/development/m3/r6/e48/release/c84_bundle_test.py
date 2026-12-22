# c84_bundle_test.py: P36：只用最小仿制数据测内部 helper 的拒绝路径；不覆盖主合同，不是正式成功。
import io
import os
import sys
import tarfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import c84_bundle as b


def _tar(members):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode='w:', format=tarfile.GNU_FORMAT) as tar:
        for name, data, kind in members:
            info = tarfile.TarInfo(name)
            info.mtime = 0
            info.mode = 0o400
            if kind == 'link':
                info.type = tarfile.SYMTYPE
                info.linkname = 'x'
                tar.addfile(info)
            elif kind == 'dir':
                info.type = tarfile.DIRTYPE
                tar.addfile(info)
            else:
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


class Rejections(unittest.TestCase):
    def test_paths(self):
        for name in ['', '/abs', 'a\nb', 'x\ty', 'C:/test', 'a' + b.BS + 'b', './x', 'a/../b', 'a//b', 'a/', '.', '..', 3]:
            self.assertFalse(b._safe_name(name))

    def test_members(self):
        cases = [
            [('C/a.c', b'x', 'file'), ('C/../a.c', b'y', 'file')],
            [('C/a.c', b'x', 'file'), ('C/a.c', b'y', 'file')],
            [('C/a.c', b'x', 'link')],
            [('C/a.c', b'x', 'dir')],
        ]
        for members in cases:
            tar = tarfile.open(fileobj=io.BytesIO(_tar(members)), mode='r:')
            with tar:
                with self.assertRaises(b.Refused):
                    b._collect(tar)

    def test_payload(self):
        blobs = [
            b'{"a":"eA==","a":"eQ=="}',
            b'{"a":"eA=="} ',
            b'{"a":"eA=="}' + b.LF.encode() + b.LF.encode(),
            b'{"a":"eA=="}x',
            b'{"a":"not base64"}',
            b'{"a":"eA"}',
            b'{"a":"eB=="}',
            b'{"a":1}',
            b'[]',
            b'',
            b'x' * (b.LIMIT + 1),
        ]
        for blob in blobs:
            with self.assertRaises(b.Refused):
                b._parse_payload(blob)

    def test_apply(self):
        files = {'C/%d.c' % i: b'o%d' % i for i in range(7)}
        sources = sorted(files)
        base = {'C/%d.c' % i: b'n%d' % i for i in range(7)}
        for repl in [{}, ['x'], dict(base, **{'C/0.c': files['C/0.c']})]:
            with self.assertRaises(b.Refused):
                b._apply(dict(files), sources, repl)
        unknown = dict(base)
        del unknown['C/0.c']
        unknown['C/z.c'] = b'z'
        with self.assertRaises(b.Refused):
            b._apply(dict(files), sources, unknown)
        text = dict(base)
        text['C/0.c'] = 'n0'
        with self.assertRaises(b.Refused):
            b._apply(dict(files), sources, text)

    def test_reviewed_manifest(self):
        entries = {'C/a': b'x', 'support': b'y'}
        listing = ''.join(b._line(b._sha(v), k) for k, v in entries.items()).encode()
        output = b._write({**entries, b.MAN: listing})
        b._audit(output, entries, listing)
        with self.assertRaises(b.Refused):
            b._audit(b._write({**entries, b.MAN: b'stale'}), entries, b'stale')
        with self.assertRaises(b.Refused):
            b._audit(_tar([('C/a', b'x', 'file'), ('support', b'y', 'file'),
                           (b.MAN, listing, 'file')]), entries, listing)

    def test_audit(self):
        entries = {'C/a.c': b'x', 's.json': b'{}'}
        manifest = b'sha'
        tampered = [
            _tar([('C/a.c', b'y', 'file'), ('s.json', b'{}', 'file'), (b.MAN, manifest, 'file')]),
            _tar([('C/a.c', b'x', 'file'), (b.MAN, manifest, 'file')]),
            _tar([('C/a.c', b'x', 'file'), ('s.json', b'{}', 'file'), (b.MAN, b'other', 'file')]),
        ]
        for out in tampered:
            with self.assertRaises(b.Refused):
                b._audit(out, entries, manifest)
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode='w:', format=tarfile.GNU_FORMAT) as tar:
            info = tarfile.TarInfo('C/a.c')
            info.size = 1
            info.mtime = 5
            info.mode = 0o644
            tar.addfile(info, io.BytesIO(b'x'))
        with self.assertRaises(b.Refused):
            b._audit(buf.getvalue(), entries, manifest)

    def test_build_input(self):
        with self.assertRaises(b.Refused):
            b.build(b'', {})
        with self.assertRaises(b.Refused):
            b.build(b'x' * 16, {'C/a.c': b'y'})


if __name__ == '__main__':
    unittest.main()
