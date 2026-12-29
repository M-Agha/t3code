// Fork (Tundra on the phone): FORK.md, "Tundra on the phone", "The title beside the origin chip".
import type { ComponentProps } from "react";

import { Badge } from "../ui/badge";

/**
 * The header's "From <machine>" chip, which gives way to the thread's title: it leaves the title 8rem
 * of their shared row, cut short to fit, and is gone where under 4rem would be left of it. The
 * product in the clamp is that step: below 12rem it is negative, above it beyond any row.
 */
export function ThreadLinkOriginChip({
  children,
  variant,
  size,
  ...props
}: ComponentProps<"span"> & Pick<ComponentProps<typeof Badge>, "variant" | "size">) {
  return (
    <span
      {...props}
      className="inline-flex max-w-[clamp(0px,(100%-12rem)*999,100%-8rem)] shrink-0 overflow-hidden"
    >
      {/* Under 640 px the header's `pr-24` is all the toggles have: 93 px of it on touch, and 8 more
          than it with a mouse. So the chip keeps the gap there, out of its own width. */}
      <Badge
        variant={variant}
        size={size}
        className="min-w-0 shrink max-sm:mr-5 pointer-coarse:max-sm:mr-2"
      >
        {/* Clipped sideways only: the label's line is as tall as its font, so its descenders hang out. */}
        <span className="min-w-0 overflow-x-clip text-ellipsis">{children}</span>
      </Badge>
    </span>
  );
}
