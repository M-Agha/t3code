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
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";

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
import {
  emitThreadEvent,
  runningRun,
  threadWithApproval,
  threadWithQuestion,
} from "../../../test/forkEnvironment";
import { serverTakesSecrets } from "../../../test/forkFixtures";
import { act, render } from "../../../test/render";
import {
  alsoAtTestEnd,
  eachFrame,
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
const speech = vi.hoisted(() => ({
  shows: null as "a recording" | "a download" | "its setup" | null,
}));
vi.mock(import("~/speech/useEnvironmentSpeechInput"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironmentSpeechInput: (...args) => {
      const real = actual.useEnvironmentSpeechInput(...args);
      return {
        ...real,
        available: true,
        state: { ...real.state, phase: speech.shows === "a recording" ? "recording" : "idle" },
        setup: { ...real.setup, open: speech.shows === "its setup" },
        ...(speech.shows === "a download" ? { download: { downloaded: 1, total: 4 } } : {}),
      };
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
    touch = true,
    moves = false,
  } = {},
) {
  const stack = undoneByTestEnd();
  stack.use(installFakeEnvironment([thread], { acceptCommands: true, providers }));
  addAppCss(stack);
  stack.use(await emulateDevice(device, { touch }));
  if (!moves) await reduceMotion();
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
  const asked = holdPickers(stack);
  for (const name of ["Photos", "Files"]) {
    await attach.click();
    await item(name).click();
    await expect.element(item(name)).not.toBeInTheDocument();
  }
  expect(asked.map(({ accept }) => accept || "any file")).toEqual(["image/*", "any file"]);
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

const anyFileInput = () => document.querySelector<HTMLInputElement>('form input[type="file"]')!;

/** What the system's picker does once `picked` is chosen in it. */
async function pick(input: HTMLInputElement, picked: ReadonlyArray<File>) {
  const files = new DataTransfer();
  for (const file of picked) files.items.add(file);
  input.files = files.files;
  await act(() => void input.dispatchEvent(new Event("change", { bubbles: true })));
}

/** Attaches `count` pictures to the open thread. */
async function attachPictures(count: number, input = anyFileInput()) {
  const canvas = new OffscreenCanvas(8, 8);
  canvas.getContext("2d")!.fillRect(0, 0, 8, 8);
  const picture = await canvas.convertToBlob({ type: "image/png" });
  await pick(
    input,
    Array.from({ length: count }, (_, n) => new File([picture], `chart-${n + 1}.png`)),
  );
}

/** Notes each file input the page would open the system's picker for, and opens none. */
function holdPickers(stack: AsyncDisposableStack) {
  const asked: HTMLInputElement[] = [];
  const hold = (event: MouseEvent) => {
    if (!(event.target instanceof HTMLInputElement) || event.target.type !== "file") return;
    event.preventDefault();
    asked.push(event.target);
  };
  window.addEventListener("click", hold, true);
  stack.defer(() => window.removeEventListener("click", hold, true));
  return asked;
}

it.each(["an approval comes", "the phone is turned"] as const)(
  "a picture still arrives when %s while the system's picker is up",
  async (then) => {
    const name = "phone-picks-late";
    const thread = threadWithHistory(name, 1);
    await using stack = await openThread(thread);
    stack.use(answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () => Effect.never));
    const asked = holdPickers(stack);
    await attach.click();
    await item("Photos").click();
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    if (then === "an approval comes") {
      const asking = threadWithApproval(name);
      const request = asking.runtimeRequests![0]!;
      await emitThreadEvent(thread.id, {
        type: "turn-item.updated",
        payload: asking.items.at(-1)!,
      });
      await emitThreadEvent(thread.id, { type: "runtime-request.updated", payload: request });
    } else await page.viewport(NARROW.height, NARROW.width);
    await vi.waitFor(() => expect(surface().dataset.phoneComposer).toBeUndefined());
    expect(asked[0]!.isConnected).toBe(true);
    await attachPictures(1, asked[0]);
    await vi.waitFor(() =>
      expect(page.getByRole("button", { name: "Preview chart-1.png" }).elements()).not.toEqual([]),
    );
  },
);

it("on Android, Add a picture asks for no camera after Take photo", async () => {
  using _android = alsoAtTestEnd(vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ANDROID));
  await using stack = await openThread(threadWithHistory("phone-camera-off", 1));
  const asked = holdPickers(stack);
  const camera = () => asked.map((input) => input.getAttribute("capture"));
  await attach.click();
  await item("Take photo").click();
  await vi.waitFor(() => expect(camera()).toEqual(["environment"]));
  await page.viewport(NARROW.height, NARROW.width);
  await page.getByRole("button", { name: "Add a picture" }).click();
  await vi.waitFor(() => expect(camera()).toEqual([null, null]));
  expect(asked[1]).toBe(asked[0]);
});

it("a voice recording's own round buttons keep their size in the box", async () => {
  await using stack = await openThread(threadWithHistory("phone-row-voice", 1));
  stack.use(answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () => Effect.never));
  await expand.click();
  await vi.waitFor(() => expect(surface().dataset.phoneComposer).toBe("open"));
  await pick(anyFileInput(), [
    new File([new Uint8Array(32_044)], "Voice.wav", { type: "audio/wav" }),
  ]);
  const drawn = (name: RegExp) => {
    const { width, height } = page.getByRole("button", { name }).element().getBoundingClientRect();
    return [width, height];
  };
  await vi.waitFor(() => expect(drawn(/^Discard recording$/)).toEqual([24, 24]));
  expect(drawn(/^(Play recording|Audio unavailable)/)).toEqual([32, 32]);
  expect(drawn(/^Submit message$/)).toEqual([44, 44]);
});

it.each([
  ["a finger", true],
  ["a mouse", false],
] as const)(
  "with %s the second picture's edge looks out at the first's top right",
  async (_, touch) => {
    await using stack = await openThread(threadWithHistory("phone-row-edge", 1), { touch });
    stack.use(answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () => Effect.never));
    await expect.element(attach).toBeVisible();
    await attachPictures(2);
    const images = await vi.waitFor(() => {
      const found = surface().querySelector<HTMLElement>("[data-chat-composer-resting-images]");
      expect(found?.childElementCount).toBe(2);
      return found!;
    });
    const first = images.querySelector("button")!;
    const edge = getComputedStyle(images, "::before");
    const px = (value: string) => Number.parseFloat(value);
    // Beyond what is drawn of the first picture, which is inside the border a finger's is given.
    const hidden = touch ? px(getComputedStyle(first).borderTopWidth) : 0;
    const left = px(edge.left) - first.offsetLeft - hidden;
    const top = px(edge.top) - first.offsetTop - hidden;
    const size = first.offsetWidth - 2 * hidden;
    expect([left, top, px(edge.width), px(edge.height)]).toEqual([3, -3, size, size]);
  },
);

it("in forced colours no border thickens Send or a picture, and the model keeps its chevron", async () => {
  await using stack = await openThread(threadWithHistory("phone-row-forced", 1));
  stack.use(answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () => Effect.never));
  await expect.element(attach).toBeVisible();
  await attachPictures(1);
  const picture = page.getByRole("button", { name: "Preview chart-1.png" });
  await expect.element(picture).toBeVisible();
  const media = (value: string) =>
    cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value }] });
  stack.defer(async () => void (await media("")));
  await media("active");
  const probe = document.body.appendChild(document.createElement("i"));
  stack.defer(() => probe.remove());
  const system = (colour: string) => {
    probe.style.color = colour;
    return getComputedStyle(probe).color;
  };
  expect(system("Canvas")).not.toBe(system("ButtonText"));
  for (const button of [page.getByRole("button", { name: "Send message" }), picture]) {
    expect(getComputedStyle(button.element()).borderTopColor).toBe(system("Canvas"));
  }
  const model = box().querySelector("[data-chat-provider-model-picker] > span")!;
  expect(getComputedStyle(model, "::after").backgroundColor).toBe(system("ButtonText"));
});

it("the foot holds its height while the box opens, when upstream writes another on it", async () => {
  await using _open = await openThread(threadWithHistory("phone-row-glides", 1), {
    moves: true,
  });
  await expect.element(attach).toBeVisible();
  const settings = getClientSettings();
  using _settings = alsoAtTestEnd({
    [Symbol.dispose]: () => __setClientSettingsForTests(settings),
  });
  await act(() => __setClientSettingsForTests({ ...settings, panelAnimationDurationMs: 300 }));
  const frames = eachFrame(() => {
    const foot = document.querySelector<HTMLElement>("[data-chat-composer-footer]");
    return foot?.style.height ? [foot.style.height, getComputedStyle(foot).height] : null;
  });
  await expand.click();
  await vi.waitFor(() => expect(frames.seen.some((seen) => seen !== null)).toBe(true));
  await vi.waitFor(() => expect(frames.seen.at(-1)).toBeNull());
  expect([...new Set(frames.seen.flatMap((seen) => (seen ? [seen.join(", ")] : [])))]).toEqual([
    "3rem, 47px",
  ]);
});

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

it.each(["a recording", "a download"] as const)(
  "%s at rest keeps upstream's layout, whose foot shows it",
  async (shows) => {
    speech.shows = shows;
    using _shows = alsoAtTestEnd({ [Symbol.dispose]: () => void (speech.shows = null) });
    await using _open = await openThread(threadWithHistory("phone-dictates", 1));
    await vi.waitFor(() => expect(surface()).not.toBeNull());
    expect(surface().dataset.chatComposerMobileCollapsed).toBe("true");
    expect(surface().dataset.phoneComposer).toBeUndefined();
    expect(surface().querySelector("[data-chat-composer-footer]")).not.toBeNull();
  },
);

it("dictation's setup opens from upstream's foot, which is never drawn under the row", async () => {
  speech.shows = "its setup";
  using _shows = alsoAtTestEnd({ [Symbol.dispose]: () => void (speech.shows = null) });
  // The setup takes the focus, which opens the box: at rest it is there for a moment alone.
  const seen = new Set<string>();
  const look = new MutationObserver(() => {
    if (!surface()) return;
    const foot = surface().querySelector("[data-chat-composer-footer]") ? "a foot" : "no foot";
    seen.add(`${surface().dataset.phoneComposer ?? "upstream's layout"}, ${foot}`);
  });
  using _look = alsoAtTestEnd({ [Symbol.dispose]: () => look.disconnect() });
  look.observe(document, { attributes: true, childList: true, subtree: true });
  await using _open = await openThread(threadWithHistory("phone-dictation-setup", 1));
  await vi.waitFor(() => expect(surface().dataset.phoneComposer).toBe("open"));
  expect([...seen]).toEqual(["upstream's layout, a foot", "open, a foot"]);
});

it("a key that reaches the row's microphone stays on it, and the box stays at rest", async () => {
  await using _open = await openThread(threadWithHistory("phone-row-mic", 1));
  const mic = page.getByRole("button", { name: "Start voice input" });
  await expect.element(mic).toBeVisible();
  await act(() => (mic.element() as HTMLElement).focus());
  await expect.element(mic).toHaveFocus();
  expect(surface().dataset.phoneComposer).toBe("row");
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
