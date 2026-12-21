"""Reassemble the pinned K11 source kit without extracting untrusted paths."""
import argparse
import hashlib
import io
import json
import lzma
import os
from pathlib import Path
import sys
import tarfile

VOLUMES = {
    "C.tar.xz": (10216324, "abb45c98c1eb21f98f0fc28c2a6bfa0e0374b94de9af67a5db113d1b46848457"),
    "ui6.tar.xz": (2969012, "7ca8e71df4db5c23fcc27ed6d3edf05fc0ae758ef687c602b8d46dc05bdd8a91"),
}
MANIFEST = "6fac3f4b537822673c5e462a781f2ac11c89354c494b04646a9a1a3261afc74b"
TAR = "101367e4f664e610d911a1b1570406dd6b6db71a826736e390aa7ef0f086357e"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check(value, label):
    if not value:
        raise ValueError(label)


def sources(root, wanted):
    found = {}
    for name, (size, expected) in VOLUMES.items():
        path = root / name
        check(path.is_file() and not path.is_symlink() and path.stat().st_size == size, name)
        data = path.read_bytes()
        check(digest(data) == expected, name)
        with tarfile.open(fileobj=io.BytesIO(data), mode="r|xz") as archive:
            for item in archive:
                if item.isfile() and item.size in wanted:
                    payload = archive.extractfile(item).read()
                    key = digest(payload)
                    if key in wanted[item.size]:
                        found[key] = payload
    return found


def assemble(root, stream, capture=False):
    inventory = stream.readline(100000)
    check(inventory.endswith(b"\n") and digest(inventory[:-1]) == MANIFEST, "inventory")
    pins = json.loads(inventory)["pins"]
    wanted = {}
    for pin in pins.values():
        wanted.setdefault(pin["bytes"], set()).add(pin["sha256"])
    base = sources(root, wanted)
    files = {"inventory.json": inventory[:-1]}
    # Missing entries follow inventory order; no paths from either volume are restored.
    delta = bytearray(inventory)
    missing = 0
    for name, pin in pins.items():
        size, key = pin["bytes"], pin["sha256"]
        data = stream.read(size) if capture or key not in base else base[key]
        check(len(data) == size and digest(data) == key, name)
        if key not in base:
            delta.extend(data)
            missing += 1
        files[name] = data
    check(not stream.read(1), "trailing bytes")
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w", format=tarfile.GNU_FORMAT) as archive:
        for name, data in sorted(files.items()):
            info = tarfile.TarInfo(name)
            info.size, info.mode = len(data), 0o400
            archive.addfile(info, io.BytesIO(data))
    raw = output.getvalue()
    check(len(files) == 644 and len(raw) == 15636480 and digest(raw) == TAR, "source kit")
    return raw, delta, missing


def unpack_delta(path, limit):
    check(path.is_file() and not path.is_symlink()
          and path.stat().st_size <= limit * 1024, "delta size")
    data = path.read_bytes()
    dec = lzma.LZMADecompressor(format=lzma.FORMAT_XZ, memlimit=32 << 20)
    body = dec.decompress(data, max_length=10 << 20)
    check(dec.eof and not dec.unused_data, "delta frame")
    return digest(data), io.BytesIO(body)


def original_and_rollback(root, raw, extra):
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as kit:
        rows = json.load(kit.extractfile("build/rows.json"))
    wanted = {}
    route = "backend/dist/routes/tradeLedger.js"
    for item in rows:
        if item["path"] == route:
            item["R"] = dict(sha256="4c8e6a14481549bd0300a149f59a71b0a88c910d81dc502fa0aef3ade0162eaa", bytes=7505)
        if item["N"]:
            pin = item["N"]
            wanted.setdefault(pin["bytes"], set()).add(pin["sha256"])
    ledger = json.dumps(rows, separators=(",", ":")).encode()
    check(digest(ledger) == "fa5d3fee62e592750c0f06afe4b346a96f45854e6cf047334c6e8fac1c18480d", "rollback rows")
    sealed = sources(root, wanted)
    check(digest(extra.getbuffer()) == "16c3274c658b3650b023f5489e4269abe1f2467e55b2ed7aad20d5e68221556b",
          "rollback increment")
    files = {"ledger.json": ledger}
    for row in rows:
        name = row["path"]
        if row["N"]:
            files["N/" + name] = sealed[row["N"]["sha256"]]
        if row["R"] and row["R"] != row["N"] and row["R"] != row["C"]:
            pin = row["R"]
            payload = extra.read(pin["bytes"])
            check(digest(payload) == pin["sha256"], name)
            files["delta/" + name] = payload
    check(len(files) == 2759 + 17 + 1 and not extra.read(1), "rollback inventory")
    return files


def verify_dependencies(payload, deps):
    """An expanded cache is acceptable only if it matches every sealed dependency volume."""
    index = (payload.parent / "manifest/bundle.json").read_bytes()
    check(digest(index) == "c6d10f55266291643b98449eca1fcc372a932461897830c1f6bc842b13acc4c6", "volume index")
    roots = ("node_modules", "frontend_modules", "interview_service")
    actual = {}
    for root in roots:
        start = deps / root
        check(start.resolve() == start and start.is_dir(), root)
        for base, dirs, files in os.walk(start):
            for name in dirs + files:
                path = Path(base, name)
                key = path.relative_to(deps).as_posix()
                if path.is_symlink():
                    actual[key] = ("link", os.readlink(path))
                elif not path.is_dir():
                    check(path.is_file(), key)
                    actual[key] = ("file", digest(path.read_bytes()), path.stat().st_mode & 0o111)
    expected = {}
    count = 0
    for item in json.loads(index)["components"]:
        if not item["archive"].startswith(("payload/deps-", "payload/vendor-")):
            continue
        count += 1
        volume = (payload.parent / item["archive"]).read_bytes()
        check(len(volume) == item["bytes"] and digest(volume) == item["sha256"], item["archive"])
        with tarfile.open(fileobj=io.BytesIO(volume), mode="r|xz") as archive:
            for entry in archive:
                if entry.isdir():
                    continue
                key = (Path(item["dest"]) / entry.name).as_posix()
                if entry.issym():
                    value = ("link", entry.linkname)
                else:
                    check(entry.isfile(), key)
                    value = ("file", digest(archive.extractfile(entry).read()), entry.mode & 0o111)
                check(expected.setdefault(key, value) == value and actual.get(key) == value, key)
    check(count == 14 and expected == actual, "dependency set")
    print("E48_DEPENDENCIES", count, len(actual), file=sys.stderr)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("payload", type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--capture", action="store_true")
    mode.add_argument("--delta", type=Path)
    parser.add_argument("--tar", action="store_true")
    parser.add_argument("--rollback", type=Path)
    parser.add_argument("--deps", type=Path)
    args = parser.parse_args()
    if args.deps:
        verify_dependencies(args.payload, args.deps)
    if args.capture:
        check(not args.tar and not args.rollback, "incompatible modes")
        _, delta, _ = assemble(args.payload, sys.stdin.buffer, capture=True)
        sys.stdout.buffer.write(lzma.compress(delta, preset=3))
        return
    delta_hash, body = unpack_delta(args.delta, 600)
    raw, _, missing = assemble(args.payload, body)
    rollback_hash = None
    if args.rollback:
        rollback_hash, extra = unpack_delta(args.rollback, 96)
        files = original_and_rollback(args.payload, raw, extra)
    if args.tar and args.rollback:
        with tarfile.open(fileobj=sys.stdout.buffer, mode="w|", format=tarfile.GNU_FORMAT) as archive:
            files["source.tar"] = raw
            for name, payload in sorted(files.items()):
                info = tarfile.TarInfo(name)
                info.size, info.mode = len(payload), 0o400
                archive.addfile(info, io.BytesIO(payload))
    elif args.tar:
        sys.stdout.buffer.write(raw)
    else:
        print(json.dumps(dict(bytes=len(raw), tar=digest(raw), files=644, inventory=MANIFEST,
                              base=643-missing, missing=missing, delta=delta_hash, rollback=rollback_hash)))


if __name__ == "__main__":
    main()
