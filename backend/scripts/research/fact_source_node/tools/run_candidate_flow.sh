#!/bin/bash
# Host side bookkeeping: run the whole C0 candidate flow once.
#
#   1. rebuild the fixtures, the derived configuration and the test policies
#   2. the acceptance job: the four package results and the A to J matrix
#   3. the resume jobs: a stopped page cursor and its continuation
#   4. the concurrency job: two writers on one state root
#   5. the sealed package and the transfer manifest
#   6. the verification job: the K and L controls against the sealed package
#
# Usage: run_candidate_flow.sh RUN_TAG
set -uo pipefail
ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
cd "$ROOT"
TAG=${1:-run}
PREFIX=fact-source-node-20261121
JOBS="$HOME/.local/share/fams-research/jobs"
STAGING="$HOME/.local/share/fams-research/staging"

ACCEPT="$PREFIX-$TAG-accept"
RESUME_A="$PREFIX-$TAG-resume-a"
RESUME_B="$PREFIX-$TAG-resume-b"
CONC="$PREFIX-$TAG-conc"
VERIFY="$PREFIX-$TAG-verify"

for job in "$ACCEPT" "$RESUME_A" "$RESUME_B" "$CONC" "$VERIFY"; do
  if [[ -e "$JOBS/$job" || -e "$STAGING/$job" ]]; then
    echo "job id already used: $job" >&2
    exit 2
  fi
done

echo "== rebuild the configuration =="
python3 tools/build_testdata.py fixtures > /dev/null
python3 tools/build_config.py
python3 tools/build_testdata.py policies > /dev/null

echo "== acceptance job =="
bash research-fact-source-node-sandbox.sh "$ACCEPT" -- \
  /bin/bash /work/source/tools/run_acceptance_job.sh
ACCEPT_STATUS=$?

echo "== resume job a (one page) =="
FSNS_PDF_PAGE_LIMIT=1 bash research-fact-source-node-sandbox.sh "$RESUME_A" -- \
  /usr/bin/python3 -I -B /work/source/tools/slice.py document-initial resolve
RESUME_A_STATUS=$?

echo "== resume job b (fresh job, resumed) =="
FSNS_RESUME_FROM="$RESUME_A" bash research-fact-source-node-sandbox.sh "$RESUME_B" -- \
  /usr/bin/python3 -I -B /work/source/tools/slice.py document-initial resolve
RESUME_B_STATUS=$?

echo "== concurrency job =="
bash research-fact-source-node-sandbox.sh "$CONC" -- \
  /usr/bin/python3 -I -B /work/source/tests/concurrency_check.py
CONC_STATUS=$?

echo "== resume evidence =="
python3 tools/collect_resume_evidence.py "$JOBS/$RESUME_A" "$JOBS/$RESUME_B" \
  transfer/resume-evidence.json
RESUME_STATUS=$?

echo "== sealed package =="
rm -rf candidate-package transfer/transfer-manifest.json
mkdir -p transfer
python3 tools/package_candidate.py "$JOBS/$ACCEPT" candidate-package . \
  --extra-acceptance resume transfer/resume-evidence.json \
  --extra-acceptance concurrency "$JOBS/$CONC/out/concurrency.json"
PACKAGE_STATUS=$?

echo "== transfer manifest =="
python3 tools/build_transfer_manifest.py \
  --manifest fact_source_node/inputs/input-manifest.json \
  --out transfer/transfer-manifest.json --package candidate-package
TRANSFER_STATUS=$?

echo "== verification job =="
FSNS_INPUT_MANIFEST="$ROOT/transfer/transfer-manifest.json" \
  bash research-fact-source-node-sandbox.sh "$VERIFY" -- \
  /usr/bin/python3 -I -B /work/source/tests/verify_package_controls.py
VERIFY_STATUS=$?

echo
echo "accept=$ACCEPT_STATUS resume=$RESUME_STATUS concurrency=$CONC_STATUS" \
     "package=$PACKAGE_STATUS transfer=$TRANSFER_STATUS verify=$VERIFY_STATUS"
exit $((ACCEPT_STATUS | RESUME_STATUS | CONC_STATUS | PACKAGE_STATUS | \
          TRANSFER_STATUS | VERIFY_STATUS))
