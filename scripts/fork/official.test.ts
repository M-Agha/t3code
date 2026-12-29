// oxlint-disable effecttsgo/node-builtin-import -- the scripts are run and read as files.
// Fork-only (FORK.md, "The official app"). official.sh and the job that runs it, end to end in a
// sandbox Mac (officialSandbox.ts). What a stop at each step leaves is official.crash.test.ts's.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { APP, type Box, NEW, OLD, template } from "./officialSandbox.ts";

const read = (file: string) => NodeFS.readFileSync(new URL(file, import.meta.url), "utf8");
const appVersion = (box: Box) => box.read(`Applications/${APP}/Contents/Resources/app.asar`);
const result = (box: Box) => box.json("home/.t3/fork-install/result.json");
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

    const refusals: Array<[string, string, (box: Box) => void, string?]> = [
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
      ["the disk is full", "GB free", () => {}, "999999999999"],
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
      async (_, why, change, spare) => {
        const box = made.box();
        change(box);
        const before = box.state();
        const run = await box.official(
          ["prepare", NEW.fork, "--job"],
          spare ? { T3_FORK_SPARE_KB: spare } : {},
        );
        expect(run.code).toBe(1);
        expect(run.out).toContain(why);
        expect(box.read("home/.t3/fork-install/why")).toContain(why);
        expect(box.state()).toEqual(before);
        expect(stops(box)).toEqual([]);
      },
    );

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
      const run = await box.official(["install", NEW.fork]);
      expect(run.code).toBe(1);
      expect(run.out).toContain("failed its integrity check");
      expect(box.state()).toEqual(before);

      box.remove("home/on/sqlite3");
      box.remove(`home/.t3/runtime/versions/${OLD.fork}/t3`);
      expect((await box.official(["install", NEW.fork])).out).toContain(
        "would go back to, is gone",
      );
      expect(box.state()).toEqual(before);
    });

    it("goes back alone when the new server never answers, and deletes no database", async () => {
      const box = made.box();
      box.file(`mute-${NEW.fork}`);
      const before = box.state();
      expect((await box.official(["install", NEW.fork])).out).toContain("did not answer as itself");
      expect(box.state()).toEqual(before);
      const aside = NodeFS.readdirSync(box.work).find((name) => name.startsWith("failed-db_"));
      const failed = `${box.work}/${aside}/statev2.sqlite`;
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
      box.file("no-migration");
      const before = box.state();
      expect((await box.official(["install", NEW.fork])).code).toBe(1);
      expect(box.state()).toEqual({ ...before, database: { ...before.database, events: 3 } });
      expect(NodeFS.readdirSync(box.work).filter((name) => name.startsWith("failed-db_"))).toEqual(
        [],
      );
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
      expect((await box.run("install.sh", ["--tundra"])).out).toContain("no Tundra build");
      expect(box.state().mode).toBe("official\n");
      expect(stops(box)).toEqual([]);
      NodeFS.writeFileSync(`${box.ownRepo()}/release/Tundra-${OLD.fork}-arm64.zip`, "");
      expect(await box.official(["leave"])).toMatchObject({ code: 0 });
      expect(box.state()).toMatchObject({ mode: undefined, server: OLD.fork, running: true });
      expect(box.state().desktopSettings).not.toHaveProperty("customFrontend");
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
      const job = (box: Box, args: Array<string> = []) => {
        // The job reads the database read-only, which in WAL mode needs the live server's -shm file.
        box.sql("pragma journal_mode = delete");
        const run = ["--run", "job", "--official", "--version", NEW.fork, ...args];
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
        for (const bad of [["--switch"], ["--official", "--until", "morning"]]) {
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
        box.on("osascript", `case "$2" in *"to quit") ${begin("late")} ;; esac`);
        box.on("sleep", end);
        box.on("launchctl", `case "$*" in bootout*code.service) ${seen} >"$HOME/cut-off" ;; esac`);
        const run = await job(box);
        expect(box.read("home/cut-off")).toBe("late completed\n");
        expect(run.out).toContain("A run started while the apps quit; waiting again.");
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

      it("lets the Mac sleep in every wait, and holds it awake while the app is replaced", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        box.file("password-window", "1\n");
        box.file("quit-refusals", "1\n");
        const awake = (where: string) =>
          `{ [ -e "$HOME/awake" ] && echo ${where} awake || echo ${where} asleep; } >>"$HOME/sleeps"`;
        // The second quit is taken, and a run starts in it: the third reason to wait again.
        box.on(
          "osascript",
          `case "$2" in *"to quit") [ -s "$HOME/quit-refusals" ] || ${begin("late")} ;; esac`,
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

      it("installs nothing while a thread works, and says at the deadline which", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        box.sql("insert into orchestration_v2_projection_runs values ('r1', 't1', 'running')");
        const before = box.state();
        expect((await job(box, ["--until", "1000000000"])).code).toBe(1);
        expect(result(box).outcome).toBe("FAILED");
        expect(result(box).reason).toMatch(/still waiting at .*t1 "One"; nothing was installed/);
        expect(box.state()).toEqual(before);
        expect(box.has("home/app-running")).toBe(true);
      });

      it("tells why an install failed, with the old app open again", async () => {
        const box = made.box();
        box.file("app-running", "com.t3tools.t3code\n");
        box.file(`service-fails-${NEW.fork}`);
        const before = box.state();
        expect((await job(box)).code).toBe(1);
        expect(result(box)).toMatchObject({ outcome: "FAILED", from: OLD.fork, to: NEW.fork });
        expect(result(box).reason).toContain(`background service did not start on ${NEW.fork}`);
        expect(box.state()).toEqual(before);
        expect(box.calls().at(-2)).toBe(`open <box>/Applications/${APP}`);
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
