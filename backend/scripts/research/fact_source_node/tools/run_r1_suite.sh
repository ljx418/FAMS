#!/bin/bash
# Run the whole R1 acceptance inside one sandbox job.
#
# The job reports every stage separately, so that one failure does not hide
# the others.  The Root counterexamples are the reference implementation of the
# nine high risk controls and are run against this source unchanged.
set -uo pipefail
mkdir -p /work/out
STATUS=0

echo "== the Root high risk counterexamples =="
python3 -I -B /work/source/tests/root_highrisk_controls_guarded.py \
  > /work/out/root-counterexamples.json 2> /work/out/root-counterexamples.stderr
ROOT_EXIT=$?
echo "root counterexamples exit=$ROOT_EXIT"
if [[ $ROOT_EXIT -ne 0 ]]; then STATUS=1; fi

echo "== the R1 controls of the nine findings =="
python3 -I -B /work/source/tests/r1_controls.py \
  > /work/out/r1-controls.stdout.json 2> /work/out/r1-controls.stderr
R1_EXIT=$?
echo "r1 controls exit=$R1_EXIT"
if [[ $R1_EXIT -ne 0 ]]; then STATUS=1; fi

echo "== the acceptance matrix =="
python3 -I -B /work/source/tests/acceptance.py \
  > /work/out/acceptance.stdout.json 2> /work/out/acceptance.stderr
MATRIX_EXIT=$?
echo "acceptance matrix exit=$MATRIX_EXIT"
if [[ $MATRIX_EXIT -ne 0 ]]; then STATUS=1; fi

echo "== the concurrency controls =="
python3 -I -B /work/source/tests/concurrency_check.py \
  > /work/out/concurrency.stdout.json 2> /work/out/concurrency.stderr
CONC_EXIT=$?
echo "concurrency exit=$CONC_EXIT"
if [[ $CONC_EXIT -ne 0 ]]; then STATUS=1; fi

echo "== the four package results =="
python3 -I -B /work/source/tools/run_pipeline.py \
  > /work/out/pipeline.stdout.json 2> /work/out/pipeline.stderr
PIPE_EXIT=$?
echo "pipeline exit=$PIPE_EXIT"
if [[ $PIPE_EXIT -ne 0 ]]; then STATUS=1; fi

echo "== the sealed package =="
python3 -I -B /work/source/tools/package_candidate.py /work /work/candidate-package-r1 /work/source \
  --extra-acceptance r1Controls /work/out/r1-controls.json \
  --extra-acceptance rootCounterexamples /work/out/root-counterexamples.json \
  > /work/out/package.stdout.json 2> /work/out/package.stderr
PACKAGE_EXIT=$?
echo "package exit=$PACKAGE_EXIT"
if [[ $PACKAGE_EXIT -ne 0 ]]; then STATUS=1; fi

echo "== the fixture external expectation =="
python3 -I -B /work/source/tools/build_expectation.py \
  --package /work/candidate-package-r1 --authority /work/anchor/authority.json \
  --inputs /work/admission/inputs-1366.json --out /work/expected-expectation.json \
  > /work/out/expectation.stdout.json 2> /work/out/expectation.stderr
EXPECT_EXIT=$?
echo "expectation exit=$EXPECT_EXIT"
if [[ $EXPECT_EXIT -ne 0 ]]; then STATUS=1; fi

echo "== the new process readback and the tamper controls =="
FSNS_PACKAGE=/work/candidate-package-r1 FSNS_EXPECTATION=/work/expected-expectation.json \
  python3 -I -B /work/source/tests/verify_package_controls.py \
  > /work/out/package-controls.stdout.json 2> /work/out/package-controls.stderr
READBACK_EXIT=$?
echo "readback exit=$READBACK_EXIT"
if [[ $READBACK_EXIT -ne 0 ]]; then STATUS=1; fi

echo "== the summary =="
python3 -I -B /work/source/tools/summarise_suite.py > /work/out/suite-summary.stdout.json \
  2> /work/out/suite-summary.stderr
SUMMARY_EXIT=$?
echo "summary exit=$SUMMARY_EXIT"
exit $((STATUS | SUMMARY_EXIT))
