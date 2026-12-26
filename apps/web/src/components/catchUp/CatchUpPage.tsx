/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English copy: upstream's translation catalogs have no entries for it, so wrapping it would change nothing on screen. FORK.md, "Translation". */
import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { quietThreadShellList } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { CatchUpSetMarkInput, CatchUpSnapshot } from "@t3tools/contracts/catchUp";
import * as Atom from "effect/reactivity/Atom";
import { mSource, useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { isElectron } from "../../env";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useHiddenThreadKeys } from "../../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironmentConnected,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { useEnvironmentQuery, useEnvironmentQueryData } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentShellHasSnapshot } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { useWorkflowEnvironmentIds } from "../workflows/useWorkflowEnvironmentIds";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { ago, pageNotice, readCatchUp } from "./catchUp.logic";
import { useCatchUpPress } from "./catchUpPress";
import { CatchUpView } from "./CatchUpView";
import { UNDO_MS } from "./pressedActions";

const threadsAtom = quietThreadShellList(environmentThreadShells.visibleThreadShellsAtom);

const MINUTE_MS = 60_000;
const sameTimes = (left: ReadonlyMap<string, number>, right: ReadonlyMap<string, number>) =>
  left.size === right.size && [...left].every(([id, at]) => right.get(id) === at);

/**
 * When each running thread last changed, to the minute: the quiet list above holds that time back,
 * and a value that moves once a minute keeps streaming text from redrawing the page.
 */
const movedAtAtom = Atom.map(
  environmentThreadShells.visibleThreadShellsAtom,
  (threads): ReadonlyMap<string, number> =>
    new Map(
      threads.flatMap((thread) =>
        threadRuntimeIsActive(thread.runtime)
          ? [[thread.id, Math.floor(Date.parse(thread.updatedAt) / MINUTE_MS) * MINUTE_MS] as const]
          : [],
      ),
    ),
).pipe(Atom.withEquality(sameTimes));

const SINCE_WORDS = { mark: "since", gap: "since your last break,", day: "in the last day, since" };

function Since(props: { readonly since: CatchUpSnapshot["since"]; readonly nowMs: number }) {
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { at, from } = props.since;
  return (
    <p className="min-w-0 truncate text-sm text-muted-foreground">
      {/* A phone's header has room for the time alone. */}
      <span className="max-sm:sr-only">{SINCE_WORDS[from]} </span>
      <time dateTime={at} className="text-foreground">
        {formatDayAwareTimestamp(at, timestampFormat, props.nowMs, undefined, m)}
      </time>{" "}
      ({ago(at, props.nowMs)})
    </p>
  );
}

/**
 * "I've seen this" marks the moment the page was read, not the press: what came between stays. Its
 * Undo puts the old mark back, unless another device has moved it since.
 */
function SeenButton(props: {
  readonly environmentId: EnvironmentId;
  readonly snapshot: CatchUpSnapshot;
}) {
  const gt = useGT();
  const { environmentId, snapshot } = props;
  const setMark = useAtomCommand(serverEnvironment.setCatchUpMark, { reportFailure: false });
  const canOperate = useAtomValue(serverEnvironment.setCatchUpMark.permissionAtom(environmentId));
  // The reading marked last. Until a newer one arrives a second press would only be refused.
  const [marked, setMarked] = useState<string | null>(null);
  const move = async (input: CatchUpSetMarkInput) => {
    const result = await setMark({ environmentId, input });
    if (result._tag === "Success") return true;
    toastManager.add({
      type: "error",
      title: "The mark did not move",
      description: thrownErrorMessage(squashAtomCommandFailure(result), mSource),
    });
    return false;
  };
  const press = async () => {
    const { mark, readAt, knownMerges } = snapshot;
    setMarked(readAt);
    const next = { seenAt: readAt, merges: knownMerges };
    if (!(await move({ mark: next, expected: mark?.seenAt ?? null }))) {
      setMarked(null);
      return;
    }
    const undo = () => {
      toastManager.close(toastId);
      void move({ mark, expected: readAt });
    };
    // No `type`: the info icon is a fixed blue no theme sets (FORK.md, Colours).
    const toastId = toastManager.add({
      title: "Marked as seen",
      description: "The next look starts from here.",
      timeout: UNDO_MS,
      actionProps: { children: gt`Undo`, onClick: undo },
    });
  };
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={!canOperate || marked === snapshot.readAt}
      onClick={() => void press()}
    >
      I’ve seen this
    </Button>
  );
}

/** What needs the owner, what finished and what runs, on one screen. FORK.md, "The catch-up page". */
export function CatchUpPage() {
  const { environments } = useEnvironments();
  const primaryId = usePrimaryEnvironmentId();
  const connectedIds = useConnectedEnvironmentIds();
  // The Mac that serves the app; the hosted app has none, so its first connected machine.
  const environmentId = primaryId ?? connectedIds[0] ?? null;
  const loaded = useEnvironmentShellHasSnapshot(environmentId);
  const threads = useAtomValue(threadsAtom);
  const movedAt = useAtomValue(movedAtAtom);
  const hidden = useHiddenThreadKeys();
  const hasWorkflows = useWorkflowEnvironmentIds().some((id) => id === environmentId);
  const workflows = useEnvironmentQueryData(
    environmentId !== null && hasWorkflows
      ? serverEnvironment.workflowsLive({ environmentId, input: {} })
      : null,
  );
  const connected = useEnvironmentConnected(environmentId);
  const press = useCatchUpPress(environmentId);
  const canOperate = useAtomValue(serverEnvironment.setCatchUpMark.permissionAtom(environmentId));
  const server = useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.catchUpLive({ environmentId, input: {} }),
  );
  const snapshot = server.data?.snapshot ?? null;
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const notice = pageNotice({
    connected,
    error: server.error,
    behind: server.data?.behind ?? false,
    readAt:
      snapshot === null
        ? null
        : formatDayAwareTimestamp(snapshot.readAt, timestampFormat, undefined, undefined, m),
  });
  // Counts without the server's part would be wrong, so the page waits for it, or says it is missing.
  const ready = environmentId !== null && loaded && (snapshot !== null || notice !== null);
  // The tick is a minute long without its zone; it is UTC.
  const nowMs = Date.parse(`${useNowMinute()}Z`) + MINUTE_MS;
  const heading = useRef<HTMLHeadingElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the browser's focus to the page's heading when it opens, so its panels are what a keyboard or screen reader meets next
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  return (
    <SidebarInset
      {...workspaceAreaProps("catch-up", 1, "Catch up")}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron}>
        <h1 ref={heading} tabIndex={-1} className="shrink-0 text-sm font-medium outline-hidden">
          Catch up
        </h1>
        {environmentId === null || snapshot === null ? null : (
          <>
            <Since since={snapshot.since} nowMs={nowMs} />
            <div className="ms-auto shrink-0">
              <SeenButton environmentId={environmentId} snapshot={snapshot} />
            </div>
          </>
        )}
      </WorkspacePageHeader>
      {!ready ? (
        <p role="status" className="p-6 text-sm text-muted-foreground">
          Reading your threads…
        </p>
      ) : (
        <CatchUpView
          environmentId={environmentId}
          nowMs={nowMs}
          model={readCatchUp({
            threads: threads.filter((thread) => thread.environmentId === environmentId),
            hiddenCount: hidden.size,
            movedAt,
            workflows,
            server: snapshot,
            nowMs,
          })}
          notice={notice}
          press={canOperate ? press : null}
          otherMachines={environments
            .filter((environment) => environment.environmentId !== environmentId)
            .map((environment) => environment.label)}
        />
      )}
    </SidebarInset>
  );
}
