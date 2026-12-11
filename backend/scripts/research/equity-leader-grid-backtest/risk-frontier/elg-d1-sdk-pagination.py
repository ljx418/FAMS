#!/usr/bin/env python3
"""PHASE31-DATA-ADAPTER — the SDK pagination test.

The test loads the REAL ``ResultData.next()`` from the pinned BaoStock wheel, it replaces only
the socket call with an explicit stub and it drives the frozen pagination with four prepared
provider responses. It never opens a socket, it never reads provider data and it never
reaches the network.

The test proves one property of the frozen SDK that the adapter depends on: when the page
that follows a full page cannot be received, ``ResultData.next()`` returns ``False``
without ever changing the error code, so a wrapper that trusts the return value alone would
mistake a failed exchange for the end of the data.

The test is NOT a complete SDK runtime acceptance and it does not claim one.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import os

sys.dont_write_bytecode = True
import zipfile
from pathlib import Path

#: The number of rows of a full page in the frozen SDK.
FULL_PAGE_ROWS = 10000

#: The columns of the synthetic page used by the test.
FIELDS = ["date", "code", "close"]


def sha256_of(path: Path) -> str:
    """The physical digest of one file."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(65536), b""):
            digest.update(block)
    return digest.hexdigest()


def install_pandas_stub() -> None:
    """Install the explicit test-only pandas stub.

    The frozen SDK imports pandas for its ``get_data`` helper. The test never calls it, so
    the stub only has to exist and to refuse the frame construction loudly.
    """

    class _DataFrame:  # pragma: no cover - the test never builds a frame
        def __init__(self, *args: object, **kwargs: object) -> None:
            raise RuntimeError(
                "the test-only pandas stub does not build data frames; the test only "
                "exercises ResultData.next()"
            )

    module = type(sys)("pandas")
    module.DataFrame = _DataFrame  # type: ignore[attr-defined]
    sys.modules["pandas"] = module


def write_plan(wheel: Path) -> dict:
    """Exact extracted bytes plus conservative directory/report allowance, before writes."""
    directories = {"wheel"}
    total = 0
    with zipfile.ZipFile(wheel) as archive:
        for entry in archive.infolist():
            parts = Path(entry.filename).parts
            if Path(entry.filename).is_absolute() or ".." in parts or not parts:
                raise RuntimeError("unsafe wheel entry")
            if entry.file_size > 2 * 1024 * 1024 * 1024:
                raise RuntimeError("wheel entry exceeds the file limit")
            total += entry.file_size
            for depth in range(1, len(parts)):
                directories.add("/".join(("wheel", *parts[:depth])))
    return {"schemaVersion": "phase31.sdk-write-plan.v1", "uncompressedBytes": total,
            "directoryAllowanceBytes": len(directories) * 4096, "reportAllowanceBytes": 1024 * 1024,
            "prepaidBytes": total + len(directories) * 4096 + 1024 * 1024}


def load_sdk(wheel: Path, work: Path):
    """Extract the pinned wheel and import the real SDK modules."""
    target = work / "wheel"
    target.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(wheel) as archive:
        archive.extractall(target)
    install_pandas_stub()
    sys.path.insert(0, str(target))
    import baostock.common.contants as cons  # noqa: E402
    import baostock.data.messageheader as msgheader  # noqa: E402
    import baostock.data.resultset as resultset  # noqa: E402

    return cons, msgheader, resultset


def build_response(
    cons: object,
    msgheader: object,
    rows: list[list[str]],
    page_number: int,
    error_code: str = "0",
) -> str:
    """Build one synthetic provider response in the frozen wire format."""
    record = json.dumps({"record": rows}, separators=(",", ":"))
    body = cons.MESSAGE_SPLIT.join(  # type: ignore[attr-defined]
        [
            error_code,
            "",
            "query_dividend_data",
            "anonymous",
            str(page_number),
            str(len(rows)),
            record,
        ]
    )
    header = msgheader.to_message_header("0", len(body))  # type: ignore[attr-defined]
    # The frozen SDK reads the message header as 21 bytes and the body as the rest minus the
    # trailing separator, so the response carries the separator between the header and the
    # body and one at its end.
    return f"{header}{cons.MESSAGE_SPLIT}{body}{cons.MESSAGE_SPLIT}"  # type: ignore[attr-defined]


def build_result_data(resultset: object, rows: list[list[str]], cons: object, page_number: int = 1):
    """Build a real ``ResultData`` instance whose page is fully consumed."""
    instance = resultset.ResultData()  # type: ignore[attr-defined]
    instance.fields = list(FIELDS)
    instance.cur_page_num = str(page_number)
    instance.data = [list(row) for row in rows]
    instance.cur_row_num = len(rows)
    instance.error_code = "0"
    instance.per_page_count = cons.BAOSTOCK_PER_PAGE_COUNT  # type: ignore[attr-defined]
    instance.msg_type = "0" 
    instance.msg_body = build_response(cons, _HEADER, rows, page_number)
    return instance


class SdkPageReader:
    """The wrapper that the adapter uses around the frozen SDK.

    The wrapper never decides the completeness from the return value of ``next()`` alone:
    the frozen SDK returns ``False`` when the page that follows a full page cannot be
    received, and it leaves the error code at ``0``. The wrapper therefore observes the
    exchange itself and it refuses a complete page whenever the exchange failed.
    """

    def __init__(self, instance: object, exchange_failed: "callable[[], bool]") -> None:
        self.instance = instance
        self.exchange_failed = exchange_failed

    def advance(self) -> dict:
        """Read the next page and decide whether the data is complete."""
        has_next = bool(self.instance.next())  # type: ignore[attr-defined]
        error_code = str(getattr(self.instance, "error_code", "0"))
        if self.exchange_failed():
            return {
                "complete": False,
                "eof": False,
                "has_next": has_next,
                "reason": "the exchange failed, so the page is never a complete page",
            }
        if error_code != "0":
            return {
                "complete": False,
                "eof": False,
                "has_next": has_next,
                "reason": "the provider reported an error, so the page is never a complete page",
            }
        return {
            "complete": not has_next,
            "eof": not has_next,
            "has_next": has_next,
            "reason": "the exchange succeeded and the SDK reports no further page",
        }


def run_case(
    name: str,
    cons: object,
    msgheader: object,
    resultset: object,
    responses: list,
    full_rows: list[list[str]],
) -> dict:
    """Drive one pagination case with a stub socket."""
    global _HEADER
    _HEADER = msgheader
    calls: list[str] = []
    failed: list[bool] = []

    def send_msg(payload: str):
        calls.append(payload)
        if not responses:
            failed.append(True)
            return None
        response = responses.pop(0)
        failed.append(response is None)
        return response

    resultset.sock.send_msg = send_msg  # type: ignore[attr-defined]
    instance = build_result_data(resultset, full_rows, cons)
    # The wrapper observes the exchange through the stub, so the decision of the wrapper is
    # taken after the exchange and never from the return value of next() alone.
    reader = SdkPageReader(instance, lambda: any(failed))
    decision = reader.advance()
    has_next = decision["has_next"]
    exchange_failed = any(failed)
    return {
        "case": name,
        "next_returned": bool(has_next),
        "exchange_count": len(calls),
        "exchange_failed": exchange_failed,
        "error_code": instance.error_code,
        "error_message": instance.error_msg,
        "row_count": len(instance.data),
        "wrapper_complete": decision["complete"],
        "wrapper_eof": decision["eof"],
        "wrapper_reason": decision["reason"],
    }


def main() -> int:
    """Run the pagination test and write the report."""
    parser = argparse.ArgumentParser(description="the SDK pagination test of the offline adapter")
    parser.add_argument("--wheel", required=True, help="the pinned BaoStock wheel")
    parser.add_argument("--work", required=True, help="the disposable work directory")
    parser.add_argument("--report", required=True, help="the report path")
    parser.add_argument("--plan-only", action="store_true", help="read-only bounded write plan; creates no files")
    parser.add_argument("--prepaid-bytes", type=int, help="parent's durable reservation for this exact plan")
    arguments = parser.parse_args()

    wheel = Path(arguments.wheel)
    work = Path(arguments.work)
    plan = write_plan(wheel)
    if arguments.plan_only:
        sys.stdout.write(json.dumps(plan, sort_keys=True) + "\n")
        return 0
    if arguments.prepaid_bytes != plan["prepaidBytes"]:
        raise RuntimeError("SDK writes require the parent's exact prepaid plan")
    if os.environ.get("FAMS_RESEARCH_SANDBOX") != "offline-v1":
        raise RuntimeError("SDK writes require the offline sandbox")
    work.mkdir(parents=True, exist_ok=True)
    cons, msgheader, resultset = load_sdk(wheel, work)

    full_rows = [[f"2026-01-{(index % 28) + 1:02d}", "600000", "1.00"] for index in range(FULL_PAGE_ROWS)]
    observations: list[dict] = []
    failures: list[str] = []

    # ---- case one: two successful pages -------------------------------------------------------------
    second = build_response(cons, msgheader, [["2026-02-02", "600000", "2.00"]], 2)
    observations.append(
        run_case("two_successful_pages", cons, msgheader, resultset, [second], full_rows)
    )
    observation = observations[-1]
    if not observation["next_returned"]:
        failures.append("the second successful page was not reached")
    if observation["exchange_count"] != 1:
        failures.append("the second page did not cost exactly one exchange")
    if observation["error_code"] != "0":
        failures.append("the successful second page carries a non-zero error code")

    # ---- case two: a full page followed by an empty terminal page -----------------------------------
    empty = build_response(cons, msgheader, [], 2)
    observations.append(
        run_case("full_page_then_empty_terminal_page", cons, msgheader, resultset, [empty], full_rows)
    )
    observation = observations[-1]
    if observation["next_returned"]:
        failures.append("the empty terminal page was not accepted as the end of the data")
    if observation["error_code"] != "0":
        failures.append("the empty terminal page carries a non-zero error code")
    if observation["wrapper_complete"] is not True:
        failures.append("the wrapper did not accept the empty terminal page as the end of the data")
    if observation["wrapper_eof"] is not True:
        failures.append("the wrapper did not report the end of the data")

    # ---- case three: the next page cannot be received ------------------------------------------------
    observations.append(
        run_case("next_page_not_received", cons, msgheader, resultset, [None], full_rows)
    )
    observation = observations[-1]
    if observation["next_returned"]:
        failures.append("a failed exchange was reported as more data")
    if observation["error_code"] != "0":
        failures.append("the failed exchange changed the zero error code of the frozen SDK")
    if observation["wrapper_complete"] is not False:
        failures.append("the wrapper promoted a failed exchange to a complete page")
    if observation["wrapper_eof"] is not False:
        failures.append("the wrapper reported the end of the data after a failed exchange")

    # ---- case four: the next page carries a provider error --------------------------------------------
    error = build_response(cons, msgheader, [], 2, error_code="10002010")
    observations.append(
        run_case("next_page_provider_error", cons, msgheader, resultset, [error], full_rows)
    )
    observation = observations[-1]
    if observation["next_returned"]:
        failures.append("a provider error was reported as more data")
    if observation["error_code"] == "0":
        failures.append("the provider error did not reach the error code")
    if observation["wrapper_complete"] is not False:
        failures.append("the wrapper promoted a provider error to a complete page")

    report = {
        "schemaVersion": "phase31.sdk-pagination.v1",
        "wheelSha256": sha256_of(wheel),
        "pandasStub": True,
        "socketOpened": False,
        "sdkModule": "baostock.data.resultset.ResultData.next",
        "wrapper": "SdkPageReader: the completeness of a page is decided by the exchange, never by next() alone",
        "observations": observations,
        "failures": failures,
        "status": "PASSED" if not failures else "FAILED",
        "note": (
            "the test exercises the frozen ResultData.next() only; it is not a complete "
            "SDK runtime acceptance and it proves nothing about a live provider"
        ),
    }
    report_path = Path(arguments.report)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_bytes = (json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode("utf-8")
    if len(report_bytes) > plan["reportAllowanceBytes"]:
        raise RuntimeError("SDK report exceeds its prepaid bound")
    with report_path.open("xb") as handle:
        handle.write(report_bytes)
        handle.flush()
        os.fsync(handle.fileno())
    sys.stdout.write(json.dumps(report, ensure_ascii=False, sort_keys=True) + "\n")
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
