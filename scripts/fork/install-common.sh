# Fork-only (FORK.md, "The official app"). What install.sh, auto-install.sh and official.sh share, sourced
# by each: one lock, and the check that no install goes back to an older build. Written for
# /bin/bash 3.2.
apps_dir="${T3_FORK_APPLICATIONS_DIR:-/Applications}"

# The lock is for everything that installs on this Mac: a symlink naming its holder, "<pid> <when that
# process began>", made in one step, so it never exists without one. The start tells a holder that died
# from a process that got its pid since. A script the holder runs finds the holder's name in T3_FORK_LOCK
# and goes on under it. Two ceilings: two that find the same dead holder in the same instant could both
# take it, and a script of a checkout from before the start was in the name reads the whole name as a
# pid, takes a living holder for dead and runs beside it. That ends once every worktree is newer.

# The name is from before the Tundra rename (FORK.md, "Tundra branding"): a new one would hide an
# auto-install of an older checkout, still waiting, from one started after it.
lock="$HOME/Library/Logs/T3 Code (Fork)/auto-install.lock"
# Whether this process made the lock, and so removes it.
lock_mine=""

# In UTC and C, so a trip or a language does not change it.
began() { LC_ALL=C TZ=UTC ps -o lstart= -p "$1" 2>/dev/null | xargs || true; }
holder() { readlink "$lock" 2>/dev/null || true; }
# A lock of an older checkout names only the pid. A holder whose own process is gone still holds while a
# process of its group lives: what it started (official.sh, under a job that was killed) goes on under its
# name, and no other process gets the group's number meanwhile. Ceiling: the group is the holder's own only
# where launchd or a terminal started it; elsewhere the holder alone counts.
alive() { # <holder>
  local pid="${1%% *}" start
  [ -n "$pid" ] || return 1
  start="$(began "$pid")"
  if [ -n "$start" ]; then
    [ "$pid" = "$1" ] || [ "$start" = "${1#* }" ]
    return
  fi
  # Not -q: grep would leave at the first match, and under pipefail a ps that it cut short says "no".
  ps -A -o pgid= | grep -x " *$pid" >/dev/null
}
# Fails when another holds it.
take_lock() {
  local held name
  held="$(holder)"
  if [ -n "$held" ] && [ "$held" = "${T3_FORK_LOCK:-}" ] && alive "$held"; then return 0; fi
  ! alive "$held" || return 1
  if [ -n "$held" ]; then
    echo "Removing a lock left by pid ${held%% *}, which no longer runs."
    rm -f "$lock"
  fi
  mkdir -p "$(dirname "$lock")"
  name="$$ $(began $$)"
  ln -s "$name" "$lock" 2>/dev/null || return 1
  lock_mine=yes
  export T3_FORK_LOCK="$name"
}
drop_lock() { [ -z "$lock_mine" ] || rm -f "$lock"; }

# The number of the upstream Nightly a version is, or is a build of: 6872 in 0.1.19-nightly.20261227.6872
# and in 0.1.19-fork.20261227.6872.<build>. Nothing for any other.
nightly_number() {
  [[ $1 =~ ^[0-9]+\.[0-9]+\.[0-9]+-(nightly|fork)\.[0-9]+\.([0-9]+)(\.[0-9]+)?$ ]] || return 0
  echo $((10#${BASH_REMATCH[2]}))
}
# The build stamp of a fork version, its last number; nothing for upstream's own.
build_stamp() {
  [[ $1 =~ -fork\.[0-9]+\.[0-9]+\.([0-9]+)$ ]] || return 0
  echo $((10#${BASH_REMATCH[1]}))
}
# Whether <version> is of an older Nightly than <other>, which names one, or an older build of the same.
# The builds count only when both have a stamp: a fork build may replace upstream's own Nightly.
is_older() { # <version> <other>
  local new was
  new="$(nightly_number "$1")"
  was="$(nightly_number "$2")"
  [ "${new:-0}" -ge "$was" ] || return 0
  [ "$new" = "$was" ] || return 1
  new="$(build_stamp "$1")"
  was="$(build_stamp "$2")"
  [ -n "$new" ] && [ -n "$was" ] && [ "$new" -lt "$was" ]
}
# Why <version> must not go in, or nothing when it may: a server cannot read a database a newer one
# migrated, and two fork builds of one Nightly may differ in the fork's own migrations. Compared with the
# service and Tundra, whichever is here. One that names no Nightly refuses too, but a broken Tundra
# beside a service that does.
older_than_installed() { # <version>
  local was app state="$HOME/.t3/runtime/service-state.json" known=""
  if [ -e "$state" ]; then
    was="$(jq -r '.activeVersion // empty' "$state" 2>/dev/null || true)"
    if [ -z "$(nightly_number "$was")" ]; then
      echo "the background service's version (${was:-none read in $state}) names no upstream Nightly, so $1 may be older"
      return 0
    fi
    known=yes
    if is_older "$1" "$was"; then
      echo "$1 is older than the background service's $was, whose database it may not be able to read"
      return 0
    fi
  fi
  for app in "$apps_dir/Tundra.app" "$apps_dir/T3 Code (Fork).app"; do
    [ -d "$app" ] || continue
    was="$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist" 2>/dev/null)" || was="" # it says errors on stdout
    if [ -z "$(nightly_number "$was")" ]; then
      [ -z "$known" ] || continue
      echo "the version of $app (${was:-none read}) names no upstream Nightly, so $1 may be older"
      return 0
    fi
    if is_older "$1" "$was"; then
      echo "$1 is older than the $was in $app, whose database it may not be able to read"
      return 0
    fi
  done
}
