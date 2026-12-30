// oxlint-disable effecttsgo/node-builtin-import -- plain Node test of a shell script
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, assert, beforeEach, describe, it } from "vite-plus/test";

const SCRIPT = NodePath.join(import.meta.dirname, "ci-tests.sh");

// Stands in for vp, and writes each call to `calls`. `--dry-run` names the packages; a package's line in
// PACKAGES says how many test files it reports ("-": it writes no report) and its exit code ("-": its
// shell is killed with it). A filter it does not know matches nothing, as in vp. `peak` gets how many packages ran as each one started.
const FAKE_VP = `#!/usr/bin/env bash
here=$(dirname "$0")
echo "$*" >> "$here/calls"
if [[ " $* " == *" --dry-run "* ]]; then echo "$PLAN"; exit 0; fi
strict=0 filter=
for arg in "$@"; do
  [ "$previous" = --filter ] && filter=$arg
  [ "$arg" = --fail-if-no-match ] && strict=1
  previous=$arg
done
while read -r name files code; do
  [ "$name" = "$filter" ] || continue
  mkdir -p "$here/running/$$"
  ls "$here/running" | wc -l >> "$here/peak"
  sleep 0.3
  rmdir "$here/running/$$"
  echo "ran $name é"
  [ "$files" = - ] || jq -n --argjson n "$files" '{files: [range($n) | {file: "x"}]}' > "$FORK_REPORT"
  [ "$code" = - ] && kill -9 $PPID
  exit "$code"
done <<< "$PACKAGES"
exit "$strict"
`;

let folder = "";
beforeEach(() => {
  folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "ci-tests-"));
  NodeFS.writeFileSync(NodePath.join(folder, "vp"), FAKE_VP, { mode: 0o755 });
});
afterEach(() => NodeFS.rmSync(folder, { recursive: true, force: true }));

const lines = (name: string) =>
  NodeFS.readFileSync(NodePath.join(folder, name), "utf8").trim().split("\n");
const exitOf = (label: string) => {
  const path = NodePath.join(folder, `reports/${label}.exit`);
  return NodeFS.existsSync(path) ? NodeFS.readFileSync(path, "utf8") : null;
};

// The one way in: without the fake first on PATH the script would run the real suites.
const runAgain = (packages: ReadonlyArray<string>, ...args: ReadonlyArray<string>) => {
  const plan = Object.fromEntries(
    packages.map((line) => [`${line.split(" ")[0]!.replace("./", "")}#test`, {}]),
  );
  const done = NodeChildProcess.spawnSync(SCRIPT, ["reports", ...args], {
    cwd: folder,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${folder}:${process.env.PATH ?? ""}`,
      PLAN: JSON.stringify({ plan }),
      PACKAGES: packages.join("\n"),
    },
  });
  return { exit: done.status, out: done.stdout + done.stderr, stdout: done.stdout };
};

const run: typeof runAgain = (packages, ...args) => {
  NodeFS.rmSync(NodePath.join(folder, "reports"), { recursive: true, force: true });
  return runAgain(packages, ...args);
};

describe("ci-tests.sh", () => {
  it("runs one package with its arguments", () => {
    const { exit, out } = run(["t3 3 0"], "t3", "--shard", "1/8");
    assert.equal(exit, 0, out);
    assert.deepEqual(lines("calls"), [
      "run --no-cache --fail-if-no-match --filter t3 test --shard 1/8 " +
        `--reporter=${NodePath.join(import.meta.dirname, "report.ts")} --reporter=default`,
    ]);
    assert.equal(exitOf("t3"), "0\n");
    assert.include(out, "ran t3 \\xe9\n");
  });

  it("fails when the one package fails, though its output goes through a filter", () => {
    const { exit, out } = run(["t3 3 1"], "t3");
    assert.equal(exit, 1);
    assert.include(out, "t3: its test script exited 1");
  });

  it("fails on a filter that matches no package", () => {
    const { exit, out } = run(["t3 3 0"], "t33");
    assert.equal(exit, 1);
    assert.include(out, "t33: its test script exited 1");
  });

  it("fails when a green package reported no test file", () => {
    const { exit, out } = run(["@t3tools/web 0 0"], "@t3tools/web");
    assert.equal(exit, 1);
    assert.include(out, "it reported no test file");
  });

  it("fails when a green package wrote no report, and will not read an older run's", () => {
    const { exit, out } = run(["t3 - 0"], "t3");
    assert.equal(exit, 1);
    assert.include(out, "it reported no test file");
    assert.equal(run(["t3 1 0"], "t3").exit, 0);
    assert.equal(runAgain(["t3 - 0"], "t3").exit, 1);
  });

  it("runs four packages at a time, the server, the web app and the root left out", () => {
    const { exit, out } = run([1, 2, 3, 4, 5, 6, 7, 8, 9].map((name) => `./p${name} 1 0`));
    assert.equal(exit, 0, out);
    const peak = Math.max(...lines("peak").map(Number));
    assert.isAbove(peak, 1);
    assert.isAtMost(peak, 4);
    assert.equal(
      lines("calls")[0],
      "run --dry-run --json --filter !t3 --filter !@t3tools/monorepo --filter !@t3tools/web test",
    );
    assert.include(out, "started p9");
    assert.include(out, "ended p9");
    assert.include(out, "ran ./p9 \\xe9\n");
  });

  it("runs every package even after one fails, and names each that did", () => {
    const packages = ["./a 1 1", "./b 1 0", "./c 0 0", "./d 1 -", "./e/f 1 0", "./g 1 7"];
    const { exit, out, stdout } = run(packages);
    assert.equal(exit, 1);
    for (const name of ["./a", "./b", "./c", "./d", "./e/f", "./g"])
      assert.include(out, `ran ${name} `);
    const failed = stdout.slice(stdout.indexOf("Failed:")).trim().split("\n").slice(1).sort();
    assert.deepEqual(failed, [
      "a: its test script exited 1",
      "c: it reported no test file",
      "d: its test script exited without a code",
      "g: its test script exited 7",
    ]);
    // What verify judges each package by, beside its report.
    assert.deepEqual(["a", "b", "c", "d", "e_f", "g"].map(exitOf), [
      "1\n",
      "0\n",
      "0\n",
      "",
      "0\n",
      "7\n",
    ]);
  });

  it("passes when every package passes, and fails when vp names none", () => {
    assert.equal(run(["./a 1 0", "./b 2 0"]).exit, 0);
    assert.equal(run([]).exit, 1);
  });
});
