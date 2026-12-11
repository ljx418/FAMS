"""Fixed relay only. No arbitrary command, URL, symbol or receipt override."""
import json
from pathlib import Path
from source_authority import verify
from source_capture import capture_fixture, fixed_requests, write_once
from tls_transport import FixedTLS


def main():
    root = Path('/work')
    gate = Path('/repo/docs/audits/qqq-research/51_QUERY2_SOURCE_GATE.json')
    job_id = json.loads(gate.read_text())['jobId']
    verify('/repo', job_id, gate, root)  # Must precede FixedTLS construction/DNS.
    # An exact prepared root can consume egress once, including failed attempts.
    write_once(root / '.egress-consumed', job_id.encode())
    transport = FixedTLS()
    try:
        capture_fixture(root / 'capture', fixed_requests(), transport, synthetic=False)
    finally:
        write_once(root / 'transport-audit.json', json.dumps(transport.audit).encode())
    # Completion marker is emitted only after the exact live gate and actual transport.
    write_once(root / 'LIVE_CAPTURE_COMPLETED.json', json.dumps({
        'jobId': job_id, 'real_network': True, 'requests': transport.requests,
        'qualification': 'RAW_ONLY_PENDING_OFFLINE_VALIDATION'}).encode())


if __name__ == '__main__':
    main()
