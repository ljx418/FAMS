#!/usr/bin/env bash
# Root-admitted thin offline entry. Application services/databases are never used.
set -euo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
if [[ -f "$here/tools/launch_root_snapshot.py" ]]; then
  node_root=$here
elif [[ -f "$here/../backend/scripts/research/fact_source_node/tools/launch_root_snapshot.py" ]]; then
  node_root=$(cd -- "$here/../backend/scripts/research/fact_source_node" && pwd -P)
else
  echo 'node layout unavailable' >&2
  exit 2
fi
exec /usr/bin/python3 -I -B "$node_root/tools/launch_root_snapshot.py" "$@"
