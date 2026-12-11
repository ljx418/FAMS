"""238: one public notice page; do not resolve or fetch any parsed link."""
import array
from datetime import datetime, timezone
import hashlib
import http.client
from html.parser import HTMLParser
import ipaddress
import json
import os
from pathlib import Path
import re
import runpy
import signal
import socket
import ssl
import subprocess
import sys
from urllib.parse import unquote, urljoin, urlsplit

HOST = "www.capco.org.cn"
TARGET = "/pub/zgssgsxh/xhgg/hyfl/hyfljg/202509/20250930/j_2025093014371200017592143530187679.html"
URL = "https://" + HOST + TARGET
ATTACHMENT_HOSTS = {HOST, "capco.org.cn", "capcofile.oss-cn-beijing.aliyuncs.com"}
CAP = 256 * 1024
WORK = Path("/work")
TITLE = "2025年上半年上市公司行业分类结果"
GUARD = runpy.run_path("/repo/netguard.py")


def store(name, obj):
    with (WORK / name).open("x") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write("\n")
        f.flush()
        os.fsync(f.fileno())


class Notice(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.anchors, self.text, self.dates = [], [], []
        self.anchor = None
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        at = dict(attrs)
        if tag in ("script", "style"):
            self.skip += 1
        if self.skip:
            return
        if tag == "meta" and (at.get("name") or at.get("property") or "").lower() in {
            "pubdate", "publishdate", "publishdate_time", "article:published_time"
        }:
            self.dates.append(at.get("content") or "")
        if tag == "a" and at.get("href"):
            self.anchor = [at["href"], at.get("title") or "", at.get("download") or ""]
        if tag == "img" and self.anchor:
            self.anchor.extend((at.get("alt") or "", at.get("title") or ""))

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self.skip:
            self.skip -= 1
        if tag == "a" and self.anchor:
            self.anchors.append(self.anchor)
            self.anchor = None

    def handle_data(self, data):
        if self.skip:
            return
        self.text.append(data)
        if self.anchor:
            self.anchor.append(data)


def metadata(html):
    p = Notice()
    p.feed(html)
    full = " ".join(p.text)
    if TITLE not in re.sub(r"\s+", "", full):
        return {"result": "NOTICE_IDENTITY_UNPROVEN", "publicationDate": None, "officialAttachmentLinks": []}
    d = r"(20\d\d[-/]\d{2}[-/]\d{2})"
    dates = {s.replace("/", "-") for s in re.findall(r"(?:发布时间|发布日期)\s*[:：]?\s*" + d, full)}
    for t in p.dates:
        m = re.match(d, t.strip())
        if m:
            dates.add(m.group(1).replace("/", "-"))
    links = set()
    for href, *labels in p.anchors:
        u = urlsplit(urljoin(URL, href.strip()))
        context = re.sub(r"\s+", "", " ".join(labels) + " " + unquote(u.path))
        if (u.scheme == "https" and u.netloc in ATTACHMENT_HOSTS and not u.fragment and not u.query
                and u.path.lower().endswith(".pdf") and TITLE in context and "按股票代码排序" in context):
            links.add(u.geturl())
    day = next(iter(dates)) if dates == {"2025-09-30"} else None
    return {"result": "OFFICIAL_LINK_LOCATED" if day and len(links) == 1 else "NO_VERIFIED_OFFICIAL_LINK",
            "publicationDate": day, "officialAttachmentLinks": sorted(links) if day and len(links) == 1 else []}


def address(host, fixture):
    if fixture:
        if host != "localhost":
            raise ValueError("DESTINATION_DENIED")
        return socket.AF_INET, ("127.0.0.1", 8443)
    if host != HOST:
        raise ValueError("DESTINATION_DENIED")
    answers = socket.getaddrinfo(HOST, 443, type=socket.SOCK_STREAM)
    for _, _, _, _, sa in answers:
        ip = ipaddress.ip_address(sa[0])
        if not ip.is_global or ip.is_multicast or ip.is_reserved:
            raise ValueError("DESTINATION_DENIED")
    return answers[0][0], answers[0][4]


def wire(channel, host, fixture, label):
    ctx = ssl.create_default_context(cafile="/tmp/fixture.crt" if fixture else "/etc/ssl/certs/ca-certificates.crt")
    GUARD["lock_network"]()
    with GUARD["take_fd"](channel) as raw:
        raw.settimeout(18)
        if fixture:
            GUARD["blocked"](lambda: socket.socket())
            GUARD["blocked"](lambda: raw.connect(("127.0.0.2", 8443)))
            GUARD["blocked"](lambda: os.fork())
        with ctx.wrap_socket(raw, server_hostname=host) as secured:
            port = 8443 if fixture else 443
            conn = http.client.HTTPConnection(host, port)
            conn.sock = secured
            store(label + "-send-intent.json", {"method": "GET", "url": URL,
                                               "utc": datetime.now(timezone.utc).isoformat()})
            conn.request("GET", TARGET, headers={"Connection": "close", "Accept-Encoding": "identity"})
            response = conn.getresponse()
            info = {"status": response.status, "tls": secured.version(), "bodyBytes": 0, "pdfRequests": 0,
                    "publicationDate": None, "officialAttachmentLinks": []}
            if 300 <= response.status < 400:
                return {**info, "result": "REDIRECT_UNFOLLOWED"}
            if response.status != 200:
                return {**info, "result": "HTTP_NOT_OK"}
            if (response.getheader("Content-Encoding", "identity").lower() != "identity" or
                    response.headers.get_content_type() not in ("text/html", "application/xhtml+xml")):
                return {**info, "result": "NOT_PLAIN_HTML"}
            declared = response.length
            if declared is not None and not 0 <= declared <= CAP:
                return {**info, "result": "BODY_CAP_DECLARED"}
            try:
                data = response.read(CAP)
            except http.client.IncompleteRead as e:
                data = e.partial
            info.update(bodyBytes=len(data), htmlBytesSHA256=hashlib.sha256(data).hexdigest())
            if (declared is not None and len(data) != declared) or (declared is None and len(data) >= CAP):
                return {**info, "result": "BODY_TRUNCATED_OR_CAPPED"}
            try:
                page = data.decode(response.headers.get_content_charset() or "utf-8", errors="strict")
            except (LookupError, UnicodeError):
                return {**info, "result": "HTML_ENCODING_UNPROVEN"}
            return {**info, **metadata(page)}


def once(fixture, label):
    host = "localhost" if fixture else HOST
    store(label + "-lease.json", {"attempt": 1, "limitBytes": CAP, "fixture": fixture})
    parent, worker = socket.socketpair(socket.AF_UNIX, socket.SOCK_DGRAM)
    kid = os.fork()
    if kid == 0:
        signal.alarm(20)
        parent.close()
        try:
            store(label + "-result.json", wire(worker, host, fixture, label))
        except BaseException as exc:
            store(label + "-result.json", {"result": "TRANSPORT_OR_PARSE_FAILED", "errorType": type(exc).__name__,
                                           "pdfRequests": 0, "officialAttachmentLinks": []})
        os._exit(0)
    worker.close()
    try:
        def timeout(*_):
            raise TimeoutError
        signal.signal(signal.SIGALRM, timeout)
        signal.alarm(18)
        family, dest = address(host, fixture)
        with socket.socket(family, socket.SOCK_STREAM) as s:
            s.settimeout(18)
            s.connect(dest)
            parent.sendmsg([b"+"], [(socket.SOL_SOCKET, socket.SCM_RIGHTS, array.array("i", [s.fileno()]))])
    except (ValueError, OSError, LookupError) as e:
        store(label + "-dial-error.json", {"errorType": type(e).__name__, "reason": str(e)[:200]})
        parent.send(b"-")
    finally:
        signal.alarm(0)
        parent.close()
    os.waitpid(kid, 0)
    result = WORK / (label + "-result.json")
    if not result.exists():
        store(result.name, {"result": "DEADLINE_EXCEEDED", "pdfRequests": 0, "officialAttachmentLinks": []})
    return json.loads(result.read_bytes())


def fixture(binding):
    good = ("<title>" + TITLE + "</title><p>发布时间：2025-09-30</p>"
            '<a href="/upload/sample.pdf">' + TITLE + "（按股票代码排序）.pdf</a>").encode()
    assert metadata(good.decode())["result"] == "OFFICIAL_LINK_LOCATED"
    assert metadata(good.decode().replace("/upload", "https://outside.invalid"))["officialAttachmentLinks"] == []
    assert metadata(good.decode().replace("2025-09-30", "2026-09-30"))["publicationDate"] is None
    try:
        address("outside.invalid", True)
    except ValueError:
        pass
    else:
        raise AssertionError("open dial route")
    subprocess.run(["/usr/bin/openssl", "req", "-config", "/dev/null", "-x509", "-newkey", "rsa:2048", "-nodes",
                    "-keyout", "/tmp/fixture.key", "-out", "/tmp/fixture.crt", "-days", "2",
                    "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"], check=True, capture_output=True)
    peer = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    peer.load_cert_chain("/tmp/fixture.crt", "/tmp/fixture.key")
    responses = [
        b"HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: "+str(len(good)).encode()+b"\r\n\r\n"+good,
        b"HTTP/1.1 302 Found\r\nLocation: https://outside.invalid/news\r\nContent-Length: 0\r\n\r\n",
        b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 262145\r\n\r\n",
    ]
    listener = socket.socket()
    listener.bind(("127.0.0.1", 8443))
    listener.listen(1)
    server = os.fork()
    if server == 0:
        signal.alarm(15)
        for payload in responses:
            client, _ = listener.accept()
            with client, peer.wrap_socket(client, server_side=True) as tls:
                request = b""
                while b"\r\n\r\n" not in request:
                    q = tls.recv(2048)
                    if not q:
                        raise RuntimeError("test request truncated")
                    request += q
                assert request.startswith(f"GET {TARGET} HTTP/1.1\r\n".encode())
                tls.sendall(payload)
        os._exit(0)
    listener.close()
    for label, expected in (("html", "OFFICIAL_LINK_LOCATED"), ("redirect", "REDIRECT_UNFOLLOWED"),
                            ("cap", "BODY_CAP_DECLARED")):
        assert once(True, label)["result"] == expected
    assert os.waitpid(server, 0)[1] == 0
    (WORK / "READY").open("x").write(binding + "\n")


if __name__ == "__main__":
    mode, binding = sys.argv[1:]
    st = Path("/proc/self/status").read_text()
    if not WORK.is_mount() or "NoNewPrivs:\t1" not in st or "CapEff:\t0000000000000000" not in st:
        raise SystemExit("ISOLATION_REQUIRED")
    if mode == "fixture":
        fixture(binding)
    elif mode == "live":
        result = once(False, "notice")
        print(json.dumps(result, ensure_ascii=False))
    else:
        raise SystemExit("FIXED_MODE_REQUIRED")
