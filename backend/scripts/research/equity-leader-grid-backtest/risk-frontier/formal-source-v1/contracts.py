"""ELG phase 3.3 restricted HTTPS collector — the closed contracts.

This module owns the CLOSED shapes of the stage: the request plan, the live source gate
receipt, the source closure, the strict HTTP response framing, the capture envelope, the
output paths and the frozen limits.

It owns no network, no process and no file writing beyond reading a plan, a checkpoint
and a receipt. Every object it validates is CLOSED: an unknown key, a missing key, a
wrong type, a value outside the frozen set and a hash that does not match the physical
bytes are all refused before any resolver call, any socket and any writable job.

The stage identity is fixed here: the R1 attempt, the R1 owner lease, the R1 candidate
path and the R1 job routing are the only identities this stage may use. The parent C0
identities are never reused.
"""

from __future__ import annotations

import hashlib
import ipaddress
import json
import os
import re
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

# --------------------------------------------------------------------- identities

#: The schema version of the anchor request plan.
PLAN_SCHEMA_VERSION = "elg.phase33.https-anchor-plan.v1"

#: The parent goal stage of the plan.
PLAN_STAGE_ID = "PHASE33-FORMAL-MINIMAL-DATA"

#: The stage that executes the collection. It is not the parent goal stage.
EXECUTION_STAGE_ID = "PHASE33-HTTPS-COLLECTOR"

#: The schema version of the live source gate receipt.
LIVE_RECEIPT_SCHEMA_VERSION = "elg.phase33.https-live-receipt.v1"

#: The only file name that may hold a live source gate receipt.
LIVE_RECEIPT_FILE_NAME = "PHASE33_HTTPS_LIVE_SOURCE_GATE.json"

#: The repository relative path of the checkpoint that carries the live source gate.
CHECKPOINT_RELATIVE_PATH = (
    "docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/CURRENT_STAGE_CHECKPOINT.md"
)

#: The header of the only checkpoint block that carries current authority.
CHECKPOINT_AUTHORITY_HEADING = "## 当前状态与唯一执行权威"

#: The schema version of the capture envelope.
ENVELOPE_SCHEMA_VERSION = "elg.phase33.https-capture-envelope.v1"

#: The schema version of the candidate seal.
CANDIDATE_SEAL_SCHEMA_VERSION = "elg.phase33.https-candidate-seal.v1"

#: The attempt of this stage. The C0 attempt is never reused.
STAGE_ATTEMPT = "CODEX_FIX"

#: The owner lease of this stage.
OWNER_LEASE = "PHASE33-HTTPS-CODEX-FIX-20261112"

#: The implementation owner of this stage.
IMPLEMENTATION_OWNER = "Codex"

#: The native output root of this attempt inside the isolated work root.
OUTPUT_ROOT = "/work/phase33-https/CODEX_FIX"

#: The fixed job routing of the Codex native probe. The worker may never start it.
NATIVE_FIXTURE_JOB_ID = "elg-phase33-https-native-probe-20261111"

#: The fixed job routing of the live anchor capture. The worker may never start it.
LIVE_ANCHOR_JOB_ID = "elg-phase33-https-live-anchors-20261111"

#: The frozen physical digests of the pinned inputs.
CONTRACT_SHA256 = "29b00eae286dfd45d37b8f300181e428288b916e2018ceebe3f9ebfc023b28cb"
PLAN_SHA256 = "354ed635339c4aed8a79d4d03eb00d9a0e4d3d7c0e02db9e7b2970eeb842fe13"
PROMPT_C0_SHA256 = "bc11871c83c6f7e93b6b88ddf01f5c21688aafe220078c93391e6f4fcf0437bd"
PROMPT_R1_SHA256 = "760a962ec3c43584740bd656986fbc087cbc8294d010a9b2fe01f4bdc5dfdaeb"
ACTIVATION_C0_SHA256 = "4dc584bc2c334b44a1b030636dd9a9fcc817eaf0196874cc5a9bc3c732c83f3c"
ACTIVATION_R1_SHA256 = "aac50a1a840ac7d6631a33ab685b7991239e4f367cf12ad68d224333964ab123"
FORMAL_DEFINITION_CONTRACT_SHA256 = "10b3ff29142d13b09eaca664a46ceccab4287460528f8109db5f842a8f1085f4"
FORMAL_DEFINITIONS_SHA256 = "9b91c8661fb0d37f2703c4e12fe7354cb6594f1ca130a280beb172a92276a5d0"
REVIEW_298_SHA256 = "7f4c7195224ef5389d63a20195278f85b519a65c3c88c058b08091aa67b5781d"
REVIEW_299_SHA256 = "6f9a270d661844485df926677c921ab53bc85c15d7235f99a9026ebd22fdcf3b"
EVIDENCE_297_SHA256 = "ec8a4f65b90d57885805aea3410ab12636d05c34fb185a201c56bda3dde3871a"
C0_RETURN_289_SHA256 = "0fca79b56e5ea92460798af432ef0146f20780031eda529228efa1e139ddf77c"

#: The four source files of this stage. The live gate binds exactly these.
SOURCE_FILES: Tuple[str, ...] = (
    "backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/contracts.py",
    "backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/collector.py",
    "backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/tests.py",
    "scripts/research-formal-source-sandbox.sh",
)

#: The pinned inputs whose physical digests the candidate binds and re-reads.
PINNED_INPUTS: Tuple[Tuple[str, str], ...] = (
    ("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/305_PHASE_3_3_CODEX_FIX_ACTIVATION.json", "8692454ec7dd93ad13623c30fcf981804b4c5b2ce6c50a157ad34f32d307693c"),
    ("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/280_PHASE_3_3_FORMAL_DEFINITION_CONTRACT.md", FORMAL_DEFINITION_CONTRACT_SHA256),
    ("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/281_PHASE_3_3_FORMAL_DEFINITIONS.json", FORMAL_DEFINITIONS_SHA256),
    ("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/282_PHASE_3_3_RESTRICTED_HTTPS_COLLECTOR_CONTRACT.md", CONTRACT_SHA256),
    ("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/283_PHASE_3_3_HTTPS_COLLECTOR_C0_PROMPT.md", PROMPT_C0_SHA256),
    ("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/284_PHASE_3_3_HTTPS_ANCHOR_REQUEST_PLAN.json", PLAN_SHA256),
    ("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/285_PHASE_3_3_HTTPS_COLLECTOR_C0_ACTIVATION.json", ACTIVATION_C0_SHA256),
    ("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/297_PHASE_3_3_CODEX_C0_NEGATIVE_CONTROL_RESULT.json", EVIDENCE_297_SHA256),
    ("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/298_PHASE_3_3_HTTPS_C0_INDEPENDENT_READONLY_REVIEW.md", REVIEW_298_SHA256),
    ("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/299_PHASE_3_3_HTTPS_C0_CONSOLIDATED_REVIEW.md", REVIEW_299_SHA256),
    ("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/300_PHASE_3_3_HTTPS_COLLECTOR_UNIQUE_R1_PROMPT.md", PROMPT_R1_SHA256),
    ("docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/301_PHASE_3_3_HTTPS_COLLECTOR_R1_ACTIVATION.json", ACTIVATION_R1_SHA256),
)

#: The frozen limits of the anchor capture.
FROZEN_LIMITS: Dict[str, int] = {
    "httpRequests": 8,
    "connectCalls": 8,
    "resolverCalls": 8,
    "activeRequests": 1,
    "retries": 0,
    "redirectFollows": 0,
    "aggregateBodyBytes": 67108864,
    "wholeJobSeconds": 900,
    "statusLineBytes": 8192,
    "headerBlockBytes": 65536,
    "headerCount": 100,
    "logBytesPerStream": 2097152,
    "envelopeBytes": 524288,
    "jobOutputBytes": 83886080,
    "requestWallSeconds": 25,
}

#: The exact request ids of the anchor plan, in ascending order.
FROZEN_REQUEST_IDS: Tuple[str, ...] = (
    "CAPCO-2025H1-PUBLICATION",
    "CAPCO-INDUSTRY-INDEX",
    "CNINFO-ACTION-2021-086",
    "CSI-B0-IDENTITY",
    "CSI-B0-SAMPLE",
    "CSI-B1-IDENTITY",
    "CSI-B1-SAMPLE",
    "CSRC-JR2024",
)

#: The only headers a request may carry.
FROZEN_HEADER_NAMES: Tuple[str, ...] = ("Accept", "Referer", "User-Agent")

#: The body kinds the plan may declare.
FROZEN_BODY_KINDS: Tuple[str, ...] = ("html", "json", "pdf")

#: The live capture mode, the attempt and the owner of the source gate.
LIVE_MODE = "LIVE_ANCHOR_CAPTURE"
LIVE_ATTEMPT = "ANCHOR_CAPTURE_01"
LIVE_OWNER = "Codex"

#: The id pattern of an output file.
REQUEST_ID_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9-]{2,63}$")

#: The exact payload file names of the engineering candidate.
CANDIDATE_PAYLOAD_FILES: Tuple[str, ...] = (
    "source-manifest.json",
    "input-identities.json",
    "test-report.json",
    "commands.json",
    "fixtures-report.json",
    "limitations.json",
    "syntax-checks.json",
    "process-evidence.json",
)

#: The two seal files of the engineering candidate.
CANDIDATE_SEAL_FILES: Tuple[str, ...] = ("SHA256SUMS", "candidate-seal.json")


class ContractError(Exception):
    """A refused contract object.

    The code is a machine reason; the detail is the evidence for a human reader.
    """

    def __init__(self, code: str, detail: str) -> None:
        super().__init__(f"{code}: {detail}")
        self.code = code
        self.detail = detail


# ----------------------------------------------------------------- canonical bytes


def canonical_json(value: Any) -> str:
    """The canonical JSON text of one value.

    The text is the sorted, separator tight, non ASCII escaped form. It never carries a
    trailing newline, so a digest of this text is a digest of exactly these bytes.
    """
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def canonical_bytes(value: Any) -> bytes:
    """The canonical UTF-8 bytes of one value."""
    return canonical_json(value).encode("utf-8")


def sha256_bytes(data: bytes) -> str:
    """The SHA-256 of one byte buffer."""
    return hashlib.sha256(data).hexdigest()


def sha256_text(text: str) -> str:
    """The SHA-256 of one text in its UTF-8 form."""
    return sha256_bytes(text.encode("utf-8"))


def sha256_file(path: str) -> str:
    """The SHA-256 of the physical bytes of one file."""
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def file_size(path: str) -> int:
    """The physical size of one file in bytes."""
    return os.path.getsize(path)


# ------------------------------------------------------------------ closed shapes


def require_closed(value: Any, allowed: Sequence[str], where: str) -> Dict[str, Any]:
    """Return one object only when its keys are exactly the allowed keys."""
    if not isinstance(value, dict):
        raise ContractError("NOT_CLOSED", f"{where} is not an object")
    unknown = sorted(set(value) - set(allowed))
    if unknown:
        raise ContractError("NOT_CLOSED", f"{where} holds the unknown keys {unknown}")
    missing = sorted(set(allowed) - set(value))
    if missing:
        raise ContractError("NOT_CLOSED", f"{where} misses the keys {missing}")
    return dict(value)


def require_exact_keys(value: Any, expected: Sequence[str], where: str) -> Dict[str, Any]:
    """Return one object only when it holds exactly the expected keys."""
    return require_closed(value, expected, where)


def require_int(value: Any, where: str, maximum: Optional[int] = None) -> int:
    """Return one non negative integer."""
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ContractError("NOT_AN_INTEGER", f"{where} is not a non negative integer")
    if maximum is not None and value > maximum:
        raise ContractError("OUT_OF_RANGE", f"{where} is larger than {maximum}")
    return value


def require_text(value: Any, where: str) -> str:
    """Return one non empty text."""
    if not isinstance(value, str) or value == "":
        raise ContractError("NOT_A_TEXT", f"{where} is not a non empty text")
    return value


def is_digest(value: str) -> bool:
    """True when the value is a 64 digit lowercase digest."""
    return len(value) == 64 and all(character in "0123456789abcdef" for character in value)


# ------------------------------------------------------------------- the request plan


def validate_request(request: Any, where: str) -> Dict[str, Any]:
    """Validate one request of the anchor plan."""
    closed = require_exact_keys(
        request,
        ("id", "url", "method", "expectedBodyKind", "maxResponseBytes", "timeoutSeconds", "headers"),
        where,
    )
    request_id = require_text(closed["id"], f"{where}.id")
    if not REQUEST_ID_PATTERN.match(request_id):
        raise ContractError("BAD_REQUEST_ID", f"{where}.id is not a fixed request id")
    if closed["method"] != "GET":
        raise ContractError("BAD_METHOD", f"{where}.method is not GET")
    kind = require_text(closed["expectedBodyKind"], f"{where}.expectedBodyKind")
    if kind not in FROZEN_BODY_KINDS:
        raise ContractError("BAD_BODY_KIND", f"{where}.expectedBodyKind is not a frozen body kind")
    maximum = require_int(closed["maxResponseBytes"], f"{where}.maxResponseBytes", 8388608)
    if maximum != 8388608:
        raise ContractError("BAD_LIMIT", f"{where}.maxResponseBytes is not the frozen value")
    timeout = require_int(closed["timeoutSeconds"], f"{where}.timeoutSeconds", 25)
    if timeout != 25:
        raise ContractError("BAD_LIMIT", f"{where}.timeoutSeconds is not the frozen value")
    headers = require_exact_keys(closed["headers"], FROZEN_HEADER_NAMES, f"{where}.headers")
    for name in FROZEN_HEADER_NAMES:
        require_text(headers[name], f"{where}.headers.{name}")
    for name in headers:
        if name.lower() in ("authorization", "cookie", "proxy-authorization"):
            raise ContractError("FORBIDDEN_HEADER", f"{where}.headers carries {name}")
    validate_url(closed["url"], f"{where}.url")
    return closed


def validate_plan(plan: Any) -> Dict[str, Any]:
    """Validate the whole anchor plan against the frozen expectations."""
    closed = require_exact_keys(
        plan,
        (
            "schemaVersion",
            "stageId",
            "executionStageId",
            "purpose",
            "requests",
            "limits",
            "credentialsAllowed",
            "proxyAllowed",
            "formalDataAccepted",
            "performanceAuthorized",
        ),
        "$.plan",
    )
    if closed["schemaVersion"] != PLAN_SCHEMA_VERSION:
        raise ContractError("BAD_SCHEMA", "the plan schema version is not the frozen one")
    if closed["stageId"] != PLAN_STAGE_ID:
        raise ContractError("BAD_STAGE", "the plan parent goal stage is not the frozen one")
    if closed["executionStageId"] != EXECUTION_STAGE_ID:
        raise ContractError("BAD_STAGE", "the plan execution stage is not the frozen one")
    if closed["stageId"] == closed["executionStageId"]:
        raise ContractError("BAD_STAGE", "the parent goal stage and the execution stage are not interchangeable")
    for name in ("credentialsAllowed", "proxyAllowed", "formalDataAccepted", "performanceAuthorized"):
        if closed[name] is not False:
            raise ContractError("BAD_FLAG", f"the plan flag {name} is not false")
    limits = require_exact_keys(closed["limits"], tuple(sorted(FROZEN_LIMITS)), "$.plan.limits")
    for name, expected in FROZEN_LIMITS.items():
        actual = require_int(limits[name], f"$.plan.limits.{name}", 1 << 40)
        if actual != expected:
            raise ContractError("BAD_LIMIT", f"the plan limit {name} is {actual}, the frozen value is {expected}")
    requests = closed["requests"]
    if not isinstance(requests, list) or len(requests) != len(FROZEN_REQUEST_IDS):
        raise ContractError("BAD_PLAN", "the plan does not hold the eight frozen requests")
    validated: List[Dict[str, Any]] = []
    seen: List[str] = []
    for index, request in enumerate(requests):
        entry = validate_request(request, f"$.plan.requests[{index}]")
        if entry["id"] in seen:
            raise ContractError("DUPLICATE_ID", f"the plan holds the duplicate request id {entry['id']}")
        seen.append(entry["id"])
        validated.append(entry)
    if tuple(sorted(seen)) != FROZEN_REQUEST_IDS:
        raise ContractError("BAD_PLAN", "the plan request ids are not the frozen ascending set")
    return closed


def load_plan(path: str) -> Dict[str, Any]:
    """Read and validate the anchor plan.

    The physical digest is checked before the plan is parsed: a changed plan is refused
    before any URL, any host and any resolver call exists.
    """
    if not os.path.isfile(path):
        raise ContractError("MISSING_PLAN", f"the plan {path} does not exist")
    digest = sha256_file(path)
    if digest != PLAN_SHA256:
        raise ContractError("PLAN_HASH_MISMATCH", f"the plan digest is {digest}, the frozen value is {PLAN_SHA256}")
    with open(path, "rb") as handle:
        raw = handle.read()
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ContractError("BAD_PLAN", f"the plan is not UTF-8 JSON: {error}") from error
    return validate_plan(parsed)


# ------------------------------------------------------------------------- the URL


def validate_url(url: Any, where: str) -> Dict[str, Any]:
    """Validate one HTTPS URL and return its parts."""
    text = require_text(url, where)
    from urllib.parse import urlsplit

    parts = urlsplit(text)
    if parts.scheme != "https":
        raise ContractError("BAD_SCHEME", f"{where} is not https")
    if parts.fragment or "#" in text:
        raise ContractError("FRAGMENT", f"{where} carries a fragment")
    if "@" in text:
        raise ContractError("USERINFO", f"{where} carries user information")
    try:
        port = parts.port
    except ValueError as error:
        raise ContractError("BAD_PORT", f"{where} has an invalid port") from error
    if port is not None and port != 443:
        raise ContractError("BAD_PORT", f"{where} is not port 443")
    host = parts.hostname
    if not host:
        raise ContractError("BAD_HOST", f"{where} has no host")
    if host.lower() in ("localhost", "localhost.localdomain"):
        raise ContractError("PRIVATE_HOST", f"{where} names the loopback host")
    try:
        literal = ipaddress.ip_address(host)
    except ValueError:
        literal = None
    if literal is not None and address_refusal_reason(str(literal)) is not None:
        raise ContractError("PRIVATE_HOST", f"{where} names a non global address")
    if not parts.path.startswith("/"):
        raise ContractError("BAD_PATH", f"{where} has no absolute path")
    return {
        "url": text,
        "host": host,
        "port": port or 443,
        "path": parts.path,
        "query": parts.query,
    }


# ------------------------------------------------------------------ the address rule


def address_refusal_reason(address: Any) -> Optional[str]:
    """Return the reason why one resolved address may not be used, or None.

    Every refusal is explicit. A private, loopback, link local, multicast, reserved,
    unspecified or unparseable address is refused, and a mixed resolution is refused as a
    whole: the collector never silently skips one entry of the DNS answer.
    """
    try:
        parsed = ipaddress.ip_address(address)
    except ValueError:
        return f"the resolved address {address} is not an address"
    if parsed.is_multicast:
        return f"the resolved address {address} is a multicast address"
    if parsed.is_loopback:
        return f"the resolved address {address} is a loopback address"
    if parsed.is_link_local:
        return f"the resolved address {address} is a link local address"
    if parsed.is_unspecified:
        return f"the resolved address {address} is an unspecified address"
    if parsed.is_reserved:
        return f"the resolved address {address} is a reserved address"
    if parsed.is_private:
        return f"the resolved address {address} is a private address"
    if not parsed.is_global:
        return f"the resolved address {address} is not a global address"
    return None


def is_global_address(parsed: Any) -> bool:
    """True when one parsed address may be connected to."""
    return address_refusal_reason(str(parsed)) is None


def select_address(addresses: Sequence[str]) -> str:
    """Select the one address the collector may connect to.

    The whole DNS answer must be clean: a single private, loopback, link local,
    multicast, reserved, unspecified or unparseable entry refuses the whole request. Only
    then is the first global IPv4 chosen, or the first global IPv6 without one.
    """
    refusals: List[str] = []
    global_addresses: List[str] = []
    for address in addresses:
        reason = address_refusal_reason(address)
        if reason is not None:
            refusals.append(reason)
            continue
        global_addresses.append(address)
    if refusals:
        raise ContractError("ADDRESS_REFUSED", "; ".join(refusals))
    if not global_addresses:
        raise ContractError("NO_GLOBAL_ADDRESS", "the host resolved to no global address")
    ipv4 = [address for address in global_addresses if ":" not in address]
    if ipv4:
        return ipv4[0]
    return global_addresses[0]


# ------------------------------------------------------------------- the output path


def reject_symlink_ancestors(path: str) -> None:
    """Inspect the supplied path before realpath can erase link evidence."""
    if ".." in path.split(os.sep):
        raise ContractError("PATH_ESCAPE", "parent path segments are refused")
    current = os.path.abspath(path)
    while True:
        if os.path.islink(current):
            raise ContractError("SYMLINK", "a supplied path component is a symbolic link")
        parent = os.path.dirname(current)
        if current == parent:
            break
        current = parent


def resolve_output_path(root: str, request_id: str, suffix: str = "") -> str:
    """Resolve one output path under the fixed output root.

    The request id is a fixed id, the resolved path never leaves the root and neither the
    target nor any of its ancestors may be a symbolic link.
    """
    if not REQUEST_ID_PATTERN.match(request_id):
        raise ContractError("BAD_REQUEST_ID", f"the output id {request_id} is not a fixed request id")
    if suffix and not re.match(r"^[A-Za-z0-9._-]+$", suffix):
        raise ContractError("BAD_SUFFIX", f"the output suffix {suffix} is not a plain suffix")
    reject_symlink_ancestors(root)
    root_real = os.path.realpath(root)
    target = os.path.join(root_real, f"{request_id}{suffix}")
    if os.path.dirname(os.path.realpath(target)) != root_real:
        raise ContractError("PATH_ESCAPE", f"the output path {target} leaves the output root")
    ancestor = root_real
    while True:
        if os.path.islink(ancestor):
            raise ContractError("SYMLINK", f"the output path {ancestor} is a symbolic link")
        parent = os.path.dirname(ancestor)
        if parent == ancestor:
            break
        ancestor = parent
    if os.path.islink(target):
        raise ContractError("SYMLINK", f"the output path {target} is a symbolic link")
    return target


# ---------------------------------------------------------------- the source closure


def compute_source_closure(repo_root: str) -> List[Dict[str, Any]]:
    """Compute the ascending source closure of the four files of this stage."""
    closure: List[Dict[str, Any]] = []
    for relative in SOURCE_FILES:
        absolute = os.path.join(repo_root, relative)
        if not os.path.isfile(absolute):
            raise ContractError("MISSING_SOURCE", f"the source file {relative} does not exist")
        closure.append(
            {
                "path": relative,
                "bytes": file_size(absolute),
                "sha256": sha256_file(absolute),
            }
        )
    closure.sort(key=lambda entry: entry["path"])
    return closure


def source_closure_digest(closure: Sequence[Mapping[str, Any]]) -> str:
    """The digest of the source closure."""
    return sha256_bytes(canonical_bytes(list(closure)))


# -------------------------------------------------------------- the live source gate


def read_authority_block(text: str) -> Dict[str, str]:
    """Read the FIRST current authority block of the checkpoint.

    Only the first block titled "当前状态与唯一执行权威" is authority. The historical
    blocks below it never provide capability, and a field that appears more than once in
    that block is ambiguous and therefore refused.
    """
    lines = text.splitlines()
    start: Optional[int] = None
    for index, line in enumerate(lines):
        if line.strip() == CHECKPOINT_AUTHORITY_HEADING:
            start = index
            break
    if start is None:
        raise ContractError("NO_AUTHORITY_BLOCK", "the checkpoint has no current authority block")
    fields: Dict[str, str] = {}
    for line in lines[start + 1 :]:
        stripped = line.strip()
        if stripped.startswith("## "):
            break
        if not stripped.startswith("- "):
            continue
        if ":" not in stripped:
            continue
        name, value = stripped[2:].split(":", 1)
        name = name.strip()
        value = value.strip().strip("`").strip()
        if name in fields:
            raise ContractError("DUPLICATE_FIELD", f"the authority block holds the field {name} twice")
        fields[name] = value
    if not fields:
        raise ContractError("EMPTY_AUTHORITY_BLOCK", "the current authority block holds no field")
    return fields


def validate_live_receipt(
    receipt: Any,
    repo_root: str,
    plan: Mapping[str, Any],
) -> Dict[str, Any]:
    """Validate the live source gate receipt against the frozen expectations."""
    closed = require_exact_keys(
        receipt,
        (
            "schemaVersion",
            "stageId",
            "parentGoalStageId",
            "attempt",
            "owner",
            "mode",
            "jobId",
            "contractSha256",
            "planSha256",
            "sourceClosure",
            "sourceClosureSha256",
            "requestIds",
            "limits",
            "acceptedEngineeringReceiptSha256",
            "nativeProbeReceiptSha256",
            "formalDataAccepted",
            "performanceAuthorized",
            "productionAuthorized",
        ),
        "$.liveReceipt",
    )
    if closed["schemaVersion"] != LIVE_RECEIPT_SCHEMA_VERSION:
        raise ContractError("BAD_SCHEMA", "the live receipt schema version is not the frozen one")
    if closed["stageId"] != EXECUTION_STAGE_ID:
        raise ContractError("BAD_STAGE", "the live receipt stage is not the execution stage")
    if closed["parentGoalStageId"] != PLAN_STAGE_ID:
        raise ContractError("BAD_STAGE", "the live receipt parent goal stage is not the frozen one")
    if closed["attempt"] != LIVE_ATTEMPT:
        raise ContractError("BAD_ATTEMPT", "the live receipt attempt is not the frozen one")
    if closed["owner"] != LIVE_OWNER:
        raise ContractError("BAD_OWNER", "the live receipt owner is not Codex")
    if closed["mode"] != LIVE_MODE:
        raise ContractError("BAD_MODE", "the live receipt mode is not the live capture mode")
    if closed["jobId"] != LIVE_ANCHOR_JOB_ID:
        raise ContractError("BAD_JOB", "the live receipt job is not the frozen live job")
    if closed["contractSha256"] != CONTRACT_SHA256:
        raise ContractError("BAD_CONTRACT", "the live receipt contract digest is not the frozen one")
    if closed["planSha256"] != PLAN_SHA256:
        raise ContractError("BAD_PLAN", "the live receipt plan digest is not the frozen one")
    for name in ("acceptedEngineeringReceiptSha256", "nativeProbeReceiptSha256"):
        digest = require_text(closed[name], f"$.liveReceipt.{name}")
        if not is_digest(digest):
            raise ContractError("BAD_RECEIPT", f"the live receipt {name} is not a digest")
    for name in ("formalDataAccepted", "performanceAuthorized", "productionAuthorized"):
        if closed[name] is not False:
            raise ContractError("BAD_FLAG", f"the live receipt flag {name} is not false")
    closure = closed["sourceClosure"]
    if not isinstance(closure, list) or len(closure) != len(SOURCE_FILES):
        raise ContractError("BAD_CLOSURE", "the live receipt source closure is not the four files of this stage")
    for index, entry in enumerate(closure):
        item = require_exact_keys(entry, ("path", "bytes", "sha256"), f"$.liveReceipt.sourceClosure[{index}]")
        require_text(item["path"], f"$.liveReceipt.sourceClosure[{index}].path")
        require_int(item["bytes"], f"$.liveReceipt.sourceClosure[{index}].bytes")
        require_text(item["sha256"], f"$.liveReceipt.sourceClosure[{index}].sha256")
    if source_closure_digest(closure) != closed["sourceClosureSha256"]:
        raise ContractError("BAD_CLOSURE", "the live receipt source closure digest does not match its closure")
    current = compute_source_closure(repo_root)
    if canonical_bytes(current) != canonical_bytes(closure):
        raise ContractError("BAD_CLOSURE", "the live receipt source closure is not the current source")
    request_ids = closed["requestIds"]
    if not isinstance(request_ids, list) or tuple(sorted(request_ids)) != FROZEN_REQUEST_IDS:
        raise ContractError("BAD_REQUEST_IDS", "the live receipt request ids are not the frozen ascending set")
    limits = require_exact_keys(closed["limits"], tuple(sorted(FROZEN_LIMITS)), "$.liveReceipt.limits")
    for name, expected in FROZEN_LIMITS.items():
        actual = require_int(limits[name], f"$.liveReceipt.limits.{name}", 1 << 40)
        if actual != expected:
            raise ContractError("BAD_LIMIT", f"the live receipt limit {name} is not the frozen value")
    if canonical_bytes(limits) != canonical_bytes(plan["limits"]):
        raise ContractError("BAD_LIMIT", "the live receipt limits are not the plan limits")
    return closed


def read_live_receipt(repo_root: str, plan: Mapping[str, Any]) -> Dict[str, Any]:
    """Read and validate the live source gate receipt from the fixed checkpoint.

    The receipt path is fixed. The command line and the environment cannot select another
    checkpoint or another receipt. When the checkpoint carries no live source gate the
    live mode is refused before any resolver call, any socket and any writable job.
    """
    checkpoint_path = os.path.join(repo_root, CHECKPOINT_RELATIVE_PATH)
    if not os.path.isfile(checkpoint_path):
        raise ContractError("MISSING_CHECKPOINT", "the stage checkpoint does not exist")
    with open(checkpoint_path, "rb") as handle:
        raw = handle.read()
    fields = read_authority_block(raw.decode("utf-8", errors="replace"))
    receipt_name = fields.get("activeLiveReceipt", "none")
    receipt_digest = fields.get("activeLiveReceiptSha256", "none")
    if receipt_name in ("", "none") or receipt_digest in ("", "none"):
        raise ContractError("NO_LIVE_GATE", "the checkpoint carries no live source gate")
    if receipt_name != LIVE_RECEIPT_FILE_NAME:
        raise ContractError("BAD_RECEIPT", f"the live source gate file {receipt_name} is not the frozen one")
    if not is_digest(receipt_digest):
        raise ContractError("BAD_RECEIPT", "the live source gate digest is not a digest")
    receipt_path = os.path.join(os.path.dirname(checkpoint_path), receipt_name)
    if not os.path.isfile(receipt_path):
        raise ContractError("NO_LIVE_GATE", "the live source gate file does not exist")
    if sha256_file(receipt_path) != receipt_digest:
        raise ContractError("BAD_RECEIPT", "the live source gate file does not match the checkpoint digest")
    with open(receipt_path, "rb") as handle:
        receipt_raw = handle.read()
    try:
        parsed = json.loads(receipt_raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ContractError("BAD_RECEIPT", f"the live source gate is not UTF-8 JSON: {error}") from error
    return validate_live_receipt(parsed, repo_root, plan)


# ------------------------------------------------------- the strict HTTP response


class HttpFramingError(Exception):
    """A malformed or incomplete HTTP response."""

    def __init__(self, code: str, detail: str) -> None:
        super().__init__(f"{code}: {detail}")
        self.code = code
        self.detail = detail


class ResponseHead:
    """The parsed head of one HTTP response."""

    def __init__(
        self,
        status: int,
        reason: str,
        headers: List[Tuple[str, str]],
        framing: str,
        content_length: Optional[int],
    ) -> None:
        self.status = status
        self.reason = reason
        self.headers = headers
        self.framing = framing
        self.content_length = content_length

    def header_values(self, name: str) -> List[str]:
        """Every value of one header, in the order the response carried them."""
        lowered = name.lower()
        return [value for key, value in self.headers if key.lower() == lowered]

    def first_header(self, name: str) -> Optional[str]:
        """The first value of one header, or None."""
        values = self.header_values(name)
        return values[0] if values else None


def parse_response_head(raw: bytes) -> ResponseHead:
    """Parse the status line and the header block of one HTTP response.

    The status line is at most 8 KiB, the header block at most 64 KiB and at most 100
    headers. A duplicate Content-Length, a Content-Length together with a
    Transfer-Encoding and an illegal header line are refused before any body is read.
    """
    end = raw.find(b"\r\n\r\n")
    if end < 0:
        raise HttpFramingError("BAD_HEAD", "the response has no complete header block")
    block = raw[: end + 4]
    if len(block) > FROZEN_LIMITS["headerBlockBytes"]:
        raise HttpFramingError("HEADER_BLOCK_TOO_LARGE", "the header block exceeds the frozen limit")
    lines = block.split(b"\r\n")
    status_line = lines[0]
    if len(status_line) > FROZEN_LIMITS["statusLineBytes"]:
        raise HttpFramingError("STATUS_LINE_TOO_LARGE", "the status line exceeds the frozen limit")
    try:
        status_text = status_line.decode("latin-1")
    except UnicodeDecodeError as error:
        raise HttpFramingError("BAD_HEAD", "the status line is not decodable") from error
    parts = status_text.split(" ", 2)
    if (len(parts) != 3 or parts[0] not in ("HTTP/1.0", "HTTP/1.1")
            or not re.fullmatch(r"[1-5][0-9]{2}", parts[1])):
        raise HttpFramingError("BAD_STATUS_LINE", f"the status line {status_text!r} is not an HTTP status line")
    try:
        status = int(parts[1])
    except ValueError as error:
        raise HttpFramingError("BAD_STATUS_LINE", "the status code is not an integer") from error
    headers: List[Tuple[str, str]] = []
    for raw_line in lines[1:-2]:
        if not raw_line:
            continue
        if raw_line[:1] in (b" ", b"\t"):
            raise HttpFramingError("BAD_HEADER", "an obsolete folded header line is refused")
        try:
            text = raw_line.decode("latin-1")
        except UnicodeDecodeError as error:
            raise HttpFramingError("BAD_HEADER", "a header line is not decodable") from error
        if ":" not in text:
            raise HttpFramingError("BAD_HEADER", f"the header line {text!r} has no colon")
        name, value = text.split(":", 1)
        if not re.fullmatch(r"[!#$%&'*+.^_`|~0-9A-Za-z-]+", name):
            raise HttpFramingError("BAD_HEADER", "a header line has no name")
        headers.append((name.strip(), value.strip()))
        if len(headers) > FROZEN_LIMITS["headerCount"]:
            raise HttpFramingError("TOO_MANY_HEADERS", "the response carries more headers than the frozen limit")
    content_lengths = [value for name, value in headers if name.lower() == "content-length"]
    transfer_encodings = [value for name, value in headers if name.lower() == "transfer-encoding"]
    if len(content_lengths) > 1:
        raise HttpFramingError("DUPLICATE_CONTENT_LENGTH", "the response carries more than one Content-Length")
    if content_lengths and transfer_encodings:
        raise HttpFramingError("CONTENT_LENGTH_AND_TRANSFER_ENCODING", "the response carries both a Content-Length and a Transfer-Encoding")
    content_length: Optional[int] = None
    if content_lengths:
        try:
            content_length = int(content_lengths[0].strip())
        except ValueError as error:
            raise HttpFramingError("BAD_CONTENT_LENGTH", "the Content-Length is not an integer") from error
        if content_length < 0:
            raise HttpFramingError("BAD_CONTENT_LENGTH", "the Content-Length is negative")
    if len(transfer_encodings) > 1:
        raise HttpFramingError("DUPLICATE_TRANSFER_ENCODING", "duplicate Transfer-Encoding")
    if content_lengths and not re.fullmatch(r"[0-9]+", content_lengths[0]):
        raise HttpFramingError("BAD_CONTENT_LENGTH", "noncanonical Content-Length")
    if transfer_encodings:
        encoding = transfer_encodings[0].strip().lower()
        if encoding != "chunked":
            raise HttpFramingError("UNKNOWN_TRANSFER_ENCODING", f"the transfer encoding {encoding} is not supported")
        framing = "chunked"
    elif content_length is not None:
        framing = "length"
    else:
        framing = "eof"
    return ResponseHead(status, parts[1], headers, framing, content_length)


# ------------------------------------------------------------- the body kinds


def detect_body_kind(
    data: bytes,
    headers: Sequence[Tuple[str, str]],
    expected_kind: Optional[str],
) -> Tuple[Optional[str], Optional[str]]:
    """Detect the body kind and check it against the expected kind.

    The magic, the content type and the expected kind must agree. A PDF or a JSON body
    that carries an HTML challenge is quarantined. A planned HTML body is source
    discovery only. The JSON parse is standard JSON: NaN and Infinity are refused.
    """
    encoding = None
    content_type = ""
    for name, value in headers:
        lowered = name.lower()
        if lowered == "content-encoding":
            encoding = value.strip().lower()
        elif lowered == "content-type":
            content_type = value.strip().lower()
    if encoding not in (None, "", "identity"):
        return None, f"the content encoding {encoding} is not upgraded"
    detected: Optional[str] = None
    if data.startswith(b"%PDF-"):
        detected = "pdf"
    else:
        stripped = data.lstrip()
        if stripped.startswith(b"{") or stripped.startswith(b"["):
            try:
                text = data.decode("utf-8")
            except UnicodeDecodeError:
                return None, "the JSON body is not strict UTF-8"
            try:
                json.loads(text, parse_constant=_reject_json_constant)
            except ValueError as error:
                return None, f"the JSON body is not standard JSON: {error}"
            detected = "json"
        elif "html" in content_type or stripped.startswith(b"<"):
            detected = "html"
    if detected is None:
        return None, f"the body kind is not recognised for the content type {content_type!r}"
    mime = content_type.split(";", 1)[0].strip()
    expected_mimes = {"pdf": {"application/pdf"}, "json": {"application/json"}, "html": {"text/html", "application/xhtml+xml"}}
    if detected in expected_mimes and mime not in expected_mimes[detected]:
        return None, f"body magic and MIME disagree: {detected}/{mime}"
    if expected_kind is not None and detected != expected_kind:
        return None, f"the body is a {detected} body but the plan expects a {expected_kind} body"
    if detected == "html" and expected_kind is None:
        return "html", "the HTML body is source discovery only"
    return detected, None


def _reject_json_constant(name: str) -> Any:
    """Refuse the non standard JSON constants."""
    raise ValueError(f"the JSON body holds the non standard constant {name}")


# ------------------------------------------------------------- the capture envelope

#: The closed keys of one capture envelope.
ENVELOPE_KEYS: Tuple[str, ...] = (
    "schemaVersion",
    "requestId",
    "url",
    "method",
    "expectedBodyKind",
    "detectedBodyKind",
    "outcome",
    "httpStatus",
    "responseHeaders",
    "resolvedAddress",
    "tls",
    "bodyPath",
    "bodyBytes",
    "bodySha256",
    "complete",
    "quarantineReason",
    "error",
    "startedAt",
    "endedAt",
    "observedAt",
    "availableAt",
    "resolverCalls",
    "connectCalls",
    "deadlineSeconds",
    "networkActions",
)


def build_envelope(
    request: Mapping[str, Any],
    outcome: str,
    http_status: Optional[int],
    response_headers: Sequence[Tuple[str, str]],
    resolved_address: Optional[str],
    tls: Mapping[str, Any],
    body_path: Optional[str],
    body_bytes: int,
    body_sha256: Optional[str],
    complete: bool,
    quarantine_reason: Optional[str],
    error: Optional[str],
    started_at: str,
    ended_at: str,
    detected_body_kind: Optional[str] = None,
    resolver_calls: Optional[int] = None,
    connect_calls: Optional[int] = None,
    deadline_seconds: int = 0,
    network_actions: Optional[str] = None,
) -> Dict[str, Any]:
    """Build one capture envelope.

    The envelope records the source status only. It never carries a market fact, a
    computed value or an availability time that was not observed. The network actions that
    were started are recorded as a bounded stage evidence or as UNKNOWN, never as zero.
    """
    return {
        "schemaVersion": ENVELOPE_SCHEMA_VERSION,
        "requestId": request["id"],
        "url": request["url"],
        "method": request["method"],
        "expectedBodyKind": request["expectedBodyKind"],
        "detectedBodyKind": detected_body_kind,
        "outcome": outcome,
        "httpStatus": http_status,
        "responseHeaders": [list(pair) for pair in response_headers],
        "resolvedAddress": resolved_address,
        "tls": dict(tls),
        "bodyPath": body_path,
        "bodyBytes": body_bytes,
        "bodySha256": body_sha256,
        "complete": complete,
        "quarantineReason": quarantine_reason,
        "error": error,
        "startedAt": started_at,
        "endedAt": ended_at,
        "observedAt": ended_at,
        "availableAt": None,
        "resolverCalls": resolver_calls,
        "connectCalls": connect_calls,
        "deadlineSeconds": deadline_seconds,
        "networkActions": network_actions,
    }


def validate_envelope(envelope: Any) -> Dict[str, Any]:
    """Validate one capture envelope against its closed shape.

    The response headers are a list of name and value pairs: the schema matches the real
    product of the collector and never demands the request header set.
    """
    closed = require_exact_keys(envelope, ENVELOPE_KEYS, "$.envelope")
    if closed["schemaVersion"] != ENVELOPE_SCHEMA_VERSION:
        raise ContractError("BAD_SCHEMA", "the envelope schema version is not the frozen one")
    require_text(closed["requestId"], "$.envelope.requestId")
    validate_url(closed["url"], "$.envelope.url")
    if closed["method"] != "GET":
        raise ContractError("BAD_METHOD", "the envelope method is not GET")
    headers = closed["responseHeaders"]
    if not isinstance(headers, list):
        raise ContractError("NOT_A_LIST", "$.envelope.responseHeaders is not a list")
    for index, pair in enumerate(headers):
        if not isinstance(pair, list) or len(pair) != 2:
            raise ContractError("NOT_CLOSED", f"$.envelope.responseHeaders[{index}] is not a name and a value pair")
        if not isinstance(pair[0], str) or not isinstance(pair[1], str):
            raise ContractError("NOT_A_TEXT", f"$.envelope.responseHeaders[{index}] is not text")
    require_closed(closed["tls"], ("peerAddress", "protocol", "cipher"), "$.envelope.tls")
    require_int(closed["bodyBytes"], "$.envelope.bodyBytes")
    if not isinstance(closed["complete"], bool):
        raise ContractError("NOT_A_BOOLEAN", "$.envelope.complete is not a boolean")
    if closed["availableAt"] is not None:
        raise ContractError("AVAILABILITY", "the envelope carries an availability time that was not observed")
    if closed["bodyBytes"] > 0 and closed["bodyPath"] is None:
        raise ContractError("MISSING_BODY", "the envelope records bytes without a body path")
    if closed["bodyPath"] is not None and closed["bodySha256"] is None:
        raise ContractError("MISSING_DIGEST", "the envelope records a body path without a digest")
    return closed


# --------------------------------------------------------------- the candidate files


def candidate_file_set() -> List[str]:
    """The complete ascending file set of the engineering candidate."""
    return sorted(list(CANDIDATE_PAYLOAD_FILES) + list(CANDIDATE_SEAL_FILES))


def iter_sorted(items: Iterable[str]) -> List[str]:
    """The ascending unique list of one iterable of texts."""
    return sorted(set(items))
