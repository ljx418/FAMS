#!/usr/bin/env bash
set -euo pipefail
# Both profiles are fixed offline engineering mappings, not arbitrary command execution.
[[ $# == 3 ]] || exit 2
if [[ ( $3 == native-package || $3 == workflow-package ) && $2 != --sb-transition || $3 == preheat-package && $2 != --mainline-integration ]]; then exit 2; fi
case "$2" in
  --g1-readonly) exec bash "$(dirname -- "${BASH_SOURCE[0]}")/run-g1-isolated.sh" "$1" "$3" ;;
  --mainline-integration) exec bash "$(dirname -- "${BASH_SOURCE[0]}")/run-mainline-integration-isolated.sh" "$1" "$3" ;;
  --sb-transition)
    [[ $3 == native-build || $3 == native-package || $3 == workflow-freshness || $3 == workflow-package ]] || exit 2
    exec bash "$(dirname -- "${BASH_SOURCE[0]}")/run-sb-transition-isolated.sh" "$1" "$3" ;;
  *) exit 2 ;;
esac
