"""Offline delivery of the pinned 127 source tar and the planner recompute materials.

No CLI. pack_delivery and receive_delivery never write to disk
(they do read the original files); save_delivery and load_delivery are the only landing
path and take a borrowed directory handle, never a path.
pack_delivery needs the full work root, because planner_support.pack fills the expected
remainder from the original tree. receive_delivery needs only the 40 read-only base
materials plus the three objects and never requires the expanded original directory.
Both ends verify the same 40 base materials before anything is returned.
reanchor_source and transition_source apply the pinned C source chain in
private scratch. Neither changes the 127 delivery contract.
"""
import io
import json
import lzma
import os
import stat
import sys
import tarfile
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


# ---- 离线三件落盘与全新进程只读取回：只经借入的目录 fd，不收任意路径 ----
DIR_MODE = 0o700
FILE_MODE = 0o600
READ_BLOCK = 65536


def _directory_info(directory_fd):
    """The borrowed handle must be a private 0700 directory of the current user."""
    ps._check(type(directory_fd) is int, "delivery directory handle")
    try:
        info = os.fstat(directory_fd)
    except OSError:
        raise ValueError("delivery directory unreadable") from None
    ps._check(stat.S_ISDIR(info.st_mode), "delivery directory type")
    ps._check(info.st_uid == os.getuid(), "delivery directory owner")
    ps._check(stat.S_IMODE(info.st_mode) == DIR_MODE, "delivery directory mode")
    return info


def _entry_names(directory_fd):
    """Names inside the directory only: nothing is resolved and no link is followed."""
    try:
        return sorted(os.listdir(directory_fd))
    except OSError:
        raise ValueError("delivery directory listing") from None


def _read_capped(fd, cap, name):
    """Read at most the fixed cap; a longer file is refused without reading it whole."""
    chunks = []
    size = 0
    while True:
        try:
            block = os.read(fd, READ_BLOCK)
        except OSError:
            raise ValueError(name + " read") from None
        if not block:
            break
        chunks.append(block)
        size += len(block)
        ps._check(size <= cap, name + " read cap")
    return b"".join(chunks)


def _read_object(directory_fd, name):
    """One landed object: current user, private 0600, regular, single link, pinned bytes."""
    _, _, packed_bytes, packed_sha = OBJECTS[name]
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC
    try:
        fd = os.open(name, flags, dir_fd=directory_fd)
    except OSError:
        raise ValueError("delivery object: " + name) from None
    try:
        try:
            info = os.fstat(fd)
        except OSError:
            raise ValueError(name + " stat") from None
        ps._check(stat.S_ISREG(info.st_mode), name + " type")
        ps._check(info.st_uid == os.getuid(), name + " owner")
        ps._check(stat.S_IMODE(info.st_mode) == FILE_MODE, name + " mode")
        ps._check(info.st_nlink == 1, name + " links")
        ps._check(info.st_size == packed_bytes, name + " size")
        before = (info.st_ino, info.st_dev, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
        data = _read_capped(fd, packed_bytes, name)
        try:
            after = os.fstat(fd)
        except OSError:
            raise ValueError(name + " stat") from None
        ps._check((after.st_ino, after.st_dev, after.st_size, after.st_mtime_ns,
                   after.st_ctime_ns) == before, name + " changed while reading")
    finally:
        os.close(fd)
    ps._check(len(data) == packed_bytes, name + " packed bytes")
    ps._check(ps._sha(data) == packed_sha, name + " packed digest")
    return data


def _write_object(directory_fd, name, data):
    """Exclusive creation only: no overwrite, no link followed, full write, then sync."""
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC
    try:
        fd = os.open(name, flags, FILE_MODE, dir_fd=directory_fd)
    except OSError:
        raise ValueError("delivery create: " + name) from None
    try:
        try:
            os.fchmod(fd, FILE_MODE)
        except OSError:
            raise ValueError(name + " mode") from None
        view = memoryview(data)
        while view:
            try:
                written = os.write(fd, view[:READ_BLOCK])
            except OSError:
                raise ValueError(name + " write") from None
            ps._check(written > 0, name + " short write")
            view = view[written:]
        try:
            os.fsync(fd)
        except OSError:
            raise ValueError(name + " sync") from None
    finally:
        os.close(fd)


def save_delivery(directory_fd, objects):
    """Land the three pinned objects in a private empty directory; return the read-back dict.

    Every object is verified whole before anything is created. Nothing is deleted, nothing
    is overwritten and no failure is reported as success: the scene is left as it is.
    """
    ps._check(type(objects) is dict, "objects type")
    ps._check(sorted(objects) == sorted(OBJECTS), "object set")
    for name, (_, _, packed_bytes, packed_sha) in OBJECTS.items():
        data = objects[name]
        ps._check(type(data) is bytes, name + " type")
        ps._check(len(data) == packed_bytes, name + " packed bytes")
        ps._check(ps._sha(data) == packed_sha, name + " packed digest")
    _directory_info(directory_fd)
    ps._check(not _entry_names(directory_fd), "delivery directory not empty")
    for name in OBJECTS:
        _write_object(directory_fd, name, objects[name])
    try:
        os.fsync(directory_fd)
    except OSError:
        raise ValueError("delivery directory sync") from None
    return load_delivery(directory_fd)


def load_delivery(directory_fd):
    """Read back the complete three objects; the borrowed handle is never closed."""
    _directory_info(directory_fd)
    ps._check(_entry_names(directory_fd) == sorted(OBJECTS), "delivery object set")
    return {name: _read_object(directory_fd, name) for name in OBJECTS}

# ---- 127 实装最小输入清单与只读取件：唯一信任源是两份清单自身的摘要 ----
# The 107 input table is the only path authority and the 127 plan only supplies the five
# tool digests: no outside digest and no outside path list is ever accepted.
ASSEMBLY_INPUTS = "bplus/assembly-107.inputs.sha256"
ASSEMBLY_INPUTS_SHA = "45af2a93a58f4609ab7c9b046cc4e8c14cb0d9d49c15b8236ab5e737078bf124"
ASSEMBLY_INPUTS_BYTES = 2954
ASSEMBLY_PLAN = "bplus/assembly-127.json"
ASSEMBLY_PLAN_SHA = "9ebfe633b8b2e104bbac118094b538ac6cb7198cef045b9aceccd37db522d488"
ASSEMBLY_PLAN_BYTES = 1999
ASSEMBLY_ROWS = 27
ASSEMBLY_HEAD = 22
ASSEMBLY_TAIL = 5
ASSEMBLY_FROM_DIR = "e48/plan-a-integration/source-107"
ASSEMBLY_TO_DIR = "e48/plan-a-integration/source-127"
ASSEMBLY_SCOPE = "OFFLINE_ASSEMBLY_ONLY"
ASSEMBLY_BATCH = 127
CAPTURE_PLAN = "bplus/assembly-137.json"
CAPTURE_PLAN_SHA = "6995869a32df4dbc5f4387c776e1d20dfeb3357c73bd3ebbffd1dc72ac6d2f6a"
CAPTURE_PLAN_BYTES = 7428
CAPTURE_TO_DIR = "e48/plan-a-integration/source-137"
ROW_PLAN = "bplus/assembly-144.json"
ROW_PLAN_SHA = "51a4272c5b4cfc62f27b336577c31e36e205878a3bdd8733a203eed0bd89b2ae"
ROW_PLAN_BYTES = 7428
ROW_TO_DIR = "e48/plan-a-integration/source-144"
CHANNEL_PLAN = "bplus/assembly-151.json"
CHANNEL_PLAN_SHA = "8f800431ed77eb5d21169ac7f6394262d10bdee9385229a134063e4a3081a043"
CHANNEL_PLAN_BYTES = 8305
CHANNEL_TO_DIR = "e48/plan-a-integration/source-151"
SLEEVE_PLAN = "bplus/assembly-175.json"
SLEEVE_PLAN_SHA = "d4fedc599ee47f750f3545ed06b3b03a3fe2326e0395ab6b1a49a800ea03ebd2"
SLEEVE_PLAN_BYTES = 9159
SLEEVE_TO_DIR = "e48/plan-a-integration/source-175"
REANCHOR_PLAN = "bplus/assembly-185.json"
REANCHOR_PLAN_SHA = "5648bdafe25b312c68b23546a04ee3b3e0b5afc3f4dedb09dd01a5d5fdf266f8"
REANCHOR_PLAN_BYTES = 10349
REANCHOR_TO_DIR = "e48/plan-a-integration/source-185"
REANCHOR_SOURCE_SHA = "50262019bacb3388740f6c13b2f6d0fbb2ef0452f03d282adc91e346c790aafd"
TRANSITION_PLAN = "bplus/assembly-242.json"
TRANSITION_PLAN_SHA = "ef08cbe9ac3d0081a0ea7354ea2442ce782d2240da99c8a11305a3e70083c1dc"
TRANSITION_PLAN_BYTES = 11818
TRANSITION_TO_DIR = "e48/plan-a-integration/source-242"
TRANSITION_SOURCE_SHA = "a12538f45c965e89def09a198a205961f2fbbc7ee8e73e5582a54128fc36d92b"
# The declared driver must be exactly the pinned bplus-check.sh digest, nothing else.
ASSEMBLY_DRIVER_TOOL = "bplus-check.sh"
# e48 sources must be read-only single-link files; d47 old volumes may carry hard links.
ASSEMBLY_SOURCE_PREFIX = "e48/"
ASSEMBLY_LIMIT = 230 * 1024 * 1024


def _assembly_inputs():
    """The pinned 107 input table, verified by its own digest: exactly 27 strict rows."""
    data = ps._read_pinned(HERE / ASSEMBLY_INPUTS, ASSEMBLY_INPUTS_SHA, ASSEMBLY_INPUTS_BYTES,
                           label="assembly inputs")
    rows = _parse_table(data, "assembly inputs")
    ps._check(len(rows) == ASSEMBLY_ROWS, "assembly inputs rows")
    return rows


def _assembly_tools(capture):
    """Only accept the pinned receipt for the selected set of five tools."""
    if capture is True:
        path, sha, size, expected, directory = CAPTURE_PLAN, CAPTURE_PLAN_SHA, CAPTURE_PLAN_BYTES, 137, CAPTURE_TO_DIR
    elif capture is False:
        path, sha, size = ASSEMBLY_PLAN, ASSEMBLY_PLAN_SHA, ASSEMBLY_PLAN_BYTES
        expected, directory = ASSEMBLY_BATCH, ASSEMBLY_TO_DIR
    elif type(capture) is str and capture == "channel":
        path, sha, size = CHANNEL_PLAN, CHANNEL_PLAN_SHA, CHANNEL_PLAN_BYTES
        expected, directory = 151, CHANNEL_TO_DIR
    elif type(capture) is str and capture == "sleeves":
        path, sha, size = SLEEVE_PLAN, SLEEVE_PLAN_SHA, SLEEVE_PLAN_BYTES
        expected, directory = 175, SLEEVE_TO_DIR
    elif type(capture) is str and capture == "reanchor":
        path, sha, size = REANCHOR_PLAN, REANCHOR_PLAN_SHA, REANCHOR_PLAN_BYTES
        expected, directory = 185, REANCHOR_TO_DIR
    elif type(capture) is str and capture == "transition":
        path, sha, size = TRANSITION_PLAN, TRANSITION_PLAN_SHA, TRANSITION_PLAN_BYTES
        expected, directory = 242, TRANSITION_TO_DIR
    else:
        ps._check(type(capture) is str and capture == "row", "assembly capture flag")
        path, sha, size, expected, directory = ROW_PLAN, ROW_PLAN_SHA, ROW_PLAN_BYTES, 144, ROW_TO_DIR
    data = ps._read_pinned(HERE / path, sha, size, label="assembly plan")
    try:
        plan = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise ValueError("assembly plan encoding") from None
    ps._check(type(plan) is dict, "assembly plan type")
    ps._check(plan.get("scope") == ASSEMBLY_SCOPE, "assembly plan scope")
    batch = plan.get("batch")
    ps._check(type(batch) is int and batch == expected, "assembly plan batch")
    tools = plan.get("tools")
    ps._check(type(tools) is dict and len(tools) == ASSEMBLY_TAIL, "assembly plan tools")
    for name, digest in tools.items():
        ps._check(type(name) is str and name and "/" not in name and ps._valid_name(name),
                  "assembly plan tool name")
        ps._check(type(digest) is str and len(digest) == 64
                  and all(char in ps.HEX for char in digest), "assembly plan tool digest")
    driver = plan.get("driver")
    ps._check(type(driver) is str and len(driver) == 64
              and all(char in ps.HEX for char in driver), "assembly plan driver")
    ps._check(driver == tools.get(ASSEMBLY_DRIVER_TOOL), "assembly plan driver pin")
    return tools, directory


def _assembly_pairs(capture):
    """The 27 installation inputs as (digest, relative path) in manifest order."""
    tools, directory = _assembly_tools(capture)
    rows = _assembly_inputs()
    ps._check(len(rows) == ASSEMBLY_HEAD + ASSEMBLY_TAIL, "assembly row split")
    pairs = []
    seen = set()
    for digest, name in rows[:ASSEMBLY_HEAD]:
        ps._check(name not in seen, "assembly duplicate path: " + name)
        seen.add(name)
        pairs.append((digest, name))
    tail = []
    for _, name in rows[ASSEMBLY_HEAD:]:
        parent, slash, base = name.rpartition("/")
        ps._check(slash == "/" and parent == ASSEMBLY_FROM_DIR and base and "/" not in base,
                  "assembly tail path: " + name)
        ps._check(base not in tail, "assembly tail duplicate: " + base)
        ps._check(base in tools, "assembly tail tool: " + base)
        tail.append(base)
    ps._check(len(tail) == ASSEMBLY_TAIL, "assembly tail rows")
    ps._check(sorted(tail) == sorted(tools), "assembly tool set")
    for base in tail:
        name = directory + "/" + base
        ps._check(name not in seen, "assembly duplicate path: " + name)
        seen.add(name)
        pairs.append((tools[base], name))
    ps._check(len(pairs) == ASSEMBLY_ROWS, "assembly pairs")
    return pairs


def assembly_manifest(*, capture=False):
    """Return the selected five-tool manifest; transition selects 242, reanchor 185.

    The first 22 lines are the 107 table lines themselves; the last five keep the 107
    tail order and use the selected receipt's directory and tool digests.
    """
    return "".join(digest + "  " + name + "\n"
                   for digest, name in _assembly_pairs(capture)).encode("utf-8")


def _private_root(work):
    """A canonical absolute real directory of mine alone: owner and exact 0700."""
    try:
        root = ps._canonical_root(work)
        info = root.stat()
    except TypeError:
        raise ValueError("work root type") from None
    except OSError:
        raise ValueError("work root unreadable") from None
    ps._check(info.st_uid == os.getuid(), "work root owner")
    ps._check(stat.S_IMODE(info.st_mode) == DIR_MODE, "work root mode")
    return root


def _read_material(root, name, digest, strict, used):
    """One installation input: regular, mine, metadata before and after, budget, digest."""
    path = root / name
    try:
        info = path.lstat()
    except OSError:
        raise ValueError("material unreadable: " + name) from None
    ps._check(stat.S_ISREG(info.st_mode), "material type: " + name)
    ps._check(info.st_uid == os.getuid(), "material owner: " + name)
    if strict:
        ps._check(info.st_nlink == 1, "material links: " + name)
        ps._check((stat.S_IMODE(info.st_mode) & 0o222) == 0, "material writable: " + name)
    ps._check(used + info.st_size < ASSEMBLY_LIMIT, "material size budget: " + name)
    before = (info.st_ino, info.st_dev, info.st_size, info.st_mtime_ns, info.st_ctime_ns,
              info.st_nlink, stat.S_IMODE(info.st_mode), info.st_uid)
    data = ps._read_pinned(path, digest, info.st_size, label="material " + name)
    try:
        later = path.lstat()
    except OSError:
        raise ValueError("material unreadable: " + name) from None
    after = (later.st_ino, later.st_dev, later.st_size, later.st_mtime_ns, later.st_ctime_ns,
             later.st_nlink, stat.S_IMODE(later.st_mode), later.st_uid)
    ps._check(after == before, "material changed while reading: " + name)
    return data


def assembly_materials(work, *, capture=False):
    """Verify the 27 installation inputs in a private root; return {relative path: bytes}.

    Nothing is written and the directory is never changed: the caller lands the returned
    mapping in a new root and reads it back. The default is 127; capture=True selects
    the 137 tools, "row" selects 144, "channel" selects 151, "sleeves" selects 175, "reanchor" selects 185,
    and "transition" selects 242. No cross-version fallback.
    """
    root = _private_root(work)
    files = {}
    used = 0
    for digest, name in _assembly_pairs(capture):
        data = _read_material(root, name, digest, name.startswith(ASSEMBLY_SOURCE_PREFIX), used)
        used += len(data)
        files[name] = data
    ps._check(len(files) == ASSEMBLY_ROWS, "materials paths")
    ps._check(used < ASSEMBLY_LIMIT, "materials total")
    return files


def reanchor_source(history):
    return _candidate_source(history, transition=False)


def transition_source(history):
    return _candidate_source(history, transition=True)


def _candidate_source(history, *, transition):
    """Return a C source tar from receive_delivery's verified 127 tar.

    No work-tree or deployment writes. The existing patcher needs an isolated
    private /tmp. Historical build helpers and R binaries stay in their kits.
    """
    ps._check(type(history) is bytes and len(history) == OBJECTS["source.tar.xz"][0]
              and ps._sha(history) == OBJECTS["source.tar.xz"][1], "history source")
    import bplus_sources as src

    pinned = ps._read_pinned(HERE / REANCHOR_PLAN, REANCHOR_PLAN_SHA,
                             REANCHOR_PLAN_BYTES, label="assembly plan")
    plan = json.loads(pinned)["plan"]
    with tarfile.open(fileobj=io.BytesIO(history), mode="r:") as tar:
        original = src.old._collect(tar)
    files = {k: v for k, v in original.items() if k.startswith("C/")}
    ps._check(len(files) == src.H["files"], "history count")
    scope = src.H["scope"]
    total = src.H["sourceBytes"]
    for key, parts in (
        ("capture", ("capture-confirm.patch", "capture-row.patch")),
        ("channel", ("review-channel.patch",)),
        ("sleeves", ("review-sleeves.patch",)),
        ("reanchor", ("reanchor-link.patch",)),
    ):
        step = plan[key]
        ps._check(scope == step["base"]["source"], "source chain")
        patch = b"".join(src._read(part) for part in parts)
        ps._check(ps._sha(patch) == step["patch"], "source patch")
        edits = step["sources"] if key == "reanchor" else [step["source"]]
        targets = []
        for edit in edits:
            name = edit["path"]
            ps._check(name in files and len(files[name]) == edit["before"]["bytes"], "source file")
            targets.append((name[2:], edit["before"]["sha256"], edit["after"]["sha256"]))
            total += edit["after"]["bytes"] - edit["before"]["bytes"]
        expected = plan["source"] if key == "reanchor" else step["source"]["scope"]
        spec = dict(targets=targets, prior=len(files), files=len(files), support=0,
                    sourceBytes=total, scope=expected)
        scope = src._apply_pinned_sources(files, spec, patch, prefixed=True)

    if transition:
        pinned = ps._read_pinned(HERE / TRANSITION_PLAN, TRANSITION_PLAN_SHA,
                                 TRANSITION_PLAN_BYTES, label="assembly plan")
        current = json.loads(pinned)["plan"]
        delta = current["transition"]
        ps._check(scope == delta["base"]["source"] and
                  plan["contract"]["rows"] == delta["base"]["rows"], "transition parent")
        patch = src._read("transition-review.patch") + src._read("position-select.patch")
        ps._check(ps._sha(patch) == delta["patch"], "transition patch")
        added = "frontend/src/components/review/TransitionReview.tsx"
        targets = []
        for edit in delta["sources"]:
            name = edit["path"]
            pre, post = edit["before"], edit["after"]
            if name == "C/" + added:
                ps._check(pre is None and name not in files, "transition addition")
            else:
                ps._check(name in files and len(files[name]) == pre["bytes"], "transition file")
                total -= pre["bytes"]
            targets.append((name[2:], pre and pre["sha256"], post["sha256"]))
            total += post["bytes"]
        spec = dict(targets=targets, prior=len(files), files=delta["files"],
                    sourceBytes=total, support=0, scope=current["source"])
        scope = src._apply_pinned_sources(files, spec, patch, prefixed=True, added=added)

    tree = {name[2:]: content for name, content in files.items()}
    listing = src.h_manifest(tree)
    ps._check(ps._sha(listing) == scope, "source listing")
    name = "fams-source.sha256"
    result = src.old._write({**tree, name: listing})
    src.old._audit(result, tree, listing, name)
    expected = TRANSITION_SOURCE_SHA if transition else REANCHOR_SOURCE_SHA
    ps._check(ps._sha(result) == expected, "source archive")
    return result
