#!/usr/bin/env bash
# The test run of .github/workflows/fork-tests.yml:
#   ci-tests.sh <reports folder> [<package filter> [<argument for its test script>...]]
# With no filter it takes every package but t3 and @t3tools/web, four at a time, each one even after
# another fails: `vp run` over several stops at the first failure. It fails when a package failed, and
# when one reported no test file: `vp run` and --passWithNoTests both exit 0 for nothing at all.
# For each package it leaves what report.ts wrote, `<label>.json`, and its exit code, `<label>.exit`,
# which verify judges a run by (ci.ts). The reports folder must not exist yet: an older run's report
# would count as this one's.
set -uo pipefail

reports=${1:?usage: ci-tests.sh <reports folder> [<package filter> [<argument>...]]}
shift
mkdir "$reports" && reports=$(cd "$reports" && pwd) || exit 1
# Ours goes first (REPORTERS in suite.ts).
reporter=$(cd "$(dirname "$0")" && pwd)/report.ts

# The runner's trace writer can crash on surrogate pairs in test output (ci.yml's own filter).
ascii() { python3 -u -c 'import sys
for line in sys.stdin: sys.stdout.write(line.encode("ascii", "backslashreplace").decode("ascii"))'; }

test_package() { # <label> <filter> [<argument>...]
  local label=$1 filter=$2
  shift 2
  # Empty until it ends: a package that is cut short is no green one.
  : > "$reports/$label.exit"
  FORK_REPORT="$reports/$label.json" vp run --no-cache --fail-if-no-match --filter "$filter" test "$@" \
    "--reporter=$reporter" --reporter=default 2>&1
  echo $? > "$reports/$label.exit"
}

judge() { # <label>: a line for each reason this package fails the run
  local code files
  code=$(cat "$reports/$1.exit" 2>/dev/null)
  files=$(jq '.files | length' "$reports/$1.json" 2>/dev/null)
  [ "$code" = 0 ] || echo "$1: its test script exited ${code:-without a code}"
  [ "${files:-0}" -gt 0 ] || echo "$1: it reported no test file"
}

if [ $# -gt 0 ]; then
  label=$(printf '%s' "$1" | tr -c 'A-Za-z0-9.-' _)
  test_package "$label" "$@" | ascii
  bad=$(judge "$label")
else
  others=(--filter '!t3' --filter '!@t3tools/monorepo' --filter '!@t3tools/web')
  folders=$(vp run --dry-run --json "${others[@]}" test | jq -r '.plan | keys[] | sub("#test$"; "")') || folders=
  [ -n "$folders" ] || { echo "ci-tests: vp named no package with a test script" >&2; exit 1; }
  while read -r folder; do
    while [ "$(jobs -rp | wc -l)" -ge 4 ]; do wait -n; done
    label=${folder//\//_}
    (
      echo "started $folder"
      test_package "$label" "./$folder" > "$reports/$label.log" < /dev/null
      echo "ended $folder"
    ) &
  done <<< "$folders"
  wait
  while read -r folder; do
    label=${folder//\//_}
    echo "::group::$folder"
    ascii < "$reports/$label.log"
    echo "::endgroup::"
  done <<< "$folders"
  bad=$(while read -r folder; do judge "${folder//\//_}"; done <<< "$folders")
fi

[ -z "$bad" ] && exit 0
printf '\nFailed:\n%s\n' "$bad"
exit 1
