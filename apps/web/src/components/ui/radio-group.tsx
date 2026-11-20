import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";

import { cn } from "~/lib/utils";

function RadioGroup({
  className,
  variant = "default",
  ...props
}: RadioGroupPrimitive.Props & {
  /** Fork (Parked): `segmented` lays out `SegmentedRadio`s as T3's segmented control. */
  readonly variant?: "default" | "segmented";
}) {
  return (
    <RadioGroupPrimitive
      className={cn(
        variant === "segmented"
          ? "flex w-fit gap-0.5 rounded-lg bg-input/40 p-0.5"
          : "flex flex-col gap-3",
        className,
      )}
      data-slot="radio-group"
      {...props}
    />
  );
}

// Fork (Parked): a radio drawn as a segment of T3's segmented control, its checked one bordered like
// the Tracker's `segmented-bordered` toggle, so a one-of choice reads as a control and still is a
// radio (one checked, arrow keys move it). Inside a `segmented` RadioGroup.
function SegmentedRadio({ className, ...props }: RadioPrimitive.Root.Props) {
  return (
    <RadioPrimitive.Root
      className={cn(
        "relative inline-flex h-6 min-w-0 shrink-0 cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent px-2.5 font-medium text-muted-foreground text-xs outline-none transition-colors hover:bg-background/55 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-checked:border-muted-foreground data-checked:bg-background data-checked:text-foreground data-checked:shadow-xs/10 data-disabled:pointer-events-none data-disabled:opacity-64 dark:hover:bg-input/32 dark:data-checked:bg-input/72",
        className,
      )}
      data-slot="segmented-radio"
      {...props}
    />
  );
}

function Radio({ className, ...props }: RadioPrimitive.Root.Props) {
  return (
    <RadioPrimitive.Root
      className={cn(
        "relative inline-flex size-4.5 shrink-0 items-center justify-center rounded-full border border-foreground/55 bg-background not-dark:bg-clip-padding shadow-xs/5 outline-none transition-shadow before:pointer-events-none before:absolute before:inset-0 before:rounded-full not-data-disabled:not-data-checked:not-aria-invalid:before:shadow-[0_1px_--theme(--color-black/4%)] focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive/36 focus-visible:aria-invalid:border-destructive/64 focus-visible:aria-invalid:outline-destructive/48 data-disabled:opacity-64 sm:size-4 dark:not-data-checked:bg-input/32 dark:focus-visible:aria-invalid:outline-destructive/24 dark:not-data-disabled:not-data-checked:not-aria-invalid:before:shadow-[0_-1px_--theme(--color-white/6%)] [[data-disabled],[data-checked],[aria-invalid=true]]:shadow-none",
        className,
      )}
      data-slot="radio"
      {...props}
    >
      <RadioPrimitive.Indicator
        className="-inset-px absolute flex size-4.5 items-center justify-center rounded-full before:size-2 before:rounded-full before:bg-primary-foreground data-unchecked:hidden data-checked:bg-primary sm:size-4 sm:before:size-1.5 in-[[data-slot=radio]:focus-visible]:inset-shadow-[0_0_0_3px_var(--background)] in-[[data-slot=radio]:focus-visible]:outline-2 in-[[data-slot=radio]:focus-visible]:outline-solid in-[[data-slot=radio]:focus-visible]:-outline-offset-2 in-[[data-slot=radio]:focus-visible]:outline-inherit forced-colors:forced-color-adjust-none forced-colors:data-checked:bg-[Highlight] forced-colors:before:bg-[HighlightText]"
        data-slot="radio-indicator"
      />
    </RadioPrimitive.Root>
  );
}

export { RadioGroup, Radio, Radio as RadioGroupItem, SegmentedRadio };
