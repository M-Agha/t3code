// Fork-only (FORK.md, "The use counter"): how often the owner uses what leaves no other trace. Counts
// by day, device and feature in one local file; nothing is sent anywhere.
import { FORK_USES, type ForkUses } from "@t3tools/contracts/phoneAlerts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

export const FORK_USE_FILE = "fork-use.json";

/** More than a hand can do between two messages: a broken client, not a use. */
const MOST_AT_ONCE = 1_000;

const Counts = Schema.Record(Schema.String, Schema.Int.check(Schema.isGreaterThan(0)));
/** By day (UTC), then device, then feature. */
const UseFile = Schema.Record(
  Schema.String,
  Schema.Struct({ phone: Schema.optional(Counts), desktop: Schema.optional(Counts) }),
);
const UseFileJson = Schema.fromJsonString(UseFile);
const decodeUseFile = Schema.decodeUnknownEffect(UseFileJson);
const encodeUseFile = Schema.encodeEffect(UseFileJson);

const KNOWN: ReadonlySet<string> = new Set(FORK_USES);

/** Adds uses to the file; what goes wrong is logged and never reaches the caller. */
export type AddUses = (uses: ForkUses) => Effect.Effect<void>;

export const make = Effect.fn("forkUse.make")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { logsDir } = yield* ServerConfig.ServerConfig;
  const filePath = path.join(logsDir, FORK_USE_FILE);
  // Read, add and write as one: two messages at once would each write its own sum over the other's.
  const lock = yield* Semaphore.make(1);

  const read = Effect.gen(function* () {
    if (!(yield* fs.exists(filePath))) return {};
    const text = yield* fs.readFileString(filePath);
    return yield* decodeUseFile(text).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          const aside = path.join(
            logsDir,
            `fork-use.broken-${yield* Clock.currentTimeMillis}.json`,
          );
          // Should this fail, so does the add: the unreadable counts are never written over.
          yield* fs.rename(filePath, aside);
          yield* Effect.logWarning("The use counter's file could not be read and was moved aside", {
            aside,
            error: error.message,
          });
          return {};
        }),
      ),
    );
  });

  const add: AddUses = ({ touch, counts }) => {
    const good = counts.filter(
      ({ feature, count }) =>
        KNOWN.has(feature) && Number.isInteger(count) && count > 0 && count <= MOST_AT_ONCE,
    );
    if (good.length === 0) return Effect.void;
    return Effect.gen(function* () {
      const file: typeof UseFile.Type = yield* read;
      const day = DateTime.formatIsoDateUtc(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
      const device = touch ? "phone" : "desktop";
      const sums: Record<string, number> = { ...file[day]?.[device] };
      for (const { feature, count } of good) sums[feature] = (sums[feature] ?? 0) + count;
      const next = { ...file, [day]: { ...file[day], [device]: sums } };
      yield* writeFileStringAtomically({
        filePath,
        contents: `${yield* encodeUseFile(next)}\n`,
      });
    }).pipe(
      lock.withPermit,
      // A phone sends its last counts as it goes; its lost connection must not drop them.
      Effect.uninterruptible,
      Effect.catchCause((cause) =>
        Effect.logWarning("Counting uses failed", { cause: Cause.pretty(cause) }),
      ),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
  };
  return add;
});
