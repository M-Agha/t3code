/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English copy: upstream's translation catalogs have no entries for it, so wrapping it would change nothing on screen. FORK.md, "Translation". */
import { useAtomValue } from "@effect/atom-react";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { quietThreadShellList } from "@t3tools/client-runtime/state/threads";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useRef } from "react";

import { isElectron } from "../../env";
import { useNowMinute } from "../../hooks/useNowMinute";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useHiddenThreadKeys } from "../../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { useEnvironmentQueryData } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentShellHasSnapshot } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import { SidebarInset } from "../ui/sidebar";
import { useWorkflowEnvironmentIds } from "../workflows/useWorkflowEnvironmentIds";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { readCatchUp } from "./catchUp.logic";
import { CatchUpView } from "./CatchUpView";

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
  // The tick is a minute long without its zone; it is UTC.
  const nowMs = Date.parse(`${useNowMinute()}Z`) + MINUTE_MS;
  const area = useRef<HTMLElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the browser's focus to the page when it opens, so its headings are what a keyboard or screen reader meets next
  useEffect(() => {
    area.current?.focus({ preventScroll: true });
  }, []);

  return (
    <SidebarInset
      ref={area}
      {...workspaceAreaProps("catch-up", 1, "Catch up")}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron}>
        <h1 className="truncate text-sm font-medium">Catch up</h1>
      </WorkspacePageHeader>
      {environmentId === null || !loaded ? (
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
            nowMs,
          })}
          otherMachines={environments
            .filter((environment) => environment.environmentId !== environmentId)
            .map((environment) => environment.label)}
        />
      )}
    </SidebarInset>
  );
}
