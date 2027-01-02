// oxlint-disable t3code/no-mock-soup-in-tests -- the whole app over a fake socket, as in ChatView.fork.browser.test.tsx, and a microphone, which the test browser has no model for.
// Fork (FORK.md, "Tundra on the phone", "The message box is one row"): the phone's message box at rest
// and as it is typed in, its + menu, and where upstream's own layout stays.
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/components/ChatView";

import {
  answerRpc,
  CODEX_PROVIDER,
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/forkApp";
import { runningRun, threadWithApproval, threadWithQuestion } from "../../../test/forkEnvironment";
import { serverTakesSecrets } from "../../../test/forkFixtures";
import { act, render } from "../../../test/render";
import {
  alsoAtTestEnd,
  emulateDevice,
  IPAD_PORTRAIT,
  reduceMotion,
  undoneByTestEnd,
} from "../../../test/touchDevice";
import appCss from "../../index.css?inline";
import { PhoneAttachButton, phoneBoxOf } from "./PhoneComposer";

// The socket is the only fake layer, and below it the microphone.
vi.mock("../../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});
const speech = vi.hoisted(() => ({ phase: "idle" as "idle" | "recording" }));
vi.mock(import("~/speech/useEnvironmentSpeechInput"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironmentSpeechInput: (...args) => {
      const real = actual.useEnvironmentSpeechInput(...args);
      return { ...real, available: true, state: { ...real.state, phase: speech.phase } };
    },
  };
});

const NARROW = { width: 360, height: 780 };

const surface = () => document.querySelector<HTMLElement>("[data-chat-composer-surface]")!;
const box = () => document.querySelector<HTMLElement>("[data-chat-composer-main-surface]")!;
const expand = page.getByRole("button", { name: "Expand composer" });
const attach = page.getByRole("button", { name: "Attach", exact: true });
const item = (name: string) => page.getByRole("menuitem", { name, exact: true });
const items = () =>
  page
    .getByRole("menuitem")
    .elements()
    .map((element) => element.textContent);
const nameOf = (button: Element) => button.getAttribute("aria-label") ?? button.textContent;
/** The box's buttons as a finger meets them, from left to right. */
const buttons = () =>
  [...box().querySelectorAll("button")]
    .filter((button) => button.checkVisibility({ visibilityProperty: true }))
    .map((button) => ({ name: nameOf(button), rect: button.getBoundingClientRect() }))
    .toSorted((a, b) => a.rect.left - b.rect.left);

function addAppCss(stack: AsyncDisposableStack) {
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = appCss;
  stack.defer(() => style.remove());
}

async function openThread(
  thread: FakeThread,
  {
    device = NARROW as Parameters<typeof emulateDevice>[0],
    providers = [CODEX_PROVIDER] as ReadonlyArray<unknown>,
  } = {},
) {
  const stack = undoneByTestEnd();
  stack.use(installFakeEnvironment([thread], { acceptCommands: true, providers }));
  addAppCss(stack);
  stack.use(await emulateDevice(device));
  await reduceMotion();
  stack.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  return stack;
}

it.each([
  ["at rest", {}, "row"],
  ["as it is typed in", { isCollapsed: false }, "open"],
  ["at rest while dictation has something to show", { dictates: true }, undefined],
  ["as it is typed in, while dictation has", { isCollapsed: false, dictates: true }, "open"],
  ["at rest while an answer is waited for", { waitsForAnswer: true }, undefined],
  ["open while an answer is waited for", { isCollapsed: false, waitsForAnswer: true }, undefined],
  ["on a wider screen", { isPhone: false, isCollapsed: false }, undefined],
] as const)("the phone's box %s", (_name, state, expected) => {
  expect(
    phoneBoxOf({
      isPhone: true,
      isCollapsed: true,
      waitsForAnswer: false,
      dictates: false,
      ...state,
    }),
  ).toBe(expected);
});

it("at rest it is one row, 52 px tall, of targets a finger hits, none over another", async () => {
  await using _open = await openThread(threadWithHistory("phone-row", 1));
  await expect.element(attach).toBeVisible();
  expect(surface().dataset.phoneComposer).toBe("row");
  expect(box().getBoundingClientRect().height).toBe(52);
  const shown = buttons();
  expect(shown.map(({ name }) => name)).toEqual([
    "Attach",
    "Expand composer",
    expect.stringContaining("GPT-5.4"),
    "Start voice input",
    "Send message",
  ]);
  const edges = box().getBoundingClientRect();
  let end = edges.left;
  for (const { name, rect } of shown) {
    expect(Math.min(rect.width, rect.height), name).toBeGreaterThanOrEqual(44);
    expect(rect.left, name).toBeGreaterThanOrEqual(end);
    expect([rect.top >= edges.top, rect.bottom <= edges.bottom], name).toEqual([true, true]);
    end = rect.right;
  }
  expect(end).toBeLessThanOrEqual(edges.right);
  // Drawn 34 px, in the finger's 44.
  const send = page.getByRole("button", { name: "Send message" }).element();
  expect([send.clientWidth, send.clientHeight]).toEqual([34, 34]);
});

it("+ and Send keep their place as the box opens, and the model gets its name and effort", async () => {
  await using _open = await openThread(threadWithHistory("phone-row-opens", 1));
  const places = () => {
    const foot = box().getBoundingClientRect().bottom;
    return buttons()
      .filter(({ name }) => /^(Attach|Send message|Submit message)$/.test(name))
      .map(({ rect }) => [rect.left, foot - rect.bottom, rect.width, rect.height]);
  };
  const modelName = () =>
    page
      .getByText("GPT-5.4", { exact: true })
      .elements()
      .filter((element) => box().contains(element) && element.checkVisibility());
  await expect.element(attach).toBeVisible();
  const atRest = places();
  expect(atRest).toHaveLength(2);
  expect(modelName()).toHaveLength(0);

  await expand.click();
  await vi.waitFor(() => expect(surface().dataset.phoneComposer).toBe("open"));
  await vi.waitFor(() => expect(modelName()).toHaveLength(1));
  await vi.waitFor(() => expect(places()).toEqual(atRest));
  // Nothing beside them: what attaches is in the +.
  expect(buttons().map(({ name }) => name)).toEqual([
    "Attach",
    expect.stringContaining("GPT-5.4"),
    "Start voice input",
    "Submit message",
  ]);
  for (const { name, rect } of buttons()) {
    expect(Math.min(rect.width, rect.height), name).toBeGreaterThanOrEqual(44);
  }
});

const IPHONE = navigator.userAgent;
const ANDROID =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";

/** The + alone, over the inputs it opens, which note what they were asked instead of opening. */
async function openAttach({
  touch = true,
  userAgent = IPHONE,
  ...props
}: Partial<ComponentProps<typeof PhoneAttachButton>> & {
  readonly touch?: boolean;
  readonly userAgent?: string;
} = {}) {
  const stack = undoneByTestEnd();
  addAppCss(stack);
  stack.use(await emulateDevice(NARROW, { touch }));
  await reduceMotion();
  stack.use(alsoAtTestEnd(vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent)));
  const asked: string[] = [];
  const onOpenPicker = vi.fn();
  const pictures = document.createElement("input");
  pictures.type = "file";
  pictures.addEventListener("click", (event) => {
    event.preventDefault();
    asked.push(pictures.getAttribute("capture") ?? "no camera");
  });
  stack.use(
    await render(
      <PhoneAttachButton
        onOpenPicker={onOpenPicker}
        onPickFolder={undefined}
        onAddSecret={undefined}
        phone={{
          pictureInputRef: { current: pictures },
          formRef: { current: null },
          draftKeyRef: { current: "draft" },
        }}
        {...props}
      />,
    ),
  );
  return { asked, onOpenPicker, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

it.each([
  ["with a finger", {}, ["Take photo", "Photos", "Files", "Paste"]],
  ["on Android", { userAgent: ANDROID }, ["Take photo", "Photos", "Files"]],
  ["with a mouse", { touch: false }, ["Photos", "Files"]],
  [
    "where a folder and a secret can be added",
    { onPickFolder: vi.fn(), onAddSecret: vi.fn() },
    ["Take photo", "Photos", "Files", "Folder", "Paste", "Add secret"],
  ],
] as const)("the + menu %s", async (_name, options, expected) => {
  await using _menu = await openAttach(options);
  await attach.click();
  await expect.element(item("Files")).toBeVisible();
  expect(items()).toEqual(expected);
  if (!("touch" in options)) {
    for (const element of page.getByRole("menuitem").elements()) {
      expect(element.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    }
  }
});

it("each item of the + menu does its own thing, and Photos asks for no camera after Take photo", async () => {
  const onPickFolder = vi.fn();
  const onAddSecret = vi.fn();
  await using menu = await openAttach({ onPickFolder, onAddSecret });
  const choose = async (name: string) => {
    await attach.click();
    await item(name).click();
    await expect.element(item(name)).not.toBeInTheDocument();
  };
  await choose("Take photo");
  await choose("Photos");
  expect(menu.asked).toEqual(["environment", "no camera"]);
  const calls = () =>
    [menu.onOpenPicker, onPickFolder, onAddSecret].map((call) => call.mock.calls.length);
  expect(calls()).toEqual([0, 0, 0]);
  await choose("Files");
  expect(calls()).toEqual([1, 0, 0]);
  await choose("Folder");
  expect(calls()).toEqual([1, 1, 0]);
  await choose("Add secret");
  expect(calls()).toEqual([1, 1, 1]);
  expect(menu.asked).toHaveLength(2);
  // The secret's dialog kept the focus; closed on nothing, the menu gives it back to the + again.
  await attach.click();
  await expect.element(item("Files")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(document.activeElement).toBe(attach.element()));
});

it("Photos reaches the composer's own input for pictures, and Files the one for any file", async () => {
  await using stack = await openThread(threadWithHistory("phone-plus-inputs", 1));
  const asked: string[] = [];
  const hold = (event: MouseEvent) => {
    if (!(event.target instanceof HTMLInputElement) || event.target.type !== "file") return;
    event.preventDefault();
    asked.push(event.target.accept || "any file");
  };
  window.addEventListener("click", hold, true);
  stack.defer(() => window.removeEventListener("click", hold, true));
  for (const name of ["Photos", "Files"]) {
    await attach.click();
    await item(name).click();
    await expect.element(item(name)).not.toBeInTheDocument();
  }
  expect(asked).toEqual(["image/*", "any file"]);
});

it("the + menu works by keyboard, and closing it leaves the box as it was", async () => {
  await using _open = await openThread(threadWithHistory("phone-plus-keys", 1));
  await expect.element(attach).toBeVisible();
  await act(() => (attach.element() as HTMLElement).focus());
  expect(surface().dataset.phoneComposer).toBe("row");
  await userEvent.keyboard("{Enter}");
  await expect.element(item("Take photo")).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(item("Photos")).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(attach).toHaveFocus();
  expect(surface().dataset.phoneComposer).toBe("row");
});

it("closing the + menu gives the cursor back to a message that is being typed", async () => {
  await using _open = await openThread(threadWithHistory("phone-plus-typing", 1));
  await expand.click();
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();
  await attach.click();
  await expect.element(item("Files")).toBeVisible();
  expect(surface().dataset.phoneComposer).toBe("open");
  await userEvent.keyboard("{Escape}");
  await expect.element(editor).toHaveFocus();
  expect(surface().dataset.phoneComposer).toBe("open");
});

it("the row's model opens the model menu, with Permissions in it, and no second row is left", async () => {
  await using _open = await openThread(threadWithHistory("phone-row-model", 1));
  const permissions = page.getByRole("button", { name: /^Permissions: / });
  await expect.element(attach).toBeVisible();
  const models = box().querySelectorAll<HTMLElement>("[data-chat-provider-model-picker]");
  expect(models).toHaveLength(1);
  expect(permissions.query()).toBeNull();
  await userEvent.click(models[0]!);
  await expect.element(page.getByRole("option", { name: /GPT-5\.5/ })).toBeVisible();
  await expect.element(permissions).toBeVisible();
  await userEvent.click(permissions);
  await expect.element(page.getByRole("menuitemradio").first()).toBeVisible();
  expect(surface().dataset.phoneComposer).toBe("row");

  // Another than the default has a chip of its own, which the row leaves out and the open box shows.
  await userEvent.click(page.getByRole("menuitemradio", { checked: false }).first());
  await userEvent.keyboard("{Escape}{Escape}");
  await expect.element(permissions).not.toBeInTheDocument();
  expect(box().getBoundingClientRect().height).toBe(52);
  await expand.click();
  await expect.element(permissions).toBeVisible();
});

it("while a turn runs the row holds Stop, which stops it", async () => {
  const thread = threadWithHistory("phone-row-running", 1);
  const run = runningRun(thread.id, "phone-row-running-now", 2, "phone-row-running-user-0");
  await using _open = await openThread({ ...thread, runs: [...thread.runs, run] });
  const stop = page.getByRole("button", { name: "Stop generation" });
  await expect.element(stop).toBeVisible();
  expect(surface().dataset.phoneComposer).toBe("row");
  expect(box().getBoundingClientRect().height).toBe(52);
  expect([stop.element().clientWidth, stop.element().clientHeight]).toEqual([34, 34]);
  await stop.click();
  await vi.waitFor(() =>
    expect(dispatchedCommands().map(({ type }) => type)).toContain("thread.stop"),
  );
});

/** Attaches `count` pictures to the open thread. */
async function attachPictures(count: number) {
  const canvas = new OffscreenCanvas(8, 8);
  canvas.getContext("2d")!.fillRect(0, 0, 8, 8);
  const picture = await canvas.convertToBlob({ type: "image/png" });
  const files = new DataTransfer();
  for (let n = 1; n <= count; n += 1) files.items.add(new File([picture], `chart-${n}.png`));
  const input = document.querySelector<HTMLInputElement>('form input[type="file"]')!;
  input.files = files.files;
  await act(() => void input.dispatchEvent(new Event("change", { bubbles: true })));
}

it("several pictures take one place in the row, and the open box shows each", async () => {
  await using stack = await openThread(threadWithHistory("phone-row-pictures", 1));
  stack.use(answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () => Effect.never));
  const shown = () =>
    page
      .getByRole("button", { name: /^Preview chart-/ })
      .elements()
      .filter((element) => element.checkVisibility())
      .map(nameOf);
  await expect.element(attach).toBeVisible();
  await attachPictures(3);
  await vi.waitFor(() => expect(shown()).toHaveLength(1));
  expect(shown()).toEqual(["Preview chart-1.png"]);
  expect(surface().dataset.phoneComposer).toBe("row");
  expect(box().getBoundingClientRect().height).toBe(52);
  await expand.click();
  await vi.waitFor(() => expect(shown()).toEqual([1, 2, 3].map((n) => `Preview chart-${n}.png`)));
});

it("with no provider the row says so, and its button for the settings keeps its name", async () => {
  await using _open = await openThread(threadWithHistory("phone-row-no-provider", 1), {
    providers: [],
  });
  await expect.element(page.getByText("Enable a provider in Settings")).toBeVisible();
  const settings = page.getByRole("button", {
    name: /^(Open provider settings|No provider available)$/,
  });
  const { width, height } = settings.element().getBoundingClientRect();
  expect([width, height]).toEqual([44, 44]);
  expect(box().getBoundingClientRect().height).toBe(52);
});

it.each([
  ["a question", threadWithQuestion("phone-asks", "Shall it go on?")],
  ["an approval", threadWithApproval("phone-approval")],
] as const)("%s keeps upstream's layout", async (_name, thread) => {
  await using _open = await openThread(thread);
  await vi.waitFor(() => expect(surface()).not.toBeNull());
  expect(surface().dataset.phoneComposer).toBeUndefined();
  expect(attach.query()).toBeNull();
});

it("dictation at rest keeps upstream's layout", async () => {
  speech.phase = "recording";
  using _phase = { [Symbol.dispose]: () => void (speech.phase = "idle") };
  await using _open = await openThread(threadWithHistory("phone-dictates", 1));
  await vi.waitFor(() => expect(surface()).not.toBeNull());
  expect(surface().dataset.phoneComposer).toBeUndefined();
});

it("a secret is added from the row's +, and keeps upstream's layout until it is saved", async () => {
  using _secrets = serverTakesSecrets();
  await using _open = await openThread(threadWithHistory("phone-secret", 1));
  await attach.click();
  await item("Add secret").click();
  const value = page.getByPlaceholder("Paste the secret");
  await expect.element(value).toBeVisible();
  await expect.element(value).toHaveFocus();
  await cdp().send("Input.insertText", { text: "invented" });
  await page.getByRole("textbox", { name: "Name" }).fill("DEMO");
  // The fake server never answers the save.
  await page.getByRole("button", { name: "Add to message" }).click();
  await vi.waitFor(() => expect(surface().dataset.phoneComposer).toBeUndefined());
});

it("from 640 px on the composer keeps its paperclip", async () => {
  await using _open = await openThread(threadWithHistory("phone-not-ipad", 1), {
    device: IPAD_PORTRAIT,
  });
  await expect.element(page.getByRole("button", { name: "Attach files" })).toBeVisible();
  expect(attach.query()).toBeNull();
  expect(surface().dataset.phoneComposer).toBeUndefined();
});
