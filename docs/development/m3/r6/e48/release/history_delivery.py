"""Offline delivery of the pinned 127 source tar and the planner recompute materials.

Standard library only, no CLI and no write path: the integration side owns the landing.
pack_delivery needs the full work root, because planner_support.pack fills the expected
remainder from the original tree. receive_delivery needs only the 40 read-only base
materials plus the three objects and never requires the expanded original directory.
Both ends verify the same 40 base materials before anything is returned.
"""
import lzma
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import planner_support as ps

HERE = Path(__file__).resolve().parent
# The two pinned tables sit next to this module; each has exactly TABLE_LINES rows.
TABLES = ("c60-inputs.sha256", "bplus/assembly-107.inputs.sha256")
TABLE_LINES = 27
TABLE_ROWS = 35
TABLE_LISTING_SHA = "a3e94a2ba0c152790803e3cc3f4cee3ab0f0586264bb794b3f78a17490784b1b"
# The five volumes that only the verified bundle.json components can name.
BASE_VOLUMES = ("N", "frozen", "candidate", "entries", "overlay")
BASE_ROWS = 40
BASE_LISTING_SHA = "b19e157afbc449c9e676e3c9d8b1dd4e3738c0631984f08583e12a8ce0eb3803"
BASE_BYTES = 216756322
XZ_PRESET = 3
# name: (plain bytes, plain sha256, packed bytes, packed sha256)
OBJECTS = {
    "source.tar.xz": (15790080,
                      "0063dc7893b7f2bd558477f030603fd40641eb42d9f68148ced187c0671018f1",
                      2955960,
                      "6870adaf1c834d1e1fa97edfdef4667d75394f08e212ce7f6efa8e91f5b0e5b1"),
    "planner-support.xz": (4120389,
                           "0e4e70933d5285a9fe0541aa11a014041369e8703756c95aed8710de3d8b2587",
                           764456,
                           "56683801a6c601ca820b434d6f97af7ee912d49c75016306c0de166be97bda2b"),
    "changes.json.xz": (2890811,
                        "73164cd83a05a453c8b99ba10c8b00c702a441d2461d0311e403476d30a140d0",
                        254080,
                        "1a94daf32ea71d549f2b44a3712dee890188e48d73679a9481c4a61e21e8fadc"),
}


def _read_table(path):
    """Read one pinned table: canonical regular file, stable while read, no link followed."""
    try:
        before = ps._observe(path)
        data = path.read_bytes()
        after = ps._observe(path)
    except OSError:
        raise ValueError("table unreadable: " + path.name)
    ps._check(after == before, "table changed while reading: " + path.name)
    return data


def _parse_table(data, label):
    """Strict table: fixed line count, 64 lowercase hex, two spaces, relative path, LF."""
    ps._check(data.endswith(b"\n") and b"\r" not in data, label + " line endings")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise ValueError(label + " encoding")
    lines = text.split("\n")[:-1]
    ps._check(len(lines) == TABLE_LINES, label + " lines")
    rows = []
    seen = set()
    for number, line in enumerate(lines, 1):
        ps._check(len(line) > 66 and line[64:66] == "  ",
                  "%s line %d shape" % (label, number))
        digest, name = line[:64], line[66:]
        ps._check(all(char in ps.HEX for char in digest),
                  "%s line %d digest" % (label, number))
        ps._check(ps._valid_name(name), "%s line %d path" % (label, number))
        ps._check(name not in seen, "%s line %d duplicate path" % (label, number))
        seen.add(name)
        rows.append((digest, name))
    return rows


def _listing(rows):
    """The pinned listing: path ascending, "SHA256  relative path\n", trailing LF."""
    return "".join(rows[name] + "  " + name + "\n" for name in sorted(rows))


def _table_rows():
    """Union of both tables; overlapping names must carry the same digest."""
    rows = {}
    for label in TABLES:
        for digest, name in _parse_table(_read_table(HERE / label), label):
            if name in rows:
                ps._check(rows[name] == digest, "table conflict: " + name)
            rows[name] = digest
    ps._check(len(rows) == TABLE_ROWS, "table union rows")
    ps._check(ps._sha(_listing(rows).encode()) == TABLE_LISTING_SHA, "table listing digest")
    return rows


def _base_rows(root):
    """The 40 base materials: the verified table union plus the five named volumes."""
    rows = _table_rows()
    _, _, parts, _, _ = ps._sealed(root)
    sizes = {}
    for name in BASE_VOLUMES:
        item = parts[name]
        ps._check(item["archive"] == "payload/" + name + ".tar.xz",
                  "volume archive name: " + name)
        rel = ps.PAYLOAD_REL + "/" + name + ".tar.xz"
        if rel in rows:
            ps._check(rows[rel] == item["sha256"], "volume digest conflict: " + name)
        else:
            rows[rel] = item["sha256"]
            sizes[rel] = item["bytes"]
    ps._check(len(rows) == BASE_ROWS, "base rows")
    ps._check(ps._sha(_listing(rows).encode()) == BASE_LISTING_SHA, "base listing digest")
    return rows, sizes


def _sealed_base(work):
    """Verify every base material in place: canonical root, regular files, exact digests."""
    root = ps._canonical_root(work)
    rows, sizes = _base_rows(root)
    total = 0
    for name in sorted(rows):
        total += len(ps._read_pinned(root / name, rows[name], sizes.get(name)))
    ps._check(total == BASE_BYTES, "base bytes")
    return root


def _pack_object(name, data):
    """Plain identity first, then the pinned XZ stream; nothing else is accepted."""
    plain_bytes, plain_sha, packed_bytes, packed_sha = OBJECTS[name]
    ps._check(type(data) is bytes, name + " type")
    ps._check(len(data) == plain_bytes, name + " bytes")
    ps._check(ps._sha(data) == plain_sha, name + " digest")
    packed = lzma.compress(data, preset=XZ_PRESET)
    ps._check(len(packed) == packed_bytes, name + " packed bytes")
    ps._check(ps._sha(packed) == packed_sha, name + " packed digest")
    return packed


def _unpack_object(name, data):
    """Whole stream only: no tail, no truncation, then the plain identity."""
    plain_bytes, plain_sha, _, _ = OBJECTS[name]
    try:
        engine = lzma.LZMADecompressor(format=lzma.FORMAT_XZ)
        plain = engine.decompress(data)
        ps._check(engine.eof and not engine.unused_data, name + " packed tail")
    except lzma.LZMAError:
        raise ValueError(name + " packed stream") from None
    ps._check(len(plain) == plain_bytes, name + " bytes")
    ps._check(ps._sha(plain) == plain_sha, name + " digest")
    return plain


def pack_delivery(work, source, index, changes):
    """Return exactly the three pinned objects; no path, no digest and no extra key."""
    root = _sealed_base(work)
    blob = ps.pack(root, index)
    return {"source.tar.xz": _pack_object("source.tar.xz", source),
            "planner-support.xz": _pack_object("planner-support.xz", blob),
            "changes.json.xz": _pack_object("changes.json.xz", changes)}


def receive_delivery(work, objects):
    """Verify the object set, decompress, re-verify the plain bytes, then restore."""
    ps._check(type(objects) is dict, "objects type")
    ps._check(sorted(objects) == sorted(OBJECTS), "object set")
    for name, (_, _, packed_bytes, packed_sha) in OBJECTS.items():
        data = objects[name]
        ps._check(type(data) is bytes, name + " type")
        ps._check(len(data) == packed_bytes, name + " packed bytes")
        ps._check(ps._sha(data) == packed_sha, name + " packed digest")
    plain = {name: _unpack_object(name, objects[name]) for name in OBJECTS}
    root = _sealed_base(work)
    files = ps.restore(root, plain["planner-support.xz"])
    return plain["source.tar.xz"], files, plain["changes.json.xz"]
