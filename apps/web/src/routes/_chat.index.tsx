import { workspaceAreaProps } from "../lib/workspaceFocus";
import { readNewThreadProjectRef } from "../lib/newThreadProject";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { deadlineAfter } from "@t3tools/client-runtime/clock";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { createFileRoute, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "../env";
import { NoProjectsHero } from "../components/NoProjectsHero";
import { Button } from "../components/ui/button";
import { HostedEmptyState } from "../components/HostedEmptyState";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { pickHomeProject } from "../homeDraft";
import { endLaunch, launchesToCatchUp, pendingLaunchThread } from "../lastShownThread";
import { buildThreadRouteParams } from "../threadRoutes";
import { isLiveSheetStep } from "../hooks/useBackClosesSheet";
import { useDeadlinePassed } from "../hooks/useDeadline";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import {
  readProject,
  useAllEnvironmentShellsBootstrapped,
  useProjects,
  useVisibleThreadShells,
} from "../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironment,
} from "../state/environments";
import {
  expectsPrimaryEnvironment,
  useEnvironmentCatalogComplete,
  useEnvironmentShellHasSnapshot,
} from "../state/shell";

const PRIMARY_STARTUP_TIMEOUT_MS = 5_000;

function ChatIndexRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { environments, isReady } = useEnvironments();
  // Fork (Tundra on the phone): an installed app's launch opens the thread it last showed. One
  // start-up bound for the launch and the draft landing after it.
  const [launchThread, setLaunchThread] = useState(pendingLaunchThread);
  const [startupDeadline] = useState(() => deadlineAfter(PRIMARY_STARTUP_TIMEOUT_MS));

  if (authGateState.status === "hosted-static") {
    if (!isReady) return null;
    if (environments.length === 0) return <HostedEmptyState />;
  }

  return launchThread === null ? (
    <IndexDraftLanding deadline={startupDeadline} />
  ) : (
    <LaunchToThread
      threadRef={launchThread}
      deadline={startupDeadline}
      onDraft={() => setLaunchThread(null)}
    />
  );
}

/**
 * Opens the launch's thread once its Mac is known, after any sheet on top closes; a Mac absent from
 * a complete catalog, or unknown at the bound, opens the draft. Leaving / ends the launch (onLeave).
 * FORK.md, "Launch reopens the last thread".
 */
function LaunchToThread(props: {
  readonly threadRef: ScopedThreadRef;
  readonly deadline: number;
  readonly onDraft: () => void;
}) {
  const navigate = useNavigate();
  const router = useRouter();
  const { presentationById } = useEnvironments();
  const catalogComplete = useEnvironmentCatalogComplete();
  // A live step only: a leftover at the first entry can never be stepped off, and would wait forever.
  const onSheetStep = useLocation({ select: (location) => isLiveSheetStep(location.state) });
  const timedOut = useDeadlinePassed(props.deadline);
  const outcome = presentationById.has(props.threadRef.environmentId)
    ? "thread"
    : catalogComplete || timedOut
      ? "draft"
      : "wait";
  const act = useEffectEvent(() => {
    endLaunch();
    if (outcome === "draft") return props.onDraft();
    if (router.state.location.pathname !== "/") return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(props.threadRef),
      replace: true,
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- navigates the router to the launch's thread, or hands the page to the draft, once the catalog decides
  useEffect(() => {
    if (outcome === "thread" && onSheetStep) return;
    if (outcome !== "wait") act();
  }, [outcome, onSheetStep]);
  return null;
}

function IndexDraftLanding({ deadline }: { readonly deadline: number }) {
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const primary = usePrimaryEnvironment();
  const primaryHasSnapshot = useEnvironmentShellHasSnapshot(primary?.environmentId ?? null);
  const connected = useConnectedEnvironmentIds();
  const handleNewThread = useNewThreadHandler();
  const navigate = useNavigate();
  const router = useRouter();
  // Read at effect time; this page can stay mounted while the router is already navigating away.
  const isStillOnIndex = useEffectEvent(() => router.state.location.pathname === "/");
  const startedAttemptRef = useRef<number | null>(null);
  const [startState, setStartState] = useState({ failed: false, retryRequest: 0 });

  // A linked machine's cache can beat primary discovery. Bound the wait in case
  // discovery fails before the primary even has a connection state. Fork (Tundra on the phone):
  // the bound starts with the page, shared with a launch that waited first.
  const phase = primary?.connection.phase ?? "available";
  const starting = phase === "available" || phase === "connecting";
  const waitingForPrimary =
    !bootstrapped &&
    !primaryHasSnapshot &&
    (starting || phase === "connected") &&
    expectsPrimaryEnvironment();
  const timedOut = useDeadlinePassed(waitingForPrimary ? deadline : null);

  const homeProject = pickHomeProject({
    projects,
    threads,
    connectedEnvironmentIds: connected,
    primary,
  });
  const mostRecentProject = waitingForPrimary && !timedOut ? null : homeProject;
  const attempt = startState.retryRequest;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts a draft thread in the most recent project and navigates to it while still on the index
  useEffect(() => {
    // Starting a draft after the user has left would replace the page they picked.
    if (mostRecentProject === null || startedAttemptRef.current === attempt || !isStillOnIndex()) {
      return;
    }
    const projectRef = scopeProjectRef(mostRecentProject.environmentId, mostRecentProject.id);
    if (readProject(projectRef) === null) {
      return;
    }
    startedAttemptRef.current = attempt;
    // Fork (Catch up): only a page load that starts at / shows the page; later visits open a draft.
    if (launchesToCatchUp()) {
      endLaunch();
      void navigate({ to: "/catch-up", replace: true });
      return;
    }
    void handleNewThread(readNewThreadProjectRef(projectRef), { replace: true })
      .then((opened) => {
        if (opened === null) {
          setStartState((state) => ({ ...state, retryRequest: state.retryRequest + 1 }));
        }
      })
      .catch(() => {
        setStartState((state) => ({ ...state, failed: true }));
      });
  }, [attempt, handleNewThread, mostRecentProject, navigate]);

  if (mostRecentProject !== null) {
    return startState.failed ? (
      <DraftStartError
        onRetry={() => {
          setStartState((state) => ({
            failed: false,
            retryRequest: state.retryRequest + 1,
          }));
        }}
      />
    ) : null;
  }
  // A pending environment cannot prove the workspace is empty.
  return bootstrapped ? <NoProjectsHero /> : null;
}

function DraftStartError({ onRetry }: { readonly onRetry: () => void }) {
  const gt = useGT();
  const contentArea = workspaceAreaProps("home", 1, gt({ context: "the home screen" })`Home`);
  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <Empty className="flex-1">
        <EmptyHeader className="max-w-md">
          <EmptyTitle>
            <T>Couldn’t start a new thread</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>The project is still available. Try opening the draft again.</T>
          </EmptyDescription>
          <div className="mt-5 flex justify-center">
            <Button size="sm" onClick={onRetry}>
              <RefreshIcon size="md" />
              <T>Try again</T>
            </Button>
          </div>
        </EmptyHeader>
      </Empty>
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/")({
  component: ChatIndexRouteView,
  // Fork (Tundra on the phone): leaving / ends a launch still waiting for its Mac.
  onLeave: endLaunch,
});
