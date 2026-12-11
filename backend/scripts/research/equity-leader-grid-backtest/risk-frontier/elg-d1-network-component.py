#!/usr/bin/env python3
"""PHASE31B-PROVIDER-BOUNDARY — the component test of the trusted broker.

The component test drives the REAL broker against the REAL private provider over the
private loopback, with a local writer that stands in for the accountant. It closes the two
paths of the wire ledger that the full fixture only reaches after 2,601 transmissions:

* the REUSE of the first attempt when a second attempt carries the same content;
* the CONFLICT when a second attempt carries a different content.

Every attempt is kept and the chain of the ledger is verified. The component test writes
only into the private temporary view of its role.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import socket
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))


def _load(module_name: str, file_name: str) -> Any:
    specification = importlib.util.spec_from_file_location(module_name, os.path.join(HERE, file_name))
    module = importlib.util.module_from_spec(specification)
    assert specification.loader is not None
    specification.loader.exec_module(module)
    return module


wire = _load("phase31b_wire", "elg-d1-network-wire.py")
provider = _load("phase31b_provider", "elg-d1-network-fake-provider.py")
broker_module = _load("phase31b_broker", "elg-d1-network-broker.py")


class LocalWriter:
    """The local stand-in of the accountant for the component test."""

    def __init__(self, root: str) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)

    def write_file(self, relative_path: str, payload: bytes) -> dict[str, Any]:
        target = self.root / relative_path
        target.parent.mkdir(parents=True, exist_ok=True)
        with open(target, "wb") as handle:
            handle.write(payload)
        return {"fileSha256": hashlib.sha256(payload).hexdigest(), "fileBytes": len(payload)}

    def append_file(self, relative_path: str, payload: bytes) -> dict[str, Any]:
        target = self.root / relative_path
        target.parent.mkdir(parents=True, exist_ok=True)
        with open(target, "ab") as handle:
            handle.write(payload)
        return {"fileSha256": "", "fileBytes": target.stat().st_size}


def build_plan() -> dict[str, Any]:
    """The tiny plan of the component test: one ordinary unit and the conflict probe."""
    code = "sh.600009"
    ordinary = {
        "logicalId": hashlib.sha256(
            json.dumps({
                "method": "query_adjust_factor",
                "args": {"code": code, "start_date": "2005-11-01", "end_date": "2026-10-28"},
            }, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
        ).hexdigest(),
        "method": "query_adjust_factor",
        "args": {"code": code, "start_date": "2005-11-01", "end_date": "2026-10-28"},
    }
    conflict = {
        "logicalId": hashlib.sha256(
            json.dumps({
                "method": "query_history_k_data_plus",
                "args": {
                    "code": "sh.900008",
                    "fields": "date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST",
                    "start_date": "2005-11-01",
                    "end_date": "2026-10-28",
                    "frequency": "d",
                    "adjustflag": "3",
                },
            }, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
        ).hexdigest(),
        "method": "query_history_k_data_plus",
        "args": {
            "code": "sh.900008",
            "fields": "date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST",
            "start_date": "2005-11-01",
            "end_date": "2026-10-28",
            "frequency": "d",
            "adjustflag": "3",
        },
    }
    return {"units": [ordinary, conflict], "calendar": None, "probes": []}


def main() -> int:
    parser = argparse.ArgumentParser(description="the component test of the trusted broker")
    parser.add_argument("--out", required=True)
    parser.add_argument("--root", default="/tmp/phase31b-component")
    parser.add_argument("--software-site", default="/software/site")
    arguments = parser.parse_args()

    report: dict[str, Any] = {"suite": "component", "checks": 0, "failures": [], "facts": {}}

    def check(name: str, condition: bool, detail: str = "") -> None:
        report["checks"] += 1
        if not condition:
            report["failures"].append(name + (": " + detail if detail else ""))

    server = provider.FixtureServer(("127.0.0.1", 0), provider.FixtureHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    if arguments.software_site:
        sys.path.insert(0, arguments.software_site)
    root = arguments.root
    plan = build_plan()
    plan_path = os.path.join(root, "plan.json")
    os.makedirs(root, exist_ok=True)
    with open(plan_path, "w", encoding="utf-8") as handle:
        json.dump(plan, handle)

    class Arguments:
        job_id = "phase31b-component"
        role = "broker"
        endpoint_host = "127.0.0.1"
        endpoint_port = port
        plan = plan_path
        software_manifest_sha256 = "a987a0b56610f6e1d68d5c556266101afa6918a46e33012f73803e71a2154b5d"
        writer_fd = -1
        ipc_fd = -1
        wire_budget = 100
        software_site = arguments.software_site
        writer_sequence = 0
        activation_sha256 = "0" * 64
        clock = "injected"

    broker = broker_module.Broker(Arguments())
    broker.writer = LocalWriter(root)
    broker.plan = {unit["logicalId"]: unit for unit in plan["units"]}
    broker.plan_sha256 = "0" * 64
    broker.plan_loaded = True
    broker.connect_sdk()
    broker.login()
    class ShortSocket:
        def __init__(self, underlying): self.underlying = underlying
        def send(self, data): return self.underlying.send(data[:7])
        def __getattr__(self, name): return getattr(self.underlying, name)
    monitored_socket = getattr(broker.socketutil.context, "default_socket")
    monitored_socket._socket = ShortSocket(monitored_socket._socket)

    ordinary = plan["units"][0]
    conflict = plan["units"][1]
    first = broker.execute(ordinary["logicalId"])
    second = broker.execute(ordinary["logicalId"])
    third = broker.execute(conflict["logicalId"])
    fourth = broker.execute(conflict["logicalId"])
    check("real short writes are counted by actual bytes, not mistaken for extra protocol messages",
          broker.monitor.socket_send_calls > broker.monitor.adapter_send_calls and broker.monitor.check_no_hidden_operation() == [])
    before_hidden = broker.monitor.socket_bytes_sent
    try:
        monitored_socket.send(b"hidden")
        hidden_refused = False
    except broker_module.wire.WireError:
        hidden_refused = True
    check("a direct unreserved low-level send is refused before any byte", hidden_refused and broker.monitor.socket_bytes_sent == before_hidden)
    clock_values = iter([0.0,0.0,41.0])
    broker.monitor.monotonic = lambda: next(clock_values)
    slow_refused = False
    before_slow = broker.monitor.socket_bytes_sent
    try:
        broker.sdk_call(ordinary["method"], ordinary["args"])
    except broker_module.wire.WireError as error:
        slow_refused = error.rule == "deadline" and len(getattr(error,"request",b"")) == 7
    finally:
        broker.monitor.monotonic = broker_module.time.monotonic
    check("slow partial sends hit the exchange deadline without another send", slow_refused and broker.monitor.socket_bytes_sent - before_slow == 7)
    broker.reconnect()
    broker.logout()

    ledger_path = os.path.join(root, "evidence", "ledger", "wire-ledger.jsonl")
    records: list[dict[str, Any]] = []
    with open(ledger_path, "r", encoding="utf-8") as handle:
        for line in handle:
            if line.strip():
                records.append(json.loads(line))
    types = [record["type"] for record in records]
    reuse = types.count("REUSE")
    conflict_count = types.count("CONFLICT")
    report["facts"] = {
        "ledgerTypes": {name: types.count(name) for name in sorted(set(types))},
        "reuse": reuse,
        "conflict": conflict_count,
        "exchanges": broker.monitor.report()["exchanges"],
        "firstStatus": first["status"],
        "secondStatus": second["status"],
        "thirdStatus": third["status"],
        "fourthStatus": fourth["status"],
        "attempts": len(broker.attempts),
    }
    check("the ordinary unit succeeds twice", first["status"] == "SUCCESS" and second["status"] == "SUCCESS")
    check("the conflict probe succeeds twice", third["status"] == "SUCCESS" and fourth["status"] == "SUCCESS")
    check("the same content is recorded as a reuse", reuse == 1, str(reuse))
    check("a different content is recorded as a conflict", conflict_count == 1, str(conflict_count))
    check("every attempt is kept", len(broker.attempts) == 2, str(broker.attempts))
    check("the second attempt of the ordinary unit is another attempt", second["evidencePath"] != first["evidencePath"])

    # The chain of the ledger is verified independently of the broker.
    previous = "0" * 64
    chain = True
    for index, record in enumerate(records):
        body = {key: record[key] for key in ("seq", "prevHash", "type", "payload")}
        digest = hashlib.sha256(
            json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
        ).hexdigest()
        if record["seq"] != index or record["prevHash"] != previous or digest != record["recordHash"]:
            chain = False
            break
        previous = record["recordHash"]
    check("the ledger is a verified chain", chain)
    check("the chain covers every record", previous == records[-1]["recordHash"] if records else False)

    # Many individually valid full pages must fail the cumulative logical cache gate.
    original_response = provider.FixtureHandler.build_response
    def cache_response(handler, request):
        if b"sh.600010" not in request and b"sh.600011" not in request:
            return original_response(handler, request)
        body = request[:-1].decode().rsplit("\x01",1)[0][21:].split("\x01")
        row = ["2006-01-04",body[4],"10.00","10.10","9.90","10.05","10.00","1000","10000","3","0.01","1","0.00","0"]
        values = ["0","success","query_history_k_data_plus","anonymous",body[2],"10000",provider.record_json([row]*10000),
            body[4],provider.HISTORY_FIELDS,"2005-11-01","2026-10-28","d","3"]
        return provider.build_compressed_frame("96",provider.build_body(values))
    provider.FixtureHandler.build_response = cache_response
    cache_args = {"code":"sh.600010","fields":provider.HISTORY_FIELDS,"start_date":"2005-11-01","end_date":"2026-10-28","frequency":"d","adjustflag":"3"}
    cache_id = broker_module.digest({"method":"query_history_k_data_plus","args":cache_args})
    broker.plan[cache_id] = {"method":"query_history_k_data_plus","args":cache_args}
    broker.login()
    none_args = {**cache_args,"code":"sh.600011"}
    none_id = broker_module.digest({"method":"query_history_k_data_plus","args":none_args})
    broker.plan[none_id] = {"method":"query_history_k_data_plus","args":none_args}
    real_send = broker.socketutil.send_msg
    def swallowed_next(msg):
        parts = msg[21:].split("\x01")
        if len(parts)>4 and parts[0]=="query_history_k_data_plus" and parts[2]=="2" and parts[4]=="sh.600011": return None
        return real_send(msg)
    broker.socketutil.send_msg = swallowed_next
    try: none_result = broker.execute(none_id)
    finally: broker.socketutil.send_msg = real_send
    check("original SDK next None with stale zero error code is NOT a verified empty terminal",
        none_result["status"]=="FAILED" and none_result["errorCode"]=="pagination" and "no transfer" in none_result["errorMessage"], str(none_result))
    cache_result = broker.execute(cache_id)
    broker.logout()
    check("individually valid pages cannot bypass the 32 MiB logical cache cap",
          cache_result["status"] == "FAILED" and cache_result["errorCode"] == "logical-cache", str(cache_result))
    provider.FixtureHandler.build_response = original_response
    server.shutdown()

    # The byte exact oracle of the original SDK runs against the same software.
    oracle = subprocess.run(
        [
            sys.executable, "-I", "-S", "-B",
            os.path.join(HERE, "elg-d1-network-oracle.py"),
            "--out", os.path.join(root, "oracle-report.json"),
        ],
        env={**os.environ, "PHASE31B_SOFTWARE_SITE": arguments.software_site},
        capture_output=True,
        timeout=120,
    )
    oracle_report: dict[str, Any] = {"checks": 0, "failures": ["the oracle produced no report"]}
    try:
        with open(os.path.join(root, "oracle-report.json"), "r", encoding="utf-8") as handle:
            oracle_report = json.load(handle)
    except OSError:
        pass
    report["checks"] += int(oracle_report.get("checks", 0))
    report["failures"].extend(str(item) for item in oracle_report.get("failures", []))
    report["facts"]["oracle"] = oracle_report.get("facts", {})
    if oracle.stderr:
        sys.stderr.write(oracle.stderr.decode("utf-8", "replace"))

    with open(arguments.out, "w", encoding="utf-8") as handle:
        json.dump(report, handle, sort_keys=True, indent=2)
        handle.write("\n")
    sys.stderr.write(json.dumps(report, sort_keys=True) + "\n")
    return 0 if not report["failures"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
