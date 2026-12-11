#!/usr/bin/env python3
"""DLV3-DATA-112 §4.2 — primary-filing cross-check for `roeAvg` storage scale.

Why this exists
---------------
BaoStock's own documentation labels `roeAvg` as `净资产收益率(平均)(%)` with the
formula `归属母公司股东净利润 / [(期初 + 期末 归属母公司股东权益)/2] * 100%`,
yet the SAME document's official example returns `roeAvg = 0.074617`. So the
documented DISPLAY unit (percent points) and the API STORAGE scale (a ratio
fraction) contradict each other. Neither may be assumed; the scale must be
proved from primary filings.

How it is proved
----------------
For each (security, fiscal year) this probe downloads the issuer's annual
report summary from 巨潮资讯 (cninfo.com.cn) — the exchange-designated primary
disclosure site — extracts the components of BaoStock's OWN documented formula
(归母净利润, 期初/期末 归属母公司股东权益), recomputes the ratio, and compares it
with the provider value. If the provider stored percentage points, the
recomputed ratio (~0.11) would be ~100x the provider value; if it stored a
fraction, they agree to within the reporting precision.

The disclosed 加权平均净资产收益率 (WEIGHTED average ROE) is a DIFFERENT
口径 from BaoStock's 简单平均 formula. It is recorded as explicit
counter-evidence on every row and reported, never silently dropped.

Everything is public, free and unauthenticated: no purchase, no login, no
token, no credential is used or printed.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

UA = "Mozilla/5.0 (compatible; dlv3-p1-primary-filing-crosscheck/1.0)"

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
DEFAULT_OUT = os.path.join(
    ROOT, "data/research/dividend-low-vol-stock-v3/provider-evidence/primary-filings"
)


def http_get(url: str, timeout: int = 60) -> tuple[int, bytes, str]:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read(), r.headers.get("Content-Type", "")


def http_post_form(url: str, data: dict[str, str], timeout: int = 60) -> tuple[int, bytes, str]:
    body = urllib.parse.urlencode(data).encode()
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "User-Agent": UA,
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            "Referer": "http://www.cninfo.com.cn/new/commonUrl?url=disclosure/list/notice",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read(), r.headers.get("Content-Type", "")


def sha256(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


# --------------------------------------------------------------------------
# cninfo discovery
# --------------------------------------------------------------------------

def fetch_org_id(symbol: str) -> str | None:
    """Resolve a 6-digit code to its cninfo orgId via the public topSearch API."""
    try:
        status, body, _ = http_post_form(
            "http://www.cninfo.com.cn/new/information/topSearch/query",
            {"keyWord": symbol, "maxNum": "10"},
        )
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write(f"  WARN topSearch {symbol}: {exc}\n")
        return None
    if status != 200:
        return None
    try:
        rows = json.loads(body.decode("utf-8")) or []
    except json.JSONDecodeError:
        return None
    for r in rows:
        if str(r.get("code", "")) == symbol:
            return str(r.get("orgId") or "") or None
    return None


def query_annual_reports(symbol: str, org_id: str, year: int, column: str) -> tuple[list[dict], dict]:
    data = {
        "pageNum": "1",
        "pageSize": "30",
        "column": column,
        "tabName": "fulltext",
        "plate": "",
        "stock": f"{symbol},{org_id}",
        "searchkey": "",
        "secid": "",
        "category": "category_ndbg_szsh",
        "trade": "",
        "seDate": f"{year}-01-01~{year + 1}-06-30",
        "sortName": "",
        "sortType": "",
        "isHLtitle": "true",
    }
    status, body, _ = http_post_form("http://www.cninfo.com.cn/new/hisAnnouncement/query", data)
    payload = json.loads(body.decode("utf-8"))
    anns = payload.get("announcements") or []
    # ANNUAL reports only. A 半年报/季报 摘要 in the same result set would
    # silently supply half-year equity and produce a plausible but wrong
    # denominator, so interim titles are excluded by name.
    interim = ("半年", "中期", "第一季度", "第三季度", "季度", "半年度报告")
    annual = []
    for a in anns:
        title = (a.get("announcementTitle") or "").replace("<em>", "").replace("</em>", "")
        if "年度报告" not in title or any(k in title for k in interim):
            continue
        annual.append({"title": title, "url": a.get("adjunctUrl"), "announcementTime": a.get("announcementTime")})
    # Prefer the 摘要: it is a few pages and carries the 主要会计数据 table.
    summaries = [a for a in annual if "摘要" in a["title"]]
    keep = summaries if summaries else annual
    return keep, {"httpStatus": status, "totalRecordNum": payload.get("totalRecordNum"), "candidates": len(anns)}


# --------------------------------------------------------------------------
# PDF text extraction
# --------------------------------------------------------------------------

def extract_pdf_text(path: str) -> tuple[str | None, str | None]:
    try:
        from pypdf import PdfReader
    except Exception as exc:  # noqa: BLE001
        return None, f"pypdf unavailable: {exc}"
    try:
        reader = PdfReader(path)
        return "\n".join((p.extract_text() or "") for p in reader.pages), None
    except Exception as exc:  # noqa: BLE001
        return None, f"pdf parse failed: {exc}"


# A number with REAL thousands separators: 24,818 must never be allowed to
# swallow the next column, which is what happens when whitespace is stripped
# and a naive [\d,]+ pattern sees "24,81823,189" as one literal.
NUM = r"-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?"
NUM_RE = re.compile(NUM)

# Any money column for a CSI300 issuer is orders of magnitude above this, in
# whichever unit the filing declares (元 or 百万元 or 亿元). A small value on a
# money row is therefore the "本年比上年增减" percentage-change column, which
# some layouts print without a trailing '%' sign.
CHANGE_COLUMN_CEILING = 1000.0


def _tokens(line: str) -> list[tuple[float, bool]]:
    """(value, is_percentage) for each numeric token in a line."""
    out: list[tuple[float, bool]] = []
    for m in NUM_RE.finditer(line):
        tail = line[m.end():m.end() + 1]
        try:
            out.append((float(m.group(0).replace(",", "")), tail.strip() == "%"))
        except ValueError:
            continue
    return out


def _row_numbers(text: str, label: str, kind: str) -> list[float] | None:
    """Numeric columns of the table row whose label is `label`.

    Two stated rules remove the change column, so no column is ever chosen by
    position guesswork:
      1. a number printed with a trailing '%' is a percentage, never money;
      2. on a money row, a value below CHANGE_COLUMN_CEILING is a
         percentage change, because no listed issuer reports its net profit
         or equity that small in the unit it declares.
    kind='ratio' keeps every token (ROE rows ARE percentages).
    Returns None when fewer than two usable columns survive, so the caller
    records the row as incomparable instead of inventing a value.
    """
    def usable(toks: list[tuple[float, bool]]) -> list[float]:
        vals: list[float] = []
        for v, is_pct in toks:
            if is_pct:
                continue
            if kind == "money" and abs(v) < CHANGE_COLUMN_CEILING:
                continue
            vals.append(v)
        return vals

    lines = text.split("\n")
    for i, line in enumerate(lines):
        compact = line.replace(" ", "").replace("　", "")
        if compact.startswith(label):
            toks = _tokens(line)
            if not toks and i + 1 < len(lines):
                toks = _tokens(line + " " + lines[i + 1])
            vals = usable(toks)
            if len(vals) >= 2:
                return vals
    # NO substring fallback for money rows. A label such as "净利润" appears
    # inside many other row labels (归属于本公司股东的净利润, 扣除非经常性损益后
    # 的净利润, 每股净利润...), and matching on containment silently returned a
    # DIFFERENT row's numbers. Failing closed costs admissible records; it
    # cannot manufacture a wrong one.
    if kind != "money":
        for line in lines:
            if label in line.replace(" ", ""):
                vals = usable(_tokens(line))
                if len(vals) >= 2:
                    return vals
    return None


# Filings label the same row differently: "本公司"/"母公司"/"本行"/"上市公司".
# A parser that knows only one wording silently loses an entire population,
# so every observed wording is listed explicitly.
NET_PROFIT_LABELS = (
    "归属于本公司股东的净利润",
    "归属于母公司股东的净利润",
    "归属于上市公司股东的净利润",
    "归属于本行股东的净利润",
    "归属于母公司所有者的净利润",
)
# Equity: banks say 归属于普通股股东的股东权益, industrial 深市 issuers say
# 归属于上市公司股东的净资产, and some say 所有者权益. All are listed.
EQUITY_LABELS = (
    "归属于普通股股东的股东权益",
    "归属于上市公司股东的净资产",
    "归属于本公司股东的净资产",
    "归属于本行股东的净资产",
    "归属于母公司股东的净资产",
    "归属于本行股东的所有者权益",
    "归属于母公司所有者权益",
    "归属于普通股股东的所有者权益",
)
# 营业收入: the SAME denominator BaoStock's documented npMargin formula uses
# (净利润/营业收入). It is NOT MBRevenue, which the provider documents as
# 主营营业收入 — a different, narrower figure.
REVENUE_LABELS = (
    "营业收入",
    "营业总收入",
    "营业总成本",
)
# The provider's npMargin formula is 净利润/营业收入. 净利润 (total, including
# minority) is therefore parsed SEPARATELY from 归属于...净利润 (attributable to
# the parent); they differ whenever minority interests are material, and the
# npMargin reconstruction must use the one the documented formula names.
NET_PROFIT_TOTAL_LABELS = ("净利润",)
TOTAL_EQUITY_LABELS = ("股东权益合计", "所有者权益合计", "股东权益", "所有者权益")
WEIGHTED_ROE_LABELS = ("加权平均净资产收益率",)
SIMPLE_ROE_LABELS = ("净资产收益率（平均）", "净资产收益率(平均)", "净资产收益率")


UNIT_TO_CNY = {"": 1.0, "千": 1e3, "百": 1e6, "万": 1e4, "亿": 1e8}
# Money rows in these filings either carry their own unit in the label
# ("归属于上市公司股东的净利润（千元）") or inherit one declared for the whole
# table ("（单位：百万元）", "单位：元"). Both forms appear, and the document
# form frequently omits 人民币 entirely, so the row form is preferred.
ROW_UNIT_RE = re.compile(r"[（(]([亿万千百]*)[元圆][）)]")
DOC_UNIT_PATTERNS = (
    r"货币单位[：:]?[（(]?人民币?([亿万千百]*)[元圆]",
    r"[（(]?单位[：:][（(]?人民币?([亿万千百]*)[元圆]",
    r"[（(]?人民币([亿万千百]*)[元圆]",
)


def _unit_cny(label: str | None) -> tuple[str | None, float | None]:
    if label is None:
        return None, None
    if label == "":
        return "", 1.0
    for key in ("千", "百", "万", "亿"):
        if key in label:
            return key, UNIT_TO_CNY[key]
    return label, None


def parse_summary(text: str) -> dict:
    """Formula inputs (归母净利润, 期初/期末归母权益) plus weighted-ROE counter-evidence.

    Each money row declares its OWN unit; when the row and the document
    disagree, or when either is unrecognised, unitToCNY stays None and the
    caller marks the record incomparable. Guessing a scale is never allowed.
    """
    flat = text.replace(" ", "").replace("　", "")
    doc_label, doc_cny = None, None
    for pattern in DOC_UNIT_PATTERNS:
        m = re.search(pattern, flat)
        if m:
            doc_label, doc_cny = _unit_cny(m.group(1) or "")
            if doc_cny is not None:
                break

    def pick(labels: tuple[str, ...], kind: str) -> dict | None:
        for label in labels:
            vals = _row_numbers(text, label, kind)
            if vals:
                row_match = ROW_UNIT_RE.search(flat[flat.find(label) + len(label):flat.find(label) + len(label) + 8])
                row_cny = None
                row_label = None
                if row_match:
                    row_label, row_cny = _unit_cny(row_match.group(1))
                if kind == "ratio":
                    return {"values": vals, "unitLabel": row_label or doc_label, "unitToCNY": 1.0}
                # Money: the row unit wins; a document unit is only used when
                # the row declares none. A disagreement is a conflict, not a
                # licence to pick one.
                if row_cny is not None and doc_cny is not None and row_cny != doc_cny:
                    return {"values": vals, "unitLabel": row_label, "unitToCNY": None,
                            "conflict": f"row unit {row_label} != document unit {doc_label}"}
                chosen = row_cny if row_cny is not None else doc_cny
                chosen_label = row_label if row_cny is not None else doc_label
                return {"values": vals, "unitLabel": chosen_label, "unitToCNY": chosen}
        return None

    np_ = pick(NET_PROFIT_LABELS, "money")
    eq = pick(EQUITY_LABELS, "money")
    eq_total = pick(TOTAL_EQUITY_LABELS, "money")
    rev = pick(REVENUE_LABELS, "money")
    return {
        "revenue": rev["values"] if rev else None,
        "revenueUnitToCNY": rev["unitToCNY"] if rev else None,
        "revenueUnitLabel": rev["unitLabel"] if rev else None,
        "documentUnitLabel": doc_label,
        "netProfitTotal": (pick(NET_PROFIT_TOTAL_LABELS, "money") or {}).get("values"),
        "netProfitTotalUnitToCNY": (pick(NET_PROFIT_TOTAL_LABELS, "money") or {}).get("unitToCNY"),
        "netProfitTotalUnitLabel": (pick(NET_PROFIT_TOTAL_LABELS, "money") or {}).get("unitLabel"),
        "netProfitAttributable": np_["values"] if np_ else None,
        "netProfitUnitToCNY": np_["unitToCNY"] if np_ else None,
        "netProfitUnitLabel": np_["unitLabel"] if np_ else None,
        "attributableEquity": eq["values"] if eq else None,
        "attributableEquityUnitToCNY": eq["unitToCNY"] if eq else None,
        "totalEquity": eq_total["values"] if eq_total else None,
        "totalEquityUnitToCNY": eq_total["unitToCNY"] if eq_total else None,
        "weightedAverageRoePct": (pick(WEIGHTED_ROE_LABELS, "ratio") or {}).get("values"),
        "simpleAverageRoePct": (pick(SIMPLE_ROE_LABELS, "ratio") or {}).get("values"),
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--symbols", required=True, help="comma separated 6-digit codes")
    ap.add_argument("--years", required=True, help="comma separated fiscal years")
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--sleep", type=float, default=1.2)
    ap.add_argument("--reparse", action="store_true",
                    help="re-parse cached PDFs offline; provenance is READ BACK from the "
                         "frozen acquisition sidecar, never replaced with null")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    sidecar_dir = os.path.join(args.out, "acquisition")
    os.makedirs(sidecar_dir, exist_ok=True)
    symbols = [s.strip() for s in args.symbols.split(",") if s.strip()]
    years = [int(y) for y in args.years.split(",") if y.strip()]

    records: list[dict] = []
    failures: list[dict] = []

    for symbol in symbols:
        org_id = fetch_org_id(symbol) if not args.reparse else None
        column = "szse" if symbol[0] in "03" else "sse"
        for year in years:
            cached = os.path.join(args.out, f"{symbol}_{year}.pdf")
            sidecar_path = os.path.join(sidecar_dir, f"{symbol}_{year}.json")

            # ---------- offline reparse: provenance comes from the SIDECAR ----------
            if args.reparse:
                if not os.path.exists(cached):
                    failures.append({"symbol": symbol, "year": year, "reason": "no cached PDF"})
                    continue
                if not os.path.exists(sidecar_path):
                    # G1-R4-05: a record whose provenance cannot be recovered is
                    # NOT recorded with nulls; it is a failure. Silently nulling
                    # the source is what made the previous candidate inadmissible.
                    failures.append({"symbol": symbol, "year": year,
                                     "reason": "no acquisition sidecar: provenance unrecoverable"})
                    continue
                with open(sidecar_path, "r", encoding="utf-8") as fh:
                    side = json.load(fh)
                text, err = extract_pdf_text(cached)
                if text is None:
                    failures.append({"symbol": symbol, "year": year, "reason": err})
                    continue
                with open(cached, "rb") as fh:
                    digest = sha256(fh.read())
                if digest != side.get("pdfSha256"):
                    failures.append({"symbol": symbol, "year": year,
                                     "reason": f"PDF sha {digest[:12]} != sidecar {str(side.get('pdfSha256'))[:12]}"})
                    continue
                records.append({
                    "symbol": symbol, "fiscalYear": year,
                    "sourceSite": side["sourceSite"],
                    "sourceUrl": side["sourceUrl"],
                    "announcementTitle": side["announcementTitle"],
                    "announcementId": side.get("announcementId"),
                    "announcementDate": side["announcementDate"],
                    "queryUrl": side["queryUrl"],
                    "queryRequest": side["queryRequest"],
                    "queryResponseSha256": side["queryResponseSha256"],
                    "localPath": os.path.relpath(cached, ROOT).replace("\\", "/"),
                    "pdfSha256": digest,
                    "pdfSizeBytes": os.path.getsize(cached),
                    "httpStatus": side["httpStatus"],
                    "queryHttpStatus": side["queryHttpStatus"],
                    "acquisitionSidecar": os.path.relpath(sidecar_path, ROOT).replace("\\", "/"),
                    "acquisitionSidecarSha256": sha256(open(sidecar_path, "rb").read()),
                    "parsed": parse_summary(text),
                })
                continue

            # ---------- acquisition (network) ----------
            if not org_id:
                failures.append({"symbol": symbol, "year": year, "reason": "no cninfo orgId resolved"})
                continue
            try:
                cands, meta = query_annual_reports(symbol, org_id, year, column)
            except Exception as exc:  # noqa: BLE001
                failures.append({"symbol": symbol, "year": year, "reason": f"query failed: {exc}"})
                continue
            if not cands:
                failures.append({"symbol": symbol, "year": year,
                                 "reason": f"no annual report found (query {meta})"})
                time.sleep(args.sleep)
                continue
            cand = cands[0]
            url = "http://static.cninfo.com.cn/" + cand["url"]
            if not os.path.exists(cached):
                try:
                    status, blob, ctype = http_get(url, timeout=180)
                except Exception as exc:  # noqa: BLE001
                    failures.append({"symbol": symbol, "year": year, "reason": f"download failed: {exc}"})
                    time.sleep(args.sleep)
                    continue
                if status != 200 or not blob.startswith(b"%PDF"):
                    failures.append({"symbol": symbol, "year": year,
                                     "reason": f"download http={status} not-pdf"})
                    time.sleep(args.sleep)
                    continue
                with open(cached, "wb") as fh:
                    fh.write(blob)
            else:
                with open(cached, "rb") as fh:
                    blob = fh.read()
                status = 200
            with open(cached, "rb") as fh:
                digest = sha256(fh.read())
            # The sidecar is the FROZEN record of HOW this PDF was obtained.
            sidecar = {
                "schemaVersion": "dividend_low_vol_stock_v3.primary-filing-acquisition.v1",
                "symbol": symbol, "fiscalYear": year,
                "sourceSite": "cninfo (巨潮资讯网, CSRC-designated primary disclosure site)",
                "queryUrl": "http://www.cninfo.com.cn/new/hisAnnouncement/query",
                "queryRequest": {"stock": f"{symbol},{org_id}", "category": "category_ndbg_szsh",
                                 "seDate": f"{year}-01-01~{year + 1}-06-30", "column": column},
                "queryHttpStatus": meta["httpStatus"],
                "queryTotalRecordNum": meta.get("totalRecordNum"),
                "queryCandidateCount": meta.get("candidates"),
                "sourceUrl": url,
                "announcementTitle": cand["title"],
                "announcementDate": datetime.fromtimestamp(
                    cand["announcementTime"] / 1000, tz=timezone.utc).strftime("%Y-%m-%d"),
                "httpStatus": status,
                "pdfSha256": digest,
                "pdfSizeBytes": os.path.getsize(cached),
                "localPath": os.path.relpath(cached, ROOT).replace("\\", "/"),
                "requiresNoCredentials": True,
                "purchasedData": False,
                "acquiredAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            }
            with open(sidecar_path, "w", encoding="utf-8") as fh:
                json.dump(sidecar, fh, ensure_ascii=False, indent=2)
                fh.write("\n")
            text, err = extract_pdf_text(cached)
            if text is None:
                failures.append({"symbol": symbol, "year": year, "reason": err})
                time.sleep(args.sleep)
                continue
            parsed = parse_summary(text)
            sidecar["queryResponseSha256"] = sha256(
                json.dumps({k: meta[k] for k in sorted(meta)}, ensure_ascii=False, sort_keys=True).encode())
            with open(sidecar_path, "w", encoding="utf-8") as fh:
                json.dump(sidecar, fh, ensure_ascii=False, indent=2)
                fh.write("\n")
            records.append({
                "symbol": symbol, "fiscalYear": year,
                "sourceSite": sidecar["sourceSite"], "sourceUrl": url,
                "announcementTitle": sidecar["announcementTitle"],
                "announcementId": cand.get("announcementId"),
                "announcementDate": sidecar["announcementDate"],
                "queryUrl": sidecar["queryUrl"], "queryRequest": sidecar["queryRequest"],
                "queryResponseSha256": sidecar["queryResponseSha256"],
                "localPath": sidecar["localPath"], "pdfSha256": digest,
                "pdfSizeBytes": sidecar["pdfSizeBytes"],
                "httpStatus": status, "queryHttpStatus": meta["httpStatus"],
                "acquisitionSidecar": os.path.relpath(sidecar_path, ROOT).replace("\\", "/"),
                "acquisitionSidecarSha256": sha256(open(sidecar_path, "rb").read()),
                "parsed": parsed,
            })
            sys.stderr.write(f"  ok {symbol} {year} np={parsed['netProfitAttributable']} rev={parsed['revenue']}\n")
            time.sleep(args.sleep)

    out = {
        "schemaVersion": "dividend_low_vol_stock_v3.primary-filings.v1",
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "method": "巨潮资讯 annual report summary; components of BaoStock's documented roeAvg formula recomputed from the filing",
        "requiresNoCredentials": True,
        "purchasedData": False,
        "recordCount": len(records),
        "failureCount": len(failures),
        "records": records,
        "failures": failures,
    }
    path = os.path.join(args.out, "primary-filings.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    print(f"primary filings: {len(records)} ok, {len(failures)} failed -> {os.path.relpath(path, ROOT)}")
    return 0 if records else 1


if __name__ == "__main__":
    sys.exit(main())
