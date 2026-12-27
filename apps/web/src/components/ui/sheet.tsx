import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import type { ComponentProps, CSSProperties } from "react";
import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import { ControlledOpenContext, renderRetainedPopup } from "~/components/ui/dialog";
import { PopupActionsProvider, renderWithCloseOnBack, usePopupActionsRef } from "./open-popups";
import { usePortalContainer } from "./portal-container";
import {
  SWIPE_BACKDROP_CLASS,
  SWIPE_INSTANT_BACKDROP_CLASS,
  SWIPE_INSTANT_POPUP_CLASS,
  SWIPE_POPUP_BASE_CLASS,
  SWIPE_POPUP_CLASS,
  swipeDurationStyle,
  SwipeSheetPopup,
  SwipeSheetRoot,
  SwipeSheetViewport,
  SwipeSideContext,
  type SwipeSide,
  useSheetSwipeSide,
  useSwipeSideOnTouch,
} from "./swipe-sheet";

function Sheet<Payload>({
  swipeToClose,
  ...props
}: Omit<SheetPrimitive.Root.Props<Payload>, "handle" | "onOpenChange"> & {
  onOpenChange?: ComponentProps<typeof SwipeSheetRoot>["onOpenChange"];
  /**
   * Fork (Tundra on the phone): on a touch screen, a swipe to this edge closes the sheet. The sheet
   * must be controlled (`open`), or it is not told of a swipe; its popup must be `keepMounted` and
   * takes no `render`: nothing keeps the content while it closes otherwise.
   */
  swipeToClose?: SwipeSide;
}) {
  const actionsRef = usePopupActionsRef(props.actionsRef);
  const swipeSide = useSwipeSideOnTouch(swipeToClose);
  return (
    <ControlledOpenContext value={props.open}>
      <PopupActionsProvider value={actionsRef}>
        {swipeSide ? (
          <SwipeSheetRoot {...props} side={swipeSide} actionsRef={actionsRef} />
        ) : (
          <SwipeSideContext value={null}>
            <SheetPrimitive.Root {...props} actionsRef={actionsRef} />
          </SwipeSideContext>
        )}
      </PopupActionsProvider>
    </ControlledOpenContext>
  );
}

function SheetPortal(props: SheetPrimitive.Portal.Props) {
  return <SheetPrimitive.Portal container={usePortalContainer()} {...props} />;
}

function SheetBackdrop({ className, ...props }: SheetPrimitive.Backdrop.Props) {
  const swipeSide = useSheetSwipeSide();
  return (
    <SheetPrimitive.Backdrop
      className={cn(
        "fixed inset-0 z-(--z-sheet) bg-background/60 backdrop-blur-xs transition-all duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0",
        swipeSide && SWIPE_BACKDROP_CLASS,
        className,
      )}
      data-slot="sheet-backdrop"
      {...props}
    />
  );
}

function SheetViewport({
  className,
  side,
  variant = "default",
  ...props
}: SheetPrimitive.Viewport.Props & {
  side?: "right" | "left" | "top" | "bottom";
  variant?: "default" | "inset";
}) {
  const Viewport = useSheetSwipeSide() ? SwipeSheetViewport : SheetPrimitive.Viewport;
  return (
    <Viewport
      className={cn(
        "fixed inset-0 z-(--z-sheet) grid [-webkit-app-region:no-drag]",
        side === "bottom" && "grid grid-rows-[1fr_auto] pt-12",
        side === "top" && "grid grid-rows-[auto_1fr] pb-12",
        side === "left" && "flex justify-start",
        side === "right" && "flex justify-end",
        variant === "inset" && "sm:p-4",
        className,
      )}
      data-slot="sheet-viewport"
      {...props}
    />
  );
}

function SheetPopup({
  className,
  children,
  showCloseButton = true,
  keepMounted = false,
  transitionDurationMs,
  side = "right",
  variant = "default",
  style,
  ...props
}: SheetPrimitive.Popup.Props & {
  showCloseButton?: boolean;
  keepMounted?: boolean;
  transitionDurationMs?: number;
  side?: "right" | "left" | "top" | "bottom";
  variant?: "default" | "inset";
}) {
  const gt = useGT();
  const swipeSide = useSheetSwipeSide();
  const transitionStyle = swipeSide
    ? swipeDurationStyle(transitionDurationMs)
    : transitionDurationMs === undefined
      ? undefined
      : ({ transitionDuration: `${transitionDurationMs}ms` } satisfies CSSProperties);
  const instant = transitionDurationMs === 0;
  const Popup = swipeSide ? SwipeSheetPopup : SheetPrimitive.Popup;

  return (
    <SheetPortal keepMounted={keepMounted}>
      <SheetBackdrop
        className={
          instant && swipeSide
            ? SWIPE_INSTANT_BACKDROP_CLASS
            : instant
              ? "transition-none! data-ending-style:opacity-100! data-starting-style:opacity-100!"
              : undefined
        }
        style={transitionStyle}
      />
      <SheetViewport side={side} variant={variant}>
        <Popup
          className={cn(
            "relative flex max-h-full min-h-0 w-full min-w-0 flex-col bg-popover not-dark:bg-clip-padding text-popover-foreground shadow-lg/5 transition-[opacity,translate] duration-200 ease-in-out will-change-transform before:pointer-events-none before:absolute before:inset-0 before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:opacity-0 data-starting-style:opacity-0 max-sm:before:hidden dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
            side === "bottom" &&
              "row-start-2 border-t data-ending-style:translate-y-8 data-starting-style:translate-y-8",
            side === "top" &&
              "data-ending-style:-translate-y-8 data-starting-style:-translate-y-8 border-b",
            side === "left" &&
              "data-ending-style:-translate-x-8 data-starting-style:-translate-x-8 w-[calc(100%-(--spacing(12)))] max-w-md border-e",
            side === "right" &&
              "col-start-2 w-[calc(100%-(--spacing(12)))] max-w-md border-s data-ending-style:translate-x-8 data-starting-style:translate-x-8",
            variant === "inset" &&
              "before:hidden sm:rounded-2xl sm:border sm:before:rounded-[calc(var(--radius-2xl)-1px)] sm:**:data-[slot=sheet-footer]:rounded-b-[calc(var(--radius-2xl)-1px)]",
            swipeSide && [SWIPE_POPUP_BASE_CLASS, SWIPE_POPUP_CLASS[swipeSide]],
            instant &&
              (swipeSide ? SWIPE_INSTANT_POPUP_CLASS : "transition-none! will-change-auto!"),
            instant &&
              "data-ending-style:translate-x-0! data-starting-style:translate-x-0! data-ending-style:translate-y-0! data-starting-style:translate-y-0! data-ending-style:opacity-100! data-starting-style:opacity-100!",
            className,
          )}
          data-slot="sheet-popup"
          render={keepMounted ? renderWithCloseOnBack : renderRetainedPopup}
          style={{ ...transitionStyle, ...style }}
          {...props}
        >
          {children}
          {showCloseButton && (
            <SheetPrimitive.Close
              aria-label={gt({ context: "button, closes the panel" })`Close`}
              className="absolute end-2 top-2"
              render={<Button size="icon" variant="ghost" />}
            >
              <XIcon />
            </SheetPrimitive.Close>
          )}
        </Popup>
      </SheetViewport>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 p-6 in-[[data-slot=sheet-popup]:has([data-slot=sheet-panel])]:pb-3 max-sm:pb-4",
        className,
      )}
      data-slot="sheet-header"
      {...props}
    />
  );
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
  return (
    <SheetPrimitive.Title
      className={cn("font-semibold text-xl leading-snug", className)}
      data-slot="sheet-title"
      {...props}
    />
  );
}

function SheetDescription({ className, ...props }: SheetPrimitive.Description.Props) {
  return (
    <SheetPrimitive.Description
      className={cn("text-muted-foreground text-sm", className)}
      data-slot="sheet-description"
      {...props}
    />
  );
}

export {
  Sheet,
  SheetPortal,
  SheetBackdrop,
  SheetBackdrop as SheetOverlay,
  SheetPopup,
  SheetPopup as SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
};
