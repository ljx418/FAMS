#!/bin/bash
# Private R6 candidate only. No service commands and no production database.
set -euo pipefail
umask 077
pkg=$(cd "$(dirname "$0")" && pwd)
backend=$(realpath "${1:?provide backend with matching offline dependencies}")
state=${FAMS_R2_STATE:-$HOME/.local/state/fams}
work=$(bash "$pkg/../r5/prepare.sh" "$backend")
echo "$work"
cd "$work"
cp -r C R5
cp "$backend/tsconfig.json" C/backend/
echo 'b9877005e44d6fa0faf530975903640faa234625888ccb7144856e3051fd6226  C/backend/tsconfig.json' | sha256sum -c --quiet --strict
mkdir -p C/scripts N/scripts N/backend/config/asset-strategies
m2=$state/m2-20261216/installed.tar.gz
[[ $(sha256sum "$m2" | cut -d' ' -f1) == 40380c569db66797f320526f03a8d6103ab89a33f01a16e761bdc407c009dc8b ]]
tar xzf "$m2" -C N scripts/fams-{lifecycle-coordination,task-recovery-marker,environment-boundary,service-controller,platform-backend,writer-admission-gate,writer-admission-closure}.mjs scripts/mainline-publication-safety.mjs scripts/fams-task-recovery-marker.ps1
cp N/scripts/* C/scripts/
cp R5/backend/config/asset-strategies/{arc1-frozen-calendar,arc1-frozen-universe,c4-forward-model-state,c4-overheat-only-stock-ablation,c4-signal-backfill-lock,cn-market-closures}.json N/backend/config/asset-strategies/
cp "$pkg"/{build.sh,isolate6.sh,legacy.sha256,research.sha256,audit.mjs} .
cp -r "$pkg/ui6" .
cd C
sha256sum --check --strict --quiet "$pkg/inputs.sha256"
git apply --check -p2 "$pkg"/*.patch
git apply -p2 "$pkg"/*.patch
sha256sum --check --strict --quiet "$pkg/outputs.sha256"
