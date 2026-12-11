"""State root: single writer lease, content addressed raw store, attempt log,
checkpoints, breakers and the cumulative budget.

Contract 1365 v1.1 sections 5 and F4: one state root has one writer, an
execution lease is atomic, a crashed or unknown holder is never silently
deleted, the raw blob is immutable, derived revisions are append only, a
failed prefix is never a complete cache entry, and unsettled work keeps its
budget consumed.
"""
import datetime
import errno
import fcntl
import json
import os
import socket
import time
import uuid

from .canonical import canonical_bytes, loads_strict, sha256_hex
from .errors import AlreadyRunning, BoundaryViolation, CleanupUnverified

RAW_STORE = 'raw'
RAW_INDEX = 'raw/index.jsonl'
ATTEMPTS = 'attempts.jsonl'
CHECKPOINTS = 'checkpoints'
NORMALIZED = 'normalized'
BREAKERS = 'breakers.json'
BUDGET = 'budget.json'
ROOT = 'root.json'
LEASE = 'lease'
LEASE_HOLDER = 'holder.json'
APPEND_LOCK = 'append.lock'
QUARANTINE = 'quarantine.jsonl'
LEASE_HOLDER_WAIT_SECONDS = 2.0
LEASE_HOLDER_POLL_SECONDS = 0.05


def _now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def _atomic_write(path, data):
    directory = os.path.dirname(path)
    os.makedirs(directory, exist_ok=True)
    tmp = path + '.tmp-' + uuid.uuid4().hex
    with open(tmp, 'wb') as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(tmp, path)


def _append_line(path, record):
    directory = os.path.dirname(path)
    os.makedirs(directory, exist_ok=True)
    payload = canonical_bytes(record) + b'\n'
    lock_path = os.path.join(directory, APPEND_LOCK)
    with open(lock_path, 'a+b') as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        try:
            with open(path, 'ab') as handle:
                handle.write(payload)
                handle.flush()
                os.fsync(handle.fileno())
        finally:
            fcntl.flock(lock.fileno(), fcntl.LOCK_UN)


def _read_json(path, default=None):
    if not os.path.isfile(path):
        return default
    with open(path, 'rb') as handle:
        raw = handle.read()
    if not raw.strip():
        return default
    return loads_strict(raw.decode('utf-8'))


class Lease:
    def __init__(self, store, holder):
        self.store = store
        self.holder = holder
        self.released = False

    def assert_current(self):
        current = _read_json(os.path.join(self.store.path, LEASE, LEASE_HOLDER))
        if self.released or not current or current.get('leaseId') != self.holder.get('leaseId'):
            raise AlreadyRunning('execution_lease_lost')

    def release(self):
        if self.released:
            return
        holder_path = os.path.join(self.store.path, LEASE, LEASE_HOLDER)
        try:
            with open(holder_path, 'rb') as handle:
                current = loads_strict(handle.read().decode('utf-8'))
        except Exception:
            current = None
        if current and current.get('leaseId') == self.holder.get('leaseId'):
            try:
                os.remove(holder_path)
            except OSError:
                pass
            try:
                os.rmdir(os.path.join(self.store.path, LEASE))
            except OSError:
                pass
        self.released = True


class Store:
    def __init__(self, path, clock=None):
        self.path = os.path.abspath(path)
        self.clock = clock
        os.makedirs(self.path, exist_ok=True)
        for name in (RAW_STORE, CHECKPOINTS, NORMALIZED):
            os.makedirs(os.path.join(self.path, name), exist_ok=True)
        self.root = _read_json(os.path.join(self.path, ROOT))
        if self.root is None:
            # The state root is only created when a writer owns the root; the
            # creation itself is exclusive so that two writers can never write
            # two different identities.
            self.root = {'schema': 'fams.fact-source-node.state-root.v1',
                         'stateRootId': None, 'createdAt': None}
        self.state_root_id = self.root.get('stateRootId') or 'uninitialised'
        with open(self.path_for('initialisation.lock'), 'a+b') as init:
            fcntl.flock(init, fcntl.LOCK_EX)
            if not os.path.isfile(self.path_for(BUDGET)):
                self.set_budget({})

    def ensure_root(self):
        with open(self.path_for('initialisation.lock'), 'a+b') as init:
            fcntl.flock(init, fcntl.LOCK_EX)
            root = _read_json(self.path_for(ROOT))
            if root is None:
                root = {'schema': 'fams.fact-source-node.state-root.v1', 'stateRootId': str(uuid.uuid4()), 'createdAt': _now_iso()}
                _atomic_write(self.path_for(ROOT), canonical_bytes(root) + b'\n')
            self.root = root; self.state_root_id = root['stateRootId']
            return root

    # ---------------------------------------------------------------- paths
    def path_for(self, *parts):
        return os.path.join(self.path, *parts)

    # --------------------------------------------------------------- budget
    def budget(self):
        data = _read_json(self.path_for(BUDGET)) or {}
        for key in ('httpConsumed', 'sdkConsumed', 'discoveryConsumed',
                    'attemptsPlanned', 'attemptsConsumed', 'attemptsReceived',
                    'attemptsValidated', 'attemptsSettled', 'attemptsFailed',
                    'cleanupUnverified', 'lastLedgerSequence'):
            data.setdefault(key, 0)
        return data

    def update_budget(self, **deltas):
        data = self.budget()
        for key, value in deltas.items():
            if key not in data:
                raise BoundaryViolation('unknown_budget_counter:' + key)
            data[key] = int(data[key]) + int(value)
        _atomic_write(self.path_for(BUDGET), canonical_bytes(data) + b'\n')
        return data

    def set_budget(self, values):
        data = self.budget()
        data.update(values)
        _atomic_write(self.path_for(BUDGET), canonical_bytes(data) + b'\n')
        return data

    # ----------------------------------------------------------------- lease
    def acquire_lease(self, request_id, kind='execution'):
        self.ensure_root()
        lease_path = self.path_for(LEASE)
        holder = {
            'leaseId': uuid.uuid4().hex,
            'kind': kind,
            'requestId': request_id,
            'pid': os.getpid(),
            'host': socket.gethostname(),
            'startedAt': _now_iso(),
            'stateRootId': self.state_root_id,
        }
        # The lease directory is created first and the holder record is written
        # into it afterwards.  A second writer that observes the directory
        # before the record exists waits briefly for the record; it never
        # deletes a lock it does not understand.
        deadline = time.monotonic() + LEASE_HOLDER_WAIT_SECONDS
        while True:
            try:
                os.mkdir(lease_path, 0o700)
                break
            except FileExistsError:
                try:
                    existing = _read_json(os.path.join(lease_path, LEASE_HOLDER))
                except Exception:
                    existing = None
                if existing is not None:
                    raise AlreadyRunning('execution_lease_held', existing)
                if time.monotonic() >= deadline:
                    raise CleanupUnverified('lease_holder_unknown')
                time.sleep(LEASE_HOLDER_POLL_SECONDS)
        _atomic_write(os.path.join(lease_path, LEASE_HOLDER), canonical_bytes(holder) + b'\n')
        self.active_lease = Lease(self, holder)
        return self.active_lease

    def lease_holder(self):
        return _read_json(os.path.join(self.path_for(LEASE), LEASE_HOLDER))

    def holder_is_provably_dead(self, holder):
        """Only a positively dead holder may be reclaimed, and only with an
        explicit recovery request.  Unknown holders are refused."""
        if not holder:
            return False, 'holder_unknown'
        pid = holder.get('pid')
        if not isinstance(pid, int) or pid <= 0:
            return False, 'holder_pid_unknown'
        if pid == os.getpid():
            return False, 'holder_is_self'
        try:
            os.kill(pid, 0)
        except OSError as exc:
            if exc.errno == errno.ESRCH:
                return True, 'holder_process_gone'
            return False, 'holder_state_unknown:' + str(exc.errno)
        return False, 'holder_alive'

    # ------------------------------------------------------------------ raw
    def raw_path(self, digest):
        return self.path_for(RAW_STORE, digest[:2], digest + '.blob')

    def has_raw(self, digest):
        return os.path.isfile(self.raw_path(digest))

    def put_raw(self, data, complete=True, meta=None):
        """Store an immutable blob.  A failed prefix is stored under a separate
        name and is never a complete cache entry."""
        digest = sha256_hex(data)
        if complete:
            target = self.raw_path(digest)
            if not os.path.isfile(target):
                os.makedirs(os.path.dirname(target), exist_ok=True)
                tmp = target + '.tmp-' + uuid.uuid4().hex
                with open(tmp, 'wb') as handle:
                    handle.write(data)
                    handle.flush()
                    os.fsync(handle.fileno())
                os.replace(tmp, target)
        else:
            target = self.path_for(RAW_STORE, 'failed-prefix', digest + '.prefix')
            if not os.path.isfile(target):
                os.makedirs(os.path.dirname(target), exist_ok=True)
                with open(target, 'wb') as handle:
                    handle.write(data)
                    handle.flush()
                    os.fsync(handle.fileno())
        record = {'sha256': digest, 'bytes': len(data), 'complete': bool(complete),
                  'storedAt': _now_iso(),
                  'storedAtEpoch': int(self.clock.now()) if self.clock else int(time.time())}
        record.update(meta or {})
        _append_line(self.path_for(RAW_INDEX), record)
        return record

    def raw_record(self, digest):
        path = self.path_for(RAW_INDEX)
        if not os.path.isfile(path):
            return None
        found = None
        with open(path, 'rb') as handle:
            for line in handle:
                line = line.strip()
                if not line:
                    continue
                item = loads_strict(line.decode('utf-8'))
                if item.get('sha256') == digest:
                    found = item
        return found

    def quarantine_blob(self, digest, actual_digest, role=None):
        """Mark a stored blob as unusable; it is never served again."""
        path = self.raw_path(digest)
        try:
            os.remove(path)
        except OSError:
            pass
        record = {'sha256': digest, 'actualSha256': actual_digest,
                  'quarantinedAt': _now_iso(), 'role': role,
                  'reason': 'the_stored_blob_does_not_match_its_admitted_hash'}
        _append_line(self.path_for(QUARANTINE), record)
        return record

    def quarantined(self):
        path = self.path_for(QUARANTINE)
        if not os.path.isfile(path):
            return []
        out = []
        with open(path, 'rb') as handle:
            for line in handle:
                line = line.strip()
                if line:
                    out.append(loads_strict(line.decode('utf-8')))
        return out

    def read_raw(self, digest):
        with open(self.raw_path(digest), 'rb') as handle:
            return handle.read()

    # -------------------------------------------------------------- attempts
    def append_attempt(self, record):
        """Append an attempt and move the budget with it.

        The budget must never be a row of zeros while attempts were really
        made, so every appended attempt moves the counters that describe it.
        """
        _append_line(self.path_for(ATTEMPTS), record)
        counters = {'attemptsPlanned': 0, 'attemptsConsumed': 0,
                    'attemptsReceived': 0, 'attemptsValidated': 0,
                    'attemptsSettled': 0, 'attemptsFailed': 0}
        if record.get('planned'):
            counters['attemptsPlanned'] = 1
        if record.get('consumed'):
            counters['attemptsConsumed'] = 1
        if record.get('received'):
            counters['attemptsReceived'] = 1
        if record.get('validated'):
            counters['attemptsValidated'] = 1
        if record.get('settled'):
            counters['attemptsSettled'] = 1
        if record.get('outcome') == 'failed' or record.get('failed'):
            counters['attemptsFailed'] = 1
        counted = {key: value for key, value in counters.items() if value}
        if counted:
            self.update_budget(**counted)
        # The transport counters are recorded, but the budget is moved by the
        # component that actually spends it: a synthetic counter is not a
        # number and a send that was already debited must not be debited twice.
        return record

    def attempts(self):
        path = self.path_for(ATTEMPTS)
        if not os.path.isfile(path):
            return []
        out = []
        with open(path, 'rb') as handle:
            for line in handle:
                line = line.strip()
                if line:
                    out.append(loads_strict(line.decode('utf-8')))
        return out

    # ----------------------------------------------------------- checkpoints
    def write_checkpoint(self, checkpoint):
        active = getattr(self, 'active_lease', None)
        if active: active.assert_current()
        checkpoint = dict(checkpoint)
        root_id = self.ensure_root()['stateRootId']
        if checkpoint.get('stateRootId') not in (None, root_id):
            raise BoundaryViolation('checkpoint_state_root_mismatch')
        checkpoint['stateRootId'] = root_id
        digest = sha256_hex(canonical_bytes(checkpoint))
        checkpoint = dict(checkpoint)
        checkpoint['checkpointHash'] = digest
        target = self.path_for(CHECKPOINTS, digest + '.json')
        _atomic_write(target, canonical_bytes(checkpoint) + b'\n')
        return checkpoint

    def checkpoints(self):
        directory = self.path_for(CHECKPOINTS)
        out = []
        if not os.path.isdir(directory):
            return out
        for name in sorted(os.listdir(directory)):
            if not name.endswith('.json'):
                continue
            item = _read_json(os.path.join(directory, name))
            if item:
                out.append(item)
        return out

    def latest_checkpoint(self, request_id=None):
        candidates = self.checkpoints()
        if request_id is not None:
            candidates = [c for c in candidates if c.get('requestId') == request_id]
        if not candidates:
            return None
        return sorted(candidates, key=lambda c: (c.get('generation', 0), c.get('checkpointHash', '')))[-1]

    def find_checkpoint(self, request_id, source_hash, parser_version,
                        plan_id=None, authority_hash=None):
        """The latest settled checkpoint for exactly this request and identity.

        A cursor that belongs to a different blob, a different parser version,
        a different plan or a different authority is never reused, and only the
        newest generation of the intact chain is returned.
        """
        candidates = []
        for candidate in self.checkpoints():
            unsigned = {k:v for k,v in candidate.items() if k != 'checkpointHash'}
            if candidate.get('checkpointHash') != sha256_hex(canonical_bytes(unsigned)) or candidate.get('stateRootId') != self.state_root_id:
                continue
            pages = candidate.get('pageText') or {}
            hashes = candidate.get('pageTextSha256') or {}
            if any(hashes.get(str(k)) != sha256_hex(v.encode('utf-8')) for k,v in pages.items()):
                continue
            if candidate.get('requestId') != request_id:
                continue
            if candidate.get('sourceHash') != source_hash:
                continue
            if candidate.get('parserVersion') != parser_version:
                continue
            # the plan and the authority are always compared: a cursor of
            # another plan or another authority is never reused
            if candidate.get('planId') != plan_id:
                continue
            if candidate.get('authorityHash') != authority_hash:
                continue
            if not candidate.get('settlement', {}).get('settled'):
                continue
            candidates.append(candidate)
        if not candidates:
            return None
        candidates.sort(key=lambda item: int(item.get('generation', 0)))
        chain = self.verify_checkpoint_chain(candidates)
        if chain is None:
            return None
        return chain[-1]

    def verify_checkpoint_chain(self, ordered):
        """Return the ordered checkpoints when the chain is intact, else None."""
        for index, item in enumerate(ordered):
            if index == 0:
                if int(item.get('generation', -1)) != 0:
                    return None
                if item.get('previousCheckpointHash') not in (None, ''):
                    return None
                continue
            previous = ordered[index - 1]
            if item.get('previousCheckpointHash') != previous.get('checkpointHash'):
                return None
            if int(item.get('generation', 0)) != int(previous.get('generation', 0)) + 1:
                return None
        return ordered

    # ------------------------------------------------------------- breakers
    def breakers(self):
        return _read_json(self.path_for(BREAKERS)) or {}

    def set_breaker(self, provider_id, state):
        data = self.breakers()
        data[provider_id] = state
        _atomic_write(self.path_for(BREAKERS), canonical_bytes(data) + b'\n')
        return data

    # ------------------------------------------------------------ normalized
    def normalized_path(self, key):
        return self.path_for(NORMALIZED, key + '.json')

    def put_normalized(self, key, payload):
        active = getattr(self, 'active_lease', None)
        if active: active.assert_current()
        value = {'payload': payload, 'sha256': sha256_hex(canonical_bytes(payload))}
        _atomic_write(self.normalized_path(key), canonical_bytes(value) + b'\n')
        return key

    def get_normalized(self, key):
        value = _read_json(self.normalized_path(key))
        if not isinstance(value, dict) or 'payload' not in value or value.get('sha256') != sha256_hex(canonical_bytes(value['payload'])):
            return None
        return value['payload']

    def normalized_keys(self):
        directory = self.path_for(NORMALIZED)
        if not os.path.isdir(directory):
            return []
        return sorted(n[:-5] for n in os.listdir(directory) if n.endswith('.json'))
