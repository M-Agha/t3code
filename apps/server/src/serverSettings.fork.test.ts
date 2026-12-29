// Removing a custom provider clears every setting that names it, so a new one given the same id
// inherits nothing. Upstream lists those settings by name (6614), so it cannot know a fork's.
import {
  DEFAULT_SERVER_SETTINGS,
  ProjectSettingsOverrides,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { assert, it } from "@effect/vitest";

import { applyProviderInstanceMutation } from "./serverSettings.ts";

/**
 * Still wrong: `decisionJudgeModelSelection` belongs in serverSettings.ts's
 * NULLABLE_MODEL_SELECTION_KEYS. Empty this list with that line.
 */
const KNOWN_GAPS = ["decisionJudgeModelSelection"];

const removed = ProviderInstanceId.make("removed-provider");
const projectId = ProjectId.make("project");
const naming = (keys: ReadonlyArray<string>) =>
  Object.fromEntries(
    keys
      .filter((key) => key.endsWith("ModelSelection"))
      .map((key) => [key, { instanceId: removed, model: "model" }]),
  );

it("a removed custom provider is named by no setting", () => {
  const settings: ServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
    ...naming(Object.keys(DEFAULT_SERVER_SETTINGS)),
    providerInstances: { [removed]: { driver: ProviderDriverKind.make("codex") } },
    projectSettingsOverrides: { [projectId]: naming(Object.keys(ProjectSettingsOverrides.fields)) },
  };
  const namedBy = (value: object) =>
    Object.entries(value).flatMap(([key, entry]) =>
      JSON.stringify(entry ?? null).includes(removed) ? [key] : [],
    );
  // The scan sees each setting before the removal, so an empty answer after it means cleared.
  assert.includeMembers(namedBy(settings), [
    "decisionJudgeModelSelection",
    "defaultModelSelection",
    "projectSettingsOverrides",
  ]);

  const next = applyProviderInstanceMutation(settings, {
    operation: "remove",
    instanceId: removed,
  });
  assert.deepEqual(
    namedBy(next),
    KNOWN_GAPS,
    "A setting still names a removed provider. Add it to NULLABLE_MODEL_SELECTION_KEYS (or, set per " +
      "project, PROJECT_MODEL_SELECTION_KEYS) in serverSettings.ts; one now cleared leaves KNOWN_GAPS.",
  );
});
