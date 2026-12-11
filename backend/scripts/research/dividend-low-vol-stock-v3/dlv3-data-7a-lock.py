#!/usr/bin/env python3
"""DLV3-800 / Stage 7A — the inherited owner-lock proof for a child writer.

STAGE7A_R1_CORRECTIVE_PROMPT.md §2:

  "Implement an exclusive process-level acquisition owner lock using atomic
   create. It must bind campaign, Stage 7A, R1, root, PID/process identity and
   token. A second writer must fail nonzero with a stable guard. Child writers
   inherit and prove the token; they may not independently claim the root.
   Stale-lock recovery must be explicit and evidence-backed, never inferred
   from age alone."

A child acquisition process therefore NEVER claims the root. It only proves
that it continues under the lock its parent created:

  * the lock file exists;
  * the token the child inherited is EXACTLY the token of the on-disk lock;
  * the lock binds the same campaign, stage, attempt and the same absolute
    root the child was told to write.

A child that cannot prove the token exits NONZERO with the stable guard code
`STAGE7A_OWNER_LOCK_TOKEN_MISMATCH` (or `..._TOKEN_MISSING` /
`..._BINDING_MISMATCH`).
"""

from __future__ import annotations

import json
import os
import pathlib
import sys

TOKEN_ENV = "DLV3_STAGE7A_LOCK_TOKEN"
FILE_ENV = "DLV3_STAGE7A_LOCK_FILE"
CAMPAIGN_ENV = "DLV3_STAGE7A_CAMPAIGN_ID"
STAGE_ENV = "DLV3_STAGE7A_STAGE_ID"
ATTEMPT_ENV = "DLV3_STAGE7A_ATTEMPT"


class OwnerLockError(RuntimeError):
    """A stable refusal of the inherited owner lock."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(f"{code}: {message}")
        self.code = code


def prove_inherited_lock(root: pathlib.Path) -> dict:
    """Prove the inherited owner lock; raise `OwnerLockError` when it fails."""
    token = os.environ.get(TOKEN_ENV)
    lock_file = os.environ.get(FILE_ENV)
    if not token or not lock_file:
        raise OwnerLockError(
            "STAGE7A_OWNER_LOCK_TOKEN_MISSING",
            "a child writer may not claim the acquisition root; it must inherit the owner lock token",
        )
    lock_path = pathlib.Path(lock_file)
    if not lock_path.exists():
        raise OwnerLockError(
            "STAGE7A_OWNER_LOCK_TOKEN_MISSING",
            f"the inherited owner lock {lock_file} does not exist; the owner released it",
        )
    try:
        identity = json.loads(lock_path.read_text("utf-8"))
    except Exception as exc:  # noqa: BLE001
        raise OwnerLockError(
            "STAGE7A_OWNER_LOCK_IO",
            f"the inherited owner lock {lock_file} is unreadable: {exc}",
        ) from exc
    if identity.get("token") != token:
        raise OwnerLockError(
            "STAGE7A_OWNER_LOCK_TOKEN_MISMATCH",
            f"the inherited token does not match the token of the owner lock {lock_file}",
        )
    expected_root = str(pathlib.Path(root).resolve())
    if str(pathlib.Path(identity.get("root", "")).resolve()) != expected_root:
        raise OwnerLockError(
            "STAGE7A_OWNER_LOCK_BINDING_MISMATCH",
            f"the owner lock protects {identity.get('root')} but the child writes {expected_root}",
        )
    for name, env_name in (
        ("campaignId", CAMPAIGN_ENV),
        ("stageId", STAGE_ENV),
        ("attempt", ATTEMPT_ENV),
    ):
        expected = os.environ.get(env_name)
        if expected is not None and identity.get(name) != expected:
            raise OwnerLockError(
                "STAGE7A_OWNER_LOCK_BINDING_MISMATCH",
                f"the owner lock binds {name}={identity.get(name)!r} but the child runs {name}={expected!r}",
            )
    return identity


def require_inherited_lock(root: pathlib.Path) -> dict:
    """Prove the inherited lock or exit NONZERO with the stable guard."""
    try:
        return prove_inherited_lock(root)
    except OwnerLockError as exc:
        sys.stderr.write(f"{exc}\n")
        raise SystemExit(3) from exc
