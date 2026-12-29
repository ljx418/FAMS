#!/bin/bash
# Called only in a fresh private PID/mount namespace after CAP185 installation.
set -euo pipefail
trap 'echo "MATRIX_ABORT ${num:-unknown} line $LINENO" >&2' ERR
r=$1 base=$2 runner=$3 d=$4 num=$5 test=$6 kind=$7 expected=$8 pre=$9 post=${10} revision=${11}
[[ $$ == 1 && $r == /tmp/root && $(stat -f -c %T "$r") == tmpfs ]]
[[ $test =~ ^[a-zA-Z0-9_.-]+\.test\.(ts|mjs)$ && $num =~ ^[0-9]{3}$ && $expected =~ ^[1-9][0-9]*$ ]]
[[ ! -e $r/mnt && ! -e $r/home && ! -e $r/work/C/test.db && ! -e $r/work/candidate/test.db ]]
[[ $(cut -d: -f1 /proc/net/dev | tail -n +3 | tr -d '[:space:]') == lo ]]
mount -t proc proc "$r/proc"
cell=/tmp/installed-case
mount -t tmpfs -o size=256m,nosuid,nodev,mode=0700 tmpfs "$cell"
# All writable parents must be private, including /work/candidate for the
# decision fixtures. A private mount namespace alone does not isolate files.
mkdir -p "$cell"/{tmp,work/C,work/candidate/backend,work/candidate/scripts}
mount --bind "$cell/tmp" "$r/tmp"
for path in "$r/work/"* "$r/work/C/"*; do
  dir=${path#"$r/work/"}
  [[ $dir != C && $dir != candidate ]] || continue
  [[ -d $path && ! -L $path ]]
  mkdir "$cell/work/$dir"
  mount --rbind "$path" "$cell/work/$dir"
  mount -o remount,bind,ro,nosuid,nodev "$cell/work/$dir"
done
# Each service creates its audit tree at startup; never share it between cases.
for role in C N R; do
  mkdir "$cell/audit-$role"
  mount --bind "$cell/audit-$role" "$cell/work/$role/backend/data"
done
cp -a "$r/work/C/backend/tests" "$cell/tests"
mount --bind "$cell/tests" "$cell/work/C/backend/tests"
# Remove the inherited roots in this namespace. Overmounting /work alone
# leaves both dist rows visible to the original tests in /proc/self/mountinfo.
umount "$r/work/C/backend/dist"
umount "$r/work/N/backend/dist"
mount --rbind "$cell/work" "$r/work"
b="$r/work/C/backend"
# The source tree also has a controller-only target helper. The matrix needs
# the original installed/source isolation assertions, including mount origins.
helper="$b/tests/r6switchServer.ts"
[[ $(sha256sum "$helper" | cut -c1-64) == d89b27570f5626b6c8b02159d3749520136b79fec5bfbd6430ec7a05b1db6f0a ]]
cp "$base/C/backend/tests/r6switchServer.ts" "$helper"
[[ $(sha256sum "$helper" | cut -c1-64) == 252fb2c90ff44e662843dd4247239a4f0800bfa308af261a30e5a5bde7a0c94b ]]
# The four separate timing cases share the original test helper and run
# either the untouched 60-read suite or a pinned 300-read derivative.
if [[ $num =~ ^11[1-4]$ ]]; then
  while read -r hash name; do
    [[ $hash =~ ^[a-f0-9]{64}$ && $name =~ ^r6[a-zA-Z.]+\.ts$ ]]
    dest="$b/tests/$name"
    if [[ -f /tmp/perf-$name ]]; then
      [[ ! -e $dest && ! -L $dest ]]
      cp "/tmp/perf-$name" "$dest"
    fi
    [[ -f $dest && ! -L $dest && $(sha256sum "$dest" | cut -c1-64) == "$hash" ]]
  done </tmp/performance.inputs
fi
file="$b/tests/$test"
[[ -f $file && ! -L $file && $(stat -c %h "$file") = 1 ]]
digest() { sha256sum "$1" | cut -c 1-64; }
if [[ $pre != - ]]; then
  fixture="$(dirname "$runner")/k11hooks-13/$test"
  [[ $(digest "$file") == "$pre" && $(digest "$fixture") == "$post" ]]
  cp "$fixture" "$file"
  [[ $(digest "$file") == "$post" ]]
fi

# Pure validator fixture predates required purchases. No eligibility or channel is injected.
if [[ $num == 002 ]]; then
  [[ $test == m3r0-position.test.ts && $(digest "$file") == ea18ac52d02a973b74027cc35b0ada8f47c22ffcd23e5a5477831acf7fa951ff ]]
  node - "$file" <<'FIXTURE'
const fs = require('node:fs')
const f = process.argv[2]
const input = fs.readFileSync(f, 'utf8')
const result = input.replace('  const pp = {\n    stage, terminalWeights,', `  const pp = {
    purchases: [{ legId: 'leg', instrumentId: 'gold', bucket: 'gold', date: asOfDate,
      reviewBatchId: 'batch', fundingKey: 'funding', remainingNet: '200' }],
    stage, terminalWeights,`).replace('  assert.equal(check(valid), null)', `  assert.equal(check(valid), null)
  assert.equal(validateCurrentPpStage(ctx, { ...pp, purchases: [] }, new Date(valid), '10000'),
    'PP_STAGE_REVIEW_REQUIRED')`)
fs.writeFileSync(f, result)
FIXTURE
  [[ $(digest "$file") == 6bf504ab839781a3f480e79e077791238eccec23662813bd70c0c5f1c65dc705 ]]
fi

if [[ $revision != - ]]; then
  patch=/tmp/installed-fixtures.patch
  args=(--include="$test")
  if [[ $num == 103 || $num == 104 ]]; then
    [[ $(digest "$file") == 84c018a43ac6f69ae1df56b14ed355a286e0bcc86e3673d627c0f37659465abf ]]
  fi
  if [[ $num == 064 ]]; then
    [[ $(digest "$file") == ed200085655c2a5144fb812c3ed38b154e8fc6faf82f756574a072a01654cb5a ]]
  fi
  if [[ $num == 017 ]]; then
    [[ $(digest "$file") == 6b58d90c6b0d8ac380a9689cf1927914af3e9fb6ede35ca5ded23ec49661d690 ]]
  fi
  if [[ $num == 071 ]]; then
    retry="$b/src/services/review/alipayOneClickRetryFreshness.test.ts"
    [[ $(digest "$file") == d016f61b321f69f6d5bcd926e73d68d6c741dd40fab4254c85f445cedf0b4282 ]]
    [[ $(digest "$retry") == 849793fbf7369d57f382a88f48b581639b9f5f8838711236dd1b95c6697c5781 ]]
    cp "$retry" "$b/tests/linked071.ts"
    args+=(--include=linked071.ts)
  fi
  # Exact pre/post pins: the zero-context patch applies only to private tests.
  git -C "$b/tests" apply --unidiff-zero --whitespace=error "${args[@]}" "$patch"
  [[ $(digest "$file") == "$revision" ]]
  if [[ $num == 071 ]]; then
    [[ $(digest "$b/tests/linked071.ts") == 80d76477b5da90f408951100f9ab4ef248813c3931d3b03ef5b14bf703466e1b ]]
    [[ $expected == 21 ]]
    expected=23 # 21 contract cases and two explicit legacy refusals
  fi
fi

readonly_file() {
  [[ -f $1 && ! -L $1 && -f $2 && ! -L $2 ]]
  mount --bind "$1" "$2"
  mount -o remount,bind,ro,nosuid,nodev "$2"
  [[ $(digest "$1") == "$(digest "$2")" ]]
}
# Older rollback cases also assert the mount root, not just its read-only flag.
install_dist() {
  mkdir -p "$(dirname "$2")"
  cp -a "$1" "$2"
  umount "$3"
  mount --bind "$2" "$3"
  mount -o remount,bind,ro,nosuid,nodev "$3"
  node "$d/d47e-layer.mjs" "$3" "$4" >/dev/null
}
if [[ $kind != src-only ]]; then
  install_dist "$b/dist" "$cell/build.ready" "$b/dist" 490bb8d2df920a40ef31eb4a03091c264540ce6149dd097518ef090d02ab8928
fi
cdto=/work/C/backend
case $kind in
  rollback)
    install_dist "$r/work/R/backend/dist" "$cell/rollback/N/backend/dist" "$r/work/N/backend/dist" fbf9081f25d8a15a482e25a6c634e591225b345c1da4762be6a2fdb3402f39b5
    install -m 400 "$b/tests/r6rollbackControl.json" "$cell/control.json"
    touch "$r/work/control.json"
    readonly_file "$cell/control.json" "$r/work/control.json"
    export FAMS_TEST_ROLLBACK=1 ;;
  decision)
    mount --rbind "$b" "$r/work/candidate/backend"
    mount --bind "$base/C/scripts" "$r/work/candidate/scripts"
    mount -o remount,bind,ro "$r/work/candidate/scripts"
    export DATABASE_URL=file:/work/candidate/test.db FAMS_SQLITE_DATABASE_PATH=/work/candidate/test.db
    cdto=/work/candidate/backend ;;
  src-only)
    umount "$b/dist"
    mount --bind "$base/R5/backend/dist" "$b/dist"
    mount -o remount,bind,ro "$b/dist" ;;
  none|control)
    source_rel=services/trade-ledger/planExecutionService.ts
    [[ $(digest "$base/C/backend/src/$source_rel") == 8397eccfcb43658ef9d0820b3c5deba84270970775d7f1a00a8cea3541280dbe ]]
    readonly_file "$base/C/backend/src/$source_rel" "$b/src/$source_rel"
    dir="$base/build.ready"
    if [[ $kind == control ]]; then
      dir="$(dirname "$d")/control-dist"
      [[ $(digest "$dir/files.txt") == 2ae6514688d8ff00d3f849b53301547d95288968d5db9bdc061b411fbc12a12f ]]
      (cd "$dir" && sha256sum -c --quiet files.txt)
    fi
    for ext in js js.map d.ts d.ts.map; do
      rel="services/trade-ledger/planExecutionService.$ext"
      readonly_file "$dir/$rel" "$b/dist/$rel"
    done ;;
  primary|life) ;;
  *) exit 9 ;;
esac

for tree in C N; do
  awk -v p="$r/work/$tree/backend/dist" '$5==p { n++; if ($6 !~ /^ro,/) bad=1 } END { exit bad || n!=1 }' "$r/proc/self/mountinfo"
done
[[ ! -e $r/work/C/test.db && ! -e $r/work/candidate/test.db ]]
[[ $(digest "$b/tests/retire19/rows.json") == 19ca08abac7c800a66730974e7a19bcd6bd84174c8ea8445ba6b1a36111694e2 ]]
log="$cell/out.tap"
echo "MATRIX_START $num $kind $test $(digest "$file")"
rc=0
/usr/sbin/chroot "$r" /usr/bin/env -C "$cdto" node --import tsx --test "tests/$test" >"$log" 2>&1 || rc=$?
case "$num" in
  073|074) grep -F '"hotReadsPerTree":' "$log" || [[ $rc != 0 ]] ;;
  111|112|113|114) grep -F 'PERF6 ' "$log" || [[ $rc != 0 ]] ;;
esac
if [[ $rc != 0 ]] || ! awk -v n="$expected" '
  /^# (tests|pass|fail|skipped|todo|cancelled) / {
    if (++seen[$2] != 1 || NF != 3 || $3 !~ /^[0-9]+$/ || $3 != ($2 ~ /^(tests|pass)$/ ? n : 0)) bad = 1
  }
  /^not ok / { bad = 1 }
  END { exit bad || length(seen) != 6 }
' "$log"; then
  echo "MATRIX_FAILED $num rc=$rc $(digest "$log")"
  head -c 1536 "$log"
  tail -c 1536 "$log"
  if [[ $rc = 1 ]] && grep -q "^# tests $expected$" "$log" &&
     grep -q '^not ok ' "$log" && ! grep -Eqi 'ENOSPC|EMFILE|SIG(KILL|TERM)|out of memory|ETIMEDOUT|timed out' "$log"; then
    exit 42
  fi
  exit 9
fi
echo "MATRIX_DONE $num $expected $(digest "$log")"
