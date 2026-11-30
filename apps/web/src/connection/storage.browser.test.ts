import { Persistence } from "@t3tools/client-runtime/platform";
import { EnvironmentQueryStore } from "@t3tools/client-runtime/state/query-persistence";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { makeThreadProjectionFixture } from "../test-fixtures";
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
});

describe("IndexedDB thread cache", () => {
  it.effect("a background save fills a missing copy and replaces only an older one", () =>
    Effect.gen(function* () {
      const cache = yield* Persistence.EnvironmentCacheStore;
      const environmentId = EnvironmentId.make("thread-background-save");
      const projection = makeThreadProjectionFixture();
      const sequenceAfter = (snapshotSequence: number, wanted = true) =>
        cache
          .saveThreadIfNewer(environmentId, { snapshotSequence, projection }, () => wanted)
          .pipe(
            Effect.andThen(cache.loadThread(environmentId, projection.thread.id)),
            Effect.map(Option.map((snapshot) => snapshot.snapshotSequence)),
          );
      expect(yield* sequenceAfter(11, false)).toEqual(Option.none());
      expect(yield* sequenceAfter(11)).toEqual(Option.some(11));
      yield* cache.saveThread(environmentId, { snapshotSequence: 12, projection });
      expect(yield* sequenceAfter(11)).toEqual(Option.some(12));
      expect(yield* sequenceAfter(13)).toEqual(Option.some(13));
      yield* cache.clear(environmentId);
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );

  it.effect("a background save replaces a copy from before the server's backup was restored", () =>
    Effect.gen(function* () {
      const cache = yield* Persistence.EnvironmentCacheStore;
      const environmentId = EnvironmentId.make("thread-restored-backup");
      const projection = makeThreadProjectionFixture();
      yield* cache.saveThread(environmentId, {
        snapshotSequence: 500,
        eventLogId: "log-before-restore",
        projection,
      });
      const restored = { snapshotSequence: 100, eventLogId: "log-restored", projection };
      yield* cache.saveThreadIfNewer(environmentId, restored, () => true);
      const saved = yield* cache.loadThread(environmentId, projection.thread.id);
      expect(Option.map(saved, (snapshot) => snapshot.snapshotSequence)).toEqual(Option.some(100));
      yield* cache.clear(environmentId);
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );
});
