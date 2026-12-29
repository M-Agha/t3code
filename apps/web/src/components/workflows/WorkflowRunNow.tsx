// Fork-only: FORK.md, "Run now".
import { useAtomValue } from "@effect/atom-react";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { PlayIcon } from "lucide-react";

import { randomUUID } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { failureText } from "./WorkflowInbox";

/**
 * Start a workflow a schedule starts, now, as `t3 workflow start <name>`
 * does. Each press is a run of its own, under a key of its own, and opens that run where it is.
 */
export function WorkflowRunNow(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const navigate = useNavigate();
  const live = useEnvironmentQuery(
    serverEnvironment.workflowsLive({ environmentId: props.environmentId, input: {} }),
  );
  const canStart = useAtomValue(
    serverEnvironment.startWorkflowRun.permissionAtom(props.environmentId),
  );
  const start = useAtomCommand(serverEnvironment.startWorkflowRun, {
    label: "workflow start",
    reportFailure: false,
  });
  const scheduled = (live.data?.workflows ?? []).filter((workflow) => workflow.scheduled);
  if (scheduled.length === 0 || !canStart) return null;

  const runNow = async (workflow: string) => {
    const result = await start({
      environmentId: props.environmentId,
      input: { workflow, idempotencyKey: randomUUID() },
    });
    if (result._tag === "Success") {
      return void navigate({
        to: "/workflows",
        search: { env: props.environmentId, run: result.value.runId },
      });
    }
    if (isAtomCommandInterrupted(result)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not start ${{ workflow }}`,
        description: failureText(result),
      }),
    );
  };

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button size="sm" variant="outline" aria-label={gt`Run a workflow now`}>
            <PlayIcon />
            <span className="hidden sm:inline">
              <T>Run now</T>
            </span>
          </Button>
        }
      />
      <MenuPopup align="end">
        {scheduled.map((workflow) => (
          <MenuItem key={workflow.name} onClick={() => void runNow(workflow.name)}>
            {workflow.name}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
