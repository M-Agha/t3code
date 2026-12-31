// oxlint-disable effecttsgo/node-builtin-import -- The setup is run on a made-up home, as a person runs it.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import { expect, it } from "vite-plus/test";

import { commits, gitIn, nightOf, ORIGIN, put, TARGET } from "./overnight.testing.ts";

const SETUP = NodeURL.fileURLToPath(new URL("./nights-setup.ts", import.meta.url));
const LAUNCHCTL = `#!/bin/sh
echo "$1" >>"$HOME/launchctl"
case "$1" in
  print) [ -e "$HOME/loaded" ] ;;
  bootstrap) [ ! -e "$HOME/no-launchd" ] && : >"$HOME/loaded" ;;
  bootout) rm "$HOME/loaded" ;;
esac
`;
const OWNER = "a T3 project of CLONE on Supervised";

/** A Mac on which people work in `repos/t3code`, and no night has run. */
const freshMac = () => {
  const one = nightOf();
  const { home, clone, nights } = one;
  const main = NodePath.join(home, "repos/t3code");
  NodeFS.renameSync(NodePath.join(main, ".env"), NodePath.join(clone, ".env"));
  NodeFS.rmdirSync(main);
  NodeFS.renameSync(clone, main);
  put(NodePath.join(main, ".git/rr-cache/a1/postimage"), "an answer\n");
  // Only upstream has the tags of its Nightlies.
  const upstream = NodePath.join(home, "upstream.git");
  gitIn(home)("clone", "-q", "--bare", main, upstream);
  gitIn(main)("remote", "set-url", "upstream", upstream);
  gitIn(NodePath.join(home, ORIGIN))("symbolic-ref", "HEAD", "refs/heads/main");
  NodeFS.rmSync(nights, { recursive: true });
  NodeFS.mkdirSync(nights);
  const file = NodePath.join(home, ".t3/userdata/statev2.sqlite");
  const sql = (text: string) => {
    const db = new NodeSqlite.DatabaseSync(file);
    db.exec(text);
    db.close();
  };
  sql("UPDATE projection_projects SET deleted_at = 'long ago'");
  put(NodePath.join(home, "bin/launchctl"), LAUNCHCTL, 0o755);
  const path = `${home}/bin:${process.env["PATH"]}`;
  const service = `<key>PATH</key>\n    <string>${path}</string>`;
  one.put("Library/LaunchAgents/com.t3tools.t3code.service.plist", service);
  const setup = () => {
    const { status, stdout, stderr } = NodeChildProcess.spawnSync(process.execPath, [SETUP], {
      encoding: "utf8",
      env: {
        // Not the made-up one: the setup takes T3's.
        PATH: process.env["PATH"],
        HOME: home,
        NODE_NO_WARNINGS: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@t",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@t",
      },
    });
    const left = /Left to do by hand:\n([^]*)\nThe nights are (\w+)/.exec(stdout);
    return { status, stderr, left: left?.[1]?.replaceAll(clone, "CLONE"), nights: left?.[2] };
  };
  return {
    ...one,
    main,
    sql,
    setup,
    plist: `Library/LaunchAgents/com.t3tools.t3code.fork.nights.plist`,
  };
};

it("makes the clone, its project, the workflow and the morning's job, and leaves the nights off", () => {
  const mac = freshMac();
  const { home, clone, nights } = mac;
  expect(mac.setup()).toMatchObject({ status: 1, left: `- ${OWNER}`, nights: "off" });
  expect(NodeFS.existsSync(NodePath.join(nights, "on"))).toBe(false);

  const git = gitIn(clone);
  expect(git("rev-parse", "HEAD", "--abbrev-ref", "HEAD")).toBe(`${commits.start}\nfork/main`);
  expect(git("config", "remote.upstream.fetch")).toBe(
    "+refs/heads/main:refs/remotes/upstream/main",
  );
  expect(git("tag", "--list", TARGET)).toBe(TARGET);
  expect(mac.read("repos/t3code-night/.git/rr-cache/a1/postimage")).toBe("an answer\n");
  expect(mac.read("ran")).toBe("-- pnpm install --frozen-lockfile\n");
  expect(mac.read("said")).toBe(`project add ${clone}\n`);
  expect(mac.read(".t3/workflows/overnight.ts")).toBe("the workflow\n");
  // The job runs what fork/main has, before any night has passed its own on.
  const script = NodePath.join(nights, "bin/scripts/fork/morning.ts");
  expect(NodeFS.existsSync(script)).toBe(true);
  expect(NodeFS.realpathSync(script)).toBe(
    NodePath.join(nights, "setup/bin/scripts/fork/morning.ts"),
  );
  const plist = mac.read(mac.plist);
  expect(plist).toContain(
    `<string>${home}/bin/mise</string><string>exec</string><string>node@26.0.0</string><string>--</string><string>node</string><string>${script}</string>`,
  );
  expect(plist).toContain("<key>StartInterval</key><integer>600</integer>");
  expect(plist).toContain(`<key>PATH</key><string>${home}/bin:`);
  expect(mac.read("launchctl")).toBe("bootout\nbootstrap\n");
});

it("changes nothing where all is there, and says so", () => {
  const mac = freshMac();
  mac.setup();
  mac.sql("UPDATE projection_projects SET deleted_at = NULL");
  const logs = ["ran", "said", "launchctl"];
  for (const log of logs) NodeFS.rmSync(NodePath.join(mac.home, log));
  // As the owner has it now, and as the last night left it.
  mac.put(".t3/workflows/overnight.ts", "edited\n");
  NodeFS.mkdirSync(NodePath.join(mac.nights, "2027-01-05/bin"), { recursive: true });
  NodeFS.rmSync(NodePath.join(mac.nights, "bin"));
  NodeFS.symlinkSync("2027-01-05/bin", NodePath.join(mac.nights, "bin"));
  mac.put(".t3/fork-night/on", "nights: tue wendesday\n");
  const left = `- a day of the week for "wendesday" in ${mac.nights}/on`;
  expect(mac.setup()).toMatchObject({ status: 1, left, nights: "on" });
  NodeFS.rmSync(NodePath.join(mac.home, "launchctl"));
  mac.put(".t3/fork-night/on", "nights: tue\n");
  expect(mac.setup()).toMatchObject({ status: 0, left: "- nothing", nights: "on" });
  expect(logs.map(mac.read)).toEqual(["", "", "print\n"]);
  expect(mac.read(".t3/workflows/overnight.ts")).toBe("edited\n");
  expect(NodeFS.readlinkSync(NodePath.join(mac.nights, "bin"))).toBe("2027-01-05/bin");
});

it("goes on where it broke, and ends at once without T3's service", () => {
  const mac = freshMac();
  mac.put("no-launchd", "");
  expect(mac.setup()).toMatchObject({
    status: 2,
    stderr: expect.stringContaining("nights-setup: launchctl failed: it exited 1\n"),
  });
  NodeFS.rmSync(NodePath.join(mac.home, "no-launchd"));
  expect(mac.setup()).toMatchObject({ status: 1, left: `- ${OWNER}` });
  expect(NodeFS.existsSync(NodePath.join(mac.home, "loaded"))).toBe(true);

  const bare = freshMac();
  NodeFS.rmSync(NodePath.join(bare.home, "Library"), { recursive: true });
  expect(bare.setup()).toMatchObject({
    status: 2,
    stderr: "nights-setup: T3 does not run in the background on this Mac\n",
  });
  expect(NodeFS.existsSync(bare.clone)).toBe(false);
});
