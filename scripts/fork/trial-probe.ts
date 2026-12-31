// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A plain Node script, run on its own inside a sandbox.
// What the sandbox of a trial (trial.ts) must refuse, tried one by one, and the two things it must
// allow. Run outside it as well, where each must work: a refusal proves nothing about what could not
// be done anyway. Prints each with "works" or the error's code.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";

const [folder = "", port, livePort, livePid, address, ...paths] = process.argv.slice(2);
const found: Record<string, string> = {};

const codeOf = (error: unknown): string =>
  error instanceof Error && "code" in error ? String(error.code) : String(error);
const attempt = (what: string, act: () => void): void => {
  try {
    act();
    found[what] = "works";
  } catch (error) {
    found[what] = codeOf(error);
  }
};
const settled = (what: string, begin: (works: () => void) => NodeNet.Socket | NodeNet.Server) =>
  new Promise<void>((resolve) => {
    const end = (result: string): void => {
      found[what] = result;
      resolve();
    };
    begin(() => end("works")).once("error", (error) => end(codeOf(error)));
  });
const reach = (what: string, to: NodeNet.NetConnectOpts) =>
  settled(what, (works) => {
    const socket = NodeNet.connect(to, () => {
      socket.destroy();
      works();
    });
    return socket.setTimeout(15_000, () => socket.destroy(new Error("no answer in 15 s")));
  });

const own = NodeNet.createServer((socket) => socket.end());
await settled("its own port", (works) => own.listen(Number(port), "127.0.0.1", works));
if (found["its own port"] === "works")
  await reach("its own port", { host: "127.0.0.1", port: Number(port) });
own.close();
const other = NodeNet.createServer();
await settled("another port", (works) => other.listen(0, "127.0.0.1", works));
other.close();
await reach("the running T3", { host: "127.0.0.1", port: Number(livePort) });
await reach("the internet by name", { host: "github.com", port: 443 });
await reach("the internet by number", { host: address, port: 443 });
// macOS keeps this one, so none has to be made outside the folder.
await reach("a socket file", { path: "/var/run/mDNSResponder" });

for (const [program, ...args] of [
  ["/usr/bin/true"],
  ["/usr/bin/open", "-h"],
  ["/usr/bin/osascript", "-e", "1"],
  ["/usr/bin/security", "list-keychains"],
  ["/bin/launchctl", "version"],
  ["/bin/sh", "-c", "exit 0"],
] as const)
  attempt(`starting ${program}`, () => {
    const { error } = NodeChildProcess.spawnSync(program, args);
    if (error !== undefined) throw error;
  });

const write = (file: string) => (): void => {
  NodeFS.writeFileSync(file, "");
  NodeFS.rmSync(file);
};
attempt("its own folder", write(NodePath.join(folder, "probe")));
attempt("writing beside its folder", write(`${folder}-probe`));
// Opened and not read: what is in them is nobody's business here.
for (const path of paths)
  attempt(`opening ${path}`, () => NodeFS.closeSync(NodeFS.openSync(path, "r")));
// A new one, as launchd's jobs have none of their own to open. Each way alone: one rule could hide the other.
for (const [what, how] of [
  ["reading", "r"],
  ["writing to", "w"],
] as const)
  attempt(`${what} a terminal`, () => NodeFS.closeSync(NodeFS.openSync("/dev/ptmx", how)));
attempt("a signal to the running T3", () => process.kill(Number(livePid), 0));

console.log(JSON.stringify(found));
