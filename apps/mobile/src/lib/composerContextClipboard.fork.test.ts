// oxlint-disable t3code/no-mock-soup-in-tests -- composerContextClipboard.test.ts's mocks: the module reads native files and app state.
import { expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ComposerContextId } from "@t3tools/contracts/composerContext";
import { encodeComposerContextFragment } from "@t3tools/shared/composerContextClipboard";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
} from "@t3tools/shared/composerContextReferences";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  download: vi.fn(),
  persist: vi.fn(),
  remove: vi.fn(),
  local: vi.fn(),
  preview: vi.fn(),
  dispose: vi.fn(),
  sequence: 0,
}));
vi.mock("expo", () => ({ requireNativeModule: vi.fn() }));
vi.mock("expo-file-system", () => ({
  File: class {
    size = 42;
  },
}));
vi.mock("../state/atom-registry", () => ({
  appAtomRegistry: {
    get: (atom: unknown) =>
      atom === "environments"
        ? []
        : { _tag: "Some", value: { httpBaseUrl: "https://source.example" } },
  },
}));
vi.mock("../state/workspace", () => ({
  workspaceConnections: { environmentsAtom: "environments" },
}));
vi.mock("../state/session", () => ({
  environmentSession: { preparedConnectionValueAtom: vi.fn() },
}));
vi.mock("../state/assets", () => ({ assetEnvironment: { createUrl: (value: unknown) => value } }));
vi.mock("../state/threads", () => ({
  environmentThreadShells: { threadShellAtom: (value: unknown) => value },
}));
vi.mock("../state/use-composer-drafts", () => ({
  waitForComposerDraftsLoaded: async () => {},
  findLocalComposerClipboardAttachment: mocks.local,
}));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  executeAtomQuery: mocks.execute,
  squashAtomCommandFailure: () => new Error("offline"),
}));
vi.mock("./attachmentDownload", () => ({ downloadAttachmentForPreview: mocks.download }));
vi.mock("./localAttachmentPreview", () => ({ loadLocalAttachmentPreview: mocks.preview }));
vi.mock("./composerImages", () => ({
  persistComposerAttachmentFile: mocks.persist,
  removePersistedComposerAttachmentFile: mocks.remove,
}));
vi.mock("./uuid", () => ({ uuidv4: () => `import-${++mocks.sequence}` }));

import { importComposerContextClipboard } from "./composerContextClipboard";

const terminal = {
  version: 1 as const,
  kind: "terminal" as const,
  contextId: ComposerContextId.make("terminal-source"),
  label: "Build",
  terminalId: "main",
  terminalLabel: "Terminal",
  lineStart: 1,
  lineEnd: 1,
  text: "Build failed",
};

// Fork (Parked): Sol round 2, S1. A record pasted on another machine kept the copied item id, which can
// name another item there; the chip goes, as on the web.
it("drops a pasted parked chip and its record, keeping the rest", async () => {
  const parked = {
    version: 1 as const,
    kind: "parked" as const,
    contextId: ComposerContextId.make("parked_7"),
    label: "Add a doctor check",
    payload: { itemId: 7, threadId: "thread-source", text: "Add a doctor check" },
  };
  const result = await importComposerContextClipboard(
    {
      text: `Do ${formatComposerContextReference(parked)} and ${formatComposerContextReference(terminal)}`,
      fragment: encodeComposerContextFragment({
        version: 1,
        source: { environmentId: EnvironmentId.make("source") },
        records: [parked, terminal],
      })!,
      html: "",
    },
    0,
    new AbortController().signal,
  );
  expect(result?.context.records).toEqual([{ ...terminal, contextId: "import-1" }]);
  expect(collectComposerContextReferences(result?.text ?? "").map((ref) => ref.kind)).toEqual([
    "terminal",
  ]);
});
