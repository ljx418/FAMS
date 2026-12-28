"""Synthetic self-test for history_delivery: no real inputs, no real work root.

Every case builds a tiny sealed root (seven volumes, bundle.json, two increments) and
a tiny pair of tables inside this directory, injects a stand-in for source-kit.py and
pins both modules to the synthetic identity, so no real material is read or written.
These cases are not acceptance: the real 40 materials are checked by the coordinator.
"""
import json
import lzma
import os
import stat
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import planner_support as ps
import planner_support_test as pst
import history_delivery as hd

VOLUMES = dict(pst.VOLUMES)
VOLUMES["frozen"] = [("frozen/one.js", b"frozen-one")]
VOLUMES["candidate"] = [("candidate/one.js", b"candidate-one")]
VOLUMES["entries"] = [("entries/one.js", b"entries-one")]
VOLUMES["overlay"] = [("overlay/one.js", b"overlay-one")]
EXTRA = ps.DELTA_REL + "/source-61/note.txt"
TABLE_A = [ps.BUNDLE_REL, ps.PAYLOAD_REL + "/C.tar.xz", ps.PAYLOAD_REL + "/ui6.tar.xz",
           ps.DELTA_REL + "/" + ps.SOURCE_DELTA_NAME]
TABLE_B = [ps.BUNDLE_REL, ps.PAYLOAD_REL + "/C.tar.xz",
           ps.DELTA_REL + "/" + ps.ROLLBACK_DELTA_NAME, EXTRA]


def listing(rows):
    return "".join(rows[name] + "  " + name + "\n" for name in sorted(rows))


class Base(unittest.TestCase):
    def build_root(self, with_originals, mutate=None):
        root = Path(tempfile.mkdtemp(dir=self.tmp.name))
        (root / ps.PAYLOAD_REL).mkdir(parents=True, exist_ok=True)
        (root / Path(ps.BUNDLE_REL).parent).mkdir(parents=True, exist_ok=True)
        (root / ps.DELTA_REL).mkdir(parents=True)
        components = []
        for name, entries in VOLUMES.items():
            data = pst.tar_bytes(entries, mode="w:xz")
            (root / ps.PAYLOAD_REL / (name + ".tar.xz")).write_bytes(data)
            components.append({"component": name, "archive": "payload/" + name + ".tar.xz",
                               "bytes": len(data), "sha256": pst.sha(data)})
        manifest = json.dumps({"components": components}).encode()
        (root / ps.BUNDLE_REL).write_bytes(manifest)
        (root / ps.DELTA_REL / ps.SOURCE_DELTA_NAME).write_bytes(b"source-delta")
        (root / ps.DELTA_REL / ps.ROLLBACK_DELTA_NAME).write_bytes(b"rollback-delta")
        (root / EXTRA).parent.mkdir(parents=True, exist_ok=True)
        (root / EXTRA).write_bytes(b"note")
        if with_originals:
            for name, data in pst.ORIGINALS.items():
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)
        if mutate:
            mutate(root)
        return root, manifest

    def rows(self, rels):
        return [(pst.sha((self.full / rel).read_bytes()), rel) for rel in rels]

    def build_tables(self, rows_a=None, rows_b=None, raw_a=None, raw_b=None):
        home = Path(tempfile.mkdtemp(dir=self.tmp.name))
        (home / "bplus").mkdir()
        for label, rels, rows, raw in ((hd.TABLES[0], TABLE_A, rows_a, raw_a),
                                       (hd.TABLES[1], TABLE_B, rows_b, raw_b)):
            if raw is None:
                if rows is None:
                    rows = self.rows(rels)
                raw = "".join(d + "  " + r + "\n" for d, r in rows).encode()
            (home / label).write_bytes(raw)
        return home

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=str(HERE))
        self.addCleanup(self.tmp.cleanup)
        self.full, manifest = self.build_root(True)
        self.sealed, _ = self.build_root(False)
        self.manifest = manifest
        self.home = self.build_tables()
        table_rows = {rel: pst.sha((self.full / rel).read_bytes())
                      for rel in set(TABLE_A) | set(TABLE_B)}
        base_rows = dict(table_rows)
        for item in json.loads(manifest)["components"]:
            if item["component"] in hd.BASE_VOLUMES:
                base_rows[ps.PAYLOAD_REL + "/" + item["component"] + ".tar.xz"] = item["sha256"]
        base_bytes = sum(len((self.full / rel).read_bytes()) for rel in base_rows)
        ps_pins = {
            "INDEX_BYTES": len(pst.INDEX),
            "INDEX_SHA": pst.sha(pst.INDEX),
            "INDEX_LINES": len(pst.ROWS),
            "TOTAL_BYTES": sum(len(pst.ALL[d]) for d, _ in pst.ROWS),
            "REMAINDER_PATHS": len(pst.REMAIN_SORTED),
            "REMAINDER_DIGESTS": len(pst.REMAINDER),
            "REMAINDER_LISTING_SHA": pst.sha(pst.LISTING.encode()),
            "REMAINDER_BYTES": sum(len(pst.ALL[d]) for d in pst.REMAINDER),
            "BUNDLE_SHA": pst.sha(manifest),
            "SOURCE_DELTA_SHA": pst.sha(b"source-delta"),
            "ROLLBACK_DELTA_SHA": pst.sha(b"rollback-delta"),
            "VOLUME_NAMES": tuple(VOLUMES),
        }
        hd_pins = {
            "HERE": self.home,
            "TABLE_LINES": len(TABLE_A),
            "TABLE_ROWS": len(table_rows),
            "TABLE_LISTING_SHA": pst.sha(listing(table_rows).encode()),
            "BASE_ROWS": len(base_rows),
            "BASE_LISTING_SHA": pst.sha(listing(base_rows).encode()),
            "BASE_BYTES": base_bytes,
        }
        for module, pins in ((ps, ps_pins), (hd, hd_pins)):
            for name, value in pins.items():
                original = getattr(module, name)
                setattr(module, name, value)
                self.addCleanup(setattr, module, name, original)
        patcher = mock.patch.object(ps, "_load_kit", lambda: pst.make_kit())
        patcher.start()
        self.addCleanup(patcher.stop)
        self.blob = ps.pack(self.full, pst.INDEX)
        self.source = b"pinned-source-tar"
        self.changes = b'{"one":1}\n'
        objects = {}
        for name, data in (("source.tar.xz", self.source),
                           ("planner-support.xz", self.blob),
                           ("changes.json.xz", self.changes)):
            packed = lzma.compress(data, preset=hd.XZ_PRESET)
            objects[name] = (len(data), pst.sha(data), len(packed), pst.sha(packed))
        original = hd.OBJECTS
        hd.OBJECTS = objects
        self.addCleanup(setattr, hd, "OBJECTS", original)
        self.objects = hd.pack_delivery(self.full, self.source, pst.INDEX, self.changes)


class RoundTrip(Base):
    def test_pack_then_receive(self):
        self.assertEqual(sorted(self.objects), sorted(hd.OBJECTS))
        for name, data in (("source.tar.xz", self.source),
                           ("planner-support.xz", self.blob),
                           ("changes.json.xz", self.changes)):
            self.assertEqual(self.objects[name], lzma.compress(data, preset=hd.XZ_PRESET))
        source, files, changes = hd.receive_delivery(self.sealed, self.objects)
        self.assertEqual(source, self.source)
        self.assertEqual(changes, self.changes)
        self.assertEqual(list(files), [name for _, name in pst.ROWS])
        self.assertEqual(files, {name: pst.ALL[d] for d, name in pst.ROWS})

    def test_deterministic(self):
        again = hd.pack_delivery(self.full, self.source, pst.INDEX, self.changes)
        self.assertEqual(self.objects, again)

    def test_receive_writes_nothing(self):
        before = sorted(str(p.relative_to(self.sealed)) for p in self.sealed.rglob("*"))
        hd.receive_delivery(self.sealed, self.objects)
        after = sorted(str(p.relative_to(self.sealed)) for p in self.sealed.rglob("*"))
        self.assertEqual(before, after)

    def test_pack_needs_the_original_root(self):
        with self.assertRaises(ValueError):
            hd.pack_delivery(self.sealed, self.source, pst.INDEX, self.changes)


class ObjectRules(Base):
    def test_set_and_names(self):
        missing = {k: v for k, v in self.objects.items() if k != "changes.json.xz"}
        renamed = {**self.objects, "source.tar": self.objects["source.tar.xz"]}
        for bad in ({}, missing, dict(self.objects, extra=b"x"), renamed):
            with self.assertRaises(ValueError):
                hd.receive_delivery(self.sealed, bad)

    def test_type(self):
        good = self.objects["changes.json.xz"]
        for bad in (good.decode("latin-1"), bytearray(good), memoryview(good), None, 1):
            with self.assertRaises(ValueError):
                hd.receive_delivery(self.sealed, dict(self.objects, **{"changes.json.xz": bad}))

    def test_tampered_and_glued(self):
        good = self.objects["source.tar.xz"]
        polluted = bytearray(good)
        polluted[-1] ^= 0x01
        cases = [("polluted", bytes(polluted)),
                 ("truncated", good[:-1]),
                 ("glued", good + self.objects["changes.json.xz"]),
                 ("short", b"x"),
                 ("empty", b"")]
        for label, data in cases:
            with self.assertRaises(ValueError, msg=label):
                hd.receive_delivery(self.sealed, dict(self.objects, **{"source.tar.xz": data}))

    def test_glued_stream(self):
        # 压缩钉放宽到接受粘连件时，解压器仍须因尾随数据拒绝，不还原任何内容。
        name = "source.tar.xz"
        glued = self.objects[name] + self.objects["changes.json.xz"]
        plain_bytes, plain_sha, _, _ = hd.OBJECTS[name]
        with mock.patch.dict(hd.OBJECTS,
                               {name: (plain_bytes, plain_sha, len(glued), pst.sha(glued))}):
            with self.assertRaises(ValueError):
                hd.receive_delivery(self.sealed, dict(self.objects, **{name: glued}))

    def test_plain_identity(self):
        # 压缩钉不动、只改原文钉：解压通过后必须因原文复核失败而拒绝。
        name = "changes.json.xz"
        plain_bytes, plain_sha, packed_bytes, packed_sha = hd.OBJECTS[name]
        for bad in ((plain_bytes + 1, plain_sha, packed_bytes, packed_sha),
                    (plain_bytes, "0" * 64, packed_bytes, packed_sha)):
            with mock.patch.dict(hd.OBJECTS, {name: bad}):
                with self.assertRaises(ValueError):
                    hd.receive_delivery(self.sealed, self.objects)


class BaseRules(Base):
    def test_base_drift(self):
        def bad_volume(root):
            path = root / ps.PAYLOAD_REL / "C.tar.xz"
            path.write_bytes(path.read_bytes() + b"x")

        def linked_volume(root):
            path = root / ps.PAYLOAD_REL / "C.tar.xz"
            real = root / ps.PAYLOAD_REL / "real.bin"
            real.write_bytes(path.read_bytes())
            path.unlink()
            path.symlink_to(real)

        def missing_base(root):
            (root / EXTRA).unlink()

        for mutate in (bad_volume, linked_volume, missing_base):
            root, _ = self.build_root(False, mutate)
            with self.assertRaises(ValueError, msg=mutate.__name__):
                hd.receive_delivery(root, self.objects)

    def test_listing_pins(self):
        for name, value in (("TABLE_LISTING_SHA", "0" * 64),
                            ("BASE_LISTING_SHA", "0" * 64),
                            ("TABLE_ROWS", hd.TABLE_ROWS + 1),
                            ("BASE_ROWS", hd.BASE_ROWS + 1),
                            ("BASE_BYTES", hd.BASE_BYTES + 1),
                            ("TABLE_LINES", hd.TABLE_LINES + 1)):
            with mock.patch.object(hd, name, value):
                with self.assertRaises(ValueError, msg=name):
                    hd.receive_delivery(self.sealed, self.objects)

    def test_non_canonical_root(self):
        link = Path(self.tmp.name) / "link"
        link.symlink_to(self.sealed)
        with self.assertRaises(ValueError):
            hd.receive_delivery(link, self.objects)


class TableRules(Base):
    def test_conflict(self):
        rows_b = self.rows(TABLE_B)
        rows_b[0] = ("0" * 64, rows_b[0][1])
        with mock.patch.object(hd, "HERE", self.build_tables(rows_b=rows_b)):
            with self.assertRaises(ValueError):
                hd.receive_delivery(self.sealed, self.objects)

    def test_shape(self):
        rows_a = self.rows(TABLE_A)
        rows_b = self.rows(TABLE_B)
        digest, rel = rows_a[0]
        tail = rows_a[1:]
        cases = [("lines", rows_a[:-1]),
                 ("duplicate", rows_a[:3] + [rows_a[0]]),
                 ("absolute", [(digest, "/abs/x")] + tail),
                 ("parent", [(digest, "a/../x")] + tail),
                 ("upper", [(digest.upper(), rel)] + tail),
                 ("short", [(digest[:63], rel)] + tail)]
        for label, rows in cases:
            home = self.build_tables(rows_a=rows, rows_b=rows_b)
            with mock.patch.object(hd, "HERE", home):
                with self.assertRaises(ValueError, msg=label):
                    hd.receive_delivery(self.sealed, self.objects)

    def test_raw_shape(self):
        rows_a = self.rows(TABLE_A)
        rows_b = self.rows(TABLE_B)
        text = "".join(d + "  " + r + "\n" for d, r in rows_a)
        cases = [("single space", text.replace("  ", " ").encode()),
                 ("crlf", text.replace("\n", "\r\n").encode()),
                 ("no tail", text[:-1].encode()),
                 ("not utf8", text.encode() + b"\xff\n")]
        for label, raw in cases:
            home = self.build_tables(raw_a=raw, rows_b=rows_b)
            with mock.patch.object(hd, "HERE", home):
                with self.assertRaises(ValueError, msg=label):
                    hd.receive_delivery(self.sealed, self.objects)


class Parcel(Base):
    """save_delivery / load_delivery over a real borrowed directory handle."""

    def private_dir(self, mode=hd.DIR_MODE):
        path = Path(tempfile.mkdtemp(dir=self.tmp.name))
        os.chmod(path, mode)
        return path

    def handle(self, path):
        fd = os.open(str(path), os.O_RDONLY | os.O_DIRECTORY)
        self.addCleanup(os.close, fd)
        return fd

    def landed(self):
        path = self.private_dir()
        fd = self.handle(path)
        hd.save_delivery(fd, self.objects)
        return path, fd

    def test_round_trip_into_a_new_reader(self):
        path, fd = self.landed()
        self.assertEqual(sorted(os.listdir(path)), sorted(hd.OBJECTS))
        for name in hd.OBJECTS:
            info = os.lstat(path / name)
            self.assertEqual(stat.S_IMODE(info.st_mode), hd.FILE_MODE)
            self.assertEqual(info.st_nlink, 1)
            self.assertEqual(info.st_uid, os.getuid())
            self.assertEqual((path / name).read_bytes(), self.objects[name])
        loaded = hd.load_delivery(fd)
        self.assertEqual(sorted(loaded), sorted(hd.OBJECTS))
        self.assertEqual(loaded, self.objects)
        source, files, changes = hd.receive_delivery(self.sealed, loaded)
        self.assertEqual(source, self.source)
        self.assertEqual(changes, self.changes)
        self.assertEqual(files, {name: pst.ALL[d] for d, name in pst.ROWS})

    def test_borrowed_handle_stays_open(self):
        path, fd = self.landed()
        hd.load_delivery(fd)
        self.assertTrue(stat.S_ISDIR(os.fstat(fd).st_mode))
        self.assertEqual(hd.load_delivery(fd), self.objects)

    def test_unqualified_input_lands_nothing(self):
        good = self.objects
        flipped = bytearray(good["source.tar.xz"])
        flipped[-1] ^= 0x01
        cases = [
            ("missing", {k: v for k, v in good.items() if k != "changes.json.xz"}),
            ("extra", dict(good, extra=b"x")),
            ("renamed", {**good, "source.tar": good["source.tar.xz"]}),
            ("type", dict(good, **{"changes.json.xz": good["changes.json.xz"].decode("latin-1")})),
            ("bytearray", dict(good, **{"changes.json.xz": bytearray(good["changes.json.xz"])})),
            ("short", dict(good, **{"source.tar.xz": good["source.tar.xz"][:-1]})),
            ("flipped", dict(good, **{"source.tar.xz": bytes(flipped)})),
            ("list", sorted(good.items())),
        ]
        for label, bad in cases:
            path = self.private_dir()
            fd = self.handle(path)
            with self.assertRaises(ValueError, msg=label):
                hd.save_delivery(fd, bad)
            self.assertEqual(os.listdir(path), [], msg=label)

    def test_save_never_overwrites(self):
        path, fd = self.landed()
        before = {p.name: p.read_bytes() for p in path.iterdir()}
        with self.assertRaises(ValueError):
            hd.save_delivery(fd, self.objects)
        after = {p.name: p.read_bytes() for p in path.iterdir()}
        self.assertEqual(before, after)

    def test_load_requires_the_complete_set(self):
        for case in ("missing", "extra", "directory"):
            path, fd = self.landed()
            if case == "missing":
                (path / "changes.json.xz").unlink()
            elif case == "extra":
                (path / "extra.bin").write_bytes(b"x")
            else:
                (path / "sub").mkdir()
            with self.assertRaises(ValueError, msg=case):
                hd.load_delivery(fd)

    def test_non_private_directory_and_file(self):
        path = self.private_dir(mode=0o755)
        fd = self.handle(path)
        with self.assertRaises(ValueError):
            hd.save_delivery(fd, self.objects)
        self.assertEqual(os.listdir(path), [])
        wide, wide_fd = self.landed()
        os.chmod(wide, 0o750)
        with self.assertRaises(ValueError):
            hd.load_delivery(wide_fd)
        loose, loose_fd = self.landed()
        os.chmod(loose / "source.tar.xz", 0o644)
        with self.assertRaises(ValueError):
            hd.load_delivery(loose_fd)
        foreign, foreign_fd = self.landed()
        real_uid = os.getuid()
        with mock.patch.object(hd.os, "getuid", lambda: real_uid + 1):
            with self.assertRaises(ValueError):
                hd.load_delivery(foreign_fd)

    def test_replaced_tampered_and_hardlinked_object(self):
        name = "source.tar.xz"
        path, fd = self.landed()
        flipped = bytearray((path / name).read_bytes())
        flipped[-1] ^= 0x01
        (path / name).write_bytes(bytes(flipped))
        os.chmod(path / name, hd.FILE_MODE)
        with self.assertRaises(ValueError):
            hd.load_delivery(fd)
        swapped, swapped_fd = self.landed()
        other = (swapped / "changes.json.xz").read_bytes()
        (swapped / name).unlink()
        (swapped / name).write_bytes(other)
        os.chmod(swapped / name, hd.FILE_MODE)
        with self.assertRaises(ValueError):
            hd.load_delivery(swapped_fd)
        linked, linked_fd = self.landed()
        outside = Path(tempfile.mkdtemp(dir=self.tmp.name))
        os.link(linked / name, outside / "hard.bin")
        with self.assertRaises(ValueError):
            hd.load_delivery(linked_fd)

    def test_symlink_and_special_file_never_block(self):
        name = "source.tar.xz"
        path, fd = self.landed()
        outside = Path(tempfile.mkdtemp(dir=self.tmp.name))
        real = outside / "real.bin"
        real.write_bytes((path / name).read_bytes())
        (path / name).unlink()
        (path / name).symlink_to(real)
        with self.assertRaises(ValueError):
            hd.load_delivery(fd)
        fifo_path, fifo_fd = self.landed()
        (fifo_path / name).unlink()
        os.mkfifo(fifo_path / name, hd.FILE_MODE)
        outcome = {}

        def run():
            try:
                hd.load_delivery(fifo_fd)
            except ValueError as error:
                outcome["error"] = str(error)

        worker = threading.Thread(target=run)
        worker.start()
        worker.join(5)
        self.assertFalse(worker.is_alive(), "load_delivery blocked on a fifo")
        self.assertIn("error", outcome)

    def test_partial_write_still_completes(self):
        path = self.private_dir()
        fd = self.handle(path)
        real = os.write

        def half(handle, data):
            return real(handle, bytes(data)[:max(1, len(data) // 2)])

        with mock.patch.object(hd.os, "write", half):
            saved = hd.save_delivery(fd, self.objects)
        self.assertEqual(saved, self.objects)
        self.assertEqual(hd.load_delivery(fd), self.objects)

    def test_short_write_and_errors_leave_the_scene(self):
        for label, patcher in (
                ("zero", lambda: mock.patch.object(hd.os, "write", lambda handle, data: 0)),
                ("error", lambda: mock.patch.object(hd.os, "write", side_effect=OSError("disk")))):
            path = self.private_dir()
            fd = self.handle(path)
            with patcher():
                with self.assertRaises(ValueError, msg=label):
                    hd.save_delivery(fd, self.objects)
            names = sorted(os.listdir(path))
            self.assertEqual(len(names), 1, msg=label)
            self.assertIn(names[0], hd.OBJECTS)
            with self.assertRaises(ValueError, msg=label):
                hd.load_delivery(fd)

    def test_sync_failure_is_never_reported_as_success(self):
        path = self.private_dir()
        fd = self.handle(path)
        real = os.fsync

        def directory_only(handle):
            if handle == fd:
                raise OSError("sync")
            return real(handle)

        with mock.patch.object(hd.os, "fsync", directory_only):
            with self.assertRaises(ValueError):
                hd.save_delivery(fd, self.objects)
        self.assertEqual(sorted(os.listdir(path)), sorted(hd.OBJECTS))

        other = self.private_dir()
        other_fd = self.handle(other)

        def file_only(handle):
            if handle != other_fd:
                raise OSError("sync")
            return real(handle)

        with mock.patch.object(hd.os, "fsync", file_only):
            with self.assertRaises(ValueError):
                hd.save_delivery(other_fd, self.objects)
        self.assertEqual(len(os.listdir(other)), 1)

    def test_handle_type_and_kind(self):
        for bad in (str(self.full), None, 1.5, True):
            with self.assertRaises(ValueError, msg=repr(bad)):
                hd.load_delivery(bad)
            with self.assertRaises(ValueError, msg=repr(bad)):
                hd.save_delivery(bad, self.objects)
        file_fd = os.open(str(self.full / ps.BUNDLE_REL), os.O_RDONLY)
        self.addCleanup(os.close, file_fd)
        with self.assertRaises(ValueError):
            hd.load_delivery(file_fd)
        with self.assertRaises(ValueError):
            hd.save_delivery(file_fd, self.objects)


if __name__ == "__main__":
    unittest.main()
