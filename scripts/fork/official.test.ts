// oxlint-disable effecttsgo/node-builtin-import -- the scripts are run and read as files.
// Fork-only (FORK.md, "The official app"). official.sh and the job that runs it, end to end in a
// sandbox Mac (officialSandbox.ts). What a stop at each step leaves is official.crash.test.ts's.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeSqlite from "node:sqlite";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { decide } from "./morningRules.ts";
import { APP, type Box, cut, NEW, OLD, template } from "./officialSandbox.ts";

const read = (file: string) => NodeFS.readFileSync(new URL(file, import.meta.url), "utf8");
const appVersion = (box: Box) => box.read(`Applications/${APP}/Contents/Resources/app.asar`);
const result = (box: Box) => box.json("home/.t3/fork-install/result.json");
const notes = (box: Box) => box.read("home/.t3/fork-install/notes") ?? "";
const trashed = (box: Box) => {
  const trash = `${box.home}/.claude/trash`;
  return NodeFS.existsSync(trash) ? NodeFS.readdirSync(trash) : [];
};
const aside = (box: Box, kind: string) =>
  NodeFS.readdirSync(box.work).filter((name) => name.startsWith(`${kind}-db_`));
const stops = (box: Box) => box.calls().filter((call) => call.includes("bootout --wait"));

it("finds every tool that reaches outside its folders by name, so a stand-in stands in", () => {
  for (const file of ["official.sh", "auto-install.sh"]) {
    const code = read(file)
      .split("\n")
      .filter((line) => !/^\s*(#|PATH=)/.test(line))
      .join("\n");
    const tools = "brew|caffeinate|codesign|curl|launchctl|lsregister|open|osascript|pgrep|spctl";
    expect(code.match(new RegExp(`/(${tools})\\b(?!\\.)`, "g")) ?? [], file).toEqual([]);
  }
});

// macOS only: the scripts are, down to ditto and stat's flags.
describe.skipIf(HostProcess.Platform.defaultValue() !== "darwin")(
  "the official app's install",
  () => {
    let made: ReturnType<typeof template>;
    beforeAll(() => {
      made = template();
    });
    afterAll(() => made.remove());

    it("stops before anything when one stand-in is missing", async () => {
      const box = made.box();
      NodeFS.rmSync(`${box.ownRepo()}/bin/lsregister`);
      const run = await box.official(["install", NEW.fork]);
      expect(run).toMatchObject({ code: 1 });
      expect(run.out).toContain("lsregister is not the stand-in");
      NodeFS.rmSync(`${box.repo}/bin/osascript`);
      const job = await box.run("auto-install.sh", ["--run", "x", "--official"]);
      expect(job.out).toContain("osascript is not the stand-in");
      expect(box.calls()).toEqual([]);
    });

    const refusals: Array<[string, string, (box: Box) => void, Record<string, string>?]> = [
      [
        "Local environment is on",
        "Local environment is not off",
        (box) => box.settings({ localEnvironmentEnabled: true }),
      ],
      [
        "Local environment was never set",
        "Local environment is not off",
        (box) => box.settings({ localEnvironmentEnabled: undefined }),
      ],
      [
        "the service is stopped",
        "background service is stopped",
        (box) => box.remove("home/service-loaded"),
      ],
      [
        "a server update is pending",
        "still pending",
        (box) =>
          box.file(
            ".t3/runtime/service-state.json",
            `{"protocol":4,"activeVersion":"${OLD.fork}","update":{"status":"pending"}}`,
          ),
      ],
      [
        "there is no service",
        "no background service",
        (box) => box.remove("home/Library/LaunchAgents"),
      ],
      ["another key signed the app", "not signed by upstream", (box) => box.file("badly-signed")],
      ["Apple did not notarize the app", "does not accept", (box) => box.file("not-notarized")],
      [
        "the job never replaced the app",
        "with the owner there",
        (box) => box.remove("home/.t3/fork-install/job-proved"),
      ],
      ["this Mac is on Tundra", "not on the official app yet", (box) => box.onTundra()],
      ["the disk is full", "GB free", () => {}, { T3_FORK_SPARE_KB: "999999999999" }],
      ["T3CODE_HOME is another", "for ~/.t3 only", () => {}, { T3CODE_HOME: "/elsewhere" }],
      [
        "the screens' folder is a link",
        "is a link; the app needs the real folder",
        (box) => {
          NodeFS.renameSync(`${box.t3}/fork-web`, `${box.home}/elsewhere`);
          NodeFS.symlinkSync(`${box.home}/elsewhere`, `${box.t3}/fork-web`);
        },
      ],
      [
        "the build has no T3 Connect",
        "built without T3 Connect",
        (box) => {
          const runtime = `.t3/runtime/versions/${NEW.fork}`;
          box.file(`${runtime}/.install-complete`, `${NEW.fork}\n`);
          box.file(`${runtime}/client/index.html`, "no key");
          box.file(`${runtime}/t3`);
          NodeFS.chmodSync(`${box.home}/${runtime}/t3`, 0o755);
        },
      ],
    ];
    it.each(refusals)(
      "refuses at night when %s, with nothing stopped",
      async (_, why, change, env) => {
        const box = made.box();
        change(box);
        const before = box.state();
        const run = await box.official(["prepare", NEW.fork, "--job"], env);
        expect(run.code).toBe(1);
        expect(run.out).toContain(why);
        expect(box.read("home/.t3/fork-install/why")).toContain(why);
        expect(box.state()).toEqual(before);
        expect(stops(box)).toEqual([]);
      },
    );

    it("goes back to no older build, of an older Nightly or the same, unless a person says so", async () => {
      const serves = (box: Box, version: string) =>
        box.file(".t3/runtime/service-state.json", `{"activeVersion":"${version}"}`);
      const later = NEW.fork.replace(".6872.", ".6873.");
      const rebuilt = NEW.fork.replace(/\d+$/, "20261227010001");
      const older = `${NEW.fork} is older than the background service's`;
      const refused: Array<[string, string]> = [
        [later, `${older} ${later}`],
        [rebuilt, `${older} ${rebuilt}`],
        ["0.1.19", "version (0.1.19) names no upstream Nightly"],
        ["", "version (none read in"],
      ];
      for (const [version, why] of refused) {
        const box = made.box();
        serves(box, version);
        const before = box.state();
        for (const args of [["prepare", NEW.fork, "--job"], ["by-hand"]]) {
          const run = await box.official(args);
          expect(run.code, version).toBe(1);
          expect(run.out).toContain(why);
        }
        expect(box.state()).toEqual(before);
        expect(stops(box)).toEqual([]);
        expect((await box.official(["prepare", NEW.fork, "--older"])).code).toBe(0);
      }
      // A Tundra newer than the service counts too: it may have migrated the database itself.
      const beside = made.box();
      const plist = beside.read(`Applications/${APP}/Contents/Info.plist`) ?? "";
      beside.file("../Applications/Tundra.app/Contents/Info.plist", plist.replace(OLD.app, later));
      const run = await beside.official(["prepare", NEW.fork, "--job"]);
      expect(run.code).toBe(1);
      expect(run.out).toContain(`${NEW.fork} is older than the ${later} in `);
      expect(stops(beside)).toEqual([]);

      // An earlier build of the same Nightly, the same build, upstream's own Nightly, and a build of an
      // older one however late it was made let it in.
      for (const version of [
        NEW.fork.replace(/\d+$/, "20261227005959"),
        NEW.fork,
        NEW.app,
        OLD.fork.replace(/\d+$/, "20291231000000"),
      ]) {
        const box = made.box();
        serves(box, version);
        expect((await box.official(["prepare", NEW.fork, "--job"])).code, version).toBe(0);
      }
      // On purpose, by hand: all the way.
      const back = made.box();
      const runtime = `${back.t3}/runtime/versions`;
      NodeFS.renameSync(`${runtime}/${OLD.fork}`, `${runtime}/${later}`);
      serves(back, later);
      expect(await back.run("install.sh", ["--official", "--older"])).toMatchObject({ code: 0 });
      expect(back.state().server).toBe(NEW.fork);
    });

    it("refuses a zip that is missing, changed, or holds another Nightly", async () => {
      const box = made.box();
      const zip = `${box.ownRepo()}/release/upstream/T3-Code-${NEW.app}-arm64.zip`;
      const prepare = () => box.official(["prepare", NEW.fork, "--job"]);
      NodeFS.writeFileSync(`${zip}.sha256`, "0\n");
      expect((await prepare()).out).toContain("is not the file the build checked");
      NodeFS.rmSync(`${zip}.sha256`);
      expect((await prepare()).out).toContain("no checked T3-Code-");
      NodeFS.rmSync(zip);
      const pack = `ditto -c -k --keepParent '${box.root}/Applications/${APP}' '${zip}'
        shasum -a 256 '${zip}' | cut -d' ' -f1 >'${zip}.sha256'`;
      NodeChildProcess.execFileSync("/bin/sh", ["-ec", pack]);
      expect((await prepare()).out).toContain(`is version ${OLD.app}, not ${NEW.app}`);
      const other = await box.official(["prepare", OLD.fork, "--job"]);
      expect(other.out).toContain(`no build ${OLD.fork}`);
      expect(stops(box)).toEqual([]);
    });

    it("downloads the Nightly's Mac app at build time and keeps only what upstream released and signed", async () => {
      const box = made.box();
      const dir = `${box.ownRepo()}/release/upstream`;
      const name = `T3-Code-${NEW.app}-arm64.zip`;
      const sha = NodeFS.readFileSync(`${dir}/${name}.sha256`, "utf8").trim();
      NodeFS.renameSync(`${dir}/${name}`, `${box.home}/download.zip`);
      NodeFS.rmSync(`${dir}/${name}.sha256`);
      NodeFS.writeFileSync(`${dir}/T3-Code-${OLD.app}-arm64.zip`, "the one before");
      const release = (digest: string, asset = name) =>
        box.file(
          "release.json",
          JSON.stringify({
            assets: [
              { name: `t3-${NEW.app}-win32-arm64.zip`, digest: "x" },
              { name: asset, digest },
            ],
          }),
        );
      const fetch = () => box.official(["fetch", `v${NEW.app}`]);

      release(`sha256:${sha}`, "T3-Code-linux.AppImage");
      expect((await fetch()).out).toContain("has no Mac zip");
      release(`sha256:${"0".repeat(64)}`);
      expect((await fetch()).out).toContain("does not match the sha256");
      release(`sha256:${sha}`);
      box.file("badly-signed");
      expect((await fetch()).out).toContain("not signed by upstream");
      expect(NodeFS.existsSync(`${dir}/${name}`)).toBe(false);
      box.remove("home/badly-signed");
      expect(await fetch()).toMatchObject({ code: 0 });
      expect(NodeFS.readdirSync(dir).sort()).toEqual([name, `${name}.sha256`]);
      expect((await fetch()).out).toContain("already here");
    });

    it("installs app, screens and server together, and keeps what it replaced", async () => {
      const box = made.box();
      box.settings({ customFrontend: undefined, updateChannel: "nightly" });
      box.file(".t3/userdata/client-settings.json", '{"settings":{"wordWrap":true}}');
      const backups = ["20260101_000000", "20260102_000000", "20260103_000000"].map(
        (at) => `statev2.sqlite_${at}`,
      );
      for (const name of [...backups, "../kept"]) box.file(`.t3/fork-install/backups/${name}`);
      // By hand, which takes the newest build and opens the app too.
      const run = await box.run("install.sh", ["--official", "--role", "installer"]);
      expect(run).toMatchObject({ code: 0 });
      expect(run.out).toContain("The app is open and shows our screens.");
      expect(box.state()).toMatchObject({
        app: `app ${NEW.app}`,
        desktopSettings: {
          customFrontend: { directory: "<box>/home/.t3/fork-web" },
          localEnvironmentEnabled: false,
        },
        clientSettings: { settings: { wordWrap: true, telemetryTier: "off" } },
        screens: [`${NEW.fork}.js`],
        server: NEW.fork,
        unfinished: [],
      });
      // Said, for the result: an app that lost our screens at night, and one that may update itself.
      expect(box.read("home/.t3/fork-install/notes")).toMatch(
        /track is not Latest[^]*had lost the setting/,
      );
      const work = "home/.t3/fork-install";
      expect(box.read(`${work}/previous/${APP}/Contents/Resources/app.asar`)).toBe(
        `app ${OLD.app}`,
      );
      expect(box.has(`${work}/previous/fork-web/assets/${OLD.fork}.js`)).toBe(true);
      // The launchers that keep both runtimes from prune.
      expect(box.read("home/.t3/runtime/fork-previous-bin/t3")).toContain(OLD.fork);
      expect(box.read("home/.t3/runtime/fork-bin/t3")).toContain(NEW.fork);
      expect(box.has(`${work}/kept`)).toBe(true);
      const kept = NodeFS.readdirSync(`${box.work}/backups`);
      expect(kept).toHaveLength(3);
      expect(kept).not.toContain(backups[0]);
      expect(box.read("home/.t3/workflows/upstream-upgrade.role")).toBe("installer\n");
      expect(box.read("home/.t3/workflows/upstream-upgrade.ts")).toContain("the new workflow");
      // The copy it replaced may hold an edit of the owner's.
      const [kept_flow] = trashed(box);
      expect(box.read(`home/.claude/trash/${kept_flow}`)).toBe("// the old workflow\n");
      // The nights' own is for the Mac that has them: an install keeps it up to date, and never brings it.
      expect(box.has("home/.t3/workflows/overnight.ts")).toBe(false);
      box.file(".t3/workflows/overnight.ts", "// the old nights\n");

      // The same build again is no way back, so the one before stays kept.
      box.remove("home/app-running");
      expect(await box.official(["install", NEW.fork])).toMatchObject({ code: 0 });
      expect(box.read(`${work}/previous/${APP}/Contents/Resources/app.asar`)).toBe(
        `app ${OLD.app}`,
      );
      expect(box.has(`${work}/previous/fork-web/assets/${OLD.fork}.js`)).toBe(true);
      expect(box.read("home/.t3/workflows/overnight.ts")).toBe("// the new nights\n");
      const nights = trashed(box).filter((name) => name.startsWith("overnight.ts_"));
      expect(nights.map((name) => box.read(`home/.claude/trash/${name}`))).toEqual([
        "// the old nights\n",
      ]);
    });

    it("says that a runtime is not kept, and takes away a workflow that has no role", async () => {
      const box = made.box();
      box.file("not-recorded");
      box.remove("home/.t3/workflows/upstream-upgrade.role");
      box.settings({ updateChannelConfiguredByUser: undefined });
      expect(await box.official(["install", NEW.fork])).toMatchObject({ code: 0 });
      expect(notes(box)).toContain(
        `keep the runtime ${NEW.fork} from cleanup: runtime/fork-bin/t3`,
      );
      expect(notes(box)).toContain(
        `runtime ${OLD.fork} from cleanup: runtime/fork-previous-bin/t3`,
      );
      // Latest, but not as the owner's choice: the app would take nightly.
      expect(notes(box)).toContain("track is not Latest");
      expect(notes(box)).toContain("No upgrade workflow role");
      expect(box.has("home/.t3/workflows/upstream-upgrade.ts")).toBe(false);
      expect(trashed(box)).toHaveLength(1);
    });

    it("keeps a telemetry level the owner picked", async () => {
      const box = made.box();
      box.file(".t3/userdata/client-settings.json", '{"telemetryTier":"minimal"}');
      expect(await box.official(["install", NEW.fork])).toMatchObject({ code: 0 });
      expect(box.state().clientSettings).toEqual({ telemetryTier: "minimal" });
    });

    it("prepares anew what an earlier night left prepared for another build", async () => {
      const box = made.box();
      const staged = `${box.work}/staged/${APP}`;
      NodeFS.cpSync(`${box.root}/Applications/${APP}`, staged, { recursive: true });
      NodeFS.cpSync(`${box.t3}/fork-web`, `${box.t3}/fork-web.new`, { recursive: true });
      expect(await box.official(["prepare", NEW.fork, "--job"])).toMatchObject({ code: 0 });
      expect(await box.official(["install", NEW.fork, "--prepared"])).toMatchObject({ code: 0 });
      expect(box.state()).toMatchObject({ app: `app ${NEW.app}`, screens: [`${NEW.fork}.js`] });
    });

    it("names the screens' folder by its real path, which is the only one the app takes", async () => {
      const box = made.box();
      box.settings({ customFrontend: undefined });
      const link = `${box.root}/home-link`;
      NodeFS.symlinkSync(box.home, link);
      expect(await box.official(["install", NEW.fork], { HOME: link })).toMatchObject({ code: 0 });
      expect(box.state().desktopSettings.customFrontend).toEqual({
        directory: "<box>/home/.t3/fork-web",
      });
    });

    it("stops nothing while an app runs, and moves nothing when one starts meanwhile", async () => {
      const box = made.box();
      const before = box.state();
      box.file("app-running", "com.t3tools.t3code\n");
      expect((await box.official(["install", NEW.fork])).out).toContain("quit every T3 Code app");
      expect(stops(box)).toEqual([]);

      box.remove("home/app-running");
      box.on("launchctl", '[ "$1" != bootout ] || echo com.t3tools.t3code >"$HOME/app-running"');
      const run = await box.official(["install", NEW.fork]);
      expect(run.code).toBe(1);
      expect(run.out).toContain("a T3 Code app started during the install");
      expect(box.state()).toEqual(before);
    });

    it("installs nothing on a backup that is not whole, or with no runtime to go back to", async () => {
      const box = made.box();
      const before = box.state();
      box.on(
        "sqlite3",
        `case "$*" in *integrity_check*) printf 'not a page' |
          dd of="$HOME/.t3/fork-install/backups/unchecked" bs=1 seek=4100 conv=notrunc 2>/dev/null ;; esac`,
      );
      expect(await box.official(["prepare", NEW.fork])).toMatchObject({ code: 0 });
      const run = await box.official(["install", NEW.fork, "--prepared"]);
      expect(run.code).toBe(1);
      expect(run.out).toContain("the backup of");
      expect(run.out).toContain("failed its integrity check");
      expect(box.state()).toEqual(before);

      box.remove("home/on/sqlite3");
      box.remove(`home/.t3/runtime/versions/${OLD.fork}/t3`);
      expect((await box.official(["install", NEW.fork])).out).toContain(
        "would go back to, is gone",
      );
      expect(box.state()).toEqual(before);
    });

    describe("the backup", () => {
      const live = "home/.t3/userdata/statev2.sqlite";
      const backupOf = (box: Box) => {
        const [name = "none", ...more] = NodeFS.readdirSync(`${box.work}/backups`);
        expect(more, "one file, whole without another").toEqual([]);
        return `${box.work}/backups/${name}`;
      };
      const wordsIn = (file: string) => {
        const db = new NodeSqlite.DatabaseSync(`file:${file}?immutable=1`, { readOnly: true });
        const rows = db
          .prepare("select message_id from orchestration_v2_projection_messages")
          .all();
        db.close();
        return rows.map((row) => row["message_id"]);
      };
      // One statement as another process: `folds` writes it into the database, else into its log alone.
      const write = (box: Box, statement: string, folds = false) =>
        NodeChildProcess.execFileSync("/usr/bin/sqlite3", [
          ...(folds ? [] : ["-cmd", ".dbconfig no_ckpt_on_close on"]),
          `${box.root}/${live}`,
          statement,
        ]);
      const saying = (id: string) =>
        `insert into orchestration_v2_projection_messages values ('${id}', 't1', 'user')`;
      const damage = (file: string, at = 4100) => {
        const to = NodeFS.openSync(file, "r+");
        NodeFS.writeSync(to, "not a page", at);
        NodeFS.closeSync(to);
      };
      const install = async (box: Box) => {
        const run = await box.official(["install", NEW.fork, "--prepared"], { STEP_HOW: "count" });
        const steps = box.steps();
        const stop = steps.findIndex((line) => line.includes("launchctl bootout --wait"));
        const start = steps.findIndex((line) => line.includes("t3 service install"));
        return { ...run, down: steps.slice(stop, start).join("\n") };
      };
      const checked = async (box: Box) => {
        box.asJob();
        expect(await box.official(["prepare", NEW.fork])).toMatchObject({ code: 0 });
        const run = await box.official(["check"]);
        expect(run, run.out).toMatchObject({ code: 0 });
        expect(box.has("home/.t3/fork-install/check")).toBe(false);
        return run;
      };
      // The look's verdict, by a minute too old to stand.
      const age = (box: Box) => {
        const mark = `${box.work}/checked`;
        const old = NodeFS.statSync(mark).mtimeMs / 1000 - 31 * 60;
        NodeFS.utimesSync(mark, old, old);
      };
      const SLOW = /\.backup|integrity_check/;

      it("is a clone, and no page is read through while the service is down", async () => {
        const box = made.box();
        await checked(box);
        expect(box.has("home/service-loaded")).toBe(true);
        const run = await install(box);
        expect(run, run.out).toMatchObject({ code: 0 });
        expect(run.down).toContain("cp -c <box>/home/.t3/userdata/statev2.sqlite");
        expect(run.down).not.toMatch(SLOW);
        const backup = backupOf(box);
        expect(wordsIn(backup)).toEqual(["m1"]);
        expect(NodeFS.statSync(backup).mode & 0o777).toBe(0o600);
        expect(box.has("home/.t3/fork-install/cloned")).toBe(false);
        // The next install's is looked at again.
        expect(box.has("home/.t3/fork-install/checked")).toBe(false);
      });

      it("holds what a killed server left in the log, and a clean stop leaves none", async () => {
        const box = made.box();
        await checked(box);
        write(box, saying("in the log"));
        expect(NodeFS.statSync(`${box.root}/${live}-wal`).size).toBeGreaterThan(0);
        const run = await install(box);
        expect(run, run.out).toMatchObject({ code: 0 });
        expect(run.down).not.toMatch(SLOW);
        expect(wordsIn(backupOf(box))).toContain("in the log");

        const clean = made.box();
        await checked(clean);
        write(clean, saying("folded"), true);
        for (const suffix of ["-wal", "-shm"]) clean.remove(live + suffix);
        const next = await install(clean);
        expect(next, next.out).toMatchObject({ code: 0 });
        expect(next.down).not.toMatch(SLOW);
        expect(wordsIn(backupOf(clean))).toContain("folded");
      });

      it("is sqlite's own, checked with T3 stopped, when another still reads the log", async () => {
        const box = made.box();
        await checked(box);
        const reader = new NodeSqlite.DatabaseSync(`${box.root}/${live}`);
        try {
          write(box, saying("before the read"));
          reader.exec("begin");
          reader.prepare("select count(*) from events").get();
          write(box, saying("after the read"));
          const run = await install(box);
          expect(run.down).toContain(".backup");
          expect(run.down).toContain("integrity_check");
        } finally {
          reader.close();
        }
        expect(wordsIn(backupOf(box))).toEqual(
          expect.arrayContaining(["before the read", "after the read"]),
        );
      });

      // One who wrote and folded in between could leave the clone torn, with nothing in the log to tell.
      it("holds the write lock at the clone, so another's write is refused", async () => {
        const box = made.box();
        await checked(box);
        box.on(
          "cp",
          `case "$1 $3" in "-c "*/unchecked)
             /usr/bin/sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "${saying("too late")}" 2>"$HOME/refused" >/dev/null ;; esac`,
        );
        const run = await install(box);
        expect(run, run.out).toMatchObject({ code: 0 });
        expect(box.read("home/refused")).toContain("database is locked");
        expect(run.down).not.toMatch(SLOW);
        expect(wordsIn(backupOf(box))).toEqual(["m1"]);
      });

      it("is sqlite's own when the clone fails and leaves an empty file", async () => {
        const box = made.box();
        await checked(box);
        box.on("cp", `case "$1 $3" in "-c "*/unchecked) : >"$3"; exit 1 ;; esac`);
        // What an install killed right after its clone left.
        box.file(".t3/fork-install/cloned");
        const run = await install(box);
        expect(run, run.out).toMatchObject({ code: 0 });
        expect(run.down).toContain(".backup");
        expect(run.down).toContain("integrity_check");
        expect(wordsIn(backupOf(box))).toEqual(["m1"]);
      });

      const cannotClone = (box: Box) =>
        box.on("find", 'case "$*" in *"-fstype apfs"*) exit 0 ;; esac');
      // cp clones only within one disk: the copy it writes to another can be torn.
      const onAnotherDisk = (box: Box) =>
        NodeFS.writeFileSync(
          `${box.ownRepo()}/bin/stat`,
          '#!/bin/bash\ncase "$*" in "-f %d "*/fork-install) echo another ;; *) exec /usr/bin/stat "$@" ;; esac\n',
          { mode: 0o755 },
        );
      it.each([
        ["on a disk that cannot clone", cannotClone],
        ["with the backups on another disk", onAnotherDisk],
      ])("is sqlite's own, checked with T3 stopped, %s", async (_, put) => {
        const box = made.box();
        put(box);
        expect((await checked(box)).out).toContain("with T3 stopped");
        expect(box.has("home/.t3/fork-install/checked")).toBe(false);
        const run = await install(box);
        expect(run, run.out).toMatchObject({ code: 0 });
        expect(run.down).toContain(".backup");
        expect(run.down).toContain("integrity_check");
        expect(wordsIn(backupOf(box))).toEqual(["m1"]);
      });

      it("stops the install when sqlite cannot write it: the empty file it leaves passes the check", async () => {
        const box = made.box();
        cannotClone(box);
        await checked(box);
        const before = box.state();
        box.on(
          "sqlite3",
          `case "$*" in *.backup*) : >"$HOME/.t3/fork-install/backups/unchecked"; exit 1 ;; esac`,
        );
        const run = await install(box);
        expect(run.code).toBe(1);
        expect(run.out).toContain("could not back up");
        expect(box.state()).toEqual(before);
      });

      it("is looked at again after a power cut in the look", async () => {
        const box = made.box();
        write(box, saying("in the log"));
        box.on("cp", `case "$*" in *check/db-wal*) ${cut} ;; esac`);
        expect((await box.official(["check"])).code).toBe(null);
        expect(box.has("home/.t3/fork-install/check/db")).toBe(true);
        box.remove("home/on/cp");
        await checked(box);
        expect(box.has("home/.t3/fork-install/checked")).toBe(true);
      });

      it.each([
        ["database", "db"],
        ["log", "db-wal"],
      ])("is checked with T3 stopped when the look could not clone the %s", async (_, file) => {
        const box = made.box();
        write(box, saying("in the log"));
        // An empty database passes every check, whatever its log says.
        box.on("cp", `case "$*" in *check/${file}) : >"$3"; exit 1 ;; esac`);
        expect((await checked(box)).out).toContain("with T3 stopped");
        expect(box.has("home/.t3/fork-install/checked")).toBe(false);
        const run = await install(box);
        expect(run, run.out).toMatchObject({ code: 0 });
        expect(run.down).toContain("integrity_check");
        expect(wordsIn(backupOf(box))).toContain("in the log");
      });

      it("is checked with T3 stopped when nothing was checked before", async () => {
        const box = made.box();
        expect(await box.official(["prepare", NEW.fork])).toMatchObject({ code: 0 });
        const run = await install(box);
        expect(run, run.out).toMatchObject({ code: 0 });
        expect(run.down).not.toContain(".backup");
        expect(run.down).toContain("integrity_check");
      });

      it("is checked with T3 stopped, and the reason is said, when the look finds the database busy", async () => {
        const box = made.box();
        box.on(
          "sqlite3",
          `case "$*" in *check/db*) echo "Error: database is locked (5)" >&2; exit 5 ;; esac`,
        );
        const { out } = await checked(box);
        expect(out).toContain("database is locked");
        expect(out).toContain("with T3 stopped");
        const run = await install(box);
        expect(run, run.out).toMatchObject({ code: 0 });
        expect(run.down).toContain("integrity_check");
      });

      it("counts as checked only for the job that looked, and not after a repair", async () => {
        const box = made.box();
        await checked(box);
        // By hand, once that job has ended.
        box.endJob();
        const run = await install(box);
        expect(run, run.out).toMatchObject({ code: 0 });
        expect(run.down).toContain("integrity_check");

        const left = made.box();
        await checked(left);
        left.file(".t3/fork-install/check/db");
        expect(await left.official(["repair"])).toMatchObject({ code: 0 });
        expect(left.has("home/.t3/fork-install/checked")).toBe(false);
        expect(left.has("home/.t3/fork-install/check")).toBe(false);
      });

      it("is looked at anew, before the stop, once an unfinished install was put right", async () => {
        const box = made.box();
        box.asJob();
        box.on("t3", `case "$1" in service) rm "$HOME/on/t3"; ${cut} ;; esac`);
        expect((await box.official(["install", NEW.fork])).code).toBe(null);
        expect(box.has("home/.t3/fork-install/run")).toBe(true);
        // A look of this job's own, at the database the repair may replace.
        box.file(".t3/fork-install/checked", NodeFS.readlinkSync(box.lock));
        const run = await box.official(["install", NEW.fork, "--prepared"], { STEP_HOW: "count" });
        expect(run, run.out).toMatchObject({ code: 0 });
        const steps = box.steps();
        const looks = steps.flatMap((step, at) => (step.includes("integrity_check") ? [at] : []));
        expect(looks).toHaveLength(1);
        const stop = steps.findLastIndex((step) => step.includes("launchctl bootout --wait"));
        expect(looks[0]).toBeLessThan(stop);
      });

      it("is not looked at again by the same job for half an hour", async () => {
        const box = made.box();
        await checked(box);
        const looks = async () => {
          box.remove("home/steps.log");
          expect(await box.official(["check"], { STEP_HOW: "count" })).toMatchObject({ code: 0 });
          return box.steps().filter((step) => step.includes("integrity_check")).length;
        };
        expect(await looks()).toBe(0);
        age(box);
        expect(await looks()).toBe(1);
      });

      it("forgets a look that is too old, when no new one can be had", async () => {
        const box = made.box();
        await checked(box);
        age(box);
        box.on("cp", `case "$*" in *check/db) : >"$3"; exit 1 ;; esac`);
        const again = await box.official(["check"]);
        expect(again.out).toContain("with T3 stopped");
        expect(box.has("home/.t3/fork-install/checked")).toBe(false);
        const run = await install(box);
        expect(run, run.out).toMatchObject({ code: 0 });
        expect(run.down).toContain("integrity_check");
      });

      it("is checked with T3 stopped when the look finds no log, which a server's database has", async () => {
        const box = made.box();
        box.sql("pragma journal_mode = delete");
        expect((await checked(box)).out).toContain("with T3 stopped");
        expect(box.has("home/.t3/fork-install/checked")).toBe(false);
      });

      it("stops nothing when an app was opened during the look, by hand", async () => {
        const box = made.box();
        box.on("sqlite3", `case "$*" in *integrity_check*) touch "$HOME/app-running" ;; esac`);
        const run = await box.official(["install", NEW.fork]);
        expect(run.code).toBe(1);
        expect(run.out).toContain("was opened during the look");
        expect(stops(box)).toEqual([]);
      });

      it.each([
        ["a page", 4100],
        ["the schema's page", 100],
        ["the file's header", 0],
      ])("refuses a database damaged in %s with nothing stopped", async (_, at) => {
        const box = made.box();
        write(box, "pragma wal_checkpoint(truncate)", true);
        damage(`${box.root}/${live}`, at);
        const by_hand = await box.official(["install", NEW.fork]);
        expect(by_hand.code).toBe(1);
        expect(by_hand.out).toContain("failed its integrity check; nothing was installed");
        expect(stops(box)).toEqual([]);
        // What an earlier look found does not stand for this one.
        box.file(".t3/fork-install/checked", "1 of another job");
        expect((await box.official(["check"])).code).toBe(1);
        expect(box.has("home/.t3/fork-install/checked")).toBe(false);
        expect(box.has("home/.t3/fork-install/check")).toBe(false);
      });

      it("is looked at in one read, whatever the server writes and folds meanwhile", async () => {
        const box = made.box();
        const rows = `insert into many select hex(randomblob(200)) from generate_series(1, 400)`;
        write(box, `create table many (x text); create index of_many on many (x)`, true);
        // Between the clone of the database and the one of its log. After the fold the log has only
        // the pages the delete touched, and they point at others the earlier clone lacks.
        box.on(
          "cp",
          `case "$*" in *-wal*) /usr/bin/sqlite3 "$HOME/.t3/userdata/statev2.sqlite" -cmd ".dbconfig no_ckpt_on_close on" "${rows}" "pragma wal_checkpoint(truncate)" "delete from many where rowid < 200" >/dev/null 2>&1; touch "$HOME/wrote" ;; esac`,
        );
        await checked(box);
        expect(box.has("home/wrote")).toBe(true);
        expect(box.has("home/.t3/fork-install/checked")).toBe(true);
      });
    });

    // Cut off as the new server is asked for its threads; launchd starts it again at login.
    const cutLate = async (box: Box) => {
      box.on("t3", `case "$1" in thread) rm "$HOME/on/t3"; ${cut} ;; esac`);
      const { code } = await box.official(["install", NEW.fork]);
      expect(code).toBe(null);
      expect(box.state()).toMatchObject({ server: NEW.fork, unfinished: ["run", "stopped"] });
    };

    it("finishes a cut-off install whose server is in use by now, with what was written there", async () => {
      const box = made.box();
      await cutLate(box);
      box.says("after the cut");
      const stopped = stops(box).length;
      expect(await box.official(["repair"])).toMatchObject({ code: 0 });
      expect(box.state()).toMatchObject({
        app: `app ${NEW.app}`,
        server: NEW.fork,
        unfinished: [],
        database: { messages: ["after the cut", "m1", `said-${NEW.fork}`] },
      });
      expect(stops(box)).toHaveLength(stopped);
    });

    it("asks for the owner, and undoes nothing, when going back would lose a message", async () => {
      const box = made.box();
      await cutLate(box);
      box.file(`mute-${NEW.fork}`);
      box.says("after the cut");
      const before = box.state();
      const stopped = stops(box).length;
      const run = await box.official(["repair"]);
      expect(run.code).toBe(1);
      expect(stops(box)).toHaveLength(stopped);
      expect(run.out).toMatch(/T3 needs you: .* try again with: .*official\.sh repair/);
      expect(box.state()).toEqual(before);

      // Nor when nothing can tell whether it would.
      box.sql("drop table orchestration_v2_projection_messages");
      expect((await box.official(["repair"])).out).toContain("T3 needs you");
      expect(box.json("home/.t3/runtime/service-state.json").activeVersion).toBe(NEW.fork);

      // The install's own way out keeps it too, though it was written between its last look and the
      // stop of the server.
      const other = made.box();
      other.file(`mute-${NEW.fork}`);
      other.on(
        "launchctl",
        `[ "$1" != bootout ] || /usr/bin/sqlite3 "$HOME/.t3/userdata/statev2.sqlite" \
          "insert into orchestration_v2_projection_messages select 'late ' || count(*), 't1', 'user' from orchestration_v2_projection_messages"`,
      );
      expect((await other.official(["install", NEW.fork])).out).toContain("T3 needs you");
      expect(other.state()).toMatchObject({
        app: `app ${NEW.app}`,
        server: NEW.fork,
        running: true,
        unfinished: ["run", "stopped"],
        database: { messages: ["late 1", "late 3", "m1", `said-${NEW.fork}`] },
      });
    });

    it("comes out of 'T3 needs you' both ways, by the commands in FORK.md", async () => {
      const text = read("../../FORK.md");
      const steps = text.slice(text.indexOf('- **"T3 needs you":**')).split("```");
      const follow = (box: Box, block: number) => {
        const commands = (steps[block] ?? "").replace(/^sh\n/, "");
        const script = `${box.ownRepo()}/scripts/fork/way-out.sh`;
        const cd = 'cd "$(dirname "$0")/../.."';
        NodeFS.writeFileSync(script, `#!/bin/bash\n${cd}\n${commands}`, { mode: 0o755 });
        return box.run("way-out.sh", []);
      };
      const needsYou = async () => {
        const box = made.box();
        const before = box.state();
        await cutLate(box);
        box.file(`forgets-threads-${NEW.fork}`);
        box.says("after the cut");
        expect((await box.official(["repair"])).out).toContain('(FORK.md, "T3 needs you")');
        return { box, before };
      };
      const keep = await needsYou();
      expect(await follow(keep.box, 1)).toMatchObject({ code: 0 });
      expect(keep.box.state()).toMatchObject({
        app: `app ${NEW.app}`,
        server: NEW.fork,
        running: true,
        unfinished: [],
        database: { messages: ["after the cut", "m1", `said-${NEW.fork}`] },
      });

      const back = await needsYou();
      expect(await follow(back.box, 3)).toMatchObject({ code: 0 });
      expect(back.box.state()).toEqual(back.before);
      const saved = NodeFS.readdirSync(back.box.work).find((name) => name.startsWith("saved_"));
      expect(back.box.json(`home/.t3/fork-install/${saved}/messages.json`)).toEqual([
        { message_id: "after the cut", thread_id: "t1", role: "user" },
      ]);
      expect(back.box.has(`home/.t3/fork-install/${saved}/statev2.sqlite`)).toBe(true);
      expect(aside(back.box, "failed")).toEqual([]);

      // With messages nobody can read it stops while everything is still there.
      const stuck = await needsYou();
      stuck.box.sql("drop table orchestration_v2_projection_messages");
      expect((await follow(stuck.box, 3)).code).not.toBe(0);
      expect(stuck.box.has("home/.t3/userdata/statev2.sqlite")).toBe(true);
      expect((await stuck.box.official(["repair"])).out).toContain("T3 needs you");
      expect(stuck.box.has("home/service-loaded")).toBe(true);
    });

    it("gives a server that runs a minute of its own to answer a late repair, and a stopped one none", async () => {
      const box = made.box();
      await cutLate(box);
      const stopped = stops(box).length;
      box.on("curl", `echo >>"$HOME/asks"; [ "$(wc -l <"$HOME/asks")" -ge 4 ] || exit 7`);
      const wait = { T3_FORK_REPAIR_WAIT: "30" };
      expect(await box.official(["repair", "--unless-serving"], wait)).toMatchObject({ code: 0 });
      expect(box.state()).toMatchObject({ server: NEW.fork, unfinished: [] });
      expect(stops(box)).toHaveLength(stopped);

      const down = made.box();
      await cutLate(down);
      down.remove("home/service-loaded");
      // Of the new version alone: the undo asks the old one.
      down.on(
        "curl",
        `! grep -q '${NEW.fork}' "$HOME/.t3/runtime/service-state.json" || echo >>"$HOME/asks"`,
      );
      expect(await down.official(["repair"], wait)).toMatchObject({ code: 0 });
      expect(down.read("home/asks")).toBe("\n");
      expect(down.state()).toMatchObject({ server: OLD.fork, unfinished: [] });
    });

    it("puts the database back when the new server left one nobody can read, and keeps that", async () => {
      const box = made.box();
      const before = box.state();
      box.on(
        "curl",
        `rm "$HOME/on/curl"; cd "$HOME/.t3/userdata"; rm -f statev2.sqlite-*; echo broken >statev2.sqlite; exit 7`,
      );
      box.file(`mute-${NEW.fork}`);
      const run = await box.official(["install", NEW.fork]);
      expect(run.code).toBe(1);
      expect(run.out).not.toContain("T3 needs you");
      expect(box.state()).toEqual(before);
      const [kept] = aside(box, "unread");
      expect(box.read(`home/.t3/fork-install/${kept}/statev2.sqlite`)).toBe("broken\n");
      expect(notes(box)).toContain(
        `may hold messages of yours; it is kept in <box>/home/.t3/fork-install/${kept}`,
      );
      expect(aside(box, "failed")).toEqual([]);
    });

    it("keeps a database nobody can read, with what the owner wrote, through every later failed night", async () => {
      const box = made.box();
      const before = box.state();
      await cutLate(box);
      box.says("after the cut");
      // Its first page is damaged.
      const db = `${box.t3}/userdata/statev2.sqlite`;
      const header = NodeFS.readFileSync(db).subarray(0, 16);
      const damage = (file: string, bytes: Uint8Array) => {
        const open = NodeFS.openSync(file, "r+");
        NodeFS.writeSync(open, bytes, 0, 16, 0);
        NodeFS.closeSync(open);
      };
      damage(db, new Uint8Array(16));
      expect(await box.official(["repair"])).toMatchObject({ code: 0 });
      expect(box.state()).toEqual(before);
      const [kept, ...more] = aside(box, "unread");
      expect(more).toEqual([]);

      box.file(`mute-${NEW.fork}`);
      for (const night of [1, 2]) {
        expect((await box.official(["install", NEW.fork])).code, `night ${night}`).toBe(1);
        expect(aside(box, "unread")).toEqual([kept]);
        expect(aside(box, "failed")).toHaveLength(1);
      }
      damage(`${box.work}/${kept}/statev2.sqlite`, header);
      const saved = new NodeSqlite.DatabaseSync(`${box.work}/${kept}/statev2.sqlite`);
      const said = saved
        .prepare("select message_id from orchestration_v2_projection_messages")
        .all();
      saved.close();
      expect(said.map((row) => row["message_id"])).toContain("after the cut");

      // One that is whole and never opens goes the same way, with the log beside it.
      const shut = made.box();
      await cutLate(shut);
      shut.file(`mute-${NEW.fork}`);
      shut.file(".t3/userdata/statev2.sqlite-wal", "the log");
      shut.on("sqlite3", 'case "$*" in *userdata/statev2.sqlite*) exit 14 ;; esac');
      expect(await shut.official(["repair"])).toMatchObject({ code: 0 });
      expect(
        shut.read(`home/.t3/fork-install/${aside(shut, "unread")[0]}/statev2.sqlite-wal`),
      ).toBe("the log");
      expect(shut.state()).toEqual(before);
    });

    // A database and the log beside it, as sqlite reads the two, looked at in a copy.
    const wordsIn = (box: Box, file: string) => {
      const look = NodeFS.mkdtempSync(`${box.root}/look-`);
      for (const suffix of ["", "-wal"]) {
        if (NodeFS.existsSync(file + suffix)) {
          NodeFS.copyFileSync(file + suffix, `${look}/db${suffix}`);
        }
      }
      const db = new NodeSqlite.DatabaseSync(`${look}/db`);
      const rows = db.prepare("select message_id from orchestration_v2_projection_messages").all();
      db.close();
      return rows.map((row) => row["message_id"]);
    };
    // Written by a server that ended before it folded its log into the database.
    const saysInTheLog = (box: Box, id: string) =>
      NodeChildProcess.execFileSync("/usr/bin/sqlite3", [
        "-cmd",
        ".dbconfig no_ckpt_on_close on",
        `${box.t3}/userdata/statev2.sqlite`,
        `insert into orchestration_v2_projection_messages values ('${id}', 't1', 'user')`,
      ]);
    // Only one that does not open still has its log then: whatever opens it folds the log in.
    it("never leaves the database from before beside the new version's log, wherever the swap is cut", async () => {
      const ready = made.box();
      await cutLate(ready);
      ready.file(`mute-${NEW.fork}`);
      saysInTheLog(ready, "in the log");
      ready.on("sqlite3", 'case "$*" in *userdata/statev2.sqlite*) exit 14 ;; esac');
      const whole = made.clone(ready);
      expect(await whole.official(["repair"], { STEP_HOW: "count" })).toMatchObject({ code: 0 });
      const steps = whole.steps();
      const from = steps.findIndex((line) =>
        line.includes("mkdir -p <box>/home/.t3/fork-install/unread-db_"),
      );
      const to = steps.findIndex((line) => line.includes("t3 service install"));
      expect(from).toBeGreaterThan(0);
      expect(to - from).toBeGreaterThan(4);
      const cuts = steps.slice(from, to + 1).map((line, i) => ({ line, step: from + i + 1 }));
      // Judged once all have ended: a script that still runs would outlive the sandbox.
      const outcomes = await Promise.all(
        cuts.map(async ({ line, step }) => {
          const box = made.clone(ready);
          await box.official(["repair"], { STEP_HOW: "KILL", STEP_AT: String(step) });
          const db = `${box.t3}/userdata/statev2.sqlite`;
          const [backup = ""] = NodeFS.readdirSync(`${box.work}/backups`);
          const before = NodeFS.readFileSync(`${box.work}/backups/${backup}`);
          const log = NodeFS.existsSync(`${db}-wal`) && NodeFS.statSync(`${db}-wal`).size > 0;
          const mixed = log && NodeFS.readFileSync(db).equals(before);
          const kept = aside(box, "unread")
            .map((name) => `${box.work}/${name}/statev2.sqlite`)
            .filter((file) => NodeFS.existsSync(file));
          const words = [db, ...kept].flatMap((file) => wordsIn(box, file));

          // The new server starts and is written to, and the next repair cannot open that one either.
          box.login();
          saysInTheLog(box, "after the login");
          const { code } = await box.official(["repair"]);
          const all = aside(box, "unread").flatMap((name) =>
            wordsIn(box, `${box.work}/${name}/statev2.sqlite`),
          );
          return { line, mixed, words, code, all };
        }),
      );
      for (const { line, mixed, words, code, all } of outcomes) {
        expect(
          mixed,
          `cut at "${line}": the database from before lies beside the new version's log`,
        ).toBe(false);
        expect(words, `cut at "${line}": what was only in the log`).toContain("in the log");
        expect(code, `cut at "${line}", then a second repair`).toBe(0);
        expect(all, `cut at "${line}", then a second repair`).toEqual(
          expect.arrayContaining(["in the log", "after the login"]),
        );
      }
    });

    it("decides on the database once: one that shuts after its messages were looked at stays where it is", async () => {
      const box = made.box();
      box.file("no-migration");
      await cutLate(box);
      box.file(`mute-${NEW.fork}`);
      box.says("after the cut");
      // From the moment the undo has taken the new app out.
      box.on(
        "sqlite3",
        'case "$*" in *userdata/statev2.sqlite*) [ ! -e "$HOME/.t3/fork-install/run/new.app" ] || exit 14 ;; esac',
      );
      expect(await box.official(["repair"])).toMatchObject({ code: 0 });
      box.remove("home/on/sqlite3");
      expect(box.state()).toMatchObject({ server: OLD.fork, unfinished: [] });
      expect(box.state().database.messages).toContain("after the cut");
      expect((await box.official(["install", NEW.fork])).code).toBe(1);
      expect(box.state().database.messages).toContain("after the cut");
      expect([...aside(box, "failed"), ...aside(box, "unread")]).toEqual([]);
    });

    it("goes by what it reads once the server has stopped, when the database did not open before", async () => {
      const whileServed =
        'case "$*" in *userdata/statev2.sqlite*) [ ! -e "$HOME/service-loaded" ] || exit 14 ;; esac';
      const box = made.box();
      const before = box.state();
      await cutLate(box);
      box.file(`mute-${NEW.fork}`);
      box.on("sqlite3", whileServed);
      expect(await box.official(["repair"])).toMatchObject({ code: 0 });
      expect(box.state()).toEqual(before);
      expect(aside(box, "unread"), "it was read, so no result has to name it").toEqual([]);
      expect(aside(box, "failed")).toHaveLength(1);

      const other = made.box();
      await cutLate(other);
      other.file(`mute-${NEW.fork}`);
      other.says("after the cut");
      other.on("sqlite3", whileServed);
      const cut_off = other.state();
      expect((await other.official(["repair"])).out).toContain("T3 needs you");
      expect(other.state()).toEqual(cut_off);
      expect([...aside(other, "failed"), ...aside(other, "unread")]).toEqual([]);

      // Nor is one replaced whose schema turns out to be the old one's.
      const same = made.box();
      same.file("no-migration");
      await cutLate(same);
      same.file(`mute-${NEW.fork}`);
      same.says("after the cut");
      same.on("sqlite3", whileServed);
      expect(await same.official(["repair"])).toMatchObject({ code: 0 });
      expect(same.state()).toMatchObject({ server: OLD.fork, unfinished: [] });
      expect(same.state().database.messages).toContain("after the cut");
      expect([...aside(same, "failed"), ...aside(same, "unread")]).toEqual([]);
    });

    // Two of every three tries on the live database fail, once an install has moved the service.
    const failsTwice = `case "$*" in *userdata/statev2.sqlite*) if [ -e "$HOME/.t3/fork-install/run/started" ]; then
      echo >>"$HOME/tries"; [ $(($(wc -l <"$HOME/tries") % 3)) = 0 ] || exit 14; fi ;; esac`;
    it("asks a database again that did not open the first two times, and replaces nothing for that", async () => {
      const box = made.box();
      box.file(`mute-${NEW.fork}`);
      box.file("no-migration");
      box.on("sqlite3", failsTwice);
      const before = box.state();
      expect((await box.official(["install", NEW.fork])).code).toBe(1);
      expect(box.has("home/tries")).toBe(true);
      const messages = ["m1", `said-${NEW.fork}`];
      expect(box.state()).toEqual({
        ...before,
        database: { ...before.database, events: 3, messages },
      });
      expect([...aside(box, "failed"), ...aside(box, "unread")]).toEqual([]);

      // The third answer reads as the first would, one with no rows too.
      const third = made.box();
      third.sql("delete from effect_sql_migrations");
      third.file(`mute-${NEW.fork}`);
      third.file("no-migration");
      third.on("sqlite3", failsTwice);
      expect((await third.official(["install", NEW.fork])).code).toBe(1);
      expect(third.state().database.messages).toEqual(messages);
      expect([...aside(third, "failed"), ...aside(third, "unread")]).toEqual([]);

      // Nor is the owner asked for when they wrote nothing, or passed over when they did.
      const quiet = made.box();
      const start = quiet.state();
      await cutLate(quiet);
      quiet.file(`mute-${NEW.fork}`);
      quiet.on("sqlite3", failsTwice);
      expect(await quiet.official(["repair"])).toMatchObject({ code: 0 });
      expect(quiet.state()).toEqual(start);
      const other = made.box();
      await cutLate(other);
      other.file(`mute-${NEW.fork}`);
      other.says("after the cut");
      other.on("sqlite3", failsTwice);
      const cut_off = other.state();
      expect((await other.official(["repair"])).out).toContain("T3 needs you");
      expect(other.state()).toEqual(cut_off);
    });

    it("keeps three backups and one database moved aside after a failed night too", async () => {
      const box = made.box();
      const old = [1, 2, 3, 4].map((day) => `2026010${day}_000000`);
      for (const at of old) {
        box.file(`.t3/fork-install/backups/statev2.sqlite_${at}`);
        box.file(`.t3/fork-install/failed-db_${at}/statev2.sqlite`);
      }
      box.file(`mute-${NEW.fork}`);
      expect((await box.official(["install", NEW.fork])).code).toBe(1);
      const kept = NodeFS.readdirSync(`${box.work}/backups`);
      expect(kept).toHaveLength(3);
      expect(kept.slice(0, 2)).toEqual([`statev2.sqlite_${old[2]}`, `statev2.sqlite_${old[3]}`]);
      const [moved, ...more] = aside(box, "failed");
      expect(more).toEqual([]);
      expect(old.map((at) => `failed-db_${at}`)).not.toContain(moved);
      expect(notes(box)).toMatch(new RegExp(`kept in <box>.*/${moved} \\([\\d.]+[BKMG]\\)`));
    });

    it("gives a slow server its time by the clock, and one that hangs its limit", async () => {
      const box = made.box();
      const asks = `echo >>"$HOME/asks"`;
      box.on("curl", `${asks}; [ "$(wc -l <"$HOME/asks")" -ge 4 ] || exit 7`);
      expect(
        await box.official(["install", NEW.fork], { T3_FORK_ANSWER_WAIT: "30" }),
      ).toMatchObject({ code: 0 });
      expect(box.read("home/asks")).toBe("\n\n\n\n");

      // Each ask takes longer than the limit: one by the install, one by its repair.
      const slow = made.box();
      const ofNew = `grep -q '${NEW.fork}' "$HOME/.t3/runtime/service-state.json"`;
      slow.on("curl", `! ${ofNew} || { ${asks}; /bin/sleep 1.1; exit 7; }`);
      expect((await slow.official(["install", NEW.fork], { T3_FORK_ANSWER_WAIT: "1" })).code).toBe(
        1,
      );
      expect(slow.read("home/asks")).toBe("\n\n");

      const hangs = made.box();
      const before = hangs.state();
      hangs.file(`service-hangs-${NEW.fork}`);
      const run = await hangs.official(["install", NEW.fork], { T3_FORK_SERVICE_WAIT: "1" });
      expect(run.out).toContain(`background service did not start on ${NEW.fork}`);
      expect(hangs.state()).toEqual(before);
    });

    it("moves no app into something that came to lie in its place", async () => {
      const box = made.box();
      const before = box.state();
      box.on("mv", 'case "$2" in */run/old.app) /bin/mv "$@"; /bin/mkdir "$1"; exit ;; esac');
      const run = await box.official(["install", NEW.fork]);
      expect(run.code).toBe(1);
      expect(run.out).toContain("is at <box>/Applications".replace("<box>", box.root));
      expect(box.state()).toEqual(before);
    });

    it("runs one install at a time, and not under a holder that is gone", async () => {
      const box = made.box();
      const before = box.state();
      const logs = `${box.home}/Library/Logs/T3 Code (Fork)`;
      const lock = `${logs}/auto-install.lock`;
      const hold = (name: string) => {
        NodeFS.rmSync(lock, { force: true });
        NodeFS.symlinkSync(name, lock);
      };
      NodeFS.mkdirSync(logs, { recursive: true });
      const began = NodeChildProcess.execFileSync(
        "ps",
        ["-o", "lstart=", "-p", String(process.pid)],
        { encoding: "utf8", env: { LC_ALL: "C", TZ: "UTC" } },
      )
        .trim()
        .replaceAll(/ +/g, " ");
      hold(`${process.pid} ${began}`);
      for (const command of [
        ["install", NEW.fork],
        ["prepare", NEW.fork],
        ["again", NEW.fork],
        ["repair"],
        ["back"],
        ["leave"],
        ["by-hand"],
        ["switch-check"],
      ]) {
        const run = await box.official(command);
        expect(run, command[0]).toMatchObject({ code: 1 });
        expect(run.out).toContain(`another install runs (pid ${process.pid}, holding ${lock})`);
      }
      // Nor a mistyped one: `why` is the running install's.
      expect((await box.official(["install"])).out).toContain("needs an argument");
      expect(box.state()).toEqual(before);
      expect(box.has("home/.t3/fork-install/why")).toBe(false);
      expect(NodeFS.readlinkSync(lock)).toBe(`${process.pid} ${began}`);
      // Its number went to another process, as after a restart.
      hold(`${process.pid} Thu Jan 1 00:00:00 1970`);
      expect(await box.official(["install", NEW.fork])).toMatchObject({ code: 0 });
      expect(NodeFS.readdirSync(logs)).toEqual([]);
      // A holder that is gone holds on while something it started lives, in its group.
      const left = NodeChildProcess.spawnSync(
        "/usr/bin/perl",
        [
          "-e",
          'setpgrp(0, 0); my $kid = fork(); if ($kid) { print "$$ $kid"; exit 0 } close(STDOUT); sleep 60',
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      );
      const [leader = "", kid = ""] = left.stdout.split(" ");
      hold(`${leader} Thu Jan 1 00:00:00 1970`);
      const beside = await box.official(["repair"]);
      expect(beside).toMatchObject({ code: 1 });
      expect(beside.out).toContain(`another install runs (pid ${leader}, `);
      process.kill(Number(kid), "SIGKILL");
      // Until it is gone.
      NodeChildProcess.spawnSync("/bin/sh", [
        "-c",
        `while kill -0 ${Number(kid)} 2>/dev/null; do /bin/sleep 0.05; done`,
      ]);
      expect(await box.official(["repair"])).toMatchObject({ code: 0 });
      expect(NodeFS.readdirSync(logs)).toEqual([]);
      // Nor does a step go on under the lock of the job that started it, once that job is gone.
      const gone = `${process.pid} Thu Jan 1 00:00:00 1970`;
      hold(gone);
      box.on("lsregister", `readlink '${lock}' >"$HOME/held-by"`);
      const step = await box.official(["again", NEW.fork], { T3_FORK_LOCK: gone });
      expect(step).toMatchObject({ code: 0 });
      expect(box.read("home/held-by")).toMatch(/^\d+ \w{3} .* \d{4}\n$/);
      expect(box.read("home/held-by")).not.toBe(`${gone}\n`);
      expect(NodeFS.readdirSync(logs)).toEqual([]);
    });

    it("refuses to swap again with an app open or on Tundra, and to install what nothing prepared", async () => {
      const box = made.box();
      const before = box.state();
      expect((await box.official(["install", NEW.fork, "--prepared"])).out).toContain(
        "nothing is prepared",
      );
      box.file("app-running", "com.t3tools.t3code\n");
      expect((await box.official(["again", NEW.fork])).out).toContain("a T3 Code app runs");
      expect(box.state()).toEqual(before);
      const other = made.box();
      other.onTundra();
      expect((await other.official(["again", NEW.fork])).out).toContain("not on the official app");
      expect(stops(box)).toEqual([]);
      // Nor before a server of another version: the app would show its screens to the wrong one.
      const mixed = made.box();
      mixed.remove("home/.t3/fork-install/job-proved");
      const old = mixed.state();
      const again = await mixed.official(["again", NEW.fork]);
      expect(again.code).toBe(1);
      expect(again.out).toContain(`the server is ${OLD.fork}, not ${NEW.fork}`);
      expect(mixed.state()).toEqual(old);
      expect(mixed.has("home/.t3/fork-install/job-proved")).toBe(false);
    });

    it("removes only one name in a folder", () => {
      const code = read("official.sh");
      const remove = /^remove_in\(\) \{[^]*?^\}/m.exec(code)?.[0] ?? "";
      const root = `${made.box().root}/only`;
      NodeFS.mkdirSync(`${root}/in`, { recursive: true });
      NodeFS.mkdirSync(`${root}/beside`);
      const run = (name: string) =>
        NodeChildProcess.spawnSync(
          "/bin/bash",
          [
            "-c",
            `t3_home="$1"; fail() { echo "$*"; exit 1; }\n${remove}\nremove_in "$1/in" "$2"`,
            "x",
            root,
            name,
          ],
          { encoding: "utf8" },
        );
      for (const name of ["", ".", "..", "../beside", "a/b"]) {
        expect(run(name).stdout, name).toContain("will not remove");
      }
      expect(NodeFS.readdirSync(root).sort()).toEqual(["beside", "in"]);
      expect(run("gone")).toMatchObject({ status: 0, stdout: "" });
    });

    it("goes back alone when the new server never answers, and deletes no database", async () => {
      const box = made.box();
      box.file(`mute-${NEW.fork}`);
      const before = box.state();
      expect((await box.official(["install", NEW.fork])).out).toContain("did not answer as itself");
      expect(box.state()).toEqual(before);
      const failed = `${box.work}/${aside(box, "failed")[0]}/statev2.sqlite`;
      expect(NodeFS.existsSync(failed)).toBe(true);
      NodeFS.renameSync(failed, `${box.t3}/userdata/statev2.sqlite`);
      // What the new server had made of it, whole.
      expect(box.state().database).toMatchObject({ migrations: 2, events: 3, ok: "ok" });
    });

    it.each(["effect_sql_migrations", "fork_sql_migrations"])(
      "puts the database back after a migration in %s that changed only rows",
      async (list) => {
        const box = made.box();
        box.file(`mute-${NEW.fork}`);
        box.file("no-migration");
        box.file("data-migration", list);
        const before = box.state();
        expect((await box.official(["install", NEW.fork])).code).toBe(1);
        expect(box.state()).toEqual(before);
      },
    );

    it("removes again the settings and the t3 command that were not there before", async () => {
      const box = made.box();
      box.remove("home/.t3/userdata/client-settings.json");
      box.remove("home/.t3/bin/t3");
      box.file(`mute-${NEW.fork}`);
      const before = box.state();
      expect((await box.official(["install", NEW.fork])).code).toBe(1);
      expect(box.state()).toEqual(before);
      expect(box.has("home/.t3/userdata/client-settings.json")).toBe(false);
      expect(box.has("home/.t3/bin/t3")).toBe(false);
    });

    it("does not take an answer for the new server's when another version gives it", async () => {
      const box = made.box();
      const before = box.state();
      box.on("curl", `echo '{"serverVersion":"${OLD.fork}"}'; exit 0`);
      expect((await box.official(["install", NEW.fork])).out).toContain("did not answer as itself");
      expect(box.state()).toEqual(before);
    });

    it("does not take a server at its word that lists none of the threads", async () => {
      const box = made.box();
      box.file(`forgets-threads-${NEW.fork}`);
      const before = box.state();
      expect((await box.official(["install", NEW.fork])).code).toBe(1);
      expect(box.state()).toEqual(before);
    });

    it("keeps the database, and what was written meanwhile, when its schema did not change", async () => {
      const box = made.box();
      box.file(`mute-${NEW.fork}`);
      box.on(
        "curl",
        `/usr/bin/sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "insert or ignore into orchestration_v2_projection_messages values ('theirs', 't1', 'user')"`,
      );
      box.file("no-migration");
      const before = box.state();
      expect((await box.official(["install", NEW.fork])).code).toBe(1);
      // The owner's among them: nothing of theirs goes, so this is undone like any other.
      const messages = ["m1", `said-${NEW.fork}`, "theirs"];
      expect(box.state()).toEqual({
        ...before,
        database: { ...before.database, events: 3, messages },
      });
      expect(aside(box, "failed")).toEqual([]);
    });

    it("removes a link and never what it points at, and nothing in a folder outside ~/.t3", async () => {
      const box = made.box();
      const outside = `${box.root}/outside`;
      NodeFS.mkdirSync(`${outside}/staged`, { recursive: true });
      NodeFS.writeFileSync(`${outside}/staged/precious`, "");
      NodeFS.symlinkSync(`${outside}/staged`, `${box.work}/staged`);
      expect(await box.official(["prepare", NEW.fork, "--job"])).toMatchObject({ code: 0 });
      expect(NodeFS.lstatSync(`${box.work}/staged`).isSymbolicLink()).toBe(false);
      expect(NodeFS.existsSync(`${outside}/staged/precious`)).toBe(true);

      const other = made.box();
      NodeFS.mkdirSync(`${other.root}/outside/staged`, { recursive: true });
      NodeFS.rmSync(other.work, { recursive: true });
      NodeFS.symlinkSync(`${other.root}/outside`, other.work);
      expect((await other.official(["install", NEW.fork])).out).toContain("which is outside");
      expect(NodeFS.existsSync(`${other.root}/outside/staged`)).toBe(true);
    });

    it.each([
      ["fails", "exit 1"],
      ["is told to stop", "kill -TERM $PPID; exit 1"],
    ])("puts the app back alone when the second swap %s halfway", async (_, how) => {
      const box = made.box();
      expect(await box.official(["install", NEW.fork])).toMatchObject({ code: 0 });
      const before = box.state();
      box.on("mv", `case "$1" in */staged/*) ${how} ;; esac`);
      expect((await box.official(["again", NEW.fork])).code).not.toBe(0);
      expect(box.state()).toEqual(before);
    });

    it("says whose screens the app opened with, and that it could not tell", async () => {
      const box = made.box();
      const trace = "home/.t3/userdata/logs/desktop.trace.ndjson";
      expect((await box.official(["start"])).out).toBe("ours\n");
      // The two spans of one start came to lie in two files.
      expect(box.read(trace)).not.toContain("activate");
      box.remove(trace);
      box.remove(`${trace}.1`);
      // An earlier start that showed ours says nothing about this one.
      box.file(
        ".t3/userdata/logs/desktop.trace.ndjson.2",
        '{"name":"desktop.customFrontend.activate","traceId":"old","startTimeUnixNano":"1000000000"}\n',
      );
      box.file("drops-folder");
      expect((await box.official(["start"])).out).toBe("theirs\n");
      box.remove(trace);
      box.file("no-trace");
      expect((await box.official(["start"])).out).toBe("unknown\n");
      // Nor does a whole earlier start, when this one left no trace.
      const span = (name: string) =>
        JSON.stringify({ name, traceId: "old", startTimeUnixNano: "1000000000" });
      box.file(
        ".t3/userdata/logs/desktop.trace.ndjson",
        `${span("desktop.customFrontend.activate")}\n${span("desktop.startup")}\n`,
      );
      expect((await box.official(["start"])).out).toBe("unknown\n");
      // Until it comes: the app writes it once it is up.
      box.on(
        "sleep",
        `echo >>"$HOME/looks"; [ "$(wc -l <"$HOME/looks")" -lt 3 ] || { rm "$HOME/no-trace" "$HOME/drops-folder" "$HOME/on/sleep"; open x; }`,
      );
      expect((await box.official(["start"], { T3_FORK_LOOK_WAIT: "30" })).out).toBe("ours\n");
      box.file("open-fails");
      expect((await box.official(["start"])).code).toBe(1);
    });

    it("names Homebrew's one command only when its record holds nothing but the app", async () => {
      const box = made.box();
      const check = () => box.run("install.sh", ["--switch-check"]);
      expect((await check()).out).toContain("nothing to do");
      const record = (artifacts: Array<unknown>, blocks = false) =>
        box.file(
          "brew/Caskroom/t3-code@nightly/.metadata/INSTALL_RECEIPT.json",
          JSON.stringify({ uninstall_flight_blocks: blocks, uninstall_artifacts: artifacts }),
        );
      const zap = { zap: [{ trash: ["~/.t3/userdata"] }] };
      for (const bad of [
        () => record([{ app: [APP] }, { uninstall: [{ delete: "~/.t3" }] }]),
        () => record([{ app: [APP, "Other.app"] }]),
        () => record([{ app: [APP] }], true),
      ]) {
        bad();
        const refused = await check();
        expect(refused.code).toBe(1);
        expect(refused.out).not.toContain("brew uninstall");
      }
      record([{ app: [APP] }, zap]);
      const said = await check();
      expect(said).toMatchObject({ code: 0 });
      expect(said.out).toContain("brew uninstall --cask t3-code@nightly");
      expect(box.has(`home/.t3/fork-install/before-switch/${APP}/Contents/Info.plist`)).toBe(true);
      // Until it was run, the switch waits.
      box.onTundra();
      expect((await box.official(["prepare", NEW.fork, "--job", "--switch"])).out).toContain(
        "--switch-check",
      );
      expect(box.calls().filter((call) => call.startsWith("brew"))).toEqual([]);
    });

    it("goes back to Tundra only when Tundra is the build the server runs", async () => {
      const box = made.box();
      NodeFS.writeFileSync(`${box.ownRepo()}/release/none`, "");
      const git = `${box.repo}/bin/git`;
      NodeFS.writeFileSync(git, `#!/bin/sh\necho '${box.root}'\n`, { mode: 0o755 });
      NodeFS.writeFileSync(`${box.root}/fork-build-seconds`, "754\n");
      const before = box.state();
      const no = await box.run("install.sh", ["--back"]);
      expect(no.code).toBe(1);
      expect(no.out).toContain("scripts/fork/build.sh && scripts/fork/install.sh --tundra");
      expect(no.out).toContain("took 12 min 34 s");
      expect(box.state()).toEqual(before);

      const plist = `Applications/${APP}/Contents/Info.plist`;
      box.file(
        "../Applications/Tundra.app/Contents/Info.plist",
        (box.read(plist) ?? "").replace(OLD.app, OLD.fork),
      );
      expect(await box.run("install.sh", ["--back"])).toMatchObject({ code: 0 });
      expect(box.state()).toMatchObject({ mode: undefined, server: OLD.fork, running: true });
      expect(box.state().desktopSettings).not.toHaveProperty("customFrontend");
      expect(box.calls().at(-1)).toBe("open <box>/Applications/Tundra.app");
    });

    it("puts Tundra on a Mac with the official app only when asked, and with a build of it there", async () => {
      const box = made.box();
      expect((await box.run("install.sh", [])).out).toContain("pass --official");
      expect((await box.run("auto-install.sh", [])).out).toContain("pass --official");
      expect(box.state().mode).toBe("official\n");
      expect(stops(box)).toEqual([]);
    });

    // A Tundra build of a version the service has a runtime of, as build.sh leaves one.
    const withTundra = (box: Box, screens = "pk_live_test", version = OLD.fork) => {
      const release = `${box.ownRepo()}/release`;
      const tundra = `${box.root}/built/Tundra.app/Contents`;
      NodeFS.mkdirSync(`${tundra}/Resources`, { recursive: true });
      NodeFS.writeFileSync(`${tundra}/Resources/app.asar`, screens);
      NodeFS.writeFileSync(
        `${tundra}/Info.plist`,
        (box.read(`Applications/${APP}/Contents/Info.plist`) ?? "").replace(
          /0\.1\.19-[^<]+/,
          version,
        ),
      );
      const zip = `${release}/Tundra-${version}-arm64.zip`;
      const pack = `rm -f '${zip}'; ditto -c -k --keepParent '${box.root}/built/Tundra.app' '${zip}'`;
      NodeChildProcess.execFileSync("/bin/sh", ["-ec", pack]);
      // Never unpacked, as its runtime is there already.
      NodeFS.writeFileSync(`${release}/t3-${version}-darwin-arm64.tar.gz`, "");
      // There already, so none is compiled.
      box.file(".t3/runtime/t3-grant-holder");
      NodeFS.chmodSync(`${box.t3}/runtime/t3-grant-holder`, 0o755);
    };
    // One of the new version, whose runtime is there: the refusal comes after `t3 install`.
    const withNewTundra = (box: Box) => {
      const runtimes = `${box.t3}/runtime/versions`;
      const [from, to] = [`${runtimes}/${OLD.fork}`, `${runtimes}/${NEW.fork}`];
      NodeFS.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
      NodeFS.writeFileSync(`${to}/.install-complete`, `${NEW.fork}\n`);
      withTundra(box, "pk_live_test", NEW.fork);
    };
    const refusedTundras: Array<[string, (box: Box) => void, Array<string>, string]> = [
      ["an unknown argument", withTundra, ["--bogus"], "usage: install.sh"],
      ["no build of any", () => {}, [], "no build in"],
      ["no build of that version", withTundra, ["--version", NEW.fork], `no build ${NEW.fork}`],
      ["a build that is not whole", (box) => withTundra(box, "x"), [], "without T3 Connect"],
      [
        "settings that cannot be read",
        (box) => {
          withNewTundra(box);
          box.file(".t3/userdata/desktop-settings.json", '{"localEnvironmentEnabled":false,}');
        },
        [],
        "could not take this Mac off the official app",
      ],
      [
        "a t3 command that fails once it is written",
        (box) => {
          withNewTundra(box);
          box.on(
            "t3",
            `case "$0 $*" in *"${NEW.fork}/t3 install")
               mkdir -p "$T3CODE_INSTALL_BIN_DIR"; echo "$0" >"$T3CODE_INSTALL_BIN_DIR/t3"; exit 1 ;; esac`,
          );
        },
        [],
        "t3 install failed, so prune could remove",
      ],
      [
        "a t3 command that is not recorded",
        (box) => {
          withNewTundra(box);
          box.file("not-recorded");
        },
        [],
        "t3 install did not record",
      ],
      [
        "a t3 command that cannot be written at all",
        (box) => {
          withNewTundra(box);
          box.on("t3", 'case "$1" in install) exit 1 ;; esac');
        },
        [],
        `fork-bin/t3 may still run ${NEW.fork}, and the server is ${OLD.fork}`,
      ],
    ];
    it.each(refusedTundras)(
      "stays on the official app when --tundra meets %s",
      async (_, change, args, why) => {
        const box = made.box();
        change(box);
        const settings = box.read("home/.t3/userdata/desktop-settings.json");
        const run = await box.run("install.sh", ["--tundra", ...args]);
        expect(run.code).not.toBe(0);
        expect(run.out).toContain(why);
        expect(box.read("home/.t3/userdata/desktop-settings.json")).toBe(settings);
        expect(box.read("home/.t3/workflows/desktop-app.mode")).toBe("official\n");
        expect(box.has("Applications/Tundra.app")).toBe(false);
        expect(appVersion(box)).toBe(`app ${OLD.app}`);
        expect(box.has("home/service-loaded")).toBe(true);
        const installs = box.calls().filter((call) => call.startsWith("t3 "));
        // What ~/.t3/bin/t3 runs, where the refusal came that late: the server's own build.
        if (/could not take|t3 install/.test(why)) {
          expect(box.read("home/.t3/runtime/fork-bin/t3")).toContain(`${OLD.fork}/t3`);
          const back = `t3 ${OLD.fork} install into '<box>/home/.t3/runtime/fork-bin'`;
          expect(installs.at(-1)).toBe(back);
        } else {
          // Before that no t3 command is written: with no folder named, it would go to ~/.local/bin.
          expect(installs).toEqual([]);
        }
      },
    );

    it("leaves the official app once --tundra has put Tundra in", async () => {
      const box = made.box();
      withTundra(box);
      expect(await box.run("install.sh", ["--tundra"])).toMatchObject({ code: 0 });
      expect(box.state()).toMatchObject({ mode: undefined, server: OLD.fork, running: true });
      expect(box.state().desktopSettings).not.toHaveProperty("customFrontend");
      expect(box.has("Applications/Tundra.app")).toBe(true);
      expect(box.calls().at(-1)).toBe("open <box>/Applications/Tundra.app");

      // One that was cut off is finished first.
      const other = made.box();
      await cutLate(other);
      withTundra(other, "pk_live_test", NEW.fork);
      expect(await other.run("install.sh", ["--tundra"])).toMatchObject({ code: 0 });
      expect(other.state()).toMatchObject({ mode: undefined, server: NEW.fork, unfinished: [] });
    });

    // The app reads past the last comma, jq does not; jq reads an empty file, and prints nothing.
    it.each([
      ["install", '{"localEnvironmentEnabled":false,}'],
      ["back", '{"localEnvironmentEnabled":false,}'],
      ["back", ""],
    ])("leaves a settings file it cannot read as it is, on %s: '%s'", async (command, settings) => {
      const box = made.box();
      const tundra = "Applications/Tundra.app/Contents/Info.plist";
      const plist = box.read(`Applications/${APP}/Contents/Info.plist`) ?? "";
      box.file(`../${tundra}`, plist.replace(OLD.app, OLD.fork));
      expect(await box.official(["prepare", NEW.fork])).toMatchObject({ code: 0 });
      box.file(".t3/userdata/desktop-settings.json", settings);
      const args = command === "install" ? [NEW.fork, "--prepared"] : [];
      const run = await box.official([command, ...args]);
      expect(run.code).not.toBe(0);
      expect(run.out).toContain("it was left as it was");
      expect(box.read("home/.t3/userdata/desktop-settings.json")).toBe(settings);
      expect(box.read("home/.t3/workflows/desktop-app.mode")).toBe("official\n");
      expect(appVersion(box)).toBe(`app ${OLD.app}`);
    });

    it("builds for the official app: the guard and the download first, then no app of its own", async () => {
      const box = made.box();
      const repo = `${box.root}/checkout`;
      const put = (file: string, text: string, mode = 0o644) => {
        NodeFS.mkdirSync(`${repo}/${file}`.replace(/\/[^/]*$/, ""), { recursive: true });
        NodeFS.writeFileSync(`${repo}/${file}`, text, { mode });
      };
      put("scripts/fork/build.sh", read("build.sh"), 0o755);
      put(".env", "T3_CONNECT_KEY=pk_live_test\n");
      put("package.json", '{"engines":{"node":"26.13.1"}}');
      put("node_modules/.bin/vp", "", 0o755);
      put("native/resource-monitor/target/aarch64-apple-darwin/release/t3-resource-monitor", "");
      put("release/Tundra-0-arm64.zip", "");
      put("scripts/fork/official.sh", '#!/bin/sh\necho "official.sh $*" >>"$HOME/log"\n', 0o755);
      // Logs each step; the guard fails while $HOME/guard-fails is there.
      const mise = `#!/bin/bash
shift 3
case "$*" in *--input-type=module*) [ "$1" = sh ] || exit 0; shift 6 ;; esac
echo "app=\${APP_VERSION:-} $*" >>"$HOME/log"
case "$*" in
  *desktop-closure.ts*) [ ! -e "$HOME/guard-fails" ] ;;
  *build-cli-archive.ts*)
    while [ $# -gt 0 ]; do case "$1" in --version) v="$2" ;; --output-dir) o="$2" ;; esac; shift; done
    : >"$o/t3-$v-darwin-arm64.tar.gz" ;;
esac
`;
      NodeFS.writeFileSync(`${box.ownRepo()}/bin/mise`, mise, { mode: 0o755 });
      const git = "-c user.name=t -c user.email=t@t -c commit.gpgsign=false";
      NodeChildProcess.execFileSync(
        "/bin/sh",
        ["-ec", `git init -q; git ${git} commit -q --allow-empty -m x; git tag v${NEW.app}`],
        { cwd: repo, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } },
      );
      const build = async (...args: Array<string>) => {
        box.remove("home/log");
        const run = await box.run("../../../checkout/scripts/fork/build.sh", args);
        return { ...run, log: (box.read("home/log") ?? "").split("\n").filter(Boolean) };
      };
      box.file("guard-fails");
      const refused = await build("--official");
      expect(refused.code).toBe(1);
      expect(refused.log.at(-1)).toContain("desktop-closure.ts");
      expect(box.has("checkout/.git/fork-build-number")).toBe(false);
      expect(box.has("checkout/release/Tundra-0-arm64.zip")).toBe(true);

      box.remove("home/guard-fails");
      const official = await build("--official");
      expect(official, official.out).toMatchObject({ code: 0 });
      const version = `${NEW.app.replace("nightly", "fork")}.${box.read("checkout/.git/fork-build-number")?.trim()}`;
      expect(official.log.map((line) => line.replace(/ --.*/, ""))).toEqual([
        "app= node_modules/.bin/vp i",
        "app= node scripts/fork/desktop-closure.ts",
        `official.sh fetch v${NEW.app}`,
        `app=${version} node_modules/.bin/vp run`,
        "app= node scripts/apply-web-brand-assets.ts production apps/server/dist/client",
        "app= cargo build",
        `app=${version} node apps/server/scripts/cli.ts build-exe`,
        "app= node scripts/build-cli-archive.ts",
        "app= node scripts/smoke-cli-archive.ts",
      ]);
      expect(box.has(`checkout/release/t3-${version}-darwin-arm64.tar.gz`)).toBe(true);
      expect(box.read("checkout/.git/fork-builds")).toContain(version);
      // Only a Tundra build says how long one takes.
      expect(box.has("checkout/.git/fork-build-seconds")).toBe(false);
      const tundra = await build();
      expect(tundra.log.some((line) => line.includes("dist:desktop:dmg:arm64"))).toBe(true);
      expect(tundra.log.join("\n")).not.toMatch(/desktop-closure|official\.sh/);
      expect(box.read("checkout/.git/fork-build-seconds")).toMatch(/^\d+\n$/);
      expect((await build("--oficial")).code).toBe(2);
    });

    describe("auto-install.sh --official", () => {
      const job = (box: Box, args: Array<string> = [], version = NEW.fork) => {
        // The job reads the database read-only, which in WAL mode needs the live server's -shm file.
        // Apple's sqlite leaves one, where Node's removes it.
        NodeChildProcess.execFileSync("/usr/bin/sqlite3", [
          `${box.t3}/userdata/statev2.sqlite`,
          "select count(*) from sqlite_master",
        ]);
        const run = ["--run", "job", "--official", "--version", version, ...args];
        return box.run("auto-install.sh", run, { T3_FORK_AUTO_INSTALL_POLL: "0" });
      };

      it("hands launchd the mode, the build and the deadline", async () => {
        const box = made.box();
        const until = "4000000000";
        expect(
          await box.run("auto-install.sh", ["--official", "--switch", "--until", until]),
        ).toMatchObject({ code: 0 });
        const logs = `${box.home}/Library/Logs/T3 Code (Fork)`;
        const plist = NodeFS.readdirSync(logs).find((name) => name.endsWith(".plist"));
        const args = NodeFS.readFileSync(`${logs}/${plist}`, "utf8")
          .match(/<string>[^<]*<\/string>/g)
          ?.join("");
        expect(args).toContain(
          `<string>--version</string><string>${NEW.fork}</string><string>--official</string><string>--until</string><string>${until}</string><string>--switch</string>`,
        );
        for (const bad of [
          ["--switch"],
          ["--official", "--until", "morning"],
          ["--official", "--older"],
        ]) {
          expect((await box.run("auto-install.sh", bad)).code).toBe(2);
        }
        const none = await box.run("auto-install.sh", ["--official", "--version", OLD.fork]);
        expect(none.out).toContain("no build");
      });

      it("waits out a password window and an app that does not quit, then installs and says so", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        box.file("password-window", "1\n2\n");
        box.file("quit-refusals", "1\n");
        const run = await job(box);
        expect(run).toMatchObject({ code: 0 });
        expect(run.out).toContain("a password window is open");
        expect(run.out).toContain("did not take the quit");
        expect(result(box)).toMatchObject({
          outcome: "SUCCESS",
          reason: `installed ${NEW.fork}; our screens show`,
          from: OLD.fork,
          to: NEW.fork,
        });
        expect(box.state()).toMatchObject({ server: NEW.fork, unfinished: [] });
        expect(box.calls().filter((call) => call.startsWith("open"))).toEqual([
          `open <box>/Applications/${APP}`,
        ]);
        expect(box.calls().some((call) => call.startsWith("caffeinate -i -w"))).toBe(true);
      });

      // The rows a queued run, or one on the service, adds and ends.
      const runs = (statement: string) =>
        `/usr/bin/sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "${statement}"`;
      const begin = (id: string) =>
        runs(`insert into orchestration_v2_projection_runs values ('${id}', 't1', 'running')`);
      const end = runs("update orchestration_v2_projection_runs set status = 'completed'");
      const seen = runs("select run_id || ' ' || status from orchestration_v2_projection_runs");

      it("waits again when a run starts while the app quits, and cuts none off", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        box.on(
          "osascript",
          `case "$2" in *"to quit") [ -e "$HOME/late" ] || { touch "$HOME/late"; ${begin("late")}; } ;; esac`,
        );
        // The app is back for the wait, which may last hours.
        box.on("sleep", `cat "$HOME/app-running" >>"$HOME/open-in-waits"; ${end}`);
        box.on("launchctl", `case "$*" in bootout*code.service) ${seen} >"$HOME/cut-off" ;; esac`);
        const run = await job(box);
        expect(box.read("home/cut-off")).toBe("late completed\n");
        expect(run.out).toContain("A run started while the apps quit; waiting again.");
        expect(box.read("home/open-in-waits")).toBe("com.t3tools.t3code\n".repeat(3));
        expect(result(box).outcome).toBe("SUCCESS");
      });

      it("takes two idle reads in a row, as a run that ended may hand over to the next", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        box.sql("insert into orchestration_v2_projection_runs values ('first', 't1', 'running')");
        box.on(
          "sleep",
          `echo >>"$HOME/pauses"
           case "$(wc -l <"$HOME/pauses" | tr -d ' ')" in 1 | 3) ${end} ;; 2) ${begin("next")} ;; esac`,
        );
        box.on("osascript", `case "$2" in *"to quit") ${seen} >"$HOME/at-quit" ;; esac`);
        expect(await job(box)).toMatchObject({ code: 0 });
        expect(box.read("home/at-quit")).toBe("first completed\nnext completed\n");
      });

      it("checks everything again after the wait, before the app quits", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        const pending = `{"protocol":4,"activeVersion":"${OLD.fork}","update":{"status":"pending"}}`;
        box.on("sleep", `echo '${pending}' >"$HOME/.t3/runtime/service-state.json"`);
        expect((await job(box)).code).toBe(1);
        expect(result(box).reason).toContain("still pending");
        expect(box.has("home/app-running")).toBe(true);
        expect(stops(box)).toEqual([]);
      });

      it("checks the database before the app quits, and quits none for a run that began meanwhile", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        const first = '[ -e "$HOME/late" ]';
        box.on(
          "sqlite3",
          `case "$*" in *integrity_check*) echo "$([ -e "$HOME/app-running" ] && echo open || echo closed)" >>"$HOME/checks"
             ${first} || { touch "$HOME/late"; ${begin("late")}; } ;; esac`,
        );
        box.on("sleep", `cat "$HOME/app-running" >>"$HOME/open-in-waits"; ${end}`);
        box.on("osascript", `case "$2" in *"to quit") ${seen} >>"$HOME/at-quit" ;; esac`);
        const run = await job(box);
        expect(run, run.out).toMatchObject({ code: 0 });
        expect(box.read("home/at-quit")).toBe("late completed\n");
        // Once: the look still stands when that run has ended.
        expect(box.read("home/checks")).toBe("open\n");
      });

      it("ends with the reason, nothing quit or stopped, when the database is damaged", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        box.on(
          "sqlite3",
          `case "$*" in *integrity_check*) printf 'not a page' |
            dd of="$HOME/.t3/fork-install/check/db" bs=1 seek=4100 conv=notrunc 2>/dev/null ;; esac`,
        );
        expect((await job(box)).code).toBe(1);
        expect(result(box)).toMatchObject({
          outcome: "FAILED",
          reason: expect.stringContaining("failed its integrity check; nothing was installed"),
        });
        expect(box.has("home/app-running")).toBe(true);
        expect(stops(box)).toEqual([]);
      });

      it("lets the Mac sleep in every wait, and holds it awake while the app is replaced", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        // One line a look: between the two looks for a run, and before the quit.
        box.file("password-window", "1\n2\n");
        box.file("quit-refusals", "1\n");
        const awake = (where: string) =>
          `{ [ -e "$HOME/awake" ] && echo ${where} awake || echo ${where} asleep; } >>"$HOME/sleeps"`;
        // The second quit is taken, and a run starts in it: the third reason to wait again.
        box.on(
          "osascript",
          `case "$2" in *"to quit") [ -s "$HOME/quit-refusals" ] || [ -e "$HOME/late" ] || { touch "$HOME/late"; ${begin("late")}; } ;; esac`,
        );
        box.on(
          "sleep",
          `[ "$(cat "$HOME/.t3/fork-install/result.json" | jq -r .outcome)" = RUNNING ] || echo no result >>"$HOME/sleeps"
           ${awake("wait")}; ${end}`,
        );
        box.on("launchctl", `case "$*" in bootout*code.service) ${awake("swap")} ;; esac`);
        const run = await job(box);
        expect(run).toMatchObject({ code: 0 });
        expect(run.out).toMatch(/password window[^]*did not take the quit[^]*A run started while/);
        const waits = (box.read("home/sleeps") ?? "").trim().split("\n");
        expect(waits.pop()).toBe("swap awake");
        expect(new Set(waits)).toEqual(new Set(["wait asleep"]));
        // One between two idle reads before each of the four tries, and one for each reason.
        expect(waits).toHaveLength(7);
      });

      it("cuts no run off to undo an install that an earlier night left unfinished", async () => {
        const box = made.box();
        // Cut off before the service was moved: at login the old server is back, and in use.
        box.on("t3", `case "$1" in service) rm "$HOME/on/t3"; ${cut} ;; esac`);
        expect((await box.official(["install", NEW.fork])).code).toBe(null);
        box.file("service-loaded");
        box.remove("home/calls");
        box.sql("insert into orchestration_v2_projection_runs values ('mine', 't1', 'running')");
        box.on("sleep", end);
        box.on("launchctl", `case "$*" in bootout*code.service) ${seen} >>"$HOME/cut-off" ;; esac`);
        expect(await job(box)).toMatchObject({ code: 0 });
        expect(box.read("home/cut-off")).toMatch(/^(mine completed\n)+$/);
        expect(box.state()).toMatchObject({ server: NEW.fork, unfinished: [] });
      });

      it("undoes at once what an earlier night left when no server answers", async () => {
        const box = made.box();
        box.on("t3", `case "$1" in service) rm "$HOME/on/t3"; ${cut} ;; esac`);
        expect((await box.official(["install", NEW.fork])).code).toBe(null);
        const run = await job(box);
        expect(run).toMatchObject({ code: 0 });
        expect(run.out).toMatch(/T3 is on .* as before[^]*Waiting until no run is active/);
      });

      it("ends once its first step finished this very build, and stops T3 no second time", async () => {
        const box = made.box();
        await cutLate(box);
        const stopped = stops(box).length;
        expect(await job(box)).toMatchObject({ code: 0 });
        expect(result(box)).toMatchObject({
          outcome: "SUCCESS",
          reason: `installed ${NEW.fork}; our screens show`,
        });
        expect(stops(box)).toHaveLength(stopped);
        expect(box.state()).toMatchObject({ server: NEW.fork, running: true, unfinished: [] });
      });

      it("goes on after that at the switch, whose proof is the second replacement", async () => {
        const box = made.box();
        await cutLate(box);
        box.remove("home/.t3/fork-install/job-proved");
        expect(await job(box, ["--switch"])).toMatchObject({ code: 0 });
        expect(result(box).reason).toContain("replaced the app twice");
        expect(box.has("home/.t3/fork-install/job-proved")).toBe(true);
      });

      it("says that T3 needs the owner, with nothing quit", async () => {
        const box = made.box();
        await cutLate(box);
        box.says("after the cut");
        box.file(`forgets-threads-${NEW.fork}`);
        box.file("app-running", "com.t3tools.t3code\n");
        const before = box.state();
        expect((await job(box)).code).toBe(1);
        expect(result(box).reason).toMatch(/^T3 needs you: .*official\.sh repair$/);
        expect(box.state()).toEqual(before);
        expect(box.has("home/app-running")).toBe(true);
      });

      it.each([
        ["schema", "SELECT sql FROM sqlite_master"],
        ["threads", "SELECT project_id"],
      ])(
        "says that it could not read the database's %s, and what sqlite said",
        async (what, query) => {
          const box = made.box();
          const before = box.state();
          box.on(
            "sqlite3",
            `case "$*" in *"${query}"*) echo "sqlite says no" >&2; exit 14 ;; esac`,
          );
          const run = await job(box);
          expect(run.code).toBe(1);
          expect(result(box).reason).toMatch(new RegExp(`^could not read the ${what} of `));
          // Once, not once a try.
          expect(run.out.match(/sqlite says no/g)).toHaveLength(1);
          expect(box.state()).toEqual(before);
        },
      );

      // In a stand-in, whether `official.sh install` itself is what runs it.
      const byInstall = `case "$(ps -o args= -p $PPID)" in *"official.sh install"*) true ;; *) false ;; esac`;
      const opens = `! ${byInstall} || echo com.t3tools.t3code >"$HOME/app-running"`;
      it.each([
        ["last night's", OLD.fork, []],
        ["one of the same build", NEW.fork, []],
        ["last night's, at the switch", OLD.fork, ["--switch"]],
        ["one of the same build, at the switch", NEW.fork, ["--switch"]],
      ])(
        "says FAILED, and does nothing, when an app opens just before the install: %s mark is there",
        async (_, installed, args) => {
          const box = made.box();
          box.file(".t3/fork-install/installed", `${installed}\n`);
          if (args.length > 0) box.remove("home/.t3/fork-install/job-proved");
          box.on("pgrep", opens);
          const before = box.state();
          expect((await job(box, args)).code).toBe(1);
          expect(result(box).outcome).toBe("FAILED");
          expect(result(box).reason).toMatch(/^quit every T3 Code app first/);
          expect(box.state()).toEqual(before);
          expect(stops(box)).toEqual([]);
          expect(box.has("home/.t3/fork-install/job-proved")).toBe(args.length === 0);
        },
      );

      it("believes no mark of an install but its own: one that never began, one finished before, another build's", async () => {
        const failed = async (box: Box, version?: string) => {
          expect((await job(box, [], version)).code).toBe(1);
          expect(result(box).outcome).toBe("FAILED");
        };
        // The install ends before its first line has done anything.
        const none = made.box();
        none.file(".t3/fork-install/installed", `${NEW.fork}\n`);
        none.on("rm", `case "$*" in *fork-install/installed) ! ${byInstall} || exit 1 ;; esac`);
        await failed(none);

        // The install's own first step finished an earlier one of the same build, which the job had put
        // off. (Where the job finishes it, it ends there: the case above.)
        const late = made.box();
        await cutLate(late);
        late.file(`forgets-threads-${NEW.fork}`);
        late.on("sleep", `rm -f "$HOME/forgets-threads-${NEW.fork}"`);
        late.on("mv", 'case "$1" in */staged/*) exit 1 ;; esac');
        await failed(late);

        // Of another build, which the job's own first step finished: nothing of this one is there.
        const third = NEW.fork.replace(/\d+$/, "20261227020000");
        const withThird = async () => {
          const box = made.box();
          NodeFS.writeFileSync(`${box.ownRepo()}/release/t3-${third}-darwin-arm64.tar.gz`, "");
          await cutLate(box);
          return box;
        };
        const first = await withThird();
        await failed(first, third);
        expect(first.state()).toMatchObject({ server: NEW.fork, unfinished: [] });

        // Of another build: this one's install dies while it finishes that, and the job finishes it.
        const other = await withThird();
        const runtimes = `${other.t3}/runtime/versions`;
        NodeFS.cpSync(`${runtimes}/${NEW.fork}`, `${runtimes}/${third}`, {
          recursive: true,
          verbatimSymlinks: true,
        });
        NodeFS.writeFileSync(`${runtimes}/${third}/.install-complete`, `${third}\n`);
        other.file(`forgets-threads-${NEW.fork}`);
        other.on("sleep", `rm -f "$HOME/forgets-threads-${NEW.fork}"`);
        other.on(
          "cp",
          `case "$*" in */fork-install/installed) [ -e "$HOME/died" ] || { touch "$HOME/died"; exit 1; } ;; esac`,
        );
        await failed(other, third);
        expect(other.has("home/died")).toBe(true);
        expect(other.state()).toMatchObject({ server: NEW.fork, unfinished: [] });
      });

      it("keeps what the repair in its install noted", async () => {
        const box = made.box();
        await cutLate(box);
        // It serves, so the job puts the undo off; the old one answers as it should again.
        box.file(`forgets-threads-${NEW.fork}`);
        box.on(
          "t3",
          `case "$0 $1" in *${OLD.fork}*service) rm "$HOME/forgets-threads-${NEW.fork}" ;; esac`,
        );
        expect(await job(box)).toMatchObject({ code: 0 });
        expect(result(box).outcome).toBe("SUCCESS");
        expect(result(box).notes).toEqual([
          expect.stringContaining("The database from before the install is back"),
        ]);
        expect(aside(box, "failed")).toHaveLength(1);
      });

      it("names a database nobody could read in every result until it is gone", async () => {
        const box = made.box();
        box.on(
          "curl",
          `rm "$HOME/on/curl"; cd "$HOME/.t3/userdata"; rm -f statev2.sqlite-*; echo broken >statev2.sqlite; exit 7`,
        );
        box.file(`mute-${NEW.fork}`);
        expect((await job(box)).code).toBe(1);
        const [kept] = aside(box, "unread");
        const said = `may hold messages of yours, is kept in <box>/home/.t3/fork-install/${kept}`;
        expect(result(box).reason).toContain("did not answer as itself");
        expect(result(box).reason).toContain(said);
        box.remove(`home/mute-${NEW.fork}`);
        box.remove("home/app-running");
        expect(await job(box)).toMatchObject({ code: 0 });
        expect(result(box).reason).toMatch(/^installed .*; our screens show; a database/);
        expect(result(box).reason).toContain(said);
        box.remove(`home/.t3/fork-install/${kept}`);
        box.remove("home/app-running");
        expect(await job(box)).toMatchObject({ code: 0 });
        expect(result(box).reason).toBe(`installed ${NEW.fork}; our screens show`);
      });

      it("opens the new app when the switch needs the owner, and Tundra once an undo took it out", async () => {
        const box = made.box();
        box.onTundra();
        box.file(`mute-${NEW.fork}`);
        box.on(
          "curl",
          `/usr/bin/sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "insert or ignore into orchestration_v2_projection_messages values ('theirs', 't1', 'user')"`,
        );
        expect((await job(box, ["--switch"])).code).toBe(1);
        expect(result(box).reason).toMatch(/^T3 needs you/);
        expect(box.state()).toMatchObject({ app: `app ${NEW.app}`, server: NEW.fork });
        const opened = () => box.calls().filter((call) => call.startsWith("open"));
        expect(opened()).toEqual([`open <box>/Applications/${APP}`]);

        const half = made.box();
        half.onTundra({ nightly: true });
        half.file(`mute-${NEW.fork}`);
        half.file(`service-fails-${OLD.fork}`);
        expect((await job(half, ["--switch"])).code).toBe(1);
        expect(half.has("home/.t3/fork-install/run/started")).toBe(true);
        expect(half.calls().filter((call) => call.startsWith("open"))).toEqual([
          "open <box>/Applications/Tundra.app",
        ]);
      });

      it("counts an install as good whose server answers only its repair", async () => {
        const box = made.box();
        box.on("curl", 'rm "$HOME/on/curl"; exit 7');
        expect(await job(box)).toMatchObject({ code: 0 });
        expect(result(box)).toMatchObject({
          outcome: "SUCCESS",
          reason: `installed ${NEW.fork}; our screens show`,
        });
        expect(box.state()).toMatchObject({ server: NEW.fork, unfinished: [] });
      });

      it("says that the undo failed too, what is down and what to run", async () => {
        const box = made.box();
        box.file(`service-fails-${NEW.fork}`);
        box.on("mv", 'case "$1" in */run/old.app) exit 1 ;; esac');
        expect((await job(box)).code).toBe(1);
        const { reason } = result(box);
        expect(reason).toContain(`background service did not start on ${NEW.fork}`);
        expect(reason).toContain("Putting T3 right again failed too");
        expect(reason).toContain(`the background service is stopped and ${APP} is missing`);
        expect(reason).toMatch(/Run: .*official\.sh repair/);
      });

      it("holds its lock from the first step to the last, through every script it starts", async () => {
        const box = made.box();
        const held = `readlink "$HOME/Library/Logs/T3 Code (Fork)/auto-install.lock" >>"$HOME/held-by" || echo nobody >>"$HOME/held-by"`;
        // In the wait, as the service stops, and as the app opens: each after a script of its own ended.
        for (const command of ["sleep", "open"]) box.on(command, held);
        box.on("launchctl", `case "$*" in bootout*code.service) ${held} ;; esac`);
        expect(await job(box)).toMatchObject({ code: 0 });
        const { pid, began } = result(box);
        expect(box.read("home/held-by")).toBe(`${pid} ${began}\n`.repeat(3));
        expect(box.has("home/Library/Logs/T3 Code (Fork)/auto-install.lock")).toBe(false);
      });

      it("names itself in its result as long as it runs, by more than its number", async () => {
        const box = made.box();
        box.settings({ updateChannel: "nightly" });
        box.on(
          "sleep",
          `cp "$HOME/.t3/fork-install/result.json" "$HOME/running.json"
           LC_ALL=C TZ=UTC ps -o lstart= -p "$(jq .pid "$HOME/running.json")" | xargs >"$HOME/began"`,
        );
        expect(await job(box)).toMatchObject({ code: 0 });
        expect(box.json("home/running.json")).toMatchObject({
          outcome: "RUNNING",
          began: box.read("home/began")?.trim(),
        });
        expect(box.json("home/running.json").began).toMatch(/\d\d:\d\d:\d\d \d{4}$/);
        // Checked twice, said once.
        expect(result(box).notes).toEqual([expect.stringContaining("track is not Latest")]);
      });

      it.each([
        [2, 0, "replaced the app twice"],
        [
          3,
          1,
          "but the second replacement did not start: com.t3tools.t3code did not take the quit",
        ],
      ])(
        "asks the app three times to quit for the second swap: %i refusals",
        async (refusals, code, said) => {
          const box = made.box();
          box.on(
            "open",
            `rm "$HOME/on/open"; printf '${"x\\n".repeat(refusals)}' >"$HOME/quit-refusals"`,
          );
          expect((await job(box, ["--switch"])).code).toBe(code);
          expect(result(box).reason).toContain(said);
        },
      );

      // The clock passes the deadline in the given wait; 0 is before the first.
      const deadlineIn = (box: Box, wait: number) => {
        const date = `#!/bin/bash
if [ "$*" = +%s ] && [ -e "$HOME/past" ]; then
  [ ! -e "$HOME/awake" ] || touch "$HOME/awake-at-the-deadline"
  echo 5000000000
else exec /bin/date "$@"; fi
`;
        NodeFS.writeFileSync(`${box.ownRepo()}/bin/date`, date, { mode: 0o755 });
        if (wait === 0) box.file("past");
        return `echo >>"$HOME/waits"; [ "$(wc -l <"$HOME/waits")" -lt ${wait} ] || touch "$HOME/past"`;
      };
      const until = ["--until", "4000000000"];
      const window = "a password window is open";
      const refusal = "com.t3tools.t3code did not take the quit";
      const oneLook = "no run was active at the last look, and an install takes two such looks";

      // Each try waits twice: between its two looks for a run, and for what held it.
      it.each([
        ["password-window", 0, window],
        ["password-window", 1, window],
        ["password-window", 2, window],
        ["password-window", 3, window],
        ["quit-refusals", 0, oneLook],
        ["quit-refusals", 1, refusal],
        ["quit-refusals", 2, refusal],
        ["quit-refusals", 3, refusal],
      ])("names what held it when the deadline comes: %s, wait %i", async (held, wait, said) => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        box.file(held, "x\n".repeat(20));
        const before = box.state();
        box.on("sleep", deadlineIn(box, wait));
        expect((await job(box, until)).code).toBe(1);
        const { outcome, reason } = result(box);
        expect(outcome).toBe("FAILED");
        expect(reason).toContain(`: ${said}`);
        // An app that was asked to quit and did not is not opened a second time, and that is said.
        expect(reason).toMatch(
          /; nothing was installed(; did not open .*, as a T3 Code app runs.*)?$/,
        );
        expect(box.state()).toEqual(before);
        expect(box.has("home/app-running")).toBe(true);
        expect(stops(box)).toEqual([]);
      });

      it("names the thread that works at the deadline, not the window from before it", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        box.file("password-window", "x\n");
        box.on("sleep", `${deadlineIn(box, 2)}; [ -e "$HOME/past" ] || ${begin("r1")}`);
        expect((await job(box, until)).code).toBe(1);
        expect(result(box).reason).toMatch(
          /: threads.* active: .*t1 "One"; nothing was installed$/,
        );
      });

      it("lets the Mac sleep for a run that began in the look, and names that, not the quit refused before", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        box.file("quit-refusals", "x\n");
        box.on("sleep", deadlineIn(box, 99));
        // The second try's look, after the refusal: the deadline comes in the wait right after it.
        box.on("find", `case "$*" in *checked*) touch "$HOME/past"; ${begin("late")} ;; esac`);
        const run = await job(box, until);
        expect(run.code).toBe(1);
        expect(run.out).toContain(refusal);
        expect(result(box).reason).toMatch(/: threads.* active: .*t1 "One"; nothing was installed/);
        expect(box.has("home/awake-at-the-deadline")).toBe(false);
        expect(stops(box)).toEqual([]);
      });

      it.each([
        ["closes", 4, 0, "replaced the app twice; our screens show"],
        [
          "stays",
          50,
          1,
          `${window}; installed ${NEW.fork}, but the second replacement did not start`,
        ],
      ])(
        "waits for a password window before the second swap: it %s",
        async (_, looks, code, said) => {
          const box = made.box();
          const awake = (where: string) =>
            `{ [ -e "$HOME/awake" ] && echo ${where} awake || echo ${where} asleep; } >>"$HOME/sleeps"`;
          // As the new app asks for its keychain item: no quit is taken until that is answered.
          box.on(
            "open",
            `rm "$HOME/on/open"; printf '${"x\\n".repeat(looks)}' >"$HOME/password-window"`,
          );
          const held = `[ -s "$HOME/password-window" ]`;
          const past = deadlineIn(box, 9);
          box.on("sleep", `! ${held} || { ${awake("wait")}; ${past}; }`);
          box.on(
            "osascript",
            `case "$2" in *"to quit") ! ${held} || exit 1; ${awake("quit")} ;; esac`,
          );
          expect((await job(box, ["--switch", ...until])).code).toBe(code);
          expect(result(box).reason).toMatch(new RegExp(`${said}$`));
          const sleeps = new Set((box.read("home/sleeps") ?? "").trim().split("\n"));
          expect(sleeps).toEqual(new Set(["wait asleep", ...(code === 0 ? ["quit awake"] : [])]));
          expect(box.state()).toMatchObject({ server: NEW.fork, unfinished: [] });
          expect(box.has("home/app-running")).toBe(true);
        },
      );

      it("does not report the first swap's success when it is stopped before the second", async () => {
        const box = made.box();
        box.remove("home/.t3/fork-install/job-proved");
        box.on("open", `printf '${"x\\n".repeat(50)}' >"$HOME/password-window"`);
        // As launchd stops a job at logout: a signal from another process, in the wait for the window.
        box.on(
          "sleep",
          `[ ! -s "$HOME/password-window" ] || { touch "$HOME/told"; kill -TERM "$(cat "$HOME/pgid")"; /bin/sleep 1; }`,
        );
        await job(box, ["--switch"]);
        expect(box.has("home/told")).toBe(true);
        const { outcome, reason } = result(box);
        expect(outcome).toBe("FAILED");
        expect(reason).toContain(`installed ${NEW.fork}, but the job was stopped before`);
        expect(box.state()).toMatchObject({
          app: `app ${NEW.app}`,
          server: NEW.fork,
          running: true,
          unfinished: [],
        });
        expect(box.has("home/.t3/fork-install/job-proved")).toBe(false);
        expect(box.calls().filter((call) => call.startsWith("open"))).toHaveLength(1);
      });

      // As a logout, a Ctrl-C or a closed terminal during the swap: to the job and to all it started.
      const signalled = (signal: string) =>
        `rm "$HOME/on/t3"; kill -${signal} -- "-$(cat "$HOME/pgid")"; /bin/sleep 1`;
      it.each(["TERM", "INT", "HUP"])(
        "marks a result that %s ended, with all as it was before",
        async (signal) => {
          const box = made.box();
          const before = box.state();
          box.on("t3", `case "$1" in service) ${signalled(signal)} ;; esac`);
          await job(box);
          expect(result(box)).toMatchObject({ outcome: "FAILED", signal, touched: true });
          expect(box.state()).toEqual(before);
        },
      );

      it("writes its result and opens the app, though a second signal comes on its way out", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        box.on("t3", `case "$1" in service) ${signalled("TERM")} ;; esac`);
        // The way out opens the app that the job quit: the second signal comes there.
        box.on("open", `rm "$HOME/on/open"; kill -TERM -- "-$(cat "$HOME/pgid")"; /bin/sleep 1`);
        await job(box);
        expect(result(box)).toMatchObject({
          outcome: "FAILED",
          signal: "TERM",
          reason: expect.stringContaining("; opened T3 Code"),
        });
        expect(box.has("home/app-running")).toBe(true);
        expect(NodeFS.existsSync(box.lock)).toBe(false);
      });

      it("leaves a build in that its job was killed over as the app opened, and the morning starts none again", async () => {
        const box = made.box();
        // A power cut once all is in: the job's last word is that it runs.
        box.on("open", `rm "$HOME/on/open"; ${cut}`);
        expect((await job(box)).code).toBe(null);
        const { server, unfinished } = box.state();
        expect([server, unfinished, result(box).outcome]).toEqual([NEW.fork, [], "RUNNING"]);
        // The rules of the morning's tick, on what is left.
        const build = { commit: "c1", version: NEW.fork, sha256: "" };
        const plan = decide(
          {
            now: result(box).at + 600,
            began: 0,
            quiet: false,
            window: false,
            over: true,
            opens: 0,
            closes: 0,
            lastTick: null,
            downSince: null,
            land: true,
            alive: false,
            result: result(box),
            run: unfinished.includes("run") ? NEW.fork : null,
            stopped: unfinished.includes("stopped"),
            running: server,
            runningCommit: "c1",
            previous: OLD.fork,
            previousCommit: "c0",
            candidates: [
              { ...build, pushed: true, hasRunning: true, inRunning: true, archive: "same" },
            ],
            fetched: true,
            kept: [],
            names: [],
            supervised: true,
            nights: [],
          },
          {
            install: { build, from: { version: OLD.fork }, kept: [], tries: 1, at: 0, old: null },
            last: "",
            undone: "",
            told: "",
            mornings: {},
          },
        );
        expect([plan.start, plan.state.install?.ended?.kind]).toEqual([null, "found"]);
        // So T3 was stopped for this build once, and is not stopped for it again.
        expect(stops(box)).toHaveLength(1);
      });

      it("stops T3 once for a build whose job was killed in the install's last steps: the next job ends it", async () => {
        const box = made.box();
        // A power cut after the server answered, at the first that is done then.
        box.on("lsregister", `rm "$HOME/on/lsregister"; ${cut}`);
        expect((await job(box)).code).toBe(null);
        // No mark that T3 is stopped: it runs, and only the install's end is missing.
        expect(box.state()).toMatchObject({ server: NEW.fork, running: true, unfinished: ["run"] });
        expect(stops(box)).toHaveLength(1);
        expect((await job(box)).code).toBe(0);
        expect(result(box)).toMatchObject({ outcome: "SUCCESS", to: NEW.fork });
        expect(box.state()).toMatchObject({ server: NEW.fork, running: true, unfinished: [] });
        expect(stops(box)).toHaveLength(1);
      });

      it("marks no result that ended by itself", async () => {
        const box = made.box();
        // One that ends by itself has no such mark.
        box.file(`service-fails-${NEW.fork}`);
        expect((await job(box)).code).toBe(1);
        expect(result(box)).not.toHaveProperty("signal");
      });

      it("asks the server again before it says that a killed job's build is in", async () => {
        const box = made.box();
        await cutLate(box);
        // A server that answers as another version is not this build's.
        expect((await box.official(["serves", NEW.fork])).code).toBe(0);
        expect((await box.official(["serves", OLD.fork])).code).toBe(1);
        box.file(`mute-${NEW.fork}`);
        // The repair goes by what the server said before the kill.
        box.file(".t3/fork-install/run/answered");
        expect((await job(box)).code).toBe(1);
        expect(result(box)).toMatchObject({
          outcome: "FAILED",
          reason: expect.stringContaining(`${NEW.fork} is in, but its server does not answer now`),
        });
        expect(box.calls().filter((call) => call.startsWith("open"))).toEqual([]);
      });

      it("opens the app again when its time runs out after the quit", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        deadlineIn(box, 99);
        box.on(
          "osascript",
          `case "$2" in *"to quit") touch "$HOME/past"; ${begin("late")} ;; esac`,
        );
        expect((await job(box, until)).code).toBe(1);
        expect(result(box).reason).toMatch(
          /still waiting at .*; nothing was installed; opened T3 Code \(Nightly\)\.app/,
        );
        expect(box.has("home/app-running")).toBe(true);
        expect(box.has("home/.t3/fork-install/quit")).toBe(false);
      });

      it("opens the app again that a killed job had quit", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        // A power cut once the app is gone, before anything is stopped.
        box.on("pgrep", `[ -e "$HOME/app-running" ] || { rm "$HOME/on/pgrep"; ${cut}; }`);
        expect((await job(box)).code).toBe(null);
        expect(box.has("home/app-running")).toBe(false);
        expect(box.state().unfinished).toEqual([]);
        // The next job finds T3 in use until its time is over.
        box.sql("insert into orchestration_v2_projection_runs values ('mine', 't1', 'running')");
        deadlineIn(box, 0);
        expect((await job(box, until)).code).toBe(1);
        expect(result(box).reason).toMatch(
          /nothing was installed; opened T3 Code \(Nightly\)\.app/,
        );
        expect(box.has("home/app-running")).toBe(true);
        expect(box.has("home/.t3/fork-install/quit")).toBe(false);
      });

      it("installs nothing while a thread works, and says at the deadline which", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        box.sql("insert into orchestration_v2_projection_runs values ('r1', 't1', 'running')");
        const before = box.state();
        expect((await job(box, ["--until", "1000000000"])).code).toBe(1);
        expect(result(box).outcome).toBe("FAILED");
        expect(result(box).reason).toMatch(/still waiting at .*t1 "One"; nothing was installed$/);
        expect(result(box).touched).toBe(false);
        expect(box.state()).toEqual(before);
        expect(box.has("home/app-running")).toBe(true);

        // One it could not put right before the wait is still there, and named with the way to do it.
        const other = made.box();
        await cutLate(other);
        other.file(`forgets-threads-${NEW.fork}`);
        other.sql("insert into orchestration_v2_projection_runs values ('r1', 't1', 'running')");
        expect((await job(other, ["--until", "1000000000"])).code).toBe(1);
        expect(result(other).reason).toMatch(
          new RegExp(
            `nothing was installed, and an earlier install, of ${NEW.fork}, is still unfinished\\. When no run is active, run: .*official\\.sh repair$`,
          ),
        );
      });

      it("tells why an install failed, with the old app open again", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        box.file(`service-fails-${NEW.fork}`);
        const before = box.state();
        expect((await job(box)).code).toBe(1);
        expect(result(box)).toMatchObject({
          outcome: "FAILED",
          from: OLD.fork,
          to: NEW.fork,
          touched: true,
        });
        expect(result(box).reason).toContain(`background service did not start on ${NEW.fork}`);
        expect(box.state()).toEqual(before);
        expect(box.calls().at(-2)).toBe(`open <box>/Applications/${APP}`);
        // One that ends before it stops anything says nothing of its build, whatever the last one did.
        box.on("pgrep", opens);
        expect((await job(box)).code).toBe(1);
        expect(result(box)).toMatchObject({ outcome: "FAILED", touched: false });
      });

      it("counts an app that opened with upstream's screens as failed", async () => {
        const box = made.box();
        box.file("drops-folder");
        expect((await job(box)).code).toBe(1);
        expect(result(box).reason).toContain("shows upstream's screens");
      });

      it("leaves the result of the job that runs alone", async () => {
        const box = made.box();
        box.file(".t3/fork-install/result.json", '{"outcome":"RUNNING"}');
        const logs = `${box.home}/Library/Logs/T3 Code (Fork)`;
        NodeFS.mkdirSync(logs, { recursive: true });
        NodeFS.symlinkSync(String(process.pid), `${logs}/auto-install.lock`);
        expect((await job(box)).code).toBe(1);
        expect(result(box)).toEqual({ outcome: "RUNNING" });
      });

      it("proves at the switch that the job may replace the app, by doing it twice", async () => {
        const box = made.box();
        box.onTundra({ nightly: true });
        box.file("app-running", "com.t3tools.t3code.fork\n");
        expect(await job(box, ["--switch"])).toMatchObject({ code: 0 });
        expect(result(box).reason).toBe(
          `installed ${NEW.fork} and replaced the app twice; our screens show`,
        );
        expect(box.has("home/.t3/fork-install/job-proved")).toBe(true);
        const calls = box.calls();
        expect(calls.filter((call) => call.startsWith("open"))).toHaveLength(2);
        expect(calls.filter((call) => call.startsWith("lsregister -f"))).toHaveLength(2);
        expect(calls).toContain("lsregister -u <box>/Applications/Tundra.app");
        expect(appVersion(box)).toBe(`app ${NEW.app}`);
        // The first app is still the one to go back to, not the copy the second swap replaced.
        expect(box.read(`home/.t3/fork-install/previous/${APP}/Contents/Resources/app.asar`)).toBe(
          `app ${OLD.app}`,
        );
      });

      it("keeps the new app when only the second swap fails, and leaves the nights refused", async () => {
        const box = made.box();
        box.onTundra();
        // Only what the second swap unpacks is refused.
        box.on("open", 'touch "$HOME/badly-signed"');
        expect((await job(box, ["--switch"])).code).toBe(1);
        expect(result(box).outcome).toBe("FAILED");
        expect(result(box).reason).toMatch(/so nights stay refused: .*not signed by upstream/);
        expect(box.has("home/.t3/fork-install/job-proved")).toBe(false);
        expect(box.state()).toMatchObject({
          app: `app ${NEW.app}`,
          server: NEW.fork,
          running: true,
          unfinished: [],
        });
      });

      it("puts Tundra back when the switch fails, and leaves the nights refused", async () => {
        const box = made.box();
        box.onTundra();
        box.file("app-running", "com.t3tools.t3code.fork\n");
        box.file(`mute-${NEW.fork}`);
        const before = box.state();
        expect((await job(box, ["--switch"])).code).toBe(1);
        expect(box.state()).toEqual(before);
        expect(box.calls().at(-2)).toBe("open <box>/Applications/Tundra.app");
        expect(box.has("home/.t3/fork-install/job-proved")).toBe(false);
      });
    });
  },
);
