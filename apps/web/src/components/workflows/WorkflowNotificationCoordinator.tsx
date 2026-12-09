// Fork-only (FORK.md, "Workflow notifications"): until upstream raises one, T3 announces each open
// workflow question itself, and a click opens its run.
import { readWorkflowQuestion } from "@t3tools/client-runtime/workflows";
import type { AnyRouter } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type WorkflowQuestion, workflowQuestionKey } from "@t3tools/contracts/workflow";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import { MessageCircleQuestionIcon } from "lucide-react";

import { getClientSettings, subscribeClientSettings } from "../../hooks/useSettings";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import type { MessageResolver } from "../../i18n/messages";
import { serverEnvironment } from "../../state/server";
import { toastManager } from "../ui/toast";
import { workflowEnvironmentIdsAtom } from "./useWorkflowEnvironmentIds";

// Ceiling: a question still open after this many newer ones is announced once more.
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

  const present = (environmentId: EnvironmentId, question: WorkflowQuestion, key: string) => {
    const onWorkflows = router.state.matches.some((match) => match.routeId === "/_chat/workflows");
    if (looking() && onWorkflows) return;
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
      return;
    }
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    try {
      // Ceiling: Windows drops a tag this long (threadNotificationTag); the fork ships for macOS.
      entry.notification = new Notification(title, { body, tag: `workflow:${key}`, silent: true });
      entry.notification.addEventListener("click", open);
      questions.set(key, entry);
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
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
        const fresh = [...asked].filter(([key]) => !announced.has(key));
        if (fresh.length === 0) return;
        for (const [key] of fresh) announced.add(key);
        for (const key of announced) {
          if (announced.size <= ANNOUNCED_LIMIT) break;
          announced.delete(key);
        }
        writeLocalStorageValue(storageKey, [...announced], [], AnnouncedKeys);
        for (const [key, question] of fresh) present(environmentId, question, key);
      },
      { immediate: true },
    );
  };

  const sync = () => {
    const on = getClientSettings().workflowNotifications;
    if (!on) closeAll();
    const ids = new Set(on ? registry.get(workflowEnvironmentIdsAtom) : []);
    for (const [environmentId, stop] of watched) {
      if (ids.has(environmentId)) continue;
      stop();
      watched.delete(environmentId);
    }
    for (const environmentId of ids) {
      if (!watched.has(environmentId)) watched.set(environmentId, watch(environmentId));
    }
  };
  const unsubscribeSettings = subscribeClientSettings(sync);
  const unsubscribeIds = registry.subscribe(workflowEnvironmentIdsAtom, sync);
  sync();
  return () => {
    unsubscribeSettings();
    unsubscribeIds();
    for (const stop of watched.values()) stop();
    watched.clear();
    closeAll();
  };
};
