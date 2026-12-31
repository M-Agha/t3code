// oxlint-disable effecttsgo/node-builtin-import -- The test checks refs with git, as the script under test does.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { describe, expect, it, vi } from "vite-plus/test";

import { DIFF, diffBodies, lines, seamLines } from "./git.ts";
import { forkRepo, NEW, OLD } from "./testing.ts";
import {
  WIDE,
  createdTables,
  forkTablesIn,
  grepHits,
  headOf,
  importsOf,
  isProduction,
  ledgerAfter,
  ledgerFacts,
  ledgerRows,
  lintFlags,
  liveDbOf,
  manifestChanges,
  manifestEntries,
  someOf,
  otherMigrationChanges,
  overlapsFork,
  parseNameStatus,
  plan,
  readArgs,
  releaseNote,
  resolveSpec,
  tablesIn,
  targetProblem,
  testPackages,
  touches,
  upstreamFileFates,
  type Repo,
} from "./upstream-sync.ts";

const fakeRepo = (refs: Record<string, Record<string, string>>): Repo => ({
  files: (ref) => new Set(Object.keys(refs[ref] ?? {})),
  read: (ref, path) => refs[ref]?.[path] ?? null,
});
const sorted = (values: Iterable<string>) => [...values].toSorted();
/** A throwaway repo for checks that must hold against git's own output under a user's config. */
const scratchGit = (body: (run: (...args: string[]) => string, dir: string) => void) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-git-"));
  const run = (...args: string[]) =>
    NodeChildProcess.execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null", ...args],
      { cwd: dir, encoding: "utf8" },
    );
  try {
    run("init", "-q");
    body(run, dir);
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

describe("target and Node", () => {
  const base = "v0.1.11-nightly.20261118.4864";
  const ok = { fetched: true, sameCommit: false, descends: true, upstream: true };
  it("takes only a fetched Nightly tag newer than the base, on its line and upstream's", () => {
    expect(targetProblem("v0.1.11-nightly.20261120.4969", base, ok)).toBeNull();
    expect(targetProblem("upstream/main", base, ok)).toContain("not an upstream Nightly tag");
    expect(
      targetProblem("v0.1.11-nightly.20261120.4969", base, { ...ok, fetched: false }),
    ).toContain("git fetch upstream tag v0.1.11-nightly.20261120.4969");
    expect(targetProblem("v0.1.11-nightly.20261117.4825", base, ok)).toContain("not newer");
    expect(
      targetProblem("v0.1.11-nightly.20261120.4969", base, { ...ok, descends: false }),
    ).toContain("does not descend");
    expect(
      targetProblem("v0.1.11-nightly.20261120.4969", base, { ...ok, upstream: false }),
    ).toContain("not on upstream/main's history");
    expect(targetProblem("v0.1.12-nightly.20261118.4864", base, ok)).toContain("not newer");
    // Twin tags: 4865 on 4864's commit is the same build under another number.
    expect(
      targetProblem("v0.1.11-nightly.20261118.4865", base, { ...ok, sameCommit: true }),
    ).toContain("tags the same commit as the fork's base");
  });
  it("reads every word of a command line, and refuses one it does not know", () => {
    expect(readArgs(["plan", "--target", "t", "--notes", "--nightly", "none"])).toMatchObject({
      command: "plan",
      target: "t",
      notes: true,
      nightly: "none",
      head: null,
    });
    expect(
      readArgs(["verify", "--target", "t", "--dropped", "a", "--dropped", "b", "--resume"]),
    ).toMatchObject({ target: "t", dropped: ["a", "b"], resume: true });
    expect(readArgs(["preview", "--head", "origin/fork/main"])).toMatchObject({
      head: "origin/fork/main",
      target: null,
    });
    expect(readArgs(["surface", "--check"])).toMatchObject({ command: "surface", check: true });
    expect(readArgs(["surface"])).toMatchObject({ check: false });
    expect(readArgs([])).toMatchObject({ command: "plan" });
    expect(readArgs(["plan", "--tagret", "t"])).toBe("plan does not take --tagret");
    expect(readArgs(["merge", "--target", "t", "--notes"])).toBe("merge does not take --notes");
    expect(readArgs(["verify", "--target"])).toBe("--target needs a value");
    expect(readArgs(["rebase", "--target", "t"])).toBe("unknown command rebase");
  });
});

describe("migrations and ~/.t3's ledger", () => {
  const manifest = (rows: string) =>
    manifestEntries(
      `import Migration0001 from "./Migrations/001_A.ts";\nimport Migration0002 from "./Migrations/002_B.ts";\nimport Migration0003 from "./Migrations/003_C.ts";\n\nconst migrationEntries = [\n${rows}\n] as const;\n`,
    );
  it("lists the manifest's added, removed and changed entries by file path", () => {
    const base = manifest(
      '  [1, "A", Migration0001],\n  [2, "B", Migration0002],\n  [3, "C", Migration0003],',
    );
    // Id 1 renamed, id 2 gone, id 3 pointed at another file, id 4 new.
    const target = manifest(
      '  [1, "A2", Migration0001],\n  // a note\n  [3, "C", Migration0002],\n  [4, "D", Migration0003],',
    );
    expect(manifestChanges(base, target)).toEqual({
      added: ["4 D (`apps/server/src/persistence/Migrations/003_C.ts`)"],
      removed: ["2 B (`apps/server/src/persistence/Migrations/002_B.ts`)"],
      changed: [
        "1 A (`apps/server/src/persistence/Migrations/001_A.ts`) → 1 A2 (`apps/server/src/persistence/Migrations/001_A.ts`)",
        "3 C (`apps/server/src/persistence/Migrations/003_C.ts`) → 3 C (`apps/server/src/persistence/Migrations/002_B.ts`)",
      ],
    });
    expect(headOf(target)).toBe(4);
  });
  it("lists every other change under the migrations folder, once and without tests", () => {
    const base = manifest('  [1, "A", Migration0001],');
    const target = manifest('  [1, "A", Migration0001],\n  [2, "B", Migration0002],');
    const changes = parseNameStatus(
      [
        "A\tapps/server/src/persistence/Migrations/002_B.ts",
        "A\tapps/server/src/persistence/Migrations/002_B.test.ts",
        "M\tapps/server/src/persistence/Migrations/001_A.ts",
        "A\tapps/server/src/persistence/Migrations/helpers/sql.ts",
        "R100\tapps/server/src/x.ts\tapps/server/src/persistence/Migrations/moved.ts",
        "M\tapps/server/src/persistence/Sqlite.ts",
      ].join("\n"),
    );
    expect(otherMigrationChanges(changes, base, target).map((c) => c.to ?? c.path)).toEqual([
      "apps/server/src/persistence/Migrations/001_A.ts",
      "apps/server/src/persistence/Migrations/helpers/sql.ts",
      "apps/server/src/persistence/Migrations/moved.ts",
    ]);
  });
  it("reads a row that imports its migration lazily, on one line or wrapped over several", () => {
    const lazy = manifest(
      '  [1, "A", Migration0001],\n  [2, "B", () => import("./Migrations/002_B.ts")],\n  [\n    3,\n    // a note\n    "C",\n    () => import("./Migrations/003_C.ts"),\n  ],',
    );
    expect(lazy).toEqual({
      entries: new Map([
        [1, { name: "A", file: "./Migrations/001_A.ts" }],
        [2, { name: "B", file: "./Migrations/002_B.ts" }],
        [3, { name: "C", file: "./Migrations/003_C.ts" }],
      ]),
      unreadable: [],
    });
    expect(headOf(lazy)).toBe(3);
    // A row that never closes, or holds another, is no row.
    for (const rows of ['  [\n    1,\n    "A",', '  [\n    1,\n  [2, "B", Migration0002],\n  ],'])
      expect(headOf(manifest(rows))).toBeNull();
  });
  it("reads every row of the manifest this tree has, whose form upstream has changed before", () => {
    const { entries, unreadable } = manifestEntries(
      NodeFS.readFileSync(
        NodePath.join(import.meta.dirname, "../../apps/server/src/persistence/Migrations.ts"),
        "utf8",
      ),
    );
    expect(unreadable).toEqual([]);
    expect(entries.size).toBeGreaterThan(90);
  });
  it("prints the first few of a long list, and how many more there are", () => {
    expect(someOf(["a", "b"], 2)).toBe("a; b");
    expect(someOf(["a", "b", "c", "d"], 2)).toBe("a; b; and 2 more");
  });
  it("says a manifest line it cannot read plainly, and then knows no head", () => {
    const odd = manifest(
      '  [1, "A", Migration0001],\n  [102, "B", Migration0002],\n  [103, "NewShape", () => load("./103.ts")],\n  [102, "Twice", Migration0003],\n  [104, "Options", Migration0003, { transaction: false }],\n  [105, "Unimported", Migration0105],',
    );
    expect(headOf(odd)).toBeNull();
    expect(odd.unreadable).toEqual([
      'apps/server/src/persistence/Migrations.ts:8 `[103, "NewShape", () => load("./103.ts")],`',
      'apps/server/src/persistence/Migrations.ts:9 `[102, "Twice", Migration0003],`',
      'apps/server/src/persistence/Migrations.ts:10 `[104, "Options", Migration0003, { transaction: false }],`',
      'apps/server/src/persistence/Migrations.ts:11 `[105, "Unimported", Migration0105],`',
    ]);
    expect(manifestEntries("const other = [];").unreadable).toEqual([
      "no `migrationEntries = [` … `]` list",
    ]);
  });
  it("states where a build's manifest and the ledger disagree, and nothing when they agree", () => {
    const upTo3 = manifest(
      '  [1, "A", Migration0001],\n  [2, "B", Migration0002],\n  [3, "C", Migration0003],',
    );
    // `rows("1:A 2:B")`: a ledger holding ids 1 and 2.
    const rows = (spec: string) =>
      spec
        .split(" ")
        .map((pair) => ({ id: Number(pair.split(":")[0]), name: pair.split(":")[1] ?? "" }));
    expect(ledgerFacts(upTo3, rows("1:A 2:B"))).toEqual([]);
    // Nightly 4825 against a ledger at 98: one id it does not know.
    expect(ledgerFacts(upTo3, rows("1:A 2:B 3:C 4:D"))).toEqual([
      "4 D is recorded and not in its manifest",
    ]);
    expect(ledgerFacts(upTo3, rows("1:A 2:Z 3:C"))).toEqual([
      "2 is recorded as Z and named B in its manifest",
    ]);
    expect(ledgerFacts(upTo3, rows("1:A 3:C"))).toEqual([
      "2 B is in its manifest, below 3, and not recorded",
    ]);
    expect(ledgerFacts(manifestEntries(""), rows("1:A"))).toEqual([
      "1 A is recorded and not in its manifest",
      "its manifest has lines this tool cannot read (no `migrationEntries = [` … `]` list)",
    ]);
    // Opus r5's case: the Nightly knows today's ledger, not the one the fork at the target leaves.
    const upTo4 = manifest(
      '  [1, "A", Migration0001],\n  [2, "B", Migration0002],\n  [3, "C", Migration0003],\n  [4, "D", Migration0003],',
    );
    const nightly = manifest('  [1, "A", Migration0001],\n  [2, "B", Migration0002],');
    expect(ledgerAfter(rows("1:A 2:B"), upTo4)).toEqual(rows("1:A 2:B 3:C 4:D"));
    expect(ledgerAfter(rows("1:A 3:C"), upTo4)).toEqual(rows("1:A 3:C 4:D"));
    expect(ledgerFacts(nightly, ledgerAfter(rows("1:A 2:B"), upTo4))).toEqual([
      "3 C is recorded and not in its manifest",
      "4 D is recorded and not in its manifest",
    ]);
  });
  it("finds the live database's folder and file in upstream's config.ts", () => {
    const config = (dir: string, file: string) =>
      `  const stateDir = join(\n    baseDir,\n    devUrl !== undefined ? "dev" : "${dir}",\n  );\n  const dbPath = join(stateDir, "${file}");`;
    expect(liveDbOf(config("userdata", "statev2.sqlite"))).toEqual({
      dirs: ["dev", "userdata"],
      file: "statev2.sqlite",
    });
    expect(liveDbOf(config("state", "statev3.sqlite"))).toEqual({
      dirs: ["dev", "state"],
      file: "statev3.sqlite",
    });
    expect(
      liveDbOf("  const stateDir = resolveState(baseDir);\n  const dbPath = resolveDb(stateDir);"),
    ).toEqual({
      dirs: null,
      file: null,
    });
  });
  it("reads a ledger's rows without writing, and says why one cannot be read", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-"));
    try {
      const path = NodePath.join(dir, "state.sqlite");
      const db = new NodeSqlite.DatabaseSync(path);
      db.exec("CREATE TABLE effect_sql_migrations (migration_id INTEGER, name TEXT)");
      expect(ledgerRows(path)).toBe("its effect_sql_migrations is empty");
      db.exec("INSERT INTO effect_sql_migrations VALUES (98, 'b'), (97, 'a')");
      expect(ledgerRows(path)).toEqual([
        { id: 97, name: "a" },
        { id: 98, name: "b" },
      ]);
      db.exec("INSERT INTO effect_sql_migrations VALUES (99, NULL)");
      db.close();
      expect(ledgerRows(path)).toContain("without a numeric id and a name");
      const missing = NodePath.join(dir, "missing.sqlite");
      expect(typeof ledgerRows(missing)).toBe("string");
      expect(NodeFS.existsSync(missing)).toBe(false);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the fork's tables", () => {
  const known = new Set(["projection_threads", "projection_runs", "projection_turns"]);
  it("reads quoted, bracketed and schema-qualified tables after a SQL keyword", () => {
    expect(
      sorted(
        tablesIn(
          'UPDATE `projection_runs` SET x = 1; CREATE INDEX i ON [projection_turns](a); DROP TABLE "main"."projection_threads"; const projection_other = 1',
          known,
        ),
      ),
    ).toEqual(["projection_runs", "projection_threads", "projection_turns"]);
    expect(tablesIn("const projection_threads = 1; // projection_runs", known).size).toBe(0);
  });
  it("knows a table only from SQL that creates or renames one, not from prose", () => {
    expect(
      createdTables(
        'CREATE TABLE IF NOT EXISTS "foo_bar" (a); ALTER TABLE x RENAME TO y; // a rename to the repository; create table ts',
      ),
    ).toEqual(["foo_bar", "y"]);
  });
  it("widens an edited query line to the statement that names its table", () => {
    scratchGit((run, dir) => {
      const write = (value: string) =>
        NodeFS.writeFileSync(
          NodePath.join(dir, "store.ts"),
          `const other = 1;\nexport const touch = (id: string) =>\n  sql\`\n    UPDATE projection_threads\n    SET a = 1,\n      b = 2,\n      c = 3,\n      d = 4,\n      updated_at = \${${value}}\n    WHERE id = \${id}\n  \`;\nconst after = 2;\n`,
        );
      write("now");
      run("add", ".");
      run("commit", "-q", "-m", "one");
      write("batchTime");
      run("commit", "-q", "-am", "two");
      const body = diffBodies(run(...WIDE, "HEAD~1", "HEAD")).get("store.ts") ?? [];
      expect([...tablesIn(body.join("\n"), known)]).toEqual(["projection_threads"]);
      expect(body.some((line) => line.includes("const other"))).toBe(false);
    });
  });
  it("says when the fork's SQL names no known table, and leaves out the fork's own", () => {
    expect(
      forkTablesIn("sql`SELECT * FROM projection_runs JOIN fork_x`", new Set([...known, "fork_x"])),
    ).toEqual(new Set(["projection_runs"]));
    expect(forkTablesIn("sql`SELECT * FROM fork_x`", new Set(["fork_x"]))).toContain(
      "read the fork's queries by hand",
    );
    expect(forkTablesIn("sql`SELECT * FROM renamed_table`", known)).toContain(
      "read the fork's queries by hand",
    );
    expect(forkTablesIn("const x = 1;", known)).toEqual(new Set());
  });
  it("tells git grep's no-match from its failure", () => {
    expect(grepHits({ status: 0, stdout: "HEAD:a.ts\n", stderr: "" })).toEqual(["HEAD:a.ts"]);
    expect(grepHits({ status: 1, stdout: "", stderr: "" })).toEqual([]);
    expect(grepHits({ status: 128, stdout: "", stderr: "fatal: bad ref\n" })).toBe(
      "git grep failed: fatal: bad ref",
    );
  });
  it("reads production code only", () => {
    expect(isProduction("scripts/fork/upstream-sync.ts")).toBe(false);
    expect(isProduction("apps/server/src/persistence/Sqlite.test.ts")).toBe(false);
    expect(isProduction("apps/server/README.md")).toBe(false);
    expect(isProduction("apps/server/src/decisions/ThreadDecisions.ts")).toBe(true);
  });
});

describe("imports", () => {
  it("lists every module a source names, by regex, erring toward more", () => {
    const text = [
      'import Default, { type A, b as c } from "./x.ts";',
      'import * as NS from "./ns.ts";',
      'import "./side.css";',
      "import type {",
      "  T,",
      '} from "./t.ts";',
      'export { e as f } from "./e.ts";',
      'export * from "./star.ts";',
      'const lazy = import("./lazy.ts");',
      'type M = typeof import("./typed.ts");',
      "const m = await import(path);",
      'const r = require("./req.cjs");',
    ].join("\n");
    expect(importsOf(text).map((imp) => [imp.spec, imp.names])).toEqual([
      ["./x.ts", ["Default", "A", "b", "c"]],
      ["./ns.ts", ["NS"]],
      ["./t.ts", ["T"]],
      ["./e.ts", ["e", "f"]],
      ["./star.ts", []],
      ["./side.css", []],
      ["./lazy.ts", []],
      ["./typed.ts", []],
      ["./req.cjs", []],
      [null, []],
    ]);
  });
  it("takes an upstream file's import when the fork's added lines use its name or specifier", () => {
    const [lib, ns] = importsOf(
      'import { kept, forkAdded } from "./lib.ts";\nimport * as NS from "./ns.ts";',
    );
    if (lib === undefined || ns === undefined) throw new Error("parse");
    expect(touches(lib, ["  forkAdded,"])).toBe(true);
    expect(touches(lib, ["const x = forkAdded();"])).toBe(true);
    expect(touches(lib, ['} from "./lib.ts";'])).toBe(true);
    expect(touches(ns, ["NS.member();"])).toBe(true);
    // A name inside a longer word is not a use.
    expect(touches(lib, ["const keptAlive = 1;"])).toBe(false);
    expect(touches(ns, ["unrelated();"])).toBe(false);
    expect(touches({ spec: "./effects.ts", names: [] }, ["unrelated();"])).toBe(false);
    expect(touches({ spec: null, names: [] }, ["const x = null;"])).toBe(false);
  });
  it("resolves relative, tsconfig-path and workspace specifiers to files, and tells packages from misses", () => {
    const repo = fakeRepo({
      t: {
        "apps/web/tsconfig.json":
          '{\n  // comment\n  "compilerOptions": { "paths": { "~/*": ["./src/*"], "#env": ["./src/lib.ts"] } }\n}',
        "tsconfig.json": '{ "compilerOptions": { "paths": { "@root/*": ["./tools/*"] } } }',
        "tools/x.ts": "",
        "apps/web/src/lib.ts": "",
        // A vendored repo's package may share a name with one of the workspace's.
        ".repos/theirs/package.json": JSON.stringify({ name: "@t3tools/plain" }),
        ".repos/theirs/src/index.ts": "",
        "apps/web/src/dir/index.tsx": "",
        "apps/web/src/side.css": "",
        "apps/web/src/a/fork.ts": "",
        "packages/shared/package.json": JSON.stringify({
          name: "@t3tools/shared",
          exports: {
            "./*": { types: "./lib/*.ts", import: "./lib/*.ts" },
            "./other/*": "./elsewhere/*.ts",
            "./closed": null,
            "./inner": { browser: null, import: "./lib/x/y.ts" },
          },
        }),
        "packages/shared/lib/x/y.ts": "",
        "packages/contracts/package.json": JSON.stringify({
          name: "@t3tools/contracts",
          exports: {
            ".": { types: "./src/main.ts" },
            "./settings": { types: "./src/settingsSchema.ts" },
          },
        }),
        "packages/contracts/src/main.ts": "",
        "packages/contracts/src/settingsSchema.ts": "",
        "packages/plain/package.json": JSON.stringify({ name: "@t3tools/plain" }),
        "packages/plain/src/index.ts": "",
        "packages/plain/src/deep.ts": "",
        "packages/one/package.json": JSON.stringify({ name: "one", exports: "./only.ts" }),
        "packages/one/only.ts": "",
        "packages/one/src/part.ts": "",
      },
    });
    const at = (spec: string) => resolveSpec(repo, "t", "apps/web/src/a/fork.ts", spec);
    expect(at("../lib")).toEqual({ path: "apps/web/src/lib.ts" });
    expect(at("../lib.js")).toEqual({ path: "apps/web/src/lib.ts" });
    expect(at("../dir")).toEqual({ path: "apps/web/src/dir/index.tsx" });
    expect(at("~/side.css?inline")).toEqual({ path: "apps/web/src/side.css" });
    expect(at("~/lib")).toEqual({ path: "apps/web/src/lib.ts" });
    expect(at("@t3tools/shared/x/y")).toEqual({ path: "packages/shared/lib/x/y.ts" });
    expect(at("@t3tools/contracts")).toEqual({ path: "packages/contracts/src/main.ts" });
    expect(at("@t3tools/contracts/settings")).toEqual({
      path: "packages/contracts/src/settingsSchema.ts",
    });
    // A workspace package with no `exports`: its src/index.ts.
    expect(at("@t3tools/plain")).toEqual({ path: "packages/plain/src/index.ts" });
    expect(at("@t3tools/plain/deep")).toEqual({ path: "packages/plain/src/deep.ts" });
    // One whose `exports` is a single file.
    expect(at("one")).toEqual({ path: "packages/one/only.ts" });
    expect(at("one/part")).toEqual({ path: "packages/one/src/part.ts" });
    expect(at("#env")).toEqual({ path: "apps/web/src/lib.ts" });
    expect(at("../gone")).toBe("unresolved");
    expect(at("~/gone")).toBe("unresolved");
    expect(at("#internal")).toBe("unresolved");
    expect(at("@t3tools/shared/nope")).toBe("unresolved");
    expect(at("@t3tools/shared")).toBe("unresolved");
    expect(at("@t3tools/shared/closed")).toBe("unresolved");
    expect(at("@t3tools/shared/inner")).toEqual({ path: "packages/shared/lib/x/y.ts" });
    // Only a key that ends in `*` stands for more than itself.
    expect(at("@t3tools/contracts/nope")).toBe("unresolved");
    expect(at("#env/nope")).toBe("unresolved");
    // The nearest tsconfig.json alone counts, and at the root that is the root's.
    expect(at("@root/x")).toBe("package");
    expect(resolveSpec(repo, "t", "scripts/run.ts", "@root/x")).toEqual({ path: "tools/x.ts" });
    expect(at("effect/Effect")).toBe("package");
    expect(at("node:fs")).toBe("package");
  });
  it("stops on a malformed package.json rather than reading it as empty", () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
      throw new Error(`exit ${code}`);
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const repo = fakeRepo({ t: { "packages/bad/package.json": "{ name: " } });
      expect(() => resolveSpec(repo, "t", "apps/web/src/a.ts", "@t3tools/bad")).toThrow("exit 2");
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining("packages/bad/package.json at t is not JSON"),
      );
    } finally {
      exit.mockRestore();
      error.mockRestore();
    }
  });
});

describe("the full suite", () => {
  it("names each workspace package with a test script", () => {
    const repo = fakeRepo({
      t: {
        "pnpm-workspace.yaml":
          'other:\n  - infra/*\npackages:\n  - apps/*\n\n# the scripts package\n  - "scripts" # its own\ncatalog:\n  - infra/*\n',
        "package.json": JSON.stringify({ name: "root", scripts: { test: "vp run -r test" } }),
        "apps/web/package.json": JSON.stringify({ name: "web", scripts: { test: "vp test run" } }),
        "apps/server/package.json": JSON.stringify({
          name: "t3",
          scripts: { test: "vp test run" },
        }),
        "apps/types/package.json": JSON.stringify({ name: "types", scripts: {} }),
        // A Vite+ task beside its package.json, as upstream's packages have them since 6683.
        "apps/desktop/package.json": JSON.stringify({ name: "desktop", scripts: {} }),
        "apps/desktop/vite.config.ts":
          'export default defineConfig({\n  test: {\n    include: ["src/**"],\n  },\n  run: {\n    tasks: {\n      dev: {\n        command: "x",\n      },\n      test: {\n        command: "vp test run",\n      },\n    },\n  },\n});\n',
        // Another task is no test.
        "apps/lint/package.json": JSON.stringify({ name: "lint", scripts: {} }),
        "apps/lint/vite.config.ts":
          'export default {\n  test: {\n    include: ["src/**"],\n  },\n  run: {\n    tasks: {\n      lint: {\n        command: "x",\n      },\n    },\n  },\n};\n',
        "apps/web/fixture/package.json": JSON.stringify({ name: "nested", scripts: { test: "x" } }),
        "scripts/package.json": JSON.stringify({ name: "scripts", scripts: { test: "vp test" } }),
        "infra/x/package.json": JSON.stringify({ name: "infra", scripts: { test: "vp test" } }),
      },
    });
    expect(testPackages(repo, "t")).toEqual(["desktop", "scripts", "t3", "web"]);
  });
});

describe("upstream files the fork changes", () => {
  it("flags moves, deletions and files both sides add, and keeps edits on both as hot", () => {
    const fork = parseNameStatus(
      "M\ta.ts\nM\tb.ts\nD\tc.ts\nR090\td.ts\te.ts\nA\tf.ts\nA\tboth.ts\nA\tmoved-here.ts\nR090\tgone.ts\tkept.ts\nR090\tk.ts\tmet.ts",
    );
    const upstream = parseNameStatus(
      "R100\ta.ts\ta2.ts\nM\tb.ts\nM\tc.ts\nM\td.ts\nA\tg.ts\nA\tboth.ts\nR100\tz.ts\tmoved-here.ts\nD\tgone.ts\nA\tmet.ts",
    );
    const fates = upstreamFileFates(fork, upstream);
    expect(fates.hot).toEqual(["b.ts"]);
    expect(fates.flags).toHaveLength(7);
    expect(fates.flags[0]).toContain(
      "`a.ts`, which the fork has changed, moved upstream to `a2.ts`",
    );
    expect(fates.flags[1]).toContain("the fork deletes `c.ts`");
    expect(fates.flags[2]).toContain("the fork moves `d.ts` to `e.ts`");
    expect(fates.flags[3]).toContain("both add `both.ts`");
    expect(fates.flags[4]).toContain("both add `moved-here.ts`");
    expect(fates.flags[5]).toContain(
      "`gone.ts`, which the fork has moved to `kept.ts`, was deleted upstream",
    );
    expect(fates.flags[6]).toContain("both add `met.ts`");
  });
  it("reads each file's hunk lines, and never a header", () => {
    const diff = [
      "diff --git a/x.ts b/x.ts",
      "index 1..2 100644",
      "--- a/x.ts",
      "+++ b/x.ts",
      "@@ -3,0 +4,2 @@ const f = () => {",
      '+import { a } from "./a.ts";',
      " context",
      "--- a/not-a-header",
      "+++ b/not-a-header",
      "diff --git a/gone.ts b/gone.ts",
      "--- a/gone.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-bye",
    ].join("\n");
    expect([...diffBodies(diff)]).toEqual([
      [
        "x.ts",
        ['+import { a } from "./a.ts";', " context", "--- a/not-a-header", "+++ b/not-a-header"],
      ],
      ["gone.ts", ["-bye"]],
    ]);
    // What git prints nothing of is no line, not an empty one.
    expect(lines("")).toEqual([]);
  });
  it("parses git's own diff whatever the user's prefix, driver or hunk-merging config", () => {
    scratchGit((run, dir) => {
      const text = (changed: ReadonlyArray<number>) =>
        Array.from({ length: 30 }, (_, i) => (changed.includes(i) ? `new ${i}` : `line ${i}`)).join(
          "\n",
        );
      NodeFS.writeFileSync(NodePath.join(dir, "x.ts"), text([]));
      run("add", ".");
      run("commit", "-q", "-m", "one");
      NodeFS.writeFileSync(NodePath.join(dir, "x.ts"), text([2, 12]));
      NodeFS.writeFileSync(NodePath.join(dir, "new.ts"), "added\n");
      run("add", ".");
      run("commit", "-q", "-m", "two");
      for (const config of [
        "diff.noprefix=true",
        "diff.mnemonicPrefix=true",
        "diff.external=false",
        "diff.interHunkContext=10",
      ]) {
        const bodies = diffBodies(run("-c", config, ...DIFF, "-U0", "HEAD~1", "HEAD"));
        // Two one-line hunks, never one merged across the ten lines between them; an added
        // file is named by its new side alone.
        expect([...bodies]).toEqual([
          ["new.ts", ["+added"]],
          ["x.ts", ["-line 2", "+new 2", "-line 12", "+new 12"]],
        ]);
      }
    });
  });
  it("finds a seam note by full path only, and says where", () => {
    const doc =
      "intro\n- `ws.ts`, and `apps/server/src/server.ts`.\n- again apps/server/src/server.ts";
    expect(seamLines(doc, "apps/server/src/server.ts")).toEqual([2, 3]);
    expect(seamLines(doc, "apps/server/src/ws.ts")).toEqual([]);
    expect(seamLines(doc, "packages/x/src/state/server.ts")).toEqual([]);
  });
});

describe("lint", () => {
  it("flags any new, changed or removed rule source and any lint tool's version change", () => {
    const changes = parseNameStatus(
      "A\toxlint-plugin-t3code/rules/new-rule.ts\nM\toxlint-plugin-t3code/rules/old-rule.ts\nD\toxlint-plugin-t3code/rules/gone-rule.ts\nM\toxlint-plugin-t3code/rules/old-rule.test.ts\nM\tapps/web/x.ts",
    );
    const workspace = (vitePlus: string) =>
      `packages:\n  - apps/*\n\ncatalog:\n  "@alchemy.run/axiom": 2.0.0\n  vite-plus: ${vitePlus}\n\noverrides:\n  vite-plus: "catalog:"\n`;
    const at = (shadcn = "0.1.5", vitePlus = "1.4.0") => ({
      pkg: { devDependencies: { "@shadcn/lint": shadcn, "vite-plus": "catalog:" } },
      workspace: workspace(vitePlus),
    });
    const flags = lintFlags(changes, at(), at());
    expect(flags).toHaveLength(3);
    expect(flags[0]).toContain("`oxlint-plugin-t3code/rules/new-rule.ts` is new");
    expect(flags[1]).toContain("`oxlint-plugin-t3code/rules/old-rule.ts` changed");
    expect(flags[2]).toContain("`oxlint-plugin-t3code/rules/gone-rule.ts` deleted");
    // A lint tool's version can bring rules no file in this repo shows.
    expect(lintFlags([], at(), at("0.2.0", "1.5.0"))).toEqual([
      "package.json @shadcn/lint 0.1.5 → 0.2.0 upstream: new lint rules possible; verify's check:changed lints the fork's files against it.",
      "pnpm-workspace.yaml catalog vite-plus 1.4.0 → 1.5.0 upstream: new lint rules possible; verify's check:changed lints the fork's files against it.",
    ]);
    const asDependency = (version: string) => ({
      pkg: { dependencies: { "@shadcn/lint": version } },
      workspace: workspace("1.4.0"),
    });
    expect(lintFlags([], asDependency("0.1.5"), asDependency("0.2.0"))).toEqual([
      expect.stringContaining("package.json @shadcn/lint 0.1.5 → 0.2.0 upstream"),
    ]);
    // A version this cannot find at the target is said, never read as unchanged.
    const unfound = (tool: string) =>
      `${tool}'s version at the target is not in package.json or pnpm-workspace.yaml's \`catalog:\` as this reads them, so a change to it is not listed: read where upstream pins it now; verify's check:changed lints the fork's files against it.`;
    const catalogOnly = { pkg: at().pkg, workspace: "catalog:\n  other: 1.0.0\n" };
    expect(lintFlags([], catalogOnly, catalogOnly)).toEqual([unfound("vite-plus")]);
    expect(lintFlags([], { pkg: null, workspace: "" }, { pkg: null, workspace: "" })).toEqual([
      unfound("@shadcn/lint"),
      unfound("vite-plus"),
    ]);
    // The tool it finds is still compared.
    expect(lintFlags([], at(), { pkg: at("0.2.0").pkg, workspace: "" })).toEqual([
      expect.stringContaining("@shadcn/lint 0.1.5 → 0.2.0 upstream"),
      unfound("vite-plus"),
    ]);
    // Found at the base, not at the target: one item, not also a `1.4.0 → absent` line.
    expect(lintFlags([], at(), catalogOnly)).toEqual([unfound("vite-plus")]);
  });
});

describe("overlap with fork features", () => {
  it("needs a fork file or a feature path, and skips upstream's issue tracker", () => {
    const fork = new Set(["apps/web/src/rightPanelStore.ts"]);
    expect(
      overlapsFork("feat: issue tracker sync", ["apps/server/src/IssueTrackerBindings.ts"], fork),
    ).toBe(false);
    expect(overlapsFork("feat: parked threads", ["apps/web/src/sparkline.ts"], fork)).toBe(false);
    expect(overlapsFork("feat: parked threads", ["apps/web/src/ThreadParked.tsx"], fork)).toBe(
      true,
    );
    expect(overlapsFork("feat: a tracker panel", ["apps/web/src/rightPanelStore.ts"], fork)).toBe(
      true,
    );
  });

  it("flags workflow notifications, in either order, but not a thread's", () => {
    const fork = new Set(["apps/web/src/appInit.tsx"]);
    expect(
      overlapsFork(
        "feat: desktop notifications for workflow questions",
        ["apps/web/src/appInit.tsx"],
        fork,
      ),
    ).toBe(true);
    expect(
      overlapsFork(
        "feat: notify when a workflow asks",
        ["apps/web/src/components/workflows/WorkflowNotificationCoordinator.tsx"],
        new Set(),
      ),
    ).toBe(true);
    // Mythos r1, Opus r1: the other order.
    expect(
      overlapsFork("feat: workflow question notifications", ["apps/web/src/appInit.tsx"], fork),
    ).toBe(true);
    expect(overlapsFork("fix: thread notification sound", ["apps/web/src/appInit.tsx"], fork)).toBe(
      false,
    );
  });
});

describe("release notes", () => {
  it("shows a body whole and a gh failure as a failure", () => {
    const body = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    expect(releaseNote("v1", { status: 0, stdout: body, stderr: "" })).toEqual({
      say: `### v1\n\n${body}`,
    });
    expect(
      releaseNote("v1", { status: 1, stdout: "", stderr: "HTTP 401: Bad credentials\n" }),
    ).toEqual({
      flag: "`gh release view v1` failed: HTTP 401: Bad credentials",
    });
  });
});

describe("plan, in a repo of its own", () => {
  const LATER = "v0.1.19-nightly.20261229.6999";
  const SERVER = "apps/server/src";
  const migrations = (...rows: string[]) =>
    `import One from "./Migrations/001_A.ts";\nimport Two from "./Migrations/002_B.ts";\nimport Three from "./Migrations/003_C.ts";\n// Each id reads from threads.\nconst migrationEntries = [\n${rows.map((row) => `  ${row},`).join("\n")}\n] as const;\n`;
  const config = (dir: string, file: string) =>
    `const stateDir = join(baseDir, "${dir}");\nconst dbPath = join(stateDir, "${file}");\n`;
  const manifest = (node: string) => JSON.stringify({ engines: { node } });
  const workspace = (lint: string) => `catalog:\n  vite-plus: 1.0.0\n  "@shadcn/lint": ${lint}\n`;
  const upstream = {
    "package.json": manifest("1.2.3"),
    "pnpm-workspace.yaml": workspace("1.0.0"),
    [`${SERVER}/config.ts`]: config("userdata", "statev2.sqlite"),
    [`${SERVER}/persistence/Migrations.ts`]: migrations('[1, "A", One]', '[2, "B", Two]'),
    [`${SERVER}/persistence/Migrations/001_A.ts`]: "sql`CREATE TABLE threads (id TEXT)`;\n",
    [`${SERVER}/persistence/Migrations/002_B.ts`]:
      "sql`CREATE TABLE runs (id TEXT)`;\nsql`CREATE TABLE tested (id TEXT)`;\n",
    [`${SERVER}/steady.test.ts`]: "",
    "docs/guide.md": "",
    [`${SERVER}/store.ts`]: "export const all = sql`SELECT id FROM threads`;\n",
    [`${SERVER}/store.test.ts`]: "export const all = sql`SELECT id FROM threads`;\n",
    [`${SERVER}/helper.ts`]: "export const helper = 1;\n",
    [`${SERVER}/steady.ts`]: "export const steady = 1;\n",
    [`${SERVER}/edited.ts`]: 'import { helper } from "./helper.ts";\nexport const x = 1;\n',
    [`${SERVER}/beside.ts`]: 'import { helper } from "./helper.ts";\nexport const y = 1;\n',
    [`${SERVER}/old.ts`]: 'export { helper } from "./helper.ts";\nexport const kept = 1;\n',
    [`${SERVER}/gone.ts`]: "export const gone = 1;\n",
  };
  const items = (report: string) =>
    report
      .split("\n")
      .filter((line) => line.startsWith("- [ ] "))
      .map((line) => line.slice("- [ ] ".length));
  /** A home whose `.t3` holds a ledger both build's manifests know, under each file name asked for. */
  const homeOf = (dir: string, ...files: string[]) => {
    const home = NodePath.join(dir, "..", "home");
    const data = NodePath.join(home, ".t3/userdata");
    NodeFS.mkdirSync(data, { recursive: true });
    for (const file of files) {
      const db = new NodeSqlite.DatabaseSync(NodePath.join(data, file));
      db.exec("CREATE TABLE effect_sql_migrations (migration_id INTEGER, name TEXT)");
      db.exec("INSERT INTO effect_sql_migrations VALUES (1, 'A'), (2, 'B')");
      db.close();
    }
    return { HOME: home };
  };

  it("says of each thing it looks at that nothing changed, and lists only what both sides edited", () => {
    forkRepo(
      ({ dir, sync }) => {
        const env = homeOf(dir, "statev2.sqlite");
        const quiet = sync(["plan", "--target", NEW, "--nightly", "none"], env);
        expect(quiet.status, quiet.out).toBe(0);
        const report = quiet.stdout;
        expect(quiet.out).not.toContain("targeting the installed Nightly");
        expect(items(report)).toEqual([
          "`a.ts` (+1 −1 upstream): re-apply its seam, FORK.md:2.",
          "`clean.ts` (+1 −1 upstream): FORK.md does not name this path: keep both sides, then add its seam to FORK.md.",
        ]);
        for (const line of [
          "- unchanged: 1.2.3",
          "- upstream migration head: 2 → 2",
          "- the fork's tables: none (",
          "- no upstream change outside migrations names one of them",
          "- the installed Nightly: none",
          `statev2.sqlite\` has run upstream migrations to 2 (read read-only)`,
          `- the target ${NEW}: every recorded id is in its manifest under the same name (head 2)`,
          "- the fork changes 2 upstream files; upstream also changed 2 of them in this range",
          "- 0 upstream-changed file(s) imported",
          "- no file under oxlint-plugin-t3code/ and no version of @shadcn/lint or vite-plus changed",
          "- none whose subject and paths both name a fork feature",
          "(under node 1.2.3)",
          "\n2 item(s) to read or do.",
        ])
          expect(report).toContain(line);
        expect(report).not.toContain("## Release notes");

        const installed = sync(["plan", "--nightly", NEW], env);
        expect(installed.out).toContain(`targeting the installed Nightly, ${NEW}`);
        expect(items(installed.stdout)).toEqual(items(report));
        expect(installed.stdout).toContain(
          `the installed Nightly ${NEW} knows every recorded id under the same name`,
        );

        // However many ids a build does not know, each is named: a person looks them up.
        const db = new NodeSqlite.DatabaseSync(
          NodePath.join(env.HOME, ".t3/userdata/statev2.sqlite"),
        );
        const more = Array.from({ length: 23 }, (_, at) => at + 3);
        for (const id of more)
          db.exec(`INSERT INTO effect_sql_migrations VALUES (${id}, 'M${id}')`);
        db.close();
        const facts = more
          .map((id) => `${id} M${id} is recorded and not in its manifest`)
          .join("; ");
        const unknown = items(sync(["plan", "--target", NEW, "--nightly", NEW], env).stdout);
        for (const build of [`the target ${NEW}`, `the installed Nightly ${NEW}`])
          expect(unknown).toContainEqual(expect.stringContaining(`${build}: ${facts}. Read what`));
      },
      { upstream },
    );
  });
  it("lists each thing that changed once, in the order a person reads them", () => {
    forkRepo(
      ({ dir, git, write, commit, sync }) => {
        git("mv", `${SERVER}/old.ts`, `${SERVER}/renamed.ts`);
        commit("(fork) rename one");
        git("switch", "-q", "main");
        git("tag", "v0.1.0-nightly.20260101.100");
        git("rm", "-q", `${SERVER}/gone.ts`);
        const query = "export const all = sql`SELECT id, name FROM threads`;\n";
        commit("feat: parked threads", {
          "package.json": manifest("1.3.0"),
          "pnpm-workspace.yaml": workspace("2.0.0"),
          "oxlint-plugin-t3code/rules/copy.ts": "",
          "apps/web/src/ThreadParked.tsx": "",
          [`${SERVER}/config.ts`]: config("state", "other.sqlite"),
          [`${SERVER}/persistence/Migrations.ts`]: migrations(
            '[1, "A2", One]',
            '[3, "C", Three]',
            '[4, "D", () => load("./d.ts")]',
          ),
          [`${SERVER}/persistence/Migrations/001_A.ts`]:
            "sql`CREATE TABLE threads (id TEXT, name TEXT)`;\n",
          [`${SERVER}/persistence/Migrations/shared.ts`]: query,
          [`${SERVER}/store.ts`]: query,
          [`${SERVER}/store.test.ts`]: query,
          [`${SERVER}/helper.ts`]: "export const helper = 2;\n",
        });
        git("tag", LATER);
        // Newer than the target, so its notes are not this upgrade's.
        git("tag", "v0.1.19-nightly.20261231.9000");
        git("update-ref", "refs/remotes/upstream/main", "main");
        git("switch", "-q", "fork/main");

        const bin = NodePath.join(dir, "..", "bin");
        NodeFS.mkdirSync(bin);
        NodeFS.writeFileSync(
          NodePath.join(bin, "gh"),
          `#!/bin/sh\n[ "$3" = "${NEW}" ] && echo "what is new" && exit 0\necho "release not found" >&2; exit 1\n`,
          { mode: 0o755 },
        );
        const env = {
          ...homeOf(dir, "other.sqlite"),
          PATH: `${bin}${NodePath.delimiter}${process.env.PATH}`,
        };
        const { status, stdout, out } = sync(
          ["plan", "--target", LATER, "--nightly", OLD, "--notes"],
          env,
        );
        expect(status, out).toBe(0);
        const at = (path: string) => `\`${SERVER}/${path}\``;
        const starts = (text: string) => expect.stringContaining(text);
        expect(items(stdout)).toEqual([
          starts("engines.node 1.2.3 → 1.3.0: `mise install node@1.3.0`"),
          starts(`${LATER}'s ${at("persistence/Migrations.ts")} has manifest lines`),
          `new migration 3 C (${at("persistence/Migrations/003_C.ts")}): read it.`,
          `upstream's manifest no longer has migration 2 B (${at("persistence/Migrations/002_B.ts")}): read why.`,
          starts("upstream's manifest changed migration 1 A ("),
          `${at("persistence/Migrations/shared.ts")} added upstream: read it.`,
          starts(`${at("store.ts")}: upstream's change sits in statements that name threads;`),
          starts('joins its state folder from "state", not "userdata"'),
          starts("opens `other.sqlite`, not `statev2.sqlite`"),
          `the target ${LATER} is not the installed Nightly ${OLD} (FORK.md step 1).`,
          starts(
            `the target ${LATER}: 2 B is recorded and not in its manifest; 1 is recorded as A`,
          ),
          starts(
            `once the fork runs ${LATER}'s migrations, the installed Nightly ${OLD}: 3 C is recorded and not in its manifest.`,
          ),
          starts(`${at("gone.ts")}, which the fork has changed, was deleted upstream`),
          starts("`a.ts` (+1 −1 upstream): re-apply its seam, FORK.md:2."),
          starts("`clean.ts` (+1 −1 upstream): FORK.md does not name this path"),
          `${at("helper.ts")} changed upstream; fork code imports it in ${at("fork/list.ts")}, ${at("renamed.ts")}, ${at("edited.ts")}: read upstream's change against what those files use from it.`,
          `${at("fork/list.ts")} imports \`../nowhere.ts\`, which names no file at HEAD: read what it loads.`,
          `${at("fork/list.ts")} has a computed \`import()\`: read what it loads.`,
          starts("lint rule source `oxlint-plugin-t3code/rules/copy.ts` is new upstream"),
          starts("pnpm-workspace.yaml catalog @shadcn/lint 1.0.0 → 2.0.0 upstream"),
          expect.stringMatching(/^`[0-9a-f]+ feat: parked threads`: read it; if upstream shipped/),
          `\`gh release view ${LATER}\` failed: release not found`,
        ]);
        for (const line of [
          "- upstream migration head: 2 → unknown",
          "- the fork's tables: runs, threads (",
          `- the base ${OLD}: every recorded id is in its manifest under the same name (head 2)`,
          "- 1 upstream-changed file(s) imported",
          `### ${NEW}\n\nwhat is new`,
          "\n22 item(s) to read or do.",
        ])
          expect(stdout).toContain(line);
        expect(stdout).not.toMatch(
          /- unchanged:|- no upstream change|- none whose|- no file under/,
        );
        expect(stdout.match(/^### |`gh release view/gm)).toHaveLength(2);

        // What it cannot find it says, rather than read it as nothing to do.
        git("switch", "-q", "main");
        commit("feat: park by hand", {
          "package.json": manifest(">=1.3"),
          // No path of a feature's, but one the fork changes.
          "a.ts": "export const a = 4;\n",
          [`${SERVER}/config.ts`]: "export {};\n",
        });
        git("tag", "v0.1.19-nightly.20261230.7001");
        git("tag", "no-nightly");
        git("update-ref", "refs/remotes/upstream/main", "main");
        git("switch", "-q", "fork/main");
        write(`${SERVER}/fork/list.ts`, "export const list = sql`SELECT id FROM somewhere`;\n");
        write(
          `${SERVER}/edited.ts`,
          'import { helper } from "./helper.ts";\nexport const x = helper;\n',
        );
        commit("(fork) a query on no table of upstream's");
        const unsure = (nightly: string) =>
          sync(["plan", "--target", "v0.1.19-nightly.20261230.7001", "--nightly", nightly], {
            ...env,
            HOME: bin,
          }).stdout;
        const lost = unsure("no-nightly");
        expect(lost).toContain("(under node >=1.3)");
        expect(items(lost)).toEqual(
          expect.arrayContaining([
            starts("is `>=1.3`, not one version: merge and verify compare exact versions only"),
            starts("the fork's production code holds SQL, yet names no upstream table"),
            expect.stringMatching(/^`[0-9a-f]+ feat: park by hand`: read it; if upstream shipped/),
            starts("no longer names its state folder as `stateDir = join(…)`"),
            starts('no longer names its database as `dbPath = join(stateDir, "…")`'),
            starts("the installed Nightly no-nightly is not a fetched Nightly tag"),
            starts(".t3/userdata/statev2.sqlite` is unreadable ("),
          ]),
        );
        expect(items(unsure("v0.1.19-nightly.20261231.7100"))).toContainEqual(
          starts(
            "the installed Nightly v0.1.19-nightly.20261231.7100 is not a fetched Nightly tag",
          ),
        );
      },
      {
        upstream,
        fork: {
          [`${SERVER}/fork/list.ts`]:
            'import { helper } from "../helper.ts";\nimport { steady } from "../steady.ts";\nimport "../nowhere.ts";\nimport "./other.ts";\nimport "effect";\nexport const list = sql`SELECT id FROM threads`;\nexport const load = (name: string) => import(name);\n',
          [`${SERVER}/fork/other.ts`]: "",
          [`${SERVER}/edited.ts`]:
            'import { helper } from "./helper.ts";\nexport const x = helper;\nexport const runs = sql`SELECT id FROM runs`;\n',
          // The fork's edits of a test and of a doc: no query it ships, no code it loads.
          [`${SERVER}/steady.test.ts`]: "export const all = sql`SELECT id FROM tested`;\n",
          "docs/guide.md": 'import { helper } from "./missing.ts"\n',
          [`${SERVER}/beside.ts`]: 'import { helper } from "./helper.ts";\nexport const y = 2;\n',
          [`${SERVER}/gone.ts`]: "export const gone = 2;\n",
          // Neither is fork code that runs on upstream's: a doc, and this folder's own scripts.
          "docs/fork.md": 'import { helper } from "./missing.ts"\n',
          "scripts/fork/extra.ts": 'import "../../apps/server/src/helper.ts";\n',
        },
      },
    );
  });
  it("refuses a base that is no Nightly below the fork, and a target nobody named", () => {
    forkRepo(({ git, sync }) => {
      const refused = (...args: string[]) => {
        const { status, out } = sync(["plan", ...args]);
        expect(status, out).toBe(2);
        return out;
      };
      const below = "is not an upstream Nightly tag below HEAD";
      expect(refused("--target", NEW, "--base", "main~1")).toContain(`--base main~1 ${below}`);
      expect(refused("--target", NEW, "--base", NEW)).toContain(`--base ${NEW} ${below}`);
      expect(refused("--nightly", "none")).toContain("no installed Nightly to target");
      expect(refused("--target", "main")).toContain("main is not an upstream Nightly tag");
      expect(refused("--target", NEW, "--nightly", "none")).toContain("Migrations.ts missing at");
      const tagged = (build: number, commit: string) => {
        const tag = `v0.1.19-nightly.20261230.${build}`;
        git("tag", tag, commit);
        return tag;
      };
      const treeOnly = (...parents: string[]) =>
        git("commit-tree", `${NEW}^{tree}`, "-m", "elsewhere", ...parents);
      expect(refused("--target", tagged(7001, OLD))).toContain("tags the same commit as");
      expect(refused("--target", tagged(7002, treeOnly()))).toContain("does not descend from");
      expect(refused("--target", tagged(7003, treeOnly("-p", NEW)))).toContain(
        "not on upstream/main's history",
      );
      // A fresh clone has the fork's own remote alone.
      git("update-ref", "-d", "refs/remotes/upstream/main");
      expect(refused("--target", NEW)).toContain(
        "upstream/main is not fetched here: git fetch upstream main (first, where the remote is missing: git remote add upstream ",
      );
      expect(refused("--tagret", NEW)).toMatch(/plan does not take --tagret\nusage: /);
      // Every kind of name that a line of verify's can ask for.
      expect(refused("--tagret", NEW)).toContain(
        "--dropped <path>[::<test>]|<step>|<job>|<package>",
      );
    });
  });
});

// The proof: the 4825 -> 4864 rebase was done by hand (2026-11-18) and broke on a removed settings
// export and a new translation lint rule. The plan must list both to read. A checkout without the
// refs (CI's) skips it with the reason shown; verify sets UPSTREAM_SYNC_PROOF=required, where a skip
// would look green, so there the missing refs fail it.
const hasRef = (ref: string) =>
  NodeChildProcess.spawnSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], {
    cwd: import.meta.dirname,
    stdio: "ignore",
  }).status === 0;
const target = "v0.1.11-nightly.20261118.4864";
const nightly = "v0.1.11-nightly.20261117.4825";
describe("plan on the 4864 rebase", () => {
  it("lists what broke when it was done by hand", (context) => {
    const before = ["fork/main-pre-4864", "origin/fork/main-pre-4864"].find(hasRef);
    if (before === undefined || ![target, nightly, "upstream/main"].every(hasRef)) {
      const why = `the proof needs fork/main-pre-4864, ${nightly}, ${target} and upstream/main: git fetch origin fork/main-pre-4864 && git fetch upstream main && git fetch upstream tag ${target} --no-tags && git fetch upstream tag ${nightly} --no-tags`;
      if (process.env.UPSTREAM_SYNC_PROOF === "required") throw new Error(why);
      context.skip(why);
      return;
    }
    // A ledger 4825 wrote: every id in its own manifest, so only the fork's migration to 4864's
    // head leaves it one it does not know.
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-proof-"));
    try {
      const db = new NodeSqlite.DatabaseSync(NodePath.join(dir, "statev2.sqlite"));
      db.exec("CREATE TABLE effect_sql_migrations (migration_id INTEGER, name TEXT)");
      const insert = db.prepare("INSERT INTO effect_sql_migrations VALUES (?, ?)");
      const manifest = NodeChildProcess.execFileSync(
        "git",
        ["show", `${nightly}:apps/server/src/persistence/Migrations.ts`],
        { cwd: import.meta.dirname, encoding: "utf8" },
      );
      for (const [id, entry] of manifestEntries(manifest).entries) insert.run(id, entry.name);
      db.close();
      const args = {
        target,
        base: null,
        head: before,
        notes: false,
        nightly,
        db: NodePath.join(dir, "statev2.sqlite"),
      };
      const report = plan(args);
      expect(report).toContain(
        "- [ ] `apps/web/src/components/settings/settingsSearch.ts` changed upstream; fork code imports it in `apps/web/src/components/settings/DecisionJudgeModelRow.tsx`",
      );
      expect(report).toContain(
        "- [ ] lint rule source `oxlint-plugin-t3code/rules/no-untranslated-copy.ts` is new",
      );
      expect(report).toContain(`${nightly} → ${target}`);
      expect(report).toContain(
        `- [ ] the target ${target} is not the installed Nightly ${nightly}`,
      );
      const nightlyLine = `- [ ] once the fork runs ${target}'s migrations, the installed Nightly ${nightly}: 98 ActiveShellIndexIndexes is recorded and not in its manifest.`;
      expect(report).toContain(nightlyLine);
      // The Nightly is one item, never also a build of its own beside the target and the base.
      expect(report).not.toMatch(/^- (?:\[ \] )?the installed Nightly v/m);
      // A ledger the fork at 4864 already migrated: the target adds nothing above it, and the
      // Nightly's line still says what it does not know.
      const migrated = new NodeSqlite.DatabaseSync(args.db);
      migrated.exec("INSERT INTO effect_sql_migrations VALUES (98, 'ActiveShellIndexIndexes')");
      migrated.close();
      expect(plan(args)).toContain(nightlyLine);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});
