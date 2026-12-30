// Fork (Catch up, Tundra on the phone): the sidebar's footer buttons that upstream has none of.
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { memo, type ComponentType, type ReactNode } from "react";

import { countUse } from "../../forkUse";
import {
  FORK_ICONS,
  NAVIGATION_ENTRY_LABELS,
  useShownForkEntries,
} from "../settings/forkNavigationEntries";
import { useSidebarMobile } from "../ui/sidebar";

/**
 * `Item` is the footer's own button, so these look like the ones beside them. `memo`: the footer
 * draws all its children again when one of upstream's entries is hidden or shown.
 */
export const ForkUtilityItems = memo(function ForkUtilityItems({
  Item,
}: {
  readonly Item: ComponentType<{ icon: ReactNode; label: string; onClick: () => void }>;
}) {
  const m = useMessages();
  const entries = useShownForkEntries();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const open = {
    catchUp: () => navigate({ to: "/catch-up" }),
    workflows: () => {
      countUse("phone-workflows");
      return navigate({ to: "/workflows" });
    },
  };
  return entries.map((entry) => {
    const Icon = FORK_ICONS[entry];
    return (
      <Item
        key={entry}
        icon={<Icon />}
        label={m(NAVIGATION_ENTRY_LABELS[entry])}
        onClick={() => {
          if (isMobile) setOpenMobile(false);
          void open[entry]();
        }}
      />
    );
  });
});
