# Git source snapshot execution

Date: 2026-12-12. Coordinator: L0.

## Completed

- Read the independent review and cross-checked its 1764-path manifest against the incident table: no intersection with the 25 unknown paths; all candidates existed and none was itself a symlink.
- Excluded three explicitly ignored local-only scripts rather than force-adding them:
  - `backend/scripts/run-alipay-ytd-threshold-sensitivity.ts`
  - `backend/scripts/verify-alipay-threshold-sensitivity.ts`
  - `frontend/scripts/verify-alipay-ytd-threshold-sensitivity-runtime.mjs`
- Added ignore patterns for `*.db.bak-*-journal` and `*.db.task-recovery`.
- Created an independent Git index at `.git/fams-source-sync-20261212.index`, based on the existing HEAD, and included only the remaining 1761 paths.
- Snapshot commit: `626454a3caef7b8533568e548856ee04d6c40cdd`.
- Tree: `d77ef6cec024f92446463613e7f2a94d9f4455d2`.
- Branch: `backup/reviewed-source-20261212`.
- Push to origin succeeded; independent `git ls-remote` returned the exact same commit.
- Main checkout HEAD remains `6c88b9a99083d0b93f03511631f8f92ffa77fc2d`; 26858 staged research additions remain local. No research payload, database or deletion was added to the snapshot commit.

## Failures and retained state

Normal path-limited staging/commit encountered repeated index locks held by actual repository `git status --porcelain=v2 --branch --untracked-files=all` processes. A Linux fd observation confirmed one holder had the repository index lock open while traversing research data. No holder was killed and no lock was removed.

One staging call partially staged eligible paths before rejecting the three ignored scripts. Those staged source changes remain in the main index alongside the original research additions. Subsequent normal commit failed on index contention; no normal-branch commit occurred. The separate-index snapshot avoids changing or resetting that staging state. The temporary index is retained for traceability; it is not a database copy.

## Limits

This is a reviewed current development-source snapshot, not an incident preimage, production release, complete repository synchronization or build acceptance. Product compilation and end-to-end verification were not run for this snapshot. The ignored local-only scripts remain absent from it even though package commands reference them. Additional documentation, local artifacts, existing deletions and the recovery candidate require their own scoped disposition. Do not deploy this branch merely because it is stored remotely.

The review report has inconsistent spelling of the remote in one table and calls its visibility public without an independent visibility receipt. The actual remote used and verified here is `https://github.com/ljx418/FAMS.git`; no repository visibility setting was changed.

## Documentation batch 2

- Independent review: task_63ac00829ba8, receipt msg_38ec10bdcb0a; 38 explicit paths, no research payloads or evidence archives.
- L0 redacted personal account residuals and allocation amounts in the checkpoint, PRD and coordinated plan, retaining original local-policy references and acceptance thresholds. Synthetic budgeting examples now use unrelated values. This does not change production facts or authorized budgets.
- After edits: 38 regular non-symlink files, 5,037,111 bytes; no ignored paths; targeted personal-value and credential checks found no residual hits. Overview generation check passed and its four tests passed. Frozen architecture base unchanged.
- Separate index: `.git/fams-docs-sync-20261212.index`. Main index untouched by this batch.
- Parent: `626454a3caef7b8533568e548856ee04d6c40cdd`.
- Commit: `55291ebcaab0935b6f05f47989de70f7fea4017f`.
- Tree: `1ffd6450179a320f972f31d4d6750762d2fccea8`.
- Exactly 38 additions; no deletions. Fast-forwarded the same `backup/reviewed-source-20261212` branch, pushed without force, and independently read the exact commit from origin.
- Main HEAD remains `6c88b9a99083d0b93f03511631f8f92ffa77fc2d`. Historical evidence links, three source-map references, external Archify dependency and local-only scripts remain documented gaps. This is not a complete mainline merge or production release.
- This execution receipt and subsequent status changes are later local documentation, not claimed to be included in that commit.
