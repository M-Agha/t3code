// The claim between the Macs, as the nights hold it: one ref on origin, in the words that the daily
// workflow reads (FORK.md, "The claim between machines"), and moved only by a push that is leased on what
// was read. `unproven` names what a night pushed to fork/main and this Mac does not run yet, so that the
// other Mac does not offer to build it.
import { git, now, PUSH } from "./nights.ts";

const CLAIM_REF = "refs/fork/upgrade-claim";
/** The daily workflow's CLAIM_LIVE_MS: an older claim is of an upgrade that stopped. */
const LIVE = 20 * 3600;
/** After this long a build that nobody could prove holds the other Mac back no more. */
const UNPROVEN = 7 * 24 * 3600;

interface Claim {
  readonly sha: string;
  readonly at: number;
  readonly base: string;
  readonly target: string;
  readonly role: string;
  readonly run: string;
  /** The commit, and when it was pushed, as the line has them; empty without one. */
  readonly unproven: string;
}
/** An upgrade of a night. */
export interface Upgrade {
  readonly run: string;
  readonly base: string;
  readonly target: string;
  readonly start: string;
}

/** Origin's claim as it is now; null without one. */
const readClaim = (): Claim | null => {
  git("fetch", "--quiet", "--prune", "origin", "+refs/fork/*:refs/fork/*");
  const format = "sha: %(objectname)%0aat: %(committerdate:unix)%0a%(contents)";
  const text = git("for-each-ref", `--format=${format}`, CLAIM_REF);
  // The first match: the two lines that the format puts first, then the message's.
  const field = (name: string) => new RegExp(`^${name}: (.*)$`, "m").exec(text)?.[1] ?? "";
  return text === ""
    ? null
    : {
        sha: field("sha"),
        at: Number(field("at")),
        base: field("base"),
        target: field("target"),
        role: field("role"),
        run: field("run"),
        unproven: field("unproven"),
      };
};
/** Puts these lines in the place of the claim that was read; none: the claim goes. */
const move = (lines: ReadonlyArray<string>, was: Claim | null): void => {
  const message = ["upgrade-claim", "", ...lines].join("\n");
  const commit =
    lines.length === 0
      ? ""
      : git("commit-tree", git("hash-object", "-w", "-t", "tree", "/dev/null"), "-m", message);
  git(
    ...PUSH,
    `--force-with-lease=${CLAIM_REF}:${was?.sha ?? ""}`,
    "origin",
    `${commit}:${CLAIM_REF}`,
  );
};
const linesOf = ({ run, base, target, start }: Upgrade, unproven: string): string[] => [
  `base: ${base}`,
  `fork-main: ${start}`,
  `target: ${target}`,
  "role: upgrader",
  `run: ${run}`,
  ...(unproven === "" ? [] : [`unproven: ${unproven}`]),
];

/** Claims the upgrade. Gives back who holds it instead, or null. `ours`: the runs of this Mac's nights. */
export const takeClaim = (upgrade: Upgrade, ours: ReadonlyArray<string>): string | null => {
  const claim = readClaim();
  if (claim?.run === upgrade.run) return null;
  if (
    claim !== null &&
    !ours.includes(claim.run) &&
    [claim.base, claim.target].includes(upgrade.base) &&
    now() - claim.at < LIVE
  )
    return `${claim.role === "installer" ? "the other Mac" : "a run by hand on this Mac"} is upgrading to ${claim.target} (run ${claim.run})`;
  move(linesOf(upgrade, claim?.unproven ?? ""), claim);
  return null;
};
/** Says on origin that fork/main is about to hold `commit`, which nothing runs yet; false: the claim is not ours any more. */
export const markUnproven = (upgrade: Upgrade, commit: string): boolean => {
  const claim = readClaim();
  if (claim?.run !== upgrade.run) return false;
  move(linesOf(upgrade, `${commit} ${now()}`), claim);
  return true;
};
/** Ends the claim of a night that is over; what is not proved yet stays named, for a week. */
export const releaseClaim = (
  ours: ReadonlyArray<string>,
  isProved: (commit: string) => boolean,
): void => {
  const claim = readClaim();
  if (claim === null || !ours.includes(claim.run)) return;
  const [commit = "", at] = claim.unproven.split(" ");
  if (commit === "" || now() - Number(at) >= UNPROVEN || isProved(commit)) move([], claim);
  else if (claim.base !== "") move([`run: ${claim.run}`, `unproven: ${claim.unproven}`], claim);
};
