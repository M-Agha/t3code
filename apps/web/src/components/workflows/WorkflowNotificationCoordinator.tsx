// Fork-only (FORK.md, "Workflow notifications"): until upstream raises one, T3 announces each open
// workflow question itself, and a click opens its run.
import { readWorkflowQuestion } from "@t3tools/client-runtime/workflows";
import type { AnyRouter } from "@tanstack/react-router";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type WorkflowQuestion, workflowQuestionKey } from "@t3tools/contracts/workflow";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import { MessageCircleQuestionIcon } from "lucide-react";

import {
  getClientSettings,
  isClientSettingsHydrated,
  subscribeClientSettings,
  subscribeClientSettingsHydration,
} from "../../hooks/useSettings";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import type { MessageResolver } from "../../i18n/messages";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { serverEnvironment } from "../../state/server";
import { toastManager } from "../ui/toast";
import { workflowEnvironmentIdsAtom } from "./useWorkflowEnvironmentIds";
import type { WorkflowsSearch } from "./WorkflowsPage";

// Past this many announced keys, closed questions' keys go, oldest first. An open question's never
// does: evicting one would announce it again on the next update, and again after each eviction. So
// the list holds at most this many, or every open question.
const ANNOUNCED_LIMIT = 200;
const AnnouncedKeys = Schema.Array(Schema.String);
const announcedStorageKey = (environmentId: EnvironmentId) =>
  `t3code:fork:announced-workflow-questions:${environmentId}`;

type ToastId = ReturnType<typeof toastManager.add>;

interface Shown {
  notification?: Notification;
  toastId?: ToastId;
}

const looking = () => document.visibilityState === "visible" && document.hasFocus();

/**
 * Asked when the Settings switch is turned on: a banner needs the permission, and a click is where a
 * browser lets it be asked. Granted or refused, the switch stays on (toasts need none).
 */
export const askWorkflowNotificationPermission = () => {
  if (typeof Notification === "undefined" || Notification.permission !== "default") return;
  void Notification.requestPermission().catch((error: unknown) => {
    console.warn("Could not ask for notification permission.", error);
  });
};

/**
 * Announces every open workflow question once, across reloads: a toast while T3 is in front and
 * not on Workflows, otherwise a system notification. App-lifetime, under its own setting.
 */
export const startWorkflowNotifications = (
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
  m: MessageResolver,
): (() => void) => {
  const watched = new Map<EnvironmentId, () => void>();
  // By environment, then question key; outlives a watch, so a reconnect can still close them.
  const shown = new Map<EnvironmentId, Map<string, Shown>>();

  const close = (entry: Shown) => {
    entry.notification?.close();
    if (entry.toastId !== undefined) toastManager.close(entry.toastId);
  };
  const closeAll = () => {
    for (const questions of shown.values()) for (const entry of questions.values()) close(entry);
    shown.clear();
  };

  // The environment whose questions the Workflows page lists, or null when it lists none: another
  // page, or the definitions or a file open. With no `env` the page picks the primary environment
  // with workflows on, else the first. Ceiling: the page's first follows its environment list, this
  // one the connected ids; they differ only with two or more and the primary's workflows off.
  const inboxShown = (): EnvironmentId | null => {
    const match = router.state.matches.find((one) => one.routeId === "/_chat/workflows");
    if (match === undefined) return null;
    const search: WorkflowsSearch = match.search;
    if (search.definitions === true || search.file !== undefined) return null;
    if (search.env !== undefined) return EnvironmentId.make(search.env);
    const ids = registry.get(workflowEnvironmentIdsAtom);
    const primary = registry.get(primaryEnvironmentIdAtom);
    return primary !== null && ids.includes(primary) ? primary : (ids[0] ?? null);
  };

  // Whether the question counts as announced: shown, or held back because the page in front lists
  // it. Nothing shown (no permission yet, or a Notification refused) leaves it for the next update.
  const present = (
    environmentId: EnvironmentId,
    question: WorkflowQuestion,
    key: string,
  ): boolean => {
    if (looking() && inboxShown() === environmentId) return true;
    const title = m(msg("Input needed"));
    const body = readWorkflowQuestion(question).title;
    const questions = shown.get(environmentId) ?? new Map<string, Shown>();
    shown.set(environmentId, questions);
    const entry: Shown = {};
    const open = () => {
      close(entry);
      questions.delete(key);
      window.focus();
      void window.desktopBridge?.revealWindow().catch(() => undefined);
      // All runs, with the run selected (Q700).
      void router.navigate({
        to: "/workflows",
        search: { env: environmentId, run: question.runId },
      });
    };
    if (looking()) {
      entry.toastId = toastManager.add({
        type: "warning",
        title,
        description: body,
        onRemove: () => {
          if (questions.get(key) === entry) questions.delete(key);
        },
        data: {
          hideCopyButton: true,
          leadingIcon: (
            <MessageCircleQuestionIcon aria-hidden className="size-4 text-info-foreground" />
          ),
        },
        actionProps: { children: m(msg("Open run")), onClick: open },
      });
      questions.set(key, entry);
      return true;
    }
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return false;
    try {
      // Ceiling: Windows drops a tag this long (threadNotificationTag); the fork ships for macOS.
      entry.notification = new Notification(title, { body, tag: `workflow:${key}`, silent: true });
      entry.notification.addEventListener("click", open);
      questions.set(key, entry);
      return true;
    } catch (error) {
      // Some browsers expose Notification but reject desktop presentation.
      console.warn("Could not show a workflow question's notification.", error);
      return false;
    }
  };

  const watch = (environmentId: EnvironmentId) => {
    const storageKey = announcedStorageKey(environmentId);
    // Without storage (a private window) this starts empty on each load and announces again.
    const announced = new Set(readLocalStorageValue(storageKey, [], AnnouncedKeys));
    return registry.subscribe(
      serverEnvironment.workflowsLive({ environmentId, input: {} }),
      (result) => {
        // A reconnect's initial or failed state is not "the question closed".
        if (!AsyncResult.isSuccess(result)) return;
        const asked = new Map(
          result.value.questions.map((question) => [workflowQuestionKey(question), question]),
        );
        const questions = shown.get(environmentId);
        for (const [key, entry] of questions ?? []) {
          if (asked.has(key)) continue;
          close(entry);
          questions?.delete(key);
        }
        let added = false;
        for (const [key, question] of asked) {
          if (announced.has(key) || !present(environmentId, question, key)) continue;
          announced.add(key);
          added = true;
        }
        if (!added) return;
        for (const key of announced) {
          if (announced.size <= ANNOUNCED_LIMIT) break;
          if (!asked.has(key)) announced.delete(key);
        }
        writeLocalStorageValue(storageKey, [...announced], [], AnnouncedKeys);
      },
      { immediate: true },
    );
  };

  const sync = () => {
    // Before hydration the setting is its default, on, even for a client that turned it off.
    if (!isClientSettingsHydrated()) return;
    const on = getClientSettings().workflowNotifications;
    if (!on) closeAll();
    const ids = new Set(on ? registry.get(workflowEnvironmentIdsAtom) : []);
    for (const [environmentId, stop] of watched) {
      if (ids.has(environmentId)) continue;
      stop();
      watched.delete(environmentId);
    }
    // A removed environment's banners and toasts close with it; a reconnect keeps its id.
    for (const [environmentId, questions] of shown) {
      if (ids.has(environmentId)) continue;
      for (const entry of questions.values()) close(entry);
      shown.delete(environmentId);
    }
    for (const environmentId of ids) {
      if (!watched.has(environmentId)) watched.set(environmentId, watch(environmentId));
    }
  };
  const unsubscribeSettings = subscribeClientSettings(sync);
  const unsubscribeHydration = subscribeClientSettingsHydration(sync);
  const unsubscribeIds = registry.subscribe(workflowEnvironmentIdsAtom, sync);
  sync();
  return () => {
    unsubscribeSettings();
    unsubscribeHydration();
    unsubscribeIds();
    for (const stop of watched.values()) stop();
    watched.clear();
    closeAll();
  };
};
