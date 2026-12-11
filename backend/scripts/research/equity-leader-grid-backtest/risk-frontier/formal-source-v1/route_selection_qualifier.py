#!/usr/bin/env python3
"""DATA-ROUTE-EVIDENCE-QUALIFIER / C0 offline qualifier for the data-route selection.

Scope (frozen contract 755, stage DATA-ROUTE-EVIDENCE-QUALIFIER / C0):

* Offline only. No socket is opened, no DNS resolver is called and no application
  module, Prisma client, business database or service is imported. Only the Python
  standard library is used.
* Reads the five already-promoted public raw inputs of 756 (SHA256 pinned), parses
  the real SZSE xlsx row by row with a safe ZIP/XML reader, parses the two real
  Tencent raw daily rows, and emits row-level evidence with explicit unknowns.
* Never upgrades the current SZSE roster into a historical mother set, never treats
  the SZSE `所属行业` column as JR/T0020-2024, never infers an industry from a code
  prefix, never computes a return and never claims formal data or PIT acceptance.
* The TDX day parser and the fixed 20261028 download entry point live in
  `tdx_day_probe.py`; this module only owns the shared safe ZIP/XML helpers so that
  the two new components cannot drift apart.

Every refusal is a fail-closed exception carrying a stable reason code.
"""
from __future__ import annotations

import hashlib
import io
import json
import math
import os
import re
import struct
import sys
import warnings
import zipfile
import xml.etree.ElementTree as ET
from datetime import date, timedelta
from pathlib import Path

# --------------------------------------------------------------------------- identity

REPO = Path(__file__).resolve().parents[6]
DOC_RELATIVE = "docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux"
CHECKPOINT_RELATIVE = DOC_RELATIVE + "/CURRENT_STAGE_CHECKPOINT.md"
CONTRACT_RELATIVE = DOC_RELATIVE + "/755_DATA_ROUTE_SELECTION_FROZEN_CONTRACT.md"
INPUTS_RELATIVE = DOC_RELATIVE + "/756_ROUTE_SELECTION_INPUT_MANIFEST.json"
PLAN_RELATIVE = DOC_RELATIVE + "/757_TDX_DAY_PROBE_EXACT_PLAN.json"
UPSTREAM_RELATIVE = DOC_RELATIVE + "/752_GITHUB_SOURCE_PROBE_ACTUAL_EVIDENCE.json"
DEFINITIONS_RELATIVE = DOC_RELATIVE + "/281_PHASE_3_3_FORMAL_DEFINITIONS.json"
SECTION_HEADING = "## 当前数据路线选型"

CONTRACT_SHA256 = "45fafc846b96f585f6b86049b0a43fb3aa69b5bb7e30a8cf6573f49f868907db"
INPUTS_SHA256 = "773e964a4ae8d449cd3df962416fe6dc5f1717cda4e0aee0c577700f9fa889a9"
PLAN_SHA256 = "e3b0af29353749622cfa9f14203f099c1b9709022717c4b725eb725b2d56879a"
UPSTREAM_SHA256 = "bb08756a53bf5df63f4864115dd8022edc8869b1c6ffb6fbf5f0d7ecd529ccfd"
DEFINITIONS_SHA256 = "9b91c8661fb0d37f2703c4e12fe7354cb6594f1ca130a280beb172a92276a5d0"

# 755 Q4 hard limits.
ZIP_MAX_ENTRIES = {"xlsx": 128, "tdx": 32}
COMPRESSED_BYTES_MAX = 8 * 1024 * 1024
EXPANDED_TOTAL_MAX = 64 * 1024 * 1024
ENTRY_BYTES_MAX = 32 * 1024 * 1024
XML_SELECTED_MAX = 32 * 1024 * 1024

# 755 Q2 column aliases. Exact match only; an unknown header blocks that field.
ALIASES = {
    "code": ("A股代码", "证券代码"),
    "name": ("A股简称", "证券简称"),
    "listingDate": ("A股上市日期", "上市日期"),
    "industry": ("所属行业",),
}
REQUIRED_FIELDS = ("code", "name", "listingDate", "industry")

TENCENT_SYMBOL = "sh600519"
TENCENT_DATES = ("2026-10-27", "2026-10-28")
# Provider array order of the `day` block: [date, open, close, high, low, volume].
TENCENT_DAY_ORDER = ("date", "open", "close", "high", "low", "volume")

XMLNS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
RNS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


class Refusal(Exception):
    """Fail-closed refusal with a stable reason code."""

    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(code + (": " + detail if detail else ""))
        self.code = code
        self.detail = detail


def digest(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def strict_json(data: bytes):
    """Strict JSON: duplicate keys and non-standard constants are refused."""
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError("duplicate JSON key")
            result[key] = value
        return result

    def constant(name):
        raise ValueError("nonstandard JSON constant")

    return json.loads(data.decode("utf-8"), object_pairs_hook=pairs, parse_constant=constant)


def canonical_bytes(value) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


# ------------------------------------------------------------------ authority binding


def authority_fields(repo: Path = REPO) -> dict:
    """Read the current `数据路线选型` authority block of the checkpoint."""
    text = (repo / CHECKPOINT_RELATIVE).read_text(encoding="utf-8")
    if text.count(SECTION_HEADING) != 1:
        raise Refusal("CHECKPOINT_SECTION", "the route selection section is not unique")
    block = text.split(SECTION_HEADING, 1)[1].split("\n## ", 1)[0]
    fields = {}
    for key, value in re.findall(r"^- ([A-Za-z][A-Za-z0-9]*): `([^`]+)`\s*$", block, re.M):
        if key in fields:
            raise Refusal("CHECKPOINT_DUPLICATE_FIELD", key)
        fields[key] = value
    return fields


def _require_file(repo: Path, relative: str, expected_sha: str | None = None) -> bytes:
    path = repo / relative
    if path.is_symlink() or not path.is_file():
        raise Refusal("INPUT_NOT_A_REGULAR_FILE", relative)
    raw = path.read_bytes()
    if expected_sha is not None and digest(raw) != expected_sha:
        raise Refusal("INPUT_HASH_MISMATCH", relative)
    return raw


def bind_inputs(repo: Path = REPO, input_dir: Path | None = None) -> dict:
    """Bind every promoted input to its frozen identity (755 Q1)."""
    fields = authority_fields(repo)
    if fields.get("routeSelectionContract") != Path(CONTRACT_RELATIVE).name:
        raise Refusal("CHECKPOINT_CONTRACT_NOT_NAMED")
    if fields.get("routeSelectionContractSha256") != CONTRACT_SHA256:
        raise Refusal("CHECKPOINT_CONTRACT_SHA")
    if fields.get("routeSelectionInputs") != Path(INPUTS_RELATIVE).name:
        raise Refusal("CHECKPOINT_INPUTS_NOT_NAMED")
    if fields.get("routeSelectionInputsSha256") != INPUTS_SHA256:
        raise Refusal("CHECKPOINT_INPUTS_SHA")
    if fields.get("routeSelectionTdxPlan") != Path(PLAN_RELATIVE).name:
        raise Refusal("CHECKPOINT_TDX_PLAN_NOT_NAMED")
    if fields.get("routeSelectionTdxPlanSha256") != PLAN_SHA256:
        raise Refusal("CHECKPOINT_TDX_PLAN_SHA")
    _require_file(repo, CONTRACT_RELATIVE, CONTRACT_SHA256)
    manifest_raw = _require_file(repo, INPUTS_RELATIVE, INPUTS_SHA256)
    _require_file(repo, PLAN_RELATIVE, PLAN_SHA256)
    upstream_raw = _require_file(repo, UPSTREAM_RELATIVE, UPSTREAM_SHA256)
    definitions_raw = _require_file(repo, DEFINITIONS_RELATIVE, DEFINITIONS_SHA256)
    manifest = strict_json(manifest_raw)
    upstream = strict_json(upstream_raw)
    if manifest.get("upstreamEvidenceSha256") != UPSTREAM_SHA256:
        raise Refusal("MANIFEST_UPSTREAM_MISMATCH")
    if manifest.get("formalDefinitionsSha256") != DEFINITIONS_SHA256:
        raise Refusal("MANIFEST_DEFINITIONS_MISMATCH")
    root = Path(input_dir) if input_dir is not None else repo / manifest["inputRoot"]
    files = []
    for entry in manifest["files"]:
        path = root / Path(entry["path"]).name
        if path.is_symlink() or not path.is_file():
            raise Refusal("INPUT_MISSING", entry["path"])
        raw = path.read_bytes()
        if len(raw) != entry["bytes"] or digest(raw) != entry["sha256"]:
            raise Refusal("INPUT_BYTES_OR_HASH_MISMATCH", entry["path"])
        files.append({
            "path": entry["path"],
            "bytes": len(raw),
            "sha256": digest(raw),
            "role": entry.get("role", ""),
            "sourcePath": entry.get("sourcePath", ""),
        })
    requests = {item["requestId"]: item for item in upstream.get("actualRequestMetadata", [])}
    bodies = {}
    for entry in manifest["files"]:
        name = Path(entry["path"]).name
        if name.endswith(".body.partial"):
            bodies[name[: -len(".body.partial")]] = entry
    envelopes = []
    for entry in manifest["files"]:
        if not entry["path"].endswith(".envelope.json"):
            continue
        envelope = strict_json((root / Path(entry["path"]).name).read_bytes())
        origin = requests.get(envelope.get("requestId"))
        if origin is None:
            raise Refusal("ENVELOPE_REQUEST_ID_UNKNOWN", str(envelope.get("requestId")))
        for key in ("url", "httpStatus", "bodyBytes", "bodySha256"):
            if envelope.get(key) != origin.get(key):
                raise Refusal("ENVELOPE_IDENTITY_DRIFT", key + "=" + str(envelope.get("requestId")))
        body_entry = bodies.get(envelope.get("requestId"))
        if body_entry is None:
            raise Refusal("ENVELOPE_BODY_NOT_IN_MANIFEST", entry["path"])
        if (envelope.get("bodySha256") != body_entry["sha256"]
                or envelope.get("bodyBytes") != body_entry["bytes"]):
            raise Refusal("ENVELOPE_BODY_BINDING", entry["path"])
        envelopes.append({
            "requestId": envelope["requestId"],
            "url": envelope["url"],
            "method": envelope.get("method"),
            "httpStatus": envelope.get("httpStatus"),
            "outcome": envelope.get("outcome"),
            "complete": envelope.get("complete"),
            "quarantineReason": envelope.get("quarantineReason"),
            "bodyBytes": envelope.get("bodyBytes"),
            "bodySha256": envelope.get("bodySha256"),
            "tls": envelope.get("tls"),
            "resolvedAddress": envelope.get("resolvedAddress"),
            "networkActions": envelope.get("networkActions"),
            "startedAt": envelope.get("startedAt"),
            "endedAt": envelope.get("endedAt"),
            "boundToUpstreamRequestId": origin["requestId"],
        })
    return {
        "contract": {"path": CONTRACT_RELATIVE, "sha256": CONTRACT_SHA256},
        "inputsManifest": {"path": INPUTS_RELATIVE, "sha256": INPUTS_SHA256},
        "tdxPlan": {"path": PLAN_RELATIVE, "sha256": PLAN_SHA256},
        "upstreamEvidence": {"path": UPSTREAM_RELATIVE, "sha256": UPSTREAM_SHA256},
        "formalDefinitions": {"path": DEFINITIONS_RELATIVE, "sha256": DEFINITIONS_SHA256},
        "qualificationSource": {"path": str(Path(__file__).relative_to(repo)),
                                "sha256": digest(Path(__file__).read_bytes())},
        "inputRoot": manifest["inputRoot"],
        "files": files,
        "envelopes": envelopes,
        "tdxPlannedDate": manifest.get("tdxPlannedDate"),
        "expectedInputFacts": manifest.get("expectedInputFacts", {}),
        "qualificationMustNotInfer": manifest.get("qualificationMustNotInfer", []),
        "formalDataAccepted": False,
        "PITAccepted": False,
        "historicalUniverseAccepted": False,
    }


# --------------------------------------------------------------------- safe ZIP reader


def _entry_is_symlink(info: zipfile.ZipInfo) -> bool:
    return (info.external_attr >> 16) & 0o170000 == 0o120000


def safe_zip_open(raw: bytes, kind: str) -> tuple:
    """Open a ZIP container under the 755 Q4 limits without extracting anything."""
    if len(raw) > COMPRESSED_BYTES_MAX:
        raise Refusal("ZIP_COMPRESSED_BYTES_EXCEEDED", str(len(raw)))
    try:
        archive = zipfile.ZipFile(io.BytesIO(raw))
    except (zipfile.BadZipFile, OSError) as failure:
        raise Refusal("ZIP_NOT_A_VALID_CONTAINER", str(failure))
    infos = archive.infolist()
    if len(infos) > ZIP_MAX_ENTRIES[kind]:
        raise Refusal("ZIP_TOO_MANY_ENTRIES", str(len(infos)))
    compressed_total = 0
    expanded_total = 0
    seen = set()
    meta = []
    for info in infos:
        name = info.filename
        if not name or name.startswith("/") or name.startswith("\\"):
            raise Refusal("ZIP_ABSOLUTE_PATH", name)
        if "\\" in name:
            raise Refusal("ZIP_BACKSLASH_PATH", name)
        if re.match(r"^[A-Za-z]:", name):
            raise Refusal("ZIP_DRIVE_ABSOLUTE_PATH", name)
        if name.startswith("//"):
            raise Refusal("ZIP_UNC_PATH", name)
        if ".." in Path(name).parts:
            raise Refusal("ZIP_PATH_TRAVERSAL", name)
        if info.flag_bits & 0x1:
            raise Refusal("ZIP_ENCRYPTED_ENTRY", name)
        if _entry_is_symlink(info):
            raise Refusal("ZIP_SYMLINK_ENTRY", name)
        if name in seen:
            raise Refusal("ZIP_DUPLICATE_ENTRY", name)
        seen.add(name)
        if info.file_size > ENTRY_BYTES_MAX:
            raise Refusal("ZIP_ENTRY_BYTES_EXCEEDED", name)
        compressed_total += info.compress_size
        expanded_total += info.file_size
        if compressed_total > COMPRESSED_BYTES_MAX:
            raise Refusal("ZIP_COMPRESSED_BYTES_EXCEEDED", name)
        if expanded_total > EXPANDED_TOTAL_MAX:
            raise Refusal("ZIP_EXPANDED_TOTAL_EXCEEDED", name)
        meta.append({
            "name": name,
            "compressedBytes": info.compress_size,
            "expandedBytes": info.file_size,
            "crc32": "%08x" % (info.CRC & 0xFFFFFFFF),
            "encrypted": bool(info.flag_bits & 0x1),
            "isDirectory": info.is_dir(),
        })
    return archive, meta


def safe_zip_read(archive: zipfile.ZipFile, names: list, kind: str) -> dict:
    """Read a closed set of entries, verifying CRC and the selected-XML budget."""
    available = set(archive.namelist())
    selected = []
    total = 0
    for name in names:
        if name not in available:
            raise Refusal("ZIP_REQUIRED_ENTRY_MISSING", name)
        info = archive.getinfo(name)
        data = archive.read(name)  # zipfile verifies the CRC while reading
        if len(data) != info.file_size:
            raise Refusal("ZIP_CRC_OR_SIZE_MISMATCH", name)
        if not data:
            raise Refusal("ZIP_EMPTY_ENTRY", name)
        total += len(data)
        if kind == "xlsx" and total > XML_SELECTED_MAX:
            raise Refusal("XML_SELECTED_BYTES_EXCEEDED", name)
        selected.append((name, data))
    return {"selected": selected, "selectedBytes": total}


def decode_xml_text(name: str, data: bytes) -> str:
    """Decode one XML part with its own declared encoding; an unknown encoding fails closed."""
    if data.startswith(b"\xff\xfe") or data.startswith(b"\xfe\xff"):
        encoding = "utf-16"
    else:
        match = re.match(rb"^\s*<\?xml[^>]*encoding=[\"']([A-Za-z0-9_.:-]+)[\"']", data[:256], re.I)
        encoding = match.group(1).decode("ascii") if match else "utf-8"
    try:
        return data.decode(encoding)
    except (UnicodeDecodeError, LookupError):
        raise Refusal("XML_ENCODING_UNKNOWN", name)


def parse_xml_part(name: str, data: bytes):
    """Parse one XML part; DTDs, entity declarations and external references are refused.

    The DTD and entity scan runs on the decoded text, so a UTF-16 payload cannot slip a
    declaration past an ASCII scan. The original bytes are then parsed, so the parser
    keeps honouring the declared encoding.
    """
    text = decode_xml_text(name, data)
    upper = text.upper()
    if "<!DOCTYPE" in upper or "<!ENTITY" in upper:
        raise Refusal("XML_DTD_OR_ENTITY_REFUSED", name)
    try:
        # Scan and parse exactly the same representation. In particular, do not let
        # ElementTree auto-detect a different encoding from the original byte stream.
        if "\x00" in text:
            raise Refusal("XML_ENCODING_UNKNOWN", name)
        return ET.fromstring(text)
    except ET.ParseError as failure:
        raise Refusal("XML_PARSE_FAILED", name + ": " + str(failure))


# --------------------------------------------------------------------- SZSE xlsx layer


def _cell_value(cell, shared_strings: list):
    kind = cell.get("t")
    if kind == "inlineStr":
        holder = cell.find(XMLNS + "is")
        if holder is None:
            return "", "inlineStr"
        return "".join(node.text or "" for node in holder.iter(XMLNS + "t")), "inlineStr"
    if kind == "s":
        node = cell.find(XMLNS + "v")
        if node is None:
            return "", "sharedString"
        index = int(node.text)
        if index < 0 or index >= len(shared_strings):
            raise Refusal("SHARED_STRING_INDEX_OUT_OF_RANGE", str(index))
        return shared_strings[index], "sharedString"
    node = cell.find(XMLNS + "v")
    if node is None:
        return "", "empty"
    text = node.text or ""
    if kind == "str":
        return text, "str"
    if kind == "b":
        return text, "boolean"
    return text, "numeric"


def _column_of(ref: str) -> str:
    match = re.match(r"^([A-Z]+)", ref or "")
    if not match:
        raise Refusal("CELL_REF_UNPARSED", str(ref))
    return match.group(1)


def _date_style_indexes(styles_root) -> set:
    """The cellXfs indexes that carry a date or date-time number format."""
    if styles_root is None:
        return set()
    custom = {}
    for node in styles_root.findall(XMLNS + "numFmts/" + XMLNS + "numFmt"):
        try:
            custom[int(node.get("numFmtId"))] = node.get("formatCode") or ""
        except (TypeError, ValueError):
            continue
    # Only unambiguous built-in calendar formats, not time-only/localized guesses.
    date_ids = {14, 15, 16, 17, 22}
    for num_id, code in custom.items():
        # Literal text such as 0 "day" is not a date. Unknown format grammar stays
        # unknown rather than becoming an inferred listing date.
        tokens = re.sub(r'"[^"\n]*"|\\.|_.|\*.', '', code).lower()
        tokens = re.sub(r'\[[^\]]*\]', '', tokens)
        if (re.fullmatch(r'[ymdhs0:/ .,;\-]+', tokens or '')
                and all(char in tokens for char in ('y', 'm', 'd'))):
            date_ids.add(num_id)
    cell_xfs = styles_root.find(XMLNS + "cellXfs")
    if cell_xfs is None:
        return set()
    indexes = set()
    for index, node in enumerate(cell_xfs.findall(XMLNS + "xf")):
        try:
            num_id = int(node.get("numFmtId") or 0)
        except ValueError:
            num_id = 0
        if num_id in date_ids:
            indexes.add(index)
    return indexes


def parse_xlsx(raw: bytes) -> dict:
    """Parse the real SZSE roster workbook row by row with safe ZIP/XML handling."""
    archive, meta = safe_zip_open(raw, "xlsx")
    names = archive.namelist()
    for required in ("[Content_Types].xml", "xl/workbook.xml", "xl/_rels/workbook.xml.rels"):
        if required not in names:
            raise Refusal("XLSX_REQUIRED_PART_MISSING", required)
    wanted = ["[Content_Types].xml", "xl/workbook.xml", "xl/_rels/workbook.xml.rels"]
    if "xl/sharedStrings.xml" in names:
        wanted.append("xl/sharedStrings.xml")
    if "xl/styles.xml" in names:
        wanted.append("xl/styles.xml")
    worksheets = sorted(n for n in names if n.startswith("xl/worksheets/") and n.endswith(".xml"))
    if not worksheets:
        raise Refusal("XLSX_NO_WORKSHEET")
    wanted.extend(worksheets)
    parts = safe_zip_read(archive, wanted, "xlsx")

    shared_strings = []
    workbook = None
    rels = None
    sheets = []
    styles = None
    for name, data in parts["selected"]:
        if name == "xl/styles.xml":
            styles = parse_xml_part(name, data)
        elif name == "xl/sharedStrings.xml":
            root = parse_xml_part(name, data)
            for item in root.findall(XMLNS + "si"):
                shared_strings.append("".join(node.text or "" for node in item.iter(XMLNS + "t")))
        elif name == "xl/workbook.xml":
            workbook = parse_xml_part(name, data)
        elif name == "xl/_rels/workbook.xml.rels":
            rels = parse_xml_part(name, data)
        else:
            sheets.append((name, data))
    if workbook is None or rels is None:
        raise Refusal("XLSX_WORKBOOK_OR_RELS_MISSING")

    relation = {}
    for node in rels:
        target = node.get("Target") or ""
        if target.startswith("/"):
            target = target[1:]
        elif not target.startswith("xl/"):
            target = "xl/" + target
        relation[node.get("Id")] = target
    date1904 = False
    date_system_provable = False
    props = workbook.find(XMLNS + "workbookPr")
    if props is not None and props.get("date1904") in ("0", "false", "1", "true"):
        date_system_provable = True
        if props.get("date1904") in ("1", "true"):
            date1904 = True
    sheet_nodes = workbook.findall(XMLNS + "sheets/" + XMLNS + "sheet")
    if not sheet_nodes:
        raise Refusal("XLSX_NO_SHEET_DECLARED")
    sheet_index = []
    for node in sheet_nodes:
        rel_id = node.get(RNS + "id")
        target = relation.get(rel_id)
        if target is None:
            raise Refusal("XLSX_SHEET_RELATION_UNRESOLVED", str(rel_id))
        sheet_index.append({"name": node.get("name"), "sheetId": node.get("sheetId"), "part": target})
    return {
        "zipEntries": meta,
        "date1904": date1904,
        "dateSystem": "EXCEL_1904" if date1904 else "EXCEL_1900",
        "epoch": date(1904, 1, 1) if date1904 else date(1899, 12, 30),
        "sheetIndex": sheet_index,
        "worksheets": sheets,
        "sharedStrings": shared_strings,
        "sharedStringsCount": len(shared_strings),
        "dateSystemProvable": date_system_provable,
        "dateStyleIndexes": _date_style_indexes(styles),
        "selectedXmlBytes": parts["selectedBytes"],
    }


def _resolve_headers(header_cells: dict) -> dict:
    resolved = {}
    detail = {}
    for field, aliases in ALIASES.items():
        exact = [col for col, text in header_cells.items() if text in aliases]
        if len(exact) == 1:
            resolved[field] = exact[0]
            detail[field] = {"alias": header_cells[exact[0]], "match": "EXACT", "column": exact[0]}
        elif len(exact) > 1:
            resolved[field] = None
            detail[field] = {"alias": None, "match": "AMBIGUOUS", "candidates": sorted(exact)}
        else:
            resolved[field] = None
            detail[field] = {"alias": None, "match": "MISSING", "candidates": []}
    return {"resolved": resolved, "detail": detail}


def _excel_serial_to_date(serial: float, date1904: bool, epoch: date):
    if serial != int(serial) or int(serial) < 0:
        return None, "UNKNOWN"
    value = int(serial)
    if date1904:
        return epoch + timedelta(days=value), "EXCEL_SERIAL_1904"
    if value == 60:
        return None, "UNKNOWN"  # the non-existent 1900-02-29
    if value < 60:
        # serial 1 is 1900-01-01; the 1900 leap year bug starts at serial 60
        return date(1899, 12, 31) + timedelta(days=value), "EXCEL_SERIAL_1900_EARLY"
    return epoch + timedelta(days=value), "EXCEL_SERIAL_1900"


def qualify_szse(raw: bytes) -> dict:
    """Produce row-level evidence for the real SZSE A-share roster workbook."""
    parsed = parse_xlsx(raw)
    sheet_name = parsed["sheetIndex"][0]["name"]
    part = parsed["sheetIndex"][0]["part"]
    body = None
    for name, data in parsed["worksheets"]:
        if name == part:
            body = data
    if body is None:
        raise Refusal("XLSX_SHEET_PART_NOT_FOUND", part)
    root = parse_xml_part(part, body)
    sheet_data = root.find(XMLNS + "sheetData")
    if sheet_data is None:
        raise Refusal("XLSX_NO_SHEET_DATA")
    rows = list(sheet_data.findall(XMLNS + "row"))
    if not rows:
        raise Refusal("XLSX_EMPTY_SHEET")
    shared = parsed["sharedStrings"]
    date_styles = parsed["dateStyleIndexes"]
    header_cells = {}
    for cell in rows[0].findall(XMLNS + "c"):
        text, _ = _cell_value(cell, shared)
        header_cells[_column_of(cell.get("r"))] = text
    headers = _resolve_headers(header_cells)
    resolved = headers["resolved"]

    records = []
    dates = []
    code_counts = {}
    invalid_codes = []
    date_kinds = {}
    for row in rows[1:]:
        row_index = row.get("r")
        cells = {}
        kinds = {}
        cell_styles = {}
        for cell in row.findall(XMLNS + "c"):
            text, kind = _cell_value(cell, shared)
            cells[_column_of(cell.get("r"))] = text
            kinds[_column_of(cell.get("r"))] = kind
            style = cell.get("s")
            cell_styles[_column_of(cell.get("r"))] = int(style) if style is not None else None
        record = {"row": row_index, "cells": {}, "unknowns": []}
        for field in REQUIRED_FIELDS:
            column = resolved.get(field)
            if column is None:
                record["unknowns"].append(field + "_HEADER_MISSING")
                record["cells"][field] = None
                continue
            raw_value = cells.get(column)
            source_cell = "%s!%s%s" % (part.split("/")[-1], column, row_index)
            style_index = cell_styles.get(column)
            record["cells"][field] = {
                "value": raw_value,
                "sourceCell": source_cell,
                "cellType": kinds.get(column),
                "styleIndex": style_index,
                "dateStyle": style_index in date_styles if style_index is not None else False,
            }
        code_value = record["cells"]["code"]["value"] if record["cells"]["code"] else None
        if code_value is None:
            record["unknowns"].append("code_ABSENT")
        elif not re.fullmatch(r"\d{6}", code_value):
            record["unknowns"].append("code_FORMAT_NOT_SIX_DIGITS")
            invalid_codes.append({"row": row_index, "value": code_value})
        else:
            code_counts[code_value] = code_counts.get(code_value, 0) + 1
        date_cell = record["cells"]["listingDate"]
        if date_cell is None:
            record["unknowns"].append("listingDate_ABSENT")
        else:
            value = date_cell["value"]
            kind = date_cell["cellType"]
            parsed_date = None
            date_kind = "UNKNOWN"
            if kind == "numeric":
                style_index = date_cell.get("styleIndex")
                is_date_style = style_index is not None and style_index in date_styles
                if not is_date_style:
                    parsed_date, date_kind = None, "UNKNOWN"
                    date_cell["dateRefusal"] = "numeric cell without a date number format"
                elif not parsed["dateSystemProvable"]:
                    parsed_date, date_kind = None, "UNKNOWN"
                    date_cell["dateRefusal"] = "the workbook does not state its date system"
                else:
                    try:
                        parsed_date, date_kind = _excel_serial_to_date(float(value), parsed["date1904"], parsed["epoch"])
                    except (ValueError, OverflowError):
                        parsed_date, date_kind = None, "UNKNOWN"
            elif isinstance(value, str):
                if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
                    try:
                        parsed_date = date.fromisoformat(value)
                        date_kind = "ISO_TEXT"
                    except ValueError:
                        parsed_date, date_kind = None, "UNKNOWN"
                elif re.fullmatch(r"\d{8}", value):
                    try:
                        parsed_date = date(int(value[:4]), int(value[4:6]), int(value[6:8]))
                        date_kind = "COMPACT_TEXT"
                    except ValueError:
                        parsed_date, date_kind = None, "UNKNOWN"
                else:
                    date_kind = "UNKNOWN"
            date_cell["parsedDate"] = parsed_date.isoformat() if parsed_date else None
            date_cell["dateKind"] = date_kind
            date_kinds[date_kind] = date_kinds.get(date_kind, 0) + 1
            if parsed_date is None:
                record["unknowns"].append("listingDate_UNPARSEABLE")
            else:
                dates.append(parsed_date)
        industry_cell = record["cells"]["industry"]
        if industry_cell is None:
            record["unknowns"].append("industry_HEADER_MISSING")
        else:
            value = industry_cell["value"] or ""
            match = re.match(r"^([A-Z]+)[^A-Za-z0-9]?(.*)$", value)
            industry_cell["classPrefix"] = match.group(1) if match else None
            industry_cell["classLabel"] = match.group(2).strip() if match else value.strip()
            industry_cell["standardStatus"] = "UNKNOWN_SZSE_OWN_CLASSIFICATION_NOT_JR_T0020_2024"
            industry_cell["historicalMembership"] = "UNKNOWN_CURRENT_ROSTER_ONLY_NOT_HISTORICAL_SET"
        record["unknowns"] = sorted(set(record["unknowns"]))
        records.append(record)

    duplicates = sorted(code for code, count in code_counts.items() if count > 1)
    missing_fields = sorted(field for field in REQUIRED_FIELDS if resolved.get(field) is None)
    return {
        "state": "SZSE_ROWS_QUALIFIED",
        "container": {
            "zipEntryCount": len(parsed["zipEntries"]),
            "zipEntries": parsed["zipEntries"],
            "selectedXmlBytes": parsed["selectedXmlBytes"],
        },
        "workbook": {
            "sheetName": sheet_name,
            "sheetPart": part,
            "date1904": parsed["date1904"],
            "dateSystem": parsed["dateSystem"],
            "dateSystemProvable": parsed["dateSystemProvable"],
            "dateStyleIndexes": sorted(parsed["dateStyleIndexes"]),
            "selectedXmlBytes": parsed["selectedXmlBytes"],
            "sharedStringsCount": parsed["sharedStringsCount"],
            "headerRowCells": header_cells,
            "headerCount": len(header_cells),
        },
        "header": {"resolvedColumns": resolved, "resolution": headers["detail"]},
        "requiredFieldsMissing": missing_fields,
        "rowCount": len(records),
        "codeCount": len(code_counts),
        "uniqueCodeCount": len(code_counts),
        "duplicateCodeCount": len(duplicates),
        "duplicateCodesSample": duplicates[:20],
        "invalidCodeFormatCount": len(invalid_codes),
        "invalidCodeFormatSample": invalid_codes[:20],
        "listingDateMin": min(dates).isoformat() if dates else None,
        "listingDateMax": max(dates).isoformat() if dates else None,
        "listingDateKinds": date_kinds,
        "listingDateUnparsedCount": date_kinds.get("UNKNOWN", 0),
        "industryStandardStatus": "UNKNOWN_SZSE_OWN_CLASSIFICATION_NOT_JR_T0020_2024",
        "historicalMembershipStatus": "UNKNOWN_CURRENT_ROSTER_ONLY_NOT_HISTORICAL_MOTHER_SET",
        "records": records,
    }


# -------------------------------------------------------------------- Tencent row layer


def _tencent_number(value, field: str) -> float:
    if isinstance(value, bool):
        raise Refusal("TENCENT_BOOLEAN_FIELD", field)
    if isinstance(value, (int, float)):
        number = float(value)
    elif isinstance(value, str):
        text = value.strip()
        if text.lower() in ("nan", "inf", "-inf", "+inf", "infinity", "-infinity"):
            raise Refusal("TENCENT_NON_FINITE_FIELD", field)
        if not re.fullmatch(r"[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?", text):
            raise Refusal("TENCENT_NON_NUMERIC_FIELD", field)
        number = float(text)
    else:
        raise Refusal("TENCENT_NON_NUMERIC_FIELD", field)
    if not math.isfinite(number):
        raise Refusal("TENCENT_NON_FINITE_FIELD", field)
    return number


def qualify_tencent(raw: bytes, envelope: dict) -> dict:
    """Qualify the two real Tencent raw daily rows against the bound envelope."""
    if envelope.get("requestId") != "PROBE-TENCENT-RAW":
        raise Refusal("TENCENT_ENVELOPE_ID_MISMATCH", str(envelope.get("requestId")))
    if "param=sh600519%2Cday%2C2026-10-27%2C2026-10-28%2C2%2C" not in envelope.get("url", ""):
        raise Refusal("TENCENT_ENVELOPE_URL_NOT_THE_FROZEN_REQUEST")
    try:
        document = strict_json(raw)
    except (ValueError, UnicodeError) as failure:
        raise Refusal("TENCENT_NOT_STRICT_JSON", str(failure))
    if not isinstance(document, dict):
        raise Refusal("TENCENT_NOT_A_JSON_OBJECT")
    if document.get("code") != 0:
        raise Refusal("TENCENT_PROVIDER_ERROR", str(document.get("msg", ""))[:120])
    data = document.get("data")
    if not isinstance(data, dict) or TENCENT_SYMBOL not in data:
        raise Refusal("TENCENT_SYMBOL_MISSING", TENCENT_SYMBOL)
    node = data[TENCENT_SYMBOL]
    if not isinstance(node, dict):
        raise Refusal("TENCENT_SYMBOL_NODE_INVALID")
    days = node.get("day")
    if not isinstance(days, list):
        raise Refusal("TENCENT_DAY_BLOCK_MISSING")
    if len(days) != len(TENCENT_DATES):
        raise Refusal("TENCENT_ROW_COUNT_NOT_TWO", str(len(days)))
    rows = []
    seen = set()
    for entry in days:
        if not isinstance(entry, list) or len(entry) < 6:
            raise Refusal("TENCENT_ROW_MALFORMED", str(entry)[:120])
        date_text = entry[0]
        if not isinstance(date_text, str) or date_text not in TENCENT_DATES:
            raise Refusal("TENCENT_DATE_OUTSIDE_FROZEN_WINDOW", str(date_text))
        if date_text in seen:
            raise Refusal("TENCENT_DUPLICATE_DATE", date_text)
        seen.add(date_text)
        numbers = {}
        for offset, field in enumerate(TENCENT_DAY_ORDER[1:], start=1):
            numbers[field] = _tencent_number(entry[offset], field)
        if numbers["open"] <= 0 or numbers["close"] <= 0 or numbers["high"] <= 0 or numbers["low"] <= 0:
            raise Refusal("TENCENT_NON_POSITIVE_PRICE", date_text)
        if not (numbers["low"] <= numbers["open"] <= numbers["high"]):
            raise Refusal("TENCENT_OHLC_INCONSISTENT", date_text)
        if not (numbers["low"] <= numbers["close"] <= numbers["high"]):
            raise Refusal("TENCENT_OHLC_INCONSISTENT", date_text)
        if numbers["volume"] < 0:
            raise Refusal("TENCENT_NEGATIVE_VOLUME", date_text)
        rows.append({
            "date": date_text,
            "open": numbers["open"],
            "close": numbers["close"],
            "high": numbers["high"],
            "low": numbers["low"],
            "volumeRaw": numbers["volume"],
            "volumeUnit": "UNKNOWN_NOT_PROVEN_BY_NUMERIC_OHLCV",
            "priceBasis": "UNKNOWN_NOT_PROVEN_ADJUSTED_OR_RAW",
            "rawRow": entry,
            "sourceCell": "data.sh600519.day[%d]" % days.index(entry),
        })
    rows.sort(key=lambda item: item["date"])
    if [row["date"] for row in rows] != list(TENCENT_DATES):
        raise Refusal("TENCENT_DATES_NOT_EXACTLY_THE_FROZEN_PAIR")
    return {
        "state": "TENCENT_ROWS_QUALIFIED",
        "symbol": TENCENT_SYMBOL,
        "dayOrderAssumption": {
            "order": list(TENCENT_DAY_ORDER),
            "basis": "the provider `day` array order [date, open, close, high, low, volume] as stored in the raw payload",
            "limitation": "the low<=open,close<=high inequality alone does not determine the open/close order; the order is taken from the provider payload and is not re-derived here",
            "inequalityConsistency": "both observed rows satisfy low<=open,close<=high",
            "reversalApplied": False,
        },
        "rows": rows,
        "qtBlockPresent": "qt" in node,
        "qtBlockExcluded": True,
        "qtBlockReason": "the qt block is a live quote of another observation time and is not a day row",
        "volumeUnitStatus": "UNKNOWN_NOT_PROVEN_BY_NUMERIC_OHLCV",
        "returnComputed": False,
        "formalDataAccepted": False,
        "PITAccepted": False,
    }


# ------------------------------------------------------------------- TDX day record layer

COD_SECTION_BYTES = 150
MD1_SECTION_BYTES = 512
TDX_RECORD_BYTES = COD_SECTION_BYTES + MD1_SECTION_BYTES
CODE_SLICE = (0, 6)
SEQ_SLICE = (32, 34)
NAME_SLICE = (40, 72)
PREV_SLICE = (4, 12)
OHLC_SLICE = (12, 44)
VOLUME_SLICE = (56, 64)
AMOUNT_SLICE = (72, 80)
MD1_BASE = COD_SECTION_BYTES


def build_tdx_record(code: str, seq: int, name: str, prev: float,
                     open_: float, high: float, low: float, close: float,
                     volume: int, amount: float) -> bytes:
    """Build one 662-byte TDX record in the layout frozen by 755 Q5."""
    cod = bytearray(COD_SECTION_BYTES)
    cod[CODE_SLICE[0]:CODE_SLICE[1]] = code.encode("ascii")
    struct.pack_into("<H", cod, SEQ_SLICE[0], seq)
    encoded = name.encode("gbk")[:NAME_SLICE[1] - NAME_SLICE[0]]
    cod[NAME_SLICE[0]:NAME_SLICE[0] + len(encoded)] = encoded
    md1 = bytearray(MD1_SECTION_BYTES)
    struct.pack_into("<d", md1, PREV_SLICE[0], prev)
    struct.pack_into("<dddd", md1, OHLC_SLICE[0], open_, high, low, close)
    struct.pack_into("<Q", md1, VOLUME_SLICE[0], volume)
    struct.pack_into("<d", md1, AMOUNT_SLICE[0], amount)
    return bytes(cod) + bytes(md1)


def parse_tdx_records(raw: bytes) -> dict:
    """Parse a TDX day payload into per-market inventory (755 Q5)."""
    if len(raw) == 0 or len(raw) % TDX_RECORD_BYTES != 0:
        return {
            "state": "FORMAT_UNSUPPORTED",
            "reason": "PAYLOAD_LENGTH_NOT_A_MULTIPLE_OF_THE_FROZEN_RECORD_SIZE",
            "payloadBytes": len(raw),
            "recordBytes": TDX_RECORD_BYTES,
        }
    records = []
    for offset in range(0, len(raw), TDX_RECORD_BYTES):
        block = raw[offset:offset + TDX_RECORD_BYTES]
        code_bytes = block[CODE_SLICE[0]:CODE_SLICE[1]]
        try:
            code = code_bytes.decode("ascii").strip("\x00").strip()
        except UnicodeDecodeError:
            code = None
        seq = struct.unpack_from("<H", block, SEQ_SLICE[0])[0]
        name_bytes = block[NAME_SLICE[0]:NAME_SLICE[1]]
        try:
            name = name_bytes.decode("gbk").split("\x00")[0].strip()
        except UnicodeDecodeError:
            name = None
        values = {
            "prev": struct.unpack_from("<d", block, MD1_BASE + PREV_SLICE[0])[0],
            "open": struct.unpack_from("<d", block, MD1_BASE + OHLC_SLICE[0])[0],
            "high": struct.unpack_from("<d", block, MD1_BASE + OHLC_SLICE[0] + 8)[0],
            "low": struct.unpack_from("<d", block, MD1_BASE + OHLC_SLICE[0] + 16)[0],
            "close": struct.unpack_from("<d", block, MD1_BASE + OHLC_SLICE[0] + 24)[0],
            "volume": struct.unpack_from("<Q", block, MD1_BASE + VOLUME_SLICE[0])[0],
            "amount": struct.unpack_from("<d", block, MD1_BASE + AMOUNT_SLICE[0])[0],
        }
        records.append({"offset": offset, "code": code, "seq": seq, "name": name, **values})
    return {"state": "PARSED", "recordCount": len(records), "records": records}


def tdx_record_checks(records: list) -> dict:
    """Per-record checks: sequence bounds, duplicates, non-finite values, OHLC sanity."""
    codes = {}
    sequences = {}
    non_finite = []
    ohlc_invalid = []
    unpriced = []
    for record in records:
        code = record["code"]
        if code is not None:
            codes[code] = codes.get(code, 0) + 1
        sequences.setdefault(record["seq"], 0)
        sequences[record["seq"]] += 1
        numeric = {k: record[k] for k in ("prev", "open", "high", "low", "close", "amount")}
        if any(value != value or value in (float("inf"), float("-inf")) for value in numeric.values()):
            non_finite.append({"offset": record["offset"], "code": code})
            continue
        if record["close"] == 0 and record["open"] == 0:
            unpriced.append({"offset": record["offset"], "code": code, "seq": record["seq"]})
            continue
        prices = (record["open"], record["high"], record["low"], record["close"])
        if any(price <= 0 for price in prices):
            ohlc_invalid.append({"offset": record["offset"], "code": code, "reason": "NON_POSITIVE_PRICE"})
            continue
        if not (record["low"] <= record["open"] <= record["high"]):
            ohlc_invalid.append({"offset": record["offset"], "code": code, "reason": "LOW_HIGH_OPEN_ORDER"})
            continue
        if not (record["low"] <= record["close"] <= record["high"]):
            ohlc_invalid.append({"offset": record["offset"], "code": code, "reason": "LOW_HIGH_CLOSE_ORDER"})
    duplicate_codes = sorted(code for code, count in codes.items() if count > 1)
    duplicate_sequences = sorted(seq for seq, count in sequences.items() if count > 1)
    return {
        "recordCount": len(records),
        "codeCount": len(codes),
        "uniqueCodeCount": len(codes),
        "duplicateCodeCount": len(duplicate_codes),
        "duplicateCodesSample": duplicate_codes[:20],
        "duplicateSeqCount": len(duplicate_sequences),
        "duplicateSeqSample": duplicate_sequences[:20],
        "seqOutOfBoundsCount": sum(1 for record in records if record["seq"] > 0xFFFF),
        "nonFiniteCount": len(non_finite),
        "nonFiniteSample": non_finite[:10],
        "ohlcInvalidCount": len(ohlc_invalid),
        "ohlcInvalidSample": ohlc_invalid[:10],
        "unpricedInventoryCount": len(unpriced),
        "unpricedInventorySample": unpriced[:10],
        "unpricedIsNotAbsence": True,
    }


def compare_600519(tdx_records: list, tencent_rows: list, price_tolerance: float = 0.01) -> dict:
    """Compare the raw 600519 day values with the real Tencent 2026-10-28 row (755 Q6)."""
    row = None
    for candidate in tencent_rows:
        if candidate["date"] == "2026-10-28":
            row = candidate
    if row is None:
        return {"state": "TENCENT_20261028_ROW_ABSENT"}
    matches = [record for record in tdx_records if record["code"] == "600519"]
    if not matches:
        return {"state": "TDX_600519_RECORD_ABSENT", "tencentDate": "2026-10-28"}
    record = matches[0]
    diffs = {}
    for field in ("open", "close", "high", "low"):
        diffs[field] = record[field] - row[field]
    price_diffs = [abs(value) for value in diffs.values()]
    within = all(value <= price_tolerance for value in price_diffs)
    volume_ratio = None
    if row["volumeRaw"] and record["volume"]:
        volume_ratio = record["volume"] / row["volumeRaw"]
    return {
        "state": "COMPARED",
        "tencentDate": "2026-10-28",
        "tdx": {field: record[field] for field in ("open", "close", "high", "low")},
        "tdxVolumeRaw": record["volume"],
        "tencent": {field: row[field] for field in ("open", "close", "high", "low")},
        "tencentVolumeRaw": row["volumeRaw"],
        "priceDiff": diffs,
        "maxAbsPriceDiff": max(price_diffs) if price_diffs else None,
        "priceToleranceCny": price_tolerance,
        "withinTolerance": within,
        "volumeRawTdx": record["volume"],
        "volumeRawTencent": row["volumeRaw"],
        "volumeUnitTdx": "UNKNOWN",
        "volumeUnitTencent": row["volumeUnit"],
        "volumeRatioDiagnosticOnly": volume_ratio,
        "volumeUnitConsistencyClaim": "NOT_CLAIMED_SINGLE_SAMPLE",
        "performanceComputed": False,
        "marketQualificationClaim": "NOT_CLAIMED",
    }


# ------------------------------------------------------------------- targeted checks


def _fixture_zip(entries: dict) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, payload in entries.items():
            archive.writestr(name, payload)
    return buffer.getvalue()


def _fixture_workbook(sheet_xml: str, extra: dict) -> bytes:
    """A minimal xlsx container with caller supplied sheet XML and extra parts."""
    entries = {
        "[Content_Types].xml": '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
        "xl/workbook.xml": '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="false"/><sheets><sheet name="A股列表" r:id="rId3" sheetId="1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels": '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId3" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>',
        "xl/worksheets/sheet1.xml": sheet_xml,
    }
    entries.update(extra)
    return _fixture_zip(entries)


def _minimal_xlsx(rows: list) -> bytes:
    """Build a tiny xlsx with inline strings, used only as a negative/positive control."""
    body = ['<?xml version="1.0" encoding="UTF-8"?>',
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>']
    for index, row in enumerate(rows, start=1):
        body.append('<row r="%d">' % index)
        for column, value in row:
            body.append('<c r="%s%d" t="inlineStr"><is><t>%s</t></is></c>' % (column, index, value))
        body.append('</row>')
    body.append('</sheetData></worksheet>')
    return _fixture_zip({
        "[Content_Types].xml": '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
        "xl/workbook.xml": '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="false"/><sheets><sheet name="A股列表" r:id="rId3" sheetId="1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels": '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId3" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>',
        "xl/worksheets/sheet1.xml": "".join(body),
    })


def targeted_checks(evidence_dir: Path | None = None) -> dict:
    """Small positive and negative controls of the three new component boundaries."""
    checks = {}

    def refuses(code: str, function, *arguments) -> bool:
        try:
            function(*arguments)
        except Refusal as failure:
            return failure.code == code
        return False

    # --- safe ZIP controls ---------------------------------------------------
    bomb = _fixture_zip({"xl/worksheets/sheet%d.xml" % index: "0" * (25 * 1024 * 1024) for index in range(3)})
    checks["deny_zip_expanded_total"] = refuses("ZIP_EXPANDED_TOTAL_EXCEEDED", safe_zip_open, bomb, "xlsx")
    traversal = _fixture_zip({"../escape.xml": "x"})
    checks["deny_zip_path_traversal"] = refuses("ZIP_PATH_TRAVERSAL", safe_zip_open, traversal, "xlsx")
    absolute = _fixture_zip({"/etc/passwd": "x"})
    checks["deny_zip_absolute_path"] = refuses("ZIP_ABSOLUTE_PATH", safe_zip_open, absolute, "xlsx")
    checks["deny_zip_not_a_container"] = refuses("ZIP_NOT_A_VALID_CONTAINER", safe_zip_open, b"PK-not-zip", "xlsx")
    truncated = bomb[:len(bomb) // 2]
    checks["deny_zip_truncated"] = refuses("ZIP_NOT_A_VALID_CONTAINER", safe_zip_open, truncated, "xlsx")
    duplicate = io.BytesIO()
    with zipfile.ZipFile(duplicate, "w") as archive:
        archive.writestr("xl/worksheets/sheet1.xml", "a")
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            archive.writestr("xl/worksheets/sheet1.xml", "b")
    checks["deny_zip_duplicate_entry"] = refuses("ZIP_DUPLICATE_ENTRY", safe_zip_open, duplicate.getvalue(), "xlsx")
    crc = bytearray(_fixture_zip({"xl/worksheets/sheet1.xml": "abc"}))
    crc[len(crc) // 2] ^= 0xFF

    def read_crc(raw: bytes) -> None:
        archive, _ = safe_zip_open(raw, "xlsx")
        safe_zip_read(archive, ["xl/worksheets/sheet1.xml"], "xlsx")

    try:
        read_crc(bytes(crc))
        checks["deny_zip_crc_mismatch"] = False
    except (Refusal, zipfile.BadZipFile):
        checks["deny_zip_crc_mismatch"] = True
    dtd = b'<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x "y">]><r>&x;</r>'
    checks["deny_xml_dtd_entity"] = refuses("XML_DTD_OR_ENTITY_REFUSED", parse_xml_part, "inline.xml", dtd)
    checks["deny_xml_expansion"] = refuses("XML_DTD_OR_ENTITY_REFUSED", parse_xml_part, "inline.xml",
                                           b'<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a SYSTEM "file:///etc/passwd">]><r>&a;</r>')

    # --- SZSE controls -------------------------------------------------------
    good = _minimal_xlsx([
        [("A", "板块"), ("B", "A股代码"), ("C", "A股简称"), ("D", "A股上市日期"), ("E", "所属行业")],
        [("A", "主板"), ("B", "000001"), ("C", "平安银行"), ("D", "1991-04-03"), ("E", "J 金融业")],
        [("A", "创业板"), ("B", "300750"), ("C", "宁德时代"), ("D", "2018-06-11"), ("E", "C 制造业")],
    ])
    qualified = qualify_szse(good)
    checks["positive_szse_rows"] = qualified["rowCount"] == 2
    checks["positive_szse_leading_zero"] = qualified["records"][0]["cells"]["code"]["value"] == "000001"
    checks["positive_szse_header_resolution"] = qualified["requiredFieldsMissing"] == []
    checks["positive_szse_date_minmax"] = qualified["listingDateMin"] == "1991-04-03" and qualified["listingDateMax"] == "2018-06-11"
    checks["positive_szse_industry_unknown"] = qualified["industryStandardStatus"].startswith("UNKNOWN")
    missing_header = _minimal_xlsx([
        [("A", "板块"), ("B", "证券代码")],
        [("A", "主板"), ("B", "000001")],
    ])
    missing = qualify_szse(missing_header)
    checks["positive_szse_missing_field_is_unknown"] = set(missing["requiredFieldsMissing"]) == {"name", "listingDate", "industry"}
    checks["positive_szse_missing_field_not_guessed"] = missing["records"][0]["cells"]["listingDate"] is None

    # --- Tencent controls ----------------------------------------------------
    def tencent(days: str) -> bytes:
        return ('{"code":0,"msg":"","data":{"sh600519":{"day":%s}}}' % days).encode("utf-8")

    envelope = {
        "requestId": "PROBE-TENCENT-RAW",
        "url": "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600519%2Cday%2C2026-10-27%2C2026-10-28%2C2%2C",
    }
    ok = qualify_tencent(tencent('[["2026-10-27","1343.880","1355.900","1357.000","1338.010","38669.000"],'
                                  '["2026-10-28","1354.980","1330.750","1354.980","1322.600","38805.000"]]'), envelope)
    checks["positive_tencent_two_rows"] = len(ok["rows"]) == 2
    checks["positive_tencent_volume_unknown"] = ok["rows"][0]["volumeUnit"].startswith("UNKNOWN")
    checks["deny_tencent_nan_constant"] = refuses("TENCENT_NOT_STRICT_JSON", qualify_tencent,
                                                  tencent('[["2026-10-27",NaN,"1355.900","1357.000","1338.010","1"],'
                                                          '["2026-10-28","1354.980","1330.750","1354.980","1322.600","2"]]'), envelope)
    checks["deny_tencent_nan_string"] = refuses("TENCENT_NON_FINITE_FIELD", qualify_tencent,
                                                 tencent('[["2026-10-27","NaN","1355.900","1357.000","1338.010","1"],'
                                                         '["2026-10-28","1354.980","1330.750","1354.980","1322.600","2"]]'), envelope)
    checks["deny_tencent_non_numeric"] = refuses("TENCENT_NON_NUMERIC_FIELD", qualify_tencent,
                                                  tencent('[["2026-10-27","abc","1355.900","1357.000","1338.010","1"],'
                                                          '["2026-10-28","1354.980","1330.750","1354.980","1322.600","2"]]'), envelope)
    checks["deny_tencent_boolean"] = refuses("TENCENT_BOOLEAN_FIELD", qualify_tencent,
                                             tencent('[["2026-10-27",true,"1355.900","1357.000","1338.010","1"],'
                                                     '["2026-10-28","1354.980","1330.750","1354.980","1322.600","2"]]'), envelope)
    checks["deny_tencent_wrong_symbol"] = refuses("TENCENT_SYMBOL_MISSING", qualify_tencent,
                                                  b'{"code":0,"data":{"sz000001":{"day":[]}}}', envelope)
    checks["deny_tencent_out_of_window_date"] = refuses("TENCENT_DATE_OUTSIDE_FROZEN_WINDOW", qualify_tencent,
                                                        tencent('[["2026-11-01","1","2","3","0.5","1"],'
                                                                '["2026-10-28","1354.980","1330.750","1354.980","1322.600","2"]]'), envelope)
    checks["deny_tencent_missing_field"] = refuses("TENCENT_ROW_MALFORMED", qualify_tencent,
                                                   tencent('[["2026-10-27","1","2","3","0.5"],'
                                                           '["2026-10-28","1354.980","1330.750","1354.980","1322.600","2"]]'), envelope)
    checks["deny_tencent_bad_ohlc"] = refuses("TENCENT_OHLC_INCONSISTENT", qualify_tencent,
                                               tencent('[["2026-10-27","1343.880","1355.900","1300.000","1338.010","1"],'
                                                       '["2026-10-28","1354.980","1330.750","1354.980","1322.600","2"]]'), envelope)
    checks["deny_tencent_negative_volume"] = refuses("TENCENT_NEGATIVE_VOLUME", qualify_tencent,
                                                     tencent('[["2026-10-27","1343.880","1355.900","1357.000","1338.010","-1"],'
                                                             '["2026-10-28","1354.980","1330.750","1354.980","1322.600","2"]]'), envelope)
    checks["deny_tencent_duplicate_key"] = refuses("TENCENT_NOT_STRICT_JSON", qualify_tencent,
                                                   b'{"code":0,"code":0,"data":{"sh600519":{"day":[]}}}', envelope)
    checks["deny_tencent_envelope_url"] = refuses("TENCENT_ENVELOPE_URL_NOT_THE_FROZEN_REQUEST", qualify_tencent,
                                                  b'{"code":0,"data":{"sh600519":{"day":[]}}}',
                                                  {"requestId": "PROBE-TENCENT-RAW", "url": "https://example.invalid/"})
    checks["deny_tencent_wrong_row_count"] = refuses("TENCENT_ROW_COUNT_NOT_TWO", qualify_tencent,
                                                     tencent('[["2026-10-27","1","2","3","0.5","1"]]'), envelope)

    # --- TDX controls --------------------------------------------------------
    record = build_tdx_record("600519", 1, "贵州茅台", 1355.90, 1354.98, 1354.98, 1322.60, 1330.75, 38805, 5150000000.0)
    parsed = parse_tdx_records(record)
    checks["positive_tdx_single_record"] = parsed["state"] == "PARSED" and parsed["recordCount"] == 1
    first = parsed["records"][0]
    checks["positive_tdx_values"] = abs(first["open"] - 1354.98) < 1e-9 and abs(first["close"] - 1330.75) < 1e-9
    checks["positive_tdx_code_name"] = first["code"] == "600519" and first["name"] == "贵州茅台"
    checks["positive_tdx_seq"] = first["seq"] == 1
    checks["deny_tdx_bad_length"] = parse_tdx_records(record + b"\x00")["state"] == "FORMAT_UNSUPPORTED"
    nan_record = bytearray(record)
    struct.pack_into("<d", nan_record, MD1_BASE + PREV_SLICE[0], float("nan"))
    nan_checks = tdx_record_checks(parse_tdx_records(bytes(nan_record))["records"])
    checks["deny_tdx_nan_record"] = nan_checks["nonFiniteCount"] == 1
    duplicate_records = parse_tdx_records(record + record)["records"]
    duplicate_checks = tdx_record_checks(duplicate_records)
    checks["deny_tdx_duplicate_code"] = duplicate_checks["duplicateCodeCount"] == 1
    unpriced = build_tdx_record("000002", 2, "未报价", 0.0, 0.0, 0.0, 0.0, 0.0, 0, 0.0)
    unpriced_checks = tdx_record_checks(parse_tdx_records(unpriced)["records"])
    checks["positive_tdx_unpriced_inventory"] = unpriced_checks["unpricedInventoryCount"] == 1
    checks["positive_tdx_unpriced_not_absent"] = unpriced_checks["unpricedIsNotAbsence"] is True
    bad_ohlc = build_tdx_record("000001", 3, "坏行", 10.0, 20.0, 15.0, 25.0, 18.0, 1, 1.0)
    bad_checks = tdx_record_checks(parse_tdx_records(bad_ohlc)["records"])
    checks["deny_tdx_ohlc_order"] = bad_checks["ohlcInvalidCount"] == 1
    comparison = compare_600519(parsed["records"], [{
        "date": "2026-10-28", "open": 1354.98, "close": 1330.75, "high": 1354.98, "low": 1322.60,
        "volumeRaw": 38805.0, "volumeUnit": "UNKNOWN_NOT_PROVEN_BY_NUMERIC_OHLCV",
    }])
    checks["positive_tdx_comparison_within_tolerance"] = comparison["withinTolerance"] is True
    checks["positive_tdx_comparison_claims_no_market_qualification"] = comparison["marketQualificationClaim"] == "NOT_CLAIMED"
    far = compare_600519(parsed["records"], [{
        "date": "2026-10-28", "open": 1355.50, "close": 1330.75, "high": 1354.98, "low": 1322.60,
        "volumeRaw": 38805.0, "volumeUnit": "UNKNOWN_NOT_PROVEN_BY_NUMERIC_OHLCV",
    }])
    checks["deny_tdx_comparison_outside_tolerance"] = far["withinTolerance"] is False

    # --- RQ04 shared strings, date styles and the date system -----------------
    sheet = ('<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
             '<sheetData><row r="1">'
             '<c r="A1" t="inlineStr"><is><t>A股代码</t></is></c>'
             '<c r="B1" t="inlineStr"><is><t>A股上市日期</t></is></c></row>'
             '<row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" s="%d"><v>1</v></c></row>'
             '</sheetData></worksheet>')
    shared = ('<?xml version="1.0" encoding="UTF-8"?><sst count="1" uniqueCount="1" '
              'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>000001</t></si></sst>')
    styles = ('<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
              '<numFmts count="0"/><cellXfs count="2">'
              '<xf numFmtId="0" applyNumberFormat="0"/><xf numFmtId="14" applyNumberFormat="1"/>'
              '</cellXfs></styleSheet>')
    dated = qualify_szse(_fixture_workbook(sheet % 1, {"xl/sharedStrings.xml": shared, "xl/styles.xml": styles}))
    checks["positive_shared_strings_read"] = dated["records"][0]["cells"]["code"]["value"] == "000001"
    checks["positive_numeric_date_style_converted"] = dated["records"][0]["cells"]["listingDate"]["parsedDate"] == "1900-01-01"
    plain = qualify_szse(_fixture_workbook(sheet % 0, {"xl/sharedStrings.xml": shared, "xl/styles.xml": styles}))
    checks["deny_numeric_without_date_style"] = plain["records"][0]["cells"]["listingDate"]["parsedDate"] is None
    checks["positive_selected_xml_bytes"] = dated["workbook"]["selectedXmlBytes"] > 0
    literal_style = ('<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                     '<numFmts><numFmt numFmtId="164" formatCode="0 &quot;day&quot;"/></numFmts>'
                     '<cellXfs><xf numFmtId="164"/></cellXfs></styleSheet>')
    literal = qualify_szse(_fixture_workbook(sheet % 0, {
        "xl/sharedStrings.xml": shared, "xl/styles.xml": literal_style}))
    checks["deny_numeric_with_literal_day_style"] = literal["records"][0]["cells"]["listingDate"]["parsedDate"] is None

    # --- RQ05 encoding, DTD and drive paths ----------------------------------
    utf16_dtd = ('<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE r [<!ENTITY x "y">]><r>&x;</r>').encode("utf-16")
    checks["deny_utf16_dtd"] = refuses("XML_DTD_OR_ENTITY_REFUSED", parse_xml_part, "inline.xml", utf16_dtd)
    checks["deny_bomless_utf16_dtd"] = refuses("XML_ENCODING_UNKNOWN", parse_xml_part, "inline.xml", utf16_dtd[2:])
    checks["positive_utf16_without_dtd"] = parse_xml_part("inline.xml", '<r>safe</r>'.encode('utf-16')).text == 'safe'
    unknown_encoding = b'<?xml version="1.0" encoding="x-not-a-codec"?><r/>'
    checks["deny_unknown_xml_encoding"] = refuses("XML_ENCODING_UNKNOWN", parse_xml_part, "inline.xml", unknown_encoding)
    drive = _fixture_zip({"C:/windows/evil.xml": "x"})
    checks["deny_zip_drive_path"] = refuses("ZIP_DRIVE_ABSOLUTE_PATH", safe_zip_open, drive, "xlsx")

    # --- authority / binding controls ---------------------------------------
    tamper_dir = Path(os.environ.get("FAMS_QUALIFIER_WORK", "/work")) / "tamper-inputs"
    try:
        _bind_with_tampered_input(tamper_dir)
        checks["deny_tampered_input_bytes"] = False
    except Refusal as failure:
        checks["deny_tampered_input_bytes"] = failure.code == "INPUT_BYTES_OR_HASH_MISMATCH"
    try:
        bind_inputs()
        checks["positive_input_binding"] = True
    except Refusal as failure:
        checks["positive_input_binding"] = False
        checks["positive_input_binding_error"] = failure.code
    if evidence_dir is not None and (evidence_dir / "szse-row-evidence.jsonl").is_file():
        checks["positive_readback_recompute"] = readback_recomputes(evidence_dir)
        checks["deny_readback_tampered_derived_evidence"] = readback_refuses_tamper(evidence_dir)
    return checks


def _bind_with_tampered_input(tamper_dir: Path) -> None:
    """Copy the promoted inputs, tamper one byte and bind again; the binder must refuse."""
    binding = bind_inputs()
    source = REPO / binding["inputRoot"]
    tamper_dir.mkdir(parents=True, exist_ok=True)
    for entry in binding["files"]:
        (tamper_dir / Path(entry["path"]).name).write_bytes((source / Path(entry["path"]).name).read_bytes())
    target = tamper_dir / "PROBE-TENCENT-RAW.body.partial"
    raw = target.read_bytes()
    tampered = raw[:-1] + bytes([raw[-1] ^ 0xFF])
    target.write_bytes(tampered)
    bind_inputs(REPO, tamper_dir)
    raise Refusal("TAMPER_TEST_FAILED", "the binder accepted a tampered input")


# ------------------------------------------------------------------------- artefacts


def readback_recomputes(out: Path, repo: Path = REPO) -> bool:
    """Recompute the derived evidence from the fixed originals and compare it byte for byte.

    A tampered derived artefact is refused (764 RQ06).
    """
    binding = bind_inputs(repo)
    root = repo / binding["inputRoot"]
    szse_raw = (root / "PROBE-SZSE-A-ROSTER.body.partial").read_bytes()
    tencent_raw = (root / "PROBE-TENCENT-RAW.body.partial").read_bytes()
    envelopes = {item["requestId"]: item for item in binding["envelopes"]}
    szse = qualify_szse(szse_raw)
    tencent = qualify_tencent(tencent_raw, envelopes["PROBE-TENCENT-RAW"])
    if canonical_bytes(szse) != (out / "szse-row-evidence.json").read_bytes():
        raise Refusal("READBACK_SZSE_EVIDENCE_DRIFT")
    if canonical_bytes(tencent) != (out / "tencent-row-evidence.json").read_bytes():
        raise Refusal("READBACK_TENCENT_EVIDENCE_DRIFT")
    rebuilt = b"".join(canonical_bytes(record) + b"\n" for record in szse["records"])
    if rebuilt != (out / "szse-row-evidence.jsonl").read_bytes():
        raise Refusal("READBACK_SZSE_JSONL_DRIFT")
    if canonical_bytes(binding) != (out / "input-readback.json").read_bytes():
        raise Refusal("READBACK_INPUT_IDENTITY_DRIFT")
    summary = qualification_summary(binding, szse, tencent)
    if canonical_bytes(summary) != (out / "qualification-summary.json").read_bytes():
        raise Refusal("READBACK_SUMMARY_DRIFT")
    return True


def readback_refuses_tamper(out: Path, repo: Path = REPO) -> bool:
    """Tamper one derived artefact in a scratch copy and prove the readback refuses it."""
    import shutil
    import tempfile
    scratch = Path(tempfile.mkdtemp(prefix="readback-tamper-", dir=str(out.parent)))
    try:
        for name in ("szse-row-evidence.json", "szse-row-evidence.jsonl", "tencent-row-evidence.json",
                     "input-readback.json", "qualification-summary.json"):
            if (out / name).is_file():
                shutil.copyfile(out / name, scratch / name)
        target = scratch / "szse-row-evidence.jsonl"
        raw = target.read_bytes()
        target.write_bytes(raw + b'{"tampered":true}\n')
        try:
            readback_recomputes(scratch, repo)
        except Refusal:
            return True
        return False
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def write_json(path: Path, value) -> None:
    path.write_bytes(canonical_bytes(value))


def qualify(repo: Path, out: Path) -> dict:
    """Run the offline qualification over the real promoted inputs."""
    out.mkdir(parents=True, exist_ok=True)
    binding = bind_inputs(repo)
    write_json(out / "input-readback.json", binding)
    files = {Path(entry["path"]).name: entry for entry in binding["files"]}
    root = repo / binding["inputRoot"]
    szse_raw = (root / "PROBE-SZSE-A-ROSTER.body.partial").read_bytes()
    tencent_raw = (root / "PROBE-TENCENT-RAW.body.partial").read_bytes()
    envelopes = {item["requestId"]: item for item in binding["envelopes"]}
    szse = qualify_szse(szse_raw)
    tencent = qualify_tencent(tencent_raw, envelopes["PROBE-TENCENT-RAW"])
    write_json(out / "szse-row-evidence.json", szse)
    with (out / "szse-row-evidence.jsonl").open("wb") as handle:
        for record in szse["records"]:
            handle.write(canonical_bytes(record) + b"\n")
    write_json(out / "tencent-row-evidence.json", tencent)
    result = qualification_summary(binding, szse, tencent)
    write_json(out / "qualification-summary.json", result)
    return result


def qualification_summary(binding: dict, szse: dict, tencent: dict) -> dict:
    """One deterministic construction for both persistence and independent readback."""
    return {
        "state": "OFFLINE_QUALIFICATION_COMPLETE",
        "inputBinding": {
            "files": binding["files"],
            "envelopes": binding["envelopes"],
            "inputRoot": binding["inputRoot"],
        },
        "szse": {
            "rowCount": szse["rowCount"],
            "uniqueCodeCount": szse["uniqueCodeCount"],
            "duplicateCodeCount": szse["duplicateCodeCount"],
            "invalidCodeFormatCount": szse["invalidCodeFormatCount"],
            "listingDateMin": szse["listingDateMin"],
            "listingDateMax": szse["listingDateMax"],
            "listingDateKinds": szse["listingDateKinds"],
            "requiredFieldsMissing": szse["requiredFieldsMissing"],
            "industryStandardStatus": szse["industryStandardStatus"],
            "historicalMembershipStatus": szse["historicalMembershipStatus"],
            "headerResolution": szse["header"]["resolution"],
        },
        "tencent": {
            "rows": tencent["rows"],
            "volumeUnitStatus": tencent["volumeUnitStatus"],
            "returnComputed": tencent["returnComputed"],
        },
        "formalDataAccepted": False,
        "PITAccepted": False,
        "historicalUniverseAccepted": False,
        "performanceAuthorized": False,
        "productionAuthorized": False,
        "businessAccessPerformed": False,
        "networkRequests": 0,
    }


def main() -> int:
    args = {}
    for argument in sys.argv[1:]:
        if not argument.startswith("--") or "=" not in argument:
            raise Refusal("ARGUMENT_SHAPE", argument)
        key, value = argument[2:].split("=", 1)
        if key in args:
            raise Refusal("DUPLICATE_ARGUMENT", key)
        args[key] = value
    mode = args.get("mode")
    out = Path(args.get("out", ""))
    if not str(out).startswith("/work/"):
        raise Refusal("OUTPUT_MUST_BE_NATIVE_WORK", str(out))
    if mode == "verify":
        evidence_dir = Path(args["evidence"]) if "evidence" in args else None
        checks = targeted_checks(evidence_dir)
        out.mkdir(parents=True, exist_ok=True)
        payload = {
            "schemaVersion": "elg.route-selection.targeted-checks.v1",
            "passed": all(checks.values()),
            "checks": checks,
            "failed": sorted(key for key, value in checks.items() if not value),
            "networkRequests": 0,
            "formalDataAccepted": False,
        }
        write_json(out / "targeted-checks.json", payload)
        print(json.dumps({"passed": payload["passed"], "checks": len(checks), "failed": payload["failed"]},
                         ensure_ascii=False))
        return 0 if payload["passed"] else 3
    if mode == "qualify":
        result = qualify(REPO, out)
        print(json.dumps({"szseRows": result["szse"]["rowCount"],
                          "tencentRows": len(result["tencent"]["rows"])}, ensure_ascii=False))
        return 0
    if mode == "readback":
        expected = args.get("expected")
        if expected != "qualification":
            raise Refusal("READBACK_PROFILE", str(expected))
        summary = strict_json((out / "qualification-summary.json").read_bytes())
        checks = strict_json((out / "targeted-checks.json").read_bytes())
        if summary.get("state") != "OFFLINE_QUALIFICATION_COMPLETE" or checks.get("passed") is not True:
            raise Refusal("READBACK_STATE")
        for name in ("input-readback.json", "szse-row-evidence.json", "szse-row-evidence.jsonl",
                     "tencent-row-evidence.json", "targeted-checks.json"):
            if not (out / name).is_file():
                raise Refusal("READBACK_ARTIFACT_MISSING", name)
        readback_recomputes(out)
        print(json.dumps({"readback": True, "szseRows": summary["szse"]["rowCount"],
                          "recomputed": True}, ensure_ascii=False))
        return 0
    raise Refusal("UNKNOWN_MODE", str(mode))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Refusal as failure:
        print("ROUTE_QUALIFIER_REFUSED:" + failure.code + (":" + failure.detail if failure.detail else ""),
              file=sys.stderr)
        sys.exit(2)
    except (ValueError, KeyError, TypeError, OSError, zipfile.BadZipFile) as failure:
        print("ROUTE_QUALIFIER_ERROR:" + str(failure), file=sys.stderr)
        sys.exit(2)
