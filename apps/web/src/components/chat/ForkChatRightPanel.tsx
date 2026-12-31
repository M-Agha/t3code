// Fork (Tundra on the phone): upstream's right panel, which Back and a navigation close on a touch
// screen, as a sheet and maximized alike. FORK.md, "Back closes an open sheet".
import {
  isWorkspaceAudioPreviewPath,
  isWorkspaceImagePreviewPath,
  isWorkspacePreviewEntryPath,
  isWorkspaceVideoPreviewPath,
} from "@t3tools/shared/filePreview";
import { useRouter } from "@tanstack/react-router";
import { type ComponentProps, memo, useEffect, useEffectEvent, useState } from "react";

import { isSheetStep, useBackClosesSheet } from "../../hooks/useBackClosesSheet";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useRightPanelSheetLayout } from "../../hooks/useRightPanelSheetLayout";
import type { RightPanelSurface } from "../../rightPanelStore";
import { afterFrame, glideBack, glideByPress, useSheetOut } from "../ui/swipe-open";
import { ChatRightPanel } from "./ChatRightPanel";

export { useForkPanelPresence } from "./useForkPanelPresence";

/**
 * What may be made while the panel is closed, by the tab that would show: the tabs that only draw.
 * Every other one starts work by being there (a terminal, a side chat, a frame that loads its page
 * even hidden), so those are made once the panel is open, and go when it has closed.
 */
const MADE_AHEAD: ReadonlySet<string> = new Set(["decisions", "parked", "artifacts", "files"]);
/**
 * A file, by its kind: text and pictures only draw. Sound and film play, a page or a document runs in
 * a frame, and a hidden panel stops none of them; a message's attachment may be any of those.
 */
const justDraws = ({ relativePath: path, attachment }: FileSurface) =>
  attachment === undefined &&
  !isWorkspaceVideoPreviewPath(path) &&
  !isWorkspaceAudioPreviewPath(path) &&
  (isWorkspaceImagePreviewPath(path) || !isWorkspacePreviewEntryPath(path));
type FileSurface = Extract<RightPanelSurface, { kind: "file" }>;
const isMadeAhead = (surface: RightPanelSurface) =>
  surface.kind === "file" ? justDraws(surface) : MADE_AHEAD.has(surface.kind);

export const ForkChatRightPanel = (props: ComponentProps<typeof ChatRightPanel>) => {
  // Where the panel is a sheet, or drawn inline because it is maximized: it covers the chat either way,
  // and the hooks stay as it changes shape, so its step in the history does too.
  const coversChat = useRightPanelSheetLayout();
  // A closed panel is still drawn while it slides out: its step goes at once.
  const open = props.open === true && coversChat;
  // Its sheet asks, having refused what it refuses (RightPanelSheet.tsx), and so does Back: the glide
  // first, and the chat's own close, which renders the whole chat, a frame behind it.
  const [asked, setAsked] = useState(0);
  const closeSheet = () => {
    // No sheet (the panel beside the chat, or maximized): nothing is there to glide.
    if (!glideByPress("right", false)) return props.onCloseSheet();
    afterFrame(() => {
      props.onCloseSheet();
      setAsked((times) => times + 1);
    });
  };
  // Rendered with the chat's answer or after it. Kept open (no thread to close it for), the sheet is
  // out of sight by now, and only this brings it back.
  const answered = useEffectEvent(() => {
    if (props.open === true) glideBack("right");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the browser's own animation once the chat has answered, which has no event
  useEffect(() => {
    if (asked > 0) answered();
  }, [asked]);
  useBackClosesSheet(open, closeSheet, "right");
  useCloseOnNavigation(open, props.onCloseSheet);
  const showing = props.surfaces.find(({ id }) => id === props.activeSurfaceId);
  // Where the closed panel is kept ahead (`useForkPanelPresence`): a sheet a finger can pull. A
  // desktop's closing panel is upstream's, and keeps what it shows while it slides away.
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  // Closed, and out of sight: a sheet a button sent out shows what it held until it is gone.
  const isOut = useSheetOut("right");
  const isAway = props.sheet && coarsePointer && props.open !== true && !isOut;
  const isMade = !isAway || !showing || isMadeAhead(showing);
  return (
    <HeldPanel {...props} onCloseSheet={closeSheet} rests={isAway} isMade={isMade}>
      {isMade ? props.children : null}
    </HeldPanel>
  );
};
/** What decides the look of a closed panel made ahead. Not its handlers: nothing in it is pressed. */
const SHOWN_BY = [
  "threadRef",
  "sheet",
  "maximized",
  "surfaces",
  "selectionScope",
  "environmentId",
  "activeSurfaceId",
  "pendingSurfaceIds",
  "terminalLabelsById",
  "workspaceLayoutElement",
  "widthStorageKey",
] as const satisfies ReadonlyArray<keyof ComponentProps<typeof ChatRightPanel>>;

/**
 * On a touch screen a navigation closes the panel over the chat; another sheet's own step is none. A
 * jump that stays on the page closes it by itself (`makeRoomForChat`).
 */
const useCloseOnNavigation = (open: boolean, close: () => void) => {
  const router = useRouter();
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const onNavigation = useEffectEvent(close);
  const active = open && coarsePointer;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the router's history while the panel covers the chat, to close it on a navigation
  useEffect(() => {
    if (!active) return;
    return router.history.subscribe(({ location, action }) => {
      if (action.type !== "PUSH" && action.type !== "REPLACE") return;
      if (!isSheetStep(location.state)) onNavigation();
    });
  }, [active, router]);
};

/**
 * A closed panel takes no part in what the chat does. The chat renders at every
 * key, with handlers made anew, and would render the closed sheet's shell with it; so while it rests
 * closed the panel is left as it was, until what it would show changes.
 */
const HeldPanel = memo(
  ({
    rests: _rests,
    isMade: _isMade,
    ...props
  }: ComponentProps<typeof ChatRightPanel> & { rests: boolean; isMade: boolean }) => (
    <ChatRightPanel {...props} />
  ),
  (was, next) =>
    was.rests &&
    next.rests &&
    was.isMade === next.isMade &&
    SHOWN_BY.every((name) => isSame(was[name], next[name])),
);
/** The same thing, or one made anew of the same parts: the chat builds some of these at every render. */
const isSame = (was: unknown, next: unknown): boolean => {
  if (Object.is(was, next)) return true;
  if (typeof was !== "object" || typeof next !== "object" || was === null || next === null) {
    return false;
  }
  const [before, now] = [partsOf(was), partsOf(next)];
  return before.length === now.length && before.every((part, at) => Object.is(part, now[at]));
};
// The terminals' names are a Map and the files still loading a Set: neither has keys of its own.
const partsOf = (thing: object): ReadonlyArray<unknown> =>
  (thing instanceof Map || thing instanceof Set ? [...thing] : Object.entries(thing)).flat();
