// Removing a custom provider clears every setting that names it, so a new one given the same id
// inherits nothing. Upstream lists those settings by name (6614), so it cannot know a fork's.
import {
  DEFAULT_SERVER_SETTINGS,
  type ProjectSettingsOverrides,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { assert, it } from "@effect/vitest";

import { applyProviderInstanceMutation } from "./serverSettings.ts";

/** `true` when a value of the type can hold a provider's id, as a value or as a key. */
type NamesProvider<Value> = Value extends ProviderInstanceId
  ? true
  : Value extends object
    ? {
        [Key in keyof Value]-?: Key extends ProviderInstanceId ? true : NamesProvider<Value[Key]>;
      }[Value extends ReadonlyArray<unknown> ? number & keyof Value : keyof Value]
    : never;
/** The settings that can name a provider, so one that upstream or the fork adds is a type error. */
type Naming<Settings> = {
  [Key in keyof Settings as true extends NamesProvider<Settings[Key]> ? Key : never]-?: NonNullable<
    Settings[Key]
  >;
};

const removed = ProviderInstanceId.make("removed-provider");
const projectId = ProjectId.make("project");
const selection: ModelSelection = { instanceId: removed, model: "model" };

const project: Naming<ProjectSettingsOverrides> = {
  defaultModelSelection: selection,
  providerInstances: { [removed]: { enabled: false } },
  reviewGuideModelSelection: selection,
  sourceControlWriterModelSelection: selection,
  textGenerationModelSelection: selection,
};
// `textGenerators` is left out: its keys are the ids of its own entries, not of providers.
const naming: Omit<Naming<ServerSettings>, "textGenerators"> = {
  codexMcpToolApprovals: [
    { projectId, instanceId: removed, server: "t3-code", tool: "preview_open" },
  ],
  decisionJudgeModelSelection: selection,
  defaultModelSelection: selection,
  fallbackModelSelection: selection,
  favorites: [{ provider: removed, model: "model" }],
  projectSettingsOverrides: { [projectId]: project },
  providerInstances: { [removed]: { driver: ProviderDriverKind.make("codex") } },
  providerModelPreferences: { [removed]: { hiddenModels: ["model"], modelOrder: [] } },
  reviewGuideModelSelection: selection,
  sourceControlWriterModelSelection: selection,
  speechPostProcessingModelSelection: selection,
  textGenerationModelSelection: selection,
};

/** Upstream's own: the tools always allowed for the old provider are so for a new one of its id. */
const KNOWN_GAPS = ["codexMcpToolApprovals"];

const namedBy = (value: object) =>
  Object.entries(value).flatMap(([key, entry]) =>
    JSON.stringify(entry ?? null).includes(removed) ? [key] : [],
  );

it("a removed custom provider is named by no setting but the known gaps", () => {
  const settings: ServerSettings = { ...DEFAULT_SERVER_SETTINGS, ...naming };
  // The scan sees each setting before the removal, so one it misses after it is cleared.
  assert.sameMembers(namedBy(settings), Object.keys(naming));
  assert.sameMembers(namedBy(project), Object.keys(project));

  const next = applyProviderInstanceMutation(settings, {
    operation: "remove",
    instanceId: removed,
  });
  assert.deepEqual(
    namedBy(next),
    KNOWN_GAPS,
    "A setting still names a removed provider. Clear it in applyProviderInstanceMutation " +
      "(serverSettings.ts): a model selection goes in NULLABLE_MODEL_SELECTION_KEYS or, set per " +
      "project, in PROJECT_MODEL_SELECTION_KEYS. A known gap that is gone leaves KNOWN_GAPS.",
  );
});
