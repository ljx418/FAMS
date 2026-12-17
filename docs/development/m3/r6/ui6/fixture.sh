#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
log=$(flock .serial bash isolate6.sh node --import tsx --test tests/r6ui-api.test.ts)
sample=$(printf '%s\n' "$log" | sed -n 's/^# R6UI_SYNTHETIC=//p')
[[ $sample =~ ^[A-Za-z0-9+/]+=*$ ]]
set -C
printf '%s\n' "$sample" > ui6/guard.deflate.b64
