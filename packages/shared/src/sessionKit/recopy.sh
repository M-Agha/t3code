#!/bin/sh
# Fork-only: refresh reply.ts and judge.ts from session-kit (FORK.md, "Shared logic with session-kit").
# Run from the repo root: sh packages/shared/src/sessionKit/recopy.sh <dotfiles checkout>
# Rewrites line 1's `main <commit> (blob <id>)` and everything below the marker. Every check runs before
# anything is written, both copies are built aside and moved in only when both are ready, and a copy that
# would come out byte-identical is left untouched.
set -eu

d=${1:?usage: sh $0 <dotfiles checkout>}
h=.claude/mods/session-kit/hooks
c=packages/shared/src/sessionKit
marker='// ---- verbatim copy below ----'

die() {
  echo "recopy: $*" >&2
  exit 1
}

test -d "$d" || die "$d is not a directory"
# --show-prefix is empty only at a checkout's top level: a folder inside some other repo is refused too.
prefix=$(git -C "$d" rev-parse --show-prefix) || die "$d is not a git checkout"
test -z "$prefix" || die "$d is not the top of a git checkout"

for n in reply judge; do
  f=$c/$n.ts
  test -f "$d/$h/$n.ts" || die "$d/$h/$n.ts does not exist"
  git -C "$d" diff --quiet HEAD -- "$h/$n.ts" || die "$d/$h/$n.ts has uncommitted changes"
  test -f "$f" || die "$f does not exist (run from the repo root)"
  grep -qxF "$marker" "$f" || die "$f has no \"$marker\" line"
  old=$(sed -n '1s/.* main \([0-9a-f]*\) (blob [0-9a-f]*).*/\1/p' "$f")
  test -n "$old" || die "$f's line 1 has no \"main <commit> (blob <id>)\""
  # A checkout that does not contain the copy's commit is behind it (or never fetched it): recopying from it
  # would quietly downgrade the copy.
  git -C "$d" merge-base --is-ancestor "$old" HEAD 2>/dev/null ||
    die "$d does not contain $old, the commit $f was copied from: pull it first"
done

trap 'rm -f "$c/reply.ts.new" "$c/judge.ts.new"' EXIT
trap 'exit 1' HUP INT TERM

for n in reply judge; do
  f=$c/$n.ts
  # The commit that last changed the source, not HEAD, so an unchanged source stamps the same commit again.
  commit=$(git -C "$d" log -1 --format=%h --abbrev=8 -- "$h/$n.ts")
  test -n "$commit" || die "$d/$h/$n.ts is not committed"
  blob=$(git -C "$d" hash-object -- "$h/$n.ts")
  at=$(grep -nxF -m1 "$marker" "$f" | cut -d: -f1)
  {
    sed -n "1s/ main [0-9a-f]* (blob [0-9a-f]*)/ main $commit (blob $blob)/p" "$f"
    sed -n "2,${at}p" "$f"
    cat "$d/$h/$n.ts"
  } >"$f.new"
done

for n in reply judge; do
  f=$c/$n.ts
  if cmp -s "$f.new" "$f"; then
    rm "$f.new"
  else
    mv "$f.new" "$f"
    echo "recopy: updated $f"
  fi
done
