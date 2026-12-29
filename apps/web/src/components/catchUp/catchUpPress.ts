// Fork-only (FORK.md, "The catch-up page"): sends a press of the page once its Undo has passed.
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { mSource, useGT } from "gt-react";

import { countUse } from "../../forkUse";
import { newMessageId } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentSummaries } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { toastManager } from "../ui/toast";
import { type CatchUpPress, type HeldPress, holdPress, sendLeft } from "./pressedActions";

/**
 * Past this a press is dropped, whichever way it goes out: a phone locked or a lid closed within its
 * Undo wakes hours later, and a page's leftovers can wait for a Mac that sleeps.
 */
const GOOD_FOR_MS = 5 * 60_000;

const isLate = ({ at }: HeldPress) => Date.now() - at > GOOD_FOR_MS;

const failed = ({ press }: HeldPress, title: string, why?: string | null) => {
  const description = why ? `${press.description}. ${why}` : press.description;
  toastManager.add({ type: "error", title, description });
  return false;
};

/** The server sends it only if what it answers still stands, since another device may have been faster. */
const send = async (item: HeldPress): Promise<boolean> => {
  if (isLate(item)) return failed(item, "Not sent: it waited for over 5 minutes");
  const { environmentId, messageId, press } = item;
  const result = await runAtomCommand(
    appAtomRegistry,
    serverEnvironment.sendCatchUpPress,
    { environmentId, input: { messageId, send: press.send } },
    { reportFailure: false },
  );
  if (result._tag !== "Success") {
    // The connection can be lost after the server took it; the page's next reading tells.
    const why = thrownErrorMessage(squashAtomCommandFailure(result), mSource);
    return failed(item, "It may not have been sent", why);
  }
  return (
    result.value.sent ||
    failed(
      item,
      `Not sent: this ${press.send.kind === "wrong" ? "choice" : "question"} has changed`,
    )
  );
};

/** Sends what earlier pages left as they went, once each one's server is connected. Started by AppRoot. */
export const startLeftPresses = (): (() => void) => {
  const connectedIds = environmentSummaries.connectedEnvironmentIdsAtom;
  const sendTo = (connected: ReadonlyArray<EnvironmentId>) =>
    // A late one goes out to be dropped, and told, whether its server is here or not.
    void sendLeft((item) => isLate(item) || connected.includes(item.environmentId), send);
  // A page the browser kept whole and shows again: what it held, it left.
  const onShow = (event: PageTransitionEvent) => {
    if (event.persisted) sendTo(appAtomRegistry.get(connectedIds));
  };
  window.addEventListener("pageshow", onShow);
  const unsubscribe = appAtomRegistry.subscribe(connectedIds, sendTo, { immediate: true });
  return () => {
    window.removeEventListener("pageshow", onShow);
    unsubscribe();
  };
};

/** Presses an action of the page: held for its Undo, then sent to the environment's thread or run. */
export function useCatchUpPress(environmentId: EnvironmentId | null) {
  const gt = useGT();
  return (press: CatchUpPress) => {
    if (environmentId === null) return;
    const { kind } = press.send;
    // Not Wrong: its message to the thread is its trace.
    if (kind === "reopen") countUse("catch-up-bring-back");
    else if (kind !== "wrong") countUse("catch-up-answer");
    holdPress({ environmentId, messageId: newMessageId(), at: Date.now(), press }, gt`Undo`, send);
  };
}
