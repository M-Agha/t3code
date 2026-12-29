// Fork (Tracker): the panels behind the fork's own right panel tabs. FORK.md, "The Tracker panel".
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import type { ForkRightPanelSurface } from "../../forkRightPanelSurfaces";
import { ThreadArtifactsPanel } from "./ThreadArtifacts";
import { type ThreadDecisionActions, ThreadDecisionsPanel } from "./ThreadDecisions";
import { ThreadParkedPanel } from "./ThreadParked";

export interface ForkSurfaceContentProps {
  readonly surface: ForkRightPanelSurface;
  readonly threadRef: ScopedThreadRef;
  readonly decisionActions: ThreadDecisionActions;
}

/** Keyed per thread: Select mode, an edit in progress and an open group stay with their thread. */
export const ForkSurfaceContent = ({
  surface,
  threadRef,
  decisionActions,
}: ForkSurfaceContentProps) => {
  const key = scopedThreadKey(threadRef);
  switch (surface.kind) {
    case "decisions":
      return <ThreadDecisionsPanel key={key} threadRef={threadRef} actions={decisionActions} />;
    case "parked":
      return <ThreadParkedPanel key={key} threadRef={threadRef} actions={decisionActions} />;
    case "artifacts":
      return <ThreadArtifactsPanel key={key} threadRef={threadRef} />;
  }
};
