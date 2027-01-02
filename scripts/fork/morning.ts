// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- A one-shot fork tool; synchronous Node APIs keep it small.
// The morning half of the overnight run (FORK.md, "The overnight run"): puts in the build that a night
// left, and tells the owner how the night went. launchd starts it every ten minutes; it does what is due
// and ends, so a kill, a restart or a sleep costs ten minutes. All it knows is on the disk.
// This file looks at the Mac and carries out; morningRules.ts decides, and names the order of the writes.
//   node scripts/fork/morning.ts
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import type {
  OrchestratorMcpThreadDetail,
  OrchestratorMcpThreadListItem,
} from "@t3tools/contracts/orchestratorMcp";
import type { WorkflowRun } from "@t3tools/contracts/workflow";

import { releaseClaim } from "./claim.ts";
import {
  brokeNote,
  type Facts,
  type Install,
  type Io,
  type Kept,
  type Morning,
  type NightFacts,
  type Result,
  type State,
  textOf,
  type ThreadFacts,
  tick,
  titleOf,
  tookIt,
  type Waiting,
} from "./morningRules.ts";
import {
  BEGINS,
  between,
  CANDIDATES,
  candidates,
  CLONE,
  CLOSES,
  commitOf,
  DATABASE,
  fetchForkMain,
  FORK_MAIN,
  HOME,
  isDue,
  isIn,
  isQuiet,
  installerRuns,
  isSupervised,
  LAST,
  mayLand,
  type Night,
  NIGHTS,
  nights,
  now as nowIs,
  OPENS,
  read,
  readJson,
  running,
  sha256Of,
  startThread,
  switchFile,
  t3,
  UNDONE,
  USERDATA,
  WORK,
  write,
} from "./nights.ts";
import { clearNights, lockNights } from "./trial.ts";

/** What the ticks keep beside the nights' folders: morningRules.ts, `State`. */
const FILES = { last: LAST, undone: UNDONE, told: NodePath.join(NIGHTS, "told") };
const INSTALL = NodePath.join(NIGHTS, "install.json");
/** What the owner must know while T3 cannot say it; the Board reads it. */
const DOWN = NodePath.join(NIGHTS, "t3-down");
const TICK = NodePath.join(NIGHTS, "tick");

const now = nowIs();
const clock = new Date(now * 1000);
const over = between(CLOSES, BEGINS);
const began = new Date(clock);
if (between(0, BEGINS)) began.setDate(began.getDate() - 1);
const tonight = began.toLocaleDateString("sv-SE");
const today = (hour: number, minute: number): number =>
  Math.floor(new Date(clock).setHours(hour, minute, 0, 0) / 1000);

/** Asked once a tick, and only where the rules ask: git, GitHub, T3 and the database cost time. */
const once = <A>(look: () => A): (() => A) => {
  let seen: { readonly value: A } | undefined;
  return () => (seen ??= { value: look() }).value;
};
/**
 * Why a command did not do it, in its own words where it ended: an error beside an end is of our side
 * alone (EPIPE: it ended before it read what we handed it). The error's text only where it never ran
 * or was stopped.
 */
const reason = (ended: { error?: Error; status: number | null; stderr: string }): string =>
  (ended.status === null ? ended.error?.message : undefined) ?? ended.stderr.trim();
const said = (ended: Parameters<typeof reason>[0]): string => reason(ended) || "it said nothing";
/** The folders of the nights, the newest first. */
const nightNames = (): string[] =>
  NodeFS.readdirSync(NIGHTS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d{4}-\d\d-\d\d$/.test(entry.name))
    .map(({ name }) => name)
    .toSorted()
    .toReversed();
const writeMorning = (night: string, morning: Morning): void => {
  NodeFS.mkdirSync(NodePath.join(NIGHTS, night), { recursive: true });
  write(NodePath.join(NIGHTS, night, "morning.json"), JSON.stringify(morning));
};
const stateOf = (): State => ({
  install: readJson<Install>(INSTALL),
  last: read(FILES.last),
  undone: read(FILES.undone),
  told: read(FILES.told),
  mornings: Object.fromEntries(
    nightNames().flatMap((name) => {
      const morning = readJson<Morning>(NIGHTS, name, "morning.json");
      return morning === null ? [] : [[name, morning]];
    }),
  ),
});

/** A name as it may stand in a message to any agent: a device names itself. */
const plain = (word: string): string => word.replace(/[^\w .()'-]/g, "?").slice(0, 60);
/** What an install must keep, by name: settings, what signs devices in, alerts phones and links Macs, and who is signed in. */
const namesOf = (): Kept[] => {
  const secrets = NodePath.join(USERDATA, "secrets");
  const db = new NodeSqlite.DatabaseSync(DATABASE, { readOnly: true });
  const rows = db
    .prepare(
      `SELECT client_label AS label, client_device_type AS type, session_id AS id, expires_at AS until
       FROM auth_sessions WHERE client_device_type <> 'bot' AND revoked_at IS NULL`,
    )
    .all();
  db.close();
  return [
    ...Object.keys(readJson<object>(USERDATA, "settings.json") ?? {}).map((key) => ({
      name: `the setting ${plain(key)}`,
    })),
    ...(NodeFS.existsSync(secrets) ? NodeFS.readdirSync(secrets) : [])
      .filter((name) => /^(?:server-signing-key|fork-web-push-vapid|peer-link-.+)\.bin$/.test(name))
      .map((name) => ({ name: `the key ${plain(name)}` })),
    // One without a label is named by the kind of its device.
    ...rows.map(({ label, type, id, until }) => ({
      name: `the sign-in of ${plain(String(label || type))} ${plain(String(id))}`,
      until: String(until),
    })),
  ];
};

/**
 * What `thread show --json` prints, as far as it is read here. The thread is of T3's own type, so a
 * field that T3 does not print does not compile; the messages are of the command's own making.
 */
type Shown = {
  thread: Pick<
    OrchestratorMcpThreadDetail,
    "activeRunId" | "runtimeMode" | "pendingRequestCount" | "archived"
  >;
  messages: ReadonlyArray<{ role: string; text: string }>;
};
/** The project of the nights' clone makes threads whose agent asks before it acts; null: nobody can tell. */
const supervised = once((): boolean | null => {
  try {
    return isSupervised();
  } catch {
    // With T3 half in, its database may be one that nobody can read.
    return null;
  }
});
const threadOf = (id: string | undefined): ThreadFacts | null => {
  const shown = id === undefined ? null : t3(["thread", "show", id, "--messages", "1", "--json"]);
  if (shown === null || shown.status !== 0) return null;
  const {
    thread: { runtimeMode, pendingRequestCount, archived },
  }: Shown = JSON.parse(shown.stdout);
  // T3 shows an archived thread and takes no message for it: as good as none.
  if (archived) return null;
  return { supervised: runtimeMode === "approval-required", pending: pendingRequestCount > 0 };
};
/** One tick's look at the Mac. */
const factsOf = (state: State): Facts => {
  const version = running();
  const commit = commitOf(version);
  const previous = read(WORK, "previous/from");
  const fetched = once(fetchForkMain);
  const names = once(namesOf);
  const waiting = once((): Waiting[] =>
    candidates().map((one) => {
      const file = NodePath.join(
        CANDIDATES,
        one.commit,
        `release/t3-${one.version}-darwin-arm64.tar.gz`,
      );
      const archive = once(() =>
        !NodeFS.existsSync(file) ? "gone" : sha256Of(file) === one.sha256 ? "same" : "other",
      );
      return {
        ...one,
        get pushed() {
          return isIn(one.commit, FORK_MAIN);
        },
        hasRunning: commit !== undefined && isIn(commit, one.commit),
        inRunning: commit !== undefined && isIn(one.commit, commit),
        get archive() {
          return archive();
        },
      };
    }),
  );
  const nightOf = (name: string): NightFacts => {
    const first = readJson<Night>(NIGHTS, name, "night.json");
    // A run stands until T3 names its end: one that is paused goes on by itself up to three times and then
    // waits for a person, and a T3 that does not answer, or not with an end, says nothing of it.
    const run = once((): { status: string; ended: boolean } => {
      const shown = t3(["workflow", "show", first?.run ?? "", "--json"]);
      if (shown.status !== 0) return { status: "", ended: false };
      // Of T3's own type, so a field that T3 does not print does not compile.
      const {
        run: { status, endedAt } = {},
      }: { run?: Partial<Pick<WorkflowRun, "status" | "endedAt">> } = JSON.parse(shown.stdout);
      return {
        status: typeof status === "string" ? status : "",
        ended: typeof endedAt === "string",
      };
    });
    // A run of now that ended since its file was read wrote its last word there: read once more.
    const ended = name === tonight && first?.state === "running" && run().ended;
    const night = ended ? readJson<Night>(NIGHTS, name, "night.json") : first;
    const thread = once(() => threadOf(state.mornings[name]?.thread));
    return {
      name,
      current: name === tonight,
      due: isDue(began),
      night,
      get runStatus() {
        return run().status;
      },
      get runEnded() {
        return run().ended;
      },
      get moved() {
        const { step, commit: merge } = night ?? {};
        return step === "land" && merge !== undefined && fetched() && isIn(merge, FORK_MAIN);
      },
      get off() {
        const on = readJson<{ workflowsEnabled?: boolean }>(USERDATA, "settings.json");
        const there = NodeFS.existsSync(NodePath.join(HOME, ".t3/workflows/overnight.ts"));
        return [
          ...(on?.workflowsEnabled === true ? [] : ["workflows are off in T3's settings"]),
          ...(there ? [] : ["~/.t3/workflows/overnight.ts is not there"]),
        ];
      },
      get thread() {
        return thread();
      },
    };
  };
  return {
    now,
    began: Math.floor(new Date(began).setHours(0, BEGINS, 0, 0) / 1000),
    quiet: isQuiet(),
    window: between(OPENS, CLOSES),
    over,
    opens: today(6, 40),
    closes: today(10, 0),
    lastTick: Number(read(TICK)) || null,
    down: read(DOWN),
    land: mayLand(),
    alive: installerRuns(),
    result: readJson<Result>(WORK, "result.json"),
    run: NodeFS.existsSync(NodePath.join(WORK, "run")) ? read(WORK, "run/to") : null,
    stopped: NodeFS.existsSync(NodePath.join(WORK, "stopped")),
    running: version,
    runningCommit: commit,
    previous,
    previousCommit: commitOf(previous),
    get candidates() {
      return waiting();
    },
    get fetched() {
      return fetched();
    },
    get kept() {
      return names();
    },
    get names() {
      return names().map(({ name }) => name);
    },
    // Where nobody can tell, no agent is known to ask.
    get supervised() {
      return supervised() === true;
    },
    nights: [
      nightOf(tonight),
      ...nightNames()
        .filter((name) => name < tonight)
        .map(nightOf),
    ],
  };
};

/** The hash that notes a text, trimmed as T3 may trim it. */
const wordsOf = (text: string): string => NodeCrypto.hash("sha256", text.trim());
const changes = (from: string, to: string, ...args: string[]) =>
  NodeChildProcess.spawnSync(
    process.execPath,
    [NodeURL.fileURLToPath(new URL("./changes.ts", import.meta.url)), from, to, ...args],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );

const io: Io = {
  writeInstall: (install) =>
    install === null
      ? NodeFS.rmSync(INSTALL, { force: true })
      : write(INSTALL, JSON.stringify(install)),
  writeWord: (name, text) => write(FILES[name], text),
  writeMorning,
  writeDown: (text) => (text === null ? NodeFS.rmSync(DOWN, { force: true }) : write(DOWN, text)),
  drop: (commit) =>
    NodeFS.rmSync(NodePath.join(CANDIDATES, commit, "candidate.json"), { force: true }),
  // The build's own installer, which waits until no agent works, `until` at the latest.
  start: ({ build, until }) => {
    const started = NodeChildProcess.spawnSync(
      NodePath.join(CANDIDATES, build.commit, "scripts/fork/auto-install.sh"),
      ["--official", "--version", build.version, "--until", String(until)],
      { encoding: "utf8" },
    );
    return started.status === 0 ? null : said(started);
  },
  send: (letter, to) => {
    const { range } = letter;
    const page = NodePath.join(NIGHTS, letter.night, "changes.html");
    NodeFS.mkdirSync(NodePath.dirname(page), { recursive: true });
    const made =
      range === undefined || range === null ? null : changes(range.from, range.to, "--page", page);
    const { text, listed } = textOf(letter, to, {
      list:
        made === null
          ? null
          : // With a problem of its own on top, changes.ts prints the list all the same.
            made.stdout !== ""
            ? { text: made.stdout, page }
            : { refused: reason(made) },
      clone: CLONE,
      settings: `Nights: ${nights() || "none"}; ${mayLand() ? "fork/main is pushed" : "they stop before the push"}. To turn them off: rm ~/.t3/fork-night/on`,
      unread: supervised() === null,
    });
    const words = wordsOf(text);
    // A send that T3 did not answer in time may have arrived all the same, and one that a kill followed
    // did: morningRules.ts, `tookIt`. A thread that T3 does not show now may hold the letter: nothing is
    // sent over that.
    const unshown: { why?: string } = {};
    const took = (id: string): boolean =>
      tookIt(to, words, {
        id,
        words: () => {
          const shown = t3(["thread", "show", id, "--messages", "100", "--json"]);
          if (shown.status !== 0) unshown.why = said(shown);
          const { messages }: Pick<Shown, "messages"> =
            shown.status === 0 ? JSON.parse(shown.stdout) : { messages: [] };
          return messages.filter(({ role }) => role === "user").map((one) => wordsOf(one.text));
        },
      });
    if (to.thread !== null) {
      if (took(to.thread)) return { thread: to.thread, listed, words };
      if (unshown.why !== undefined) return { refused: unshown.why };
      const sent = t3(["thread", "send", to.thread, "-"], text);
      return sent.status === 0 ? { thread: to.thread, listed, words } : { refused: said(sent) };
    }
    // The night's own thread first, though it waits: it may have taken the letter before its agent asked.
    if (to.own !== undefined && took(to.own)) return { thread: to.own, listed, words };
    const title = titleOf(letter);
    if (to.took !== null) {
      const all = t3(["thread", "list", "--project", CLONE, "--json"]);
      if (all.status !== 0) return { refused: said(all) };
      const threads: ReadonlyArray<Pick<OrchestratorMcpThreadListItem, "threadId" | "title">> =
        JSON.parse(all.stdout);
      const there = threads.find(({ threadId, title: its }) => its === title && took(threadId));
      if (there !== undefined) return { thread: there.threadId, listed, words };
      if (unshown.why !== undefined) return { refused: unshown.why };
    }
    const sent = startThread(text, title);
    return sent.status === 0
      ? { thread: String(JSON.parse(sent.stdout).threadId), listed, words }
      : { refused: said(sent) };
  },
  release: (ours, proof) => {
    // No version, while an install is under way, is no build's: nothing is proved then.
    const proved = commitOf(proof);
    try {
      releaseClaim(ours, (commit) => proved !== undefined && isIn(commit, proved));
      return true;
    } catch (error) {
      // For launchd's log: the next tick asks again, and the report did not wait for this.
      process.stdout.write(`The claim between the Macs was not let go: ${String(error)}\n`);
      return false;
    }
  },
};

const REFUSED = "This does not hold against the list:";
/** Holds an agent's short version to the list: refused once, it is asked for again; then the list stands. */
const checkAnswers = (): void => {
  for (const night of nightNames()) {
    const morning = readJson<Morning>(NIGHTS, night, "morning.json");
    const asked = morning?.asked;
    if (morning === null || asked === undefined || asked.at === now) continue;
    const shown = t3(["thread", "show", asked.thread, "--messages", "100", "--json"]);
    if (shown.status !== 0) continue;
    const {
      messages,
      thread: { activeRunId, pendingRequestCount, runtimeMode, archived },
    }: Shown = JSON.parse(shown.stdout);
    const last = messages.at(-1);
    // What T3 took since the letter that asked: a message of these that it took late is noted, not sent again.
    const since = messages.slice(
      messages.findLastIndex(({ text }) => wordsOf(text) === asked.words) + 1,
    );
    // An archived thread takes no message, so its answer will not come: the list stands, unsaid.
    if (archived) {
      writeMorning(night, { ...morning, asked: undefined });
      continue;
    }
    // The thread waits for an answer of the owner's, and would take a message for it.
    if (pendingRequestCount > 0) continue;
    // A refusal that T3 took late began the second asking, whatever the agent does by now: its 20 minutes
    // run from this look.
    if (
      asked.times === 1 &&
      since.some(({ role, text }) => role === "user" && text.startsWith(REFUSED))
    ) {
      writeMorning(night, { ...morning, asked: { ...asked, times: 2, at: now } });
      continue;
    }
    const send = (text: string, next?: Morning["asked"]): void => {
      const holds = since.some((one) => one.text === text);
      if (holds || t3(["thread", "send", asked.thread, "-"], text).status === 0)
        writeMorning(night, { ...morning, asked: next });
    };
    const missing = (why: string): void =>
      send(
        `There is no short version: ${why} The list in the first message stands.\n\nFor the agent: answer only that it is noted.`,
      );
    if (activeRunId !== null || last?.role !== "assistant") {
      if (now - asked.at >= 20 * 60) missing("the agent did not answer in 20 minutes.");
      continue;
    }
    const file = NodePath.join(NIGHTS, night, "summary.md");
    write(file, last.text);
    const { status, stderr } = changes(asked.from, asked.to, "--summary", file);
    // Ended by a signal, or never started, it said nothing of the answer: asked once more, at the next tick.
    if (status === null) {
      if (asked.times === 1) writeMorning(night, { ...morning, asked: { ...asked, times: 2 } });
      else missing("the second look at the agent's gave no answer.");
      continue;
    }
    // With a problem of the list's own, changes.ts ends with 1 and says nothing against the answer.
    if (status === 0 || stderr.trim() === "") writeMorning(night, { ...morning, asked: undefined });
    // What does not hold is quoted from the agent's answer, which may quote upstream.
    else if (runtimeMode !== "approval-required")
      missing("the agent's did not hold against the list, and this thread is not on Supervised.");
    else if (asked.times === 1)
      send(`${REFUSED}\n\n${stderr.trim()}\n\nSend the short version again, whole and alone.`, {
        ...asked,
        times: 2,
        at: now,
      });
    else missing("the agent's did not hold against the list at the second look.");
  }
};

/** Ends what killed trials left, and then deletes the nights of a month ago with their logs. */
const cleanUp = async (): Promise<void> => {
  // A night that runs may be about to begin a trial, which clears for itself.
  if (readJson<Night>(NIGHTS, tonight, "night.json")?.state === "running" && !over) return;
  let lock: NodeSqlite.DatabaseSync;
  try {
    lock = lockNights();
  } catch (error) {
    // A trial runs: SQLite says busy (5, in the low byte). A lock that nobody can take is told.
    const cause: unknown = error instanceof Error ? error.cause : undefined;
    const code = cause instanceof Error && "errcode" in cause ? cause.errcode : undefined;
    if (typeof code === "number" && (code & 0xff) === 5) return;
    throw error;
  }
  await clearNights();
  const month = new Date(clock);
  month.setDate(month.getDate() - 30);
  const parent = NodeFS.realpathSync(NIGHTS);
  for (const name of nightNames())
    if (
      name < month.toLocaleDateString("sv-SE") &&
      // A night keeps the copy of this script that launchd starts.
      !import.meta.dirname.startsWith(NodePath.join(parent, name, "/"))
    )
      NodeFS.rmSync(NodePath.join(parent, name), { recursive: true });
  lock.close();
};
const main = async (): Promise<void> => {
  if (!NodeFS.existsSync(switchFile)) return;
  process.umask(0o077);
  const found = read(DOWN);
  try {
    const state = stateOf();
    tick(factsOf(state), state, io);
    checkAnswers();
    await cleanUp();
    // Only now: a run that broke is no tick, and the night's workflow tells of it too.
    write(TICK, String(now));
  } catch (error) {
    write(DOWN, brokeNote(found, read(DOWN), now, String(error)));
    throw error;
  }
};

// Not `=== true`: a Node without it would do nothing and end with 0.
if (import.meta.main !== false) await main();
