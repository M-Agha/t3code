// Fork (Message links): the thread route's `?message=<id>` (FORK.md, "Message links").
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { redirect } from "@tanstack/react-router";

import { usePinnedJumpStore } from "./components/chat/pinnedJumpStore";
import { countUse } from "./forkUse";
import { isThreadPoppedOut } from "./threadPopoutStore";
import { resolveThreadRouteRef } from "./threadRoutes";

export interface ThreadRouteSearch {
  readonly message?: string;
}

/** TanStack reads a search value as JSON first, so `?message=123` arrives as the number 123. */
export const validateMessageSearch = (search: Record<string, unknown>): ThreadRouteSearch => {
  const raw = search.message;
  const message =
    typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean"
      ? String(raw).trim()
      : "";
  return message === "" ? {} : { message };
};

/**
 * Starts the thread timeline's jump to `?message=`; true when it did, and the route then drops the
 * param. A preload (the router's default on hover) starts none: only a navigation jumps.
 */
export const startMessageJump = (input: {
  readonly params: Partial<Record<"environmentId" | "threadId", string | undefined>>;
  readonly search: ThreadRouteSearch;
  readonly preload: boolean;
}): boolean => {
  const ref = resolveThreadRouteRef(input.params);
  if (input.preload || input.search.message === undefined || ref === null) return false;
  countUse("message-link");
  usePinnedJumpStore.getState().start(scopedThreadKey(ref), input.search.message);
  return true;
};

/**
 * The thread route's `beforeLoad`: once the jump starts, the param goes,
 * so a reload or Back does not jump again.
 */
export const beforeLoadThreadRoute = (input: Parameters<typeof startMessageJump>[0]): void => {
  if (!startMessageJump(input)) return;
  throw redirect({
    to: "/$environmentId/$threadId",
    params: input.params,
    search: {},
    replace: true,
  });
};

/**
 * Starts the jump to `messageId` in `opened` when that thread is popped out: a pop-out's router only
 * raises its window and runs no route, so `?message=` would be dropped. True when it started.
 */
const startPoppedOutMessageJump = (
  opened: ScopedThreadRef,
  messageId: string | undefined,
): boolean => {
  if (messageId === undefined || !isThreadPoppedOut(opened)) return false;
  countUse("message-link");
  usePinnedJumpStore.getState().start(scopedThreadKey(opened), messageId);
  return true;
};

/**
 * The search that opens `ref` at `messageId` where the thread opens (`opened`,
 * `resolveThreadOpenRoute`'s). A side chat opens beside its parent, whose route would jump in the
 * parent, so it starts its own jump and the parent's route gets none; so does a popped-out thread.
 */
export const messageLinkSearch = (
  ref: ScopedThreadRef,
  opened: ScopedThreadRef,
  messageId: string | undefined,
): { readonly search?: ThreadRouteSearch } => {
  if (messageId === undefined) return {};
  if (opened.threadId === ref.threadId) {
    return startPoppedOutMessageJump(opened, messageId) ? {} : { search: { message: messageId } };
  }
  countUse("message-link");
  usePinnedJumpStore.getState().start(scopedThreadKey(ref), messageId);
  return {};
};
