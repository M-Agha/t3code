// Fork (Tundra on the phone): upstream's presence of the right panel, which on a phone is also there
// while closed, so that a finger's swipe finds it made. FORK.md, "A swipe opens a sheet".
import { useEffect, useState } from "react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useRightPanelSheetLayout } from "../../hooks/useRightPanelSheetLayout";
import { usePanelPresence } from "../../panelAnimations";

/** A thread's own opening comes first: the closed panel is made this long after, and then when idle. */
const AT_REST_MS = 1000;

/**
 * As `usePanelPresence`, and where the panel is a sheet a finger can pull, present while closed too,
 * with the state it would open with: once the thread shown has been there for a moment and the
 * browser has nothing to do. Closed, the sheet draws none of it (swipe-sheet.tsx, `restsClosed`).
 */
export const useForkPanelPresence = <T extends { readonly maximized?: boolean | undefined }>(
  open: boolean,
  value: T | null,
  animated: boolean,
  scopeKey: string | null,
  durationMs: Parameters<typeof usePanelPresence>[4],
  /** `shown`: upstream's own answer, for whoever asks what is on screen and not what is made. */
): { present: boolean; value: T | null; shown: boolean } => {
  const presence = usePanelPresence(open, value, animated, scopeKey, durationMs);
  const isSheet = useRightPanelSheetLayout();
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const keeps = isSheet && coarsePointer && scopeKey !== null;
  const [atRest, setAtRest] = useState<string | null>(null);
  // Opened before that: it is made already, and stays for its glide out and the next swipe.
  if (keeps && open && atRest !== scopeKey) setAtRest(scopeKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits for the browser's idle time, which has no event
  useEffect(() => {
    if (!keeps) return;
    let idle: number | undefined;
    const timer = window.setTimeout(() => {
      // No Safari has `requestIdleCallback`: on an iPhone the wait alone decides.
      if (typeof window.requestIdleCallback !== "function") return setAtRest(scopeKey);
      idle = window.requestIdleCallback(() => setAtRest(scopeKey), { timeout: 2000 });
    }, AT_REST_MS);
    return () => {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, [keeps, scopeKey]);
  // A maximized panel is no sheet: it would be drawn over the chat.
  if (presence.present || !keeps || atRest !== scopeKey || value?.maximized === true)
    return { ...presence, shown: presence.present };
  return { present: true, value, shown: false };
};
