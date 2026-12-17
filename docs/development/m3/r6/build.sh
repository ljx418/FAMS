#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
base=$PWD
exec 9>.serial
flock 9
[[ ! -e build.ready && ! -e build.next ]]
(cd N/backend && sha256sum --check --strict --quiet "$base/legacy.sha256")
(cd N/backend && sha256sum --check --strict --quiet "$base/research.sha256")
bash isolate6.sh --build
while read -r expected name; do
  path=${name#dist/}
  if [[ ! -f build.next/$path ]]; then
    mkdir -p "build.next/$(dirname "$path")"
    cp "N/backend/$name" "build.next/$path"
  fi
done < research.sha256
for entry in index db/taskRecoveryMode services/review/positionEvidenceWorker normalServer mcp/stdio; do
  test -s "build.next/$entry.js"
done
while read -r expected name; do
  path=${name#dist/}
  test ! -e "build.next/$path"
  mkdir -p "build.next/$(dirname "$path")"
  cp "N/backend/$name" "build.next/$path"
done < legacy.sha256
[[ ! -e build.refused ]]
mv -T build.next build.ready
trap 'mv -T build.ready build.refused' ERR
node audit.mjs --surface
bash isolate6.sh node --input-type=module -e '
  for (const file of process.argv.slice(1))
    await import("./"+file)
' $(cut -c67- legacy.sha256)
(cd build.ready && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum) > compiled.sha256
trap - ERR
