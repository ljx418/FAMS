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


class ReanchorSource(unittest.TestCase):
    def test_reject_wrong_inputs_before_assembly(self):
        length = hd.OBJECTS["source.tar.xz"][0]
        with mock.patch.object(ps, "_read_pinned", side_effect=AssertionError("read plan")):
            for value in (None, b"wrong", bytes(length), bytearray(length)):
                with self.assertRaisesRegex(ValueError, "history source"):
                    hd.reanchor_source(value)
                with self.assertRaisesRegex(ValueError, "history source"):
                    hd.transition_source(value)

    def test_only_absent_declared_addition_can_be_created(self):
        import bplus_sources as src
        spec = dict(targets=[("page.ts", None, "abc")], prior=0, files=1)
        with mock.patch.object(src, "_guard_tmp", side_effect=AssertionError("created scratch")):
            with self.assertRaisesRegex(src.old.Refused, "missing"):
                src._apply_pinned_sources({}, spec, b"x", prefixed=True)
            with self.assertRaisesRegex(src.old.Refused, "creation"):
                src._apply_pinned_sources({"C/page.ts": b"existing"}, spec, b"x",
                                          prefixed=True, added="page.ts")
            with self.assertRaisesRegex(src.old.Refused, "creation"):
                src._apply_pinned_sources({}, {**spec, "files": 0}, b"x",
                                          prefixed=True, added="page.ts")


class Assembly(Base):
    """assembly_manifest / assembly_materials over a synthetic eight-row kit."""

    HEAD = ("d47/bundle/manifest/bundle.json",
            "d47/bundle/payload/C.tar.xz",
            "e48/plan-a-integration/k11-source.delta.xz")
    TOOLS = ("bplus-verify.mjs", "phase-read-manifest.json", "bplus-assemble.mjs",
             "d47f-linkaudit.mjs", "bplus-check.sh")

    def asm_content(self, name):
        """The 127 bytes that belong at one installation path."""
        return ("127:" + name).encode()

    def asm_old(self, name):
        """The superseded 107 bytes for the same file name."""
        return ("107:" + name).encode()

    def asm_kit(self, mutate=None):
        """A private root holding the eight installation inputs at their 127 paths."""
        root = Path(tempfile.mkdtemp(dir=self.tmp.name))
        os.chmod(root, hd.DIR_MODE)
        names = list(self.HEAD) + [hd.ASSEMBLY_TO_DIR + "/" + tool for tool in self.TOOLS]
        for name in names:
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(self.asm_content(name))
            if name.startswith(hd.ASSEMBLY_SOURCE_PREFIX):
                os.chmod(path, 0o400)
        if mutate:
            mutate(root)
        return root

    def asm_plan(self, **overrides):
        """The 127 plan: fixed scope, batch, driver and the five pinned tool digests."""
        tools = {tool: pst.sha(self.asm_content(hd.ASSEMBLY_TO_DIR + "/" + tool))
                 for tool in self.TOOLS}
        document = {"scope": hd.ASSEMBLY_SCOPE, "batch": hd.ASSEMBLY_BATCH,
                    "driver": tools[self.TOOLS[-1]], "tools": tools}
        document.update(overrides)
        return document

    def asm_rows(self, head=None, tail=None):
        """The 107 table rows: current head digests and superseded tail digests."""
        names = list(self.HEAD if head is None else head)
        rows = [(pst.sha(self.asm_content(name)), name) for name in names]
        for tool in (self.TOOLS if tail is None else tail):
            name = hd.ASSEMBLY_FROM_DIR + "/" + tool
            rows.append((pst.sha(self.asm_old(name)), name))
        return rows

    def asm_home(self, rows=None, document=None, raw=None, plan_raw=None):
        """A module home holding the two pinned files; the pins follow what is written."""
        home = Path(tempfile.mkdtemp(dir=self.tmp.name))
        (home / "bplus").mkdir()
        if raw is None:
            rows = self.asm_rows() if rows is None else rows
            raw = "".join(digest + "  " + name + "\n"
                          for digest, name in rows).encode()
        (home / hd.ASSEMBLY_INPUTS).write_bytes(raw)
        if plan_raw is None:
            document = self.asm_plan() if document is None else document
            plan_raw = json.dumps(document).encode()
        (home / hd.ASSEMBLY_PLAN).write_bytes(plan_raw)
        return home

    def asm_pinned(self, home, lines=8, rows=8, head=3):
        """Pin the module to this home and to the digests of the two files it holds."""
        inputs = (home / hd.ASSEMBLY_INPUTS).read_bytes()
        document = (home / hd.ASSEMBLY_PLAN).read_bytes()
        return mock.patch.multiple(
            hd, HERE=home, TABLE_LINES=lines, ASSEMBLY_ROWS=rows, ASSEMBLY_HEAD=head,
            ASSEMBLY_INPUTS_SHA=pst.sha(inputs), ASSEMBLY_INPUTS_BYTES=len(inputs),
            ASSEMBLY_PLAN_SHA=pst.sha(document), ASSEMBLY_PLAN_BYTES=len(document))

    def test_capture_does_not_fall_back_to_127(self):
        home = self.asm_home()
        root = self.asm_kit()
        tools = {name: ("137:" + name).encode() for name in self.TOOLS}
        hashes = {name: pst.sha(data) for name, data in tools.items()}
        plan = self.asm_plan(batch=137, tools=hashes, driver=hashes[hd.ASSEMBLY_DRIVER_TOOL])
        raw = json.dumps(plan).encode()
        (home / hd.CAPTURE_PLAN).write_bytes(raw)
        with self.asm_pinned(home), mock.patch.multiple(
                hd, CAPTURE_PLAN_SHA=pst.sha(raw), CAPTURE_PLAN_BYTES=len(raw)):
            old = hd.assembly_manifest()
            new = hd.assembly_manifest(capture=True)
            self.assertEqual(old.splitlines()[:3], new.splitlines()[:3])
            self.assertNotIn(hd.ASSEMBLY_TO_DIR.encode(), new)
            self.assertEqual(new.splitlines()[3:], [
                (hashes[name] + "  " + hd.CAPTURE_TO_DIR + "/" + name).encode()
                for name in self.TOOLS])
            with self.assertRaisesRegex(ValueError, "material unreadable"):
                hd.assembly_materials(root, capture=True)
            dest = root / hd.CAPTURE_TO_DIR
            dest.mkdir()
            for name, data in tools.items():
                (dest / name).write_bytes(data)
                (dest / name).chmod(0o400)
            current = hd.assembly_materials(root, capture=True)
            self.assertEqual(current[hd.CAPTURE_TO_DIR + "/" + self.TOOLS[0]], tools[self.TOOLS[0]])
            wrong = dest / self.TOOLS[0]
            wrong.chmod(0o600)
            wrong.write_bytes((root / hd.ASSEMBLY_TO_DIR / self.TOOLS[0]).read_bytes())
            wrong.chmod(0o400)
            with self.assertRaises(ValueError):
                hd.assembly_materials(root, capture=True)
            (home / hd.CAPTURE_PLAN).write_bytes(raw.replace(b"137", b"127", 1))
            with self.assertRaises(ValueError):
                hd.assembly_manifest(capture=True)
            with mock.patch.object(hd, "CAPTURE_PLAN_SHA", pst.sha((home / hd.CAPTURE_PLAN).read_bytes())):
                with self.assertRaisesRegex(ValueError, "assembly plan batch"):
                    hd.assembly_manifest(capture=True)
            self.assertEqual(old, hd.assembly_manifest())
            self.assertEqual(hd.assembly_materials(root), hd.assembly_materials(root, capture=False))

    def test_row_revision_cannot_consume_capture_receipts(self):
        home = self.asm_home()
        root = self.asm_kit()

        def supply(batch, directory, receipt):
            files = {name: f"{batch}:{name}".encode() for name in self.TOOLS}
            pins = {name: pst.sha(data) for name, data in files.items()}
            plan = self.asm_plan(batch=batch, tools=pins, driver=pins[hd.ASSEMBLY_DRIVER_TOOL])
            raw = json.dumps(plan).encode()
            (home / receipt).write_bytes(raw)
            target = root / directory
            target.mkdir()
            for name, data in files.items():
                (target / name).write_bytes(data)
                (target / name).chmod(0o400)
            return raw

        original = supply(137, hd.CAPTURE_TO_DIR, hd.CAPTURE_PLAN)
        revised = supply(144, hd.ROW_TO_DIR, hd.ROW_PLAN)
        channel = supply(151, hd.CHANNEL_TO_DIR, hd.CHANNEL_PLAN)
        sleeves = supply(175, hd.SLEEVE_TO_DIR, hd.SLEEVE_PLAN)
        linked = supply(185, hd.REANCHOR_TO_DIR, hd.REANCHOR_PLAN)
        transitioned = supply(242, hd.TRANSITION_TO_DIR, hd.TRANSITION_PLAN)
        with self.asm_pinned(home), mock.patch.multiple(
                hd, CAPTURE_PLAN_SHA=pst.sha(original), CAPTURE_PLAN_BYTES=len(original),
                ROW_PLAN_SHA=pst.sha(revised), ROW_PLAN_BYTES=len(revised),
                CHANNEL_PLAN_SHA=pst.sha(channel), CHANNEL_PLAN_BYTES=len(channel),
                SLEEVE_PLAN_SHA=pst.sha(sleeves), SLEEVE_PLAN_BYTES=len(sleeves),
                REANCHOR_PLAN_SHA=pst.sha(linked), REANCHOR_PLAN_BYTES=len(linked),
                TRANSITION_PLAN_SHA=pst.sha(transitioned), TRANSITION_PLAN_BYTES=len(transitioned)):
            newer = hd.assembly_materials(root, capture="transition")
            for name in self.TOOLS:
                self.assertEqual(newer[hd.TRANSITION_TO_DIR + "/" + name], f"242:{name}".encode())
            with mock.patch.multiple(hd, TRANSITION_PLAN=hd.REANCHOR_PLAN,
                                     TRANSITION_PLAN_SHA=pst.sha(linked), TRANSITION_PLAN_BYTES=len(linked)):
                with self.assertRaises(ValueError):
                    hd.assembly_manifest(capture="transition")
            self.assertNotIn(hd.SLEEVE_TO_DIR.encode(), hd.assembly_manifest(capture="reanchor"))
            latest = hd.assembly_materials(root, capture="reanchor")
            for name in self.TOOLS:
                self.assertEqual(latest[hd.REANCHOR_TO_DIR + "/" + name], f"185:{name}".encode())
            with mock.patch.multiple(hd, REANCHOR_PLAN=hd.SLEEVE_PLAN,
                                     REANCHOR_PLAN_SHA=pst.sha(sleeves), REANCHOR_PLAN_BYTES=len(sleeves)):
                with self.assertRaises(ValueError):
                    hd.assembly_manifest(capture="reanchor")
            current = hd.assembly_manifest(capture="sleeves")
            self.assertNotIn(hd.CHANNEL_TO_DIR.encode(), current)
            files = hd.assembly_materials(root, capture="sleeves")
            for name in self.TOOLS:
                self.assertEqual(files[hd.SLEEVE_TO_DIR + "/" + name], f"175:{name}".encode())
            wrong = root / hd.SLEEVE_TO_DIR / hd.ASSEMBLY_DRIVER_TOOL
            wrong.unlink()
            wrong.write_bytes((root / hd.CHANNEL_TO_DIR / hd.ASSEMBLY_DRIVER_TOOL).read_bytes())
            wrong.chmod(0o400)
            with self.assertRaises(ValueError):
                hd.assembly_materials(root, capture="sleeves")
            (home / hd.SLEEVE_PLAN).write_bytes(channel)
            with mock.patch.multiple(hd, SLEEVE_PLAN_SHA=pst.sha(channel), SLEEVE_PLAN_BYTES=len(channel)):
                with self.assertRaisesRegex(ValueError, "assembly plan batch"):
                    hd.assembly_manifest(capture="sleeves")
            latest = hd.assembly_manifest(capture="channel")
            self.assertNotIn(hd.ROW_TO_DIR.encode(), latest)
            files = hd.assembly_materials(root, capture="channel")
            for name in self.TOOLS:
                self.assertEqual(files[hd.CHANNEL_TO_DIR + "/" + name], f"151:{name}".encode())
            wrong_channel = root / hd.CHANNEL_TO_DIR / hd.ASSEMBLY_DRIVER_TOOL
            wrong_channel.unlink()
            wrong_channel.write_bytes((root / hd.ROW_TO_DIR / hd.ASSEMBLY_DRIVER_TOOL).read_bytes())
            wrong_channel.chmod(0o400)
            with self.assertRaises(ValueError):
                hd.assembly_materials(root, capture="channel")
            (home / hd.CHANNEL_PLAN).write_bytes(revised)
            with mock.patch.object(hd, "CHANNEL_PLAN_SHA", pst.sha(revised)):
                with self.assertRaisesRegex(ValueError, "assembly plan batch"):
                    hd.assembly_manifest(capture="channel")
            older = hd.assembly_manifest(capture=True)
            current = hd.assembly_manifest(capture="row")
            self.assertEqual(current.splitlines()[:3], older.splitlines()[:3])
            self.assertNotIn(hd.CAPTURE_TO_DIR.encode(), current)
            files = hd.assembly_materials(root, capture="row")
            for name in self.TOOLS:
                self.assertEqual(files[hd.ROW_TO_DIR + "/" + name], f"144:{name}".encode())
            wrong = root / hd.ROW_TO_DIR / hd.ASSEMBLY_DRIVER_TOOL
            wrong.unlink()
            with self.assertRaisesRegex(ValueError, "material unreadable"):
                hd.assembly_materials(root, capture="row")
            wrong.write_bytes((root / hd.CAPTURE_TO_DIR / hd.ASSEMBLY_DRIVER_TOOL).read_bytes())
            wrong.chmod(0o400)
            with self.assertRaises(ValueError):
                hd.assembly_materials(root, capture="row")
            (home / hd.ROW_PLAN).write_bytes(original)
            with self.assertRaises(ValueError):
                hd.assembly_manifest(capture="row")
            with mock.patch.object(hd, "ROW_PLAN_SHA", pst.sha(original)):
                with self.assertRaisesRegex(ValueError, "assembly plan batch"):
                    hd.assembly_manifest(capture="row")
            self.assertEqual(older, hd.assembly_manifest(capture=True))
            self.assertEqual(hd.assembly_materials(root), hd.assembly_materials(root, capture=False))

    def test_capture_route_is_explicit(self):
        for bad in ("137", "144", 144, "151", 151, "175", 175, "185", 185, "242", 242, "TRANSITION", "REANCHOR", "SLEEVES", "CHANNEL", "false", "ROW", 1, None, [], {}):
            with self.assertRaisesRegex(ValueError, "assembly capture flag"):
                hd.assembly_manifest(capture=bad)
        with self.assertRaises(TypeError):
            hd.assembly_manifest(True)

    def test_manifest_structure(self):
        home = self.asm_home()
        raw = (home / hd.ASSEMBLY_INPUTS).read_bytes()
        expected = list(self.HEAD) + [hd.ASSEMBLY_TO_DIR + "/" + tool for tool in self.TOOLS]
        with self.asm_pinned(home):
            data = hd.assembly_manifest()
            self.assertEqual(data, hd.assembly_manifest())
            rows = hd._parse_table(data, "manifest")
        self.assertIs(type(data), bytes)
        self.assertTrue(data.endswith(b"\n"))
        self.assertNotIn(b"\r", data)
        self.assertEqual(data.count(b"\n"), 8)
        self.assertEqual(data.split(b"\n")[:3], raw.split(b"\n")[:3])
        self.assertNotIn(hd.ASSEMBLY_FROM_DIR.encode(), data)
        self.assertEqual([name for _, name in rows], expected)
        tools = self.asm_plan()["tools"]
        for offset, tool in enumerate(self.TOOLS):
            self.assertEqual(rows[3 + offset][0], tools[tool])
        for digest, name in rows:
            self.assertEqual(digest, pst.sha(self.asm_content(name)))
            self.assertTrue(hd.ps._valid_name(name))

    def test_manifest_touches_nothing(self):
        home = self.asm_home()
        before = sorted(str(p.relative_to(home)) for p in home.rglob("*"))
        with self.asm_pinned(home):
            hd.assembly_manifest()
        after = sorted(str(p.relative_to(home)) for p in home.rglob("*"))
        self.assertEqual(before, after)

    def test_manifest_pins(self):
        home = self.asm_home()
        for name, value in (("ASSEMBLY_INPUTS_SHA", "0" * 64),
                            ("ASSEMBLY_PLAN_SHA", "0" * 64),
                            ("ASSEMBLY_INPUTS_BYTES", 1),
                            ("ASSEMBLY_PLAN_BYTES", 1),
                            ("ASSEMBLY_ROWS", 7),
                            ("ASSEMBLY_HEAD", 4),
                            ("ASSEMBLY_TAIL", 4)):
            with self.asm_pinned(home):
                with mock.patch.object(hd, name, value):
                    with self.assertRaises(ValueError, msg=name):
                        hd.assembly_manifest()

    def test_plan_fields(self):
        tools = self.asm_plan()["tools"]
        cases = [("scope", {"scope": "OTHER"}),
                 ("scope missing", {"scope": None}),
                 ("batch", {"batch": 126}),
                 ("batch text", {"batch": "127"}),
                 ("batch bool", {"batch": True}),
                 ("driver", {"driver": "0" * 64}),
                 ("driver short", {"driver": "abc"}),
                 ("driver number", {"driver": 127}),
                 ("driver other tool", {"driver": tools[self.TOOLS[0]]}),
                 ("driver tool missing",
                  {"tools": dict({t: tools[t] for t in self.TOOLS[:-1]},
                                 **{"bplus-check.cmd": tools[self.TOOLS[-1]]})}),
                 ("tools list", {"tools": sorted(tools)}),
                 ("tools short", {"tools": {t: tools[t] for t in self.TOOLS[:4]}}),
                 ("tools extra", {"tools": dict(tools, **{"extra.mjs": "0" * 64})}),
                 ("tool digest upper",
                  {"tools": dict(tools, **{self.TOOLS[0]: tools[self.TOOLS[0]].upper()})}),
                 ("tool digest short",
                  {"tools": dict(tools, **{self.TOOLS[0]: tools[self.TOOLS[0]][:63]})}),
                 ("tool name path",
                  {"tools": dict({t: tools[t] for t in self.TOOLS[1:]},
                                 **{"sub/x.mjs": "0" * 64})})]
        for label, overrides in cases:
            home = self.asm_home(document=self.asm_plan(**overrides))
            with self.asm_pinned(home):
                with self.assertRaises(ValueError, msg=label):
                    hd.assembly_manifest()

    def test_plan_bytes(self):
        for label, raw in (("not json", b"{"), ("not utf8", b"\xff\xfe"), ("empty", b"")):
            home = self.asm_home(plan_raw=raw)
            with self.asm_pinned(home):
                with self.assertRaises(ValueError, msg=label):
                    hd.assembly_manifest()

    def test_tail_rules(self):
        tail = [hd.ASSEMBLY_FROM_DIR + "/" + tool for tool in self.TOOLS]
        head = [(pst.sha(self.asm_content(name)), name) for name in self.HEAD]

        def old(name):
            return pst.sha(self.asm_old(name))

        moved = [(old(hd.ASSEMBLY_TO_DIR + "/" + tool), hd.ASSEMBLY_TO_DIR + "/" + tool)
                 for tool in self.TOOLS]
        nested = hd.ASSEMBLY_FROM_DIR + "/sub/x.mjs"
        unknown = hd.ASSEMBLY_FROM_DIR + "/other.mjs"
        overlap = hd.ASSEMBLY_TO_DIR + "/" + self.TOOLS[0]
        cases = [("parent", head + moved),
                 ("nested", head + [(old(nested), nested)]
                  + [(old(name), name) for name in tail[1:]]),
                 ("unknown", head + [(old(unknown), unknown)]
                  + [(old(name), name) for name in tail[1:]]),
                 ("duplicate", head + [(old(tail[0]), tail[0])] * 2
                  + [(old(name), name) for name in tail[1:4]]),
                 ("head overlap", head[:2] + [(old(overlap), overlap)]
                  + [(old(name), name) for name in tail])]
        for label, rows in cases:
            home = self.asm_home(rows=rows)
            with self.asm_pinned(home):
                with self.assertRaises(ValueError, msg=label):
                    hd.assembly_manifest()

    def test_row_counts(self):
        rows = self.asm_rows()
        extra = rows + [(pst.sha(b"x"), "d47/bundle/payload/extra.tar.xz")]
        for label, lines, kept in (("short", 7, rows[:7]), ("long", 9, extra)):
            home = self.asm_home(rows=kept)
            with self.asm_pinned(home, lines=lines):
                with self.assertRaises(ValueError, msg=label):
                    hd.assembly_manifest()

    def test_inputs_shape(self):
        rows = self.asm_rows()
        text = "".join(digest + "  " + name + "\n" for digest, name in rows)
        digest, name = rows[0]
        rest = rows[1:]

        def encode(pairs):
            return "".join(d + "  " + n + "\n" for d, n in pairs).encode()

        cases = [("single space", text.replace("  ", " ").encode()),
                 ("crlf", text.replace("\n", "\r\n").encode()),
                 ("no tail", text[:-1].encode()),
                 ("not utf8", text.encode() + b"\xff\n"),
                 ("duplicate", encode(rows[:3] + [rows[0]] + rows[4:])),
                 ("absolute", encode([(digest, "/abs/x")] + rest)),
                 ("parent", encode([(digest, "a/../x")] + rest)),
                 ("upper", encode([(digest.upper(), name)] + rest)),
                 ("short", encode([(digest[:63], name)] + rest))]
        for label, raw in cases:
            home = self.asm_home(raw=raw)
            with self.asm_pinned(home):
                with self.assertRaises(ValueError, msg=label):
                    hd.assembly_manifest()

    def test_materials(self):
        home = self.asm_home()
        root = self.asm_kit()
        expected = list(self.HEAD) + [hd.ASSEMBLY_TO_DIR + "/" + tool for tool in self.TOOLS]
        before = sorted(str(p.relative_to(root)) for p in root.rglob("*"))
        with self.asm_pinned(home):
            files = hd.assembly_materials(root)
            self.assertEqual(files, hd.assembly_materials(root))
            manifest = hd.assembly_manifest()
        after = sorted(str(p.relative_to(root)) for p in root.rglob("*"))
        self.assertEqual(before, after)
        self.assertEqual(list(files), expected)
        for name in expected:
            self.assertIs(type(files[name]), bytes)
            self.assertEqual(files[name], self.asm_content(name))
        self.assertEqual(manifest.decode("utf-8").split("\n")[:-1],
                         [pst.sha(files[name]) + "  " + name for name in expected])

    def test_materials_rejections(self):
        home = self.asm_home()
        tail = hd.ASSEMBLY_TO_DIR + "/" + self.TOOLS[0]

        def mixed(root):
            path = root / tail
            path.unlink()
            path.write_bytes(self.asm_old(tail))
            os.chmod(path, 0o400)

        def swapped(root):
            path = root / tail
            path.unlink()
            path.write_bytes(self.asm_content(self.HEAD[1]))
            os.chmod(path, 0o400)

        def linked(root):
            real = root / "real.bin"
            real.write_bytes(self.asm_content(tail))
            path = root / tail
            path.unlink()
            path.symlink_to(real)

        def missing(root):
            (root / tail).unlink()

        def directory(root):
            path = root / tail
            path.unlink()
            path.mkdir()

        def writable(root):
            os.chmod(root / tail, 0o600)

        def hardlinked(root):
            os.link(root / tail, root / "extra.bin")

        for mutate in (mixed, swapped, linked, missing, directory, writable, hardlinked):
            root = self.asm_kit(mutate)
            with self.asm_pinned(home):
                with self.assertRaises(ValueError, msg=mutate.__name__):
                    hd.assembly_materials(root)

    def test_d47_links_and_old_batches_are_allowed(self):
        home = self.asm_home()
        root = self.asm_kit()
        os.link(root / self.HEAD[0], root / "d47-extra.bin")
        stale = hd.ASSEMBLY_FROM_DIR + "/" + self.TOOLS[0]
        (root / stale).parent.mkdir(parents=True, exist_ok=True)
        (root / stale).write_bytes(self.asm_old(stale))
        (root / "old-batch").mkdir()
        (root / "old-batch" / "stale.bin").write_bytes(b"stale")
        with self.asm_pinned(home):
            files = hd.assembly_materials(root)
        self.assertEqual(len(files), 8)
        self.assertEqual(files[self.HEAD[0]], self.asm_content(self.HEAD[0]))
        self.assertNotIn(stale, files)

    def test_root_rules(self):
        home = self.asm_home()
        root = self.asm_kit()
        link = Path(self.tmp.name) / "root-link"
        link.symlink_to(root)
        real_uid = os.getuid()
        with self.asm_pinned(home):
            for bad in (link, root / self.HEAD[0], "d47", None, 1.5, True):
                with self.assertRaises(ValueError, msg=repr(bad)):
                    hd.assembly_materials(bad)
            for mode in (0o755, 0o750, 0o775, 0o720, 0o701):
                wide = self.asm_kit()
                os.chmod(wide, mode)
                with self.assertRaises(ValueError, msg=oct(mode)):
                    hd.assembly_materials(wide)
            with mock.patch.object(hd.os, "getuid", lambda: real_uid + 1):
                with self.assertRaises(ValueError):
                    hd.assembly_materials(self.asm_kit())

    def test_size_budget(self):
        home = self.asm_home()
        root = self.asm_kit()
        with self.asm_pinned(home):
            with mock.patch.object(hd, "ASSEMBLY_LIMIT", 16):
                with self.assertRaises(ValueError):
                    hd.assembly_materials(root)


if __name__ == "__main__":
    unittest.main()
