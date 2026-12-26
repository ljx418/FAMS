# c84_bundle.py —— P36：C84 有效源码内存交付器；只读输入、只内存产出，不写盘不联网不导出原文。
import base64
import hashlib
import io
import json
import sys
import tarfile

SCHEMA = 'fams.c84.source-bundle.v1'
SRC = 'C/'
INV = 'inventory.json'
MAN = 'c84-manifest.sha256'
RAW_BYTES = 15636480
RAW_SHA = '101367e4f664e610d911a1b1570406dd6b6db71a826736e390aa7ef0f086357e'
INV_SHA = '6fac3f4b537822673c5e462a781f2ac11c89354c494b04646a9a1a3261afc74b'
SRC_SHA = 'f22766e133ecf06166828b50b68b4382702db44b9124667f3b5485c92381ddf8'
SRC_COUNT = 621
SUP_COUNT = 22
SRC_BYTES = 13673122
REPLACED = 7
LIMIT = 4 * 1024 * 1024
LF = chr(10)
BS = chr(92)
HEX = '0123456789abcdef'


class Refused(Exception):
    pass


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _is_sha(value):
    return isinstance(value, str) and len(value) == 64 and all(c in HEX for c in value)


def _safe_name(name):
    if not isinstance(name, str) or not name or name.startswith('/') or BS in name or ':' in name or not name.isprintable():
        return False
    return all(part not in ('', '.', '..') for part in name.split('/'))


def _line(digest, name):
    return digest + '  ' + name + LF


def _collect(tar):
    files = {}
    for info in tar.getmembers():
        if not _safe_name(info.name) or info.name in files or not info.isreg():
            raise Refused
        files[info.name] = tar.extractfile(info).read()
    return files


def _read(raw):
    if len(raw) != RAW_BYTES or _sha(raw) != RAW_SHA:
        raise Refused
    try:
        tar = tarfile.open(fileobj=io.BytesIO(raw), mode='r:')
    except Exception:
        raise Refused
    with tar:
        return _collect(tar)


def _inventory(files):
    if INV not in files or _sha(files[INV]) != INV_SHA:
        raise Refused
    try:
        doc = json.loads(files[INV].decode('utf-8'), object_pairs_hook=_pairs)
    except Exception:
        raise Refused
    pins = doc.get('pins') if isinstance(doc, dict) else None
    if not isinstance(pins, dict) or len(pins) != len(files) - 1:
        raise Refused
    for name, pin in pins.items():
        if name == INV or name not in files or not isinstance(pin, dict):
            raise Refused
        if type(pin.get('bytes')) is not int or pin['bytes'] != len(files[name]):
            raise Refused
        if not _is_sha(pin.get('sha256')) or pin['sha256'] != _sha(files[name]):
            raise Refused


def _apply(files, sources, replacements):
    if not isinstance(replacements, dict) or len(replacements) != REPLACED:
        raise Refused
    known = set(sources)
    for name, content in replacements.items():
        if name not in known or not isinstance(content, (bytes, bytearray)):
            raise Refused
        if bytes(content) == files[name]:
            raise Refused
        files[name] = bytes(content)


def _write(entries):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode='w:', format=tarfile.GNU_FORMAT) as tar:
        for name in sorted(entries):
            info = tarfile.TarInfo(name)
            info.size = len(entries[name])
            info.mtime = 0
            info.mode = 0o400
            tar.addfile(info, io.BytesIO(entries[name]))
    return buf.getvalue()


def _audit(out_tar, entries, manifest, manifest_name=MAN):
    try:
        tar = tarfile.open(fileobj=io.BytesIO(out_tar), mode='r:')
    except Exception:
        raise Refused
    seen = {}
    with tar:
        for info in tar.getmembers():
            if not _safe_name(info.name) or info.name in seen or not info.isreg():
                raise Refused
            if info.mtime != 0 or info.mode != 0o400 or info.uid or info.gid or info.linkname:
                raise Refused
            seen[info.name] = tar.extractfile(info).read()
    if manifest_name in entries or list(seen) != sorted(
            [*entries, manifest_name]):
        raise Refused
    for name, data in entries.items():
        if seen[name] != data:
            raise Refused
    expected = ''.join(_line(_sha(seen[n]), n)
        for n in seen if n != manifest_name).encode('utf-8')
    if seen[manifest_name] != manifest or manifest != expected:
        raise Refused


def build(raw, replacements):
    files = _read(raw)
    _inventory(files)
    names = [n for n in files if n != INV]
    sources = sorted(n for n in names if n.startswith(SRC))
    supports = sorted(n for n in names if not n.startswith(SRC))
    if len(sources) != SRC_COUNT or len(supports) != SUP_COUNT:
        raise Refused
    _apply(files, sources, replacements)
    if sum(len(files[n]) for n in sources) != SRC_BYTES:
        raise Refused
    listing = ''.join(_line(_sha(files[n]), n[len(SRC):]) for n in sources)
    if _sha(listing.encode('utf-8')) != SRC_SHA:
        raise Refused
    entries = {n: files[n] for n in sources + supports}
    manifest = ''.join(_line(_sha(entries[n]), n) for n in sorted(entries)).encode('utf-8')
    entries[MAN] = manifest
    out_tar = _write(entries)
    _audit(out_tar, {n: files[n] for n in sources + supports}, manifest)
    return out_tar, {
        'schema': SCHEMA,
        'sourceCount': SRC_COUNT,
        'supportCount': SUP_COUNT,
        'sourceBytes': SRC_BYTES,
        'replaced': REPLACED,
        'sourceSha256': SRC_SHA,
        'manifestSha256': _sha(manifest),
        'archiveSha256': _sha(out_tar),
        'archiveBytes': len(out_tar),
    }


def _pairs(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise Refused
        out[key] = value
    return out


def _parse_payload(blob):
    if len(blob) > LIMIT:
        raise Refused
    body = blob[:-1] if blob.endswith(LF.encode()) else blob
    if not body or body != body.strip():
        raise Refused
    try:
        doc = json.loads(body.decode('utf-8'), object_pairs_hook=_pairs)
    except Exception:
        raise Refused
    if not isinstance(doc, dict):
        raise Refused
    out = {}
    for key, value in doc.items():
        if not isinstance(value, str):
            raise Refused
        try:
            out[key] = base64.b64decode(value, validate=True)
            if base64.b64encode(out[key]).decode('ascii') != value:
                raise Refused
        except Exception:
            raise Refused
    return out


def main():
    if len(sys.argv) != 1:
        raise Refused
    data = sys.stdin.buffer.read(RAW_BYTES + LIMIT + 1)
    if len(data) < RAW_BYTES:
        raise Refused
    _, summary = build(data[:RAW_BYTES], _parse_payload(data[RAW_BYTES:]))
    sys.stdout.write(json.dumps(summary, sort_keys=True) + LF)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.stdout.write('C84_BUNDLE_REFUSED' + LF)
        sys.exit(1)
