#!/usr/bin/env python3
"""C1-T operational shadow — the bounded BaoStock bridge.

One invocation performs ONE query. The request arrives as canonical JSON on the command
line, so the caller keeps the budget, the ledger and the allowlist decision; this helper
only performs the call and reports what happened.

THE ORDER IS FIXED. The installed package version, the module client version and the TCP
host and port are verified BEFORE any socket is opened. A drift is refused, not repaired.

The output is one JSON line:

    {"rows": [...], "rawBytesSha256": "...", "version": "0.9.1", "moduleVersion": "00.9.10",
     "host": "public-api.baostock.com", "port": 10030, "sourceTreeSha256": "..."}

or

    {"error": "..."}
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import sys


def canonical(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def source_tree_sha256(root: pathlib.Path) -> str:
    """The digest of the installed package tree.

    The sorted relative paths and the digest of every file, hashed as canonical JSON. The
    algorithm is stated so that it can be recomputed by anyone.
    """
    files: dict[str, str] = {}
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d != "__pycache__")
        for name in sorted(filenames):
            if name.endswith(".pyc"):
                continue
            path = pathlib.Path(dirpath) / name
            rel = path.relative_to(root).as_posix()
            files[rel] = hashlib.sha256(path.read_bytes()).hexdigest()
    return hashlib.sha256(canonical(files).encode("utf-8")).hexdigest()


def verify_runtime(allowlist: dict) -> dict:
    """Verify the pinned SDK identity BEFORE a socket is opened."""
    import baostock
    from baostock.common import contants

    pip_version = None
    try:
        from importlib.metadata import version

        pip_version = version("baostock")
    except Exception:  # pragma: no cover - the distribution metadata must exist
        pip_version = None

    module_version = getattr(baostock, "__version__", None) or getattr(contants, "BAOSTOCK_CLIENT_VERSION", None)
    host = getattr(contants, "BAOSTOCK_SERVER_IP", None)
    port = getattr(contants, "BAOSTOCK_SERVER_PORT", None)

    if pip_version != allowlist["pipVersion"]:
        raise RuntimeError(f"baostock pip version drift: {pip_version} != {allowlist['pipVersion']}")
    if module_version != allowlist["moduleVersion"]:
        raise RuntimeError(f"baostock module version drift: {module_version} != {allowlist['moduleVersion']}")
    if host != allowlist["host"]:
        raise RuntimeError(f"baostock host drift: {host} != {allowlist['host']}")
    if int(port) != int(allowlist["port"]):
        raise RuntimeError(f"baostock port drift: {port} != {allowlist['port']}")

    root = pathlib.Path(baostock.__file__).resolve().parent
    return {
        "version": pip_version,
        "moduleVersion": module_version,
        "host": host,
        "port": int(port),
        "sourceTreeSha256": source_tree_sha256(root),
    }


def query(method: str, parameters: dict, runtime: dict) -> dict:
    """Perform ONE query.

    The session is opened and closed INSIDE this invocation: the caller keeps the budget
    and the ledger, and the number of TCP connections the call made is REPORTED so that
    every connection consumes the shared attempt budget.
    """
    import baostock as bs

    connections = 0
    if method == "login":
        result = bs.login()
        connections += 1
        if result.error_code != "0":
            raise RuntimeError(f"baostock login: {result.error_code} {result.error_msg}")
        return {"rows": [{"error_code": result.error_code}], "connections": connections}
    if method == "logout":
        bs.logout()
        return {"rows": [], "connections": 0}

    # every query needs an open session
    login = bs.login()
    connections += 1
    if login.error_code != "0":
        raise RuntimeError(f"baostock login: {login.error_code} {login.error_msg}")
    try:
        if method == "query_trade_dates":
            result = bs.query_trade_dates(
                start_date=parameters["start_date"], end_date=parameters["end_date"]
            )
        elif method == "query_hs300_stocks":
            result = bs.query_hs300_stocks(date=parameters["date"])
        elif method == "query_stock_basic":
            result = bs.query_stock_basic(code=parameters["code"])
        elif method == "query_stock_industry":
            result = bs.query_stock_industry(code=parameters["code"], date=parameters["date"])
        elif method == "query_history_k_data_plus":
            result = bs.query_history_k_data_plus(
                code=parameters["code"],
                fields=parameters["fields"],
                start_date=parameters["start_date"],
                end_date=parameters["end_date"],
                frequency=parameters["frequency"],
                adjustflag=parameters["adjustflag"],
            )
        else:
            raise RuntimeError(f"baostock method {method} is not on the allowlist")

        if result.error_code != "0":
            raise RuntimeError(f"baostock {method}: {result.error_code} {result.error_msg}")
        rows = []
        while result.next():
            row = result.get_row_data()
            rows.append(dict(zip(result.fields, row)))
    finally:
        bs.logout()
    return {"rows": rows, "connections": connections}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--request", required=True)
    parser.add_argument("--preflight", action="store_true")
    args = parser.parse_args()

    request = json.loads(args.request)
    allowlist = request["allowlist"]
    method = request["method"]
    parameters = request.get("parameters", {})

    runtime = None
    try:
        runtime = verify_runtime(allowlist)
        if args.preflight:
            # The PRE-FLIGHT opens NO socket: it only reports the identity of the installed
            # package so that the caller can refuse a drift BEFORE any connection.
            print(json.dumps({"preflight": True, **runtime}, ensure_ascii=False))
            return 0
        payload = query(method, parameters, runtime)
    except Exception as error:  # the drift is refused, never repaired
        failure = {"error": str(error), "connections": 0 if method == "logout" else 1}
        if runtime is not None:
            failure.update(runtime)
        print(json.dumps(failure, ensure_ascii=False))
        return 2

    body = canonical(payload["rows"])
    print(
        json.dumps(
            {
                "rows": payload["rows"],
                "rawBytesSha256": hashlib.sha256(body.encode("utf-8")).hexdigest(),
                "version": runtime["version"],
                "moduleVersion": runtime["moduleVersion"],
                "host": runtime["host"],
                "port": runtime["port"],
                "connections": payload["connections"],
                "sourceTreeSha256": runtime["sourceTreeSha256"],
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
