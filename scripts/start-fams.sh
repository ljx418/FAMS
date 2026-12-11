#!/usr/bin/env bash

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

fail() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 1
}

[[ ! -e "${PROJECT_ROOT}/.runtime/fams-legacy-production-retired" && ! -L "${PROJECT_ROOT}/.runtime/fams-legacy-production-retired" ]] || fail "This FAMS production entry has been retired."
case "${PROJECT_ROOT,,}" in
    /mnt/c/workspace/financial-asset-manager|*/financial-asset-manager/fams-production|*/financial-asset-manager/fams-production/*)
        [[ -f "${SCRIPT_DIR}/fams-environment-boundary.mjs" && ! -L "${SCRIPT_DIR}/fams-environment-boundary.mjs" ]] || fail "FAMS production environment boundary is missing."
        for key in NODE_OPTIONS DOTENV_KEY DOTENV_CONFIG_PATH DOTENV_CONFIG_OVERRIDE; do
            [[ -z "${!key:-}" ]] || fail "FAMS production environment conflict: ${key}"
        done ;;
esac
if [[ -f "${SCRIPT_DIR}/fams-environment-boundary.mjs" ]]; then
    PROJECT_ROOT="$(/usr/bin/node "${SCRIPT_DIR}/fams-environment-boundary.mjs" --canonical-root "${PROJECT_ROOT}")" || fail "FAMS entry root identity could not be verified."
    SCRIPT_DIR="${PROJECT_ROOT}/scripts"
    /usr/bin/node "${SCRIPT_DIR}/fams-environment-boundary.mjs" --check-launch "${PROJECT_ROOT}" || fail "FAMS environment boundary refused startup."
fi

if [[ $# -eq 1 && $1 == --inspect-config ]]; then
    exec /usr/bin/node "${SCRIPT_DIR}/fams-platform-backend.mjs" --inspect-config
fi

# Research and installed runtime sources intentionally differ. The desktop
# launcher uses the existing bundles, wrapper and Vite preview.
[[ -s "${PROJECT_ROOT}/backend/dist/index.js" ]] || fail "Installed backend bundle is missing. Restore an accepted release before starting FAMS."
[[ -s "${PROJECT_ROOT}/frontend/dist/index.html" ]] || fail "Installed frontend bundle is missing. Restore an accepted release before starting FAMS."
[[ -f "${SCRIPT_DIR}/fams-platform-backend.mjs" ]] || fail "Backend launch wrapper is missing."
[[ -f "${PROJECT_ROOT}/frontend/node_modules/vite/bin/vite.js" ]] || fail "Frontend dependencies are missing."
[[ -x /usr/bin/node && -x /usr/bin/flock ]] || fail "The existing WSL Node and flock tools are required."
export FAMS_CONTROLLER_PORT="${FAMS_CONTROLLER_PORT:-4011}"
exec /usr/bin/node "${SCRIPT_DIR}/fams-lifecycle-coordination.mjs" --desktop-start
