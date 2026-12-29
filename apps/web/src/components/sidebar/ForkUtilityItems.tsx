// Fork (Catch up, Tundra on the phone): the sidebar's footer buttons that upstream has none of.
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ListChecksIcon, WorkflowIcon } from "lucide-react";
import type { ComponentType, ReactNode } from "react";

import { countUse } from "../../forkUse";
import { useSidebarMobile } from "../ui/sidebar";
import { useWorkflowEnvironmentIds } from "../workflows/useWorkflowEnvironmentIds";

/** `Item` is the footer's own button, so these look like the ones beside them. */
export const ForkUtilityItems = ({
  Item,
}: {
  readonly Item: ComponentType<{ icon: ReactNode; label: string; onClick: () => void }>;
}) => {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  // Elsewhere the command palette's shortcut opens Workflows.
  const showWorkflows = useWorkflowEnvironmentIds().length > 0 && isMobile;
  const open = (to: "/catch-up" | "/workflows") => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to });
  };
  const openWorkflows = () => {
    countUse("phone-workflows");
    open("/workflows");
  };
  return (
    <>
      <Item icon={<ListChecksIcon />} label={gt`Catch up`} onClick={() => open("/catch-up")} />
      {showWorkflows ? (
        <Item icon={<WorkflowIcon />} label={gt`Workflows`} onClick={openWorkflows} />
      ) : null}
    </>
  );
};
