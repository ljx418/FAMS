#!/usr/bin/env python3
"""PHASE31C-DIAGNOSTIC-ACQUISITION — the request plan of the fixed diagnostic pool.

The plan is derived from the PINNED inputs of the stage and from nothing else. It is
the denominator of the capture: the producer and the verifier rebuild it independently
and they must agree on its digest.

The fixed pool of the stage is 100 symbols in 13 groups, the window 2005-11-01 to
2026-10-28 and the report months 2006-11 to 2026-10 (240 months). The logical
denominator P is exactly 2601:

* 100 basic listings,
* 100 raw daily bars (adjustflag 3),
* 100 forward adjusted daily bars (adjustflag 2),
* 100 adjustment factors,
* 100 symbols times 22 report years (2005 to 2026) of dividend data,
* one diagnostic index series (sh.000300).

The trading calendar M0 is one further unit and it is NOT part of P. The anonymous
login and the logout of a session are budgeted separately.

Nothing here is a probe: every unit is a member of the frozen denominator.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from typing import Any

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))

import importlib.util

_spec = importlib.util.spec_from_file_location(
    "elg_d1_acquisition_wire", os.path.join(HERE, "elg-d1-acquisition-wire.py")
)
wire = importlib.util.module_from_spec(_spec)
assert _spec.loader is not None
sys.modules["elg_d1_acquisition_wire"] = wire
_spec.loader.exec_module(wire)

#: The frozen window and the report months of the stage.
WINDOW_START = "2005-11-01"
WINDOW_END = "2026-10-28"
REPORT_START = "2006-11"
REPORT_END = "2026-10"
TARGET_MONTHS = 240

#: The dividend report years of the stage.
DIVIDEND_YEARS = tuple(str(year) for year in range(2005, 2027))

#: The diagnostic index of the pool.
DIAGNOSTIC_INDEX = "sh.000300"

#: The number of symbols of one capture session.
SYMBOLS_PER_SESSION = 10


def canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def market_of(symbol: str) -> str:
    """The market prefix of a six digit code of the frozen pool."""
    if not symbol.isdigit() or len(symbol) != 6:
        raise ValueError(f"the symbol is not a six digit code: {symbol}")
    if symbol.startswith(("60", "68", "51", "58")):
        return "sh"
    if symbol.startswith(("00", "30", "20", "12", "15", "16", "18")):
        return "sz"
    raise ValueError(f"the market of the symbol is not derivable: {symbol}")


def code_of(symbol: str) -> str:
    """The provider code of a six digit code of the frozen pool."""
    return f"{market_of(symbol)}.{symbol}"


def args_digest(method: str, projection: list[str]) -> str:
    """The digest of the arguments of a planned exchange.

    The projection is the same projection that the broker computes from the real SDK
    frame, so the plan and the wire always agree.
    """
    return hashlib.sha256("\x01".join(projection).encode("utf-8")).hexdigest()


def load_universe(inputs: str) -> dict[str, Any]:
    """The pinned universe of the stage."""
    with open(os.path.join(inputs, "universe.json"), "r", encoding="utf-8") as handle:
        universe = json.load(handle)
    symbols = universe.get("symbols", [])
    if len(symbols) != 100:
        raise ValueError(f"the pinned universe does not carry 100 symbols: {len(symbols)}")
    groups = {str(entry["groupId"]) for entry in symbols}
    if len(groups) != 13:
        raise ValueError(f"the pinned universe does not carry 13 groups: {len(groups)}")
    return universe


def build_units(symbols: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The logical units of the frozen denominator, in their canonical order."""
    units: list[dict[str, Any]] = []
    for entry in sorted(symbols, key=lambda item: str(item["symbol"])):
        symbol = str(entry["symbol"])
        code = code_of(symbol)
        units.append({
            "logicalId": f"basic-{symbol}",
            "method": "query_stock_basic",
            "code": code,
            "argsDigest": args_digest("query_stock_basic", [code, ""]),
            "pages": 10000,
            "kind": "basic",
            "symbol": symbol,
            "groupId": str(entry["groupId"]),
            "groupName": str(entry.get("groupName", "")),
        })
        for kind, adjustflag in (("raw", "3"), ("qfq", "2")):
            units.append({
                "logicalId": f"{kind}-{symbol}",
                "method": "query_history_k_data_plus",
                "code": code,
                "fields": wire.HISTORY_FIELDS,
                "startDate": WINDOW_START,
                "endDate": WINDOW_END,
                "frequency": "d",
                "adjustflag": adjustflag,
                "argsDigest": args_digest(
                    "query_history_k_data_plus",
                    [code, wire.HISTORY_FIELDS, WINDOW_START, WINDOW_END, "d", adjustflag],
                ),
                "pages": 10000,
                "kind": kind,
                "symbol": symbol,
                "groupId": str(entry["groupId"]),
                "groupName": str(entry.get("groupName", "")),
            })
        units.append({
            "logicalId": f"factor-{symbol}",
            "method": "query_adjust_factor",
            "code": code,
            "startDate": WINDOW_START,
            "endDate": WINDOW_END,
            "argsDigest": args_digest("query_adjust_factor", [code, WINDOW_START, WINDOW_END]),
            "pages": 10000,
            "kind": "factor",
            "symbol": symbol,
            "groupId": str(entry["groupId"]),
            "groupName": str(entry.get("groupName", "")),
        })
        for year in DIVIDEND_YEARS:
            units.append({
                "logicalId": f"div-{symbol}-{year}",
                "method": "query_dividend_data",
                "code": code,
                "year": year,
                "argsDigest": args_digest("query_dividend_data", [code, year, "report"]),
                "pages": 10000,
                "kind": "dividend",
                "symbol": symbol,
                "year": year,
                "groupId": str(entry["groupId"]),
                "groupName": str(entry.get("groupName", "")),
            })
    units.append({
        "logicalId": "p0-000300",
        "method": "query_history_k_data_plus",
        "code": DIAGNOSTIC_INDEX,
        "fields": wire.HISTORY_FIELDS,
        "startDate": WINDOW_START,
        "endDate": WINDOW_END,
        "frequency": "d",
        "adjustflag": "3",
        "argsDigest": args_digest(
            "query_history_k_data_plus",
            [DIAGNOSTIC_INDEX, wire.HISTORY_FIELDS, WINDOW_START, WINDOW_END, "d", "3"],
        ),
        "pages": 10000,
        "kind": "p0",
        "symbol": "000300",
        "groupId": "diagnostic_p0",
        "groupName": "诊断基准",
    })
    if len(units) != 2601:
        raise ValueError(f"the logical denominator is not 2601: {len(units)}")
    return units


def build_calendar_unit() -> dict[str, Any]:
    """The trading calendar unit M0. It is not a member of the denominator P."""
    return {
        "logicalId": "m0-calendar",
        "method": "query_trade_dates",
        "startDate": WINDOW_START,
        "endDate": WINDOW_END,
        "argsDigest": args_digest("query_trade_dates", [WINDOW_START, WINDOW_END]),
        "pages": 10000,
        "kind": "calendar",
        "symbol": None,
        "groupId": "calendar",
        "groupName": "交易日历",
    }


def build_sessions(units: list[dict[str, Any]], calendar: dict[str, Any]) -> list[dict[str, Any]]:
    """The capture sessions: one session per group of symbols."""
    by_symbol: dict[str, list[dict[str, Any]]] = {}
    loose: list[dict[str, Any]] = []
    for unit in units:
        symbol = str(unit.get("symbol", ""))
        if str(unit.get("kind", "")) == "p0":
            # The diagnostic index is not a member of the universe: it joins the first
            # session instead of opening a session of its own.
            loose.append(unit)
            continue
        by_symbol.setdefault(symbol, []).append(unit)
    symbols = sorted(by_symbol)
    sessions: list[dict[str, Any]] = []
    for index in range(0, len(symbols), SYMBOLS_PER_SESSION):
        chunk = symbols[index: index + SYMBOLS_PER_SESSION]
        members: list[dict[str, Any]] = []
        for symbol in chunk:
            members.extend(by_symbol[symbol])
        session_id = f"session-{len(sessions) + 1:02d}"
        sessions.append({"sessionId": session_id, "units": members})
    if sessions:
        sessions[0]["units"] = [calendar] + loose + sessions[0]["units"]
    return sessions


def session_digest(method: str) -> str:
    """The digest of the arguments of the anonymous login and of the logout.

    The projection of the frozen protocol for the session methods is the method name
    alone, so the digest is stable for every session of the job.
    """
    return hashlib.sha256(method.encode("utf-8")).hexdigest()


LOGIN_DIGEST = session_digest("login")
LOGOUT_DIGEST = session_digest("logout")


def build_plan(inputs: str, namespace: str) -> dict[str, Any]:
    """The whole plan of the stage."""
    universe = load_universe(inputs)
    units = build_units(universe["symbols"])
    calendar = build_calendar_unit()
    sessions = build_sessions(units, calendar)
    exchanges = []
    for unit in units + [calendar]:
        exchanges.append({
            "logicalId": unit["logicalId"],
            "method": unit["method"],
            "argsDigest": unit["argsDigest"],
            "page": 1,
            "pages": unit["pages"],
        })
    # The anonymous login and the logout are budgeted separately and they are NOT
    # members of the denominator P.
    exchanges.append({
        "logicalId": "session-login",
        "method": "login",
        "argsDigest": LOGIN_DIGEST,
        "page": 1,
        "pages": 1,
    })
    exchanges.append({
        "logicalId": "session-logout",
        "method": "logout",
        "argsDigest": LOGOUT_DIGEST,
        "page": 1,
        "pages": 1,
    })
    denominator = sorted(unit["logicalId"] for unit in units)
    denominator_digest = hashlib.sha256("\n".join(denominator).encode("utf-8")).hexdigest()
    return {
        "schemaVersion": "phase31c.capture-plan.v1",
        "stageId": "PHASE31C-DIAGNOSTIC-ACQUISITION",
        "attempt": "CODEX_FIX",
        "owner": "Codex",
        "namespace": namespace,
        "window": {
            "start": WINDOW_START,
            "end": WINDOW_END,
            "reportStart": REPORT_START,
            "reportEnd": REPORT_END,
            "targetMonths": TARGET_MONTHS,
        },
        "universe": {
            "sourceSha256": universe.get("sourceSha256", ""),
            "sourceUniverseVersion": universe.get("sourceUniverseVersion", ""),
            "historicalPitMembership": bool(universe.get("historicalPitMembership", False)),
            "symbolCount": len(universe["symbols"]),
            "groupCount": len({str(entry["groupId"]) for entry in universe["symbols"]}),
        },
        "logicalP": len(units),
        "calendarUnits": 1,
        "denominatorDigest": denominator_digest,
        "exchangeCount": len(exchanges),
        "exchanges": exchanges,
        "units": {unit["logicalId"]: unit for unit in units + [calendar]},
        "sessions": sessions,
    }


def relay_view(plan: dict[str, Any]) -> dict[str, Any]:
    """The closed field view of the plan that the relay is allowed to read."""
    return {
        "schemaVersion": plan["schemaVersion"],
        "stageId": plan["stageId"],
        "attempt": plan["attempt"],
        "exchanges": plan["exchanges"],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="the request plan of the diagnostic pool")
    parser.add_argument("--inputs", required=True)
    parser.add_argument("--namespace", default="fixture")
    parser.add_argument("--out", default="")
    arguments = parser.parse_args()
    plan = build_plan(arguments.inputs, arguments.namespace)
    document = canonical(plan)
    if arguments.out:
        with open(arguments.out, "w", encoding="utf-8") as handle:
            handle.write(document + "\n")
    sys.stdout.write(canonical({
        "logicalP": plan["logicalP"],
        "calendarUnits": plan["calendarUnits"],
        "exchangeCount": plan["exchangeCount"],
        "denominatorDigest": plan["denominatorDigest"],
        "sessionCount": len(plan["sessions"]),
    }) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
