// oxlint-disable effecttsgo/node-builtin-import -- The tests run the script in a throwaway repo, as Morning runs it.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { expect, it } from "vite-plus/test";

import { type ForkRepo, forkRepo, NEW, OLD } from "./testing.ts";

const read = (repo: ForkRepo) => {
  const page = NodePath.join(repo.dir, "../page.html");
  const lines = NodePath.join(repo.dir, "../lines.md");
  const run = (...args: string[]) => {
    const { status, stdout, stderr } = NodeChildProcess.spawnSync(
      process.execPath,
      [NodePath.join(repo.dir, "scripts/fork/changes.ts"), ...args],
      { cwd: repo.dir, encoding: "utf8", env: { ...process.env, NODE_NO_WARNINGS: "1" } },
    );
    return { status, stdout, stderr };
  };
  return {
    /** The text, and what the page holds: each heading with the subjects below it. */
    list: (from: string, to: string) => {
      const { status, stdout, stderr } = run(from, to, "--page", page);
      const html = NodeFS.readFileSync(page, "utf8");
      const groups: Record<string, string[]> = {};
      let group = "";
      for (const [, summary, area, line] of html.matchAll(
        /<summary>(.*?): \d+<\/summary>|<h2>(.*?)<\/h2>|<li><a href="[^"]*">(.*?)<\/a>/g,
      )) {
        if (summary !== undefined) group = summary;
        else if (area !== undefined) group = `${group.split(" / ")[0]} / ${area}`;
        else (groups[group] ??= []).push(line ?? "");
      }
      const listed = [...html.matchAll(/\/commit\/([0-9a-f]{40})"/g)].map(([, sha]) => sha);
      return { status, text: stdout, stderr, html, groups, listed: listed.toSorted() };
    },
    /** What the script makes of an agent's lines. */
    summary: (from: string, to: string, text: string) => {
      NodeFS.writeFileSync(lines, text);
      return run(from, to, "--summary", lines);
    },
    run,
  };
};
const sha = ({ git }: ForkRepo, subject: string): string =>
  git("log", "--all", "--fixed-strings", `--grep=${subject}`, "--format=%H", "-1");
const link = (repo: ForkRepo, subject: string): string => {
  const commit = sha(repo, subject);
  return `[${commit.slice(0, 7)}](https://github.com/M-Agha/t3code/commit/${commit})`;
};
/** A subject and a file it changes, as a commit without one is under the hood; or a revert of the last. */
type Step = readonly [subject: string, path: string] | "revert";
const APP = "apps/web/src/x.ts";
const commits = (repo: ForkRepo, steps: ReadonlyArray<Step>) => {
  for (const step of steps)
    if (step === "revert") repo.git("revert", "--no-edit", "HEAD");
    else repo.commit(step[0], { [step[1]]: step[0] });
};
/** Upstream's next Nightly with `steps` in it, merged into the fork; what ran before that. */
const upgrade = (repo: ForkRepo, steps: ReadonlyArray<Step>, tag = NEW): string => {
  const from = repo.git("rev-parse", "fork/main");
  repo.git("switch", "-q", "main");
  commits(repo, steps);
  repo.git("tag", "-f", tag);
  repo.git("switch", "-q", "fork/main");
  repo.git("merge", "-q", "-X", "ours", "-m", `(fork) merge upstream ${tag}`, tag);
  return from;
};

it("lists every commit once, in the group that says what it is for the owner", () => {
  forkRepo((repo) => {
    const from = upgrade(repo, [
      ["feat(chat): send a queued skill (#11)", APP],
      ["fix(web): the cursor stays (#12)", "apps/web/src/y.css"],
      ["fix(web): Redo works (#13) (#14)", "apps/web/src/redo.ts"],
      ["fix: badges stay neutral (#15)", "packages/shared/src/z.ts"],
      ["perf(server)!: fewer turns (#16)", "apps/server/src/p.ts"],
      ["chore(settings): Labs has a new name (#17)", "apps/web/src/labs.ts"],
      ["Fix/clone url (#18)", "apps/web/src/clone.ts"],
      ["fix(mobile,mobile-nitro): a row (#19)", "apps/mobile/src/row.ts"],
      ["fix(mobile,web): a chip (#20)", "apps/web/src/chip.ts"],
      ["fix(github): a link (#25)", "packages/shared/src/github.ts"],
      ["fix(claude): a login (#26)", "apps/server/src/claude.ts"],
      ["fix(composer): a key (#27)", "apps/web/src/key.ts"],
      ["fix(test): a slow case (#21)", "apps/web/src/slow.test.ts"],
      ["docs: shorter (#22)", "apps/web/README.md"],
      ["chore: vouch (#23)", ".github/VOUCHED.td"],
      ["docs: a picture (#24)", "docs/ü.png"],
      ["feat(marketing): Swedish (#28)", "apps/marketing/src/home.astro"],
      ["feat: a chart of the builds (#29)", "scripts/chart.ts"],
      ["feat(web): a pane for docs (#30)", "apps/web/src/components/docs/pane.tsx"],
      ["feat(server): agents ask first (#33)", "apps/server/src/prompts/system.md"],
      ["feat(server): a helper it starts (#34)", "apps/server/scripts/helper.ts"],
    ]);
    // Signed commits, and a git that writes its check of each between two of them.
    const key = NodePath.join(repo.dir, "../key");
    NodeChildProcess.execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key]);
    for (const [name, value] of [
      ["gpg.format", "ssh"],
      ["user.signingkey", key],
      ["commit.gpgsign", "true"],
      ["log.showSignature", "true"],
    ] as const)
      repo.git("config", name, value);
    commits(repo, [
      ["(fork) phone: the sheets glide", "apps/web/src/sheet.css"],
      ["(fork) pins: a jump goes there", "apps/web/src/pins.ts"],
      ["(fork) verify: one more case", "scripts/fork/more.ts"],
    ]);
    repo.commit("(fork) docs: rows", {
      "FORK.md":
        "| Commit | Feature |\n| `(fork) phone: the sheets glide`   | Tundra on the phone   |\n",
    });
    const { status, text, groups, listed } = read(repo).list(from, "fork/main");
    expect(groups).toEqual({
      "New / the server": ["A helper it starts", "Agents ask first"],
      "New / the app": ["A pane for docs"],
      "New / chat": ["Send a queued skill"],
      "Changed / general": ["Fix/clone url", "Upstream two"],
      "Changed / settings": ["Labs has a new name"],
      "Our own / pins": ["A jump goes there"],
      "Our own / Tundra on the phone": ["The sheets glide"],
      // With a file that is as neither side had it.
      "Our own / general": [`Merge upstream ${NEW}`],
      "Fixed / the app": ["Redo works", "The cursor stays"],
      "Fixed / composer": ["A key"],
      "Fixed / claude": ["A login"],
      "Fixed / github": ["A link"],
      "Fixed / phone apps, the app": ["A chip"],
      "Fixed / general": ["Badges stay neutral"],
      "Faster / the server": ["Fewer turns"],
      "Only in the phone apps, not in use here / phone apps": ["A row"],
      "Under the hood / docs": ["Rows"],
      "Under the hood / verify": ["One more case"],
      "Under the hood / general": ["A chart of the builds", "A picture", "Vouch", "Shorter"],
      "Under the hood / marketing": ["Swedish"],
      "Under the hood / test": ["A slow case"],
    });
    expect(listed).toEqual(repo.git("rev-list", `${from}..fork/main`).split("\n").toSorted());
    expect(text).toBe(
      [
        "T3 Code build 6952 (before: 6872): 22 changes from T3, 5 changes of our own",
        "",
        "**New**",
        `- A helper it starts (${link(repo, "(#34)")})`,
        `- Agents ask first (${link(repo, "(#33)")})`,
        `- A pane for docs (${link(repo, "(#30)")})`,
        `- Send a queued skill (${link(repo, "(#11)")})`,
        "",
        "**The rest, counted**",
        "- Changed: 3 (general 2, settings 1)",
        "- Our own: 3 (pins 1, Tundra on the phone 1, general 1)",
        "- Fixed: 7 (the app 2, composer 1, claude 1, github 1, phone apps, the app 1, other 1)",
        "- Faster: 1",
        "- Only in the phone apps, not in use here: 1",
        "- Under the hood: 8",
        "",
      ].join("\n"),
    );
    expect(status).toBe(0);
  });
});

it("tells of what a revert left, and marks a commit with its revert as a pair", () => {
  forkRepo((repo) => {
    upgrade(repo, [["feat(web): old (#2)", "apps/web/src/old.ts"]], OLD);
    const from = upgrade(repo, [
      ["feat(web): by number (#31)", "apps/web/src/a.ts"],
      ["revert(web): by number (#31) (#32)", "apps/web/src/a2.ts"],
      ["feat(web): by commit", "apps/web/src/b.ts"],
      "revert",
      ["feat(web): back in (#34)", "apps/web/src/c.ts"],
      "revert",
      "revert",
      ["feat(web): in after all (#41)", "apps/web/src/f.ts"],
      ["revert(web): in after all (#41) (#42)", "apps/web/src/f2.ts"],
      ["revert(web): its revert (#42) (#43)", "apps/web/src/f3.ts"],
      ["feat(web): half (#35)", "apps/web/src/d.ts"],
      ["revert(web): half and an old one (#2, #35) (#36)", "apps/web/src/d2.ts"],
      ["revert(web): old one", "apps/web/src/one.ts"],
      ["fix(web): follows #31 (#38)", "apps/web/src/e.ts"],
      ["fix(web): the same as #31", "apps/web/src/g.ts"],
      ["revert(web): a part of #34 (#44)", "apps/web/src/c2.ts"],
    ]);
    const { groups, listed } = read(repo).list(from, "fork/main");
    expect(groups).toEqual({
      "New / the app": ["In after all", "Back in"],
      "Taken back / the app": ["A part of #34", "Old one", "Half and an old one"],
      "Fixed / the app": ["The same as #31", "Follows #31"],
      "Added and taken back again / the app": [
        "Half",
        "Its revert",
        "In after all",
        "Back in",
        "Back in",
        "By commit",
        "By commit",
        "By number",
        "By number",
      ],
      "Under the hood / general": [`Merge upstream ${NEW}`],
    });
    expect(listed).toEqual(repo.git("rev-list", `${from}..fork/main`).split("\n").toSorted());
  });
});

it("pairs a revert in GitHub's form, and one whose number stands first", () => {
  forkRepo((repo) => {
    const from = upgrade(repo, [
      ["feat(web): quoted (#40)", "apps/web/src/a.ts"],
      ['Revert "feat(web): quoted (#40)" (#41)', "apps/web/src/a2.ts"],
      ["light mode (#4)", "apps/web/src/b.ts"],
      ['Revert "light mode (#4)"', "apps/web/src/b2.ts"],
      ["feat(web): first (#50)", "apps/web/src/c.ts"],
      ["revert: #50 (the first one) (#51)", "apps/web/src/c2.ts"],
      ["feat(web): second (#52)", "apps/web/src/c3.ts"],
      ["revert(web): #52 (the second one) (#53)", "apps/web/src/c4.ts"],
      ["feat(web): still in (#60)", "apps/web/src/d.ts"],
      ["revert(web): the hover change from #60 (#61)", "apps/web/src/d2.ts"],
      ["revert: #60 left a gap (#62)", "apps/web/src/d3.ts"],
      ["feat(web): back in (#70)", "apps/web/src/e.ts"],
      ['Revert "feat(web): back in (#70)" (#71)', "apps/web/src/e2.ts"],
      ['Revert "Revert "feat(web): back in (#70)" (#71)" (#72)', "apps/web/src/e3.ts"],
    ]);
    const { groups } = read(repo).list(from, "fork/main");
    expect(groups).toMatchObject({
      "New / the app": ["Back in", "Still in"],
      "Taken back / general": ["#60 left a gap"],
      "Taken back / the app": ["The hover change from #60"],
      "Added and taken back again / the app": [
        "Back in",
        "#52 (the second one)",
        "Second",
        "First",
        "Quoted",
        "Quoted",
      ],
      "Added and taken back again / general": [
        "Revert &#34;feat(web): back in (#70)&#34;",
        "#50 (the first one)",
        "Light mode",
        "Light mode",
      ],
    });
  });
});

it("pairs a revert that quotes a title and names no number, as upstream merges them", () => {
  forkRepo((repo) => {
    upgrade(repo, [["feat(web): old (#2)", "apps/web/src/old.ts"]], OLD);
    const from = upgrade(repo, [
      ["feat(web): compaction (#8808)", "apps/web/src/a.ts"],
      ['Revert "feat(web): compaction" (#9284)', "apps/web/src/a2.ts"],
      ["Add onboarding (#3765)", "apps/web/src/b.ts"],
      ['Revert "Add onboarding" (#3776)', "apps/web/src/b2.ts"],
      ['Revert "Revert "Add onboarding"" (#3777)', "apps/web/src/b3.ts"],
      // Twice under one title: each revert means the last one before it.
      ["fix(web): a row (#11)", "apps/web/src/c.ts"],
      ['Revert "fix(web): a row" (#12)', "apps/web/src/c2.ts"],
      ["fix(web): a row (#13)", "apps/web/src/c3.ts"],
      ["perf(web): lists (#14)", "apps/web/src/d.ts"],
      ["perf(web): lists (#15)", "apps/web/src/d2.ts"],
      ['Revert "perf(web): lists" (#16)', "apps/web/src/d3.ts"],
      // A number says more than a title.
      ["feat(web): twice (#21)", "apps/web/src/e.ts"],
      ["feat(web): twice (#22)", "apps/web/src/e2.ts"],
      ['Revert "feat(web): twice" (#21) (#23)', "apps/web/src/e3.ts"],
      ['Revert "feat(web): old" (#24)', "apps/web/src/f.ts"],
      ["revert(web): compaction, in words (#25)", "apps/web/src/g.ts"],
      // Not all of it was taken back, whatever it quotes.
      ["feat(web): side chats (#26)", "apps/web/src/h.ts"],
      ['Revert "feat(web): side chats" for phones (#27)', "apps/web/src/h2.ts"],
      // The other form that upstream writes.
      ["feat(web): glide (#28)", "apps/web/src/i.ts"],
      ['revert: "feat(web): glide" (#29)', "apps/web/src/i2.ts"],
      ["feat(web): slide (#30)", "apps/web/src/j.ts"],
      ['revert(web)!: "feat(web): slide" (#31)', "apps/web/src/j2.ts"],
    ]);
    const { groups, html } = read(repo).list(from, "fork/main");
    expect(groups).toMatchObject({
      "New / the app": ["Side chats", "Twice"],
      "Changed / general": ["Add onboarding"],
      "Taken back / the app": ["Side chats for phones", "Compaction, in words", "Old"],
      "Fixed / the app": ["A row"],
      "Faster / the app": ["Lists"],
      "Added and taken back again / the app": [
        "&#34;feat(web): slide&#34;",
        "Slide",
        "Glide",
        "Twice",
        "Twice",
        "Lists",
        "Lists",
        "A row",
        "A row",
        "Compaction",
        "Compaction",
      ],
      "Added and taken back again / general": [
        "&#34;feat(web): glide&#34;",
        "Revert &#34;Add onboarding&#34;",
        "Add onboarding",
      ],
    });
    const isIn = (subject: string) =>
      html.indexOf(sha(repo, subject)) < html.indexOf("Added and taken back again");
    const left = ["a row (#13)", "lists (#14)", "twice (#22)"];
    const undone = ["a row (#11)", "lists (#15)", "twice (#21)"];
    expect([...left, ...undone].map(isIn)).toEqual([true, true, true, false, false, false]);
  });
});

it("reads a revert of a revert first, whatever the clock of its author said", () => {
  forkRepo((repo) => {
    const from = repo.git("rev-parse", "fork/main");
    repo.git("switch", "-q", "main");
    commits(repo, [
      ["feat(web): in after all (#51)", "apps/web/src/a.ts"],
      ["revert(web): in after all (#51) (#52)", "apps/web/src/a2.ts"],
    ]);
    repo.git("switch", "-qc", "side");
    repo.write("apps/web/src/a3.ts", "");
    repo.git("add", "-A");
    NodeChildProcess.execFileSync("git", ["commit", "-qm", "revert(web): its revert (#52) (#53)"], {
      cwd: repo.dir,
      env: { ...process.env, GIT_COMMITTER_DATE: "2001-01-01T00:00:00Z" },
    });
    repo.git("switch", "-q", "main");
    repo.commit("fix(web): a key (#54)", { [APP]: "" });
    repo.git("merge", "-q", "-m", "Merge side", "side");
    // Two Nightlies more on this commit: the last is the build that runs.
    for (const tag of [NEW, `${NEW.slice(0, -4)}6960`, `${NEW.slice(0, -4)}6955`])
      repo.git("tag", "-f", tag);
    repo.git("switch", "-q", "fork/main");
    repo.git("merge", "-q", "-X", "ours", "-m", "(fork) merge", "main");
    const { groups, text } = read(repo).list(from, "fork/main");
    expect(groups).toMatchObject({
      "New / the app": ["In after all"],
      "Added and taken back again / the app": ["Its revert", "In after all"],
    });
    expect(text).toContain("T3 Code build 6960 (before: 6872): ");
  });
});

it("takes an agent's lines only when each names commits of the list, and counts the rest", () => {
  forkRepo((repo) => {
    const from = upgrade(repo, [
      ["feat(chat): a queued skill (#11)", APP],
      ["fix(web): one (#12)", "apps/web/src/1.ts"],
      ["fix(web): two (#13)", "apps/web/src/2.ts"],
      ["fix(web): three (#15)", "apps/web/src/4.ts"],
      ["fix(web): four (#16)", "apps/web/src/5.ts"],
      ["fix(web): gone again (#14)", "apps/web/src/3.ts"],
      "revert",
    ]);
    const [skill, one, two, three, four, undone] = [
      "(#11)",
      "(#12)",
      "(#13)",
      "(#15)",
      "(#16)",
      "gone again (#14)",
    ].map((subject) => sha(repo, subject).slice(0, 11));
    const { summary } = read(repo);
    const good = summary(
      from,
      "fork/main",
      `You will notice first: the cursor (one place) stays. (${one})\n\n**New**\n- Skills // of 2026: more (1000000 tokens) @ once (${[skill, one, two, three, four].join(", ")})\n`,
    );
    const plain = `- In <1 s, <50 rows: [Cmd+K]: opens, on node@26, pnpm@12.3.1, effect@4.0.0-beta.12, react@19.2.0-rc.1 & \\* and awww. (${one})`;
    expect(summary(from, "fork/main", plain).stderr).toBe("");
    expect(good.stdout.split("\n").slice(1)).toEqual([
      "",
      `You will notice first: the cursor (one place) stays. (${link(repo, "(#12)")})`,
      "",
      "**New**",
      `- Skills // of 2026: more (1000000 tokens) @ once (${["(#11)", "(#12)", "(#13)", "(#15)", "(#16)"].map((subject) => link(repo, subject)).join(", ")})`,
      "",
      "**The rest, counted**",
      "- Changed: 1",
      "- Our own: 1",
      "- Added and taken back again: 2",
      "",
    ]);
    expect(good.status).toBe(0);
    const before = repo.git("rev-parse", from).slice(0, 11);
    const bad = summary(
      from,
      "fork/main",
      `- Faster (${one})\n- Everything is better\n- Old news (${one}, ${before})\n- Undone (${undone})\n`,
    );
    expect(bad).toEqual({
      status: 1,
      stdout: "",
      stderr: `no commit at the end of: - Everything is better\n${before} is not in the list\n${undone} was taken back again\n`,
    });
    const problems = (...said: ReadonlyArray<string>) =>
      summary(from, "fork/main", [`- One (${one})`, ...said].join("\n"))
        .stderr.trimEnd()
        .split("\n");
    expect(problems("**All of it is faster**")).toEqual([
      "no commit at the end of: **All of it is faster**",
    ]);
    expect(problems("**Fixed**", "", "**New**", `- Skills (${skill})`, "", "**Changed**")).toEqual([
      "no line below **Fixed**",
      "no line below **Changed**",
    ]);
    expect(problems(`- (${skill})`)).toEqual([`no words in: - (${skill})`]);
    const all = Array.from({ length: 6 }, () => skill).join(", ");
    expect(problems(`- Skills (${all})`)).toEqual([
      `6 commits, and five are the most in: - Skills (${all})`,
    ]);
    // Each with the piece of it that is told.
    const foreign = [
      ["](", "- ![Pins](https://example.com/x.png)"],
      ["//e", "- Your pins: //example.com"],
      ["www.", "- Your pins: www.example.com"],
      ["WWW.", "- Your pins: _WWW.example.com/x_"],
      ["](", "- [Your pins](x)"],
      ["][", "- ![Your pins][r]"],
      ["- [r]:", "- [r]: https:example.com/x.png"],
      ["* + 1) [r]:", "* + 1) [r]: data"],
      ["> 1. [your\\] pins]:", "> 1. [your\\] pins]: data"],
      // Of a name that began on the line before.
      ["pins]:", "pins]: data"],
      ["https:", "- Your pins: https:example.com/x"],
      ["http:", "- Your pins: http:x"],
      ["<i", "- Your pins: <img src=x>"],
      ["</", "- Your pins: </b>"],
      ["<!", "- Your pins: <!-- x"],
      ["<?", "- Your pins: <?x"],
      ["e@example.com", "- Your pins: me@example.com"],
      ["+@my-mail.example.com", "- Your pins: me+@my-mail.example.com"],
      ["-@example.com", "- Your pins: me-@example.com"],
      [".@example.com", "- Your pins: a_b.@example.com"],
      ["e@ex\\-ample.com", "- Your pins: me@ex\\-ample.com"],
      ["e@my\\_mail.example.com", "- Your pins: me@my\\_mail.example.com"],
      ["e@example.\\_com", "- Your pins: me@example.\\_com"],
      // The address goes on after `com`, and ends in a letter.
      ["e@example.com2x.org", "- Your pins: me@example.com2x.org"],
      ["e@example.com", "- Your pins: me@example.com."],
      ["e@example.com", "- Your pins: me@example.com._"],
      ["e@example.com", "- Your pins: _me@example.com_"],
      ["e@example.com", "- Your pins: me@example.com\\-2"],
      ["8@8.0.0-beta", "- Your pins: node8@8.0.0-beta"],
      ["<1@", "- Your pins: <1@b>"],
      ["<007@", "- Your pins: <007@mi6>"],
      ["<1.2@", "- Your pins: <1.2@3.4>"],
      ["//x", "- Your pins, file://x"],
      ["\\.", "- Your pins: www\\.example.com"],
      ["\\@", "- Your pins: me\\@example.com"],
      ["\\:", "- Your pins: https\\:example.com"],
      ["\\/", "- Your pins: /\\/example.com"],
      ["&#64;", "- Your pins: me&#64;example.com"],
      ["&commat;", "- Your pins: me&commat;example.com"],
      [`(${before}`, `- Your pins (${before})`],
    ] as const;
    const among = ([piece, line]: readonly [string, string]) =>
      `a link, a tag or a commit ("${piece}") among the words of: ${line}`;
    const cited = foreign.map(([piece, line]) => [piece, `${line} (${two})`] as const);
    expect(problems(...cited.map(([, line]) => line))).toEqual([
      ...cited.map(among),
      "41 lines, and ten are the most",
    ]);
    expect(problems("**Checked, still works**", ...foreign.map(([, line]) => line))).toEqual([
      ...foreign.map(among),
      "41 lines, and ten are the most",
      "40 lines under **Checked, still works**, and two are the most",
    ]);
    expect(problems("**Checked, still works**", "- 1")).toEqual(["no words in: - 1"]);
  });
});

it("takes no commit's name that is short enough to be two", () => {
  forkRepo((repo) => {
    const script = "scripts/fork/changes.ts";
    const source = NodeFS.readFileSync(NodePath.join(import.meta.dirname, "changes.ts"), "utf8");
    // One digit names two of 17 commits for sure; seven digits do so once in years.
    repo.write(script, source.replaceAll("{7,40}", "{1,40}"));
    repo.git("commit", "-qam", "(fork) short names");
    const from = upgrade(
      repo,
      Array.from({ length: 16 }, (_, n) => [`feat: ${n} more`, `apps/web/src/${n}.ts`] as const),
    );
    const firsts = repo
      .git("rev-list", `${from}..fork/main`)
      .split("\n")
      .map((one) => one.charAt(0));
    const two = firsts.find((one, at) => firsts.indexOf(one) !== at) ?? "";
    expect(read(repo).summary(from, "fork/main", `- More (${two})`)).toEqual({
      status: 1,
      stdout: "",
      stderr: `${two} is not in the list\n`,
    });
  });
});

it("takes ten lines at most, of which two may say what was tried and still works", () => {
  forkRepo((repo) => {
    const from = upgrade(repo, [["feat: one (#11)", APP]]);
    const { summary } = read(repo);
    const one = sha(repo, "(#11)").slice(0, 11);
    const problems = (told: number, tried: number, then = "") =>
      summary(
        from,
        "fork/main",
        [
          ...(told === 0 ? [] : ["**New**"]),
          ...Array.from({ length: told }, () => `- One (${one})`),
          "",
          "**Checked, still works**",
          ...Array.from({ length: tried }, () => "- Your pins"),
          then,
        ].join("\n"),
      );
    const full = problems(8, 2);
    expect(full.stderr).toBe("");
    expect(full.stdout).toContain(
      "\n\n**Checked, still works**\n- Your pins\n- Your pins\n\n**The rest, counted**\n",
    );
    expect(problems(9, 2)).toEqual({
      status: 1,
      stdout: "",
      stderr: "11 lines, and ten are the most\n",
    });
    expect(problems(1, 3).stderr).toBe(
      "3 lines under **Checked, still works**, and two are the most\n",
    );
    expect(problems(0, 1).stderr).toBe("no line tells of a change\n");
    expect(summary(from, "fork/main", "").stderr).toBe("no line tells of a change\n");
    expect(problems(1, 1, "**Fixed**\n- Better").stderr).toBe(
      "no commit at the end of: - Better\n",
    );
    // The client ends a line at each of the three.
    const again = (end: string) =>
      summary(from, "fork/main", Array.from({ length: 11 }, () => `- One (${one})`).join(end));
    for (const end of ["\r\n", "\r", "\n"])
      expect(again(end).stderr).toBe("11 lines, and ten are the most\n");
    expect(summary(from, "fork/main", `**New**\r\n- One (${one})\r\n`)).toEqual(
      summary(from, "fork/main", `**New**\n- One (${one})\n`),
    );
    // The script's own list is the report when no agent's is taken: it is never cut.
    const many = upgrade(
      repo,
      Array.from({ length: 11 }, (_, n) => [`feat: ${n} more`, `apps/web/src/${n}.ts`] as const),
    );
    expect(read(repo).run(many, "fork/main").status).toBe(0);
  });
});

it("says so when nothing changed, when something is gone, and when it cannot know", () => {
  forkRepo((repo) => {
    const { list, run } = read(repo);
    const same = list("fork/main", "fork/main");
    expect(same.text).toBe("T3 Code build 6872 (as before): nothing changed\n");
    expect(same.status).toBe(0);
    const from = upgrade(repo, [
      ["feat: a <b>bold</b> & [link](x) (#11)", APP],
      ['fix(**loud**): a "word" (#12)', "apps/web/src/1.ts"],
      ["fix(<i>): one (#13)", "apps/web/src/2.ts"],
    ]);
    const back = list("fork/main", from);
    expect(back.text).toBe(
      "T3 Code build 6872 (before: 6952): 5 changes no longer in it\n\n**Counted**\n- No longer in it: 5 (general 3, \\<i> 1, \\*\\*loud\\*\\* 1)\n",
    );
    expect(back.groups).toEqual({
      "No longer in it / general": [
        `Merge upstream ${NEW}`,
        "A &#60;b&#62;bold&#60;/b&#62; &#38; [link](x)",
        "Upstream two",
      ],
      "No longer in it / &#60;i&#62;": ["One"],
      "No longer in it / **loud**": ["A &#34;word&#34;"],
    });
    expect(run(from, "fork/main").stdout).toContain("- A \\<b>bold\\</b> & \\[link\\](x) ([");
    expect(run("fork/main", "nowhere")).toEqual({
      status: 2,
      stdout: "",
      stderr: "changes: no commit nowhere in this clone\n",
    });
    expect(run("fork/main").status).toBe(2);
  });
});

it("calls the list incomplete when a commit is in no group, or in more than one", () => {
  forkRepo((repo) => {
    const from = upgrade(repo, [["fix: one (#12)", APP]]);
    const script = "scripts/fork/changes.ts";
    const source = NodeFS.readFileSync(
      NodeURL.fileURLToPath(new URL("./changes.ts", import.meta.url)),
      "utf8",
    );
    const { list } = read(repo);
    for (const [good, bad, problem] of [
      ['fixed: "Fixed",', "", "1 commit missing, 0 too many"],
      ["change.group === group", "true", "0 commits missing, 27 too many"],
    ] as const) {
      expect(source).toContain(good);
      repo.write(script, source.replace(good, bad));
      const { status, text, html } = list(from, "fork/main");
      expect(text.split("\n")[0]).toBe(`This list is incomplete: ${problem}.`);
      expect(html).toContain(`<p>This list is incomplete: ${problem}.</p>`);
      expect(status).toBe(1);
    }
    // A Node that does not say which file it was started with: nothing done is no success.
    repo.write(script, source.replace("import.meta.main", "undefined"));
    expect(read(repo).run().status).toBe(2);
  });
});
