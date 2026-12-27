"""Synthetic self-test for planner_support: no real inputs, no real work root.

Every case builds a tiny sealed root (three volumes, bundle.json, two increments)
inside this directory, injects a stand-in for source-kit.py and pins the module
constants to the synthetic identity, so no real material is read or written.
"""
import hashlib
import io
import json
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import planner_support as ps


def sha(data):
    return hashlib.sha256(data).hexdigest()


def tar_bytes(entries, mode="w"):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode=mode) as archive:
        for name, data in entries:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o400
            archive.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


KIT_FILES = [("build/a.js", b"kit-a"), ("build/b.js", b"kit-b")]
ROLLBACK_FILES = {"ledger.json": b"ledger", "N/x.js": b"n-x", "delta/y.js": b"delta-y"}
VOLUMES = {
    "C": [("c/one.js", b"c-one"), ("c/two.js", b"c-two")],
    "ui6": [("ui/one.js", b"ui-one")],
    "N": [("n/one.js", b"n-one")],
}
ORIGINALS = {"orig/one.bin": b"orig-one", "orig/dup.bin": b"orig-one", "orig/two.bin": b"orig-two"}
ROWS = [
    (sha(b"kit-a"), "src/kit-a.js"),
    (sha(b"kit-b"), "src/kit-b.js"),
    (sha(b"ledger"), "ledger.json"),
    (sha(b"n-x"), "N/x.js"),
    (sha(b"delta-y"), "delta/y.js"),
    (sha(b"c-one"), "C/one.js"),
    (sha(b"c-two"), "C/two.js"),
    (sha(b"ui-one"), "ui/one.js"),
    (sha(b"n-one"), "n/one.js"),
    (sha(b"orig-one"), "orig/one.bin"),
    (sha(b"orig-one"), "orig/dup.bin"),
    (sha(b"orig-two"), "orig/two.bin"),
]
INDEX = "".join(digest + "  " + name + "\n" for digest, name in ROWS).encode()


def contents():
    table = {}
    for entries in [KIT_FILES] + list(VOLUMES.values()):
        for _, data in entries:
            table[sha(data)] = data
    for data in list(ROLLBACK_FILES.values()) + list(ORIGINALS.values()):
        table[sha(data)] = data
    return table


ALL = contents()
REMAINDER = {sha(b"orig-one"): ["orig/one.bin", "orig/dup.bin"], sha(b"orig-two"): ["orig/two.bin"]}
REMAIN_SORTED = sorted((name, digest) for digest, names in REMAINDER.items() for name in names)
LISTING = "".join(digest + "  " + name + "\n" for name, digest in REMAIN_SORTED)


def make_kit():
    def unpack_delta(path, limit):
        data = Path(path).read_bytes()
        assert len(data) <= limit * 1024
        return sha(data), io.BytesIO(data)

    def assemble(payload, stream, capture=False):
        stream.read()
        return tar_bytes(KIT_FILES), b"", 0

    def original_and_rollback(payload, raw, extra):
        extra.read()
        return dict(ROLLBACK_FILES)

    return {"unpack_delta": unpack_delta, "assemble": assemble,
            "original_and_rollback": original_and_rollback}


class Base(unittest.TestCase):
    def build_root(self, with_originals, mutate=None):
        root = Path(tempfile.mkdtemp(dir=self.tmp.name))
        (root / ps.PAYLOAD_REL).mkdir(parents=True, exist_ok=True)
        (root / Path(ps.BUNDLE_REL).parent).mkdir(parents=True, exist_ok=True)
        (root / ps.DELTA_REL).mkdir(parents=True)
        components = []
        for name, entries in VOLUMES.items():
            data = tar_bytes(entries, mode="w:xz")
            (root / ps.PAYLOAD_REL / (name + ".tar.xz")).write_bytes(data)
            components.append({"component": name, "archive": "payload/" + name + ".tar.xz",
                               "bytes": len(data), "sha256": sha(data)})
        components.append({"component": "other", "archive": "payload/other.tar.xz",
                           "bytes": 1, "sha256": "0" * 64})
        manifest = json.dumps({"components": components}).encode()
        (root / ps.BUNDLE_REL).write_bytes(manifest)
        (root / ps.DELTA_REL / ps.SOURCE_DELTA_NAME).write_bytes(b"source-delta")
        (root / ps.DELTA_REL / ps.ROLLBACK_DELTA_NAME).write_bytes(b"rollback-delta")
        if with_originals:
            for name, data in ORIGINALS.items():
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)
        if mutate:
            mutate(root)
        return root, manifest

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=str(HERE))
        self.addCleanup(self.tmp.cleanup)
        self.full, manifest = self.build_root(True)
        self.sealed, _ = self.build_root(False)
        self.manifest = manifest
        self.index = INDEX
        pins = {
            "INDEX_BYTES": len(INDEX),
            "INDEX_SHA": sha(INDEX),
            "INDEX_LINES": len(ROWS),
            "TOTAL_BYTES": sum(len(ALL[digest]) for digest, _ in ROWS),
            "REMAINDER_PATHS": len(REMAIN_SORTED),
            "REMAINDER_DIGESTS": len(REMAINDER),
            "REMAINDER_LISTING_SHA": sha(LISTING.encode()),
            "REMAINDER_BYTES": sum(len(ALL[d]) for d in REMAINDER),
            "BUNDLE_SHA": sha(manifest),
            "SOURCE_DELTA_SHA": sha(b"source-delta"),
            "ROLLBACK_DELTA_SHA": sha(b"rollback-delta"),
            "VOLUME_NAMES": ("C", "ui6", "N"),
        }
        for name, value in pins.items():
            original = getattr(ps, name)
            setattr(ps, name, value)
            self.addCleanup(setattr, ps, name, original)
        kit = make_kit()
        patcher = mock.patch.object(ps, "_load_kit", lambda: kit)
        patcher.start()
        self.addCleanup(patcher.stop)

    def parse_loose(self, index, lines=None):
        """Parse a mutated index with its own size and digest pinned."""
        with mock.patch.object(ps, "INDEX_BYTES", len(index)), \
                mock.patch.object(ps, "INDEX_SHA", sha(index)), \
                mock.patch.object(ps, "INDEX_LINES", lines if lines is not None else index.count(b"\n")):
            return ps._parse_index(index)


class RoundTrip(Base):
    def test_pack_then_restore(self):
        blob = ps.pack(self.full, self.index)
        self.assertEqual(blob, ps.pack(self.full, self.index), "pack must be deterministic")
        self.assertEqual(blob[ps.HEADER.size:ps.HEADER.size + len(self.index)], self.index)
        files = ps.restore(self.sealed, blob)
        self.assertEqual(list(files), [name for _, name in ROWS], "index order must be preserved")
        self.assertEqual(files, {name: ALL[digest] for digest, name in ROWS})
        self.assertEqual(sum(len(data) for data in files.values()), ps.TOTAL_BYTES)

    def test_restore_writes_nothing(self):
        blob = ps.pack(self.full, self.index)
        before = sorted(str(path.relative_to(self.sealed)) for path in self.sealed.rglob("*"))
        ps.restore(self.sealed, blob)
        after = sorted(str(path.relative_to(self.sealed)) for path in self.sealed.rglob("*"))
        self.assertEqual(before, after)

    def test_pack_needs_the_original_root(self):
        with self.assertRaises(ValueError):
            ps.pack(self.sealed, self.index)


class IndexRules(Base):
    def test_pinned_index_identity(self):
        self.assertEqual(ps._parse_index(self.index), ROWS)
        with self.assertRaises(ValueError):
            ps._parse_index(self.index + b"\n")
        with self.assertRaises(ValueError):
            ps._parse_index(self.index[:-1])
        drifted = bytearray(self.index)
        drifted[0] = ord("0") if drifted[0] != ord("0") else ord("1")
        with self.assertRaises(ValueError):
            ps._parse_index(bytes(drifted))

    def test_format_rules(self):
        digest, name = ROWS[0]
        line = digest + "  " + name
        cases = [
            line.replace("  ", " ") + "\n",
            digest.upper() + "  " + name + "\n",
            digest + "  " + name + "\r\n",
            digest + "  " + name,
            digest + "   " + name + "\n",
            digest + "  \n",
            digest + "  /abs/" + name + "\n",
            digest + "  a/../" + name + "\n",
            digest + "  ./" + name + "\n",
            digest + "  " + name + "/\n",
            digest + "  " + name + "\n" + digest + "  " + name + "\n",
            (digest + "  " + name + "\n").encode() + b"\xff\n",
        ]
        for case in cases:
            data = case if isinstance(case, bytes) else case.encode()
            with self.assertRaises(ValueError, msg=repr(case)):
                self.parse_loose(data)
        # A short line and a wrong line count are rejected as well.
        with self.assertRaises(ValueError):
            self.parse_loose((digest + "\n").encode())
        with self.assertRaises(ValueError):
            self.parse_loose(self.index, lines=len(ROWS) + 1)


class SealedInputs(Base):
    def test_manifest_and_volume_drift(self):
        def bad_manifest(root):
            (root / ps.BUNDLE_REL).write_bytes(b"{}")

        def bad_volume(root):
            path = root / ps.PAYLOAD_REL / "C.tar.xz"
            path.write_bytes(path.read_bytes() + b"x")

        def missing_volume(root):
            (root / ps.PAYLOAD_REL / "N.tar.xz").unlink()

        def linked_volume(root):
            path = root / ps.PAYLOAD_REL / "C.tar.xz"
            real = root / ps.PAYLOAD_REL / "real.bin"
            real.write_bytes(path.read_bytes())
            path.unlink()
            path.symlink_to(real)

        def bad_delta(root):
            (root / ps.DELTA_REL / ps.ROLLBACK_DELTA_NAME).write_bytes(b"other")

        blob = ps.pack(self.full, self.index)
        for mutate in (bad_manifest, bad_volume, missing_volume, linked_volume, bad_delta):
            root, _ = self.build_root(False, mutate)
            with self.assertRaises(ValueError, msg=mutate.__name__):
                ps.restore(root, blob)

    def test_remainder_identity_is_enforced(self):
        blob = ps.pack(self.full, self.index)
        for name, value in [("REMAINDER_PATHS", ps.REMAINDER_PATHS + 1),
                            ("REMAINDER_DIGESTS", ps.REMAINDER_DIGESTS + 1),
                            ("REMAINDER_LISTING_SHA", "0" * 64),
                            ("REMAINDER_BYTES", ps.REMAINDER_BYTES + 1)]:
            with mock.patch.object(ps, name, value):
                with self.assertRaises(ValueError, msg=name):
                    ps.restore(self.sealed, blob)
                with self.assertRaises(ValueError, msg=name):
                    ps.pack(self.full, self.index)

    def test_non_canonical_root(self):
        link = Path(self.tmp.name) / "link"
        link.symlink_to(self.sealed)
        blob = ps.pack(self.full, self.index)
        with self.assertRaises(ValueError):
            ps.restore(link, blob)


class OriginalRoot(Base):
    def test_supplement_drift(self):
        def bad_original(root):
            (root / "orig/one.bin").write_bytes(b"tampered")

        def linked_original(root):
            path = root / "orig/two.bin"
            real = root / "orig/real.bin"
            real.write_bytes(path.read_bytes())
            path.unlink()
            path.symlink_to(real)

        for mutate in (bad_original, linked_original):
            root, _ = self.build_root(True, mutate)
            with self.assertRaises(ValueError, msg=mutate.__name__):
                ps.pack(root, self.index)


class BlobRules(Base):
    def setUp(self):
        super().setUp()
        self.blob = ps.pack(self.full, self.index)

    def test_wrong_truncated_polluted_and_trailing(self):
        magic = bytearray(self.blob)
        magic[0] = ord("X")
        polluted = bytearray(self.blob)
        polluted[-1] ^= 0x01
        for label, blob in [("magic", bytes(magic)), ("truncated", self.blob[:-1]),
                            ("trailing", self.blob + b"x"), ("polluted", bytes(polluted)),
                            ("empty", b""), ("type", self.blob.decode("latin-1"))]:
            with self.assertRaises(ValueError, msg=label):
                ps.restore(self.sealed, blob)

    def test_wrong_supplement_set(self):
        index, supplements = ps._decode(self.blob)
        swapped = ps._encode(index, list(reversed(supplements)))
        fewer = ps._encode(index, supplements[:-1])
        short = ps._encode(index, [(digest, data[:-1]) for digest, data in supplements])
        for label, blob in [("order", swapped), ("count", fewer), ("bytes", short)]:
            with self.assertRaises(ValueError, msg=label):
                ps.restore(self.sealed, blob)


if __name__ == "__main__":
    unittest.main()
