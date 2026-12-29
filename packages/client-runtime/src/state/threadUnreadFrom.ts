import { latestResultCompletedAt } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import type { MarkThreadUnreadInput } from "../operations/commands.ts";
import type { ThreadShellUpdate } from "./threadCommandQueue.ts";
import { markUnread } from "./threadShellUpdates.ts";

/**
 * Fork (Mark unread from here): upstream's `markUnread`, or seen just before `from` when that is
 * earlier than the latest result, as the server clamps it.
 */
export const markUnreadFrom =
  (input: Pick<MarkThreadUnreadInput, "from">): ThreadShellUpdate =>
  (thread, now, accepted) => {
    const unread = markUnread(thread, now, accepted);
    const resultAt = latestResultCompletedAt(thread);
    const from = input.from === undefined ? Option.none() : DateTime.make(input.from);
    if (unread === thread || resultAt === null || Option.isNone(from)) return unread;
    return {
      ...unread,
      lastVisitedAt: DateTime.subtract(DateTime.min(from.value, resultAt), { milliseconds: 1 }),
    };
  };
