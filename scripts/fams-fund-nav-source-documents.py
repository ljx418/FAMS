"""Bounded offline verification of the pinned fund and benchmark source documents."""

import hashlib
import json
import re
import sys
import warnings
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile

MIB = 1024 * 1024
HOST = "https://www.bosera.com"
FUND = "002611"
WORK = Path("/work")
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
DOCX_MIMES = {
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/octet-stream",
    "application/zip",
}
FUND_NAME = (
    r"博时黄金(?:交易型开放式证券投资基金联接基金|ETF联接(?:基金)?)"
)
TOPICS = {
    "fund_and_classes": r"002611|(?:A|C|E)类基金份额|" + FUND_NAME,
    "effective_version": r"生效日|自.{1,32}起生效|修订.{0,10}生效|更新日期|内容截止|截至.{0,24}日",
    "valuation_calendar": r"(?:工作日|交易日|估值日|开放日)[：:]|共同开市|同时开市|交易所.{0,14}(?:开市|交易日)|估值日为",
    "valuation_cutoff": r"(?:收市|收盘|闭市).{0,28}(?:价格|计算|估值|净值)|(?:估值|净值).{0,28}(?:收市|收盘|闭市)|当日.{0,16}净值",
    "disclosure_clock": r"(?:次日|次个.{0,8}日|两日内).{0,45}(?:披露|公告|净值)|(?:披露|公告).{0,24}(?:净值|时限)",
    "suspension": r"暂停估值|暂停.{0,12}(?:申购|赎回)|延迟.{0,12}(?:估值|披露|公告)|暂停.{0,12}(?:披露|公告|公布)",
}


class Rejected(ValueError):
    pass


def pair(name, class_suffix, info, file_id, title, directory_date):
    return {
        "name": name,
        "title": title,
        "directory_date_from_dispatch": directory_date,
        "info_id": info,
        "attachment_id": file_id,
        "page_url": (
            f"{HOST}/column/infoDetail.do?classid=0002000200030004{class_suffix}"
            f"&fundCode={FUND}&infoid={info}"
        ),
        "docx_url": f"{HOST}/common/downloadFile.do?fileId={file_id}",
    }


PAIRS = (
    pair("contract", "0002", "2978105", "B5A4D588375059B51CC596519ABB5B4A", "基金合同", "2026-11-30"),
    pair("prospectus", "0001", "2976527", "ACF145B273B38F791A410C3B6467F8C6", "招募说明书", "2026-09-30"),
)

BENCHMARKS = (
    ("csi-000300",
     "https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/indices/detail/files/zh_CN/000300_Index_Methodology_cn.pdf",
     2 * MIB, (1, 6)),
    ("sse-510330",
     "https://www.sse.com.cn/disclosure/fund/announcement/c/new/2026-05-29/510330_20260529_K795.pdf",
     12 * MIB, (120, 125)),
)


def write_json(name, value):
    encoded = (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode()
    if len(encoded) > MIB:
        raise Rejected(f"{name}: structured output exceeds 1 MiB")
    with (WORK / name).open("xb") as output:
        output.write(encoded)


def inspect_transport(name, url, limit):
    base = WORK / name
    body_path = base.with_suffix(".body")
    record = {"requested_url": url, "body": body_path.name, "bytes": None, "sha256": None}
    try:
        if body_path.is_file():
            with body_path.open("rb") as body:
                record["bytes"] = body_path.stat().st_size
                if record["bytes"] > limit:
                    raise Rejected("body exceeds byte limit")
                record["signature_hex"] = body.read(8).hex()
                body.seek(0)
                record["sha256"] = hashlib.file_digest(body, "sha256").hexdigest()

        code, start, end = base.with_suffix(".status").read_text().strip().split("\t")
        record.update(curl_exit=int(code), request_started_utc=start, request_finished_utc=end)
        with base.with_suffix(".http.log").open("rb") as log:
            log.seek(max(0, base.with_suffix(".http.log").stat().st_size - 256 * 1024))
            lines = log.read().decode("utf-8", errors="replace").splitlines()
        rows = [line for line in lines if line.startswith("FAMS_HTTP\t")]
        if len(rows) == 1:
            http, final, tls, downloaded, mime = rows[0].split("\t", 5)[1:]
            record.update(http_status=int(http), effective_url=final, tls_verify_code=int(tls),
                          bytes_reported_by_curl=int(downloaded), mime=mime)
        if record["curl_exit"]:
            raise Rejected(f"curl exit {code}")
        if len(rows) != 1:
            raise Rejected("missing or ambiguous curl metadata")
        if record["http_status"] != 200 or record["effective_url"] != url or record["tls_verify_code"] != 0:
            raise Rejected("expected HTTP 200, pinned effective URL and verified TLS")
        if not record["bytes"] or record["bytes"] != record["bytes_reported_by_curl"]:
            raise Rejected("empty or incomplete body")
    except (ValueError, OSError) as error:
        record["error"] = str(error)
    return record


def check_page(path, record, metadata):
    if record["mime"].split(";", 1)[0].strip().lower() not in {"text/html", "application/xhtml+xml"}:
        raise Rejected("unexpected publication MIME")
    data = path.read_bytes()
    for encoding in ("utf-8-sig", "gb18030"):
        try:
            page = data.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise Rejected("publication encoding is unsupported")
    # No scripts, external links or resources are followed.
    if metadata["title"] not in page or metadata["attachment_id"] not in page:
        raise Rejected("publication body lacks expected title or pinned attachment ID")
    return {"title_marker": metadata["title"], "linked_attachment_id_marker": metadata["attachment_id"],
            "directory_date_present_in_html": metadata["directory_date_from_dispatch"] in page}


def paragraphs(path, record):
    if record["mime"].split(";", 1)[0].strip().lower() not in DOCX_MIMES:
        raise Rejected("unexpected DOCX MIME")
    if not record["signature_hex"].startswith("504b0304"):
        raise Rejected("missing ZIP local-file signature")
    with ZipFile(path) as archive:
        entries = archive.infolist()
        if len(entries) > 1024:
            raise Rejected("too many ZIP entries")
        names = set()
        total = 0
        for item in entries:
            name = item.filename.casefold()
            if name in names:
                raise Rejected("duplicate ZIP entry")
            names.add(name)
            total += item.file_size
            if (item.flag_bits & 1 or item.file_size > 12 * MIB or total > 48 * MIB
                    or item.file_size > 200 * max(1, item.compress_size)):
                raise Rejected("ZIP encryption or expansion limit")
        if not {"[content_types].xml", "word/document.xml"} <= names:
            raise Rejected("missing expected OOXML entries")
        entry = archive.getinfo("word/document.xml")
        with archive.open(entry) as source:
            xml = source.read(12 * MIB + 1)
        if len(xml) != entry.file_size or len(xml) > 12 * MIB:
            raise Rejected("XML size mismatch")
    document = xml.decode("utf-8-sig")
    if "\x00" in document or re.search(r"<!\s*(?:DOCTYPE|ENTITY)", document, re.I):
        raise Rejected("forbidden XML declaration or encoding")
    tree = ET.fromstring(document)
    body = tree.find(W + "body")
    if tree.tag != W + "document" or body is None:
        raise Rejected("unexpected WordprocessingML document root")
    rows = []
    for number, paragraph in enumerate(body.iter(W + "p"), 1):
        text = "".join(node.text or "" for node in paragraph.iter(W + "t")).strip()
        if text:
            rows.append((number, text))
    if not rows:
        raise Rejected("empty WordprocessingML text")
    return rows


def evaluate_document(rows, metadata):
    text = "\n".join(value for _, value in rows)
    # Require either the explicit C code near class labels or a fund-level C class declaration.
    code = re.search(r"(?:(?i:C)\s*类[^\n]{0,70}002611|002611[^\n]{0,70}(?i:C)\s*类)", text)
    fund = re.search(FUND_NAME, text)
    if not fund or metadata["title"] not in "\n".join(value for _, value in rows[:45]):
        raise Rejected("body does not identify the pinned fund and document kind")
    declared_class = re.search(r"C\s*类基金份额", text)
    if not (code or declared_class):
        raise Rejected("body does not identify C class")
    extracts = {}
    for key, pattern in TOPICS.items():
        matches = []
        for number, value in rows:
            match = re.search(pattern, value)
            if match:
                left, right = max(0, match.start() - 50), min(len(value), match.end() + 185)
                matches.append({"paragraph": number, "excerpt": value[left:right]})
        extracts[key] = {"matched_paragraphs": len(matches), "excerpts": matches[:36]}
    return {
        "fund_name_marker": fund.group(),
        "requested_share_class": "C",
        "requested_share_code": FUND,
        "share_code_present_in_body": bool(re.search(r"(?<!\d)002611(?!\d)", text)),
        "share_code_and_class_adjacent": bool(code),
        "fund_body_mentions_c_class": bool(declared_class),
        "overall_applicability": "requires_clause_review",
        "paragraph_numbering": "1-based w:p order in w:body, including blank and table paragraphs",
        "nonempty_paragraphs": len(rows),
        "clauses": extracts,
    }


def analyze():
    documents = []
    for metadata in PAIRS:
        name = metadata["name"]
        page = inspect_transport(name + "-page", metadata["page_url"], 2 * MIB)
        doc = inspect_transport(name + "-docx", metadata["docx_url"], 12 * MIB)
        for record, inspect in (
            (page, lambda path, HTTP: check_page(path, HTTP, metadata)),
            (doc, lambda path, HTTP: evaluate_document(paragraphs(path, HTTP), metadata)),
        ):
            if "error" not in record:
                try:
                    record["extraction"] = inspect(WORK / record["body"], record)
                except (ValueError, OSError, LookupError, BadZipFile, ET.ParseError, RuntimeError) as error:
                    record["error"] = str(error)
        documents.append({
            **metadata, "publication": page, "attachment": doc,
            "evidence_status": "candidate_for_clause_review" if "error" not in page and "error" not in doc
            else "unverified",
        })
    ok = all(item["evidence_status"] == "candidate_for_clause_review" for item in documents)
    write_json("facts.json", {"fund_code": FUND, "documents": documents,
                              "status": "clause_review_required" if ok else "source_unverified"})
    return 0 if ok else 3


def fixture():
    path = WORK / "synthetic.docx"
    contract = PAIRS[0]
    xml = (
        f'<w:document xmlns:w="{W[1:-1]}"><w:body>'
        "<w:p><w:r><w:t>博时黄金ETF联接基金合同</w:t></w:r></w:p>"
        "<w:p/><w:p><w:r><w:t>C类基金份额 002611</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>估值日：例行估值。暂停估值：例外。</w:t></w:r></w:p>"
        "</w:body></w:document>"
    )
    signature = {"mime": "application/octet-stream", "signature_hex": "504b0304"}
    with ZipFile(path, "x", ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("word/document.xml", xml)
    result = evaluate_document(paragraphs(path, signature), contract)
    assert result["share_code_and_class_adjacent"]
    assert result["clauses"]["valuation_calendar"]["excerpts"][0]["paragraph"] == 4

    rejected = {}
    for case, operation in (
        ("html_mime", lambda: paragraphs(path, {**signature, "mime": "text/html"})),
        ("html_signature", lambda: paragraphs(path, {**signature, "signature_hex": "3c6874"})),
        ("wrong_identity", lambda: evaluate_document([(1, "另一基金合同 C类基金份额")], contract)),
    ):
        try:
            operation()
        except Rejected as error:
            rejected[case] = str(error)
        else:
            raise AssertionError(f"fixture unexpectedly accepted: {case}")

    duplicate = WORK / "duplicate.docx"
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        with ZipFile(duplicate, "x", ZIP_DEFLATED) as archive:
            archive.writestr("word/document.xml", xml)
            archive.writestr("word/document.xml", xml)
    try:
        paragraphs(duplicate, signature)
    except Rejected as error:
        assert str(error) == "duplicate ZIP entry"
        rejected["duplicate_zip"] = str(error)
    else:
        raise AssertionError("fixture unexpectedly accepted duplicate ZIP entry")

    # Exercise the real aggregate rejection path. The caller must see its exit 3.
    name = WORK / "contract-docx"
    name.with_suffix(".body").write_text("<html>synthetic access denied</html>")
    name.with_suffix(".status").write_text("0\t2000-01-01T00:00:00Z\t2000-01-01T00:00:00Z\n")
    name.with_suffix(".http.log").write_text(
        f'FAMS_HTTP\t403\t{contract["docx_url"]}\t0\t36\ttext/html\n'
    )
    write_json("fixture.json", {"positive": "C-class identity and paragraph indexing", "rejected": rejected,
                                "expected_aggregate_exit": 3})
    return analyze()


def clauses():
    # Fixed only after the source job. Neighboring paragraphs include definitions
    # split across headings, and the complete valuation and disclosure clauses.
    targets = (
        (
            "contract", "c03a7ad977c5af56e643d8a8862149ea87bd632253a1642acdcd015cd96407d0",
            [(1, 18), (108, 171), (195, 205), (224, 231), (275, 284), (294, 304),
             (354, 377), (764, 814), (923, 929), (982, 991), (1317, 1359)],
        ),
        (
            "prospectus", "6718f64051135375a7e2faf2f21b1415b632d64f7bb33186db7491c4fbb5a339",
            [(1, 18), (34, 39), (91, 125), (3920, 3932), (4023, 4051),
             (4624, 4674), (4783, 4789), (5259, 5262)],
        ),
    )
    verified = {}
    for name, expected, spans in targets:
        path = Path(f"/{name}-docx.body")
        with path.open("rb") as body:
            if path.stat().st_size > 12 * MIB:
                raise Rejected(f"{name} replay body exceeds byte limit")
            signature = body.read(8).hex()
            body.seek(0)
            digest = hashlib.file_digest(body, "sha256").hexdigest()
        if digest != expected:
            raise Rejected(f"{name} replay SHA does not match original receipt")
        rows = paragraphs(path, {"mime": "application/octet-stream", "signature_hex": signature})
        verified[name] = {
            "sha256": digest,
            "paragraphs": [
                {"paragraph": number, "text": value}
                for number, value in rows
                if any(first <= number <= last for first, last in spans)
            ],
        }
    write_json("clause-context.json", verified)
    return 0


def benchmark_transport(spec):
    name, url, limit, page_range = spec
    record = inspect_transport(name, url, limit)
    record.update(name=name, body_limit_bytes=limit, requested_physical_pages=page_range,
                  extracted_physical_pages=[], body_clauses_verified=False)
    if "error" not in record:
        try:
            timestamp = r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z"
            if any(not re.fullmatch(timestamp, record[key]) for key in
                   ("request_started_utc", "request_finished_utc")):
                raise Rejected("missing or invalid request timestamps")
            mime = record["mime"].split(";", 1)[0].strip().lower()
            if mime not in {"application/pdf", "application/octet-stream", "binary/octet-stream"}:
                raise Rejected("unexpected PDF MIME")
            with (WORK / record["body"]).open("rb") as body:
                marker = body.read(9)
                if not re.fullmatch(rb"%PDF-(?:1\.[0-7]|2\.0)[\r\n]", marker):
                    raise Rejected("missing PDF version header")
                body.seek(max(0, record["bytes"] - 4096))
                if not body.read().rstrip(b"\x00\t\n\f\r ").endswith(b"%%EOF"):
                    raise Rejected("missing PDF end marker")
            record.update(pdf_header=marker[:8].decode("ascii"), pdf_end_marker=True)
        except (ValueError, OSError) as error:
            record["error"] = str(error)
    if "error" in record:
        record["status"] = "source_failed"
    else:
        # This WSL installation has no native pdftotext executable or Poppler
        # runtime. Keep the bounded original and defer all page interpretation.
        record.update(status="acquired_text_unverified",
                      extraction_blocker="native_pdftotext_and_poppler_runtime_unavailable")
    return record


def benchmark_source():
    records = [benchmark_transport(spec) for spec in BENCHMARKS]
    write_json("benchmark-facts.json", {
        "status": "benchmark_session_unverified",
        "documents": records,
    })
    return 3


def benchmark_fixture():
    spec = BENCHMARKS[0]
    name, url, _, _ = spec
    marker_fixture = b"%PDF-1.7\n% synthetic format sentinels only\n%%EOF\n"
    body_path = WORK / f"{name}.body"
    status_path = WORK / f"{name}.status"
    http_path = WORK / f"{name}.http.log"
    cases = (
        ("marker_only", marker_fixture, "application/pdf", 200, url, 0, True, "acquired_text_unverified"),
        ("html", b"<html>denied</html>", "text/html", 200, url, 0, True, "unexpected PDF MIME"),
        ("spoofed_pdf_mime", b"<html>denied</html>", "application/pdf", 200, url, 0, True,
         "missing PDF version header"),
        ("no_end_marker", marker_fixture[:-6], "application/pdf", 200, url, 0, True,
         "missing PDF end marker"),
        ("redirect", marker_fixture, "application/pdf", 302, url, 0, True,
         "expected HTTP 200, pinned effective URL and verified TLS"),
        ("wrong_identity", marker_fixture, "application/pdf", 200, url + "?other", 0, True,
         "expected HTTP 200, pinned effective URL and verified TLS"),
        ("tls_failure", marker_fixture, "application/pdf", 0, url, 60, True, "curl exit 60"),
        ("missing_http_fields", marker_fixture, "application/pdf", 200, url, 0, False,
         "missing or ambiguous curl metadata"),
    )
    results = {}
    for case, body, mime, http, effective, curl_exit, write_metadata, expected in cases:
        body_path.write_bytes(body)
        status_path.write_text(f"{curl_exit}\t2000-01-01T00:00:00Z\t2000-01-01T00:00:01Z\n")
        metadata = f"FAMS_HTTP\t{http}\t{effective}\t0\t{len(body)}\t{mime}\n"
        http_path.write_text(metadata if write_metadata else "")
        result = benchmark_transport(spec)
        actual = result.get("error", result["status"])
        if actual != expected or result["extracted_physical_pages"] or result["body_clauses_verified"]:
            raise AssertionError(f"{case}: expected {expected}, got {actual}")
        results[case] = actual
    write_json("benchmark-fixture.json", {"format_and_transport_controls": results,
                                         "PDF_text_extractor_exercised": False})
    return 0


SSE_PDF = Path("/sse-510330.pdf")
SSE_PDF_SHA256 = "4d9da31a1a76bf97a90ab6adf096c40c68f59d19564d912d279751f2d55efb11"


def load_pypdf():
    sys.path.insert(0, "/local-pdf")
    import pypdf

    if pypdf.__version__ != "6.14.2" or pypdf.__file__ != "/local-pdf/pypdf/__init__.py":
        raise Rejected("unexpected PDF tool version or path")
    return pypdf


def read_pdf_range(pypdf, path, expected_sha, first, last, result):
    if not 1 <= first <= last:
        raise Rejected("invalid physical page range")
    read_pdf_pages(pypdf, path, expected_sha, range(first, last + 1), result)


def read_pdf_pages(pypdf, path, expected_sha, numbers, result):
    with path.open("rb") as source:
        size = path.stat().st_size
        result["bytes"] = size
        if not 0 < size <= 12 * MIB:
            raise Rejected("PDF input exceeds byte limit or is empty")
        digest = hashlib.file_digest(source, "sha256").hexdigest()
        result["sha256"] = digest
        if digest != expected_sha:
            raise Rejected("PDF SHA-256 mismatch")
        source.seek(0)
        reader = pypdf.PdfReader(source, strict=True)
        result["pdf_objects_readable"] = True
        result["encrypted"] = reader.is_encrypted
        if reader.is_encrypted:
            raise Rejected("encrypted PDF")
        result["physical_page_count"] = len(reader.pages)
        if numbers[-1] > result["physical_page_count"]:
            raise Rejected("PDF has too few physical pages")
        output_bytes = 0
        for number in numbers:
            page_text = reader.pages[number - 1].extract_text().strip()
            if not page_text:
                raise Rejected(f"empty text on physical page {number}")
            output_bytes += len(json.dumps(page_text, ensure_ascii=False).encode())
            if output_bytes > MIB - 4096:
                raise Rejected("PDF text output exceeds byte limit")
            result["pages"].append({
                "physical_page": number,
                "text_bytes": len(page_text.encode()),
                "text": page_text,
            })


def benchmark_replay():
    result = {
        "status": "text_unverified",
        "input": "benchmark-source-EOlVmJoi/work/sse-510330.body",
        "requested_physical_pages": [120, 125],
        "pdf_objects_readable": False,
        "encrypted": None,
        "physical_page_count": None,
        "pages": [],
    }
    pypdf = load_pypdf()
    result["tool_version"] = pypdf.__version__
    try:
        read_pdf_range(pypdf, SSE_PDF, SSE_PDF_SHA256, 120, 125, result)
        page_texts = [re.sub(r"\s+", "", page["text"]) for page in result["pages"]]
        result["scope_markers"] = {
            "index_name": "沪深300" in "".join(page_texts),
            "method_subject": any(re.search(r"指数的?计算|指数的?编制|指数编制方案|指数计算方法", page)
                                  for page in page_texts),
        }
        if not all(result["scope_markers"].values()):
            raise Rejected("expected benchmark methodology markers absent in pinned pages")
        result["status"] = "extracted_pending_clause_review"
    except (pypdf.errors.PyPdfError, ValueError, OSError, KeyError) as error:
        result["error"] = f"{type(error).__name__}: {error}"[:500]
    write_json("benchmark-replay.json", result)
    return 3 if "error" in result else 0


def benchmark_replay_fixture():
    pypdf = load_pypdf()
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    writer = pypdf.PdfWriter()
    for number in range(1, 6):
        page = writer.add_blank_page(width=200, height=200)
        if number == 4:
            continue
        page[NameObject("/Resources")] = DictionaryObject({
            NameObject("/Font"): DictionaryObject({
                NameObject("/F1"): DictionaryObject({
                    NameObject("/Type"): NameObject("/Font"),
                    NameObject("/Subtype"): NameObject("/Type1"),
                    NameObject("/BaseFont"): NameObject("/Helvetica"),
                }),
            }),
        })
        stream = DecodedStreamObject()
        stream.set_data(f"BT /F1 12 Tf 20 100 Td (synthetic page {number}) Tj ET".encode("ascii"))
        page[NameObject("/Contents")] = writer._add_object(stream)

    target = WORK / "synthetic-replay.pdf"
    with target.open("xb") as output:
        writer.write(output)
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    positive = {"pages": []}
    read_pdf_range(pypdf, target, digest, 2, 3, positive)
    assert positive["physical_page_count"] == 5 and not positive["encrypted"]
    assert [(page["physical_page"], page["text"]) for page in positive["pages"]] == [
        (2, "synthetic page 2"), (3, "synthetic page 3")
    ]
    invalid = WORK / "synthetic-damaged.pdf"
    invalid.write_bytes(b"%PDF-1.7\n% missing objects\n")
    invalid_sha = hashlib.sha256(invalid.read_bytes()).hexdigest()
    rejected = {}
    for case, path, sha, last, error_type in (
        ("bad_pdf", invalid, invalid_sha, 2, pypdf.errors.PdfReadError),
        ("insufficient_pages", target, digest, 6, Rejected),
        ("empty_page", target, digest, 4, Rejected),
        ("wrong_hash", target, "0" * 64, 2, Rejected),
    ):
        try:
            read_pdf_range(pypdf, path, sha, 2, last, {"pages": []})
        except error_type as error:
            rejected[case] = str(error)
        else:
            raise AssertionError(f"{case} should have failed")
    write_json("benchmark-replay-fixture.json", {
        "tool_version": pypdf.__version__,
        "selected_physical_pages": [2, 3],
        "rejected": rejected,
    })
    return 0


EXCHANGE_SOURCES = (
    ("sse-notice", "https://www.sse.com.cn/lawandrules/sselawsrules2025/stocks/exchange/c/c_20260424_10816482.shtml", MIB // 2),
    ("sse-rules", "https://www.sse.com.cn/lawandrules/sselawsrules2025/stocks/exchange/c/10816482/files/e3a3b98e36894edca77841837936e006.docx", 2 * MIB),
    ("sse-deferred", "https://www.sse.com.cn/lawandrules/sselawsrules2025/stocks/exchange/c/10816482/files/c4510656662e48dc9d8d0deb8cc864b3.docx", MIB),
    ("szse-notice", "https://www.szse.cn/lawrules/rule/trade/current/t20260424_620190.html", MIB // 2),
    ("szse-rules", "https://docs.static.szse.cn/www/lawrules/rule/trade/W020260424690713155663.pdf", 4 * MIB),
)
SZSE_PAGES = (1, 2, 6, 7, 24, 25, 29, 30, 37, 38, 39, 40)
NOTICE_RE = re.compile(
    r"交易规则|施行|生效|发布.*通知|废止|同时停止|暂缓|附件|〔2026〕|2026\s*[年.-]|二[〇○零]二六年"
)
SESSION_RE = re.compile(
    r"交易日为|交易时间.{0,26}(?:调整|变更|延长|缩短)|交易时间为|[0-9]{1,2}[：:]\d{2}"
    r"|开盘价|收盘价|证券指数|指数(?:计算|编制|发布|行情)|(?:纳入|计入|影响).{0,12}指数"
    r"|临时停市|技术性停牌|证券交易异常|异常情况.{0,12}(?:处置|处理)|盘后固定价格交易"
    r"|不计入即时行情|交易异常|恢复交易"
)


class NoticeHTML(HTMLParser):
    blocks = {"title", "div", "h1", "h2", "h3", "p", "li", "br", "tr", "section", "article"}
    ignored = {"script", "style", "noscript"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.links = []
        self.skipping = None

    def handle_starttag(self, tag, attrs):
        if self.skipping:
            return
        if tag in self.ignored:
            self.skipping = tag
        if tag in self.blocks:
            self.parts.append("\n")
        if tag == "a":
            href = dict(attrs).get("href")
            if href:
                self.links.append(href)

    def handle_endtag(self, tag):
        if self.skipping:
            if tag == self.skipping:
                self.skipping = None
        elif tag in self.blocks:
            self.parts.append("\n")

    def handle_data(self, value):
        if not self.skipping:
            self.parts.append(re.sub(r"\s+", " ", value))


def exchange_notice(path, mime, exchange, attachments):
    if mime.split(";", 1)[0].strip().lower() not in {"text/html", "application/xhtml+xml"}:
        raise Rejected("unexpected notice MIME")
    raw = path.read_bytes()
    try:
        html = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        html = raw.decode("gb18030")
    parser = NoticeHTML()
    parser.feed(html)
    parser.close()
    lines = [line.strip() for line in "".join(parser.parts).splitlines() if line.strip()]
    flat = re.sub(r"\s+", "", "".join(lines))
    if exchange + "交易规则" not in flat or "2026" not in flat:
        raise Rejected("notice text lacks exchange rule or 2026 identity")
    relevant = [
        {"visible_line": number, "text": line[:600]}
        for number, line in enumerate(lines, 1)
        if NOTICE_RE.search(line)
    ]
    return {"lines": relevant[:64], "attachment_href_matches": {
        filename: [link for link in parser.links if link.split("?", 1)[0].endswith("/" + filename)
                   or link == filename][:3]
        for filename in attachments
    }}


def exchange_docx(path, record, deferred):
    rows = paragraphs(path, record)
    heading = re.sub(r"\s+", "", "".join(text for _, text in rows[:20]))
    if deferred:
        if "暂缓实施" not in heading or len(rows) > 200:
            raise Rejected("deferred attachment identity or 200-paragraph bound failed")
        return {"paragraphs": [{"paragraph": number, "text": value} for number, value in rows]}
    if "上海证券交易所交易规则" not in heading:
        raise Rejected("SSE trading-rule title missing")
    primary = {index for index, (_, value) in enumerate(rows) if SESSION_RE.search(value)}
    if not primary:
        raise Rejected("SSE session clauses missing")
    surrounding = {index + delta for index in primary for delta in (-1, 1)
                   if 0 <= index + delta < len(rows)}
    chosen = sorted((list(range(min(4, len(rows)))) + sorted(primary - set(range(4))) +
                     sorted(surrounding - primary - set(range(4))))[:150])
    return {"matched_paragraph_count": len(primary), "paragraphs": [
        {"paragraph": rows[index][0], "text": rows[index][1]} for index in chosen
    ]}


def exchange_rules_source():
    records = []
    for name, url, limit in EXCHANGE_SOURCES:
        record = inspect_transport(name, url, limit)
        record.update(source=name, body_limit_bytes=limit)
        records.append(record)
        if "error" in record:
            continue
        path = WORK / record["body"]
        try:
            if name == "sse-notice":
                record["extraction"] = exchange_notice(path, record["mime"], "上海证券交易所", (
                    "e3a3b98e36894edca77841837936e006.docx", "c4510656662e48dc9d8d0deb8cc864b3.docx",
                ))
            elif name == "szse-notice":
                record["extraction"] = exchange_notice(path, record["mime"], "深圳证券交易所",
                                                       ("W020260424690713155663.pdf",))
            elif name in {"sse-rules", "sse-deferred"}:
                record["extraction"] = exchange_docx(path, record, name == "sse-deferred")
            else:
                mime = record["mime"].split(";", 1)[0].strip().lower()
                if mime not in {"application/pdf", "application/octet-stream", "binary/octet-stream"}:
                    raise Rejected("unexpected SZSE PDF MIME")
                if not bytes.fromhex(record["signature_hex"]).startswith(b"%PDF-"):
                    raise Rejected("SZSE PDF signature missing")
                extraction = {"requested_physical_pages": SZSE_PAGES, "pages": []}
                record["extraction"] = extraction
                read_pdf_pages(load_pypdf(), path, record["sha256"], SZSE_PAGES, extraction)
                pages = {item["physical_page"]: re.sub(r"\s+", "", item["text"])
                         for item in extraction["pages"]}
                markers = {
                    "title": "深圳证券交易所交易规则" in pages[1],
                    "time": "竞价" in pages[6] + pages[7],
                    "close": "收盘价" in pages[24] + pages[25],
                    "index": "指数" in pages[29] + pages[30],
                    "exception": "异常" in pages[37] + pages[38] + pages[39] + pages[40],
                }
                extraction["scope_markers"] = markers
                if not all(markers.values()):
                    raise Rejected("expected SZSE rule sections missing in fixed pages")
        except (ValueError, OSError, LookupError, BadZipFile, ET.ParseError, RuntimeError, ImportError) as error:
            record["error"] = f"{type(error).__name__}: {error}"[:500]
        except Exception as error:
            # A PDF library parse failure must not erase completed sibling receipts.
            if name != "szse-rules" or not type(error).__module__.startswith("pypdf."):
                raise
            record["error"] = f"{type(error).__name__}: {error}"[:500]
        if "extraction" in record and len(json.dumps(record["extraction"], ensure_ascii=False).encode()) > MIB // 2:
            del record["extraction"]
            record["error"] = "per-source extraction exceeds 512 KiB"

    result = {"documents": records}
    # Keep every transport receipt if the selected text is too large in aggregate.
    if len(json.dumps(result, ensure_ascii=False, indent=2).encode()) > MIB - 1024:
        for record in records:
            if "extraction" in record:
                del record["extraction"]
                record["error"] = "aggregate extraction exceeds 1 MiB"
    ok = all("error" not in record for record in records)
    result["status"] = "extracted_pending_clause_review" if ok else "partial_or_failed"
    write_json("exchange-rules-facts.json", result)
    return 0 if ok else 3


def exchange_rules_fixture():
    body = WORK / "notice.body"
    body.write_text("<h1>关于发布《上海证券交易所交易规则（2026年修订）》的通知</h1>"
                    "<script>不应输出的暂缓内容</script><p>自2026年7月6日起施行。</p>"
                    "<a href='./rules.docx'>附件</a>")
    notice = exchange_notice(body, "text/html", "上海证券交易所", ("rules.docx",))
    assert notice["attachment_href_matches"] == {"rules.docx": ["./rules.docx"]}
    assert all("不应输出" not in entry["text"] for entry in notice["lines"])
    assert any("7月6日" in entry["text"] for entry in notice["lines"])
    rejected = {}
    for label, operation in (
        ("wrong_notice_exchange", lambda: exchange_notice(body, "text/html", "深圳证券交易所", ())),
        ("wrong_notice_mime", lambda: exchange_notice(body, "application/pdf", "上海证券交易所", ())),
        ("html_in_docx", lambda: exchange_docx(body, {"mime": "text/html"}, False)),
    ):
        try:
            operation()
        except Rejected as error:
            rejected[label] = str(error)
        else:
            raise AssertionError(f"{label} unexpectedly passed")
    assert SZSE_PAGES == (1, 2, 6, 7, 24, 25, 29, 30, 37, 38, 39, 40)
    write_json("exchange-rules-fixture.json", {"notice": notice, "rejected": rejected,
                                               "fixed_Szse_pages": SZSE_PAGES})
    return 0


def exchange_rules_time_replay():
    path = Path("/sse-rules.docx")
    with path.open("rb") as body:
        signature = body.read(8).hex()
        body.seek(0)
        digest = hashlib.file_digest(body, "sha256").hexdigest()
    if digest != "fc922c433438b2636cb631eab25cca405209712acbb6aaded768c45456ff8888":
        raise Rejected("SSE time-clause replay SHA-256 mismatch")
    context = [
        {"paragraph": number, "text": value}
        for number, value in paragraphs(path, {"mime": "application/octet-stream", "signature_hex": signature})
        if 66 <= number <= 73
    ]
    if not any(row["text"].startswith("2.4.2") for row in context):
        raise Rejected("SSE time-clause context missing")
    write_json("exchange-rules-time.json", {"sha256": digest, "paragraphs": context})
    return 0


if __name__ == "__main__":
    if sys.argv[1:] == ["fixture"]:
        sys.exit(fixture())
    if sys.argv[1:] == ["source"]:
        sys.exit(analyze())
    if sys.argv[1:] == ["clauses"]:
        sys.exit(clauses())
    if sys.argv[1:] == ["benchmark-fixture"]:
        sys.exit(benchmark_fixture())
    if sys.argv[1:] == ["benchmark-source"]:
        sys.exit(benchmark_source())
    if sys.argv[1:] == ["benchmark-replay-fixture"]:
        sys.exit(benchmark_replay_fixture())
    if sys.argv[1:] == ["benchmark-replay"]:
        sys.exit(benchmark_replay())
    if sys.argv[1:] == ["exchange-rules-fixture"]:
        sys.exit(exchange_rules_fixture())
    if sys.argv[1:] == ["exchange-rules-source"]:
        sys.exit(exchange_rules_source())
    if sys.argv[1:] == ["exchange-rules-time-replay"]:
        sys.exit(exchange_rules_time_replay())
    sys.exit(2)
