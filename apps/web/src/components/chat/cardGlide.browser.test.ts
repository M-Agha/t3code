// Fork (Questions and decisions, "The card glides"): what the card's own page (ThreadDecisions.question-panel)
// cannot set up: a chat in a window of its own, and a card that goes between the press and its layout.
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { observeResize } from "~/lib/observeResize";
import { glideCard } from "./cardGlide";

/** The parts of a chat the glide looks for, the chat over the composer kept as ChatView keeps it. */
const chatIn = (page: Document) => {
  const chat = page.body.appendChild(page.createElement("div"));
  onTestFinished(() => chat.remove());
  chat.style.cssText = "position: relative; width: 300px";
  chat.innerHTML = `
    <style>* { box-sizing: border-box }</style><!-- as the app's own CSS has it -->
    <div class="messages-timeline-scroll" style="height: 600px; overflow: auto">
      <div><div style="height: 2000px"></div></div>
    </div>
    <div data-chat-composer-overlay="true" style="position: absolute; bottom: 0; width: 100%">
      <div data-slot="composer-banner-attachment"><div>
        <button style="height: 40px">Q1</button>
        <div data-slot="collapsible-panel" hidden><div style="height: 300px"></div></div>
      </div></div>
      <div style="height: 100px"></div>
    </div>`;
  const get = (selector: string) => chat.querySelector<HTMLElement>(selector)!;
  const [list, overlay] = [get(".messages-timeline-scroll"), get("[data-chat-composer-overlay]")];
  // Counted as they start: they end by themselves, on a slow machine before a case has looked.
  const glides = vi.spyOn(page.defaultView!.Element.prototype, "animate");
  onTestFinished(() => glides.mockRestore());
  let laidOut = 0;
  onTestFinished(
    observeResize(overlay, () => {
      (list.firstElementChild as HTMLElement).style.paddingBottom = `${overlay.offsetHeight}px`;
      list.scrollTop = list.scrollHeight;
      laidOut += 1;
    }),
  );
  return {
    toggle: get("button"),
    panel: get('[data-slot="collapsible-panel"]'),
    place: get('[data-slot="composer-banner-attachment"]'),
    glides,
    laidOut: () => laidOut,
  };
};

/** Runs `change` as a press of the card does, until the page has been laid out for it. */
const press = async (chat: ReturnType<typeof chatIn>, change: () => void) => {
  await vi.waitFor(() => expect(chat.laidOut()).toBe(1));
  glideCard(chat.toggle);
  change();
  await vi.waitFor(() => expect(chat.laidOut()).toBe(2));
  // The glide starts in a microtask of that same layout.
  await Promise.resolve();
};

it.each([
  ["moves nothing where that window asks for less motion", true, 0],
  ["glides where that window does not", false, 2],
])("in a window of its own the card %s", async (_, reduced, glides) => {
  const frame = document.body.appendChild(document.createElement("iframe"));
  onTestFinished(() => frame.remove());
  frame.height = "600";
  const asks = (answer: boolean) => () => ({ matches: answer }) as MediaQueryList;
  vi.spyOn(frame.contentWindow!, "matchMedia").mockImplementation(asks(reduced));
  // The app's window says the opposite.
  const main = vi.spyOn(window, "matchMedia").mockImplementation(asks(!reduced));
  onTestFinished(() => main.mockRestore());

  const chat = chatIn(frame.contentDocument!);
  await press(chat, () => chat.panel.removeAttribute("hidden"));
  expect(chat.glides).toHaveBeenCalledTimes(glides);
});

it("a card that goes before it is laid out glides nowhere, nor does the chat", async () => {
  const chat = chatIn(document);
  await press(chat, () => chat.place.remove());
  expect(chat.glides).not.toHaveBeenCalled();
  expect(chat.place.style.cssText).toBe("");
});
