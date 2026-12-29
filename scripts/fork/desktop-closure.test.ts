import { expect, it } from "vite-plus/test";

import {
  changeId,
  check,
  closure,
  forwardedProblems,
  problems,
  settingsProblems,
} from "./desktop-closure.ts";

it("names every fork change that upstream's app would lack", async () => {
  expect(await check()).toEqual([]);
});

it("follows value, type, re-export and dynamic imports from the entries the app is built from", () => {
  const files: Record<string, string> = {
    "apps/desktop/vite.config.ts": 'entry: ["src/main.ts"], plugins: []',
    "apps/desktop/src/main.ts":
      'import "./value.ts"; import type { A } from "@t3tools/x/type"; const b = import("./lazy.ts"); import "effect";',
    "apps/desktop/src/value.ts": 'export * from "./again.ts"; export { c } from "./named.ts";',
    "apps/desktop/src/again.ts": "",
    "apps/desktop/src/named.ts": 'import html from "./page.html?raw";',
    "apps/desktop/src/page.html": "",
    "apps/desktop/src/lazy.ts": "",
    "apps/desktop/src/unused.ts": "",
    "packages/x/package.json": '{"exports":{"./type":{"types":"./src/type.ts"}}}',
    "packages/x/src/type.ts": "",
  };
  const read = (file: string) => files[file];
  expect(closure(read)).toEqual([
    "apps/desktop/src/again.ts",
    "apps/desktop/src/lazy.ts",
    "apps/desktop/src/main.ts",
    "apps/desktop/src/named.ts",
    "apps/desktop/src/page.html",
    "apps/desktop/src/value.ts",
    "packages/x/src/type.ts",
  ]);
  // Nothing scanned is no clean result.
  expect(() => closure(() => undefined)).toThrow("no entry found");
  delete files["apps/desktop/src/again.ts"];
  expect(() => closure(read)).toThrow("again.ts is imported and not there");
  files["apps/desktop/src/value.ts"] = 'import "@t3tools/x/gone";';
  expect(() => closure(read)).toThrow("cannot resolve @t3tools/x/gone");
});

it("knows a change by its lines, wherever upstream moves them", () => {
  const diff = (at: string, line: string) =>
    `diff --git a/f b/f\nindex 1..2\n--- a/f\n+++ b/f\n@@ ${at} @@ context\n-old\n+${line}\n`;
  expect(changeId(diff("-1 +1", "new"))).toBe(changeId(diff("-90 +95", "new")));
  expect(changeId(diff("-1 +1", "new"))).not.toBe(changeId(diff("-1 +1", "newer")));
  expect(changeId("+a\n+b")).not.toBe(changeId("+a\n+c"));
});

it("refuses an unnamed change, a second change to a named file, and a name left over", () => {
  const allowed = { "a.ts": ["1", "why"], "b.ts": ["2", "why"] } as const;
  expect(
    problems(
      [
        { file: "a.ts", id: "1" },
        { file: "b.ts", id: "2" },
      ],
      allowed,
    ),
  ).toEqual([]);
  const found = problems(
    [
      { file: "a.ts", id: "9" },
      { file: "c.ts", id: "3" },
    ],
    allowed,
  );
  expect(found.map((line) => line.split(" ").slice(0, 3).join(" "))).toEqual([
    "a.ts changed again",
    "c.ts is compiled",
    "b.ts no longer",
  ]);
});

it("compares client settings by key and by default", () => {
  const theirs = { keys: ["a", "b"], defaults: { a: 1, b: { c: 2 } } };
  expect(settingsProblems(theirs, theirs, {})).toEqual([]);
  const ours = { keys: ["a", "b", "mine"], defaults: { a: 1, b: { c: 3 } } };
  expect(settingsProblems(ours, theirs, {})).toEqual([
    "client setting b has another default upstream",
    "client setting mine is unknown to upstream's app",
  ]);
  expect(settingsProblems(theirs, ours, { a: "stale" })).toEqual([
    "client setting b has another default upstream",
    "client setting mine is missing from the fork's schema",
    "client setting a no longer differs: drop it from ALLOWED_SETTINGS",
  ]);
  expect(settingsProblems(ours, theirs, { b: "why", mine: "why" })).toEqual([]);
});

it("refuses a forwarded shortcut upstream's schema lacks, and a list it cannot find", () => {
  const source = 'const PREVIEW_FORWARDED_COMMANDS = [\n  "a.b",\n  "catchUp.open",\n] as const;';
  const isCommand = (command: string) => command === "a.b";
  expect(forwardedProblems(source, isCommand)).toEqual([
    "catchUp.open is sent to the app, which refuses the whole list for it",
  ]);
  expect(forwardedProblems("", isCommand)).toEqual([
    "PREVIEW_FORWARDED_COMMANDS was not found in the web app",
  ]);
});
