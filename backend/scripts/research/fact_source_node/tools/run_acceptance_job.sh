#!/bin/bash
# Run the four package results and then the acceptance matrix in one job, so
# that the sealed package can be assembled from a single state root.
set -euo pipefail
mkdir -p /work/out
python3 -I -B /work/source/tools/run_pipeline.py > /work/out/pipeline.stdout.json
echo "pipeline done" >&2
python3 -I -B /work/source/tests/acceptance.py > /work/out/acceptance.stdout.json
echo "acceptance done" >&2
