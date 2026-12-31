#!/bin/bash
# Fork-only (FORK.md, "Installing"). install.sh without the owner at the keyboard: an agent inside T3
# starts it at the end of /t3code-fork upgrade or ship. It waits until no run is active (`busy`
# below), quits every T3 Code app, reads once more that no run started meanwhile (else it waits
# again), stops the background service, and runs install.sh --service-stopped, which moves the
# service to the new build and opens Tundra, the fork app. When anything fails, it opens Tundra
# again itself, whichever version is installed then (after a rollback too), unless a T3 Code app
# runs by then. It polls every `poll` seconds for at most `wait_max`, gives an app a minute to quit,
# and logs to $logs/auto-install_<stamp>.log, whose last line starts "auto-install: SUCCESS" or
# "auto-install: FAILED".
#
# Usage: auto-install.sh [--role <r>] [--version <v>]                hands the work to launchd (below)
#                                                                    and returns at once
#        auto-install.sh --run <label> [--role <r>] [--version <v>]  the work, as launchd runs it
# --role (upgrader or installer) goes on to install.sh, which records it (its header says how).
# --version goes on to install.sh too, which then installs exactly that build or nothing.
# --official (FORK.md, "The official app") does the same work through official.sh, for a Mac on
# upstream's own app. Everything that can be refused is, before the wait. An app that does not take
# the quit, or an open password window, is waited out like a run is. It opens the app at the end and
# writes how it went to ~/.t3/fork-install/result.json, for the upgrade workflow and the doctor.
#   --switch         the first time, with the owner there: replaces the app a second time, which
#                    shows macOS lets this job do it with nobody there
#   --until <epoch>  how long it may wait, as seconds since 1970; without it, `wait_max` from now
#
# Why launchd: the agent that starts this runs inside T3, under the app or under the background
# service's launchd job. Quitting the app ends what it started, and install.sh's `launchctl bootout`
# ends every process of the service's job (inferred from launchd's documented process-group
# cleanup; not measured). `nohup … &` stays in that process group and session, and macOS has no
# setsid(1). A job launchd starts from its own plist is launchd's child, in no app's tree and no
# other job, so neither reaches it. The plist sets KeepAlive false: `launchctl submit`'s job is kept
# alive and would run the install again after it exits. The job removes itself at the end.
#
# Apps quit through osascript's `quit` by bundle ID, as the Dock's Quit does; nothing is killed.
# T3_FORK_APPLICATIONS_DIR (install.sh's), T3_FORK_AUTO_INSTALL_POLL and T3_FORK_AUTO_INSTALL_WAIT
# are for forkServiceRuntime.test.ts, T3_FORK_TOOLS_DIR (official.sh's) for official.test.ts. macOS only. Written for /bin/bash 3.2.
set -euo pipefail

repo="$(cd "$(dirname "$0")/../.." && pwd)"
# apps_dir, the lock and the check for an older Nightly.
. "$repo/scripts/fork/install-common.sh"
fork_app="$apps_dir/Tundra.app"
# The fork app from before the Tundra rename: a failed first Tundra install puts it back, and it is
# the one opened then.
old_fork_app="$apps_dir/T3 Code (Fork).app"
logs="$(dirname "$lock")"
official_sh="$repo/scripts/fork/official.sh"
db="$HOME/.t3/userdata/statev2.sqlite"
settings="$HOME/.t3/userdata/settings.json"
poll="${T3_FORK_AUTO_INSTALL_POLL:-15}"
wait_max="${T3_FORK_AUTO_INSTALL_WAIT:-3600}"
# The official builds (T3 Code, T3 Code (Nightly)) share one bundle ID; the fork, Tundra, has its own,
# unchanged by the rename.
bundles="com.t3tools.t3code com.t3tools.t3code.fork"
# install.sh's pattern: it also finds an app's Electron helpers, which can outlive the app.
running='\.app/Contents/MacOS/(T3 Code|Tundra)'
uid="$(id -u)"
service_target="gui/$uid/com.t3tools.t3code.service"
# Both official.sh's: which app this Mac is on, and the folder its installs work in.
mode_file="$HOME/.t3/workflows/desktop-app.mode"
work="$HOME/.t3/fork-install"

# official.sh's guard: a test's stand-ins cannot be passed by, or its quit would reach the real app.
if [ -n "${T3_FORK_TOOLS_DIR:-}" ]; then
  for tool in caffeinate launchctl open osascript pgrep; do
    [ "$(command -v "$tool")" = "$T3_FORK_TOOLS_DIR/$tool" ] || {
      echo "auto-install: $tool is not the stand-in in $T3_FORK_TOOLS_DIR; nothing was done." >&2
      exit 1
    }
  done
fi

# Checked here, so a bad role fails before launchd is involved.
usage="usage: auto-install.sh [--run <label>] [--role upgrader|installer] [--version <v>] [--official [--switch] [--until <epoch>]]"
label=""
role=""
version=""
official=""
switch=""
until=""
while [ $# -gt 0 ]; do
  case "$1" in
    --run)
      [ -n "${2:-}" ] || { echo "$usage" >&2; exit 2; }
      label="$2"
      shift
      ;;
    --role)
      case "${2:-}" in upgrader | installer) role="$2" ;; *) echo "$usage" >&2; exit 2 ;; esac
      shift
      ;;
    --version)
      # install.sh's own check, so a bad one fails before launchd is involved.
      [[ ${2:-} =~ ^[0-9]+\.[0-9]+\.[0-9]+-fork\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "$usage" >&2; exit 2; }
      version="$2"
      shift
      ;;
    --official) official=yes ;;
    --switch) switch=yes ;;
    --until)
      [[ ${2:-} =~ ^[0-9]{10}$ ]] || { echo "$usage" >&2; exit 2; }
      until="$2"
      shift
      ;;
    *) echo "$usage" >&2; exit 2 ;;
  esac
  shift
done
if [ -z "$official" ]; then
  [ -z "$switch$until" ] || { echo "$usage" >&2; exit 2; }
  # Tundra put in here would be a second app on ~/.t3, and this Mac's app would keep the old screens.
  [ "$(cat "$mode_file" 2>/dev/null)" != official ] || {
    echo "auto-install: this Mac is on the official app ($mode_file); pass --official, or go back with scripts/fork/install.sh --back." >&2
    exit 1
  }
else
  # The newest build is settled here, before the wait: a rebuild meanwhile is another install's.
  if [ -z "$version" ]; then
    version="$(ls -t "$repo"/release/t3-*-darwin-arm64.tar.gz 2>/dev/null | head -1 || true)"
    version="$(basename "${version#*/release/t3-}" -darwin-arm64.tar.gz)"
  fi
  [ -f "$repo/release/t3-$version-darwin-arm64.tar.gz" ] || {
    echo "auto-install: no build ${version:-at all} in $repo/release; run: scripts/fork/build.sh --official" >&2
    exit 1
  }
  [ -n "$until" ] || until=$(($(date +%s) + wait_max))
fi

if [ -z "$label" ]; then
  [ "$(uname -s)" = Darwin ] || { echo "auto-install: macOS only." >&2; exit 1; }
  # The runs it waits on, and the database install.sh backs up, are ~/.t3's (install.sh says why).
  [ -z "${T3CODE_HOME:-}" ] || [ "$T3CODE_HOME" = "$HOME/.t3" ] || {
    echo "auto-install: install.sh installs for ~/.t3 only; unset T3CODE_HOME (it is $T3CODE_HOME)." >&2
    exit 1
  }
  # The build asked about, before anything waits on it (the job checks again before it quits).
  [ -z "$version" ] || [ -n "$official" ] || [ -f "$repo/release/Tundra-$version-arm64.zip" ] || {
    echo "auto-install: no build $version in $repo/release; nothing was installed." >&2
    exit 1
  }
  held="$(holder)"
  if alive "$held"; then
    pid="${held%% *}"
    echo "auto-install: another one runs (pid $pid, holding $lock); its log is in $logs. If pid $pid is not an auto-install, remove $lock." >&2
    exit 1
  fi
  stamp="$(date +%Y%m%d_%H%M%S)"
  label="com.t3tools.t3code.fork.auto-install.$stamp.$$"
  log="$logs/auto-install_$stamp.log"
  plist="$logs/$label.plist"
  mkdir -p "$logs"
  # Only what install.sh needs: the caller's PATH (mise, jq, sqlite3) and HOME. Not T3's own
  # variables (T3CODE_HOME, T3CODE_PORT, …), which belong to the T3 that is about to quit.
  cat >"$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$repo/scripts/fork/auto-install.sh</string><string>--run</string><string>$label</string>${role:+<string>--role</string><string>$role</string>}${version:+<string>--version</string><string>$version</string>}${official:+<string>--official</string><string>--until</string><string>$until</string>}${switch:+<string>--switch</string>}</array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
  <key>StandardOutPath</key><string>$log</string>
  <key>StandardErrorPath</key><string>$log</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key><string>$HOME</string>
    <key>PATH</key><string>$PATH</string>
    <key>LANG</key><string>${LANG:-en_US.UTF-8}</string>
  </dict>
</dict>
</plist>
EOF
  # The values above go in unescaped: a PATH, HOME or repo path with & or < makes it invalid XML.
  plutil -lint -s "$plist" || { echo "auto-install: wrote an invalid $plist" >&2; exit 1; }
  launchctl bootstrap "gui/$uid" "$plist" || { echo "auto-install: launchctl could not start $plist" >&2; exit 1; }
  if [ -n "$official" ]; then
    echo "Started $label. Once no run is active (it waits until $(date -r "$until" '+%F %T')), the app"
    echo "quits, $version installs, and the app opens again. Log: $log"
    exit 0
  fi
  echo "Started $label. Once no run is active (it waits up to ${wait_max}s), every T3 Code app quits,"
  echo "the fork installs, and Tundra opens again. Log: $log"
  exit 0
fi

say() { echo "[$(date '+%F %T')] $*"; }

result="FAILED: stopped before it finished; read the lines above"
# Set once this run quits an app, and when install.sh fails: Tundra then opens again on the
# way out. An install.sh that succeeds opens it itself.
reopen=""
locked=""
# The app this Mac opens. A failed --switch left it on Tundra, but one that nothing undid ("T3 needs
# you") has the new server, which only the new app goes with; an undo takes that to run/new.app.
this_app() {
  if [ -n "$official" ] && { [ "$(cat "$mode_file" 2>/dev/null)" = official ] ||
    { [ -e "$work/run/started" ] && [ ! -e "$work/run/new.app" ]; }; }; then echo "$apps_dir/T3 Code (Nightly).app"
  elif [ -d "$fork_app" ] || [ ! -d "$old_fork_app" ]; then echo "$fork_app"
  else echo "$old_fork_app"; fi
}
# Every way out: the apps this run quit open again, the lock goes, the last line says how it went,
# and the job removes itself (launchd then stops this process, which has nothing left to do).
finish() {
  local apps app kept
  # A second signal must not cut this short.
  trap '' INT TERM HUP
  app="$(this_app)"
  if [ -n "$reopen" ]; then
    # A second app beside one that started meanwhile would be two writers of ~/.t3.
    apps="$(apps_running)"
    if [ -n "$apps" ]; then
      result="$result; did not open $(basename "$app"), as a T3 Code app runs:$apps"
    elif [ -d "$app" ] && open "$app"; then
      result="$result; opened $(basename "$app") $(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist" 2>/dev/null || echo '(version unread)')"
    else
      result="$result; could not open $app"
    fi
    case "$result" in *"; opened "*) rm -f "$work/quit" ;; esac
  fi
  # In every result until a person has looked: what it holds is not known.
  for kept in "$work"/unread-db_*; do
    [ -z "$official" ] || [ ! -d "$kept" ] ||
      result="$result; a database that could not be read, and may hold messages of yours, is kept in $kept: ask an agent to look, then move it to the Trash"
  done
  # Only the holder of the lock: a job that was refused it must not write over the running one's.
  [ -z "$official" ] || [ -z "$locked" ] || write_result || true
  drop_lock
  echo "auto-install: $result"
  rm -f "$logs/$label.plist"
  launchctl bootout "gui/$uid/$label" >/dev/null 2>&1 || true
}
app_running() { [ "$(osascript -e "application id \"$1\" is running")" = true ]; }
# What install.sh refuses on: each bundle ID that runs, and the pids of any T3 Code app's
# processes, helpers included. Only read: nothing is killed by name.
apps_running() {
  local id list="" pids
  for id in $bundles; do app_running "$id" && list="$list $id"; done
  pids="$(pgrep -f "$running" | tr '\n' ' ' || true)"
  [ -z "$pids" ] || list="$list pids ${pids% }"
  echo "$list"
}
# `result` for the ones who were not there: its first word is the outcome. RUNNING means killed unless
# `pid` runs and began at `began`: after a restart another process may have the number. `touched`: T3 was
# stopped for it, so a FAILED one says something of the build, and not of the wait or a check before it.
# `signal`: one ended it (a logout, a restart), so its FAILED says nothing of the build either.
write_result() {
  mkdir -p "$work"
  jq -n --arg result "$result" --arg from "$from" --arg to "$version" --arg log "$logs" --arg signal "$signal" \
    --arg notes "$(cat "$work/notes" 2>/dev/null || true)" --argjson pid $$ --arg began "$(began $$)" --argjson at "$(date +%s)" \
    --argjson touched "$([ -e "$work/touched" ] && echo true || echo false)" '
    ($result | capture("^(?<outcome>[A-Z]+): (?<reason>.*)$"; "s"))
    + {from: $from, to: $to, at: $at, pid: $pid, began: $began, touched: $touched, logs: $log, notes: ($notes | split("\n") | map(select(. != "")))}
    + (if $signal == "" then {} else {signal: $signal} end)' \
    >"$work/result.json.new" && mv -f "$work/result.json.new" "$work/result.json"
}
from=""
# bash runs these once the step that is going on has ended, and `finish` after them.
signal=""
trap finish EXIT
trap 'signal=INT; exit 130' INT
trap 'signal=TERM; exit 143' TERM
trap 'signal=HUP; exit 129' HUP

take_lock || {
  held="$(holder)"
  result="FAILED: another auto-install runs (pid ${held%% *}, holding $lock); this one changed nothing. If pid ${held%% *} is not an auto-install, remove $lock"
  exit 1
}
locked=yes

t3_running() {
  local id
  for id in $bundles; do app_running "$id" && return 0; done
  launchctl print "$service_target" >/dev/null 2>&1
}
# The threads a quit or a service stop would cut off, read-only, as `<id> "<title>"` (plus
# " (archived)") joined by ", "; empty when none. A run counts while upstream's thread shell shows it
# as activity (ProjectionStore, isActivityRunForShell): `waiting` is a turn whose checkpoint is not
# captured yet. Background work counts whatever its run's status, as a completed run's work goes on,
# unless upstream lets it complete (backgroundWorkHoldsCompletion); a missing or unknown kind decodes
# to background_task, which holds. The work is what the thread shell reads
# (derivePendingBackgroundWork). Pull request watches live on the thread and are not cut off. A
# payload that is not JSON fails the read, which counts as active while T3 runs. Ceiling: work
# upstream passes over (a turn item a provider task already names) counts too: busy by mistake,
# never idle.
active_threads() {
  sqlite3 -readonly -cmd ".timeout 5000" "$db" "SELECT group_concat(name, ', ') FROM (
    SELECT t.thread_id || ' \"' || replace(t.title, char(10), ' ') || '\"'
        || CASE WHEN t.archived_at IS NULL THEN '' ELSE ' (archived)' END AS name
      FROM orchestration_v2_projection_threads t
      WHERE t.deleted_at IS NULL AND (
        EXISTS (SELECT 1 FROM orchestration_v2_projection_runs r
          WHERE r.thread_id = t.thread_id AND r.status IN ('preparing', 'queued', 'starting', 'running', 'waiting'))
        OR EXISTS (SELECT 1 FROM orchestration_v2_projection_provider_threads p,
            json_each(p.payload_json, '\$.pendingBackgroundTasks') task
          WHERE p.thread_id = t.thread_id
            AND (t.active_provider_thread_id IS NULL OR p.provider_thread_id = t.active_provider_thread_id)
            AND (json_type(task.value, '\$.awaited') = 'true'
              OR COALESCE(json_extract(task.value, '\$.kind'), '') NOT IN ('command', 'monitor')))
        OR EXISTS (SELECT 1 FROM orchestration_v2_projection_turn_items i
          LEFT JOIN orchestration_v2_projection_runs ir ON ir.run_id = i.run_id
          WHERE i.thread_id = t.thread_id
            AND i.status IN ('pending', 'running', 'waiting')
            AND (i.type = 'subagent'
              OR i.type = 'dynamic_tool' AND json_type(i.payload_json, '\$.input.persistent') IS NOT 'true')
            AND (i.run_id IS NULL OR ir.status <> 'rolled_back')))
      ORDER BY t.thread_id)"
}
# The workflow runs a quit would cut off mid-step, read-only, as `workflow <name> run <id>
# "<title>"` joined by ", "; empty when none. A run counts only while code of it runs: the run is
# `running`, or a plain `step` of it runs beside an agent or a question (the run then shows
# `waiting`). One that only waits on an agent, a question, a signal or a sleep is resumed by the
# next server as it is (its agent's thread counts above), and counting it would let one daily run
# hold the install forever. So the upgrade workflow's own launch step
# (evals/fork/upstream-upgrade.ts), which starts this, holds it only until it returns and its run
# ends. While workflows are off no run executes, whatever its row says; only a missing settings.json
# means off, and one that cannot be read (no jq, a file half written) counts as busy. A database
# from before upstream's migration 110 has no runs.
active_runs() {
  local enabled tables
  [ -e "$settings" ] || return 0
  enabled="$(jq -r '.workflowsEnabled == true' "$settings" 2>&1)" || { echo "$settings: $enabled"; return 1; }
  [ "$enabled" = true ] || return 0
  tables="$(sqlite3 -readonly -cmd ".timeout 5000" "$db" "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'workflow_runs'")" || return 1
  [ "$tables" = 1 ] || return 0
  sqlite3 -readonly -cmd ".timeout 5000" "$db" "SELECT group_concat(name, ', ') FROM (
    SELECT 'workflow ' || r.workflow || ' run ' || r.run_id || ' \"' || replace(r.title, char(10), ' ') || '\"' AS name
      FROM workflow_runs r
      WHERE r.ended_at IS NULL AND (r.status = 'running' OR EXISTS (SELECT 1 FROM workflow_steps s
        WHERE s.run_id = r.run_id AND s.status = 'running' AND s.kind = 'step'))
      ORDER BY r.run_id)"
}
# One read: true while a thread or a workflow run is active, and `last` holds what it read (`none`
# when nothing runs).
# With no app and no service nothing can run, whatever the database says (a run a crash left
# `running`, or no -shm file for a read-only connection, which SQLite removes with the last writer).
# Unreadable while T3 runs counts as active.
last=""
busy() {
  local threads runs
  if ! t3_running; then
    [ "$last" = none ] || say "No T3 Code app or service runs, so no run is active."
    last=none
    return 1
  fi
  if threads="$(active_threads 2>&1)" && runs="$(active_runs 2>&1)"; then
    [ -z "$runs" ] || threads="${threads:+$threads, }$runs"
    [ -z "$threads" ] || [ "$threads" = "$last" ] || say "Active: $threads."
    last="$threads"
    [ -n "$threads" ]
  else
    say "Could not read $db or $settings while T3 runs: ${runs:-$threads}"
    last=""
  fi
}
waited=0
blocked=""
so_far="nothing was installed"
pause() {
  if [ -n "$official" ]; then
    if [ "$(date +%s)" -ge "$until" ]; then
      result="FAILED: still waiting at $(date -r "$until" '+%F %T'): ${blocked:-threads/background work active: ${last:-(unread)}}; $so_far"
      # Put off by `repair --unless-serving`, for the same wait.
      [ ! -d "$work/run" ] ||
        result="$result, and an earlier install, of $(cat "$work/run/to"), is still unfinished. When no run is active, run: $official_sh repair"
      exit 1
    fi
    reopen_app
    sleep "$poll"
    return 0
  fi
  if [ "$waited" -ge "$wait_max" ]; then
    result="FAILED: threads/background work still active after ${wait_max}s: ${last:-(unread)}; nothing was installed"
    exit 1
  fi
  sleep "$poll"
  waited=$((waited + poll))
}

# --- --official -----------------------------------------------------------------------------------

# The Mac may sleep while this waits, not while the app is closed or half replaced. -w ends it with
# this job, however that ends.
awake=""
hold_awake() { [ -n "$awake" ] || { caffeinate -i -w $$ & awake=$!; }; }
let_sleep() {
  [ -z "$awake" ] || { kill "$awake" 2>/dev/null || true; wait "$awake" 2>/dev/null || true; }
  awake=""
}
official_step() {
  "$official_sh" "$@" && return 0
  result="FAILED: $(cat "$work/why" 2>/dev/null || echo "official.sh $1 stopped; read the lines above")"
  exit 1
}
# `result` for a repair that failed: what went wrong first, what is down now, and what to run.
repair_failed() { # <what went wrong first>
  local undo down=""
  undo="$(cat "$work/undo-why" 2>/dev/null || echo "it stopped; read the log")"
  case "$undo" in "T3 needs you"*) result="FAILED: $undo"; return ;; esac
  launchctl print "$service_target" >/dev/null 2>&1 || down="the background service is stopped"
  [ -d "$(this_app)" ] || down="${down:+$down and }$(basename "$(this_app)") is missing"
  result="FAILED: $1. Putting T3 right again failed too: ${undo%.}. ${down:+Now $down. }Run: $official_sh repair"
}
# After a failed install: official.sh repairs its own failures, and this is for one that was killed, or
# whose repair failed.
put_right() { # <what the result says first>
  local why
  why="$1$(cat "$work/why" 2>/dev/null || echo "official.sh stopped; read the log")"
  if "$official_sh" repair; then result="FAILED: $why"; else repair_failed "${why%.}"; fi
}
# An app this run quit opens again for a wait, which may last hours. One that is still closing holds
# that until the next look.
reopen_app() {
  [ -n "$reopen" ] && [ -z "$(apps_running)" ] || return 0
  say "Opening the app again for the wait."
  if open "$(this_app)"; then rm -f "$work/quit"; else say "Could not open $(this_app)."; fi
  reopen=""
}
# A password window holds the app's quit, and may be the owner at work.
password_window() {
  pgrep -x SecurityAgent >/dev/null || return 1
  blocked="a password window is open"
}
# Asks every app to quit and waits a minute for each to be gone; says in `blocked` why not.
quit_apps() {
  local id still=""
  for id in $bundles; do
    app_running "$id" || continue
    say "Quitting $id."
    reopen=yes
    # For the job after this one, should this one be killed: no other would open the app again.
    : >"$work/quit"
    osascript -e "tell application id \"$id\" to quit" || { blocked="$id did not take the quit"; return 1; }
  done
  for _ in $(seq 60); do
    still="$(apps_running)"
    [ -n "$still" ] || return 0
    sleep 1
  done
  blocked="still running a minute after the quit:$still"
  return 1
}
# Opens the app and puts what it shows into `result`. No trace of a start is said, never taken as fine.
open_app() { # <what was done>
  local seen
  if ! seen="$("$official_sh" start)"; then
    result="FAILED: $1, but the app did not open"
    exit 1
  fi
  reopen=""
  rm -f "$work/quit"
  case "$seen" in
    ours) result="SUCCESS: $1; our screens show" ;;
    theirs)
      result="FAILED: $1, but the app shows upstream's screens and not ours ($HOME/.t3/fork-web)"
      exit 1
      ;;
    *) result="SUCCESS: $1; not checked whether our screens show: the app's trace has no start" ;;
  esac
}
official_job() {
  local idle tries
  mkdir -p "$work"
  rm -f "$work/why" "$work/notes" "$work/installed" "$work/touched"
  from="$(jq -r '.activeVersion // empty' "$HOME/.t3/runtime/service-state.json" 2>/dev/null || true)"
  result="RUNNING: preparing or waiting"
  write_result
  result="FAILED: stopped before it finished; read the log"
  # A job that was killed after it quit the app: this one opens it again, for its wait or on its way out.
  [ ! -e "$work/quit" ] || reopen=yes
  hold_awake
  # Whatever would stop a server that answers waits, as `install` does it then, with no run active.
  "$official_sh" repair --unless-serving || { repair_failed "an earlier install was not finished"; exit 1; }
  # That was this very build, of a job that was killed: it is in, and a second install would stop T3 again.
  if [ -z "$switch" ] && [ "$(cat "$work/installed" 2>/dev/null)" = "$version" ]; then
    # Its server answered before the kill. Whether it does now is asked again, as an install asks.
    "$official_sh" serves "$version" || {
      result="FAILED: $version is in, but its server does not answer now; ask an agent to look (FORK.md, \"T3 needs you\")"
      exit 1
    }
    open_app "installed $version"
    return 0
  fi
  official_step prepare "$version" --job ${switch:+--switch}
  let_sleep
  say "Waiting until no run is active (polling every ${poll}s, until $(date -r "$until" '+%F %T'))."
  while :; do
    # As below: two reads in a row. The deadline may fall between them, so what held the last try
    # stays the reason until a run is active.
    idle=0
    while :; do
      if busy; then
        idle=0
        blocked=""
      elif [ "$last" = none ]; then
        break
      else
        idle=$((idle + 1))
        [ "$idle" -lt 2 ] || break
        password_window || : "${blocked:=no run was active at the last look, and an install takes two such looks in a row}"
      fi
      pause
    done
    if password_window; then
      say "Waiting: $blocked."
      pause
      continue
    fi
    hold_awake
    official_step check
    # Hours may have passed since: the same checks, with everything still running.
    official_step prepare "$version" --job ${switch:+--switch}
    # The look at the database takes a minute or more, and no app closes on a run that began in it.
    if busy; then
      let_sleep
      blocked=""
      pause
      continue
    fi
    if ! quit_apps; then
      say "Waiting: $blocked."
      let_sleep
      pause
      continue
    fi
    if busy; then
      say "A run started while the apps quit; waiting again."
      let_sleep
      blocked=""
      pause
      continue
    fi
    break
  done

  # Whatever happens from here, an app opens again: this Mac's, as `finish` finds it.
  reopen=yes
  if ! "$official_sh" install "$version" --prepared ${role:+--role "$role"}; then
    put_right ""
    # Says so only when the server answered after all, and the repair finished this install.
    [ "$(cat "$work/installed" 2>/dev/null)" = "$version" ] || exit 1
  fi
  open_app "installed $version"
  if [ -n "$switch" ]; then
    so_far="installed $version, but the second replacement did not start"
    # What a signal leaves as the result, up to the last open: the first open's SUCCESS would hide it.
    result="FAILED: installed $version, but the job was stopped before the app was replaced a second time and open again"
    say "Replacing the app once more, as a night's install does."
    for tries in 1 2 3; do
      while password_window; do
        say "Waiting: $blocked."
        let_sleep
        pause
      done
      hold_awake
      if quit_apps; then break; fi
      [ "$tries" -lt 3 ] || { result="FAILED: $so_far: $blocked"; exit 1; }
    done
    reopen=yes
    if ! "$official_sh" again "$version"; then
      put_right "installed $version, but the second replacement failed, so nights stay refused: "
      exit 1
    fi
    open_app "installed $version and replaced the app twice"
  fi
}
if [ -n "$official" ]; then
  official_job
  exit 0
fi

# --- Tundra ---------------------------------------------------------------------------------------

say "Waiting until no run is active (polling every ${poll}s, for at most ${wait_max}s)."
while :; do
  # Idle is two reads in a row, `poll` seconds apart, that find no active run: a run that just
  # ended may hand over to a queued one. With nothing running at all, no run can hand over.
  idle=0
  while :; do
    if busy; then idle=0; elif [ "$last" = none ]; then break; else idle=$((idle + 1)); fi
    [ "$idle" -lt 2 ] || break
    pause
  done

  # The approved build, before anything is quit or stopped: install.sh would refuse it only then.
  if [ -n "$version" ] && [ ! -f "$repo/release/Tundra-$version-arm64.zip" ]; then
    result="FAILED: no build $version in $repo/release; nothing was installed"
    exit 1
  fi
  # install.sh's check, for the zip it would take.
  zip="$repo/release/Tundra-$version-arm64.zip"
  [ -n "$version" ] || zip="$(ls -t "$repo"/release/Tundra-*-arm64.zip 2>/dev/null | head -1 || true)"
  why="$([ -z "$zip" ] || older_than_installed "$(basename "${zip#*/Tundra-}" -arm64.zip)")"
  [ -z "$why" ] || { result="FAILED: $why; nothing was installed"; exit 1; }
  for id in $bundles; do
    app_running "$id" || continue
    say "Quitting $id."
    reopen=yes
    osascript -e "tell application id \"$id\" to quit" ||
      { result="FAILED: $id did not take the quit (osascript failed); nothing was installed"; exit 1; }
  done
  # An app asked to quit can still be saving, and its helpers can outlive it; install.sh refuses
  # while either runs. Only watched: nothing is killed by name.
  for _ in $(seq 60); do
    still="$(apps_running)"
    [ -n "$still" ] || break
    sleep 1
  done
  if [ -n "$still" ]; then
    result="FAILED: still running after 60s:$still; nothing was installed"
    exit 1
  fi

  # A run can start while the apps quit (a queued one, or one on the service, which needs no app):
  # one more read right before the service stops, and back to waiting if one did.
  if busy; then
    say "A run started while the apps quit; waiting again."
    pause
    continue
  fi
  stopped=""
  if launchctl print "$service_target" >/dev/null 2>&1; then
    launchctl bootout "$service_target" ||
      { result="FAILED: could not stop the background service ($service_target); nothing was installed"; exit 1; }
    stopped=yes
    say "Stopped the background service."
  fi
  break
done

say "Running install.sh."
status=0
"$repo/scripts/fork/install.sh" ${stopped:+--service-stopped} ${role:+--role "$role"} ${version:+--version "$version"} || status=$?
if [ "$status" -eq 0 ]; then
  result="SUCCESS: install.sh finished"
  # install.sh copies the workflow only once a role is recorded, and says so in the lines above.
  [ -s "$HOME/.t3/workflows/upstream-upgrade.role" ] ||
    result="$result; the upgrade workflow was not copied: no role (install again with --role upgrader|installer)"
  reopen=""
else
  result="FAILED: install.sh exited $status; read its lines above"
  # Tundra opens again whatever install.sh did: the new build, or the one it put back.
  reopen=yes
fi
