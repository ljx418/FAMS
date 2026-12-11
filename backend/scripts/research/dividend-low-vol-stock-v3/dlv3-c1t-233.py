#!/usr/bin/env python3
"""Single-shot transport for C1-T 233; no provider input drives routing."""
import ctypes as C
import array
import datetime as dt
import errno
import hashlib
import http.client
import ipaddress
import json
import os
from pathlib import Path
import re
import signal
import socket
import ssl
import subprocess
import sys
import time
from urllib.parse import urlencode

WORK = Path("/work")
JSON_CAP, PDF_CAP, TOTAL_CAP = 524288, 2097152, 8388608
WINDOW = ("2026-11-25T00:00:00+08:00", "2026-12-01T00:00:00+08:00")
HOSTS = ("www.swsresearch.com", "datacenter.eastmoney.com",
         "static.sse.com.cn", "datacenter-web.eastmoney.com")
REPORTS = {"profit": ("RPT_LICO_FN_CPD", "REPORTDATE"),
           "cashflow": ("RPT_DMSK_FN_CASHFLOW", "REPORT_DATE"),
           "dividend": ("RPT_SHAREBONUS_DET", "REPORT_DATE")}
SYMBOLS = ("600475", "603477")
HEADERS = ("content-type", "content-length", "etag", "last-modified")


def wire():
    h0, h1, h2, h3 = HOSTS
    prefix = "/swindex/pdf/SwClass2021/"
    share = dict(reportName="RPT_F10_EH_EQUITY",
                 columns="SECUCODE,SECURITY_CODE,END_DATE,TOTAL_SHARES,CHANGE_REASON",
                 quoteColumns="", filter="""(SECUCODE="603350.SH")(END_DATE>='2026-11-01')(END_DATE<='2026-11-24')""",
                 pageNumber=1, pageSize=20, sortColumns="END_DATE", sortTypes=-1, source="HSF10",
                 client="PC", v="047483522105257925")
    plan = {"industry-stock": ("HEAD", h0, prefix + "StockClassifyUse_stock.xls", 0),
            "industry-code": ("HEAD", h0, prefix + "SwClassCode_2021.xls", 0),
            "shares": ("GET", h1, "/securities/api/data/v1/get?" + urlencode(share), JSON_CAP),
            "issuer": ("GET", h2, "/disclosure/listedinfo/announcement/c/new/2026-11-19/603350_20261119_RSVK.pdf", PDF_CAP)}
    for label, (report, field) in REPORTS.items():
        filt = f"""(SECURITY_CODE in ("600475","603477"))({field}='2024-12-31')(NOTICE_DATE<='2025-09-30')"""
        for page in (1, 2):
            query = dict(reportName=report, pageSize=1, pageNumber=page, columns="ALL",
                         sortColumns="SECURITY_CODE", sortTypes=1, source="WEB", client="WEB", filter=filt)
            plan[f"{label}-{page}"] = ("GET", h3, "/api/data/v1/get?" + urlencode(query), JSON_CAP)
    return plan


def write_once(path, data):
    with path.open("xb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())


def store(name, obj):
    write_once(WORK / name, (json.dumps(obj, sort_keys=True, indent=2) + "\n").encode())


def sha(data):
    return hashlib.sha256(data).hexdigest()


def windows_open():
    return dt.datetime.fromisoformat(WINDOW[0]).timestamp() <= time.time() < dt.datetime.fromisoformat(WINDOW[1]).timestamp()


def ensure_dest(host, address, port, fixture):
    if fixture:
        if (host, address, port) != ("localhost", "127.0.0.1", 8443):
            raise ValueError("DESTINATION_DENIED")
    else:
        ip = ipaddress.ip_address(address)
        if host not in HOSTS or port != 443 or not ip.is_global or ip.is_multicast or ip.is_reserved:
            raise ValueError("DESTINATION_DENIED")


def lock_network():
    # No new connection or process can be created after the trusted, one-address dial.
    sec = C.CDLL("libseccomp.so.2", use_errno=True)
    sec.seccomp_init.argtypes, sec.seccomp_init.restype = [C.c_uint32], C.c_void_p
    sec.seccomp_syscall_resolve_name.argtypes = [C.c_char_p]
    sec.seccomp_rule_add.argtypes = [C.c_void_p, C.c_uint32, C.c_int, C.c_uint]
    sec.seccomp_load.argtypes = [C.c_void_p]
    sec.seccomp_release.argtypes = [C.c_void_p]
    ctx = sec.seccomp_init(0x7fff0000)
    if not ctx:
        raise RuntimeError("SECCOMP_UNAVAILABLE")
    try:
        for name in "socket socketpair connect bind listen accept accept4 sendto sendmsg sendmmsg fork vfork clone clone3 execve execveat io_uring_setup ptrace pidfd_getfd bpf setns unshare".split():
            nr = sec.seccomp_syscall_resolve_name(name.encode())
            if nr < 0 or sec.seccomp_rule_add(ctx, 0x00050000 | errno.EPERM, nr, 0) != 0:
                raise RuntimeError("SECCOMP_RULE_FAILED:" + name)
        if sec.seccomp_load(ctx) != 0:
            raise RuntimeError("SECCOMP_LOAD_FAILED")
    finally:
        sec.seccomp_release(ctx)


def blocked(f):
    try:
        f()
    except OSError as e:
        if e.errno == errno.EPERM:
            return True
        raise
    raise RuntimeError("KERNEL_CONTROL_DID_NOT_DENY")


def dial(host, fixture):
    """Only this trusted, closed-route child resolves and dials; it sees no response."""
    if fixture:
        address, family, port = "127.0.0.1", socket.AF_INET, 8443
    else:
        if not windows_open() or host not in HOSTS:
            raise ValueError("AUTHORITY_WINDOW_OR_HOST_DENIED")
        port = 443
        # Scope-check every DNS answer and try only the first, once.
        answers = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        for af, _, _, _, sa in answers:
            ensure_dest(host, sa[0], port, fixture)
        family, _, _, _, sa = answers[0]
        address = sa[0]
    ensure_dest(host, address, port, fixture)
    raw = socket.socket(family, socket.SOCK_STREAM)
    raw.settimeout(20)
    raw.connect((address, port))
    return raw


def take_fd(channel):
    msg, descriptors, flags, _ = channel.recvmsg(1, socket.CMSG_SPACE(array.array("i").itemsize),
                                                   socket.MSG_CMSG_CLOEXEC)
    if msg != b"+" or flags & socket.MSG_CTRUNC or len(descriptors) != 1:
        raise RuntimeError("DIAL_BROKER_REJECTED")
    level, kind, value = descriptors[0]
    if (level, kind, len(value)) != (socket.SOL_SOCKET, socket.SCM_RIGHTS, array.array("i").itemsize):
        raise RuntimeError("DIAL_BROKER_PROTOCOL")
    fd = array.array("i", value)[0]
    return socket.socket(fileno=fd)


def capture(id_, request, remaining, channel, fixture=False):
    method, host, target, cap = request
    port = 8443 if fixture else 443
    context = ssl.create_default_context(cafile="/tmp/fixture.crt" if fixture else "/etc/ssl/certs/ca-certificates.crt")
    cap = min(cap, remaining)
    lock_network()
    controls = {}
    if fixture:
        controls["kernel_socket_denied"] = blocked(lambda: socket.socket(socket.AF_INET, socket.SOCK_STREAM))
        controls["kernel_child_denied"] = blocked(lambda: os.fork())
        blocked(lambda: os.execve("/usr/bin/true", ["true"], {}))
    with take_fd(channel) as raw:
        raw.settimeout(20)
        if fixture:
            blocked(lambda: raw.connect(("127.0.0.2", 8443)))
        with context.wrap_socket(raw, server_hostname=host) as secured:
            info = {"status": None, "tls": secured.version(), "controls": controls,
                    "finishedAtUtc": None, "bytesRead": 0}
            conn = http.client.HTTPConnection(host, port)
            conn.sock = secured
            store(id_ + ".send-intent.json", {"id": id_, "atUtc": dt.datetime.now(dt.timezone.utc).isoformat()})
            conn.request(method, target, headers={"Connection": "close", "Accept-Encoding": "identity"})
            response = conn.getresponse()
            info["status"] = response.status
            info["headers"] = {k: response.getheader(k) for k in HEADERS}
            body = b""
            if 300 <= response.status < 400:
                info["result"] = "REDIRECT_NOT_FOLLOWED"
            elif response.status != 200:
                info["result"] = "HTTP_REJECTED"
            elif method == "HEAD":
                info["result"] = "TRANSPORT_OK_SEMANTICS_UNPROVEN"
            elif response.length == 0:
                info["result"] = "EMPTY_BODY_UNPROVEN"
            elif response.getheader("Content-Encoding", "identity").lower() != "identity":
                info["result"] = "ENCODING_REJECTED"
            elif response.length is not None and response.length > cap:
                info["result"] = "BODY_LIMIT"
            elif cap == 0:
                info["result"] = "BODY_LIMIT"
            else:
                declared = response.length
                try:
                    body = response.read(cap)
                except http.client.IncompleteRead as e:
                    body = e.partial
                info["bytesRead"] = len(body)
                complete = ((declared is not None and len(body) == declared)
                            or (declared is None and len(body) < cap and response.isclosed()))
                info["result"] = (("CAPTURED" if body else "EMPTY_BODY_UNPROVEN") if complete
                                  else "BODY_LIMIT_OR_INCOMPLETE")
            info["finishedAtUtc"] = dt.datetime.now(dt.timezone.utc).isoformat()
            return info, body


def one(id_, request, remaining, fixture=False):
    # Reserve before DNS/connect; a crash is still an attempt, not a retry credit.
    store(id_ + ".attempt.json", {"id": id_, "wire": request, "reservedAtUtc": dt.datetime.now(dt.timezone.utc).isoformat()})
    dial_sock, worker_sock = socket.socketpair(socket.AF_UNIX, socket.SOCK_DGRAM)
    dial_pid = os.fork()
    if not dial_pid:
        signal.alarm(20)
        worker_sock.close()
        try:
            with dial(request[1], fixture) as raw:
                dial_sock.sendmsg([b"+"], [(socket.SOL_SOCKET, socket.SCM_RIGHTS, array.array("i", [raw.fileno()]))])
            os._exit(0)
        except BaseException as e:
            store(id_ + ".dial-failure.json", {"type": type(e).__name__, "reason": str(e)[:240]})
            dial_sock.send(b"-")
            os._exit(2)
    dial_sock.close()
    pid = os.fork()
    if not pid:
        # One wall deadline covers DNS, connection, TLS, headers and body.
        signal.alarm(20)
        try:
            info, body = capture(id_, request, remaining, worker_sock, fixture)
            if body:
                write_once(WORK / (id_ + ".raw"), body)
                info["rawSha256"] = sha(body)
            store(id_ + ".response.json", info)
            os._exit(0)
        except BaseException as e:
            store(id_ + ".failure.json", {"type": type(e).__name__, "reason": str(e)[:240]})
            os._exit(2)
    worker_sock.close()
    _, status = os.waitpid(pid, 0)
    _, dial_status = os.waitpid(dial_pid, 0)
    if status or dial_status:
        # Failed transport may have read an unknown partial body. Stop the whole batch.
        raise RuntimeError(f"TRANSPORT_STOP:{id_}:{status}:{dial_status}")
    return json.loads((WORK / (id_ + ".response.json")).read_bytes())


class ScopeDenied(Exception):
    """Received records are outside the fixed scope or have unprovable identity."""


def report_result(body):
    try:
        obj = json.loads(body)
    except (ValueError, TypeError):
        return None, []
    if not isinstance(obj, dict) or not isinstance(obj.get("result"), dict):
        return None, []
    result = obj["result"]
    rows = result.get("data")
    if rows is not None and (not isinstance(rows, list) or any(not isinstance(r, dict) for r in rows)):
        raise ScopeDenied("RECORD_SCHEMA_UNPROVEN")
    return (result.get("pages") if obj.get("success") is True else None), (rows or [])


def authorized_date(ts, start, end):
    try:
        return isinstance(ts, str) and start <= dt.date.fromisoformat(ts[:10]).isoformat() <= end
    except ValueError:
        return False


def page_identity(body, label):
    page_count, rows = report_result(body)
    field = REPORTS[label][1]
    parsed = []
    for row in rows:
        code = row.get("SECURITY_CODE")
        date_fields = {k for k in row if re.search(r"DATE|TIME|REPORT_PERIOD|VERSION", k, re.I) and row[k] is not None}
        if (code not in SYMBOLS or not authorized_date(row.get(field), "2024-12-31", "2024-12-31")
                or "NOTICE_DATE" not in date_fields
                or not all(authorized_date(row[k], "1900-01-01", "2025-09-30") for k in date_fields)):
            raise ScopeDenied("FINANCE_IDENTITY_OR_DATE_OUT_OF_SCOPE")
        parsed.append({"symbol": code, "dateFieldKeys": sorted(date_fields),
                       "rowSha256": sha(json.dumps(row, sort_keys=True).encode())})
    return parsed[0] if type(page_count) is int and page_count == 2 and len(parsed) == 1 else None


def shares_identity(body):
    page_count, rows = report_result(body)
    dates = []
    for row in rows:
        if (row.get("SECURITY_CODE") != "603350" or row.get("SECUCODE") != "603350.SH"
                or set(row) - {"SECURITY_CODE", "SECUCODE", "END_DATE", "TOTAL_SHARES", "CHANGE_REASON"}
                or not authorized_date(row.get("END_DATE"), "2026-11-01", "2026-11-24")):
            raise ScopeDenied("SHARES_IDENTITY_OR_DATE_OUT_OF_SCOPE")
        dates.append(row["END_DATE"][:10])
    if type(page_count) is not int or page_count != 1 or not 1 <= len(dates) <= 20 or len(set(dates)) != len(dates):
        return None
    return {"symbol": "603350.SH", "dates": dates,
            "remainingChecks": ["disclosure_version", "effective_and_public_timestamps", "unit_and_share_totals"]}


def live(plan):
    if not windows_open():
        raise SystemExit("OUTSIDE_APPROVED_WINDOW")
    infos, pages, shares, used = {}, {}, None, 0
    failure = None
    try:
        for id_, request in plan.items():
            if not windows_open() or used >= TOTAL_CAP:
                break
            if id_.endswith("-2") and (pages.get(id_[:-1] + "1") or {}).get("symbol") != SYMBOLS[0]:
                continue
            info = infos[id_] = one(id_, request, TOTAL_CAP - used)
            used += info["bytesRead"]
            if info["result"] in ("BODY_LIMIT", "BODY_LIMIT_OR_INCOMPLETE"):
                break
            label = id_.rsplit("-", 1)[0]
            if (id_ == "shares" or label in REPORTS) and info["result"] == "CAPTURED":
                try:
                    body = (WORK / (id_ + ".raw")).read_bytes()
                    evidence = shares_identity(body) if id_ == "shares" else page_identity(body, label)
                except ScopeDenied as e:
                    info["scopeReview"] = "QUARANTINE_UNPROVEN"
                    failure = str(e)
                    break
                info["scopeReview"] = "IDENTITY_WITHIN_SCOPE" if evidence else "EVIDENCE_INCOMPLETE"
                if id_ == "shares":
                    shares = evidence
                else:
                    pages[id_] = evidence
    except (RuntimeError, OSError) as e:
        failure = str(e)
    pairs = {}
    for label in REPORTS:
        rows = [pages.get(f"{label}-{i}") for i in (1, 2)]
        pairs[label] = all(rows) and tuple(r["symbol"] for r in rows) == SYMBOLS
    store("CAPTURE.json", {"transport": infos, "pagination": pairs, "pageIdentities": pages, "sharesIdentity": shares,
                           "knownBodyBytes": used, "attempts": len(list(WORK.glob("*.attempt.json"))),
                           "httpsRequestsWithResponse": len(list(WORK.glob("*.response.json"))),
                           "httpsSendIntent": len(list(WORK.glob("*.send-intent.json"))),
                           "transportStop": failure, "state": "CAPTURED_FOR_OFFLINE_REVIEW",
                           "industryPointInTime": "NOT_PROVEN_BY_HEAD",
                           "initialSnapshotUpperBound": "NOT_PROVEN_BY_TWO_SYMBOL_PROBE"})
    seal()


def seal():
    paths = sorted(p for p in WORK.iterdir() if p.is_file() and p.name != "SHA256SUMS")
    write_once(WORK / "SHA256SUMS", "".join(f"{sha(p.read_bytes())}  {p.name}\n" for p in paths).encode())


def fixture(plan, binding, contract, receipt):
    result = subprocess.run(["/usr/bin/openssl", "req", "-config", "/dev/null", "-x509", "-newkey", "rsa:2048", "-nodes",
                    "-keyout", "/tmp/fixture.key", "-out", "/tmp/fixture.crt", "-days", "2",
                    "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"],
                   capture_output=True)
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors="replace")[-400:])
    peer = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    peer.load_cert_chain("/tmp/fixture.crt", "/tmp/fixture.key")
    s = socket.socket()
    s.bind(("127.0.0.1", 8443))
    s.listen(3)
    seen = []
    def serve():
        for _ in range(3):
            c, _ = s.accept()
            with c, peer.wrap_socket(c, server_side=True) as t:
                t.settimeout(5)
                req = b""
                while b"\r\n\r\n" not in req and len(req) < 4096:
                    v = t.recv(1024)
                    if not v:
                        break
                    req += v
                seen.append(req.split(b"\r\n")[0])
                if b"/offsite" in req:
                    t.sendall(b"HTTP/1.1 302 Found\r\nLocation: https://127.0.0.2:8443/canary\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                elif b"/empty" in req:
                    t.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                else:
                    t.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok")
    peer_pid = os.fork()
    if not peer_pid:
        signal.alarm(30)
        serve()
        store("PRIVATE_PEER.json", [line.decode("ascii") for line in seen])
        os._exit(0)
    s.close()
    try:
        ensure_dest("localhost", "127.0.0.2", 8443, True)
    except ValueError as e:
        assert str(e) == "DESTINATION_DENIED"
    else:
        raise RuntimeError("DESTINATION_CONTROL_DID_NOT_DENY")
    try:
        one("fixture-unapproved", ("GET", "unauthorized.invalid", "/canary", 8), 32, True)
    except RuntimeError:
        refused = json.loads((WORK / "fixture-unapproved.dial-failure.json").read_bytes())
        assert refused["reason"] == "DESTINATION_DENIED"
    else:
        raise RuntimeError("BROKER_DESTINATION_CONTROL_DID_NOT_DENY")
    ok = one("fixture-positive", ("GET", "localhost", "/allowed", 8), 32, True)
    redirect = one("fixture-redirect", ("GET", "localhost", "/offsite", 8), 32, True)
    empty = one("fixture-empty", ("GET", "localhost", "/empty", 8), 32, True)
    assert os.waitpid(peer_pid, 0)[1] == 0
    assert json.loads((WORK / "PRIVATE_PEER.json").read_bytes()) == ["GET /allowed HTTP/1.1", "GET /offsite HTTP/1.1",
                                                                  "GET /empty HTTP/1.1"]
    assert ok["result"] == "CAPTURED" and (WORK / "fixture-positive.raw").read_bytes() == b"ok"
    assert redirect["result"] == "REDIRECT_NOT_FOLLOWED" and redirect["bytesRead"] == 0
    assert empty["result"] == "EMPTY_BODY_UNPROVEN" and not (WORK / "fixture-empty.raw").exists()
    assert all(result["controls"] == {"kernel_socket_denied": True, "kernel_child_denied": True}
               for result in (ok, redirect))
    lease = WORK / "fixture-one-shot"
    lease.mkdir()
    try:
        lease.mkdir()
    except FileExistsError:
        pass
    else:
        raise RuntimeError("DUPLICATE_LEASE_NOT_DENIED")
    assert len(plan) == 10 and sum(v[0] == "HEAD" and v[3] == 0 for v in plan.values()) == 2
    assert sum(v[3] for v in plan.values()) <= TOTAL_CAP
    share = {"SECURITY_CODE": "603350", "SECUCODE": "603350.SH", "END_DATE": "2026-11-19", "TOTAL_SHARES": 1}
    encode = lambda row, n: json.dumps({"success": True, "result": {"pages": n, "data": [row]}})
    assert shares_identity(encode(share, 1)) and shares_identity(encode(share, 2)) is None
    row = {"SECURITY_CODE": "600475", "REPORTDATE": "2024-12-31", "NOTICE_DATE": "2025-06-01"}
    assert page_identity(encode(row, 2), "profit") and page_identity(encode(row, 3), "profit") is None
    assert page_identity(b'{"success":false,"code":9201}', "profit") is None
    assert page_identity(b"malformed", "profit") is None
    for refused in (lambda: shares_identity(encode(dict(share, END_DATE="2026-10-01"), 1)),
                    lambda: page_identity(encode(dict(row, CORRECTION_DATE="2026-01-01"), 2), "profit"),
                    lambda: page_identity(encode(dict(row, SECURITY_CODE="000000"), 3), "profit")):
        try:
            refused()
        except ScopeDenied:
            pass
        else:
            raise RuntimeError("SCOPE_CONTROL_DID_NOT_STOP")
    store("READY.json", {"binding": binding, "contract": contract, "receipt": receipt, "fixtureOnly": True,
                         "controls": ["private_tls", "dest_denied", "redirect_unfollowed", "kernel_child_denied",
                                      "kernel_socket_denied", "exclusive_lease", "scope_and_budget"]})
    seal()


def main():
    mode, binding, contract, receipt = sys.argv[1:]
    log = Path("/proc/self/status").read_text()
    if "NoNewPrivs:\t1" not in log or "CapEff:\t0000000000000000" not in log or not WORK.is_mount():
        raise SystemExit("ISOLATION_REQUIRED")
    plan = wire()
    store("WIRE.json", {"binding": binding, "contract": contract, "receipt": receipt, "requests": plan})
    if mode == "fixture":
        fixture(plan, binding, contract, receipt)
    elif mode == "live":
        live(plan)
    else:
        raise SystemExit("FIXED_MODE_REQUIRED")


if __name__ == "__main__":
    main()
