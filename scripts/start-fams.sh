#!/usr/bin/env bash

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

fail() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 1
}

# Research and installed runtime sources intentionally differ. The desktop
# launcher uses the existing bundles, wrapper and Vite preview.
[[ -s "${PROJECT_ROOT}/backend/dist/index.js" ]] || fail "Installed backend bundle is missing. Restore an accepted release before starting FAMS."
[[ -s "${PROJECT_ROOT}/frontend/dist/index.html" ]] || fail "Installed frontend bundle is missing. Restore an accepted release before starting FAMS."
[[ -f "${SCRIPT_DIR}/fams-platform-backend.mjs" ]] || fail "Backend launch wrapper is missing."
[[ -f "${PROJECT_ROOT}/frontend/node_modules/vite/bin/vite.js" ]] || fail "Frontend dependencies are missing."
[[ -x /usr/bin/node && -x /usr/bin/flock ]] || fail "The existing WSL Node and flock tools are required."
export FAMS_CONTROLLER_PORT="${FAMS_CONTROLLER_PORT:-4011}"
exec /usr/bin/node "${SCRIPT_DIR}/fams-lifecycle-coordination.mjs" --desktop-start
