#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
exec flock .serial unshare -Urn env -i PATH=/usr/bin:/bin HOME="$PWD/ui6" TMPDIR="$PWD/ui6" GOMAXPROCS=2 \
  PLAYWRIGHT_MODULE="${PLAYWRIGHT_MODULE:-$HOME/.npm/_npx/9833c18b2d85bc59/node_modules/playwright}" \
  ARCHIFY_CHROME="${ARCHIFY_CHROME:-$HOME/.cache/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-linux64/chrome-headless-shell}" \
  timeout 240 node --max-old-space-size=2304 ui6/run.mjs "$@"
