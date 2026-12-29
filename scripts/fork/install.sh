#!/bin/bash
# Fork-only (FORK.md, "Installing"). Installs the fork's macOS build beside the official T3 Code apps,
# and seeds its t3 runtime into the T3 home for the background service, with the grant holder the
# service runs it through, built only the first time (FORK.md, "The grant holder").
#
# The fork shares ~/.t3 with them, and its first start migrates that database one way. So this script
# refuses while any T3 Code app runs, and again before it replaces the app, stops the background
# service if it runs, copies the live database to ~/.claude/trash first (SQLite's online backup),
# checks the copy, and only then installs.
# It never overwrites an app: an existing "Tundra.app" is moved to ~/.claude/trash first, and put back
# if the new one cannot be put in place; a service it stopped is started again then. Without one, the
# fork app from before the Tundra rename, "T3 Code (Fork).app", is the one moved and put back.
# Installed, it registers the app with LaunchServices and unregisters the one it moved to the trash,
# copies the daily upgrade workflow into ~/.t3/workflows (a differing copy goes to the trash first),
# moves a service it stopped to this build through this build's own runtime (a failure there starts
# the unit on disk again; an app started meanwhile leaves it stopped), opens Tundra, and runs the
# dotfiles doctor's T3 Code step when ~/.config is a dotfiles checkout.
#
# Usage: install.sh [--service-stopped] [--role upgrader|installer] [--version <v>] [--older]
#   --version          install exactly release/Tundra-<v>-arm64.zip, the build asked about, and refuse
#                      when it is gone; without it, release/'s newest zip
#   --older            go back to an older build, on purpose; else refused, as its server may not read
#                      the database (install-common.sh, older_than_installed)
#   --service-stopped  the caller (auto-install.sh) stopped the service, and this run treats it as one
#                      it stopped
#   --role             this machine's part in the daily upgrade workflow (FORK.md, "Roles"), recorded
#                      beside its copy and kept by every later install that does not name one; with
#                      none ever named the workflow is not copied
#        install.sh --official [--version <v>] [--older] [--role <r>] | --switch-check | --back | --tundra [...]
#   upstream's own app with the fork's screens (FORK.md, "The official app"), all of it official.sh's:
#   install it, look at what Homebrew holds before the first time, go back to a Tundra that is this
#   build, or leave it and install Tundra as below
# T3_FORK_APPLICATIONS_DIR replaces /Applications and T3_FORK_LSREGISTER the system's lsregister,
# for forkServiceRuntime.test.ts.
# macOS only. Written for /bin/bash 3.2.
set -euo pipefail
official="$(dirname "$0")/official.sh"
leaving=""
case "${1:-}" in
  --official) shift; exec "$official" by-hand "$@" ;;
  --switch-check | --back) exec "$official" "${1#--}" ;;
  --tundra) shift; leaving=yes ;;
esac
# Tundra put in on such a Mac would be a second app on ~/.t3, and its app would keep the old screens.
if [ -z "$leaving" ] && [ "$(cat "$HOME/.t3/workflows/desktop-app.mode" 2>/dev/null)" = official ]; then
  echo "install: this Mac is on the official app: pass --official, or --tundra to leave it." >&2
  exit 1
fi
usage="usage: install.sh [--service-stopped] [--role upgrader|installer] [--version <v>] [--older]"
# A failure starts again only a service this run (or its caller) stopped: one the owner stopped
# stays stopped.
stopped=""
role=""
version=""
older=""
while [ $# -gt 0 ]; do
  case "$1" in
    --older) older=yes ;;
    --service-stopped) stopped=yes ;;
    --role)
      case "${2:-}" in upgrader | installer) role="$2" ;; *) echo "$usage" >&2; exit 2 ;; esac
      shift
      ;;
    --version)
      # A fork version, so it names one file under release/ and nothing else.
      [[ ${2:-} =~ ^[0-9]+\.[0-9]+\.[0-9]+-fork\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "$usage" >&2; exit 2; }
      version="$2"
      shift
      ;;
    *) echo "$usage" >&2; exit 2 ;;
  esac
  shift
done

repo="$(cd "$(dirname "$0")/../.." && pwd)"
. "$repo/scripts/fork/install-common.sh"
app_name="Tundra.app"
dest="$apps_dir/$app_name"
# The fork app's name before the Tundra rename (2026-12, FORK.md "Tundra branding").
old_dest="$apps_dir/T3 Code (Fork).app"
# The app this install replaces, moved aside and put back after a failure: the installed Tundra, or
# on the first Tundra install the fork app from before the rename (decided where it is moved).
prev="$dest"
lsregister="${T3_FORK_LSREGISTER:-/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister}"
trash="$HOME/.claude/trash"
stamp="$(date +%Y%m%d_%H%M%S)"
# The launch agent `t3 service install` writes (bootService.ts, BOOT_SERVICE_LAUNCHD_LABEL).
service_label="com.t3tools.t3code.service"
service_target="gui/$(id -u)/$service_label"

fail() { echo "install: $*" >&2; exit 1; }

t3_home="$HOME/.t3"
# The app's launcher. Messages name it by path: a bare `t3` may be another install's.
shim="$t3_home/bin/t3"
plist="$HOME/Library/LaunchAgents/$service_label.plist"

# Between moving the old app aside and recording the new runtime's launcher, a failure or interrupt
# puts the previous app back. The launcher then names the previous runtime unless `t3 install` already
# ran; a new runtime that nothing names is pruned like any other unused runtime.
aside=""
moved_in=""
fork_bin=""
# A failure starts a service it stopped again from the unit on disk, or says how to. The unit runs
# the launcher, which runs service-state.json's activeVersion (serviceLauncher.ts).
restart_service() {
  if [ ! -f "$plist" ] || launchctl print "$service_target" >/dev/null 2>&1; then return 0; fi
  if [ -n "$stopped" ] && launchctl bootstrap "gui/$(id -u)" "$plist"; then
    echo "install: started the background service again; it runs t3 $(jq -r '.activeVersion // "(no activeVersion)"' "$t3_home/runtime/service-state.json" 2>/dev/null || echo "(service-state.json unread)")." >&2
  else
    echo "install: the background service is stopped. To start it again, run: \"$shim\" service restart" >&2
  fi
}
# Only a failure reaches this: once the app is in place the trap is restart_service alone.
on_exit() {
  if [ -n "$moved_in" ] && [ -e "$dest" ]; then
    mv "$dest" "$staging/not-installed.app" || echo "install: could not move $dest out of the way." >&2
  fi
  # Only into an empty place: with the new app stuck at $dest, `mv` would put the previous app
  # inside it, or beside it as a second fork app on ~/.t3.
  if [ -n "$aside" ] && [ -e "$aside" ] && [ -e "$dest" ]; then
    echo "install: the new app is still at $dest and the previous fork app is at $aside; remove $dest, then move $aside back to $prev." >&2
  elif [ -n "$aside" ] && [ -e "$aside" ]; then
    if mv "$aside" "$prev"; then
      echo "install: put the previous fork app back at $prev." >&2
    else
      echo "install: the previous fork app is at $aside; move it back to $prev." >&2
    fi
  fi
  # --tundra failed, so this Mac stays on the official app, whose ~/.t3/bin/t3 runs fork-bin: back to the
  # server's own build, as `t3 install` below may have moved it.
  if [ -n "$leaving" ] && [ -n "$fork_bin" ]; then
    active="$(jq -r '.activeVersion // empty' "$t3_home/runtime/service-state.json" 2>/dev/null || true)"
    T3CODE_INSTALL_BIN_DIR="$fork_bin" "$t3_home/runtime/versions/$active/t3" install >&2 ||
      echo "install: $fork_bin/t3 may still run $built_version, and the server is ${active:-of an unread version}." >&2
  fi
  restart_service
}
trap on_exit EXIT

[ "$(uname -s)" = "Darwin" ] || fail "macOS only."
# An app opened from Finder does not see the shell's T3CODE_HOME and uses ~/.t3, so the backup must be
# of ~/.t3's database, and the runtime must go where its service install looks. Ceiling: other homes
# are unsupported; the upgrade path is resolving the app's own home.
[ -z "${T3CODE_HOME:-}" ] || [ "$T3CODE_HOME" = "$t3_home" ] ||
  fail "this script installs for ~/.t3 only; unset T3CODE_HOME (it is $T3CODE_HOME)."
# The repo's node, as build.sh runs it: seed-runtime.sh renames with it.
node="node@$(jq -r .engines.node "$repo/package.json")"
db="$t3_home/userdata/statev2.sqlite"

if [ -n "$version" ]; then
  # The build the owner was asked about (the upgrade workflow's launchInstall), never a newer one a
  # rebuild left while this waited.
  zip="$repo/release/Tundra-$version-arm64.zip"
  [ -f "$zip" ] || fail "no build $version in $repo/release; nothing was installed."
else
  zip="$(ls -t "$repo"/release/Tundra-*-arm64.zip 2>/dev/null | head -1 || true)"
  [ -n "$zip" ] || fail "no build in $repo/release; run: scripts/fork/build.sh"
fi
why="$(older_than_installed "$(basename "${zip#*/Tundra-}" -arm64.zip)")"
[ -z "$why" ] || [ -n "$older" ] || fail "$why; nothing was installed. To go back on purpose, pass --older."

# Any T3 Code app (official, or the fork, Tundra) holding the database would race the backup and the
# migration. The pattern avoids `+` and `\(`: macOS pgrep does not read them as an extended regex
# would. It does read `(a|b)` as one (checked 2026-12-12 against a running fork app).
running='\.app/Contents/MacOS/(T3 Code|Tundra)'
apps_running() {
  pgrep -f "$running" >/dev/null || return 1
  pgrep -fl "$running" | cut -c1-120 | sed 's/^/  running: /' >&2
}
apps_running && fail "quit every T3 Code app first, then run this again."
# What a killed official install left, before this one builds on it.
[ -z "$leaving" ] || "$official" repair || fail "an unfinished install of the official app could not be put right (above)."
# So does the background service, and the backup must hold what `t3 service install` then migrates.
# T3 has no `t3 service stop`; this is the stop step of its own install (bootService.ts), and
# `t3 service install` starts the service again. Loaded is running here: the unit keeps it alive.
if launchctl print "$service_target" >/dev/null 2>&1; then
  launchctl bootout "$service_target" || fail "could not stop the background service ($service_target)."
  stopped=yes
  echo "Stopped the background service for this install."
fi

mkdir -p "$trash"
if [ -f "$db" ]; then
  backup="$trash/statev2.sqlite_$stamp"
  # Read-write, not -readonly: with every app quit SQLite has removed the WAL's -shm file, and a read-only
  # connection cannot recreate it ("unable to open database file", 2026-11-15). No app and no service
  # holds the database here (checked above), so a writable connection only replays the WAL into what
  # it copies.
  if ! sqlite3 "$db" ".backup '$backup'"; then
    rm -f "$backup"
    fail "could not back up $db; nothing was installed."
  fi
  chmod "$(stat -f %Lp "$db")" "$backup"
  check="$(sqlite3 "file:$backup?immutable=1" "pragma integrity_check" 2>&1)"
  [ "$check" = "ok" ] || fail "backup at $backup failed its integrity check: $check"
  echo "Backed up the live database to $backup (integrity ok)."
else
  echo "No live database at $db; nothing to back up."
fi

staging="$(mktemp -d "$trash/t3-fork-staging_$stamp.XXXX")"
ditto -x -k "$zip" "$staging"
built="$(find "$staging" -maxdepth 1 -name '*.app' | head -1)"
[ -n "$built" ] || fail "no .app inside $zip"
[ "$(basename "$built")" = "$app_name" ] || fail "expected $app_name in $zip, found $(basename "$built"); rebuild from fork/main"
# A build made without the repo's .env has T3 Connect switched off, and the app then cannot reach
# machines linked through T3's relay (the work Mac, 2026-11-17). Official builds embed the same public
# Clerk key; FORK.md, "Rebasing onto upstream", has the build steps.
if ! LC_ALL=C grep -a -q -r -E 'pk_live_[A-Za-z0-9]+' "$built/Contents/Resources"; then
  fail "$(basename "$zip") was built without T3 Connect: run 'cp .env.example .env' in $repo, rebuild, then run this again."
fi
# A build without the fork version reports package.json's older one, and linked clients then call this
# server out of date (2026-11-17). scripts/fork/build.sh stamps it from the upstream tag.
built_version="$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$built/Contents/Info.plist")"
# FORK.md's fork version rule (forkLeaveGuard.ts).
[[ $built_version =~ ^[^-+]+-fork\. ]] ||
  fail "$(basename "$zip") has version $built_version, not a fork version: build with scripts/fork/build.sh."
[ -z "$version" ] || [ "$built_version" = "$version" ] ||
  fail "$(basename "$zip") holds version $built_version, not $version; nothing was installed."
# `t3 service install` pins a runtime at the app's exact version and downloads it from upstream, which
# has no fork release (404, 2026-11-20); build.sh builds it beside the app, and this puts it where the
# service install finds it first (FORK.md, "Background service").
runtime="$repo/release/t3-$built_version-darwin-arm64.tar.gz"
[ -f "$runtime" ] || fail "no runtime archive $(basename "$runtime") beside $(basename "$zip"): rebuild with scripts/fork/build.sh."
# The seed adds a runtime beside the service's and never touches the one it runs.
mise exec "$node" -- "$repo/scripts/fork/seed-runtime.sh" "$built_version" "$runtime"
# The service runs its runtime through this grant holder, which holds the Accessibility grant
# (FORK.md, "The grant holder"). A rebuild would change its cdhash and lose the grant, so it is built
# only when missing and never replaced: `ln` refuses a name something took meanwhile. Without it the
# service runs as before once `service install` rewrites its unit (below), so a failure only warns.
holder="$t3_home/runtime/t3-grant-holder"
if ! { [ -f "$holder" ] && [ -x "$holder" ]; }; then
  # codesign too: clang alone signs `adhoc,linker-signed`, and the probe's granted file was codesign's.
  if holder_build="$(mktemp "$t3_home/runtime/.t3-grant-holder.XXXXXX")" &&
    clang -O2 -o "$holder_build" "$repo/scripts/fork/t3-grant-holder.c" &&
    codesign --force --sign - "$holder_build" && ln "$holder_build" "$holder"; then
    echo "Placed the grant holder at $holder. Grant it once: System Settings → Privacy & Security →"
    echo "Accessibility (Device Control and Data Access on macOS 27) → + → $holder"
  else
    echo "install: could not place the grant holder at $holder; once \`service install\` rewrites the unit the service runs without it, and loses its Accessibility grant on every install." >&2
  fi
  rm -f "$holder_build"
fi

[ -e "$dest" ] || [ ! -e "$old_dest" ] || prev="$old_dest"
if [ -e "$prev" ]; then
  # Named first, so an interrupt right after the move still finds it. A folder of its own: two
  # installs in one second share the stamp, and `mv` onto an existing app moves into it.
  prev_name="$(basename "$prev")"
  aside="$(mktemp -d "$trash/${prev_name%.app}_$stamp.XXXX")/$prev_name"
  mv "$prev" "$aside"
fi
# One can start while the backup and the seed run: checked again where it would race.
apps_running && fail "a T3 Code app started during the install; quit it, then run this again."
moved_in=yes
mv "$built" "$dest"
# Keeps the new runtime from prune (FORK.md, "Background service", "Kept from prune").
runtime_t3="$t3_home/runtime/versions/$built_version/t3"
fork_bin="$t3_home/runtime/fork-bin"
out="$(T3CODE_INSTALL_BIN_DIR="$fork_bin" "$runtime_t3" install 2>&1)" ||
  fail "$runtime_t3 install failed, so prune could remove that runtime: $out"
# `t3 install` only warns when it cannot record its launcher, and an unrecorded one keeps nothing.
grep -Fqx "$(cd "$fork_bin" && pwd -P)/t3" "$t3_home/runtime/launchers" 2>/dev/null ||
  fail "$runtime_t3 install did not record $fork_bin/t3 in $t3_home/runtime/launchers, so prune could remove that runtime: $out"
# Only now, with Tundra in place: a refusal or failure above leaves this Mac on the official app.
[ -z "$leaving" ] || "$official" leave || fail "could not take this Mac off the official app (above)."
# Installed: nothing is put back from here on. A failure of the service step below starts the
# service it stopped again.
trap restart_service EXIT
if [ "$prev" = "$old_dest" ]; then
  echo "Moved $(basename "$old_dest"), the fork app before the Tundra rename, to $aside."
elif [ -n "$aside" ]; then
  echo "Moved the previous fork app to $aside."
fi
rmdir "$staging" 2>/dev/null || true
echo "Installed $dest from $(basename "$zip")."
# Registered now, so Spotlight and launchers find the new app before Finder scans it (MAIN-128).
"$lsregister" -f -R -trusted "$dest" ||
  echo "install: could not register $dest with LaunchServices; Spotlight may not find it until Finder sees it." >&2
# The app moved to the trash stays registered at its new path, so LaunchServices would hold two
# copies of the bundle ID, and a launcher by bundle ID may open the trashed one. It is unregistered
# even when the register above failed: no copy until Finder sees the new app beats a trashed one.
if [ -n "$aside" ]; then
  "$lsregister" -u "$aside" ||
    echo "install: could not unregister $aside from LaunchServices; a launcher may still find it there." >&2
fi
echo "Run one T3 Code app at a time: they share ~/.t3."

# The daily upgrade workflow, as a copy, so switching the checkout's branch never changes what runs
# (FORK.md, "The daily upgrade workflow"). A copy that differs (an edit in the Workflows page) goes
# to the trash first. The server reloads it by itself, once Settings → Labs → Workflows is on; it
# loads only .ts files there, so the role file beside it is the workflow's alone. The role goes in
# first, and no role means no copy: a machine that upgraded by default would race the one upgrader
# to force-push fork/main.
flow="$repo/evals/fork/upstream-upgrade.ts"
flows="$t3_home/workflows"
role_file="$flows/upstream-upgrade.role"
recorded="$(cat "$role_file" 2>/dev/null || true)"
if [ -n "$role" ] && [ "$recorded" != "$role" ]; then
  if mkdir -p "$flows" && printf '%s\n' "$role" >"$role_file"; then
    echo "Recorded this machine's upgrade workflow role: $role."
  else
    echo "install: could not record the role $role in $role_file, so the upgrade workflow was not copied; run: mkdir -p \"$flows\" && echo $role >\"$role_file\" && cp \"$flow\" \"$flows/\"" >&2
    flow=""
  fi
elif [ -z "$role" ] && [ -z "$recorded" ]; then
  echo "install: this machine has no upgrade workflow role, so the workflow was not copied; install again with --role upgrader (the one machine that upgrades fork/main) or --role installer (every other): scripts/fork/auto-install.sh --role installer" >&2
  flow=""
  # A copy from before roles reads no role file and upgrades: it goes too.
  if [ -e "$flows/upstream-upgrade.ts" ]; then
    if mv "$flows/upstream-upgrade.ts" "$trash/upstream-upgrade.ts_$stamp"; then
      echo "install: moved the workflow copy that has no role to $trash/upstream-upgrade.ts_$stamp." >&2
    else
      echo "install: could not move $flows/upstream-upgrade.ts, which upgrades with no role; remove it by hand." >&2
    fi
  fi
fi
if [ -z "$flow" ]; then
  :
elif cmp -s "$flow" "$flows/upstream-upgrade.ts"; then
  :
elif mkdir -p "$flows" &&
  { [ ! -e "$flows/upstream-upgrade.ts" ] || cp -p "$flows/upstream-upgrade.ts" "$trash/upstream-upgrade.ts_$stamp"; } &&
  cp "$flow" "$flows/upstream-upgrade.ts"; then
  echo "Copied the upgrade workflow to $flows."
else
  echo "install: could not copy the upgrade workflow; copy it by hand: cp \"$flow\" \"$flows/\"" >&2
fi

# The service this run stopped moves to this build, through this build's own CLI: ~/.t3/bin/t3 is
# whichever packaged app started last, and upstream's would move the service off the fork with no
# guard against it (FORK.md, "Leaving the fork"). A service already on this build (the same build
# installed again) gets `service restart`, which skips install's pending-update and downgrade refusals.
# One the owner had stopped stays stopped.
service_cmd=install
allow=""
active="$(jq -r '.activeVersion // empty' "$t3_home/runtime/service-state.json" 2>/dev/null || true)"
# `service install` puts the grant holder in front exactly when it is executable (bootService.ts), and
# a restart keeps the unit as written: so a restart only when the unit already agrees, else a unit
# naming a holder that is gone would fail to start, or a new holder would wait for the next build.
names_holder=""
grep -Fqs "<string>$holder</string>" "$plist" && names_holder=yes
has_holder=""
{ [ -f "$holder" ] && [ -x "$holder" ]; } && has_holder=yes
if [ "$active" = "$built_version" ] && [ "$names_holder" = "$has_holder" ]; then
  service_cmd=restart
# Semver puts "fork" below "nightly", so `service install` refuses to move a service from upstream's
# Nightly to a fork build of it as a downgrade (the work Mac's first install, 2026-11-25).
# older_than_installed above has settled that this one may go in.
elif [ -n "$older" ] || [[ $active =~ -nightly\. ]]; then
  allow=--allow-downgrade
fi
# A command printed for later carries no flag: the service may have moved by the time it runs.
start="\"$runtime_t3\" service $service_cmd"
note=""
[ -z "$allow" ] || note="If it refuses to replace t3@$active, add --allow-downgrade: this install was checked against that version."
echo
if [ -n "$stopped" ]; then
  # Not started again here: an app that hosts its own server would share the database with it.
  if apps_running; then
    trap - EXIT
    fail "a T3 Code app started during the install, which is done; the background service stays stopped. Quit the app, then run: $start${note:+ $note}"
  fi
  if ! out="$("$runtime_t3" service "$service_cmd" ${allow:+"$allow"} 2>&1)"; then
    printf '%s\n' "$out" >&2
    fail "$start failed; run it again to move the service to this build.${note:+ $note}"
  fi
  [ -z "$out" ] || printf '%s\n' "$out"
  echo "The background service runs on this build ($built_version)."
elif [ -f "$plist" ]; then
  echo "The background service was not running, and is left so. To run it on this build, run: $start"
  [ -z "$note" ] || echo "$note"
else
  echo "No background service is installed. To run one on this build: turn Local environment off in"
  echo "Settings → Environments (the first time only), then run: $start"
  [ -z "$note" ] || echo "$note"
fi
trap - EXIT
# Before the doctor, so T3 is back while it runs.
open "$dest" || echo "install: could not open $dest; open it by hand." >&2

# The dotfiles doctor's T3 Code step, where ~/.config is a dotfiles checkout (FORK.md, "Installing").
# Doctor runs every step; only that one is shown, and it never fails the install.
dotfiles="$(cd -P "$HOME/.config" 2>/dev/null && cd .. && pwd)" || dotfiles=""
echo
if [ -n "$dotfiles" ] && [ -x "$dotfiles/doctor.sh" ]; then
  echo "The dotfiles doctor's T3 Code step:"
  "$dotfiles/doctor.sh" 2>&1 | awk '/^[^[:space:]]+ T3 Code([[:space:]]|$)/ { on = 1; print; next } on && /^[[:space:]]/ { print; next } { on = 0 }' || true
else
  echo "No dotfiles checkout behind ~/.config: doctor's T3 Code step not run."
fi
