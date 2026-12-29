# Fork-only (FORK.md, "The official app"). What install.sh, auto-install.sh and official.sh share, sourced
# by each: one lock, and the check that no install goes back in upstream's versions. Written for
# /bin/bash 3.2.
apps_dir="${T3_FORK_APPLICATIONS_DIR:-/Applications}"

# The lock is for everything that installs on this Mac: a symlink naming its holder, "<pid> <when that
# process began>", made in one step, so it never exists without one. The start tells a holder that died
# from a process that got its pid since. A script the holder runs finds the holder's name in T3_FORK_LOCK
# and goes on under it. Ceiling: two that find the same dead holder in the same instant could both take it.

# The name is from before the Tundra rename (FORK.md, "Tundra branding"): a new one would hide an
# auto-install of an older checkout, still waiting, from one started after it.
lock="$HOME/Library/Logs/T3 Code (Fork)/auto-install.lock"
# Whether this process made the lock, and so removes it.
lock_mine=""

# In UTC and C, so a trip or a language does not change it.
began() { LC_ALL=C TZ=UTC ps -o lstart= -p "$1" 2>/dev/null | xargs || true; }
holder() { readlink "$lock" 2>/dev/null || true; }
# A lock of an older checkout names only the pid.
alive() { # <holder>
  local pid="${1%% *}"
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && { [ "$pid" = "$1" ] || [ "$(began "$pid")" = "${1#* }" ]; }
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
# Why <version> must not go in, or nothing when it may: a server cannot read a database a newer one
# migrated. Compared with the service and Tundra, whichever is here. One that names no Nightly refuses
# too, but a broken Tundra beside a service that does.
older_than_installed() { # <version>
  local new was number app state="$HOME/.t3/runtime/service-state.json" known=""
  new="$(nightly_number "$1")"
  if [ -e "$state" ]; then
    was="$(jq -r '.activeVersion // empty' "$state" 2>/dev/null || true)"
    number="$(nightly_number "$was")"
    if [ -z "$number" ]; then
      echo "the background service's version (${was:-none read in $state}) names no upstream Nightly, so $1 may be older"
      return 0
    fi
    known=yes
    if [ "${new:-0}" -lt "$number" ]; then
      echo "$1 is of an older upstream Nightly than the background service's $was, whose database it could not read"
      return 0
    fi
  fi
  for app in "$apps_dir/Tundra.app" "$apps_dir/T3 Code (Fork).app"; do
    [ -d "$app" ] || continue
    was="$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist" 2>/dev/null)" || was="" # it says errors on stdout
    number="$(nightly_number "$was")"
    if [ -n "$number" ] && [ "${new:-0}" -lt "$number" ]; then
      echo "$1 is of an older upstream Nightly than the $was in $app, whose database it could not read"
      return 0
    elif [ -z "$number$known" ]; then
      echo "the version of $app (${was:-none read}) names no upstream Nightly, so $1 may be older"
      return 0
    fi
  done
}
