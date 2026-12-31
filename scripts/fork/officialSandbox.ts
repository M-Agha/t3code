// oxlint-disable effecttsgo/node-builtin-import -- a test's sandbox is folders, stand-ins and child processes.
// Fork-only. A Mac in a folder for official.test.ts: its own HOME, /Applications and repo, an old
// install and a prepared new one, and stand-ins, first on PATH, for every command that changes
// something or asks macOS. `step` in each counts it, so a test can fail or kill the script at any one.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

export const OLD = {
  fork: "0.1.19-fork.20261226.6800.20261226010000",
  app: "0.1.19-nightly.20261226.6800",
};
export const NEW = {
  fork: "0.1.19-fork.20261227.6872.20261227010000",
  app: "0.1.19-nightly.20261227.6872",
};
export const APP = "T3 Code (Nightly).app";
const repoRoot = new URL("../../", import.meta.url).pathname;
const label = "com.t3tools.t3code.service";

const put = (file: string, text: string, mode = 0o644) => {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, text, { mode });
};
const sh = (command: string, cwd: string) =>
  NodeChildProcess.execFileSync("/bin/sh", ["-ec", command], { cwd, stdio: "pipe" });

// Counts one step and, at STEP_AT, fails instead of running or kills the whole process group, which
// `run` below makes the script's own. The group is checked first: `kill 0` in the test's own group
// would end the test.
const step = `
if [ -n "\${STEP_HOW:-}" ]; then
  n=0; [ ! -e "$HOME/steps" ] || read -r n <"$HOME/steps"
  n=$((n + 1))
  echo "$n" >"$HOME/steps"
  echo "$n \${0##*/} $*" >>"$HOME/steps.log"
  if [ "$n" = "\${STEP_AT:-}" ]; then
    [ "$(ps -o pgid= -p $$ | tr -d ' ')" = "$(cat "$HOME/pgid")" ] || { echo "not the script's group" >&2; exit 99; }
    case "$STEP_HOW" in fail) exit 1 ;; *) kill -"$STEP_HOW" 0; /bin/sleep 5 ;; esac
  fi
fi`;
// What else happens on this Mac when a command runs: a case's own lines (`Box.on`), read by the
// stand-in before its work, with its arguments.
// `cut` in one is a power cut: all of the script's own process group ends at once, and nothing after.
export const cut = `[ "$(ps -o pgid= -p $$ | tr -d ' ')" = "$(cat "$HOME/pgid")" ] && kill -KILL 0`;
const hook = `[ ! -e "$HOME/on/\${0##*/}" ] || . "$HOME/on/\${0##*/}"`;
const standIns: Record<string, string> = {
  codesign:
    'echo "codesign $*" >>"$HOME/calls"; for app in "$@"; do :; done\ncase "$*" in *ARK85ZXQ4Z*) ;; *) exit 1 ;; esac\n[ ! -e "$HOME/badly-signed" ]',
  spctl: '[ ! -e "$HOME/not-notarized" ]',
  // The server answers with its own version while the service is loaded, unless it is a mute one.
  curl: [
    'for url in "$@"; do :; done',
    'case "$url" in',
    "  */.well-known/t3/environment)",
    '    v="$(jq -r .activeVersion "$HOME/.t3/runtime/service-state.json")"',
    '    [ -e "$HOME/service-loaded" ] && [ ! -e "$HOME/mute-$v" ] || exit 7',
    '    echo "{\\"serverVersion\\":\\"$v\\"}" ;;',
    '  https://api.github.com/*) cat "$HOME/release.json" ;;',
    '  https://github.com/*) while [ "$1" != -o ]; do shift; done; cp "$HOME/download.zip" "$2" ;;',
    "  *) exit 6 ;;",
    "esac",
  ].join("\n"),
  launchctl: [
    'echo "launchctl $*" >>"$HOME/calls"',
    'case "$*" in',
    '  print*) [ -e "$HOME/service-loaded" ] ;;',
    '  bootout*code.service) rm "$HOME/service-loaded" ;;',
    '  bootstrap*code.service.plist) touch "$HOME/service-loaded" ;;',
    "esac",
  ].join("\n"),
  lsregister: 'echo "lsregister $*" >>"$HOME/calls"',
  // Opening the app writes the trace a real start writes: ours only when the setting names a folder.
  open: [
    'echo "open $*" >>"$HOME/calls"',
    '[ ! -e "$HOME/open-fails" ] || exit 1',
    'case "$1" in *Tundra.app) echo com.t3tools.t3code.fork ;; *) echo com.t3tools.t3code ;; esac >"$HOME/app-running"',
    'logs="$HOME/.t3/userdata/logs"; mkdir -p "$logs"; now="$(date +%s)000000000"',
    '[ ! -e "$HOME/no-trace" ] || exit 0',
    'if [ "$(jq -r ".customFrontend.directory // empty" "$HOME/.t3/userdata/desktop-settings.json")" != "" ] && [ ! -e "$HOME/drops-folder" ]; then',
    '  echo "{\\"name\\":\\"desktop.customFrontend.activate\\",\\"traceId\\":\\"new\\",\\"startTimeUnixNano\\":\\"$now\\"}" >"$logs/desktop.trace.ndjson.1"',
    "fi",
    'echo "{\\"name\\":\\"desktop.startup\\",\\"traceId\\":\\"new\\",\\"startTimeUnixNano\\":\\"$now\\"}" >"$logs/desktop.trace.ndjson"',
  ].join("\n"),
  osascript: [
    'echo "osascript $*" >>"$HOME/calls"',
    'case "$2" in',
    '  *"is running") [ "$2" = "application id \\"$(cat "$HOME/app-running" 2>/dev/null)\\" is running" ] && echo true || echo false ;;',
    '  *"to quit") [ ! -s "$HOME/quit-refusals" ] || { sed -i "" 1d "$HOME/quit-refusals"; exit 1; }; rm -f "$HOME/app-running" ;;',
    "esac",
  ].join("\n"),
  pgrep: [
    'case "$*" in',
    '  *SecurityAgent*) [ -s "$HOME/password-window" ] && sed -i "" 1d "$HOME/password-window" ;;',
    '  *) [ -e "$HOME/app-running" ] && echo 1 ;;',
    "esac",
  ].join("\n"),
  brew: '[ "$1" = --prefix ] && echo "$HOME/brew"',
  // $HOME/awake is there as long as it holds the Mac awake: until it is killed or its -w pid ends.
  caffeinate: [
    'echo "caffeinate $*" >>"$HOME/calls"',
    `trap 'rm -f "$HOME/awake"; exit' TERM EXIT`,
    'touch "$HOME/awake"',
    'while kill -0 "$3" 2>/dev/null; do /bin/sleep 0.05; done',
  ].join("\n"),
  sleep: ":",
  mise: 'shift 3\nexec "$@"',
};
// Commands that only change files: the real ones, counted.
for (const tool of ["chmod", "cp", "ditto", "find", "mkdir", "mv", "rm", "sqlite3"]) {
  standIns[tool] =
    `exec ${["ditto", "find", "sqlite3"].includes(tool) ? "/usr/bin" : "/bin"}/${tool} "$@"`;
}

// A runtime's t3: `service install` writes what bootService.ts writes, starts the service and, as the
// real server does first, migrates the database when this version has a migration. `login` is no real
// command: launchd starting that server from its unit. It fails without a database, where the real one
// would start on an empty one.
const runtime = (version: string, migrates: boolean) => `#!/bin/bash
${step}
${hook}
db="$HOME/.t3/userdata/statev2.sqlite"
serve() {
  touch "$HOME/service-loaded"
  ! ${migrates} || /usr/bin/sqlite3 "$db" "insert into events select 3 where not exists (select 1 from events where x = 3); insert or ignore into orchestration_v2_projection_messages values ('said-${version}', 't1', 'assistant')"
  # A migration that changes rows and no table: its list alone says it ran.
  if ${migrates} && [ -e "$HOME/data-migration" ]; then
    /usr/bin/sqlite3 "$db" "insert into $(cat "$HOME/data-migration") values (2, 'data')"
  fi
  if ${migrates} && [ ! -e "$HOME/no-migration" ] && [ "$(/usr/bin/sqlite3 "$db" "select count(*) from effect_sql_migrations where migration_id = 2")" = 0 ]; then
    /usr/bin/sqlite3 "$db" "begin; alter table events add column more text; insert into effect_sql_migrations values (2, 'more'); commit;"
  fi
}
case "$1 \${2:-}" in
  "login ") [ -s "$db" ] && serve ;;
  "service install")
    echo "t3 ${version} $*" >>"$HOME/calls"
    [ ! -e "$HOME/service-fails-${version}" ] || exit 1
    [ ! -e "$HOME/service-hangs-${version}" ] || exec /bin/sleep 20
    printf '{"protocol":4,"activeVersion":"${version}"}' >"$HOME/.t3/runtime/service-state.json"
    echo '{"origin":"http://127.0.0.1:1"}' >"$HOME/.t3/userdata/server-runtime.json"
    echo "<plist/>" >"$HOME/Library/LaunchAgents/${label}.plist"
    serve ;;
  "thread list") [ ! -e "$HOME/forgets-threads-${version}" ] || exit 0; /usr/bin/sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "select thread_id || '  idle  ' || title from orchestration_v2_projection_threads" ;;
  "install ")
    echo "t3 ${version} install into '$T3CODE_INSTALL_BIN_DIR'" >>"$HOME/calls"
    mkdir -p "$T3CODE_INSTALL_BIN_DIR"
    printf '#!/bin/sh\\nexec "%s" "$@"\\n' "$0" >"$T3CODE_INSTALL_BIN_DIR/t3"
    chmod 755 "$T3CODE_INSTALL_BIN_DIR/t3"
    [ -e "$HOME/not-recorded" ] || echo "$(cd "$T3CODE_INSTALL_BIN_DIR" && pwd -P)/t3" >>"$HOME/.t3/runtime/launchers" ;;
esac
`;
const plist = (version: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`;
const app = (dir: string, version: string) => {
  put(`${dir}/Contents/Info.plist`, plist(version));
  put(`${dir}/Contents/Resources/app.asar`, `app ${version}`);
};
const screens = (dir: string, version: string) => {
  put(`${dir}/index.html`, `<script src="/assets/${version}.js"></script>`);
  put(`${dir}/assets/${version}.js`, `pk_live_test ${version}`);
};

export class Box {
  readonly root: string;
  repo: string;
  readonly home: string;
  readonly t3: string;
  readonly work: string;
  readonly lock: string;
  job: Record<string, string> = {};
  constructor(root: string, repo: string) {
    this.root = root;
    this.repo = repo;
    this.home = `${root}/home`;
    this.t3 = `${this.home}/.t3`;
    this.work = `${this.t3}/fork-install`;
    this.lock = `${this.home}/Library/Logs/T3 Code (Fork)/auto-install.lock`;
  }
  file(name: string, text = "") {
    put(`${this.home}/${name}`, text);
  }
  on(command: string, lines: string) {
    this.file(`on/${command}`, `${lines}\n`);
  }
  has(path: string) {
    return NodeFS.existsSync(`${this.root}/${path}`);
  }
  read(path: string) {
    const file = `${this.root}/${path}`;
    return NodeFS.existsSync(file)
      ? NodeFS.readFileSync(file, "utf8").replaceAll(this.root, "<box>")
      : undefined;
  }
  json(path: string) {
    return JSON.parse(this.read(path) ?? "null");
  }
  calls() {
    return (this.read("home/calls") ?? "").split("\n").filter(Boolean);
  }
  steps() {
    // A statement over several lines is one step.
    return (this.read("home/steps.log") ?? "").split("\n").filter((line) => /^\d+ /.test(line));
  }
  settings(change: Record<string, unknown>) {
    const file = "home/.t3/userdata/desktop-settings.json";
    put(
      `${this.root}/${file}`,
      JSON.stringify({ ...this.json(file), ...change }).replaceAll("<box>", this.root),
    );
  }
  remove(path: string) {
    NodeFS.rmSync(`${this.root}/${path}`, { recursive: true, force: true });
  }
  sql(statement: string) {
    const db = new NodeSqlite.DatabaseSync(`${this.t3}/userdata/statev2.sqlite`);
    db.exec(statement);
    db.close();
  }
  // A message in thread t1, as `role` writes one.
  says(id: string, role = "user") {
    this.sql(`insert into orchestration_v2_projection_messages values ('${id}', 't1', '${role}')`);
  }
  // The Mac starts again: launchd starts the server its unit names, whose version this returns.
  login(): string {
    const version = this.json("home/.t3/runtime/service-state.json").activeVersion;
    NodeChildProcess.execFileSync(`${this.t3}/runtime/versions/${version}/t3`, ["login"], {
      env: { HOME: this.home, PATH: process.env.PATH },
      stdio: "pipe",
    });
    return version;
  }
  // Scripts, builds and stand-ins of its own, for a case that changes one.
  ownRepo() {
    sh(`cp -Rc '${this.repo}' '${this.root}/repo'`, this.root);
    this.repo = `${this.root}/repo`;
    return this.repo;
  }
  // Before the first official install: Tundra, and nothing of the official app's but its settings.
  // Homebrew's uninstall took the Nightly this Mac had, unless one was put there by hand.
  onTundra({ nightly = false } = {}) {
    if (!nightly) this.remove(`Applications/${APP}`);
    app(`${this.root}/Applications/Tundra.app`, OLD.fork);
    for (const path of [`${this.t3}/fork-web`, `${this.t3}/workflows/desktop-app.mode`]) {
      NodeFS.rmSync(path, { recursive: true, force: true });
    }
    NodeFS.rmSync(`${this.work}/job-proved`, { force: true });
    this.settings({ customFrontend: undefined });
  }
  // Makes the test the job: it holds the install lock, and the scripts it runs go on under it.
  asJob() {
    const began = NodeChildProcess.execFileSync(
      "/bin/ps",
      ["-o", "lstart=", "-p", `${process.pid}`],
      {
        encoding: "utf8",
        env: { LC_ALL: "C", TZ: "UTC" },
      },
    );
    NodeFS.mkdirSync(NodePath.dirname(this.lock), { recursive: true });
    NodeFS.rmSync(this.lock, { force: true });
    const holder = `${process.pid} ${began.trim().replace(/\s+/g, " ")}`;
    NodeFS.symlinkSync(holder, this.lock);
    this.job = { T3_FORK_LOCK: holder };
  }
  endJob() {
    NodeFS.rmSync(this.lock);
    this.job = {};
  }
  run(script: string, args: ReadonlyArray<string>, env: Record<string, string> = {}) {
    // The script in a group of its own, named in a file, for `step`'s kill.
    const own = 'setpgrp(0, 0); open(F, ">", "$ENV{HOME}/pgid"); print F $$; close(F); exec @ARGV';
    return new Promise<{ code: number | null; out: string }>((resolve, reject) => {
      const child = NodeChildProcess.spawn(
        "/usr/bin/perl",
        ["-e", own, `${this.repo}/scripts/fork/${script}`, ...args],
        {
          // A script that waits for something that never comes must not outlive the test.
          timeout: 50_000,
          killSignal: "SIGKILL",
          env: {
            HOME: this.home,
            // The node this runs under: a version manager's shim finds its own by the real HOME.
            PATH: `${this.repo}/bin:${NodePath.dirname(process.execPath)}:${process.env.PATH}`,
            T3_FORK_APPLICATIONS_DIR: `${this.root}/Applications`,
            T3_FORK_TOOLS_DIR: `${this.repo}/bin`,
            // install.sh's, which would else be the system's own.
            T3_FORK_LSREGISTER: `${this.repo}/bin/lsregister`,
            T3_FORK_ANSWER_WAIT: "0",
            T3_FORK_LOOK_WAIT: "0",
            T3_FORK_REPAIR_WAIT: "0",
            T3_FORK_SPARE_KB: "0",
            ...this.job,
            ...env,
          },
        },
      );
      let out = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (out += chunk));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, out }));
    });
  }
  official(args: ReadonlyArray<string>, env?: Record<string, string>) {
    return this.run("official.sh", args, env);
  }
  // Everything an install changes that the owner would notice, with the box's own path taken out.
  state() {
    const db = new NodeSqlite.DatabaseSync(`${this.t3}/userdata/statev2.sqlite`);
    const database = {
      schema: db.prepare("select group_concat(sql) as text from sqlite_master").get()?.["text"],
      migrations: db.prepare("select count(*) as n from effect_sql_migrations").get()?.["n"],
      forkMigrations: db.prepare("select count(*) as n from fork_sql_migrations").get()?.["n"],
      events: db.prepare("select count(*) as n from events").get()?.["n"],
      messages: db
        .prepare("select message_id from orchestration_v2_projection_messages order by 1")
        .all()
        .map((row) => row["message_id"]),
      ok: db.prepare("pragma integrity_check").get()?.["integrity_check"],
    };
    db.close();
    const web = `${this.t3}/fork-web`;
    return {
      app: this.read(`Applications/${APP}/Contents/Resources/app.asar`),
      desktopSettings: this.json("home/.t3/userdata/desktop-settings.json"),
      clientSettings: this.json("home/.t3/userdata/client-settings.json"),
      shim: this.read("home/.t3/bin/t3"),
      screens: NodeFS.existsSync(web) ? NodeFS.readdirSync(`${web}/assets`) : undefined,
      mode: this.read("home/.t3/workflows/desktop-app.mode"),
      server: this.json("home/.t3/runtime/service-state.json")?.activeVersion,
      running: this.has("home/service-loaded"),
      database,
      unfinished: ["run", "run.new", "stopped"].filter((name) =>
        NodeFS.existsSync(`${this.work}/${name}`),
      ),
    };
  }
}

// One Mac on the official app at OLD with NEW built, made once and cloned for each case.
export const template = () => {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-official-")),
  );
  // One set of scripts and stand-ins for every box: macOS scans each new executable file the first
  // time it runs, and copies per box made that most of the test's time.
  const repo = `${root}/repo`;
  const box = new Box(`${root}/template`, repo);
  for (const file of [
    "official.sh",
    "install.sh",
    "auto-install.sh",
    "seed-runtime.sh",
    "install-common.sh",
  ]) {
    const to = `${repo}/scripts/fork/${file}`;
    put(to, NodeFS.readFileSync(`${repoRoot}scripts/fork/${file}`, "utf8"), 0o755);
  }
  put(`${repo}/evals/fork/upstream-upgrade.ts`, "// the new workflow\n");
  put(`${repo}/evals/fork/overnight.ts`, "// the new nights\n");
  put(`${repo}/package.json`, '{"engines":{"node":"26.13.1"}}');
  for (const [name, body] of Object.entries(standIns)) {
    put(`${repo}/bin/${name}`, `#!/bin/bash\n${step}\n${hook}\n${body}\n`, 0o755);
  }

  app(`${box.root}/Applications/${APP}`, OLD.app);
  screens(`${box.t3}/fork-web`, OLD.fork);
  const old = `${box.t3}/runtime/versions/${OLD.fork}`;
  put(`${repo}/t3-old`, runtime(OLD.fork, false), 0o755);
  NodeFS.mkdirSync(old, { recursive: true });
  NodeFS.symlinkSync(`${repo}/t3-old`, `${old}/t3`);
  put(`${old}/.install-complete`, `${OLD.fork}\n`);
  screens(`${old}/client`, OLD.fork);
  put(`${box.t3}/runtime/service-state.json`, `{"protocol":4,"activeVersion":"${OLD.fork}"}`);
  put(`${box.t3}/userdata/server-runtime.json`, '{"origin":"http://127.0.0.1:1"}');
  put(`${box.home}/Library/LaunchAgents/${label}.plist`, "<plist/>");
  put(`${box.home}/service-loaded`, "");
  put(`${box.t3}/workflows/desktop-app.mode`, "official\n");
  put(`${box.t3}/workflows/upstream-upgrade.role`, "upgrader\n");
  put(`${box.t3}/workflows/upstream-upgrade.ts`, "// the old workflow\n");
  put(`${box.t3}/bin/t3`, "#!/bin/sh\n# the shim from before\n", 0o755);
  put(`${box.work}/job-proved`, "");
  put(
    `${box.t3}/userdata/desktop-settings.json`,
    '{"localEnvironmentEnabled":false,"updateChannel":"latest","updateChannelConfiguredByUser":true}',
  );
  put(`${box.t3}/userdata/client-settings.json`, '{"wordWrap":true}');
  const db = new NodeSqlite.DatabaseSync(`${box.t3}/userdata/statev2.sqlite`);
  db.exec(`pragma journal_mode = wal;
    create table effect_sql_migrations (migration_id integer, name text);
    insert into effect_sql_migrations values (1, 'first');
    create table fork_sql_migrations (migration_id integer, name text);
    insert into fork_sql_migrations values (1, 'first');
    create table events (x integer);
    create table orchestration_v2_projection_messages (message_id text primary key, thread_id text, role text);
    insert into orchestration_v2_projection_messages values ('m1', 't1', 'user');
    insert into events values (1), (2);
    create table orchestration_v2_projection_threads (thread_id text, project_id text, title text,
      updated_at text, archived_at text, deleted_at text, payload_json text);
    insert into orchestration_v2_projection_threads values
      ('t1', 'p1', 'One', '2026-12-27', null, null, '{"lineage":{}}'),
      ('t2', 'p1', 'Child', '2026-12-28', null, null, '{"lineage":{"relationshipToParent":"subagent"}}');
    alter table orchestration_v2_projection_threads add column active_provider_thread_id text;
    create table orchestration_v2_projection_runs (run_id text, thread_id text, status text);
    create table orchestration_v2_projection_provider_threads (provider_thread_id text, thread_id text, payload_json text);
    create table orchestration_v2_projection_turn_items (thread_id text, run_id text, type text, status text, payload_json text);`);
  db.close();

  const made = `${root}/made`;
  app(`${made}/${APP}`, NEW.app);
  const stem = `t3-${NEW.fork}-darwin-arm64`;
  put(`${repo}/t3-new`, runtime(NEW.fork, true), 0o755);
  screens(`${made}/${stem}/client`, NEW.fork);
  NodeFS.symlinkSync(`${repo}/t3-new`, `${made}/${stem}/t3`);
  const zip = `T3-Code-${NEW.app}-arm64.zip`;
  sh(
    `mkdir -p '${repo}/release/upstream'
     tar -czf '${repo}/release/${stem}.tar.gz' ${stem}
     ditto -c -k --keepParent '${APP}' '${repo}/release/upstream/${zip}'
     shasum -a 256 '${repo}/release/upstream/${zip}' | cut -d' ' -f1 >'${repo}/release/upstream/${zip}.sha256'`,
    made,
  );
  let count = 0;
  const clone = (of: Box) => {
    const to = `${root}/box-${++count}`;
    sh(`cp -Rc '${of.root}' '${to}'`, root);
    const made = new Box(to, repo);
    // The one file that names the box: the app wants the folder's real path.
    made.settings({ customFrontend: { directory: `${made.t3}/fork-web` } });
    made.job = of.job;
    return made;
  };
  return {
    box: () => clone(box),
    clone,
    drop: (of: Box) => NodeFS.rmSync(of.root, { recursive: true, force: true }),
    remove: () => NodeFS.rmSync(root, { recursive: true, force: true }),
  };
};
