// oxlint-disable effecttsgo/node-builtin-import -- a plain file comparison, no Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

const HOOKS = ".claude/mods/session-kit/hooks";
const MARKER = "// ---- verbatim copy below ----\n";
// The header's `(blob <id>)`: the full 40-hex `git hash-object` of the source file the body was copied from.
// The whole id, not a prefix: a short one is a guess at equality, the full one is git's own identity.
const HEADER_BLOB = /\(blob ([0-9a-f]{40})\)/;

const isCheckout = (root: string) => NodeFS.existsSync(NodePath.join(root, HOOKS));

// session-kit's hooks folder, or null where this machine has no dotfiles checkout (the work Mac). In order:
// $DOTFILES_DIR, which must be a checkout; the checkout ~/.config is linked into (macOS links the whole tree,
// so its parent is the repo); ~/repos/dotfiles.
const sourceDir = (env: Record<string, string | undefined>, home: string): string | null => {
  if (env.DOTFILES_DIR) {
    if (!isCheckout(env.DOTFILES_DIR))
      throw new Error(`DOTFILES_DIR=${env.DOTFILES_DIR} has no ${HOOKS}`);
    return NodePath.join(env.DOTFILES_DIR, HOOKS);
  }
  const config = NodePath.join(home, ".config");
  const linked = NodeFS.existsSync(config) ? NodePath.dirname(NodeFS.realpathSync(config)) : null;
  const root = [linked, NodePath.join(home, "repos/dotfiles")].find(
    (r) => r !== null && isCheckout(r),
  );
  return root ? NodePath.join(root, HOOKS) : null;
};

// git's blob id: SHA-1 of `blob <byte length>\0` and the bytes, what `git hash-object` prints for a file with
// no clean filter (dotfiles has no .gitattributes).
const blobHash = (bytes: Buffer) =>
  NodeCrypto.createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

// What is wrong with a copy, or null. The body (every byte after the marker line) must hash to the blob its
// header records, so a hand edit fails where there is no source; where there is one, the body must also
// equal it, and a source whose blob is no longer the recorded one means the copy and the checkout differ.
const copyProblem = (copy: Buffer, source: Buffer | null): string | null => {
  const at = copy.indexOf(MARKER);
  if (at < 0) return `no "${MARKER.trim()}" line`;
  const recorded = HEADER_BLOB.exec(copy.subarray(0, at).toString("utf8"))?.[1];
  if (!recorded) return "the header records no (blob <40-hex id>)";
  const body = copy.subarray(at + Buffer.byteLength(MARKER));
  const bodyHash = blobHash(body);
  const hashed = bodyHash === recorded;
  if (source === null) {
    return hashed
      ? null
      : `the body is blob ${bodyHash}, the header records ${recorded}: edited by hand, or recopied without updating the header`;
  }
  if (body.equals(source)) {
    return hashed
      ? null
      : `the header is out of date: the body equals the source, blob ${bodyHash}, but the header records ${recorded}; recopy to update it`;
  }
  const sourceHash = blobHash(source);
  if (sourceHash === recorded) return `edited: the body differs from the source, blob ${recorded}`;
  // The test cannot tell which side moved: a checkout behind the copy is fixed by a pull, not a recopy.
  return `stale: the source is blob ${sourceHash}, the header records ${recorded}${hashed ? "" : ", and the body was edited since"}: recopy if the dotfiles checkout is ahead of the header's commit, pull it if behind`;
};

describe.each(["reply.ts", "judge.ts"])("session-kit %s copy", (name) => {
  it("matches its source, or where none is here the blob its header records", () => {
    const dir = sourceDir(process.env, NodeOS.homedir());
    const copy = NodeFS.readFileSync(NodePath.join(import.meta.dirname, name));
    const problem = copyProblem(copy, dir ? NodeFS.readFileSync(NodePath.join(dir, name)) : null);
    expect(problem, problem ?? undefined).toBeNull();
  });
});

describe("sourceDir", () => {
  const homes: string[] = [];
  const scratch = () => {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "drift-"));
    homes.push(home);
    return home;
  };
  afterAll(() => homes.forEach((home) => NodeFS.rmSync(home, { recursive: true, force: true })));
  const checkout = (root: string) => {
    NodeFS.mkdirSync(NodePath.join(root, HOOKS), { recursive: true });
    NodeFS.mkdirSync(NodePath.join(root, ".config"), { recursive: true });
    return root;
  };

  it("takes $DOTFILES_DIR first, and refuses one that is no checkout", () => {
    const home = scratch();
    checkout(NodePath.join(home, "repos/dotfiles"));
    const named = checkout(NodePath.join(home, "elsewhere"));
    expect(sourceDir({ DOTFILES_DIR: named }, home)).toBe(NodePath.join(named, HOOKS));
    expect(() => sourceDir({ DOTFILES_DIR: home }, home)).toThrow(/has no/);
  });

  it("then the checkout ~/.config is linked into, before ~/repos/dotfiles", () => {
    const home = scratch();
    checkout(NodePath.join(home, "repos/dotfiles"));
    const linked = checkout(NodePath.join(home, "src/dots"));
    NodeFS.symlinkSync(NodePath.join(linked, ".config"), NodePath.join(home, ".config"));
    expect(sourceDir({}, home)).toBe(NodePath.join(NodeFS.realpathSync(linked), HOOKS));
  });

  it("then ~/repos/dotfiles, when ~/.config is a plain folder", () => {
    const home = scratch();
    NodeFS.mkdirSync(NodePath.join(home, ".config"));
    const repo = checkout(NodePath.join(home, "repos/dotfiles"));
    expect(sourceDir({}, home)).toBe(NodePath.join(repo, HOOKS));
  });

  it("is null where there is no checkout, with or without ~/.config", () => {
    const home = scratch();
    expect(sourceDir({}, home)).toBeNull();
    NodeFS.mkdirSync(NodePath.join(home, ".config"));
    expect(sourceDir({}, home)).toBeNull();
  });
});

describe("copyProblem", () => {
  const source = Buffer.from("export const a = 1\n");
  const copyOf = (body: Buffer, blob = blobHash(source)) =>
    Buffer.concat([
      Buffer.from(`// Verbatim copy of x at dotfiles main 0000000 (blob ${blob}).\n${MARKER}`),
      body,
    ]);
  const edited = Buffer.from("export const a = 2\n");

  it("passes a faithful copy, with its source or without", () => {
    expect(copyProblem(copyOf(source), source)).toBeNull();
    expect(copyProblem(copyOf(source), null)).toBeNull();
  });

  it("takes only the full 40-hex blob id", () => {
    expect(copyProblem(copyOf(source, blobHash(source).slice(0, 8)), null)).toMatch(/records no/);
  });

  it("finds a hand edit without the source, by the header's blob", () => {
    expect(copyProblem(copyOf(edited), null)).toMatch(/edited by hand/);
  });

  it("calls a copy edited when the source is still the recorded blob", () => {
    expect(copyProblem(copyOf(edited), source)).toMatch(/^edited:/);
  });

  it("calls a copy stale when the source differs from the recorded blob, and names both fixes", () => {
    const moved = Buffer.from("export const a = 3\n");
    const fixes =
      /recopy if the dotfiles checkout is ahead of the header's commit, pull it if behind$/;
    expect(copyProblem(copyOf(source), moved)).toMatch(/^stale: /);
    expect(copyProblem(copyOf(source), moved)).toMatch(fixes);
    expect(copyProblem(copyOf(edited), moved)).toMatch(/edited since: /);
  });

  it("calls the header out of date when the body equals the source under another blob", () => {
    expect(copyProblem(copyOf(source, "0".repeat(40)), source)).toMatch(
      /^the header is out of date: .*recopy to update it$/,
    );
  });
});

describe("recopy.sh", () => {
  const roots: string[] = [];
  afterAll(() => roots.forEach((root) => NodeFS.rmSync(root, { recursive: true, force: true })));
  const script = NodePath.join(import.meta.dirname, "recopy.sh");
  const COPIES = "packages/shared/src/sessionKit";
  // Git isolated from the caller's config (signing, hooks), so a fixture commit cannot fail or prompt.
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (dir: string, ...args: string[]) =>
    NodeChildProcess.execFileSync(
      "git",
      ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { env, encoding: "utf8" },
    ).trim();

  // A dotfiles checkout holding both sources, and a repo root holding copies of them taken at its HEAD.
  const fixture = () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "recopy-"));
    roots.push(root);
    const dots = NodePath.join(root, "dotfiles");
    const repo = NodePath.join(root, "fork");
    NodeFS.mkdirSync(NodePath.join(dots, HOOKS), { recursive: true });
    NodeFS.mkdirSync(NodePath.join(repo, COPIES), { recursive: true });
    git(root, "init", "-q", dots);
    for (const n of ["reply", "judge"]) {
      NodeFS.writeFileSync(NodePath.join(dots, HOOKS, `${n}.ts`), `export const ${n} = 1\n`);
    }
    git(dots, "add", "-A");
    git(dots, "commit", "-qm", "sources");
    const head = git(dots, "rev-parse", "--short=8", "HEAD");
    for (const n of ["reply", "judge"]) {
      const body = NodeFS.readFileSync(NodePath.join(dots, HOOKS, `${n}.ts`));
      NodeFS.writeFileSync(
        NodePath.join(repo, COPIES, `${n}.ts`),
        Buffer.concat([
          Buffer.from(
            `// Copy of ${n}.ts at dotfiles main ${head} (blob ${blobHash(body)}).\n${MARKER}`,
          ),
          body,
        ]),
      );
    }
    return { dots, repo };
  };
  const run = (repo: string, dots: string) =>
    NodeChildProcess.spawnSync("sh", [script, dots], { cwd: repo, env, encoding: "utf8" });
  const copies = (repo: string) =>
    NodeFS.readdirSync(NodePath.join(repo, COPIES))
      .toSorted()
      .map((n) => `${n}\n${NodeFS.readFileSync(NodePath.join(repo, COPIES, n), "utf8")}`);
  const commitSource = (dots: string, n: string, text: string) => {
    NodeFS.writeFileSync(NodePath.join(dots, HOOKS, `${n}.ts`), text);
    git(dots, "commit", "-qam", `change ${n}`);
  };

  it("updates a changed source's copy, which then passes, and only that one", () => {
    const { dots, repo } = fixture();
    commitSource(dots, "reply", "export const reply = 2\n");
    const judge = NodeFS.readFileSync(NodePath.join(repo, COPIES, "judge.ts"));
    const r = run(repo, dots);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`recopy: updated ${COPIES}/reply.ts\n`);
    const reply = NodeFS.readFileSync(NodePath.join(repo, COPIES, "reply.ts"));
    expect(reply.toString()).toContain(
      `main ${git(dots, "rev-parse", "--short=8", "HEAD")} (blob `,
    );
    expect(
      copyProblem(reply, NodeFS.readFileSync(NodePath.join(dots, HOOKS, "reply.ts"))),
    ).toBeNull();
    expect(NodeFS.readFileSync(NodePath.join(repo, COPIES, "judge.ts")).equals(judge)).toBe(true);
  });

  it("leaves copies of unchanged sources untouched, even after unrelated commits", () => {
    const { dots, repo } = fixture();
    NodeFS.writeFileSync(NodePath.join(dots, "other"), "x\n");
    git(dots, "add", "other");
    git(dots, "commit", "-qm", "unrelated");
    const before = copies(repo);
    const r = run(repo, dots);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
    expect(copies(repo)).toEqual(before);
  });

  it.each([
    ["a missing folder", (dots: string) => NodePath.join(dots, "absent"), /is not a directory/],
    [
      "a folder that is no git checkout",
      (dots: string) => {
        const plain = NodePath.join(NodePath.dirname(dots), "plain");
        NodeFS.mkdirSync(NodePath.join(plain, HOOKS), { recursive: true });
        return plain;
      },
      /is not a git checkout/,
    ],
    [
      "one source missing",
      (dots: string) => {
        // reply.ts first: a command that wrote each copy as it went would have written it already.
        commitSource(dots, "reply", "export const reply = 2\n");
        NodeFS.rmSync(NodePath.join(dots, HOOKS, "judge.ts"));
        git(dots, "commit", "-qam", "drop judge");
        return dots;
      },
      /judge\.ts does not exist/,
    ],
    [
      "an uncommitted source",
      (dots: string) => {
        NodeFS.writeFileSync(NodePath.join(dots, HOOKS, "judge.ts"), "export const judge = 3\n");
        return dots;
      },
      /uncommitted changes/,
    ],
    [
      "a checkout behind the copies",
      (dots: string) => {
        git(dots, "checkout", "-q", "--orphan", "older");
        git(dots, "commit", "-qm", "older");
        return dots;
      },
      /does not contain .*pull it first/,
    ],
  ])("refuses %s, and writes nothing", (_, dotsFor, message) => {
    const { dots, repo } = fixture();
    const target = dotsFor(dots);
    const before = copies(repo);
    const r = run(repo, target);
    expect(r.status).not.toBe(0);
    expect(copies(repo)).toEqual(before);
    expect(r.stderr).toMatch(message);
  });
});
