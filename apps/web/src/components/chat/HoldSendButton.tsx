// Fork (Tundra on the phone): FORK.md, "Tundra on the phone", "A long press on Send".
import type { ActiveTurnComposerAction } from "@t3tools/client-runtime/state/composer-dispatch";
import { useGT } from "gt-react";
import { CornerUpRightIcon, ListPlusIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { cn } from "~/lib/utils";
import { useSendHold } from "./useSendHold";

/**
 * The collapsed composer's Send, a plain button whose arrow a finger's hold turns into the other
 * action's icon. A finger must not land on the icon itself: the swap would take the touch with it.
 */
export function HoldSendButton({
  action,
  className,
  children,
  onPointerDown,
  "aria-label": label,
  ...props
}: ComponentProps<"button"> & { readonly action: ActiveTurnComposerAction | null }) {
  const gt = useGT();
  const hold = useSendHold(action, onPointerDown);
  const shown = hold.held ? action : null;
  return (
    <button
      {...props}
      {...hold.props}
      className={cn(className, "[&_svg]:pointer-events-none")}
      aria-label={
        shown === null ? label : shown === "queue" ? gt`Queue message` : gt`Steer message`
      }
    >
      {shown === null ? (
        children
      ) : shown === "queue" ? (
        <ListPlusIcon className="size-4" aria-hidden="true" />
      ) : (
        <CornerUpRightIcon className="size-4" aria-hidden="true" />
      )}
    </button>
  );
}
