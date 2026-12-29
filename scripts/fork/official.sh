#!/bin/bash
# Fork-only (FORK.md, "The official app"). Installs upstream's own signed desktop app with the fork's
# screens and server behind it. The three go in together or not at all: until the new server has
# answered, a failure, a signal or a kill leaves what was there before; after that the install is
# only ever finished.
#
# Usage: official.sh fetch <tag>                build.sh: upstream's Mac zip of that Nightly, checked,
#                                               into release/upstream with its sha256 beside it
#        official.sh prepare <version> [--job] [--switch]
#                                               everything that can be refused, with nothing stopped
#        official.sh install <version> [--prepared] [--role <r>]
#                                               every T3 app closed: stops the service and swaps
#        official.sh again <version>            the app once more from the same zip (--switch's proof)
#        official.sh repair                     undoes or finishes what a killed install left
#        official.sh start                      opens the app and says whether it shows our screens:
#                                               ours, theirs or unknown (exit 1 when it did not open)
#        official.sh switch-check               what Homebrew must let go of before the switch
#        official.sh by-hand [--version <v>] [--role <r>]
#                                               install.sh --official: all of it, then start
#        official.sh back | leave               the way back to Tundra (install.sh --back, --tundra)
#
# How a kill is survived: `run/` holds the old app, settings and names, each step is a rename, and
# `undo` and `forward` read only what is on disk, so either can be run again from the start.
# `run/answered` is the point between them.
# T3_FORK_APPLICATIONS_DIR (install.sh's), T3_FORK_TOOLS_DIR (below), T3_FORK_ANSWER_WAIT and
# T3_FORK_LOOK_WAIT are for official.test.ts. macOS only. Written for /bin/bash 3.2.
set -euo pipefail

self="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
repo="$(cd "$(dirname "$0")/../.." && pwd)"
t3_home="$HOME/.t3"
userdata="$t3_home/userdata"
db="$userdata/statev2.sqlite"
desktop_settings="$userdata/desktop-settings.json"
client_settings="$userdata/client-settings.json"
shim="$t3_home/bin/t3"
versions="$t3_home/runtime/versions"
service_state="$t3_home/runtime/service-state.json"
web="$t3_home/fork-web"
mode_file="$t3_home/workflows/desktop-app.mode"
work="$t3_home/fork-install"
run="$work/run"
staged="$work/staged"
apps_dir="${T3_FORK_APPLICATIONS_DIR:-/Applications}"
app_name="T3 Code (Nightly).app"
app="$apps_dir/$app_name"
tundra="$apps_dir/Tundra.app"
service_label="com.t3tools.t3code.service"
service_target="gui/$(id -u)/$service_label"
plist="$HOME/Library/LaunchAgents/$service_label.plist"
cask="t3-code@nightly"
# Upstream's own designated requirement, so an app signed by anyone else fails even with this
# identifier and team name in its certificate: the anchor and both marks are Apple's.
requirement='identifier "com.t3tools.t3code" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = "ARK85ZXQ4Z"'

# Why an install failed, for the job's result line; notes are what a good one has to say.
fail() {
  echo "official: $*" >&2
  [ ! -d "$work" ] || printf '%s\n' "$*" >"$work/why"
  exit 1
}
note() {
  echo "$*"
  printf '%s\n' "$*" >>"$work/notes"
}

# Every tool that changes or asks something outside this script's own folders is called by its bare
# name and found on PATH, here and nowhere else, so a test's stand-ins cannot be passed by: with
# T3_FORK_TOOLS_DIR set, one found anywhere else stops the script.
outside="brew codesign curl launchctl lsregister open pgrep spctl"
PATH="$PATH:/usr/libexec:/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support"
if [ -n "${T3_FORK_TOOLS_DIR:-}" ]; then
  for tool in $outside; do
    [ "$(command -v "$tool")" = "$T3_FORK_TOOLS_DIR/$tool" ] ||
      fail "$tool is not the stand-in in $T3_FORK_TOOLS_DIR; nothing was done."
  done
fi

# Runs a command for at most $1 seconds (macOS has no timeout(1)): exec keeps perl's alarm.
within() { perl -e 'alarm shift; exec @ARGV or exit 127' "$@"; }

# Removes <root>/<name>, one name in a folder that is really inside ~/.t3, and never a link's target.
remove_in() {
  local root="$1" name="$2" home real
  case "$name" in "" | . | .. | */*) fail "will not remove '$name' in $root." ;; esac
  [ -e "$root/$name" ] || [ -L "$root/$name" ] || return 0
  home="$(cd -P "$t3_home" && pwd)"
  real="$(cd -P "$root" && pwd)"
  case "$real/" in "$home"/*) ;; *) fail "will not remove $name in $real, which is outside $home." ;; esac
  rm -rf "${real:?}/${name:?}"
}
# Writes stdin to a file in one step, with the mode of the file it replaces.
write_file() {
  local file="$1" part="$1.fork-part"
  cat >"$part"
  if [ -e "$file" ]; then chmod "$(stat -f %Lp "$file")" "$part"; else chmod "${2:-600}" "$part"; fi
  mv -f "$part" "$file"
}

version_of() { PlistBuddy -c 'Print CFBundleShortVersionString' "$1/Contents/Info.plist" 2>/dev/null; }
active_version() { jq -r '.activeVersion // empty' "$service_state" 2>/dev/null || true; }
# The Nightly a fork version is a build of: 0.1.19-fork.20261227.6872.<build> is of
# 0.1.19-nightly.20261227.6872 (build.sh).
base_of() {
  [[ $1 =~ ^([0-9]+\.[0-9]+\.[0-9]+)-fork\.([0-9]+\.[0-9]+)\.[0-9]+$ ]] || fail "'$1' is not a fork version."
  echo "${BASH_REMATCH[1]}-nightly.${BASH_REMATCH[2]}"
}
official() { [ "$(cat "$mode_file" 2>/dev/null)" = official ]; }
service_loaded() { launchctl print "$service_target" >/dev/null 2>&1; }
# install.sh's pattern, so an app's helpers count too.
apps_running() { pgrep -f '\.app/Contents/MacOS/(T3 Code|Tundra)' >/dev/null; }

# --- the app -----------------------------------------------------------------------------------------

check_app() { # <app> <version>
  codesign --verify --deep --strict -R "=$requirement" "$1" >&2 ||
    fail "$1 is not signed by upstream (T3 Tools, ARK85ZXQ4Z), or was changed since."
  spctl -a -t exec "$1" >&2 || fail "macOS does not accept $1 as a notarized app."
  [ "$(version_of "$1")" = "$2" ] || fail "$1 is version $(version_of "$1"), not $2."
}
check_zip() { # <zip>
  [ -f "$1" ] && [ -f "$1.sha256" ] || fail "no checked $(basename "$1"): build with scripts/fork/build.sh --official."
  [ "$(shasum -a 256 "$1" | cut -d' ' -f1)" = "$(cat "$1.sha256")" ] ||
    fail "$(basename "$1") is not the file the build checked."
}
app_zip() { echo "$repo/release/upstream/T3-Code-$(base_of "$1")-arm64.zip"; }
# Unpacks the app beside where it goes, checks that copy, and keeps it under its final name only then.
stage_app() { # <zip> <version>
  if [ -e "$staged/$app_name" ]; then
    if (check_app "$staged/$app_name" "$2") 2>/dev/null; then return 0; fi
    rm -f "$work/why"
  fi
  remove_in "$work" staged
  remove_in "$work" staged.new
  mkdir -p "$work/staged.new"
  ditto -x -k "$1" "$work/staged.new"
  [ -d "$work/staged.new/$app_name" ] || fail "no $app_name in $(basename "$1")."
  check_app "$work/staged.new/$app_name" "$2"
  mv "$work/staged.new" "$staged"
}

fetch() { # <tag>
  local tag="$1" dir="$repo/release/upstream" version name release digest check
  version="${tag#v}"
  name="T3-Code-$version-arm64.zip"
  mkdir -p "$dir"
  if [ -f "$dir/$name" ] && [ -f "$dir/$name.sha256" ]; then
    check_zip "$dir/$name"
    echo "Upstream's $name is already here."
    return 0
  fi
  release="$(curl -fsSL --max-time 60 --retry 3 "https://api.github.com/repos/pingdotgg/t3code/releases/tags/$tag")" ||
    fail "could not read upstream's release $tag."
  # GitHub's digest shows the download is whole. Who made the app is check_app's to say, below and
  # again on the copy that is installed.
  digest="$(jq -r --arg name "$name" '.assets[]? | select(.name == $name) | .digest // empty' <<<"$release")"
  [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || fail "upstream's release $tag has no Mac zip $name (or no sha256 for it)."
  curl -fsSL --max-time 1800 --retry 3 -o "$dir/$name.part" \
    "https://github.com/pingdotgg/t3code/releases/download/$tag/$name" || fail "could not download $name."
  [ "$(shasum -a 256 "$dir/$name.part" | cut -d' ' -f1)" = "${digest#sha256:}" ] ||
    fail "$name does not match the sha256 of upstream's release."
  check="$(mktemp -d)"
  ditto -x -k "$dir/$name.part" "$check"
  (check_app "$check/$app_name" "$version") || { rm -rf "$check"; exit 1; }
  rm -rf "$check"
  # The one before is a download away; at several Nightlies a day they would pile up.
  rm -f "$dir"/T3-Code-*-arm64.zip "$dir"/T3-Code-*-arm64.zip.sha256
  printf '%s\n' "${digest#sha256:}" >"$dir/$name.sha256"
  mv "$dir/$name.part" "$dir/$name"
  echo "Downloaded and checked upstream's $name."
}

# --- the screens --------------------------------------------------------------------------------------

same_tree() { [ -f "$1/index.html" ] && [ -d "$2" ] && diff -rq "$1" "$2" >/dev/null 2>&1; }
stage_screens() { # <version>
  local client="$versions/$1/client"
  [ -f "$client/index.html" ] || fail "the $1 runtime holds no screens at $client."
  same_tree "$client" "$web.new" && return 0
  remove_in "$t3_home" fork-web.new
  cp -Rc "$client" "$web.new" 2>/dev/null || { remove_in "$t3_home" fork-web.new; cp -R "$client" "$web.new"; }
  same_tree "$client" "$web.new" || fail "the copy of the screens at $web.new is not whole."
}

# --- the settings ---------------------------------------------------------------------------------------

screens_dir() { echo "$(cd -P "$t3_home" && pwd)/fork-web"; }
# The app ignores a folder written another way than its real path, and says nothing. Only with every
# app closed: a running one writes its own copy over this.
write_settings() {
  local dir
  dir="$(screens_dir)"
  if [ "$(jq -r '.customFrontend.directory // empty' "$desktop_settings")" != "$dir" ]; then
    ! official || note "The app had lost the setting that shows our screens; it was put back."
    jq --arg dir "$dir" '.customFrontend = {directory: $dir}' "$desktop_settings" | write_file "$desktop_settings"
  fi
  # Upstream's default is "minimal" and the fork's is off (FORK.md, "Telemetry off by default"); the
  # app fills in its own when the key is missing. A level the owner picked stays.
  if [ ! -e "$client_settings" ]; then
    echo '{"telemetryTier":"off"}' | write_file "$client_settings"
  elif [ "$(jq -r '(.settings // .).telemetryTier // empty' "$client_settings")" = "" ]; then
    jq 'if has("settings") then .settings.telemetryTier = "off" else .telemetryTier = "off" end' \
      "$client_settings" | write_file "$client_settings"
  fi
}
# ~/.t3/bin/t3 through the fork's own CLI, which has the guard against leaving the fork. Without the
# marker line the desktop app writes in its own ("Written by T3 Code"), the app leaves it alone.
write_shim() {
  mkdir -p "$(dirname "$shim")"
  write_file "$shim" 755 <<EOS
#!/bin/sh
# The fork's t3 (scripts/fork/official.sh). The desktop app rewrites only a launcher of its own.
export T3CODE_CLI_PATH='$shim'
export T3CODE_HOME="\${T3CODE_HOME:-$t3_home}"
exec '$t3_home/runtime/fork-bin/t3' "\$@"
EOS
  chmod 755 "$shim"
}

# --- the service and its database --------------------------------------------------------------------------

stop_service() {
  service_loaded || return 0
  # --wait, as bootService.ts: without it the server may still hold the database.
  launchctl bootout --wait "$service_target" || fail "could not stop the background service ($service_target)."
}
start_service() {
  [ -f "$plist" ] || return 0
  service_loaded || launchctl bootstrap "gui/$(id -u)" "$plist" ||
    fail "could not start the background service; start it with: launchctl bootstrap gui/$(id -u) \"$plist\""
}
# What a migration changes: the schema and the lists of migrations that ran.
schema_of() { # <database>
  local table
  sqlite3 "$1" "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name"
  for table in effect_sql_migrations fork_sql_migrations; do
    [ "$(sqlite3 "$1" "SELECT count(*) FROM sqlite_master WHERE name = '$table'")" = 0 ] ||
      sqlite3 "$1" "SELECT '$table', migration_id FROM $table ORDER BY migration_id"
  done
}
# The ids `t3 thread list` prints for the project worked in last: it leaves out subagents.
some_threads() { # <database>
  local listed="deleted_at IS NULL AND archived_at IS NULL
    AND json_extract(payload_json, '\$.lineage.relationshipToParent') IS NOT 'subagent'"
  sqlite3 "$1" "SELECT project_id || ' ' || thread_id FROM orchestration_v2_projection_threads
    WHERE $listed AND project_id = (
      SELECT project_id FROM orchestration_v2_projection_threads WHERE $listed ORDER BY updated_at DESC LIMIT 1)"
}
# Whether the server of <version> serves: it says so itself, and lists a thread it should know.
answers() { # <version>
  local origin threads project listed
  origin="$(jq -r '.origin // empty' "$userdata/server-runtime.json" 2>/dev/null)" || return 1
  [ -n "$origin" ] || return 1
  [ "$(curl -fsS --max-time 10 "$origin/.well-known/t3/environment" 2>/dev/null | jq -r '.serverVersion // empty')" = "$1" ] || return 1
  threads="$(cat "$run/threads")"
  [ -n "$threads" ] || return 0
  project="${threads%% *}"
  # Any one of them: a thread may be archived by the time the new server lists them.
  listed="$(within 60 "$versions/$1/t3" thread list --project "$project" 2>/dev/null)" || return 1
  grep -Fq -f <(cut -d' ' -f2- <<<"$threads") <<<"$listed"
}
wait_for() { # <version>
  local waited=0 limit="${T3_FORK_ANSWER_WAIT:-600}"
  until answers "$1"; do
    [ "$waited" -lt "$limit" ] || return 1
    sleep 2
    waited=$((waited + 2))
  done
}
# The database from before, when the server that never answered had migrated it: an older server
# cannot read it. What it was moves aside whole, never deleted. `run/database` under its final name
# means the moves have begun: a second run goes on with them, as a half-moved one compares wrong.
restore_database() {
  local failed suffix
  failed="$work/failed-db_$(cat "$run/stamp")"
  if [ ! -e "$run/database" ]; then
    if [ -e "$db" ] && [ "$(schema_of "$db" 2>&1 || echo unread)" = "$(cat "$run/schema")" ]; then return 0; fi
    cp -c "$work/backups/$(cat "$run/backup")" "$run/database.part" 2>/dev/null ||
      cp "$work/backups/$(cat "$run/backup")" "$run/database.part"
    chmod 600 "$run/database.part"
    mv "$run/database.part" "$run/database"
  fi
  mkdir -p "$failed"
  for suffix in -wal -shm ""; do
    [ ! -e "$db$suffix" ] || mv "$db$suffix" "$failed/statev2.sqlite$suffix"
  done
  mv "$run/database" "$db"
  echo "official: put back the database from before the install; the changed one is in $failed." >&2
}

# --- undo, forward, repair ----------------------------------------------------------------------------------

put_back() { # <file> <name in run/>
  if [ -e "$run/$2" ]; then
    cp -p "$run/$2" "$1.fork-part"
    mv -f "$1.fork-part" "$1"
  elif [ -e "$run/$2.none" ]; then
    rm -f "$1"
  fi
}
undo() {
  local from
  from="$(cat "$run/from")"
  echo "official: putting back what was there before." >&2
  [ ! -e "$run/started" ] || stop_service
  if [ -e "$run/old.app" ]; then
    if [ -e "$app" ]; then
      remove_in "$run" new.app
      mv "$app" "$run/new.app"
    fi
    mv "$run/old.app" "$app"
  elif [ -e "$run/old.app.none" ] && [ -e "$app" ]; then
    remove_in "$run" new.app
    mv "$app" "$run/new.app"
  fi
  put_back "$desktop_settings" desktop-settings.json
  put_back "$client_settings" client-settings.json
  put_back "$shim" t3
  remove_in "$t3_home" fork-web.new
  if [ -e "$run/started" ]; then
    restore_database
    within 300 "$versions/$from/t3" service install --allow-downgrade >&2 ||
      fail "the install was undone, but the background service of $from did not start; run: \"$versions/$from/t3\" service install --allow-downgrade"
    wait_for "$from" || echo "official: the server of $from has not answered yet." >&2
  fi
  register
  echo "official: undone; T3 is on $from as before." >&2
}
# What LaunchServices knows: one app with upstream's id, and in official mode no Tundra, so no link,
# Dock entry or launcher opens another by its id. A miss costs only that, so it is said, not fatal.
register() {
  [ ! -e "$app" ] || lsregister -f -R -trusted "$app" || note "Could not register $app with LaunchServices."
  local other
  for other in "$run/old.app" "$run/new.app" "$work/previous/$app_name" "$work/before-switch/$app_name" "$staged/$app_name"; do
    # Fails for one it never knew, which is what this wants.
    [ ! -e "$other" ] || lsregister -u "$other" >/dev/null 2>&1 || true
  done
  if official && [ -e "$tundra" ]; then lsregister -u "$tundra" >/dev/null 2>&1 || true; fi
}
# Everything after the server answered. Each part looks at what is there, so it can run twice.
forward() {
  local to from client
  to="$(cat "$run/to")"
  from="$(cat "$run/from")"
  client="$versions/$to/client"
  if [ -e "$run/app-only" ]; then
    register
    remove_in "$work" run
    return 0
  fi
  if ! same_tree "$client" "$web"; then
    stage_screens "$to"
    if [ -e "$web" ]; then
      remove_in "$t3_home" fork-web.old
      mv "$web" "$web.old"
    fi
    mv "$web.new" "$web"
  fi
  remove_in "$t3_home" fork-web.new
  mkdir -p "$(dirname "$mode_file")"
  echo official | write_file "$mode_file" 644
  # Keeps the new runtime from prune, as install.sh's does; the one before stays too, for a hand's
  # way back one build (FORK.md).
  T3CODE_INSTALL_BIN_DIR="$t3_home/runtime/fork-bin" within 60 "$versions/$to/t3" install >/dev/null 2>&1 ||
    note "Could not point ~/.t3/bin/t3 at $to."
  if [ "$from" != "$to" ] && [ -x "$versions/$from/t3" ]; then
    T3CODE_INSTALL_BIN_DIR="$t3_home/runtime/fork-previous-bin" within 60 "$versions/$from/t3" install >/dev/null 2>&1 ||
      note "Could not keep the runtime $from."
  fi
  if [ -e "$run/old.app" ]; then
    remove_in "$work" previous
    mkdir -p "$work/previous"
    cp "$run/from" "$run/backup" "$work/previous/"
    mv "$run/old.app" "$work/previous/$app_name"
  fi
  if [ -e "$work/previous" ] && [ -e "$web.old" ]; then
    remove_in "$work/previous" fork-web
    mv "$web.old" "$work/previous/fork-web"
  fi
  register
  # Names end in the time, so the oldest come first.
  set -- "$work/backups"/statev2.sqlite_*
  while [ $# -gt 3 ]; do
    remove_in "$work/backups" "$(basename "$1")"
    shift
  done
  remove_in "$work" run
}
repair() {
  # An app a person opened meanwhile does not hold this up: the server being back matters more.
  if [ -d "$run" ] && apps_running; then note "A T3 Code app was open while the install was put right; quit it and open it again."; fi
  # Not yet named: nothing had been touched.
  remove_in "$work" run.new
  if [ -d "$run" ]; then
    if [ -e "$run/answered" ]; then forward; else
      undo
      remove_in "$work" run
    fi
  fi
  if [ -e "$work/stopped" ]; then
    start_service
    rm -f "$work/stopped"
  fi
}

# --- the commands ----------------------------------------------------------------------------------------------

prepare() { # <version> [--job] [--switch]
  local version="$1" job="" switch="" base archive need free
  shift
  for flag in "$@"; do
    case "$flag" in --job) job=yes ;; --switch) switch=yes ;; *) fail "unknown $flag" ;; esac
  done
  base="$(base_of "$version")"
  [ "$(uname -s)" = Darwin ] || fail "macOS only."
  [ -z "${T3CODE_HOME:-}" ] || [ "$T3CODE_HOME" = "$t3_home" ] ||
    fail "this installs for ~/.t3 only; unset T3CODE_HOME (it is $T3CODE_HOME)."
  mkdir -p "$work/backups"
  chmod 700 "$work"
  # The job keeps what its repair noted.
  rm -f "$work/why"
  [ -n "$job" ] || rm -f "$work/notes"
  if [ -n "$job" ] && [ -z "$switch" ]; then
    official || fail "this Mac is not on the official app yet: the first install is auto-install.sh --official --switch, with the owner there."
    # macOS asks, or refuses, when a background job replaces another developer's app. Nobody answers
    # at night, so a night install waits until this job has done it once with the owner there.
    [ -e "$work/job-proved" ] ||
      fail "no install job has replaced the app on this Mac with the owner there; run: scripts/fork/auto-install.sh --official --switch"
  fi
  # Homebrew would put its own version back at its next upgrade.
  if ! official && [ -d "$(brew --prefix)/Caskroom/$cask" ]; then
    fail "Homebrew still counts $app_name as its own; run: scripts/fork/install.sh --switch-check"
  fi
  # On, and also when the file or the key is missing: upstream's app would then start its own server
  # on the fork's database while ours is stopped.
  [ "$(jq -r '.localEnvironmentEnabled' "$desktop_settings" 2>/dev/null)" = false ] ||
    fail "Local environment is not off in $desktop_settings, so the app would run upstream's server on the fork's database. Turn it off in Settings → Environments."
  [ ! -L "$web" ] || fail "$web is a link; the app needs the real folder."
  [ -e "$service_state" ] && [ -f "$plist" ] || fail "no background service is installed; the official app needs it."
  service_loaded || [ -e "$work/stopped" ] || [ -d "$run" ] ||
    fail "the background service is stopped; start it first, so the install can ask it."
  # `service install` refuses then, the undo's too, and the service would stay down.
  [ "$(jq -r '.update.status // empty' "$service_state")" != pending ] ||
    fail "an update of the server is still pending; wait for it to finish."
  archive="$repo/release/t3-$version-darwin-arm64.tar.gz"
  [ -f "$archive" ] || fail "no build $version in $repo/release; nothing was installed."
  check_zip "$(app_zip "$version")"
  # The backup, the app twice, the runtime and the screens; the copies are clones where they can be.
  need=$(($(stat -f %z "$db") / 1024 * 2 + ${T3_FORK_SPARE_KB:-4194304}))
  free="$(df -k "$t3_home" | awk 'NR == 2 { print $4 }')"
  [ "$free" -ge "$need" ] || fail "only $((free / 1048576)) GB free; an install needs $((need / 1048576)) GB."
  [ "$(jq -r '.updateChannel // empty' "$desktop_settings")" = latest ] ||
    note "The app's update track is not Latest, so it may offer to replace itself."
  # The repo's node, as install.sh runs it: seed-runtime.sh renames with it.
  mise exec "node@$(jq -r .engines.node "$repo/package.json")" -- "$repo/scripts/fork/seed-runtime.sh" "$version" "$archive"
  grep -q -r -E 'pk_live_[A-Za-z0-9]+' "$versions/$version/client" ||
    fail "$version was built without T3 Connect: run 'cp .env.example .env' in $repo and rebuild."
  # With an install half done these are its own to use or clear; `install` prepares again after it.
  if [ ! -d "$run" ]; then
    stage_app "$(app_zip "$version")" "$base"
    stage_screens "$version"
  fi
  echo "Prepared $version with upstream's app $base."
}

copy_workflow() { # [role]
  # install.sh's step, for a Mac whose role is recorded or named: a copy that differs goes to the
  # trash first, and with no role there is no copy.
  local flows="$t3_home/workflows" trash="$HOME/.claude/trash" flow="$repo/evals/fork/upstream-upgrade.ts"
  [ -z "$1" ] || echo "$1" >"$flows/upstream-upgrade.role"
  [ -s "$flows/upstream-upgrade.role" ] || { note "No upgrade workflow role, so the workflow was not copied (--role)."; return 0; }
  cmp -s "$flow" "$flows/upstream-upgrade.ts" && return 0
  mkdir -p "$trash"
  [ ! -e "$flows/upstream-upgrade.ts" ] ||
    cp -p "$flows/upstream-upgrade.ts" "$trash/upstream-upgrade.ts_$(date +%Y%m%d_%H%M%S)" || return 1
  cp "$flow" "$flows/upstream-upgrade.ts"
}

# Leaves through `repair` in a process of its own, where `set -e` holds in every step and a second
# signal does not cut it short.
on_exit() {
  local status=$?
  trap '' INT TERM HUP
  trap - EXIT
  [ "$status" -eq 0 ] || "$self" repair >&2 || echo "official: the repair did not finish; run it again: $self repair" >&2
  exit "$status"
}

keep() { # <file> <name in run.new/>
  if [ -e "$1" ]; then cp -p "$1" "$run.new/$2"; else : >"$run.new/$2.none"; fi
}
install() { # <version> [--prepared] [--role <r>]
  local version="$1" prepared="" role="" from backup
  shift
  while [ $# -gt 0 ]; do
    case "$1" in
      --prepared) prepared=yes ;;
      --role) role="${2:-}"; shift ;;
      *) fail "unknown $1" ;;
    esac
    shift
  done
  ! apps_running || fail "quit every T3 Code app first, then run this again."
  if [ -d "$run" ] || [ -z "$prepared" ]; then
    "$self" repair
    prepare "$version"
  fi
  [ -e "$staged/$app_name" ] && [ -e "$web.new" ] || fail "nothing is prepared for $version."
  trap on_exit EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP
  : >"$work/stopped"
  stop_service

  from="$(active_version)"
  [ -x "$versions/$from/t3" ] || fail "the runtime of $from, which this would go back to, is gone."
  remove_in "$work" run.new
  mkdir "$run.new"
  printf '%s\n' "$from" >"$run.new/from"
  printf '%s\n' "$version" >"$run.new/to"
  date +%Y%m%d_%H%M%S >"$run.new/stamp"
  backup="statev2.sqlite_$(cat "$run.new/stamp")"
  printf '%s\n' "$backup" >"$run.new/backup"
  # Writable, as install.sh says: with no -shm file left a read-only connection cannot open it.
  remove_in "$work/backups" unchecked
  sqlite3 "$db" ".backup '$work/backups/unchecked'" || fail "could not back up $db."
  chmod 600 "$work/backups/unchecked"
  [ "$(sqlite3 "file:$work/backups/unchecked?immutable=1" 'pragma integrity_check' 2>&1)" = ok ] ||
    fail "the backup of $db failed its integrity check."
  mv "$work/backups/unchecked" "$work/backups/$backup"
  schema_of "$db" >"$run.new/schema"
  some_threads "$db" >"$run.new/threads"
  keep "$desktop_settings" desktop-settings.json
  keep "$client_settings" client-settings.json
  keep "$shim" t3
  [ -e "$app" ] || : >"$run.new/old.app.none"
  # The settings as they were before the first official install, once and for good.
  if [ ! -e "$work/settings-before" ]; then
    remove_in "$work" settings-before.new
    mkdir "$work/settings-before.new"
    for name in desktop-settings.json client-settings.json; do
      [ ! -e "$run.new/$name" ] || cp -p "$run.new/$name" "$work/settings-before.new/"
    done
    mv "$work/settings-before.new" "$work/settings-before"
  fi
  mv "$run.new" "$run"

  ! apps_running || fail "a T3 Code app started during the install; quit it, then run this again."
  [ ! -e "$app" ] || mv "$app" "$run/old.app"
  mv "$staged/$app_name" "$app"
  write_settings
  write_shim
  : >"$run/started"
  # Down is what a fork version is to upstream's own Nightly of the same day, by semver's rules
  # (install.sh, "allow-downgrade"); which build goes in was settled by --version.
  within 300 "$versions/$version/t3" service install --allow-downgrade ||
    fail "the background service did not start on $version."
  wait_for "$version" || fail "the server of $version did not answer as itself within ${T3_FORK_ANSWER_WAIT:-600}s."
  : >"$run/answered"
  forward
  rm -f "$work/stopped"
  trap - EXIT INT TERM HUP
  copy_workflow "$role" || note "The upgrade workflow was not copied to ~/.t3/workflows."
  echo "Installed $version with upstream's app $(version_of "$app")."
}

again() { # <version>
  ! apps_running || fail "a T3 Code app runs."
  official || fail "this Mac is not on the official app."
  "$self" repair
  local base
  base="$(base_of "$1")"
  check_zip "$(app_zip "$1")"
  stage_app "$(app_zip "$1")" "$base"
  trap on_exit EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP
  mkdir "$run.new"
  active_version | tee "$run.new/from" >"$run.new/to"
  : >"$run.new/app-only"
  mv "$run.new" "$run"
  mv "$app" "$run/old.app"
  mv "$staged/$app_name" "$app"
  : >"$run/answered"
  forward
  trap - EXIT INT TERM HUP
  date '+%F %T' >"$work/job-proved"
  echo "Replaced the app a second time."
}

# The app writes a span when it ends, so a start's `activate` comes before its `startup`, and both
# may be in a rotated file: matched by trace, never by line. No start found is `unknown`, never ours.
start() {
  local waited=0 limit="${T3_FORK_LOOK_WAIT:-90}" seen=unknown since
  since="$(date +%s)"
  open "$app" || fail "could not open $app."
  while :; do
    seen="$(cat "$userdata"/logs/desktop.trace.ndjson* 2>/dev/null |
      { grep -F -e '"desktop.startup"' -e '"desktop.customFrontend.activate"' || true; } |
      jq -R -s -r --argjson since "$since" '
        [splits("\n") | fromjson? | {name, traceId, at: (.startTimeUnixNano | tonumber / 1e9)}] as $spans
        | ([$spans[] | select(.name == "desktop.startup" and .at >= $since)] | max_by(.at)) as $start
        | if $start == null then "unknown"
          elif any($spans[]; .name == "desktop.customFrontend.activate" and .traceId == $start.traceId) then "ours"
          else "theirs" end')" || seen=unknown
    [ "$seen" = unknown ] && [ "$waited" -lt "$limit" ] || break
    sleep 3
    waited=$((waited + 3))
  done
  echo "$seen"
}

switch_check() {
  local receipt
  mkdir -p "$work"
  receipt="$(brew --prefix)/Caskroom/$cask/.metadata/INSTALL_RECEIPT.json"
  if [ ! -d "$(brew --prefix)/Caskroom/$cask" ]; then
    echo "Homebrew does not count $app_name as its own; nothing to do."
    return 0
  fi
  # What a plain uninstall runs is the receipt's list. zap runs only with --zap, and here it would
  # take ~/.t3/userdata, every thread, with it.
  jq -e --arg app "$app_name" '
    .uninstall_flight_blocks == false
    and ([.uninstall_artifacts[] | keys[]] - ["app", "zap"] == [])
    and ([.uninstall_artifacts[] | .app // empty] == [[$app]])' "$receipt" >/dev/null ||
    fail "Homebrew's record in $receipt would remove more than $app_name; do not uninstall it. Look at it first."
  if [ -e "$app" ] && [ ! -e "$work/before-switch/$app_name" ]; then
    mkdir -p "$work/before-switch"
    ditto "$app" "$work/before-switch/$app_name"
  fi
  echo "The app is copied to $work/before-switch. Homebrew's record holds only the app. Now run:"
  echo "  brew uninstall --cask $cask"
  echo "Never with --zap: that would move ~/.t3/userdata, all your threads, to the Trash."
}

by_hand() { # [--version <v>] [--role <r>]
  local version="" archive role=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --version) version="${2:-}" ;;
      --role)
        case "${2:-}" in upgrader | installer) role="$2" ;; *) fail "--role is upgrader or installer." ;; esac
        ;;
      *) fail "unknown $1" ;;
    esac
    shift 2 || fail "--version needs a version."
  done
  if [ -z "$version" ]; then
    archive="$(ls -t "$repo"/release/t3-*-darwin-arm64.tar.gz 2>/dev/null | head -1 || true)"
    [ -n "$archive" ] || fail "no build in $repo/release; run: scripts/fork/build.sh --official"
    version="$(basename "${archive#"$repo/release/t3-"}" -darwin-arm64.tar.gz)"
  fi
  install "$version" ${role:+--role "$role"}
  case "$(start)" in
    ours) echo "The app is open and shows our screens." ;;
    theirs) fail "the app is open and shows upstream's screens, not ours in $web." ;;
    *) echo "The app is open. Not checked whether it shows our screens: its trace has no start." ;;
  esac
}

# install.sh --tundra: only with a Tundra to install, or this Mac would have no app of either kind.
leave() {
  ! apps_running || fail "quit every T3 Code app first, then run this again."
  ls "$repo"/release/Tundra-*-arm64.zip >/dev/null 2>&1 || fail "no Tundra build in $repo/release; run: scripts/fork/build.sh"
  "$self" repair
  leave_settings
}
leave_settings() {
  if [ -e "$desktop_settings" ]; then
    jq 'del(.customFrontend)' "$desktop_settings" | write_file "$desktop_settings"
  fi
  rm -f "$mode_file"
}
back() {
  ! apps_running || fail "quit every T3 Code app first, then run this again."
  official || fail "this Mac is not on the official app."
  local have active seconds
  "$self" repair
  have="$(version_of "$tundra" || true)"
  active="$(active_version)"
  if [ "$have" != "$active" ]; then
    seconds="$(cat "$(cd "$repo" && git rev-parse --path-format=absolute --git-common-dir)/fork-build-seconds" 2>/dev/null || true)"
    echo "Tundra is ${have:-not there} and the server is $active, so Tundra must be built first. Nothing was changed. Run:"
    echo "  cd \"$repo\" && scripts/fork/build.sh && scripts/fork/install.sh --tundra"
    [ -z "$seconds" ] || echo "The last Tundra build took $((seconds / 60)) min $((seconds % 60)) s."
    return 1
  fi
  leave_settings
  lsregister -f -R -trusted "$tundra" || true
  open "$tundra"
  echo "Back on Tundra $have."
}

command="${1:-}"
[ $# -eq 0 ] || shift
case "$command" in
  fetch | again | prepare | install) [ $# -ge 1 ] || fail "$command needs an argument." ;;
esac
case "$command" in
  fetch | prepare | install | again | repair | start | back | leave) "$command" "$@" ;;
  switch-check) switch_check ;;
  by-hand) by_hand "$@" ;;
  *)
    sed -n '/^# Usage/,/^#$/s/^# \{0,1\}//p' "$self" >&2
    exit 2
    ;;
esac
