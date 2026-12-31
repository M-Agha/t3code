// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- A one-shot fork tool; synchronous Node APIs keep it small.
// The morning half of the overnight run (FORK.md, "The overnight run"): puts in the build that a night
// left, and tells the owner how the night went. launchd starts it every ten minutes; it does what is due
// and ends, so a kill, a restart or a sleep costs ten minutes. All it knows is on the disk.
//   node scripts/fork/morning.ts
// T3_FORK_NOW, in seconds since 1970, is for its test.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import { gitTry } from "./git.ts";
import { lost } from "./losses.ts";
import { beganAt, clearNights, lockNights } from "./trial.ts";

const HOME = NodeFS.realpathSync(NodeOS.homedir());
const NIGHTS = NodePath.join(HOME, ".t3/fork-night");
const CANDIDATES = NodePath.join(NIGHTS, "candidates");
const WORK = NodePath.join(HOME, ".t3/fork-install");
const USERDATA = NodePath.join(HOME, ".t3/userdata");
const DATABASE = NodePath.join(USERDATA, "statev2.sqlite");
/** The nights' own clone, whose git this script asks. */
const CLONE = NodePath.join(HOME, "repos/t3code-night");
process.env["GIT_DIR"] = NodePath.join(CLONE, ".git");
// A connection that stops answering ends, where git alone would wait for ever.
process.env["GIT_SSH_COMMAND"] =
  "ssh -o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=4";

/** The commit whose list the owner got last. */
const TOLD = NodePath.join(NIGHTS, "told");
/** The last version that a night put in, and the commit of the last one that went back, which no night builds again. */
const LAST = NodePath.join(NIGHTS, "last");
const UNDONE = NodePath.join(NIGHTS, "undone");
/** What the owner must know while T3 cannot say it; the Board reads it. */
const DOWN = NodePath.join(NIGHTS, "t3-down");

/** `night.json`: how far a night came, as the workflow writes it. */
interface Night {
  readonly state: "running" | "candidate" | "held" | "nothing";
  readonly step: string;
  /** Its workflow run in T3. */
  readonly run: string;
  readonly why?: string;
  /** The merge that fork/main is to become. */
  readonly commit?: string;
  /** What only the owner can decide. */
  readonly question?: string;
  readonly notes?: ReadonlyArray<string>;
}
/** `candidate.json`, in a folder named by its commit and laid out like a checkout. */
interface Candidate {
  readonly commit: string;
  readonly version: string;
  /** Of the archive that was tried. */
  readonly sha256: string;
}
/** auto-install.sh's `result.json`. */
interface Result {
  readonly outcome: "RUNNING" | "SUCCESS" | "FAILED";
  readonly reason: string;
  readonly from: string;
  readonly to: string;
  readonly at: number;
  readonly touched: boolean;
  readonly notes: ReadonlyArray<string>;
}
/** `morning.json`: what this script did for a night. */
interface Morning {
  /** The install that was started and has not ended; `again`: once more, as one was cut off. */
  readonly tried?: Candidate & { readonly at: number; readonly again: boolean };
  /** Why nothing was put in so far. */
  readonly why?: string | undefined;
  /** How an install ended. */
  readonly ended?: {
    readonly line: string;
    /** The commit of what ran before, and of what runs now where that is new. */
    readonly from?: string | undefined;
    readonly to?: string;
    readonly lost?: boolean;
  };
  readonly thread?: string;
  /** Whether the thread has how the install ended. */
  readonly toldEnd?: boolean;
  /** The short version that the report's agent was asked for. */
  readonly asked?:
    | { readonly times: number; readonly at: number; readonly from: string; readonly to: string }
    | undefined;
}

const read = (...path: string[]): string => {
  const file = NodePath.join(...path);
  return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8").trim() : "";
};
const readJson = <A>(...path: string[]): A | null => JSON.parse(read(...path) || "null");
/** In one step: a kill leaves the old text or the new one. */
const write = (file: string, text: string): void => {
  NodeFS.writeFileSync(`${file}.new`, `${text}\n`);
  NodeFS.renameSync(`${file}.new`, file);
};

const now = Number(process.env["T3_FORK_NOW"] ?? Math.floor(Date.now() / 1000));
const clock = new Date(now * 1000);
const at = (hour: number, minute = 0): number => hour * 60 + minute;
const minute = at(clock.getHours(), clock.getMinutes());
const between = (from: number, to: number): boolean => minute >= from && minute < to;
/** A night begins at 22:00. A build may go in from 06:40 to 10:00. */
const [BEGINS, OPENS, CLOSES] = [at(22), at(6, 40), at(10)];
/** Another job of this Mac's loses its answer when something heavy starts beside it. */
const quiet = between(at(3, 25), at(3, 37)) || between(at(6, 25), at(6, 37));
const over = between(CLOSES, BEGINS);
const began = new Date(clock);
if (minute < BEGINS) began.setDate(began.getDate() - 1);
const night = NodePath.join(NIGHTS, began.toLocaleDateString("sv-SE"));

/** The switch: no file, and nothing runs and nothing is told. Its lines change what a night does. */
const switchFile = NodePath.join(NIGHTS, "on");
const DAYS = "mon tue wed thu fri sat sun";
const settings = read(switchFile);
const nights = /^nights: *(.+)$/m.exec(settings)?.[1] ?? DAYS;
const land = /^land: *yes$/m.test(settings);

/** Both read by `main`, so that one which nobody can read is told of too. */
let make: Night | null = null;
let morning: Morning = {};
const mark = (change: Morning): void => {
  morning = { ...morning, ...change };
  NodeFS.mkdirSync(night, { recursive: true });
  write(NodePath.join(night, "morning.json"), JSON.stringify(morning));
};

/** The Nightly's number and the build's stamp, in that order of weight. */
const numbersOf = (version: string): [number, number] => {
  const [, nightly, stamp] = /\.(\d+)\.(\d+)$/.exec(version) ?? [];
  return [Number(nightly), Number(stamp)];
};
const buildOf = (version: string): string => `build ${numbersOf(version)[0]}`;
const isOlder = (one: string, other: string): boolean => {
  const [[nightly, stamp], [than, its]] = [numbersOf(one), numbersOf(other)];
  return nightly < than || (nightly === than && stamp < its);
};
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The builds that wait, the newest last. One without its file is none: it is not whole yet, or dropped. */
const candidates = (): Candidate[] =>
  (NodeFS.existsSync(CANDIDATES) ? NodeFS.readdirSync(CANDIDATES) : [])
    .flatMap((commit) => {
      const file = readJson<Omit<Candidate, "commit">>(CANDIDATES, commit, "candidate.json");
      return file === null ? [] : [{ ...file, commit }];
    })
    .toSorted((one, other) => (isOlder(one.version, other.version) ? -1 : 1));
const drop = ({ commit }: Candidate): void =>
  NodeFS.rmSync(NodePath.join(CANDIDATES, commit, "candidate.json"));

/** The version that runs, and the commit a version was built from: each clone notes its own builds. */
const running = (): string =>
  readJson<{ activeVersion: string }>(HOME, ".t3/runtime/service-state.json")?.activeVersion ?? "";
const commitOf = (version: string): string | undefined =>
  candidates().find((one) => one.version === version)?.commit ??
  [CLONE, NodePath.join(HOME, "repos/t3code")]
    .flatMap((clone) => read(clone, ".git/fork-builds").split("\n"))
    .findLast((line) => line.startsWith(`${version} `))
    ?.split(" ")[1];
const isIn = (commit: string, ref: string): boolean =>
  gitTry("merge-base", "--is-ancestor", commit, ref) !== null;
const FORK_MAIN = "refs/remotes/origin/fork/main";
let answered: boolean | undefined;
/** Whether GitHub told where fork/main is; asked once a run. */
const fetched = (): boolean =>
  (answered ??=
    gitTry("fetch", "--quiet", "origin", `+refs/heads/fork/main:${FORK_MAIN}`) !== null);

const installerRuns = (): boolean => {
  const lock = NodePath.join(HOME, "Library/Logs/T3 Code (Fork)/auto-install.lock");
  if (NodeFS.lstatSync(lock, { throwIfNoEntry: false }) === undefined) return false;
  const [, pid, start] = /^(\d+) (.+)$/.exec(NodeFS.readlinkSync(lock)) ?? [];
  return pid !== undefined && beganAt(Number(pid)).replace(/ +/g, " ") === start;
};
const resultOf = (): Result | null => readJson<Result>(WORK, "result.json");
/** The version whose install was cut off, or is going on. */
const unfinished = (): string | null => {
  if (NodeFS.existsSync(NodePath.join(WORK, "run"))) return read(WORK, "run/to");
  return NodeFS.existsSync(NodePath.join(WORK, "stopped")) ? (resultOf()?.to ?? "") : null;
};

/** What an install must keep, by name: settings, and what signs devices in, alerts phones and links Macs. */
const keptNames = (): string[] => [
  ...Object.keys(readJson<object>(USERDATA, "settings.json") ?? {}).map(
    (key) => `the setting ${key}`,
  ),
  ...NodeFS.readdirSync(NodePath.join(USERDATA, "secrets"))
    .filter((name) => /^(?:server-signing-key|fork-web-push-vapid|peer-link-.+)\.bin$/.test(name))
    .map((name) => `the key ${name}`),
];
const signedIn = (file: URL): string[] => {
  const db = new NodeSqlite.DatabaseSync(file, { readOnly: true });
  const rows = db
    .prepare(
      `SELECT client_label || ' ' || session_id AS name FROM auth_sessions WHERE client_device_type <> 'bot'
       AND revoked_at IS NULL AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    )
    .all();
  db.close();
  return rows.map(({ name }) => `the sign-in of ${String(name)}`);
};
/** What the install lost, against the names from before it and the backup it made. */
const lossesOf = (): string[] => {
  const backup = NodeURL.pathToFileURL(
    NodePath.join(WORK, "backups", read(WORK, "previous/backup")),
  );
  return [
    ...lost(readJson<string[]>(night, "kept.json") ?? [], keptNames()),
    // It has no log beside it, and an open that may look for one would leave two files there.
    ...lost(signedIn(new URL("?immutable=1", backup)), signedIn(NodeURL.pathToFileURL(DATABASE))),
  ];
};

/** Hands the build to its own installer, which waits until no agent works, `until` at the latest. */
const start = (one: Candidate, until: number, again: boolean): void => {
  mark({ tried: { ...one, at: now, again }, why: undefined });
  if (!again) write(NodePath.join(night, "kept.json"), JSON.stringify(keptNames()));
  const { error, status, stderr } = NodeChildProcess.spawnSync(
    NodePath.join(CANDIDATES, one.commit, "scripts/fork/auto-install.sh"),
    ["--official", "--version", one.version, "--until", String(until)],
    { encoding: "utf8" },
  );
  if (status === 0) return;
  const { tried: _, ...rest } = morning;
  morning = rest;
  mark({ why: error?.message ?? stderr.trim() });
};
/** Reads how the install ended that was started; one that changed nothing is tried again. */
const settle = (): void => {
  const { tried } = morning;
  if (tried === undefined) return;
  const result = resultOf();
  const its = result?.to === tried.version && result.at >= tried.at ? result : null;
  // One that was killed is started again. One that ended so could not put T3 right, nor would the next.
  const stuck = unfinished() !== null;
  if (stuck && its?.outcome !== "FAILED") return;
  const { tried: _, ...rest } = morning;
  morning = rest;
  if (!stuck && running() === tried.version) {
    const time = new Date((its?.at ?? now) * 1000).toLocaleTimeString("sv-SE").slice(0, 5);
    const gone = lossesOf();
    const said =
      its?.outcome === "RUNNING" ? "it was stopped before it opened the app" : its?.reason;
    const line = [
      ...(gone.length === 0 ? [] : [`Gone since the install: ${gone.join(", ")}.`]),
      `${capital(buildOf(tried.version))} is in since ${time}.`,
      ...(said?.endsWith("our screens show") ? [] : [`The installer says: ${said ?? "nothing"}.`]),
      ...(its?.notes ?? []),
    ].join(" ");
    write(LAST, tried.version);
    const from = commitOf(its?.from ?? "");
    mark({ ended: { line, from, to: tried.commit, lost: gone.length > 0 } });
    drop(tried);
  } else if (its?.outcome === "FAILED" && (stuck || its.touched)) {
    const build = capital(buildOf(tried.version));
    write(UNDONE, tried.commit);
    mark({
      ended: {
        line: stuck
          ? `${build} is half in, and an agent must put that right now: ${its.reason}`
          : `${build} did not go in: ${its.reason}. ${capital(buildOf(running()))} runs as before.`,
      },
    });
    drop(tried);
  } else
    mark({ why: its?.outcome === "FAILED" ? its.reason : "its installer ended before it began" });
};
/** Why the build may not go in; null: it may. */
const refusal = (one: Candidate): string | null => {
  const [version, last] = [running(), read(LAST)];
  const commit = commitOf(version);
  if (last !== "" && isOlder(version, last))
    return `you went back to ${buildOf(version)}, so no night puts anything in until you install a newer one by hand`;
  if (commit === undefined) return `no clone noted the commit that ${version} was built from`;
  if (!fetched()) return "GitHub did not answer";
  if (!isIn(one.commit, FORK_MAIN)) return "fork/main on GitHub does not have it";
  if (!isIn(commit, one.commit)) return `it lacks changes that ${buildOf(version)} has`;
  const archive = NodePath.join(
    CANDIDATES,
    one.commit,
    `release/t3-${one.version}-darwin-arm64.tar.gz`,
  );
  const sha256 = NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(archive)).digest("hex");
  return sha256 === one.sha256 ? null : "its archive is not the one that was tried";
};
/** Starts what is due: once more an install that was cut off, else in the morning the newest build. */
const begin = (): void => {
  if (quiet) return;
  const cut = unfinished();
  if (cut !== null) {
    const its = candidates().find(({ version }) => version === cut);
    // At any hour, as T3 may be down; it waits until no agent works, for three hours.
    if (its !== undefined) start(its, now + 3 * 3600, true);
    return;
  }
  const one = candidates().at(-1);
  if (one === undefined || morning.ended !== undefined || !between(OPENS, CLOSES)) return;
  const commit = commitOf(running());
  if (commit !== undefined && isIn(one.commit, commit)) {
    const line = `${capital(buildOf(one.version))} went in by hand, before the morning did it.`;
    mark({ ended: { line, to: commit } });
    return drop(one);
  }
  const why = refusal(one);
  if (why === null) start(one, Math.floor(new Date(clock).setHours(10, 0, 0, 0) / 1000), false);
  else mark({ why });
};

const t3 = (args: ReadonlyArray<string>, input = "") =>
  NodeChildProcess.spawnSync(NodePath.join(HOME, ".t3/bin/t3"), args, {
    encoding: "utf8",
    input,
    maxBuffer: 256 * 1024 * 1024,
    timeout: 120_000,
  });
const changes = (from: string, to: string, ...args: string[]) =>
  NodeChildProcess.spawnSync(
    process.execPath,
    [NodeURL.fileURLToPath(new URL("./changes.ts", import.meta.url)), from, to, ...args],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );

/** A line of the report; null: nothing to tell; undefined: not known yet. */
type Line = string | null | undefined;
const installLine = (alive: boolean): Line => {
  const { ended, tried, why } = morning;
  if (tried !== undefined)
    return over && tried.again
      ? `${capital(buildOf(tried.version))} was cut off on its way in; that is put right as soon as no agent works.`
      : undefined;
  if (ended !== undefined) return ended.line;
  const cut = alive ? null : unfinished();
  // In a quiet window nothing is started, so a night's own can still lie there.
  if (cut !== null && candidates().some(({ version }) => version === cut)) return undefined;
  if (cut !== null)
    return `An install of ${cut} is unfinished, and no night puts that right. When no agent works, run: ~/repos/t3code/scripts/fork/official.sh repair`;
  const one = candidates().at(-1);
  if (one === undefined) return null;
  const name = capital(buildOf(one.version));
  if (!land && fetched() && !isIn(one.commit, FORK_MAIN))
    return `${name} is ready, say go: fork/main is not pushed yet.`;
  return over
    ? `${name} is ready and waits for tomorrow: ${why ?? "this Mac was off or asleep from 06:40 to 10:00"}.`
    : undefined;
};
const nightLine = (): Line => {
  if (make === null) {
    if (!nights.includes(began.toLocaleDateString("en", { weekday: "short" }).toLowerCase()))
      return null;
    if (!over) return undefined;
    const on = readJson<{ workflowsEnabled?: boolean }>(USERDATA, "settings.json");
    const there = NodeFS.existsSync(NodePath.join(HOME, ".t3/workflows/overnight.ts"));
    const seen = [
      ...(on?.workflowsEnabled === true ? [] : ["workflows are off in T3's settings"]),
      ...(there ? [] : ["~/.t3/workflows/overnight.ts is not there"]),
    ];
    return `Last night did not start: ${seen.join(", ") || "workflows are on and its file is there, so its list of runs may say why"}.`;
  }
  const { state, step, why, run, commit } = make;
  if (state === "candidate" || state === "nothing") return null;
  const moved =
    step === "land" && commit !== undefined && fetched() && isIn(commit, FORK_MAIN)
      ? " fork/main has it all the same, and the next night builds it."
      : "";
  if (state === "held")
    return `Last night stopped at ${step}: ${why ?? "no reason noted"}.${moved}`;
  const shown = t3(["workflow", "show", run, "--json"]);
  const status = shown.status === 0 ? JSON.parse(shown.stdout).run.status : "running";
  if (status !== "running" && status !== "waiting")
    return `Last night stopped at ${step}: its run is ${status}.${moved}`;
  return over ? `Last night was not ready by 10:00, at ${step}.${moved}` : undefined;
};

/** Anyone can write a subject of upstream's, so only an agent that asks before it acts may read them. */
const supervised = (): boolean => {
  const db = new NodeSqlite.DatabaseSync(DATABASE, { readOnly: true });
  const row = db
    .prepare(
      "SELECT project_id AS id FROM projection_projects WHERE workspace_root = ? AND deleted_at IS NULL",
    )
    .get(CLONE);
  db.close();
  const modes = readJson<{
    defaultRuntimeMode?: string;
    projectSettingsOverrides?: Record<string, { defaultRuntimeMode?: string }>;
  }>(USERDATA, "settings.json");
  const own = modes?.projectSettingsOverrides?.[String(row?.["id"])]?.defaultRuntimeMode;
  return (own ?? modes?.defaultRuntimeMode) === "approval-required";
};
/** The commits to list: what came in since the last list, else what the build that waits would bring. */
const rangeOf = (): { from: string; to: string; heading: string } | null => {
  const { ended } = morning;
  const one = candidates().at(-1);
  const [from, to] =
    ended?.to !== undefined
      ? [read(TOLD) || ended.from, ended.to]
      : ended === undefined && one !== undefined
        ? [commitOf(running()), one.commit]
        : [];
  return from === undefined || to === undefined
    ? null
    : { from, to, heading: ended === undefined ? "**What it brings**\n\n" : "" };
};
/** Tells what is known and not told yet; gives back what T3 did not take. */
const report = (alive: boolean): string | null => {
  const { thread, ended, toldEnd = false } = morning;
  if (thread !== undefined && (ended === undefined || toldEnd)) return null;
  const install = installLine(alive);
  const its = thread === undefined ? nightLine() : null;
  if (install === undefined || its === undefined) return null;
  const lines = [install, its].filter((line) => line !== null);
  if (lines.length === 0) return null;

  const range = rangeOf();
  const page = NodePath.join(night, "changes.html");
  const listed = range === null ? null : changes(range.from, range.to, "--page", page);
  const asks = listed?.stdout !== undefined && listed.stdout !== "" && supervised();
  const list = asks
    ? `${range?.heading ?? ""}${listed.stdout.trim()}\n\nEvery change: ${page}`
    : range === null
      ? null
      : `No list: ${listed?.stderr.trim() || `the project of ${CLONE} is not on Supervised, and its agent must not read upstream's words otherwise`}.`;
  const questions = [
    ...(make?.question === undefined || thread !== undefined ? [] : [make.question]),
    ...(ended?.lost === true
      ? ["Something is gone since the install. Shall an agent look into it now?"]
      : []),
  ];
  const text = [
    ...lines,
    ...(thread === undefined ? (make?.notes ?? []) : []),
    list,
    ...questions.map((question) => `**For you to decide:** ${question}`),
    `Nights: ${nights}; ${land ? "fork/main is pushed" : "they stop before the push"}. To turn them off: rm ~/.t3/fork-night/on`,
    "---",
    [
      "For the agent of this thread:",
      // Before its answer: the last thing it says is what is held to the list.
      ...(questions.length === 0
        ? []
        : ["first ask the owner what is to decide, with t3_question. Then"]),
      asks
        ? "answer with the short version of the list above and nothing else. Ten lines at most, what the owner notices first at the top, in plain words, each line ending in its commits in brackets, as in (d9936e98250). `git show` and `git log` in this folder say more of a commit; run nothing else and change nothing."
        : "answer only that it is noted. Run nothing and change nothing.",
      "What the owner writes here later you only confirm: a session of the day carries it out.",
    ].join(" "),
  ]
    .filter((part) => part !== null)
    .join("\n\n");
  const model = ["--provider", "claudeAgent", "--model", "opus"];
  const sent = t3(
    thread === undefined
      ? ["thread", "start", "--json", "--local", ...model, CLONE, "-"]
      : ["thread", "send", thread, "-"],
    text,
  );
  if (sent.status !== 0) return `${lines.join("\n")}\n${sent.stderr.trim()}`;
  mark({
    thread: thread ?? JSON.parse(sent.stdout).threadId,
    toldEnd: ended !== undefined,
    asked:
      asks && range !== null ? { times: 1, at: now, from: range.from, to: range.to } : undefined,
  });
  // A list that was not given is still owed, by the next one.
  if (ended?.to !== undefined && asks && range !== null) write(TOLD, range.to);
  return null;
};
/** Holds the agent's short version to the list: refused once, it is asked for again; then the list stands. */
const checkAnswer = (): void => {
  const { thread, asked } = morning;
  if (thread === undefined || asked === undefined || asked.at === now) return;
  const send = (text: string, next?: Morning["asked"]): void => {
    if (t3(["thread", "send", thread, "-"], text).status === 0) mark({ asked: next });
  };
  const missing = (why: string): void =>
    send(
      `There is no short version: ${why} The list in the first message stands.\n\nFor the agent: answer only that it is noted.`,
    );
  const shown = t3(["thread", "show", thread, "--messages", "1", "--json"]);
  if (shown.status !== 0) return;
  const {
    messages: [last],
    thread: { activeRunId },
  }: {
    messages: ReadonlyArray<{ role: string; text: string }>;
    thread: { activeRunId: string | null };
  } = JSON.parse(shown.stdout);
  if (activeRunId !== null || last?.role !== "assistant") {
    if (now - asked.at >= 20 * 60) missing("the agent did not answer in 20 minutes.");
    return;
  }
  const file = NodePath.join(night, "summary.md");
  write(file, last.text);
  const { status, stderr } = changes(asked.from, asked.to, "--summary", file);
  if (status === 0) mark({ asked: undefined });
  else if (asked.times === 1)
    send(
      `This does not hold against the list:\n\n${stderr.trim()}\n\nSend the short version again, whole and alone.`,
      { ...asked, times: 2, at: now },
    );
  else missing(`the agent's did not hold against the list twice.`);
};

/** Ends what killed trials left, and then deletes the nights of a month ago with their logs. */
const cleanUp = async (): Promise<void> => {
  // A night that runs may be about to begin a trial, which clears for itself.
  if (make?.state === "running" && !over) return;
  let lock: NodeSqlite.DatabaseSync;
  try {
    lock = lockNights();
  } catch {
    // A trial runs.
    return;
  }
  await clearNights();
  const month = new Date(clock);
  month.setDate(month.getDate() - 30);
  const parent = NodeFS.realpathSync(NIGHTS);
  for (const entry of NodeFS.readdirSync(parent, { withFileTypes: true }))
    if (
      entry.isDirectory() &&
      /^\d{4}-\d\d-\d\d$/.test(entry.name) &&
      entry.name < month.toLocaleDateString("sv-SE")
    )
      NodeFS.rmSync(NodePath.join(parent, entry.name), { recursive: true });
  lock.close();
};
const main = async (): Promise<void> => {
  if (!NodeFS.existsSync(switchFile)) return;
  process.umask(0o077);
  try {
    make = readJson<Night>(night, "night.json");
    morning = readJson<Morning>(night, "morning.json") ?? {};
    const alive = installerRuns();
    if (!alive) {
      settle();
      begin();
    }
    const untold = report(alive);
    checkAnswer();
    await cleanUp();
    if (untold === null) NodeFS.rmSync(DOWN, { force: true });
    else write(DOWN, untold);
    // Only now: a run that broke is no tick, and the night's workflow tells of it too.
    write(NodePath.join(NIGHTS, "tick"), String(now));
  } catch (error) {
    write(DOWN, `The job that reports the nights broke: ${String(error)}`);
    throw error;
  }
};

// Not `=== true`: a Node without it would do nothing and end with 0.
if (import.meta.main !== false) await main();
