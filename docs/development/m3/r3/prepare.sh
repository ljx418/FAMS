#!/bin/bash
set -euo pipefail
umask 077
pkg=$(cd "$(dirname "$0")" && pwd)
work=$(bash "$pkg/../r2/prepare.sh" "${1:?backend directory}")
echo "$work"
cd "$work"
chmod 600 C/backend/tests/*
cp -r C R2
cp "$pkg/isolate.sh" .
cd C
git apply --check -p2 "$pkg/candidate.patch" "$pkg/tests.patch"
git apply -p2 "$pkg/candidate.patch" "$pkg/tests.patch"
sha256sum --check --strict --quiet "$pkg/outputs.sha256"
