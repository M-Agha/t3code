import { describe, it } from "@effect/vitest";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { WS_METHODS } from "@t3tools/contracts/rpc";

import * as Story from "../../testkit/story/Story.ts";

const { Commands } = Story;

describe("Spec: Command Permissions and Scope Enforcement", () => {
  // Fork: the thread decisions mutations use the target's grant (FORK.md, "Questions and decisions").
  it.effect("holds the thread decisions mutations to the target environment's grant", () => {
    const target = Commands.host("target", { label: "Target Host" });
    const other = Commands.host("other", { label: "Other Host" });
    const forkGuardedMethods = [
      WS_METHODS.threadDecisionsReopen,
      WS_METHODS.threadDecisionsPark,
      WS_METHODS.threadDecisionsUpdateParked,
      WS_METHODS.threadDecisionsLinkArtifact,
      WS_METHODS.threadDecisionsUnlinkArtifact,
      WS_METHODS.threadDecisionsDismiss,
      WS_METHODS.threadDecisionsReadBack,
      WS_METHODS.threadDecisionsSetPinned,
      WS_METHODS.threadDecisionsDismissUnreadLine,
      WS_METHODS.threadDecisionsSetArtifactHidden,
      WS_METHODS.threadDecisionsKeepQuestion,
    ] as const;

    return Story.make({ name: "permissions-fork-thread-decisions", hosts: [target, other] })(
      Commands.connect(target),
      Commands.connect(other),
      Commands.grant(target, [AuthOrchestrationOperateScope]),
      Commands.grant(other, []),
      ...forkGuardedMethods.flatMap((method) => [
        Commands.expectAllowed(target, method, { memoized: true }),
        Commands.expectDenied(other, method),
      ]),
    );
  });
});
