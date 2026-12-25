import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { toastManager } from "../components/ui/toast";
import { OtherDevicesRow } from "./PhoneAlertsSettings";

type Load = NonNullable<Parameters<typeof OtherDevicesRow>[0]["load"]>;
type Result = Awaited<ReturnType<Load>>;

/** Each call answers with the next result, so a test sees every count and press in turn. */
const answering = (results: Array<Result>) => {
  const calls: Array<boolean> = [];
  const load: Load = async (apply) => {
    calls.push(apply);
    const next = results.shift();
    if (next === undefined) throw new Error("unexpected call");
    return next;
  };
  return { load, calls };
};

const none = { answered: 2, failed: [], unanswered: [] };

it("names no number: one phone has a subscription with each server", async () => {
  // Two subscriptions: one phone with both Macs, as far as any server can tell.
  const { load } = answering([{ count: 2, ...none }]);
  await using screen = await render(<OtherDevicesRow load={load} />);
  await expect
    .element(screen.getByText("Alerts also reach other devices.", { exact: false }))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Turn off" })).toBeVisible();
  expect(screen.container.textContent).not.toMatch(/\d/);
});

it("counts again after a press, and keeps the row while a connected server did not answer", async () => {
  const { load, calls } = answering([
    { count: 2, ...none },
    { count: 1, answered: 1, failed: ["Work Mac"], unanswered: ["Work Mac"] },
    { count: 0, answered: 1, failed: ["Work Mac"], unanswered: ["Work Mac"] },
    { count: 1, ...none },
    { count: 0, ...none },
  ]);
  await using screen = await render(<OtherDevicesRow load={load} />);
  await userEvent.click(screen.getByRole("button", { name: "Turn off" }));
  await expect.poll(() => calls).toEqual([false, true, false]);
  await expect.element(screen.getByRole("button", { name: "Turn off" })).toBeEnabled();
  // Pressed again, every server answers and none has a subscription left: the row goes.
  await userEvent.click(screen.getByRole("button", { name: "Turn off" }));
  await expect.poll(() => calls).toEqual([false, true, false, true, false]);
  await expect.poll(() => screen.container.textContent).toBe("");
});

it("says no server answered only when none did, and nothing turned off when one answered", async () => {
  const add = vi.spyOn(toastManager, "add");
  try {
    const titles = async (results: Array<Result>) => {
      add.mockClear();
      const { load } = answering(results);
      await using screen = await render(<OtherDevicesRow load={load} />);
      await userEvent.click(screen.getByRole("button", { name: "Turn off" }));
      await expect.poll(() => add.mock.calls.length).toBe(1);
      return add.mock.calls[0]?.[0].title;
    };
    const failed = { failed: ["Work Mac"], unanswered: ["Work Mac"] };
    expect(
      await titles([
        { count: 2, ...none },
        { count: 0, answered: 0, ...failed },
        { count: 2, ...none },
      ]),
    ).toBe("No server answered");
    expect(
      await titles([
        { count: 2, ...none },
        { count: 0, answered: 1, ...failed },
        { count: 2, ...none },
      ]),
    ).toBe("Nothing turned off");
    expect(
      await titles([
        { count: 2, ...none },
        { count: 2, answered: 1, ...failed },
        { count: 0, ...none },
      ]),
    ).toBe("Alerts turned off on your other devices");
  } finally {
    add.mockRestore();
  }
});
