import { Persistence } from "@t3tools/client-runtime/platform";
import { EnvironmentQueryStore } from "@t3tools/client-runtime/state/query-persistence";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { TestClock } from "effect/testing";

import * as ConnectionStorage from "./storage";

/** Rewrites a saved shell row the way another app build sharing this profile would. */
const rewriteStoredShell = (key: string, rewrite: (stored: Record<string, unknown>) => object) =>
  Effect.promise(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("t3code:connection-runtime");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const store = open.result.transaction("shell", "readwrite").objectStore("shell");
          const read = store.get(key);
          read.onsuccess = () => {
            // A missing row would throw inside this callback and time the test out silently.
            if (typeof read.result !== "string")
              return reject(new Error(`no cached shell at ${key}`));
            const write = store.put(JSON.stringify(rewrite(JSON.parse(read.result))), key);
            write.onsuccess = () => {
              open.result.close();
              resolve();
            };
            write.onerror = () => reject(write.error);
          };
          read.onerror = () => reject(read.error);
        };
      }),
  );

describe("IndexedDB shell cache", () => {
  it.effect("resumes only from rows this app version saved", () =>
    Effect.gen(function* () {
      const store = yield* Persistence.EnvironmentCacheStore;
      const environmentId = EnvironmentId.make("shell-writer");
      const snapshot = {
        schemaVersion: 1,
        snapshotSequence: 7,
        projects: [],
        threads: [],
        archivedThreads: [],
      };
      const origin = {
        serverVersion: "1.0.0",
        databaseMigration: 1,
        omitIdleSubagents: true,
        omitOlderSettled: true,
        snapshotAt: 1,
      };
      const loadedOrigin = store
        .loadShell(environmentId)
        .pipe(Effect.map(Option.map((loaded) => loaded.origin)));

      yield* store.saveShell(environmentId, snapshot, origin);
      expect(yield* loadedOrigin).toEqual(Option.some(origin));

      yield* rewriteStoredShell(environmentId, (stored) => ({
        ...stored,
        writer: "another-build",
      }));
      expect(yield* loadedOrigin).toEqual(Option.some(undefined));

      // An app version from before the writer was recorded saves none.
      yield* rewriteStoredShell(environmentId, ({ writer: _writer, ...stored }) => stored);
      expect(yield* loadedOrigin).toEqual(Option.some(undefined));
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );
});

describe("IndexedDB query cache", () => {
  it.effect("round trips per environment and clears with the environment", () =>
    Effect.gen(function* () {
      const store = (yield* EnvironmentQueryStore)!;
      const first = EnvironmentId.make("query-first");
      yield* store.save(first, "pr", "cached");
      expect(yield* store.load(first, "pr")).toEqual(Option.some("cached"));
      expect(yield* store.load(EnvironmentId.make("query-second"), "pr")).toEqual(Option.none());
      yield* (yield* Persistence.EnvironmentCacheStore).clear(first);
      expect(yield* store.load(first, "pr")).toEqual(Option.none());
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );

  it.effect("two tabs' bursts of saves end within 256 rows and 32 MiB", () =>
    Effect.gen(function* () {
      const openTab = Layer.build(Layer.fresh(ConnectionStorage.layer)).pipe(
        Effect.map((context) => Context.get(context, EnvironmentQueryStore)!),
      );
      const tabs = [yield* openTab, yield* openTab];
      const environmentId = EnvironmentId.make("query-bounded");
      const saveAll = (keys: ReadonlyArray<string>, payload: (key: string) => string) =>
        Effect.forEach(keys, (key, index) =>
          tabs[index % 2]!.save(environmentId, key, payload(key)).pipe(
            Effect.andThen(TestClock.adjust("1 millis")),
          ),
        );
      const loadAll = (keys: ReadonlyArray<string>) =>
        Effect.forEach(keys, (key) => tabs[0]!.load(environmentId, key)).pipe(
          Effect.map((loaded) => loaded.filter(Option.isSome).map((stored) => stored.value)),
        );

      const rows = Array.from({ length: 300 }, (_, index) => `row-${index}`);
      yield* saveAll(rows, (key) => key);
      const keptRows = yield* loadAll(rows);
      expect(keptRows.length).toBeLessThanOrEqual(256);
      expect(keptRows).not.toContain("row-0");
      expect(keptRows).toContain("row-299");

      const answer = "x".repeat(4 * 1024 * 1024);
      const large = Array.from({ length: 9 }, (_, index) => `large-${index}`);
      yield* saveAll(large, () => answer);
      const keptBytes = (yield* loadAll([...rows, ...large])).reduce(
        (total, payload) => total + payload.length,
        0,
      );
      expect(keptBytes).toBeLessThanOrEqual(32 * 1024 * 1024);
      expect(yield* tabs[1]!.load(environmentId, "large-8")).toEqual(Option.some(answer));
    }),
  );

  it.effect("drops the older copy when an answer grows too large to keep", () =>
    Effect.gen(function* () {
      const store = (yield* EnvironmentQueryStore)!;
      const environmentId = EnvironmentId.make("query-oversize");
      yield* store.save(environmentId, "diff", "small");
      yield* store.save(environmentId, "diff", "x".repeat(4 * 1024 * 1024 + 1));
      expect(yield* store.load(environmentId, "diff")).toEqual(Option.none());
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );
});
