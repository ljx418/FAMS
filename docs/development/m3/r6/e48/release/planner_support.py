"""Portable offline pack/restore of the pinned planner recompute materials.

Standard library only: no CLI, no optional checks and no way to disable a pin.
pack(work, index) needs the full root. It verifies the sealed inputs, proves the
expected remainder and fills that remainder from the original tree, returning a
deterministic blob (the index plus de-duplicated supplements).
restore(work, blob) needs only the sealed inputs (seven volumes, bundle.json and
the two increments) plus the blob: it never reads an expanded file, never writes
to disk, never prints material and returns the verified path -> content map in
index order. The sealed reading algorithm is reused from source-kit.py, which must
sit next to this module.
"""
import hashlib
import io
import json
import runpy
import stat
import struct
import tarfile
from pathlib import Path

# Pinned identity of the index and of the whole recompute material.
INDEX_BYTES = 1160624
INDEX_SHA = "f626b1d0e82d6152f6f56fdd865dfd6ac8460df0606c2e85ea1c34e9ab85051b"
INDEX_LINES = 7585
TOTAL_BYTES = 93421100
# What the sealed inputs alone cannot supply: it must be exactly this remainder.
REMAINDER_PATHS = 58
REMAINDER_DIGESTS = 57
REMAINDER_LISTING_SHA = "deeb9dd359756dcde8f5f2e6e5c17376f8de5b2243d40ff759ef4509a027e496"
REMAINDER_BYTES = 2957445
# Reused algorithm and the sealed inputs it reads (relative to the work root).
KIT_NAME = "source-kit.py"
KIT_SHA = "0428506aaea3bcb1c35fee385ce2603d8501f7e04ef4d31eeadee479fa2790f1"
BUNDLE_ROOT_REL = "d47/bundle"
BUNDLE_REL = "d47/bundle/manifest/bundle.json"
BUNDLE_SHA = "c6d10f55266291643b98449eca1fcc372a932461897830c1f6bc842b13acc4c6"
PAYLOAD_REL = "d47/bundle/payload"
DELTA_REL = "e48/plan-a-integration"
SOURCE_DELTA_NAME = "k11-source.delta.xz"
SOURCE_DELTA_SHA = "e4a3652b37fb46b8a0481abd0d2731033d9a2ee57e160db12266fa23789510fa"
SOURCE_DELTA_LIMIT = 600
ROLLBACK_DELTA_NAME = "k11-rollback.delta.xz"
ROLLBACK_DELTA_SHA = "3e9d923854a456478f0ef88b405f7571d40b3538b032b021f6a604f53b0353f7"
ROLLBACK_DELTA_LIMIT = 96
# C and ui6 are also read directly, exactly as the verified example does.
VOLUME_NAMES = ("C", "ui6", "N", "frozen", "candidate", "entries", "overlay")
MAX_ITEM_BYTES = 67108864
# Blob layout: fixed header, the index, then fixed-length segment headers.
MAGIC = b"E48TKv1\x00"
HEADER = struct.Struct(">8sQQQQ")
SEGMENT = struct.Struct(">Q")
DIGEST_BYTES = 32
HEX = "0123456789abcdef"


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _check(condition, label):
    if not condition:
        raise ValueError(label)


def _observe(path):
    info = path.lstat()
    _check(path.resolve() == path and stat.S_ISREG(info.st_mode),
           "not a canonical regular file: " + path.name)
    return (info.st_ino, info.st_dev, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def _read_pinned(path, digest, size=None, label=None):
    """Read one pinned input: canonical regular file, stable while read, exact digest."""
    try:
        before = _observe(path)
        data = path.read_bytes()
        after = _observe(path)
    except OSError:
        raise ValueError("input unreadable: " + (label or path.name))
    _check(after == before, "input changed while reading: " + (label or path.name))
    if size is not None:
        _check(len(data) == size, "input bytes: " + (label or path.name))
    _check(_sha(data) == digest, "input digest: " + (label or path.name))
    return data


def _canonical_root(work):
    root = Path(work)
    _check(root.is_absolute() and root.resolve() == root and root.is_dir(),
           "work root must be a canonical directory")
    return root


def _valid_name(name):
    if not name or name != name.strip():
        return False
    if any(ord(char) < 0x20 or char == "\\" for char in name):
        return False
    path = Path(name)
    if path.is_absolute() or ".." in path.parts:
        return False
    if any(part in ("", ".", "..") for part in name.split("/")):
        return False
    return path.as_posix() == name and str(path) == name


def _parse_index(index):
    """Strict index: fixed size and digest, 64 lowercase hex, two spaces, path, LF."""
    _check(isinstance(index, (bytes, bytearray)), "index must be bytes")
    data = bytes(index)
    _check(len(data) == INDEX_BYTES, "index bytes")
    _check(_sha(data) == INDEX_SHA, "index digest")
    _check(data.endswith(b"\n") and b"\r" not in data, "index line endings")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise ValueError("index encoding")
    lines = text.split("\n")[:-1]
    _check(len(lines) == INDEX_LINES, "index lines")
    rows = []
    seen = set()
    for number, line in enumerate(lines, 1):
        _check(len(line) > 66 and line[64:66] == "  ", "index line %d shape" % number)
        digest, name = line[:64], line[66:]
        _check(all(char in HEX for char in digest), "index line %d digest" % number)
        _check(_valid_name(name), "index line %d path" % number)
        _check(name not in seen, "index line %d duplicate path" % number)
        seen.add(name)
        rows.append((digest, name))
    return rows


def _load_kit():
    """Load the pinned source-kit.py that sits next to this module (no CLI run)."""
    path = Path(__file__).resolve().parent / KIT_NAME
    _read_pinned(path, KIT_SHA, label="source kit")
    namespace = runpy.run_path(str(path))
    for name in ("assemble", "unpack_delta", "original_and_rollback"):
        _check(callable(namespace.get(name)), "source kit function: " + name)
    return namespace


def _sealed(work):
    """Verify bundle.json and both increments; return the payload root and pins."""
    manifest = _read_pinned(work / BUNDLE_REL, BUNDLE_SHA, label="bundle manifest")
    components = json.loads(manifest)["components"]
    parts = {}
    for item in components:
        name = item.get("component")
        if name in VOLUME_NAMES:
            _check(name not in parts, "duplicate volume component: " + name)
            parts[name] = item
    _check(sorted(parts) == sorted(VOLUME_NAMES), "volume components")
    for name, item in parts.items():
        _check(item["archive"] == "payload/" + name + ".tar.xz", "volume archive name: " + name)
    bundle = work / BUNDLE_ROOT_REL
    payload = work / PAYLOAD_REL
    _check(payload.resolve() == payload and payload.is_dir(), "payload directory")
    source = work / DELTA_REL / SOURCE_DELTA_NAME
    rollback = work / DELTA_REL / ROLLBACK_DELTA_NAME
    _read_pinned(source, SOURCE_DELTA_SHA, label="source increment")
    _read_pinned(rollback, ROLLBACK_DELTA_SHA, label="rollback increment")
    return bundle, payload, parts, source, rollback


def _collect(bundle, payload, parts, source, rollback, rows, kit):
    """Reuse the sealed algorithm; return what it supplies and what is still missing."""
    missing = {}
    for digest, name in rows:
        missing.setdefault(digest, []).append(name)
    found = {}

    def place(data):
        digest = _sha(data)
        if digest in missing:
            found[digest] = data
            del missing[digest]

    raw, _, _ = kit["assemble"](payload, kit["unpack_delta"](source, SOURCE_DELTA_LIMIT)[1])
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as archive:
        for item in archive:
            if item.isfile():
                _check(item.size <= MAX_ITEM_BYTES, "source kit item too large")
                place(archive.extractfile(item).read())
    extra = kit["unpack_delta"](rollback, ROLLBACK_DELTA_LIMIT)[1]
    for data in kit["original_and_rollback"](payload, raw, extra).values():
        place(data)
    for name in VOLUME_NAMES:
        item = parts[name]
        data = _read_pinned(bundle / item["archive"], item["sha256"], item["bytes"],
                            label="volume " + name)
        with tarfile.open(fileobj=io.BytesIO(data), mode="r|xz") as archive:
            for entry in archive:
                if entry.isfile():
                    _check(entry.size <= MAX_ITEM_BYTES, "volume item too large")
                    place(archive.extractfile(entry).read())
    return found, missing


def _check_remainder(missing):
    remain = sorted((name, digest) for digest, names in missing.items() for name in names)
    listing = "".join(digest + "  " + name + "\n" for name, digest in remain)
    _check(len(remain) == REMAINDER_PATHS, "remainder paths")
    _check(len(missing) == REMAINDER_DIGESTS, "remainder digests")
    _check(_sha(listing.encode()) == REMAINDER_LISTING_SHA, "remainder listing digest")


def _encode(index, supplements):
    segments = b"".join(SEGMENT.pack(len(data)) + bytes.fromhex(digest) + data
                       for digest, data in supplements)
    total = HEADER.size + len(index) + len(segments)
    header = HEADER.pack(MAGIC, len(index), len(supplements),
                         sum(len(data) for _, data in supplements), total)
    return header + bytes(index) + segments


def _decode(blob):
    """Strict blob: magic, pinned counts, exact length, per-segment digest, no tail."""
    _check(isinstance(blob, (bytes, bytearray)), "blob must be bytes")
    data = bytes(blob)
    _check(len(data) >= HEADER.size, "blob header")
    magic, index_bytes, count, supplement_bytes, total = HEADER.unpack(data[:HEADER.size])
    _check(magic == MAGIC, "blob magic")
    _check(index_bytes == INDEX_BYTES, "blob index bytes")
    _check(count == REMAINDER_DIGESTS, "blob supplement count")
    _check(supplement_bytes == REMAINDER_BYTES, "blob supplement bytes")
    _check(total == len(data), "blob length")
    offset = HEADER.size
    index = data[offset:offset + index_bytes]
    _check(len(index) == index_bytes, "blob index truncated")
    offset += index_bytes
    supplements = []
    seen = 0
    for _ in range(count):
        _check(offset + SEGMENT.size + DIGEST_BYTES <= len(data), "blob segment header")
        (size,) = SEGMENT.unpack(data[offset:offset + SEGMENT.size])
        offset += SEGMENT.size
        digest = data[offset:offset + DIGEST_BYTES].hex()
        offset += DIGEST_BYTES
        _check(offset + size <= len(data), "blob segment truncated")
        payload = data[offset:offset + size]
        offset += size
        _check(_sha(payload) == digest, "blob segment digest")
        seen += size
        supplements.append((digest, payload))
    _check(offset == len(data), "blob trailing bytes")
    _check(seen == supplement_bytes, "blob supplement bytes")
    return index, supplements


def pack(work, index):
    """Return the deterministic blob: the index plus the de-duplicated remainder."""
    root = _canonical_root(work)
    rows = _parse_index(index)
    kit = _load_kit()
    bundle, payload, parts, source, rollback = _sealed(root)
    _, missing = _collect(bundle, payload, parts, source, rollback, rows, kit)
    _check_remainder(missing)
    supplements = []
    total = 0
    for digest, names in missing.items():
        data = _read_pinned(root / names[0], digest, label="supplement")
        total += len(data)
        supplements.append((digest, data))
    _check(total == REMAINDER_BYTES, "supplement bytes")
    return _encode(index, supplements)


def restore(work, blob):
    """Return the verified path -> content map in index order; no disk writes."""
    root = _canonical_root(work)
    index, supplements = _decode(blob)
    rows = _parse_index(index)
    kit = _load_kit()
    bundle, payload, parts, source, rollback = _sealed(root)
    found, missing = _collect(bundle, payload, parts, source, rollback, rows, kit)
    _check_remainder(missing)
    _check([digest for digest, _ in supplements] == list(missing), "blob supplement order")
    for digest, data in supplements:
        found[digest] = data
        del missing[digest]
    _check(not missing, "restore incomplete")
    files = {}
    total = 0
    for digest, name in rows:
        data = found[digest]
        files[name] = data
        total += len(data)
    _check(len(files) == INDEX_LINES, "restored paths")
    _check(total == TOTAL_BYTES, "restored bytes")
    return files
