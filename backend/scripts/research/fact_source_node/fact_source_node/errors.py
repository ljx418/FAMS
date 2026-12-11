"""Typed errors for the fact source node.

Exit codes (contract 1365 v1.1 F1):
  0   success
  3   partial / conflicted / unavailable
  2   invalid argument, signature or boundary
  75  an execution lease is already held by another writer
  124 timeout
  cleanup_unverified is reported explicitly inside the result payload.
"""

EXIT_OK = 0
EXIT_INVALID = 2
EXIT_DEGRADED = 3
EXIT_ALREADY_RUNNING = 75
EXIT_TIMEOUT = 124

OUTCOME_OK = 'ok'
OUTCOME_PARTIAL = 'partial'
OUTCOME_CONFLICTED = 'conflicted'
OUTCOME_UNAVAILABLE = 'unavailable'
OUTCOME_ALREADY_RUNNING = 'already_running'
OUTCOME_INVALID = 'invalid'


class NodeError(Exception):
    """Base class carrying a machine readable reason code."""

    outcome = OUTCOME_INVALID
    exit_code = EXIT_INVALID

    def __init__(self, reason, detail=None):
        super().__init__(reason)
        self.reason = reason
        self.detail = detail

    def to_dict(self):
        out = {'reason': self.reason}
        if self.detail is not None:
            out['detail'] = self.detail
        return out


class InvalidRequest(NodeError):
    outcome = OUTCOME_INVALID
    exit_code = EXIT_INVALID


class BoundaryViolation(NodeError):
    """A path, symlink, hash, adapter or scope boundary was violated."""

    outcome = OUTCOME_INVALID
    exit_code = EXIT_INVALID


class AlreadyRunning(NodeError):
    outcome = OUTCOME_ALREADY_RUNNING
    exit_code = EXIT_ALREADY_RUNNING


class Unavailable(NodeError):
    outcome = OUTCOME_UNAVAILABLE
    exit_code = EXIT_DEGRADED


class PartialResult(NodeError):
    outcome = OUTCOME_PARTIAL
    exit_code = EXIT_DEGRADED


class Conflicted(NodeError):
    outcome = OUTCOME_CONFLICTED
    exit_code = EXIT_DEGRADED


class CleanupUnverified(NodeError):
    """The previous scope could not be proven inactive; the state stays unsettled."""

    outcome = OUTCOME_UNAVAILABLE
    exit_code = EXIT_DEGRADED
