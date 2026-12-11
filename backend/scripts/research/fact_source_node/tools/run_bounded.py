#!/usr/bin/env python3
"""Host side bounded runner.

R1 correction M6: the runner really drains both streams.  It keeps the first
one mebibyte of each stream, counts every further byte as overflow, and keeps
reading so that no pipe can block and no disk can grow without bound.  The
reported retained bytes are the bytes that were actually kept.
"""
import argparse
import hashlib
import json
import os
import signal
import subprocess
import sys
import threading
import time

MAX_STREAM = 1024 * 1024


class BoundedDrain:
    """Keeps the head of a stream, counts the rest, never stops draining."""

    def __init__(self, stream, path, limit=MAX_STREAM):
        self.stream = stream
        self.path = path
        self.limit = limit
        self.total = 0
        self.kept = bytearray()
        self.overflow = 0
        self._handle = open(path, 'wb')

    def run(self):
        while True:
            chunk = self.stream.read(65536)
            if not chunk:
                break
            self.total += len(chunk)
            if len(self.kept) < self.limit:
                take = chunk[:self.limit - len(self.kept)]
                self.kept.extend(take)
                self._handle.write(take)
                self.overflow += len(chunk) - len(take)
            else:
                self.overflow += len(chunk)
        self._handle.close()

    def report(self):
        return {'totalBytes': self.total, 'retainedBytes': len(self.kept),
                'overflowBytes': self.overflow, 'truncated': self.overflow > 0}


def _hash(path):
    if not os.path.isfile(path):
        return None
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--outdir', required=True)
    parser.add_argument('--prefix', required=True)
    parser.add_argument('--stdin-file', default=None)
    parser.add_argument('--timeout', type=int, default=600)
    parser.add_argument('--label', default='')
    parser.add_argument('command', nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = args.command
    if command and command[0] == '--':
        command = command[1:]
    if not command:
        sys.stderr.write('no command given\n')
        return 2

    os.makedirs(args.outdir, exist_ok=True)
    stdout_path = os.path.join(args.outdir, args.prefix + '.stdout')
    stderr_path = os.path.join(args.outdir, args.prefix + '.stderr')
    stdin_handle = open(args.stdin_file, 'rb') if args.stdin_file else subprocess.DEVNULL

    started = time.time()
    process = subprocess.Popen(command, stdin=stdin_handle, stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, start_new_session=True)
    stdout_drain = BoundedDrain(process.stdout, stdout_path)
    stderr_drain = BoundedDrain(process.stderr, stderr_path)
    threads = [threading.Thread(target=stdout_drain.run),
               threading.Thread(target=stderr_drain.run)]
    for thread in threads:
        thread.daemon = True
        thread.start()

    timed_out = False
    terminated = False
    killed = False
    try:
        process.wait(timeout=args.timeout)
    except subprocess.TimeoutExpired:
        timed_out = True
        try:
            os.killpg(os.getpgid(process.pid), signal.SIGTERM)
            terminated = True
        except OSError:
            pass
        try:
            process.wait(timeout=2)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(os.getpgid(process.pid), signal.SIGKILL)
                killed = True
            except OSError:
                pass
            process.wait()
    for thread in threads:
        thread.join(timeout=30)

    exit_code = process.returncode
    if timed_out:
        exit_code = 124
    stdout_report = stdout_drain.report()
    stderr_report = stderr_drain.report()
    meta = {
        'label': args.label,
        'command': command,
        'exitCode': exit_code,
        'timedOut': timed_out,
        'terminated': terminated,
        'killed': killed,
        'startedAt': started,
        'durationSeconds': round(time.time() - started, 3),
        'stdoutBytes': stdout_report['totalBytes'],
        'stdoutRetainedBytes': stdout_report['retainedBytes'],
        'stdoutOverflowBytes': stdout_report['overflowBytes'],
        'stdoutTruncated': stdout_report['truncated'],
        'stderrBytes': stderr_report['totalBytes'],
        'stderrRetainedBytes': stderr_report['retainedBytes'],
        'stderrOverflowBytes': stderr_report['overflowBytes'],
        'stderrTruncated': stderr_report['truncated'],
        'stdoutSha256': _hash(stdout_path),
        'stderrSha256': _hash(stderr_path),
        'settled': not timed_out and all(not thread.is_alive() for thread in threads),
    }
    meta_path = os.path.join(args.outdir, args.prefix + '.meta.json')
    with open(meta_path, 'wb') as handle:
        handle.write(json.dumps(meta, indent=2, sort_keys=True).encode('utf-8') + b'\n')
    sys.stdout.write(json.dumps(meta, sort_keys=True) + '\n')
    return exit_code


if __name__ == '__main__':
    sys.exit(main())
